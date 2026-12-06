import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {commandById} from '../src/agent/commands.mjs';
import {parseAgentCommand} from '../src/agent/bridge';
import {gateFor, judge} from '../src/agent/authority';
import {keyboardBrowser} from './support/keyboard-browser';

const CLOSED = {mode: 'design' as const, holder: null, now: 1_700_000_000_000};
const oneSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;

test('read.screenshot is a read row with GET /agent/screenshot and aphrodite_get_screenshot', () => {
  const row = commandById['read.screenshot'];
  assert.ok(row, 'read.screenshot row exists');
  assert.equal(row.grade, 'read');
  assert.equal(row.kind, 'screenshot');
  assert.equal(row.route?.method, 'GET');
  assert.equal(row.route?.path, '/agent/screenshot');
  assert.equal(row.mcp?.name, 'aphrodite_get_screenshot');
  assert.equal(row.mcp?.annotations.readOnlyHint, true);
  assert.deepEqual((row.input.properties as {scale?: {enum?: number[]}}).scale?.enum, [1, 2]);
  assert.equal(judge(row.kind!, 'claude-code', CLOSED).allow, true, 'read row works with door closed');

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

test('the browser build answers aphrodite_get_screenshot in one sentence saying the desktop app is needed', async () => {
  const {page} = rig;
  await page.goto('http://localhost/');
  await page.locator('[data-action="welcome-sample"]').click();
  await page.locator('.space-frame.active').waitFor();
  await page.evaluate('scene.board()');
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
