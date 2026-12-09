/**
 * A small Chrome-over-CDP rig for driving the browser build the way an agent and a person would.
 *
 * Two callers matter: `agent(kind, payload, caller)` goes through the same executor the desktop
 * bridge forwards to, and `personClicks(action)` / `personTypes()` stand in for the person — the
 * first as an ordinary DOM click, the second as a genuinely trusted event, which is the only way to
 * exercise the code that tells the two apart.
 */
import {spawn} from 'node:child_process';
import {rmSync, existsSync, statSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const VITE = new URL('../../node_modules/.bin/vite', import.meta.url).pathname;

/**
 * Start every run from a blank browser.
 *
 * The profile directory is a fixed path per gate, so without this Chrome keeps the previous run's
 * localStorage and the gate slowly drifts: a check that asserts "a blank start has no projects"
 * passes once and then fails forever after, and — worse — a check can start passing for a reason
 * the previous run created. A gate that only holds on a fresh machine is not a gate.
 *
 * Guarded to paths under /tmp so a mistyped profile can never delete someone's work.
 */
function blankProfile(profile) {
  if (!profile.startsWith('/tmp/')) throw new Error(`refusing to wipe a profile outside /tmp: ${profile}`);
  rmSync(profile, {recursive: true, force: true});
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));
/**
 * How long one CDP call may go unanswered before it fails: a bound that turns a hang into a failure, not a measure of speed.
 * Timed call by call on 2026-12-09 on an 18-core Mac at load 45-190, six runs of the ledger gate: every call but one took at
 * most 1.3 s; with the page's CPU slowed six times the slowest took 2.3 s, sixty times 12 s. The one was 27.6 s and unexplained.
 * A call unanswered at 20 s has stopped, and its error says whether the page and the browser still answer.
 */
const envTimeout = Number(process.env.APHRODITE_CDP_TIMEOUT_MS);
const CDP_TIMEOUT_MS = Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : 20_000;

function openSocket(url, timeoutMs = CDP_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error(`CDP websocket open timed out after ${timeoutMs}ms (${url})`));
    }, timeoutMs);
    ws.onopen = () => { clearTimeout(timer); resolve(ws); };
    ws.onerror = error => { clearTimeout(timer); reject(error instanceof Error ? error : new Error(`CDP websocket failed to open (${url})`)); };
  });
}

function attachCdp(ws, endpoint) {
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  const failAll = reason => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    pending.clear();
  };
  ws.onmessage = event => {
    const msg = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
      return;
    }
    if (msg.method && listeners.has(msg.method)) {
      for (const fn of [...listeners.get(msg.method)]) fn(msg.params ?? {});
    }
  };
  ws.onclose = () => failAll('CDP websocket closed');
  ws.onerror = () => failAll('CDP websocket errored');
  /**
   * What a call that went unanswered leaves out, asked at once and for two seconds: whether the page answers a call that does
   * nothing and whether the browser's own endpoint answers. Both silent is a stuck browser, only the page a stuck page, and a
   * page that answers is one call that never settled (a promise, an input event) on a page that did not stop.
   */
  const diagnose = async () => {
    const asked = Date.now();
    const [page, browser] = await Promise.all([
      answers(2_000).then(ok => ok ? `answers a call that does nothing (in ${Date.now() - asked} ms)` : 'does not answer a call that does nothing within 2 s either'),
      endpoint ? fetch(`${endpoint}/json/version`, {signal: AbortSignal.timeout(2_000)}).then(r => `answered (${r.status}) in ${Date.now() - asked} ms`, () => 'did not answer within 2 s either') : 'was not asked',
    ]);
    return {text: `; the page ${page}; the browser's own endpoint ${browser}`, pageStopped: page.startsWith('does not')};
  };
  const call = (method, params, timeoutMs, explain) => new Promise((resolve, reject) => {
    const mine = ++id, sent = Date.now();
    const timer = setTimeout(async () => {
      pending.delete(mine);
      if (!explain) return reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
      // Named by what it carried, with what still answers, so the next stall says what it was.
      const what = typeof params.expression === 'string' ? ` (${params.expression.replace(/\s+/g, ' ').trim().slice(0, 100)})` : params.type ? ` (${params.type})` : '';
      const waiting = pending.size, found = await diagnose();
      const error = new Error(`CDP ${method} timed out after ${timeoutMs}ms${what}, ${waiting} other calls waiting${found.text}`);
      // Only a page that stopped is waited for: one call that never settled leaves the page free for the next check.
      if (found.pageStopped) error.stalled = {since: sent, answers};
      reject(error);
    }, timeoutMs);
    pending.set(mine, {resolve, reject, timer});
    try {
      ws.send(JSON.stringify({id: mine, method, params}));
    } catch (error) {
      clearTimeout(timer);
      pending.delete(mine);
      reject(error);
    }
  });
  const send = (method, params = {}, timeoutMs = CDP_TIMEOUT_MS) => call(method, params, timeoutMs, true);
  /** Whether the page answers a call that does nothing within `ms`. */
  const answers = ms => call('Runtime.evaluate', {expression: '1', returnByValue: true}, ms, false).then(() => true, () => false);
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
    return () => listeners.get(method)?.delete(fn);
  };
  return {send, on};
}

export async function waitFor(fn, what, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const got = await fn(); if (got) return got; } catch {}
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/**
 * A headless Chrome pointed at one page, with `evaluate` that waits for promises.
 *
 * `openApp` builds the whole app rig on top of this. Anything that only needs a browser — a module
 * bundled into a scratch page, say — takes this instead of standing up a preview server it has no
 * use for.
 */
export async function openPage(url, {cdp = 9340, profile = '/tmp/aphrodite-page-profile'} = {}) {
  blankProfile(profile);
  const kids = [];
  const close = () => kids.forEach(k => { try { k.kill('SIGKILL'); } catch {} });
  try {
    kids.push(spawn(CHROME, [
      '--headless=new', '--disable-gpu', `--remote-debugging-port=${cdp}`,
      `--user-data-dir=${profile}`, '--no-first-run', url,
    ], {stdio: 'ignore'}));
    const target = await waitFor(async () => {
      const list = await fetch(`http://127.0.0.1:${cdp}/json/list`).then(r => r.json());
      return list.find(t => t.type === 'page');
    }, 'the page target');
    const ws = await openSocket(target.webSocketDebuggerUrl);
    const {send, on} = attachCdp(ws, `http://127.0.0.1:${cdp}`);
    const evaluate = async expression => {
      const message = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
      const thrown = message.result?.exceptionDetails;
      if (thrown) throw new Error(thrown.exception?.description ?? thrown.text);
      return message.result?.result?.value;
    };
    await waitFor(() => evaluate('document.readyState === "complete"'), 'the page to load');
    // `send` goes out too: evaluate covers most of what a gate needs, but anything that is a CDP
    // domain rather than page JS — capturing beyond the viewport, emulating a device — has no other
    // way in.
    return {evaluate, send, on, close};
  } catch (error) {
    close();
    throw error;
  }
}

/**
 * `vite preview` serves `dist/`, not the working tree.
 *
 * So a gate tests whichever bundle was built last, and says nothing about the code you just wrote.
 * Today that produced two checks failing against a feature that was present in src and absent from a
 * bundle four hours old — and the more dangerous direction is the quiet one, where a gate passes
 * because the bundle still contains the behaviour the source no longer has.
 *
 * Rebuilding only when something is actually newer keeps the usual run fast.
 */
function newestUnder(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestUnder(path));
    else newest = Math.max(newest, statSync(path).mtimeMs);
  }
  return newest;
}

function buildIfStale() {
  const built = existsSync('dist/index.html') ? statSync('dist/index.html').mtimeMs : 0;
  const sources = Math.max(
    newestUnder('src'),
    existsSync('index.html') ? statSync('index.html').mtimeMs : 0,
    // The script index.html runs before the first paint is copied into dist as it is.
    existsSync('public/theme.js') ? statSync('public/theme.js').mtimeMs : 0,
    existsSync('vite.config.ts') ? statSync('vite.config.ts').mtimeMs : 0,
    // What the app imports from src-tauri: the board file's name (board-file.json) and the page wall's settings.
    ...['src-tauri/board-file.json', 'src-tauri/page-wall.json'].map(f => existsSync(f) ? statSync(f).mtimeMs : 0),
    existsSync('package-lock.json') ? statSync('package-lock.json').mtimeMs : 0,
  );
  if (built >= sources) return;
  process.stderr.write('  … dist is older than src, rebuilding before the gate runs\n');
  const out = spawnSync('npx', ['vite', 'build'], {stdio: 'inherit'});
  if (out.status !== 0) throw new Error('the bundle failed to build, so the gate would have tested a stale one');
}

export async function openApp({port = 4183, cdp = 9334, profile = '/tmp/aphrodite-harness-profile'} = {}) {
  buildIfStale();
  blankProfile(profile);
  const kids = [];
  const close = () => kids.forEach(k => { try { k.kill('SIGKILL'); } catch {} });
  try {
    // The binary directly, not through npx. `close()` kills the pid it spawned, and npx is a wrapper
    // that forwards nothing: killing it orphaned the real vite child, so every gate run left a
    // preview server holding its port. Seven of them were alive before this was noticed.
    kids.push(spawn(VITE, ['preview', '--host', '127.0.0.1', '--port', String(port)], {stdio: 'ignore'}));
    await waitFor(() => fetch(`http://127.0.0.1:${port}/`).then(r => r.ok), 'the preview server');
    kids.push(spawn(CHROME, [
      '--headless=new', '--disable-gpu', `--remote-debugging-port=${cdp}`,
      `--user-data-dir=${profile}`, '--no-first-run', `http://127.0.0.1:${port}/`,
    ], {stdio: 'ignore'}));

    const target = await waitFor(async () => {
      const list = await fetch(`http://127.0.0.1:${cdp}/json/list`).then(r => r.json());
      return list.find(t => t.type === 'page' && t.url.includes(String(port)));
    }, 'the page target');

    const ws = await openSocket(target.webSocketDebuggerUrl);
    const {send, on} = attachCdp(ws, `http://127.0.0.1:${cdp}`);
    const evaluate = async (expression, timeoutMs = CDP_TIMEOUT_MS) => {
      // CDP nests the return value: message.result is the command result, whose .result is the value.
      const message = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, timeoutMs);
      const thrown = message.result?.exceptionDetails;
      if (thrown) throw new Error(thrown.exception?.description ?? thrown.text);
      return message.result?.result?.value;
    };

    // The app follows the Mac's light or dark (0.3-L5): a gate sees the light one whatever the machine it runs on is set to,
    // and a check of the dark one asks for it.
    await send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: 'light'}]});
    await waitFor(() => evaluate('!!window.aphroditeAgent && !!document.querySelector("#app")'), 'the app to boot');

    const agent = (kind, payload = {}, caller = 'claude-code') =>
      evaluate(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, ${JSON.stringify(caller)})`);
    const personClicks = action => evaluate(
      `(() => { const b = document.createElement('button'); b.dataset.action = ${JSON.stringify(action)};
        document.querySelector('#app').append(b); b.click(); b.remove(); return true; })()`);
    /**
     * The person pressing a button with the mouse: a trusted click, which `personClicks` is not. Who
     * may edit only answers to this (doorActions in src/agent/authority.ts). The button is placed
     * above everything, outside #app, so it can be pressed while a dialog makes the app inert.
     */
    const personPresses = async (action, data = {}) => {
      const p = await evaluate(`(() => { const b = document.createElement('button'); b.id = 'person-press'; b.dataset.action = ${JSON.stringify(action)};
        Object.assign(b.dataset, ${JSON.stringify(data)}); b.dataset.action = ${JSON.stringify(action)};
        Object.assign(b.style, {position: 'fixed', left: '0', top: '0', width: '24px', height: '24px', zIndex: '2147483647'});
        document.body.append(b); return {x: 12, y: 12}; })()`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
        await send('Input.dispatchMouseEvent', {type, x: p.x, y: p.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
      await sleep(150);
      await evaluate(`document.querySelector('#person-press')?.remove(), true`);
    };
    /** The person filling in a dialog and pressing its button. */
    const personSubmits = (formSelector, values) => evaluate(
      `(() => { const form = document.querySelector(${JSON.stringify(formSelector)});
        if (!form) return false;
        for (const [name, value] of Object.entries(${JSON.stringify(values)})) {
          const field = form.elements.namedItem(name);
          if (!field) return false;
          field.value = value;
          field.dispatchEvent(new Event('input', {bubbles: true}));
        }
        form.requestSubmit();
        return true; })()`);
    const personTypes = async (key = 'a') => {
      await send('Input.dispatchKeyEvent', {type: 'keyDown', key, code: `Key${key.toUpperCase()}`, text: key});
      await send('Input.dispatchKeyEvent', {type: 'keyUp', key, code: `Key${key.toUpperCase()}`});
    };
    /** A real key press. `modifiers` is CDP's bitmask: Alt 1, Ctrl 2, Meta 4, Shift 8. */
    const presses = async (key, modifiers = 0) => {
      const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
      const vk = key === 'Escape' ? 27 : key.toUpperCase().charCodeAt(0);
      await send('Input.dispatchKeyEvent', {type: 'rawKeyDown', key, code, modifiers, windowsVirtualKeyCode: vk});
      await send('Input.dispatchKeyEvent', {type: 'keyUp', key, code, modifiers});
    };
    /** Press the centre of the actual control, after it is drawn, enabled and uncovered. */
    const pressVisible = async (selector, afterDown) => {
      const point = await waitFor(() => evaluate(`(() => {
        const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.getClientRects().length && getComputedStyle(e).visibility === 'visible' && !e.closest('[inert]'));
        if (!el || el.matches(':disabled,[aria-disabled="true"]')) return null;
        el.scrollIntoView({block:'nearest', inline:'nearest'});
        const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
      })()`), selector + ' to receive a press', 20);
      for (const type of ['mouseMoved','mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent',{type,...point,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
        if(type==='mousePressed'&&afterDown)await afterDown();
      }
    };
    const chooseQuick = async selector => {
      await pressVisible('.ui-rail [data-action="commands"]');
      await pressVisible('#command-list ' + selector);
    };
    const chooseView = async view => {
      if (await evaluate("document.querySelector('.studio')?.dataset.panel === 'folded'")) await pressVisible('.ui-cluster-left [data-action="panels-all"]');
      await pressVisible('[data-action="panel-view"][data-view="'+view+'"]');
    };
    const reload = async ({acceptUnload = false, timeoutMs = 60_000} = {}) => {
      const deadline = Date.now() + timeoutMs;
      const stepTimeout = what => {
        const left = deadline - Date.now();
        if (left <= 0) throw new Error(`reload timed out after ${timeoutMs}ms waiting for ${what}`);
        return Math.min(CDP_TIMEOUT_MS, left);
      };
      await send('Page.enable', {}, stepTimeout('Page.enable'));
      await evaluate('window.__aphroditeReloading = true', stepTimeout('reload marker')).catch(() => {});
      let off;
      if (acceptUnload) {
        off = on('Page.javascriptDialogOpening', () => {
          send('Page.handleJavaScriptDialog', {accept: true}, Math.min(CDP_TIMEOUT_MS, Math.max(1_000, deadline - Date.now()))).catch(() => {});
        });
      }
      try {
        await send('Page.reload', {ignoreCache: true}, stepTimeout('Page.reload'));
        let lastError = 'app did not report ready';
        while (Date.now() < deadline) {
          const left = deadline - Date.now();
          try {
            const ready = await evaluate(
              '!window.__aphroditeReloading && !!window.aphroditeAgent && !!document.querySelector("#app") && document.readyState === "complete"',
              Math.min(CDP_TIMEOUT_MS, Math.max(200, left)),
            );
            if (ready) return;
            lastError = 'ready condition remained false';
          } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
          }
          const pause = Math.min(500, deadline - Date.now());
          if (pause > 0) await sleep(pause);
        }
        throw new Error(`reload timed out after ${timeoutMs}ms waiting for the app to boot after reload (last error: ${lastError})`);
      } finally {
        off?.();
      }
    };
    return {pressVisible,chooseQuick,chooseView,evaluate, send, on, reload, agent, personClicks, personPresses, personSubmits, personTypes, presses, close};
  } catch (error) {
    close();
    throw error;
  }
}

/**
 * Runs named checks in order, reporting each, and exits non-zero if any failed.
 *
 * A check that failed because the page left a call unanswered is followed by a wait for the page to answer again, not by the
 * next check. Without it one freeze fails every check that starts inside it, and the checks after those run on a board the
 * failed ones never changed: on 2026-12-09 one freeze at edit.content-language failed five rows of the ledger gate and then
 * its drag check. A page that has not answered for three minutes stops the run, so a dead page costs the bound and those
 * minutes while the gate lock is held, not the bound once for every check left.
 */
export async function runChecks(checks, close) {
  let failed = 0, notRun = 0;
  for (const [at, [name, fn]] of checks.entries()) {
    try { await fn(); console.log(`  ok   ${name}`); }
    catch (error) {
      failed++;
      console.log(`  FAIL ${name}\n       ${error.message}`);
      if (error.stalled && !await answersAgain(error.stalled)) { notRun = checks.length - at - 1; break; }
    }
  }
  console.log(failed ? `\n${failed} of ${checks.length} checks failed${notRun ? ` and ${notRun} were not run` : ''}` : `\nall ${checks.length} checks passed`);
  close();
  process.exit(failed ? 1 : 0);
}

const ANSWER_AGAIN_MS = 180_000;
/** Waits for a page that left a call unanswered to answer one again, and says after how long, or that it did not. */
async function answersAgain({since, answers}) {
  for (let left; (left = since + ANSWER_AGAIN_MS - Date.now()) > 0;) {
    const asked = Date.now();
    if (await answers(Math.max(1_000, Math.min(CDP_TIMEOUT_MS, left)))) {
      console.log(`       the page answered again ${((Date.now() - since) / 1000).toFixed(1)} s after the call it left unanswered`);
      return true;
    }
    if (Date.now() - asked < 500) await sleep(500);
  }
  console.log(`  STOP the page has not answered for ${Math.round((Date.now() - since) / 1000)} s`);
  return false;
}
