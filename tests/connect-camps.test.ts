import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {agentDispatch, personAt, PERSON, type Dispatch} from '../src/agent/dispatch';
import {connectSelected, reconnectTool, disconnectTool, inspectTool, readLimits, toolVersion, otherToolPrompt} from '../src/connect/index';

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
  const manifest = readFileSync('src-tauri/bin/mcp-manifest.json','utf8');
  const bridge = readFileSync('src-tauri/src/agent.rs','utf8');
  for (const name of ['connect_selected','connect_reconnect','connect_disconnect','connect_inspect','connect_limits','connect_version']) {
    assert.ok(!manifest.includes(name) && !bridge.includes(name));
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
