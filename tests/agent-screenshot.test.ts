import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {commandById} from '../src/agent/commands.mjs';
import {parseAgentCommand} from '../src/agent/bridge';
import {gateFor, judge} from '../src/agent/authority';
import {keyboardBrowser} from './support/keyboard-browser';

const CLOSED = {mode: 'design' as const, holder: null, now: 1_700_000_000_000};
const oneSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;
const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
};

test('read.screenshot is a read row with GET /agent/screenshot and aphrodite_get_screenshot', () => {
  const row = commandById['read.screenshot'];
  assert.ok(row, 'read.screenshot row exists');
  assert.equal(row.grade, 'read');
  assert.equal(row.needsAllowed, true, 'read.screenshot stays grade read with needsAllowed flag');
  assert.equal(row.kind, 'screenshot');
  assert.equal(row.route?.method, 'GET');
  assert.equal(row.route?.path, '/agent/screenshot');
  assert.equal(row.mcp?.name, 'aphrodite_get_screenshot');
  assert.equal(row.mcp?.annotations.readOnlyHint, true);
  assert.deepEqual((row.input.properties as {scale?: {enum?: number[]}}).scale?.enum, [1, 2]);
  const closedVerdict = judge(row.kind!, 'claude-code', CLOSED);
  assert.equal(closedVerdict.allow, false, 'read.screenshot requires an allowed connection');
  assert.equal(!closedVerdict.allow && closedVerdict.status, 423);
  assert.equal(judge(row.kind!, 'claude-code', {mode: 'connected', holder: null, now: CLOSED.now, allowed: ['claude-code']}).allow, true);

  const agentRs = readFileSync(new URL('../src-tauri/src/agent.rs', import.meta.url), 'utf8');
  assert.ok(agentRs.includes('"GET /agent/screenshot",'), 'Rust bridge serves GET /agent/screenshot');
  const mainRs = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  assert.ok(mainRs.includes('snapshot::screenshot_window'), 'Tauri registers snapshot::screenshot_window');
});

test('screenshot parser accepts scale 1 or 2 and refuses anything else', () => {
  for (const [input, expected] of [
    [{}, 1],
    [{scale: 1}, 1],
    [{scale: 2}, 2],
    [{scale: '1'}, 1],
    [{scale: '2'}, 2],
  ] as const) {
    const parsed = parseAgentCommand('screenshot', input);
    assert.ok('command' in parsed, `${JSON.stringify(input)}: ${'error' in parsed ? parsed.error : ''}`);
    assert.deepEqual(parsed.command, {kind: 'screenshot', scale: expected});
    assert.equal(gateFor(parsed.command), 'screenshot');
  }
  for (const bad of [{scale: 0}, {scale: 3}, {scale: 1.5}, {scale: -1}, {scale: 'high'}, {scale: true}]) {
    const parsed = parseAgentCommand('screenshot', bad);
    assert.ok('error' in parsed, `${JSON.stringify(bad)} must be refused`);
    assert.match(parsed.error, /1 or 2/);
  }
});

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.browser.close(); });

test('aphrodite_get_screenshot refuses with 423 when disconnected and answers desktop-only once allowed', async () => {
  const {page} = rig;
  await page.goto('http://localhost/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
  await page.goto('http://localhost/');
  await page.locator('[data-action="welcome-sample"]').click();
  await page.locator('.space-frame.active').waitFor();
  await page.evaluate('scene.board()');
  // Disconnected: 423 with its own connection sentence (not "writing is off") on every surface.
  for (const surface of ['loopback', 'mcp', 'inApp']) {
    const refused = await page.evaluate<{error?: string; status?: number}>(
      `window.aphroditeAgent.run('screenshot', {scale: 2}, 'claude-code', ${JSON.stringify(surface)})`,
    );
    assert.equal(refused.status, 423, `${surface}: ${JSON.stringify(refused)}`);
    assert.doesNotMatch(refused.error ?? '', /writing is off/i);
    assert.match(refused.error ?? '', /not connected/i);
  }
  // Allowed: browser build reaches the desktop-only refusal in one sentence.
  await page.evaluate('scene.mark()');
  for (const surface of ['loopback', 'mcp', 'inApp']) {
    const got = await page.evaluate<{error?: string; status?: number}>(
      `window.aphroditeAgent.run('screenshot', {scale: 2}, 'claude-code', ${JSON.stringify(surface)})`,
    );
    assert.ok(got.error, `${surface}: ${JSON.stringify(got)}`);
    assert.equal(got.status, undefined, `${surface} is a read, not refused by the door`);
    assert.equal(oneSentence(got.error), 1, `${surface} must answer in one sentence: ${got.error}`);
    assert.match(got.error, /desktop app/i, surface);
  }
  await page.evaluate('scene.home()');
  const fromHome = await page.evaluate<{error?: string}>(`window.aphroditeAgent.run('screenshot', {scale: 1}, 'claude-code', 'mcp')`);
  assert.ok(fromHome.error);
  assert.equal(oneSentence(fromHome.error), 1);
  assert.match(fromHome.error, /desktop app/i);
});

test('screenshot paint wait skips frames when hidden and bounds withheld animation frames (H2, O8)', async () => {
  const {takeWindowScreenshot, waitForScreenshotPaint, SCREENSHOT_FRAME_BOUND_MS} = await import('../src/agent/screenshot');
  assert.ok(SCREENSHOT_FRAME_BOUND_MS > 0 && SCREENSHOT_FRAME_BOUND_MS <= 250, 'short frame wait bound');

  // When document.hidden is true, do not request animation frames at all and resolve immediately.
  let rafCalls = 0;
  const hiddenStart = Date.now();
  await withTimeout(waitForScreenshotPaint({
    hidden: true,
    raf: () => { rafCalls++; return rafCalls; },
    cancelRaf: () => {},
  }), 1000, 'hidden screenshot paint wait');
  assert.equal(rafCalls, 0, 'hidden window skips requestAnimationFrame');
  assert.ok(Date.now() - hiddenStart < 50, 'hidden wait returns immediately');

  // When frames are withheld (covered/minimised/other Space without document.hidden), race against the short bound.
  const cancelled: number[] = [];
  let nextId = 0;
  const withheldStart = Date.now();
  const reply = await withTimeout(takeWindowScreenshot(2, {
    nativeDesktop: true,
    hidden: false,
    boundMs: 40,
    raf: () => ++nextId,
    cancelRaf: id => { cancelled.push(id); },
    invoke: async (cmd, args) => {
      assert.equal(cmd, 'screenshot_window');
      assert.deepEqual(args, {scale: 2});
      return {png: 'iVBORw==', width: 2048, height: 1280, scale: 1.4222};
    },
  }), 1000, 'withheld-frame screenshot');
  const elapsed = Date.now() - withheldStart;
  assert.ok(elapsed < 500, `withheld frames must not hang (took ${elapsed}ms)`);
  assert.deepEqual(cancelled, [1], 'pending animation frame is cancelled when the timer wins');
  assert.deepEqual(reply, {ok: true, mime: 'image/png', png: 'iVBORw==', width: 2048, height: 1280, scale: 1.4222});

  // When frames arrive normally, wait for two frames and return the desktop reply.
  let frames = 0;
  const normal = await withTimeout(takeWindowScreenshot(1, {
    nativeDesktop: true,
    hidden: false,
    boundMs: 200,
    raf: cb => { frames++; queueMicrotask(cb); return frames; },
    cancelRaf: () => {},
    invoke: async () => ({png: 'AAAA', width: 1200, height: 800, scale: 1}),
  }), 1000, 'normal screenshot');
  assert.equal(frames, 2, 'two frames run when visible');
  assert.equal(normal.ok, true);
  assert.equal(normal.mime, 'image/png');
});

test('a bridge reply that fails to cross immediately sends a 500 fallback and logs the error (O2)', async () => {
  const {sendBridgeReply} = await import('../src/agent/screenshot');
  const calls: Array<{cmd: string; args: Record<string, unknown>}> = [];
  const logged: unknown[][] = [];
  await sendBridgeReply(
    42,
    {ok: true, broken: 'bad'},
    async (cmd, args) => {
      calls.push({cmd, args});
      if (calls.length === 1) throw new Error('lone surrogate cannot serialize');
      return undefined;
    },
    (...args) => logged.push(args),
  );
  assert.equal(calls.length, 2, 'failed reply immediately sends a fallback reply');
  assert.equal(calls[1].cmd, 'agent_bridge_reply');
  assert.equal(calls[1].args.id, 42);
  const fallback = calls[1].args.result as {error?: string; status?: number};
  assert.equal(fallback.status, 500);
  assert.ok(fallback.error && oneSentence(fallback.error) === 1, `one-sentence error: ${fallback.error}`);
  assert.equal(logged.length, 1, 'failure is logged');
});

test('src/main.ts wires screenshot paint wait and bridge-reply 500 fallback at runtime (F)', async () => {
  const desk = await keyboardBrowser();
  try {
    const {page} = desk;
    await page.addInitScript(`(() => {
      window.isTauri = true;
      localStorage.setItem('aphrodite-ui-language', 'en');
      localStorage.setItem('aphrodite-allowed-agents', JSON.stringify(['claude-code']));
      const callbacks = new Map();
      const listeners = {};
      const invokes = [];
      let cbSeq = 0;
      const mock = { invokes, listeners, failNextReply: false };
      window.__tauriMock = mock;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        transformCallback(fn) {
          const id = ++cbSeq;
          callbacks.set(id, fn);
          return id;
        },
        invoke(cmd, args) {
          invokes.push({ cmd, args });
          if (cmd === 'plugin:event|listen') {
            listeners[args.event] = callbacks.get(args.handler);
            return Promise.resolve(args.handler);
          }
          if (cmd === 'screenshot_window') {
            return Promise.resolve({ png: 'iVBORw==', width: 1280, height: 800, scale: args.scale });
          }
          if (cmd === 'agent_bridge_reply') {
            if (mock.failNextReply) {
              mock.failNextReply = false;
              return Promise.reject(new Error('IPC serialization failed'));
            }
            return Promise.resolve(null);
          }
          if (cmd === 'workspace_read') return Promise.resolve({ revision: 0, path: '/tmp/test', data: null });
          if (cmd === 'workspace_write') return Promise.resolve({ revision: 1 });
          if (cmd === 'agent_bridge_start') return Promise.resolve({ port: 0, token: 't', file: '/tmp/e' });
          if (cmd === 'opened_take') return Promise.resolve({ links: [], files: [] });
          if (cmd === 'image_library_list') return Promise.resolve({ dir: '', images: [] });
          if (cmd === 'references_list') return Promise.resolve([]);
          return Promise.resolve({});
        },
      };
    })();`);
    await page.goto('http://localhost/');
    await page.waitForFunction(() => typeof (window as unknown as {aphroditeAgent?: unknown}).aphroditeAgent === 'object');

    // 1. Hold main.ts screenshot wiring: with requestAnimationFrame withheld, screenshot still resolves within 1s via screenshot_window.
    const shot = await withTimeout(page.evaluate(`(async () => {
      const origRaf = window.requestAnimationFrame;
      let nextId = 0;
      window.requestAnimationFrame = () => ++nextId;
      try {
        return await window.aphroditeAgent.run('screenshot', { scale: 2 }, 'claude-code', 'loopback');
      } finally {
        window.requestAnimationFrame = origRaf;
      }
    })()`), 1000, 'runtime main.ts screenshot with withheld rAF') as Record<string, unknown>;
    assert.equal(shot.ok, true, `screenshot resolved cleanly: ${JSON.stringify(shot)}`);
    assert.equal(shot.mime, 'image/png');
    assert.equal(shot.scale, 2);

    // 2. Hold main.ts agent:command listener wiring: failing first agent_bridge_reply sends a 500 fallback immediately.
    const replies = await withTimeout(page.evaluate(`(async () => {
      const mock = window.__tauriMock;
      const listener = mock.listeners['agent:command'];
      if (!listener) throw new Error('agent:command listener was not registered');
      mock.invokes.length = 0;
      mock.failNextReply = true;
      await listener({ payload: { id: 77, kind: 'state', payload: {}, caller: 'claude-code' } });
      return mock.invokes.filter(i => i.cmd === 'agent_bridge_reply');
    })()`), 1000, 'runtime main.ts bridge reply 500 fallback') as Array<{cmd: string; args: Record<string, unknown>}>;
    assert.equal(replies.length, 2, `failed bridge reply must send a 500 fallback: ${JSON.stringify(replies)}`);
    assert.equal(replies[1].args.id, 77);
    const fallback = replies[1].args.result as {error?: string; status?: number};
    assert.equal(fallback.status, 500, JSON.stringify(replies[1]));
    assert.ok(fallback.error && oneSentence(fallback.error) === 1, `one-sentence error: ${fallback.error}`);
  } finally {
    await desk.browser.close();
  }
});
