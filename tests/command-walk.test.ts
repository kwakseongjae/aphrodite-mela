import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {commands, commandById, inAppTools, loopbackRoutes, mcpTools, personOnlyRow, type Row} from '../src/agent/commands.mjs';
import {tools, toolManifest, toolByName} from '../mcp/aphrodite-mcp/tools.mjs';
import {parseAgentCommand} from '../src/agent/bridge';
import {gateFor, judge, type Authority} from '../src/agent/authority';
import {agentSurfaces} from '../src/agent/dispatch';
import {keyboardBrowser} from './support/keyboard-browser';

const NOW = 1_700_000_000_000;
const agentRs = readFileSync(new URL('../src-tauri/src/agent.rs', import.meta.url), 'utf8');
const bridgeTs = readFileSync(new URL('../src/agent/bridge.ts', import.meta.url), 'utf8');
const connectRs = readFileSync(new URL('../src-tauri/src/connect/commands.rs', import.meta.url), 'utf8');

const isPersonOnlyRow = (row: Row) => row.author === 'person-only' && row.grade !== 'chrome';

test('the surfaces column equals what is exposed on MCP, loopback, inApp and UI', () => {
  // 1. MCP surface
  const mcpRows = commands.filter(r => r.surfaces.mcp).sort((a, b) => a.mcp!.order - b.mcp!.order);
  assert.deepEqual(mcpRows.map(r => r.mcp!.name), mcpTools().map(t => t.name));
  assert.deepEqual(tools.map(t => t.name), mcpRows.map(r => r.mcp!.name));
  assert.deepEqual(toolManifest().map(t => t.name), mcpRows.map(r => r.mcp!.name));

  // 2. Loopback surface: matches Rust ROUTES and bridge parser cases
  const block = agentRs.slice(agentRs.indexOf('pub const ROUTES'), agentRs.indexOf('];', agentRs.indexOf('pub const ROUTES')));
  const rustRoutes = [...block.matchAll(/"((?:GET|POST) \/agent\/[a-z]+)"/g)].map(m => m[1]);
  assert.deepEqual(rustRoutes, loopbackRoutes());
  const routeKinds = new Set(loopbackRoutes().map(r => r.split('/agent/')[1]));
  const parseBlock = bridgeTs.slice(bridgeTs.indexOf('export function parseAgentCommand('));
  const parserKinds = new Set(
    [...parseBlock.matchAll(/case '([a-z]+)':/g)]
      .map(m => m[1])
      .filter(k => !['click', 'type', 'key', 'end'].includes(k)),
  );
  assert.deepEqual([...parserKinds].sort(), [...routeKinds].sort(), 'parseAgentCommand accepts exactly the loopback route kinds');

  // 3. inApp surface: projected directly by inAppTools()
  const inAppRows = commands.filter(r => r.surfaces.inApp).sort((a, b) => a.mcp!.order - b.mcp!.order);
  assert.deepEqual(inAppTools().map(t => t.name), inAppRows.map(r => r.mcp!.name));
  for (const row of inAppRows) {
    assert.ok(row.surfaces.mcp && row.surfaces.loopback, `${row.id}: inApp rows are a subset of mcp/loopback`);
    assert.notEqual(row.author, 'person-only', `${row.id}: inApp never exposes a person-only row`);
  }

  // 4. UI surface: every row with controls is marked ui, and non-ui rows have no controls
  for (const row of commands) {
    if (row.controls.length > 0) assert.equal(row.surfaces.ui, true, `${row.id} has controls so surfaces.ui must be true`);
    if (!row.surfaces.ui) assert.equal(row.controls.length, 0, `${row.id} has surfaces.ui=false so it must have no controls`);
  }
});

test('the table-driven walk checks every non-person-only row and every person-only row across all surfaces', async () => {
  const {page, browser} = await keyboardBrowser();
  try {
    await page.goto('http://localhost/');
    await page.evaluate('scene.dispatchBoard(false)');

    const run = (kind: string, payload: unknown, caller: string, surface: string) =>
      page.evaluate(
        ([k, p, c, s]) => (window as unknown as {aphroditeAgent: {run: (k: string, p: unknown, c: string, s: string) => Promise<Record<string, unknown>>}}).aphroditeAgent.run(k, p, c, s),
        [kind, payload, caller, surface] as const,
      );

    const reset = (names: string[], home = false) =>
      page.evaluate(
        ([n, h]) => (window as unknown as {scene: {resetDoor: (n: string[], h: boolean) => {blockId: string; pageId: string; projectId: string; revision: string}}}).scene.resetDoor(n, h),
        [names, home] as const,
      );

    // 1. Walk every routed row in the command table (non-person-only): permission verdict must match
    //    direct judge() across loopback, mcp and inApp, proving surface is not a permission boundary.
    const routedRows = commands.filter(r => !!r.route);
    assert.ok(routedRows.length > 0);
    for (const row of routedRows) {
      assert.notEqual(row.author, 'person-only', `${row.id} has a route and cannot be person-only`);
      const routeKind = row.route!.path.slice('/agent/'.length);

      const states: Array<{label: string; allowed: string[]; auth: Authority}> = [
        {label: 'closed', allowed: [], auth: {mode: 'design', holder: null, now: NOW}},
        {label: 'other-allowed', allowed: ['other-agent'], auth: {mode: 'connected', holder: null, now: NOW, allowed: ['other-agent']}},
        {label: 'astra-allowed', allowed: ['astra'], auth: {mode: 'connected', holder: null, now: NOW, allowed: ['astra']}},
      ];

      for (const state of states) {
        const verdicts: Array<number | 'allowed'> = [];
        for (const surface of agentSurfaces) {
          const ctx = await reset(state.allowed, false);
          const payload: Record<string, unknown> = {...(row.example ?? {})};
          if ('base_revision' in payload) payload.base_revision = ctx.revision;
          if ('page_id' in payload) payload.page_id = ctx.pageId;
          if ('blockId' in payload) payload.blockId = ctx.blockId;
          if (routeKind === 'archive' || routeKind === 'restore') payload.project_id = ctx.projectId;
          if (routeKind === 'rename') payload.project_id = ctx.projectId;

          const parsed = parseAgentCommand(routeKind, payload);
          assert.ok('command' in parsed, `${row.id} example must parse: ${'error' in parsed ? parsed.error : ''}`);
          const expected = judge(gateFor(parsed.command), 'astra', state.auth);
          const reply = await run(routeKind, payload, 'astra', surface);

          if (!expected.allow) {
            assert.equal(reply.status, expected.status, `${row.id} [${state.label}/${surface}] expected ${expected.status}, got ${JSON.stringify(reply)}`);
            assert.equal(reply.error, expected.error, `${row.id} [${state.label}/${surface}] refusal text matches direct judge`);
            verdicts.push(reply.status as number);
          } else {
            assert.notEqual(reply.status, 423, `${row.id} [${state.label}/${surface}] must not be 423 when judge allows: ${JSON.stringify(reply)}`);
            assert.notEqual(reply.status, 403, `${row.id} [${state.label}/${surface}] must not be 403 when judge allows: ${JSON.stringify(reply)}`);
            verdicts.push('allowed');
          }
          // Restore archive state if outside.project-archive ran while open so subsequent rows keep an open board.
          if (routeKind === 'archive' && expected.allow) {
            await run('restore', {project_id: ctx.projectId}, 'astra', 'loopback');
          }
        }
        // Surface is not a permission boundary: all three surfaces give the exact same verdict.
        assert.equal(new Set(verdicts).size, 1, `${row.id} [${state.label}] verdicts differed across surfaces: ${JSON.stringify(verdicts)}`);
      }

      // If this row also exposes an MCP tool, verify the tool projects to the same route and gate kind.
      if (row.mcp) {
        const tool = toolByName[row.mcp.name] as {route: {method: string; path: string}};
        assert.deepEqual(tool.route, row.route, `${row.id}: MCP tool route matches table`);
      }
    }

    // 2. Walk every action control on non-person-only rows (and non-person-only chrome controls):
    //    calling by name via act and ui(act) gives the same permission verdict as direct judge().
    const nonPersonActions: Array<{rowId: string; name: string; data: Record<string, string>}> = [];
    const seenActions = new Set<string>();
    for (const row of commands) {
      if (isPersonOnlyRow(row)) continue;
      for (const c of row.controls) {
        if (c.kind !== 'action' || personOnlyRow(c.name) || seenActions.has(c.name)) continue;
        seenActions.add(c.name);
        nonPersonActions.push({rowId: row.id, name: c.name, data: (c.data ?? {}) as Record<string, string>});
      }
    }
    assert.ok(nonPersonActions.length > 0);
    const closedAuth: Authority = {mode: 'design', holder: null, now: NOW};
    const openAuth: Authority = {mode: 'connected', holder: null, now: NOW, allowed: ['astra']};
    await reset([], false);
    for (const {rowId, name, data} of nonPersonActions) {
      const parsed = parseAgentCommand('act', {action: name, data});
      assert.ok('command' in parsed);
      const closedExpected = judge(gateFor(parsed.command, name), 'astra', closedAuth);
      assert.equal(closedExpected.allow, false);
      for (const surface of agentSurfaces) {
        const rAct = await run('act', {action: name, data}, 'astra', surface);
        assert.equal(rAct.status, closedExpected.status, `${rowId}/${name} [closed/act/${surface}]`);
        const rUi = await run('ui', {action: 'act', name, data}, 'astra', surface);
        assert.equal(rUi.status, closedExpected.status, `${rowId}/${name} [closed/ui/${surface}]`);
      }
    }
    for (const {rowId, name, data} of nonPersonActions) {
      const parsed = parseAgentCommand('act', {action: name, data});
      assert.ok('command' in parsed);
      const openExpected = judge(gateFor(parsed.command, name), 'astra', openAuth);
      assert.equal(openExpected.allow, true);
      await reset(['astra'], false);
      for (const surface of agentSurfaces) {
        const rAct = await run('act', {action: name, data}, 'astra', surface);
        assert.notEqual(rAct.status, 423, `${rowId}/${name} [open/act/${surface}] must pass gate`);
        assert.notEqual(rAct.status, 403, `${rowId}/${name} [open/act/${surface}] must not be 403`);
        const rUi = await run('ui', {action: 'act', name, data}, 'astra', surface);
        assert.notEqual(rUi.status, 423, `${rowId}/${name} [open/ui/${surface}] must pass gate`);
        assert.notEqual(rUi.status, 403, `${rowId}/${name} [open/ui/${surface}] must not be 403`);
      }
    }

    // 3. Walk EVERY person-only row and EVERY person-only control discovered directly from the table:
    //    refused on EVERY surface in BOTH closed (design) and open (connected) modes!
    const personOnlyRows = commands.filter(isPersonOnlyRow);
    const personOnlyActions = new Map<string, string>();
    for (const row of commands) {
      if (isPersonOnlyRow(row)) {
        assert.deepEqual(row.surfaces, {ui: true, mcp: false, loopback: false, inApp: false}, `${row.id} is person-only and must have no agent surfaces`);
        assert.equal(row.route, undefined, `${row.id} must have no route`);
        assert.equal(row.mcp, undefined, `${row.id} must have no MCP tool`);
      }
      for (const c of row.controls) {
        if (c.kind === 'action' && personOnlyRow(c.name)) personOnlyActions.set(c.name, row.id);
      }
    }

    for (const allowed of [[], ['astra']]) {
      await reset(allowed, false);
      for (const [actionName, rowId] of personOnlyActions) {
        for (const surface of agentSurfaces) {
          for (const [kind, payload] of [
            ['act', {action: actionName}],
            ['ui', {action: 'act', name: actionName}],
          ] as const) {
            const reply = await run(kind, payload, 'astra', surface);
            assert.equal(
              reply.status,
              403,
              `person-only ${actionName} (${rowId}) via ${kind} on ${surface} (allowed=${JSON.stringify(allowed)}) must be 403, got ${JSON.stringify(reply)}`,
            );
          }
        }
      }
    }

    // Also verify every person-only palette command refuses with 403 on every surface.
    const palettePersonOnly = await page.evaluate(
      () => (window as unknown as {scene: {palettePersonOnly: () => Array<{id: string; action: string; query: string}>}}).scene.palettePersonOnly(),
    );
    assert.ok(palettePersonOnly.length > 0, 'palette includes person-only rows');
    for (const allowed of [[], ['astra']]) {
      await reset(allowed, false);
      for (const entry of palettePersonOnly) {
        for (const surface of agentSurfaces) {
          for (const [kind, payload] of [
            ['command', {query: entry.query}],
            ['ui', {action: 'command', query: entry.query}],
          ] as const) {
            const reply = await run(kind, payload, 'astra', surface);
            assert.equal(reply.status, 403, `palette person-only "${entry.query}" (${entry.action}) via ${kind} on ${surface} must be 403`);
          }
        }
      }
    }

    // Rows with no screen action control yet (connect/disconnect/overwrite-confirmation engine rows):
    // calling them by row id or Tauri command name is refused on every surface.
    const controlLessPersonOnly = personOnlyRows.filter(r => !r.controls.some(c => c.kind === 'action'));
    await reset(['astra'], false);
    for (const row of controlLessPersonOnly) {
      for (const surface of agentSurfaces) {
        const byId = await run(row.id, {}, 'astra', surface);
        assert.ok(byId.error && !byId.ok, `${row.id} cannot be invoked by id on ${surface}`);
      }
    }
    for (const tauriCmd of ['connect_ask', 'connect_preview', 'connect_apply', 'connect_remove']) {
      for (const surface of agentSurfaces) {
        const direct = await run(tauriCmd, {tool: 'claude-code', confirm_replacement: true}, 'astra', surface);
        assert.ok(direct.error && !direct.ok, `${tauriCmd} cannot be invoked as route on ${surface}`);
        const viaAct = await run('act', {action: tauriCmd}, 'astra', surface);
        assert.ok(viaAct.error && !viaAct.ok, `${tauriCmd} cannot be invoked via act on ${surface}`);
      }
    }

    // 4. Explicit person-only matrix check: connect, disconnect, Claude Code overwrite confirmation, and approval.
    for (const action of ['agent-connect', 'agent-connect-toggle', 'ask-allow', 'ask-decline', 'agent-disconnect', 'agent-forget', 'approve', 'approve-export']) {
      assert.ok(personOnlyActions.has(action), `person-only matrix must cover ${action}`);
    }
    for (const rowId of ['human.door', 'human.approve', 'human.tool-ask', 'human.tool-preview', 'human.tool-connect', 'human.tool-repoint', 'human.tool-remove']) {
      const row = commandById[rowId];
      assert.ok(row, `${rowId} must exist in the command table`);
      assert.equal(row.grade, 'human', `${rowId} must be graded human`);
      assert.equal(row.author, 'person-only', `${rowId} must be person-only`);
    }
    assert.match(connectRs, /pub async fn connect_apply[\s\S]*?confirm_replacement/, 'Claude Code overwrite confirmation lives in Tauri connect_apply');
    const rustRoutesBlock = agentRs.slice(agentRs.indexOf('pub const ROUTES'), agentRs.indexOf('];', agentRs.indexOf('pub const ROUTES')));
    assert.doesNotMatch(rustRoutesBlock, /connect_apply|connect_remove|connect_ask|connect_preview|repoint/, 'no agent route reaches Claude Code registration or overwrite confirmation');
    assert.ok(!tools.some(t => /connect_apply|connect_remove|connect_ask|connect_preview|repoint/.test(t.name)), 'no MCP tool reaches Claude Code registration or overwrite confirmation');
  } finally {
    await browser.close();
  }
});
