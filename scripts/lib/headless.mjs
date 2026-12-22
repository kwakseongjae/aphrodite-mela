/**
 * A small Chrome-over-CDP rig for driving the browser build the way an agent and a person would.
 *
 * Two callers matter: `agent(kind, payload, caller)` goes through the same executor the desktop
 * bridge forwards to, and `personClicks(action)` / `personTypes()` stand in for the person — the
 * first as an ordinary DOM click, the second as a genuinely trusted event, which is the only way to
 * exercise the code that tells the two apart.
 */
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {spawn} from 'node:child_process';
import {rmSync, existsSync, readFileSync, statSync, readdirSync, mkdirSync, writeFileSync} from 'node:fs';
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
  // Chrome's own autofill off. A value the person typed and submitted is offered again under the next field of the same name
  // (#rename-form and #frame-form both use name="name"); on CI's x86_64 runner that dropdown left the window counted as occluded
  // and the tab hidden for the rest of the run, so each mouseMoved waited 5 s to past the 20 s bound for a frame (0.3-N1b fix 9g).
  mkdirSync(join(profile, 'Default'), {recursive: true});
  writeFileSync(join(profile, 'Default', 'Preferences'), JSON.stringify({autofill: {profile_enabled: false, credit_card_enabled: false}}));
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));
/**
 * How long one CDP call may go unanswered before it fails: a bound that turns a hang into a failure, not a measure of speed.
 * Timed call by call on 2026-12-09 on an 18-core Mac at load 45-190, six runs of the ledger gate: every call but one took at
 * most 1.3 s; with the page's CPU slowed six times the slowest took 2.3 s, sixty times 12 s. The one was 27.6 s and unexplained.
 */
const envTimeout = Number(process.env.APHRODITE_CDP_TIMEOUT_MS);
export const CDP_TIMEOUT_MS = Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : 20_000;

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

function attachCdp(ws) {
  let id = 0, heard = performance.now();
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
    heard = performance.now();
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
  const send = (method, params = {}, timeoutMs = CDP_TIMEOUT_MS) => new Promise((resolve, reject) => {
    const mine = ++id;
    const timer = setTimeout(() => {
      pending.delete(mine);
      // What the call carried, how long this socket has been quiet (any message counts, the browser's own events too) and what else waits.
      const what = typeof params?.expression === 'string' ? ` (${params.expression.replace(/\s+/g, ' ').trim().slice(0, 100)})` : typeof params?.type === 'string' ? ` (${params.type})` : '';
      reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms${what}; nothing has arrived on this socket for ${Math.round(performance.now() - heard)} ms, ${pending.size} other calls waiting`));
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
 * What a press or a call leads to, asserted once the page has got there: a slow machine is given time, and nothing else is let through.
 * `want` is a value or a pattern. It has to hold on a second look, so a state passed through on the way to another does not count.
 */
export async function becomes(read, want, message, timeoutMs = 20_000) {
  const fits = got => want instanceof RegExp ? want.test(got) : isDeepStrictEqual(got, want), until = Date.now() + timeoutMs;
  let got, thrown;
  for (let held = 0; held < 2;) {
    thrown = undefined;
    try { got = await read(); } catch (error) { thrown = error; }
    held = !thrown && fits(got) ? held + 1 : 0;
    if (!held && Date.now() > until) break;
    if (held < 2) await sleep(100);
  }
  if (thrown) throw thrown;
  if (want instanceof RegExp) assert.match(got ?? '', want, message); else assert.deepStrictEqual(got, want, message);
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
    const {send, on} = attachCdp(ws);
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
    const {send, on} = attachCdp(ws);
    const evaluate = async (expression, timeoutMs = CDP_TIMEOUT_MS) => {
      // CDP nests the return value: message.result is the command result, whose .result is the value.
      const message = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, timeoutMs);
      const thrown = message.result?.exceptionDetails;
      if (thrown) throw new Error(thrown.exception?.description ?? thrown.text);
      return message.result?.result?.value;
    };

    // CPU_RATE=4 runs a gate as a machine four times slower would.
    if (Number(process.env.CPU_RATE) > 1) await send('Emulation.setCPUThrottlingRate', {rate: Number(process.env.CPU_RATE)});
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
    /** The person filling in a dialog and pressing its button, once the dialog is there. */
    const personSubmits = async (formSelector, values) => await waitFor(() => evaluate(`!!document.querySelector(${JSON.stringify(formSelector)})`), formSelector, 40) && evaluate(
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
    /** A row of 빠른 실행 by its action. The window opens on a few rows, so the person types to find the others. */
    const chooseQuick = async selector => {
      await pressVisible('.ui-rail [data-action="commands"]');
      await waitFor(() => evaluate("document.activeElement?.id === 'command-search'"), 'the field of quick actions', 20);
      await send('Input.insertText', {text: /data-action="([\w-]+)"/.exec(selector)[1]});
      // What the press reaches, going down and as a click: said when nothing comes of it.
      await evaluate(`(() => { const said = e => { const el = e.target; window.__pressed.push(e.type + ' on ' + el.localName + (el.id ? '#' + el.id : '') + ' in ' + (el.closest('[data-action],[data-toast],[id]')?.outerHTML ?? '').slice(0, 160) + ' at ' + Math.round(e.clientX) + ',' + Math.round(e.clientY)); };
        window.__pressed = []; window.__quick = document.querySelector('.ui-quick'); for (const type of ['pointerdown', 'pointerup', 'click']) window.addEventListener(type, said, {capture: true, once: true}); return true; })()`);
      await pressVisible('#command-list ' + selector);
      await waitFor(() => evaluate('!window.__quick.isConnected'), 'the row to run', 20).catch(async error => {
        throw new Error(`${error.message}: quick actions is still open after the press on ${selector}. The press: ${JSON.stringify(await evaluate('window.__pressed'))}; the rows: ${await evaluate(`[...document.querySelectorAll('#command-list [data-palette]')].map(e => e.dataset.action).join()`)}`);
      });
    };
    const chooseView = async view => {
      if (await evaluate("document.querySelector('.studio')?.dataset.panel === 'folded'")) await pressVisible('.ui-cluster-left [data-action="panels-all"]');
      await pressVisible('[data-action="panel-view"][data-view="'+view+'"]');
    };
    /** Puts a board an older app made from sections (tests/fixtures/section-board.json) on Home: nothing on screen makes one now. */
    const seedSectionBoard = async ({welcomed = false} = {}) => {
      const project = JSON.parse(readFileSync(new URL('../../tests/fixtures/section-board.json', import.meta.url), 'utf8'));
      await evaluate(`(() => { const key = 'aphrodite-project-library-v1', now = new Date().toISOString(), project = ${JSON.stringify(project)};
        const library = JSON.parse(localStorage.getItem(key) ?? '{"version":1,"entries":[]}');
        library.entries = [{project, createdAt: now, updatedAt: now, pinned: false, archived: false}, ...library.entries.filter(e => e.project.id !== project.id)];
        localStorage.setItem(key, JSON.stringify(library)); if (${welcomed}) localStorage.setItem('aphrodite-onboarding-v1', JSON.stringify({welcomed: true})); return true; })()`);
      await reload();
    };
    const openSectionBoard = async () => {
      await seedSectionBoard({welcomed: true});
      await pressVisible('[data-action="hub-open"][data-id="section-board"]');
      await waitFor(() => evaluate("document.querySelector('#app').dataset.screen === 'editor'"), 'the section board', 30);
    };
    /** Makes a board from Home, with the first-run sheet put away. */
    const openNewBoard = async name => {
      await personClicks('welcome-dismiss');
      await sleep(300);
      await personClicks('new-project');
      await sleep(400);
      if (!await personSubmits('#new-project-form', {name})) throw new Error('the new board form is not on screen');
      await waitFor(() => evaluate("document.querySelector('#app').dataset.screen === 'editor'"), 'the new board', 30);
      await sleep(500);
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
    return {pressVisible,chooseQuick,chooseView,seedSectionBoard,openSectionBoard,openNewBoard,evaluate, send, on, reload, agent, personClicks, personPresses, personSubmits, personTypes, presses, close};
  } catch (error) {
    close();
    throw error;
  }
}

/** Runs named checks in order, reporting each, and exits non-zero if any failed. */
export async function runChecks(checks, close) {
  let failed = 0;
  for (const [name, fn] of checks) {
    try { await fn(); console.log(`  ok   ${name}`); }
    catch (error) { failed++; console.log(`  FAIL ${name}\n       ${error.message}`); }
  }
  console.log(failed ? `\n${failed} of ${checks.length} checks failed` : `\nall ${checks.length} checks passed`);
  close();
  process.exit(failed ? 1 : 0);
}
