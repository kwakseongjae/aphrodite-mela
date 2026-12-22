import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseAgentCommand, REMOVED_COMMAND} from '../src/agent/bridge';
import {isAgentSurface, agentDispatch} from '../src/agent/dispatch';
import {screenRefuses} from '../src/editor/screens';
import {normalizeCaller, gateFor, judge, judgeScreenVerb, screenVerbCall, isWrite, humanOnlyError, isHumanOnlyAction} from '../src/agent/authority';
import {gradeOfKind, personalSkillRow, personOnlyRow, personRefusal, commandById} from '../src/agent/commands.mjs';
import {playbook} from '../src/agent/guide';
import {initialProject} from '../src/model';
import {editorCalls, noop} from './support/editor-calls';

/* 0.3-N7b (+ fix 1 & fix 2): taste is dormant until board memory replaces it; dead taste derivation module is removed. */
test('aphrodite_get_taste always returns consent off on every transport and leaves taste.md untouched on disk', async () => {
  const expected = {
    consent: 'off',
    taste: null,
    note: 'This person has not turned taste on. There is nothing recorded — write in your own judgement, and do not ask them to turn it on.',
  };
  const tempHome = mkdtempSync(join(tmpdir(), 'aphrodite-taste-dormant-'));
  try {
    for (const consent of ['project', 'global'] as const) {
      const md = [
        '# Taste',
        'schema: aphrodite.taste/1',
        `consent: ${consent} · since 2026-09-14`,
        'updated: 2026-09-16',
        '',
        '## Chosen',
        '- Atelier — 2 of 3 projects (p1, p2)',
        '',
      ].join('\n');
      const tastePath = join(tempHome, `taste-${consent}.md`);
      writeFileSync(tastePath, md, 'utf8');
      const beforeBytes = readFileSync(tastePath);
      const calls: string[] = [];

      for (const nativeDesktop of [true, false]) {
        for (const surface of ['loopback', 'mcp', 'inApp'] as const) {
          const project = initialProject();
          const screen: Record<string, unknown> = {
            isAgentSurface, agentDispatch, halfPairIn: () => null, parseAgentCommand, REMOVED_COMMAND, normalizeCaller, noteCame: noop,
            uiLanguage: 'en',
            gateFor, judge, judgeScreenVerb, screenVerbCall, gradeOfKind, currentAuthority: () => ({mode: 'design', holder: null, now: Date.now(), allowed: []}),
            closer: {busy: () => false}, isWrite, isHumanOnlyAction, humanOnlyError, recordAnswers: () => undefined, personalSkillRow, personOnlyRow, personRefusal, askShown: () => false,
            connectionMode: () => 'design', screenRefuses,
            lease: null, nativeDesktop, screen: 'editor', project,
            connectedCommands: new WeakSet(),
            invoke: async (cmd: string) => { calls.push(cmd); return {markdown: md}; },
            archive: {
              readTaste: async () => { calls.push('readTaste'); return {markdown: md, taste: {consent}}; },
            },
            agentState: noop,
          };
          editorCalls(['async function runAgentCommand('], screen);
          const reply = await (screen.runAgentCommand as Function)('taste', {}, 'claude-code', surface);
          assert.deepEqual(JSON.parse(JSON.stringify(reply)), expected, `consent=${consent} desktop=${nativeDesktop} surface=${surface}`);
        }
      }
      assert.deepEqual(calls, [], `no taste IPC or reader ran for consent=${consent}`);
      assert.deepEqual(readFileSync(tastePath), beforeBytes, `taste.md (${consent}) is byte-identical`);
    }
  } finally {
    rmSync(tempHome, {recursive: true, force: true});
  }
});

test('unreachable taste UI, dead taste.ts, pointer-editor report option, Rust IPC, CSS, and outside.taste are removed while docs say taste is paused', () => {
  assert.equal(commandById['outside.taste'], undefined, 'outside.taste is removed from commands.mjs');
  assert.ok(commandById['read.taste'], 'read.taste / aphrodite_get_taste stays in commands.mjs');
  assert.equal(existsSync(new URL('../src/design/taste.ts', import.meta.url)), false, 'dead src/design/taste.ts is removed');
  assert.equal(existsSync(new URL('../src-tauri/src/taste.rs', import.meta.url)), false, 'src-tauri/src/taste.rs is removed');
  const pointerEditor = readFileSync(new URL('../src/editor/pointer-editor.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(pointerEditor, /\breport\??\s*[:.(]/, 'dead report option is removed from src/editor/pointer-editor.ts');
  const rustMain = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  assert.doesNotMatch(rustMain, /\bmod taste\b|taste_read|taste_write|taste_forget/, 'Rust registers no taste commands');
  const archive = readFileSync(new URL('../src/workspace/archive.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(archive, /tasteModal|setTasteConsent|taste-consent|taste-forget|taste_read|taste_write|taste_forget/, 'archive.ts has no taste UI or IPC');
  const style = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(style, /\.taste-/, 'src/style.css has no .taste-* rules');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(main, /archive\.readTaste|archive\.taste\(|taste_read|taste_write|taste_forget/, 'main.ts never reads or writes taste files');
  const tasteDesc = commandById['read.taste'].mcp?.description ?? '';
  assert.match(tasteDesc, /\bpaused\b/i, 'read.taste tool description says taste is paused');
  assert.doesNotMatch(tasteDesc, /Use it to choose defaults/i, 'read.taste tool description does not tell agents to use a dormant feature');

  const playbookLine = playbook.split('\n').find(l => l.includes('aphrodite_get_taste')) ?? '';
  assert.match(playbookLine, /\bpaused\b/i, 'playbook line says taste is paused');
  assert.doesNotMatch(playbook, /Use it to choose defaults/i, 'playbook does not tell agents to use dormant taste');

  const readmeDoc = readFileSync(new URL('../mcp/aphrodite-mcp/README.md', import.meta.url), 'utf8');
  const readmeToolRow = readmeDoc.split('\n').find(l => l.startsWith('| `aphrodite_get_taste` |')) ?? '';
  const readmeTableRow = readmeDoc.split('\n').find(l => l.startsWith('| `read.taste` |')) ?? '';
  assert.match(readmeToolRow, /\bpaused\b/i, 'MCP README tool row says taste is paused');
  assert.match(readmeTableRow, /\bpaused\b/i, 'MCP README command table row says taste is paused');
  assert.doesNotMatch(readmeDoc, /Use it to choose defaults/i, 'MCP README does not tell agents to use dormant taste');

  const channelDoc = readFileSync(new URL('../docs/AGENT-CHANNEL.md', import.meta.url), 'utf8');
  assert.match(channelDoc, /\/agent\/taste[^\n]*(일시 중지|paused)/i, 'AGENT-CHANNEL.md says taste is paused');
  assert.doesNotMatch(channelDoc, /Use it to choose defaults/i, 'AGENT-CHANNEL.md does not tell agents to use dormant taste');
});
