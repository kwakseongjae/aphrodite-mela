import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {agentCommandRefusal, agentControlRefusal, agentMayPress, commands, commandById, defaultAgentControlRefusal, filePickerNotice, loopbackRoutes, mcpTools, personOnlyRow, type Row} from '../src/agent/commands.mjs';
import * as commandsMod from '../src/agent/commands.mjs';
import * as authorityMod from '../src/agent/authority';
import {DOOR_ERROR, doorActions, humanOnlyActions, humanOnlyError} from '../src/agent/authority';
import {parseAgentCommand, REMOVED_COMMAND} from '../src/agent/bridge';
import {renderApplyOps, renderChannelRoutes, renderChannelSummary, renderCommandTableMarkdown, renderGuideTools, renderMcpReadmeTools, syncAgentChannel, syncMcpReadme} from '../src/agent/docs.mjs';
import {guideFor, playbook, toolList} from '../src/agent/guide';
// @ts-expect-error — the MCP server is plain ESM, deliberately dependency-free
import {prompts} from '../mcp/aphrodite-mcp/prompts.mjs';
import {opKinds} from '../src/agent/ops';
import {BLANKET_READ, BLANKET_READ_SAMPLES} from './support/blanket-read';

const readme = () => readFileSync(new URL('../mcp/aphrodite-mcp/README.md', import.meta.url), 'utf8');
const channel = () => readFileSync(new URL('../docs/AGENT-CHANNEL.md', import.meta.url), 'utf8');
const quickstart = () => readFileSync(new URL('../docs/QUICKSTART.md', import.meta.url), 'utf8');

const inputKeys = (row: Row): string[] => Object.keys((row.input?.properties as Record<string, unknown> | undefined) ?? {});

const rowEntryIn = (doc: string, id: string): string => {
  const lines = doc.split('\n');
  const idx = lines.findIndex(line => line.includes(`\`${id}\``));
  return idx < 0 ? '' : lines.slice(idx, idx + 3).join('\n');
};

test('the agent guide lists every row with its name, description and input from the table', () => {
  const guide = guideFor({
    mode: 'design', holder: null, projectName: '빛공방', pageCount: 2,
    choice: 'none', canWrite: false, askedRecently: false,
  });
  assert.ok(guide.includes(toolList), 'guideFor includes the generated tool list');
  for (const row of commands) {
    const entry = rowEntryIn(toolList, row.id);
    assert.ok(entry, `guide toolList must include row ${row.id}`);
    if (row.mcp) {
      const toolIdx = toolList.indexOf(`- \`${row.mcp.name}\` — ${row.mcp.title}`);
      assert.ok(toolIdx >= 0, `guide must list MCP tool ${row.mcp.name}`);
      const block = toolList.slice(toolIdx, toolList.indexOf('\n- ', toolIdx + 1) > 0 ? toolList.indexOf('\n- ', toolIdx + 1) : undefined);
      assert.ok(block.includes('Input:'), `${row.mcp.name} must show its input in the guide`);
      for (const key of inputKeys(row)) assert.ok(block.includes(key), `${row.mcp.name} must list input key "${key}" in the guide`);
    }
    const desc = row.mcp ? row.mcp.title : row.label.en;
    assert.ok(entry.includes(desc) || toolList.includes(desc), `guide must describe ${row.id}`);
    for (const key of inputKeys(row)) assert.ok(entry.includes(key), `guide entry for ${row.id} must list input key "${key}"`);
  }
});

test('the MCP README lists every row with its name, description and input, generated from the table', () => {
  const doc = readme();
  for (const marker of ['mcp-tools', 'command-table']) {
    assert.ok(doc.includes(`<!-- generated:${marker}:start -->`), `README missing ${marker} start marker`);
    assert.ok(doc.includes(`<!-- generated:${marker}:end -->`), `README missing ${marker} end marker`);
  }
  for (const row of commands) {
    const entry = rowEntryIn(doc, row.id);
    assert.ok(entry, `MCP README must include row ${row.id}`);
    if (row.mcp) assert.ok(doc.includes(`| \`${row.mcp.name}\` |`), `MCP README must list tool ${row.mcp.name}`);
    const desc = row.mcp ? row.mcp.title : row.label.en;
    assert.ok(entry.includes(desc), `MCP README row ${row.id} must include description "${desc}"`);
    for (const key of inputKeys(row)) assert.ok(entry.includes(key), `MCP README row ${row.id} must list input key "${key}"`);
  }
});

test('docs/AGENT-CHANNEL.md lists every row with its name, description and input, and holds no stale hand-written counts', () => {
  const doc = channel();
  for (const marker of ['door-actions', 'channel-summary', 'routes', 'apply-ops', 'command-table', 'mcp-count']) {
    assert.ok(doc.includes(`<!-- generated:${marker}:start -->`), `AGENT-CHANNEL.md missing ${marker} start marker`);
    assert.ok(doc.includes(`<!-- generated:${marker}:end -->`), `AGENT-CHANNEL.md missing ${marker} end marker`);
  }
  assert.ok(doc.includes(`**${loopbackRoutes().length} routes**`));
  assert.ok(doc.includes(`**${mcpTools().length} MCP tools**`));
  assert.ok(doc.includes(`**${opKinds.length} apply ops**`));
  assert.ok(doc.includes(`${mcpTools().length} 도구`), 'AGENT-CHANNEL.md MCP section carries the generated tool count');
  const applySchemaOps = (commandById['edit.apply'].input.properties as {ops: {items: {properties: {op: {enum: string[]}}}}}).ops.items.properties.op.enum;
  assert.deepEqual([...applySchemaOps].sort(), [...opKinds].sort(), 'edit.apply schema ops match opKinds');
  for (const row of commands) {
    const entry = rowEntryIn(doc, row.id);
    assert.ok(entry, `AGENT-CHANNEL.md must include row ${row.id}`);
    if (row.route) assert.ok(entry.includes(row.route.path), `AGENT-CHANNEL.md row ${row.id} must name route ${row.route.path}`);
    if (row.mcp) assert.ok(entry.includes(row.mcp.name), `AGENT-CHANNEL.md row ${row.id} must name tool ${row.mcp.name}`);
    const desc = row.mcp ? row.mcp.title : row.label.en;
    assert.ok(entry.includes(desc), `AGENT-CHANNEL.md row ${row.id} must include description "${desc}"`);
    for (const key of inputKeys(row)) assert.ok(entry.includes(key), `AGENT-CHANNEL.md row ${row.id} must list input key "${key}"`);
  }
});

const stripGenerated = (doc: string) => doc.replace(/<!-- generated:[\w-]+:start -->[\s\S]*?<!-- generated:[\w-]+:end -->/g, '');
const PLURAL_WORD = '(?:zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:-(?:one|two|three|four|five|six|seven|eight|nine))?';
const HAND_WRITTEN_COUNT = new RegExp(
  `(?:\\b(?:\\d+|${PLURAL_WORD})\\s+(?:(?:mcp|loopback|agent)\\s+)?(?:routes?|tools?|endpoints?|(?:apply\\s+)?ops?|operations?)\\b|\\d+\\s*(?:개(?:의)?\\s*)?(?:도구|라우트|경로|연산))`,
  'i',
);

test('no hand-written count of routes, tools or operations appears outside generated regions (O8)', () => {
  // Prove the detector itself catches numeric, word and Korean phrasings outside generated blocks.
  for (const sample of [
    'The channel has 23 routes and 11 tools.',
    'Ships twenty tools over stdio.',
    '채널에는 20 도구가 있다.',
    'Supports 10 apply ops and 12 operations.',
    'Twenty-seven MCP tools.',
  ]) {
    assert.match(sample, HAND_WRITTEN_COUNT, `detector must catch: ${sample}`);
  }
  for (const [name, doc] of [
    ['docs/AGENT-CHANNEL.md', channel()],
    ['mcp/aphrodite-mcp/README.md', readme()],
    ['docs/QUICKSTART.md', quickstart()],
  ] as const) {
    const outside = stripGenerated(doc);
    assert.doesNotMatch(outside, HAND_WRITTEN_COUNT, `${name} must not write route/tool/operation counts by hand outside generated regions`);
  }
});

test('docs/AGENT-CHANNEL.md lists every door action and every shell/JS example parses with required revision and ids (L2)', () => {
  const doc = channel();
  // Door actions list (generated on line 8) must include every door action including agent-connect.
  const doorLine = doc.split('\n').find(l => l.includes('허용 목록은 사람만 바꾼다')) ?? '';
  assert.ok(doorLine, 'door actions bullet exists in docs/AGENT-CHANNEL.md');
  for (const act of doorActions) {
    assert.ok(doorLine.includes(`\`${act}\``), `door actions bullet must name ${act}: ${doorLine}`);
  }

  // Every curl example in docs/AGENT-CHANNEL.md parses through parseAgentCommand and carries base_revision for edits.
  const curlLines = doc.split('\n').filter(l => /^curl\b/.test(l) && l.includes('$BASE/agent/'));
  assert.ok(curlLines.length >= 3, `expected at least 3 curl examples, found ${curlLines.length}`);
  for (const line of curlLines) {
    const route = line.match(/"\$BASE\/agent\/([a-z]+)"/);
    assert.ok(route, `curl example names a route: ${line}`);
    const kind = route[1];
    const bodyMatch = line.match(/-d\s+'(\{.*\})'\s*$/);
    const payload = bodyMatch ? JSON.parse(bodyMatch[1]) : {};
    const parsed = parseAgentCommand(kind, payload);
    assert.ok('command' in parsed, `curl example failed to parse (${line}): ${'error' in parsed ? parsed.error : ''}`);
    if (kind === 'command' || kind === 'act' || kind === 'edit' || kind === 'apply' || kind === 'system' || kind === 'rename') {
      assert.ok('base_revision' in payload && typeof payload.base_revision === 'string' && payload.base_revision.length > 0, `edit curl example must include base_revision: ${line}`);
    }
  }

  // Every window.aphroditeAgent.run(...) example in docs/AGENT-CHANNEL.md parses and carries base_revision for edits.
  const jsCalls = [...doc.matchAll(/window\.aphroditeAgent\.run\(\s*'([a-z]+)'(?:\s*,\s*(\{[^\n]*\}))?\s*\)/g)];
  assert.ok(jsCalls.length >= 3, `expected at least 3 window.aphroditeAgent.run examples, found ${jsCalls.length}`);
  for (const [line, kind, rawObj] of jsCalls) {
    const payload = rawObj ? Function(`"use strict"; return (${rawObj});`)() : {};
    const parsed = parseAgentCommand(kind, payload);
    assert.ok('command' in parsed, `JS example failed to parse (${line}): ${'error' in parsed ? parsed.error : ''}`);
    if (kind === 'command' || kind === 'act' || kind === 'edit' || kind === 'apply' || kind === 'system' || kind === 'rename') {
      assert.ok('base_revision' in payload && typeof payload.base_revision === 'string' && payload.base_revision.length > 0, `edit JS example must include base_revision: ${line}`);
    }
  }
});

test('generated sections in mcp/aphrodite-mcp/README.md and docs/AGENT-CHANNEL.md match src/agent/docs.mjs byte for byte', () => {
  assert.equal(readme(), syncMcpReadme(readme()), 'mcp/aphrodite-mcp/README.md drifted — run: node scripts/generate-agent-docs.mjs');
  assert.equal(channel(), syncAgentChannel(channel()), 'docs/AGENT-CHANNEL.md drifted — run: node scripts/generate-agent-docs.mjs');
});

test('generated documents and the judge share one person-only predicate and agree on every row (M5)', () => {
  const isPersonOnly = (commandsMod as Record<string, unknown>).isPersonOnlyRow as ((row: Row) => boolean) | undefined;
  assert.equal(typeof isPersonOnly, 'function', 'commands.mjs exports one shared isPersonOnlyRow(row)');
  assert.equal((authorityMod as Record<string, unknown>).isPersonOnlyRow, isPersonOnly, 'authority.ts exposes the exact same isPersonOnlyRow predicate');

  const docsSrc = readFileSync(new URL('../src/agent/docs.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(docsSrc, /row\.author\s*===\s*'person-only'/, 'docs.mjs must not inspect row.author directly');
  assert.match(docsSrc, /\bisPersonOnlyRow\(/, 'docs.mjs calls the shared isPersonOnlyRow predicate');

  const channelDoc = channel();
  const readmeDoc = readme();
  const chromeRows = commands.filter(r => r.grade === 'chrome');
  assert.deepEqual(
    chromeRows.filter(r => isPersonOnly!(r)).map(r => r.id),
    ['chrome.view-only'],
    'only chrome.view-only is a person-only chrome row',
  );
  assert.equal(
    chromeRows.filter(r => !isPersonOnly!(r)).length,
    chromeRows.length - 1,
    'every other chrome row (15 of 16, including chrome.shortcuts) is not person-only',
  );
  assert.equal(isPersonOnly!(commandById['chrome.shortcuts']), false, 'chrome.shortcuts is not person-only');
  assert.equal(agentMayPress('shortcuts'), false, 'chrome.shortcuts cannot be pressed by an agent');
  const pressableRows = commands
    .map(r => ({id: r.id, controls: [...new Set(r.controls.flatMap(c => c.kind === 'action' && c.agentPress === true ? [c.name] : []))]}))
    .filter(x => x.controls.length > 0);
  assert.deepEqual(
    pressableRows,
    [
      {id: 'chrome.page-switch', controls: ['page']},
      {id: 'edit.undo', controls: ['undo']},
      {id: 'edit.redo', controls: ['redo']},
      {id: 'outside.project-open', controls: ['hub-open']},
      {id: 'chrome.select', controls: ['select']},
      {id: 'chrome.zoom', controls: ['zoom-fit']},
    ],
    'only the six rows holding an agentPress control can be acted on by agents',
  );
  assert.deepEqual(
    chromeRows.filter(r => r.controls.some(c => c.kind === 'action' && agentMayPress(c.name))).map(r => r.id),
    ['chrome.page-switch', 'chrome.select', 'chrome.zoom'],
    'among chrome rows, only chrome.page-switch, chrome.select and chrome.zoom hold a control an agent can act on',
  );

  for (const row of commands) {
    const judgePersonOnly = isPersonOnly!(row);
    const actions = row.controls.filter(c => c.kind === 'action');
    if (judgePersonOnly && actions.length > 0) {
      for (const a of actions) assert.equal(personOnlyRow(a.name), row.id, `${row.id}/${a.name} refused as person-only by judge`);
    }
    if (!judgePersonOnly && actions.length > 0) {
      const nonPersonOnly = actions.filter(a => a.author !== 'person-only');
      for (const a of nonPersonOnly) assert.equal(personOnlyRow(a.name), undefined, `${row.id}/${a.name} is not person-only`);
    }

    const pressControls = [...new Set(row.controls.flatMap(c => c.kind === 'action' && c.agentPress === true ? [c.name] : []))];
    const expectedChannelCell = !row.mcp && !row.route
      ? (judgePersonOnly ? 'screen (person-only)' : pressControls.length ? `screen (agent press: ${pressControls.map(n => `\`${n}\``).join(', ')})` : 'screen')
      : null;
    if (expectedChannelCell) {
      for (const [label, doc] of [['docs/AGENT-CHANNEL.md', channelDoc], ['mcp/aphrodite-mcp/README.md', readmeDoc]] as const) {
        const line = doc.split('\n').find(l => l.startsWith(`| \`${row.id}\` |`));
        assert.ok(line, `${label} contains row ${row.id}`);
        assert.equal(line.split('|')[2].trim(), expectedChannelCell, `${label} disagrees with judge on ${row.id}: ${line}`);
      }
      const guideLine = toolList.split('\n').find(l => l.startsWith(`- \`${row.id}\` (`));
      assert.ok(guideLine, `guide toolList contains ${row.id}`);
      assert.equal(guideLine.includes(', person-only)'), judgePersonOnly, `guide disagrees with judge on ${row.id}: ${guideLine}`);
      if (!judgePersonOnly && pressControls.length) {
        assert.equal(guideLine.includes(`, agent press: ${pressControls.join(', ')})`), true, `guide lists agent press controls on ${row.id}: ${guideLine}`);
      }
    }
  }
});

test('connection docs, authority errors, word catalogue, and dialogs do not claim blanket reading after find and screenshot require permission (F, Opus #8)', () => {
  const mainTs = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const authorityTs = readFileSync(new URL('../src/agent/authority.ts', import.meta.url), 'utf8');
  const wordsTs = readFileSync(new URL('../src/ui/words.ts', import.meta.url), 'utf8');
  const readmeDoc = readme();
  const channelDoc = channel();
  // Prove the detector itself catches English and Korean variants beyond fixed strings.
  for (const sample of BLANKET_READ_SAMPLES) {
    assert.match(sample, BLANKET_READ, `detector must catch variant: ${sample}`);
  }
  for (const [name, text] of [
    ['mcp/aphrodite-mcp/README.md', readmeDoc],
    ['docs/AGENT-CHANNEL.md', channelDoc],
    ['src/agent/commands.mjs', readFileSync(new URL('../src/agent/commands.mjs', import.meta.url), 'utf8')],
    ['src/agent/authority.ts', authorityTs],
    ['src/ui/words.ts', wordsTs],
    ['src/main.ts', mainTs],
  ] as const) {
    assert.doesNotMatch(text, BLANKET_READ, `${name} still claims blanket reading instead of reading the open board`);
  }
  const guideBullet = channelDoc.split('\n').find(l => l.includes('GET /agent/guide')) ?? '';
  assert.ok(guideBullet, 'AGENT-CHANNEL.md has GET /agent/guide bullet');
  assert.doesNotMatch(guideBullet, /지금 상태\(어느 프로젝트,/, 'AGENT-CHANNEL.md must not claim guide unconditionally names the project on Home');
});

test('no agent-facing string (refusals, tool titles and descriptions, schemas, playbook, prompts, or generated docs) mentions palette', () => {
  const entries: Array<[string, string]> = [
    ['agentCommandRefusal', agentCommandRefusal],
    ['defaultAgentControlRefusal', defaultAgentControlRefusal],
    ['filePickerNotice', filePickerNotice],
    ...humanOnlyActions.map((name): [string, string] => [name, humanOnlyError(name)]),
    ['DOOR_ERROR', DOOR_ERROR],
    ['REMOVED_COMMAND', REMOVED_COMMAND],
    ['playbook', playbook],
    ['toolList', toolList],
    ['renderGuideTools()', renderGuideTools()],
    ['renderMcpReadmeTools()', renderMcpReadmeTools()],
    ['renderCommandTableMarkdown()', renderCommandTableMarkdown()],
    ['renderChannelRoutes()', renderChannelRoutes()],
    ['renderChannelSummary()', renderChannelSummary()],
    ['renderApplyOps()', renderApplyOps()],
    ['mcp/aphrodite-mcp/README.md', readme()],
    ['docs/AGENT-CHANNEL.md', channel()],
  ];
  for (const row of commands) {
    entries.push([`${row.id}.label`, JSON.stringify(row.label)]);
    entries.push([`${row.id}.input`, JSON.stringify(row.input)]);
    if (row.mcp) {
      entries.push([`${row.id}.mcp.title`, row.mcp.title]);
      entries.push([`${row.id}.mcp.description`, row.mcp.description]);
      entries.push([`${row.id}.mcp.annotations.title`, row.mcp.annotations.title]);
    }
    for (const c of row.controls) {
      if (c.kind === 'action') {
        if (c.refusal) entries.push([`${row.id}/${c.name}.refusal`, JSON.stringify(c.refusal)]);
        if (c.agentRefusal) entries.push([`${row.id}/${c.name}.agentRefusal`, c.agentRefusal]);
        const msg = agentControlRefusal(c.name);
        if (msg) entries.push([`agentControlRefusal(${c.name})`, msg]);
      }
    }
  }
  for (const prompt of prompts) {
    entries.push([`prompt:${prompt.name}.description`, prompt.description]);
    entries.push([`prompt:${prompt.name}.body`, JSON.stringify(prompt.build({}))]);
  }
  for (const [label, text] of entries) {
    assert.doesNotMatch(text, /\bpalette\b/i, `${label} must not mention "palette" to agents: ${text}`);
  }
});
