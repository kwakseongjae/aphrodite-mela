import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loopbackRoutes} from '../src/agent/commands.mjs';
import {schemeForIdentifier} from '../src/board-scheme.mjs';
import {buildIdentity} from '../scripts/preview-config.mjs';
import {toolManifest, tools, refusalText, FALLBACK_CALLER} from '../mcp/aphrodite-mcp/tools.mjs';
// @ts-expect-error — plain ESM sources of the MCP manifest
import {promptManifest, prompts} from '../mcp/aphrodite-mcp/prompts.mjs';
// @ts-expect-error — plain ESM sources of the MCP manifest
import {protocol} from '../mcp/aphrodite-mcp/protocol.mjs';
import {agentDispatch, personAt, PERSON, type Dispatch} from '../src/agent/dispatch';
import {connectSelected, reconnectTool, disconnectTool, inspectTool, readLimits, toolVersion, outcomeText, otherToolPrompt, type ConnectionOutcome} from '../src/connect/index';

test('all registration presses require the authenticated person dispatch before reaching IPC', async () => {
  const calls: Array<{name:string, args:Record<string,unknown>}> = [];
  const fake = {__APHRODITE_IMPORT__:'main-credential', __TAURI_INTERNALS__: {
    invoke: async (name:string, args:Record<string,unknown>) => {calls.push({name,args}); return []},
  }};
  const previous = Object.getOwnPropertyDescriptor(globalThis,'window');
  Object.defineProperty(globalThis,'window',{configurable:true,value:fake});
  try {
    for (const dispatch of [undefined, {author: PERSON, surface:'ui'} as Dispatch,
      ...(['loopback','mcp','inApp'] as const).map(surface => agentDispatch('tool',surface))]) {
      for (const call of [() => connectSelected(dispatch, [{tool:'codex'}]), () => reconnectTool(dispatch, {tool:'codex'}), () => disconnectTool(dispatch, 'codex'),
        () => inspectTool(dispatch,'claude_code'), () => readLimits(dispatch,'claude_code',true), () => toolVersion(dispatch,'codex',true)]) {
        await assert.rejects(call(), e => e === 'person_only');
      }
    }
    assert.equal(calls.length,0);
    const person = personAt({isTrusted:true});
    await connectSelected(person,[{tool:'grok_build'}]);
    await reconnectTool(person,{tool:'codex'});
    await disconnectTool(person,'claude_code');
    await inspectTool(person,'claude_code');
    await readLimits(person,'claude_code',true);
    await toolVersion(person,'codex',true);
    assert.deepEqual(calls.map(c=>c.name),['connect_selected','connect_reconnect','connect_disconnect','connect_inspect','connect_limits','connect_version']);
    assert.ok(calls.every(c=>c.args.shellKey==='main-credential'));
    calls.length = 0;
    await readLimits(undefined,'claude_code');
    await toolVersion(undefined,'grok_build');
    assert.deepEqual(calls, [
      {name:'connect_limits',args:{tool:'claude_code',refresh:false}},
      {name:'connect_version',args:{tool:'grok_build',allowCli:false}},
    ]);
  } finally {
    if (previous) Object.defineProperty(globalThis,'window',previous);
    else Reflect.deleteProperty(globalThis,'window');
  }
  const marker = 'APHRODITE_TEMPLATE_ARGUMENT';
  const routes = Object.fromEntries(tools.map(({name, route, body, params}) => {
    const select = (body || params) as {fields?: Record<string, unknown>} | undefined;
    return [name, {...route, fields: select?.fields || {}}];
  }));
  const templates = Object.fromEntries((prompts as Array<{name: string; arguments: Array<{name: string}>; build: (args?: Record<string, string>) => Array<{content: {text: string}}>}>).map(prompt => {
    const arg = prompt.arguments[0]?.name;
    return [prompt.name, {arg, empty: prompt.build()[0].content.text, parts: prompt.build(arg ? {[arg]: marker} : undefined)[0].content.text.split(marker)}];
  }));
  const manifest = JSON.stringify({
    ...protocol,
    fallbackCaller: FALLBACK_CALLER,
    tools: [toolManifest(), toolManifest(schemeForIdentifier(buildIdentity().identifier))],
    routes,
    loopbackRoutes: loopbackRoutes(),
    prompts: promptManifest(),
    templates,
    refused: refusalText({}, 403),
    board: refusalText({error: '', open: {name: marker}}, 403),
    boardWithId: refusalText({error: '', open: {name: marker, project_id: marker}}, 403),
  });
  const bridge = readFileSync('src-tauri/src/agent.rs','utf8');
  for (const name of ['connect_selected','connect_reconnect','connect_disconnect','connect_inspect','connect_limits','connect_version']) {
    assert.ok(!manifest.includes(name) && !bridge.includes(name), `${name} must stay off MCP and loopback`);
  }
});

test('the copied and displayed prompt uses the actual sidecar including shell metacharacters', async () => {
  const path = "/Applications/Art's Preview.app/Contents/MacOS/aphrodite-mcp";
  for (const language of ['en','ko'] as const) {
    const prompt = await otherToolPrompt(language, async () => path);
    assert.match(prompt, /aphrodite.*stdio/s);
    assert.ok(prompt.includes("'"+path.replaceAll("'", "'\"'\"'")+"'"));
    assert.match(prompt, language === 'en' ? /my user/ : /사용자 범위/);
  }
});

test('all eight connect sentences match the catalogue literally in both languages', async () => {
  const cases: Array<[ConnectionOutcome, string, string]> = [
    [{tool:'codex', state:'connected', code:'registered', needsRestart:false},
      'Connected.', '연결됐어요.'],
    [{tool:'codex', state:'connected', code:'registered', needsRestart:true},
      'Connected. Restart the tool if it was open.', '연결됐어요. 열려 있던 도구를 다시 시작해 주세요.'],
    [{tool:'codex', state:'disconnected', code:'removed', needsRestart:false},
      'Disconnected.', '연결을 끊었어요.'],
    [{tool:'codex', state:'disconnected', code:'removed', needsRestart:true},
      'Disconnected. Restart the tool if it was open.', '연결을 끊었어요. 열려 있던 도구를 다시 시작해 주세요.'],
    [{tool:'claude_desktop', state:'needs_confirmation', code:'confirmation_required', needsRestart:false},
      'Back up and replace the existing connection?', '기존 연결을 백업하고 바꿀까요?'],
    [{tool:'codex', state:'failed', code:'io', needsRestart:false},
      'Could not change the connection.', '연결 설정을 바꾸지 못했어요.'],
    [{tool:'claude_code', state:'failed', code:'cli_timeout', needsRestart:false},
      'The tool took too long to respond.', '도구가 제시간에 응답하지 않았어요.'],
    [{tool:'claude_desktop', state:'failed', code:'backup_unavailable', needsRestart:false},
      'The existing connection could not be backed up.', '기존 연결을 백업할 수 없어요.'],
  ];
  for (const [outcome, en, ko] of cases) {
    assert.equal(outcomeText(outcome, 'en'), en);
    assert.equal(outcomeText(outcome, 'ko'), ko);
  }
  const plain = '/Applications/Aphrodite.app/Contents/MacOS/aphrodite-mcp';
  assert.equal(await otherToolPrompt('en', async () => plain),
    `Add Aphrodite as an MCP server.\nName: aphrodite · Type: stdio\nCommand: ${plain}\nAdd it for my user, and tell me if I need to restart.`);
  assert.equal(await otherToolPrompt('ko', async () => plain),
    `Aphrodite를 MCP 서버로 연결해 줘.\n이름: aphrodite · 방식: stdio\n실행할 것: ${plain}\n사용자 범위로 추가하고, 다시 시작해야 하면 알려 줘.`);
});

test('an npm tool gets its installed module URL and the pinned entry bytes', async () => {
  const {mkdtempSync, writeFileSync, openSync, closeSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {execFileSync} = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(),'aphrodite-node-entry-'));
  try {
    const entry = join(dir,'installed tool.mjs');
    writeFileSync(join(dir,'version.mjs'),"export const version = '1.2.3'");
    writeFileSync(entry,"throw Error('this later version was not selected')");
    const pinned = join(dir,'verified-entry');
    writeFileSync(pinned,"import {version} from './version.mjs'; console.log(version, process.argv[2])");
    const fd = openSync(pinned,'r');
    try {
      const boot = readFileSync('src-tauri/src/connect/node_entry.mjs','utf8');
      const version = execFileSync(process.execPath,['--input-type=module','--eval',boot,'--',entry,'--version'],{
        cwd:dir, env:{HOME:dir}, stdio:['ignore','pipe','pipe',fd], timeout:10_000, encoding:'utf8',
      });
      assert.equal(version.trim(),'1.2.3 --version');
    } finally {closeSync(fd)}
  } finally {rmSync(dir,{recursive:true,force:true})}
});
