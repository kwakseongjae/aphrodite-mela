import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {commands, commandById, loopbackRoutes, mcpTools, personOnlyRow, type Row} from '../src/agent/commands.mjs';
import * as commandsMod from '../src/agent/commands.mjs';
import * as authorityMod from '../src/agent/authority';
import {syncAgentChannel, syncMcpReadme} from '../src/agent/docs.mjs';
import {guideFor, toolList} from '../src/agent/guide';
import {opKinds} from '../src/agent/ops';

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
    approved: false, canWrite: false, askedRecently: false,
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
  for (const marker of ['channel-summary', 'routes', 'apply-ops', 'command-table', 'mcp-count']) {
    assert.ok(doc.includes(`<!-- generated:${marker}:start -->`), `AGENT-CHANNEL.md missing ${marker} start marker`);
    assert.ok(doc.includes(`<!-- generated:${marker}:end -->`), `AGENT-CHANNEL.md missing ${marker} end marker`);
  }
  assert.ok(doc.includes(`**${loopbackRoutes().length} routes**`));
  assert.ok(doc.includes(`**${mcpTools().length} MCP tools**`));
  assert.ok(doc.includes(`**${opKinds.length} apply ops**`));
  assert.ok(doc.includes(`${mcpTools().length} 도구`), 'AGENT-CHANNEL.md MCP section carries the generated tool count');
  assert.doesNotMatch(doc, /\b20 도구\b/, 'stale hand-written count "20 도구" is gone');
  assert.doesNotMatch(quickstart(), /\btwenty tools\b/i, 'stale hand-written count "twenty tools" is gone from QUICKSTART.md');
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
  assert.equal(chromeRows.filter(r => !isPersonOnly!(r)).length, 14, 'fourteen chrome rows are usable by agents');
  assert.equal(isPersonOnly!(commandById['chrome.view-only']), true, 'chrome.view-only is person-only');

  for (const row of commands) {
    const judgePersonOnly = isPersonOnly!(row);
    const actions = row.controls.filter(c => c.kind === 'action');
    if (judgePersonOnly && actions.length > 0) {
      for (const a of actions) assert.equal(personOnlyRow(a.name), row.id, `${row.id}/${a.name} refused as person-only by judge`);
    }
    if (!judgePersonOnly && actions.length > 0) {
      const usable = actions.filter(a => a.author !== 'person-only');
      for (const a of usable) assert.equal(personOnlyRow(a.name), undefined, `${row.id}/${a.name} is usable by agents`);
    }

    const expectedChannelCell = !row.mcp && !row.route ? (judgePersonOnly ? 'screen (person-only)' : 'screen') : null;
    if (expectedChannelCell) {
      for (const [label, doc] of [['docs/AGENT-CHANNEL.md', channelDoc], ['mcp/aphrodite-mcp/README.md', readmeDoc]] as const) {
        const line = doc.split('\n').find(l => l.startsWith(`| \`${row.id}\` |`));
        assert.ok(line, `${label} contains row ${row.id}`);
        assert.equal(line.split('|')[2].trim(), expectedChannelCell, `${label} disagrees with judge on ${row.id}: ${line}`);
      }
      const guideLine = toolList.split('\n').find(l => l.startsWith(`- \`${row.id}\` (`));
      assert.ok(guideLine, `guide toolList contains ${row.id}`);
      assert.equal(guideLine.includes(', person-only)'), judgePersonOnly, `guide disagrees with judge on ${row.id}: ${guideLine}`);
    }
  }
});
