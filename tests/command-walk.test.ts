import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {agentControlRefusal, commands, commandById, inAppTools, isPersonOnlyRow, loopbackRoutes, mcpTools, personOnlyRow, type Row} from '../src/agent/commands.mjs';
import {tools, toolManifest, toolByName} from '../mcp/aphrodite-mcp/tools.mjs';
import {parseAgentCommand} from '../src/agent/bridge';
import {gateFor, HUMAN_ONLY_KIND, judge, type Authority} from '../src/agent/authority';
import {agentSurfaces} from '../src/agent/dispatch';
import {actionScreen} from '../src/editor/screens';
import {keyboardBrowser} from './support/keyboard-browser';

const NOW = 1_700_000_000_000;
const agentRs = readFileSync(new URL('../src-tauri/src/agent.rs', import.meta.url), 'utf8');
const bridgeTs = readFileSync(new URL('../src/agent/bridge.ts', import.meta.url), 'utf8');
const connectRs = readFileSync(new URL('../src-tauri/src/connect/commands.rs', import.meta.url), 'utf8');

type PinnedRow = {
  grade: Row['grade'];
  author: Row['author'];
  personOnly: boolean;
  needsAllowed?: true;
  refusedControls?: string[];
  surfaces: Row['surfaces'];
};
const pinnedWalk = JSON.parse(
  readFileSync(new URL('./support/command-walk-pinned.json', import.meta.url), 'utf8'),
) as Record<string, PinnedRow>;

/** Expected verdict derived from the pinned snapshot (O7), never from the mutable live row alone. */
function expectedFromPin(pin: PinnedRow, state: 'closed' | 'asked' | 'declined' | 'other-allowed' | 'astra-allowed'): 'allow' | 403 | 423 {
  if (pin.personOnly || pin.grade === 'human') return 403;
  if (pin.grade === 'choose') return 'allow';
  if (pin.grade === 'read') {
    if (pin.needsAllowed) return state === 'astra-allowed' ? 'allow' : 423;
    return 'allow';
  }
  if (pin.grade === 'edit' || pin.grade === 'outside') return state === 'astra-allowed' ? 'allow' : 423;
  return 403;
}

/** Browser-build documented desktop-only refusals (O7: "allowed" means success or the row's own documented refusal). */
const DOCUMENTED_BROWSER_REFUSAL: Record<string, RegExp> = {
  'read.render': /rendering a page to an image needs the desktop app/,
  'read.screenshot': /^Taking a screenshot of the main window requires the desktop app\.$/,
  'read.images': /the image library is desktop only/,
  'outside.image-import': /the image library is desktop only/,
  'outside.image-delete': /the image library is desktop only/,
  'read.references': /the reference archive is desktop only/,
  'read.taste': /taste\.md is desktop only/,
  'read.skills': /The skill folder is available in the desktop app\./,
  'read.skill': /The skill folder is available in the desktop app\./,
  'outside.keep': /the reference archive is desktop only/,
  'outside.unkeep': /the reference archive is desktop only/,
  'outside.export-files': /writing the bundle is desktop only/,
};

function assertAllowedRoutedReply(rowId: string, label: string, reply: Record<string, unknown>) {
  assert.notEqual(reply.status, 400, `${label}: unexpected 400: ${JSON.stringify(reply)}`);
  assert.notEqual(reply.status, 403, `${label}: unexpected 403: ${JSON.stringify(reply)}`);
  assert.notEqual(reply.status, 404, `${label}: unexpected 404: ${JSON.stringify(reply)}`);
  assert.notEqual(reply.status, 409, `${label}: unexpected 409: ${JSON.stringify(reply)}`);
  assert.notEqual(reply.status, 423, `${label}: unexpected 423: ${JSON.stringify(reply)}`);
  const browserOnly = DOCUMENTED_BROWSER_REFUSAL[rowId];
  if (browserOnly) {
    assert.match(String(reply.error ?? ''), browserOnly, `${label}: expected documented browser refusal, got ${JSON.stringify(reply)}`);
    return;
  }
  assert.equal(reply.error, undefined, `${label}: expected success, got error ${JSON.stringify(reply)}`);
  const succeeded =
    reply.ok === true
    || (rowId === 'edit.system' && typeof reply.system === 'object' && reply.system !== null)
    || (rowId === 'read.export-contract' && typeof reply.prompt === 'string');
  assert.ok(succeeded, `${label}: expected documented success payload, got ${JSON.stringify(reply)}`);
}

test('the pinned walk snapshot matches the command table and the surfaces column matches MCP, loopback and UI (O7, O8)', () => {
  // O7: pinned snapshot holds every row's grade, author, personOnly, needsAllowed and surfaces.
  assert.deepEqual(
    commands.map(r => r.id),
    Object.keys(pinnedWalk),
    'command-walk-pinned.json must list every row in src/agent/commands.mjs in order',
  );
  for (const row of commands) {
    const refusedControls = [...new Set(row.controls.flatMap(c => c.kind === 'action' && agentControlRefusal(c.name) ? [c.name] : []))];
    const actual: PinnedRow = {
      grade: row.grade,
      author: row.author,
      personOnly: isPersonOnlyRow(row),
      ...(row.needsAllowed ? {needsAllowed: true} : {}),
      ...(refusedControls.length ? {refusedControls} : {}),
      surfaces: row.surfaces,
    };
    assert.deepEqual(actual, pinnedWalk[row.id], `${row.id} changed without deliberately updating tests/support/command-walk-pinned.json`);
  }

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

  // 3. inApp surface (O8): main.ts has no in-app tool consumer yet, so inAppTools() is a table projection
  //    for the parked in-app panel. The runtime check below verifies what runAgentCommand actually enforces
  //    for an inApp caller on rows where surfaces.inApp is false (and on reads.surfaces).
  const inAppRows = commands.filter(r => r.surfaces.inApp).sort((a, b) => a.mcp!.order - b.mcp!.order);
  assert.deepEqual(inAppTools().map(t => t.name), inAppRows.map(r => r.mcp!.name));
  for (const row of inAppRows) {
    assert.ok(row.surfaces.mcp && row.surfaces.loopback, `${row.id}: inApp rows are a subset of mcp/loopback`);
    assert.equal(isPersonOnlyRow(row), false, `${row.id}: inApp never exposes a person-only row`);
  }

  // 4. UI surface: every row with controls is marked ui, and non-ui rows have no controls
  for (const row of commands) {
    if (row.controls.length > 0) assert.equal(row.surfaces.ui, true, `${row.id} has controls so surfaces.ui must be true`);
    if (!row.surfaces.ui) assert.equal(row.controls.length, 0, `${row.id} has surfaces.ui=false so it must have no controls`);
  }
});

test('the table-driven walk checks every routed row, control, Home hidden-board leak, asked state and inApp reality against the pinned snapshot (O7, M1, O8)', async () => {
  const {page, browser} = await keyboardBrowser();
  try {
    await page.goto('http://localhost/');
    await page.evaluate('scene.dispatchBoard(false)');

    const run = (kind: string, payload: unknown, caller: string, surface: string) =>
      page.evaluate(
        ([k, p, c, s]) => (window as unknown as {aphroditeAgent: {run: (k: string, p: unknown, c: string, s: string) => Promise<Record<string, unknown>>}}).aphroditeAgent.run(k, p, c, s),
        [kind, payload, caller, surface] as const,
      );

    const reset = (names: string[], home = false, fresh = false) =>
      page.evaluate(
        ([n, h, f]) => (window as unknown as {scene: {resetDoor: (n: string[], h: boolean, f?: boolean) => {blockId: string; pageId: string; projectId: string; revision: string}}}).scene.resetDoor(n, h, f),
        [names, home, fresh] as const,
      );

    // Seed real targets so allowed routed rows succeed cleanly instead of hitting 404/409:
    // an HTML page for read.html/read.text, an active non-open board for archive, and an archived board for restore.
    const seedCtx = await reset(['astra'], false);
    const madeHtml = await run('apply', {
      reason: 'Seed HTML page for walk.',
      base_revision: seedCtx.revision,
      ops: [{op: 'html_page', name: 'Walk HTML', html: '<p>Walk body</p>'}],
    }, 'astra', 'loopback');
    assert.equal(madeHtml.ok, true, JSON.stringify(madeHtml));
    const htmlPageId = (madeHtml.created_pages as Array<{page_id: string}>)[0].page_id;

    const sideBoard = await run('board', {name: 'Walk Archive Target'}, 'astra', 'loopback');
    assert.equal(sideBoard.ok, true, JSON.stringify(sideBoard));
    const sideBoardId = sideBoard.project_id as string;

    const archivedSeed = await run('board', {name: 'Walk Restore Target'}, 'astra', 'loopback');
    assert.equal(archivedSeed.ok, true, JSON.stringify(archivedSeed));
    const archivedBoardId = archivedSeed.project_id as string;
    assert.equal((await run('archive', {project_id: archivedBoardId}, 'astra', 'loopback')).ok, true);

    const decline = async (home = false) => {
      const ctx = await reset([], home);
      const asked = await run('connect', {}, 'astra', 'loopback');
      assert.equal(asked.status, 'asked', `seed declined state: ${JSON.stringify(asked)}`);
      await page.locator('#modal-root [data-action="ask-decline"]').click();
      await page.locator('#modal-root .ask-modal').waitFor({state: 'detached'});
      return ctx;
    };

    // 1. Walk every routed row in the command table across 5 states (closed, asked, declined, other-allowed, astra-allowed)
    //    and all 3 agent surfaces, deriving expected verdicts from pinnedWalk (O7, F).
    const routedRows = commands.filter(r => !!r.route);
    assert.ok(routedRows.length > 0);
    const states: Array<{label: 'closed' | 'asked' | 'declined' | 'other-allowed' | 'astra-allowed'; allowed: string[]; auth: Authority}> = [
      {label: 'closed', allowed: [], auth: {mode: 'design', holder: null, now: NOW}},
      {label: 'asked', allowed: [], auth: {mode: 'design', holder: null, now: NOW}},
      {label: 'declined', allowed: [], auth: {mode: 'design', holder: null, now: NOW}},
      {label: 'other-allowed', allowed: ['other-agent'], auth: {mode: 'connected', holder: null, now: NOW, allowed: ['other-agent']}},
      {label: 'astra-allowed', allowed: ['astra'], auth: {mode: 'connected', holder: null, now: NOW, allowed: ['astra']}},
    ];

    for (const row of routedRows) {
      const pin = pinnedWalk[row.id];
      assert.equal(pin.personOnly, false, `${row.id} has a route and cannot be person-only`);
      const routeKind = row.route!.path.slice('/agent/'.length);

      for (const state of states) {
        const expectedVerdict = expectedFromPin(pin, state.label);
        const verdicts: Array<number | 'allowed'> = [];
        const declinedCtx = state.label === 'declined' ? await decline(false) : undefined;
        for (const surface of agentSurfaces) {
          const ctx = declinedCtx ?? await reset(state.allowed, false);
          if (state.label === 'asked') {
            const asked = await run('connect', {}, 'astra', 'loopback');
            assert.equal(asked.status, 'asked', `${row.id}: seed asked state`);
          }
          const payload: Record<string, unknown> = {...(row.example ?? {})};
          if ('base_revision' in payload) payload.base_revision = ctx.revision;
          if ('page_id' in payload) payload.page_id = row.id === 'read.html' || row.id === 'read.text' ? htmlPageId : ctx.pageId;
          if ('blockId' in payload) payload.blockId = ctx.blockId;
          if (row.id === 'edit.apply') payload.ops = [{op: 'update', block_id: ctx.blockId, fields: {title: `Walk ${surface}`}}];
          if (row.id === 'screen.act') Object.assign(payload, {action: 'zoom-fit', data: {}});
          if (row.id === 'screen.command') Object.assign(payload, {query: 'zoom-fit'});
          if (row.id === 'screen.ui') Object.assign(payload, {action: 'command', query: 'zoom-fit'});
          if (routeKind === 'rename') payload.project_id = ctx.projectId;
          if (routeKind === 'archive') payload.project_id = sideBoardId;
          if (routeKind === 'restore') payload.project_id = archivedBoardId;

          const parsed = parseAgentCommand(routeKind, payload);
          assert.ok('command' in parsed, `${row.id} example must parse: ${'error' in parsed ? parsed.error : ''}`);
          const directJudge = judge(gateFor(parsed.command), 'astra', state.auth);
          assert.equal(
            directJudge.allow ? 'allow' : directJudge.status,
            expectedVerdict,
            `${row.id} [${state.label}] direct judge must agree with pinned snapshot`,
          );

          const reply = await run(routeKind, payload, 'astra', surface);
          if (expectedVerdict !== 'allow') {
            assert.equal(reply.status, expectedVerdict, `${row.id} [${state.label}/${surface}] expected ${expectedVerdict}, got ${JSON.stringify(reply)}`);
            if (!directJudge.allow) assert.equal(reply.error, directJudge.error, `${row.id} [${state.label}/${surface}] refusal matches judge`);
            verdicts.push(reply.status as number);
          } else {
            assertAllowedRoutedReply(row.id, `${row.id} [${state.label}/${surface}]`, reply);
            if (state.label === 'declined' && row.id === 'choose.connect') {
              assert.equal(reply.status, 'declined', `choose.connect in declined state reports declined: ${JSON.stringify(reply)}`);
            }
            verdicts.push('allowed');
          }
          // Keep sideBoard active and archivedBoard archived for subsequent iterations.
          if (routeKind === 'archive' && expectedVerdict === 'allow') {
            assert.equal((await run('restore', {project_id: sideBoardId}, 'astra', 'loopback')).ok, true);
          }
          if (routeKind === 'restore' && expectedVerdict === 'allow') {
            assert.equal((await run('archive', {project_id: archivedBoardId}, 'astra', 'loopback')).ok, true);
          }
        }
        assert.equal(new Set(verdicts).size, 1, `${row.id} [${state.label}] verdicts differed across surfaces: ${JSON.stringify(verdicts)}`);
      }

      if (row.mcp) {
        const tool = toolByName[row.mcp.name] as {route: {method: string; path: string}};
        assert.deepEqual(tool.route, row.route, `${row.id}: MCP tool route matches table`);
      }
    }

    // Also check asked state when astra IS allowed while another agent's allow dialog is waiting on screen (O7):
    // act/command/ui document 409 waiting while apply still succeeds.
    {
      const ctx = await reset(['astra'], false);
      const pendingOther = await run('connect', {}, 'other-agent', 'loopback');
      assert.equal(pendingOther.status, 'asked');
      for (const [kind, payload] of [
        ['act', {action: 'zoom-fit'}],
        ['command', {query: 'zoom-fit'}],
        ['ui', {action: 'act', name: 'zoom-fit'}],
      ] as const) {
        const res = await run(kind, payload, 'astra', 'loopback');
        assert.equal(res.status, 409, `while another ask is waiting, ${kind} must return 409, got ${JSON.stringify(res)}`);
      }
      const applied = await run('apply', {
        reason: 'Edit while other agent asks.',
        base_revision: ctx.revision,
        page_id: ctx.pageId,
        ops: [{op: 'update', block_id: ctx.blockId, fields: {title: 'While asked'}}],
      }, 'astra', 'loopback');
      assert.equal(applied.ok, true, `apply stays allowed while another ask waits: ${JSON.stringify(applied)}`);
    }

    // 2. O8: What runAgentCommand really does for an inApp caller on rows where surfaces.inApp is false:
    //    - Surface is not a separate permission block for rows whose surfaces.inApp is false (they still hit judge());
    //    - ONLY edit.apply's media_add with local file path enforces reads.surfaces (['loopback', 'mcp']), answering 403 for inApp.
    {
      const ctx = await reset(['astra'], false);
      assert.equal(commandById['read.state'].surfaces.inApp, false);
      assert.equal((await run('state', {}, 'astra', 'inApp')).ok, true, 'inApp state follows judge, not surfaces.inApp');
      assert.equal(commandById['outside.keep'].surfaces.inApp, false);
      assert.match(String((await run('keep', {note: 'x'}, 'astra', 'inApp')).error ?? ''), /desktop only/, 'inApp keep reaches handler when allowed');
      const mediaPathRefused = await run('apply', {
        reason: 'Try path read from inApp.',
        base_revision: ctx.revision,
        page_id: ctx.pageId,
        ops: [{op: 'media_add', path: '/tmp/not-allowed-from-inapp.png'}],
      }, 'astra', 'inApp');
      assert.equal(mediaPathRefused.status, 403, `inApp media_add by path is refused by reads.surfaces: ${JSON.stringify(mediaPathRefused)}`);
    }

    // 3. Walk every non-person-only action control on every row across ALL 3 agent surfaces (Opus #5):
    //    closed -> 423; allowed -> passes gate with valid declared data keys and preconditions (never 400, 403, or 423;
    //    English-only documented harness/precondition refusals; mutating controls assert what actually changed).
    const nonPersonActions: Array<{rowId: string; grade: Row['grade']; name: string; data: Record<string, string>}> = [];
    const seenActions = new Set<string>();
    for (const row of commands) {
      const pin = pinnedWalk[row.id];
      if (pin.personOnly) continue;
      for (const c of row.controls) {
        if (c.kind !== 'action' || personOnlyRow(c.name) || agentControlRefusal(c.name) || seenActions.has(c.name)) continue;
        seenActions.add(c.name);
        nonPersonActions.push({rowId: row.id, grade: pin.grade, name: c.name, data: (c.data ?? {}) as Record<string, string>});
      }
    }
    assert.ok(nonPersonActions.length > 0);
    await reset([], false);
    for (const {rowId, name, data} of nonPersonActions) {
      for (const surface of agentSurfaces) {
        const rAct = await run('act', {action: name, data}, 'astra', surface);
        assert.equal(rAct.status, 423, `${rowId}/${name} [closed/act/${surface}]`);
        const rUi = await run('ui', {action: 'act', name, data}, 'astra', surface);
        assert.equal(rUi.status, 423, `${rowId}/${name} [closed/ui/${surface}]`);
      }
    }
    const DOCUMENTED_ACTION_REFUSAL: Record<string, {status?: number; match: RegExp}> = {
      'apply-omd': {match: /Bundled reference not available/},
      'download-bundle': {match: /Could not bundle asset/},
      'demo-reference': {match: /Could not read the sample reference/},
      'proposal-apply': {status: 409, match: /No theme draft/},
      'proposal-export': {status: 409, match: /No theme draft/},
      'proposal-accept': {status: 404, match: /No proposal page/},
      'proposal-keep': {status: 404, match: /No proposal page/},
      'proposal-discard': {status: 404, match: /No proposal page/},
      'assembly-log': {status: 409, match: /No assembly run/},
      'assembly-review': {status: 409, match: /No assembly run/},
      'vault-open': {match: /desktop only/i},
      'vault-refresh': {match: /desktop only/i},
      'vault-back': {match: /desktop only/i},
      'vault-read': {status: 409, match: /file vault is not open/i},
      'vault-download': {status: 409, match: /No vault document/i},
      'vault-export': {status: 409, match: /file vault is not open/i},
      'local-reveal': {match: /desktop only/i},
      'font-install': {match: /desktop app/i},
      'reference-promote': {match: /desktop only|No reference/i},
      'reference-open': {match: /desktop only|No reference/i},
      'update-install': {status: 409, match: /update/i},
      'update-download': {status: 409, match: /update/i},
      'update-open': {status: 409, match: /update/i},
      'update-notes': {status: 409, match: /update/i},
      'notice-open': {status: 409, match: /no storage notice/i},
    };
    for (const {rowId, grade, name, data} of nonPersonActions) {
      const homeOnly = actionScreen(name) === 'home';
      const mutatesBoard = rowId === 'edit.page-sample' || rowId === 'edit.page-add' || name === 'home' || name === 'choose-system' || name === 'font-choose' || name === 'frame-preset' || name === 'undo' || name === 'redo' || name === 'set-language' || name === 'explorer-pin' || name === 'shelf-remove';
      for (const surface of agentSurfaces) {
        for (const [kind, makePayload] of [
          ['act', (actionData: Record<string, string>, extra: Record<string, unknown>) => ({action: name, data: actionData, ...extra})],
          ['ui', (actionData: Record<string, string>, extra: Record<string, unknown>) => ({action: 'act', name, data: actionData, ...extra})],
        ] as const) {
          let ctx = await reset(['astra'], false, mutatesBoard);
          if (!ctx.blockId) ctx = await reset(['astra'], false, true);
          let rev = ctx.revision;
          const actionData: Record<string, string> = {...data};
          if (name === 'brief-preset') {
            await run('act', {action: 'brief', reason: 'Open brief dialog.', base_revision: rev}, 'astra', surface);
            actionData.value = 'Editorial tea house';
          }
          if (name === 'new-frame-preset') {
            await run('act', {action: 'new-frame', reason: 'Open new frame modal.', base_revision: rev}, 'astra', surface);
            actionData.preset = 'desktop';
          }
          if (name === 'choose-system') actionData.id = 'mono';
          if (name === 'apply-omd') actionData.id = 'omd';
          if (name === 'font-choose') actionData.family = 'Inter';
          if (name === 'frame-preset') Object.assign(actionData, {id: ctx.pageId, preset: 'mobile'});
          if (name === 'page') actionData.id = ctx.pageId;
          if (name === 'page-view') actionData.id = ctx.pageId;
          if (name === 'select') actionData.id = ctx.blockId;
          if (name === 'tab') actionData.tab = 'layers';
          if (name === 'panel-view') actionData.view = 'chat';
          if (name === 'explorer-pin') Object.assign(actionData, {kind: 'hero', provider: 'own', variant: 'split'});
          if (name === 'tour-next') {
            const started = await run('act', {action: 'tour-start'}, 'astra', surface);
            assert.equal(started.ok, true, JSON.stringify(started));
          }
          if (name === 'shelf-remove') {
            const pinned = await run('act', {action: 'explorer-pin', data: {kind: 'hero', provider: 'own', variant: 'split'}}, 'astra', surface);
            assert.equal(pinned.ok, true, JSON.stringify(pinned));
            actionData.index = '0';
          }
          if (name === 'explorer-group') actionData.group = 'all';
          if (name === 'explorer-kind-pick') actionData.kind = 'hero';
          if (name === 'explorer-variant-pick') actionData.variant = 'split';
          if (name === 'shelf-page') actionData.index = '0';
          if (name === 'asset-category') actionData.category = 'all';
          if (name === 'local-scope') actionData.scope = 'all';
          if (name === 'reference-scope') actionData.scope = 'all';
          if (name === 'reference-promote' || name === 'reference-open') actionData.id = 'missing-ref';
          if (name === 'vault-read' || name === 'vault-download' || name === 'vault-export') Object.assign(actionData, {name: 'doc.md', kind: 'doc'});
          if (name === 'font-install') actionData.id = 'pretendard';
          if (name === 'local-reveal' || name === 'vault-open' || name === 'proposal-accept' || name === 'proposal-keep' || name === 'proposal-discard') actionData.id = 'sample-id';
          if (name === 'save-omd-issue' || name === 'omd-issue') actionData.source = 'missing-omd';
          if (name === 'set-language') actionData.lang = 'en';
          if (name === 'ws-switch') actionData.id = 'personal';
          if (name === 'hub-filter') actionData.filter = 'recent';
          if (name === 'hub-view') actionData.view = 'grid';
          if (name === 'hub-theme') actionData.scheme = 'light';
          if (name === 'undo' || name === 'redo') {
            const seed = await run('edit', {blockId: ctx.blockId, field: 'title', text: 'Walk undo seed', reason: 'Seed step.', base_revision: rev}, 'astra', surface);
            assert.equal(seed.ok, true, JSON.stringify(seed));
            rev = seed.revision as string;
            const seedSeq = String(seed.seq);
            if (name === 'redo') {
              const u = await run('act', {action: 'undo', data: {seq: seedSeq}, reason: 'Undo before redo.', base_revision: rev}, 'astra', surface);
              assert.equal(u.ok, true, JSON.stringify(u));
              rev = u.revision as string;
            }
            actionData.seq = seedSeq;
          }
          const extra = grade === 'edit' ? {reason: 'Walk action check.', base_revision: rev} : {};
          const pagesBefore = Number(((await run('state', {}, 'astra', surface)).state as Record<string, string>).pageCount || '0');
          const r = await run(kind, makePayload(actionData, extra), 'astra', surface);
          assert.notEqual(r.status, 400, `${rowId}/${name} [open/${kind}/${surface}] must not fail 400: ${JSON.stringify(r)}`);
          assert.notEqual(r.status, 403, `${rowId}/${name} [open/${kind}/${surface}] must not be 403: ${JSON.stringify(r)}`);
          assert.notEqual(r.status, 423, `${rowId}/${name} [open/${kind}/${surface}] must not be 423: ${JSON.stringify(r)}`);
          if (r.error) assert.doesNotMatch(String(r.error), /[가-힣]/, `${rowId}/${name} agent error must be English: ${r.error}`);
          if (homeOnly) {
            assert.equal(r.status, 409, `${rowId}/${name} [open/${kind}/${surface}] is Home-only in editor: ${JSON.stringify(r)}`);
            assert.match(String(r.error ?? ''), /Home/i);
          } else {
            const doc = DOCUMENTED_ACTION_REFUSAL[name];
            if (doc) {
              if (doc.status !== undefined) assert.equal(r.status, doc.status, `${rowId}/${name}: ${JSON.stringify(r)}`);
              assert.match(String(r.error ?? ''), doc.match, `${rowId}/${name}: ${JSON.stringify(r)}`);
            } else {
              assert.equal(r.error, undefined, `${rowId}/${name} [open/${kind}/${surface}] unexpected error: ${JSON.stringify(r)}`);
              assert.notEqual(r.status, 404, `${rowId}/${name} [open/${kind}/${surface}] unexpected 404: ${JSON.stringify(r)}`);
              assert.notEqual(r.status, 409, `${rowId}/${name} [open/${kind}/${surface}] unexpected 409: ${JSON.stringify(r)}`);
              // Assert real mutations rather than only ok:true (Neon #1, Opus #1).
              if (name === 'choose-system') assert.equal((r.state as Record<string, string>).system, 'Mono', 'choose-system actually switched design system');
              if (name === 'frame-preset') {
                const cAfter = await run('contract', {}, 'astra', surface);
                assert.equal((cAfter.pages as Array<{page_id: string; frame: {preset: string}}>).find(p => p.page_id === ctx.pageId)?.frame.preset, 'mobile', 'frame-preset actually set preset to mobile');
              }
              if (name === 'moa-recipe' || name === 'pointer-lab' || name === 'assembly-empty') {
                assert.equal(Number((r.state as Record<string, string>).pageCount), pagesBefore + 1, `${name} actually added a page`);
              }
              if (name === 'undo') {
                const cAfter = await run('contract', {}, 'astra', surface);
                const hero = (cAfter.pages as Array<{page_id: string; blocks: Array<{block_id: string; title: string}>}>).find(p => p.page_id === ctx.pageId)?.blocks.find(b => b.block_id === ctx.blockId);
                assert.notEqual(hero?.title, 'Walk undo seed', 'undo actually reverted the seeded title edit');
              }
              if (name === 'redo') {
                const cAfter = await run('contract', {}, 'astra', surface);
                const hero = (cAfter.pages as Array<{page_id: string; blocks: Array<{block_id: string; title: string}>}>).find(p => p.page_id === ctx.pageId)?.blocks.find(b => b.block_id === ctx.blockId);
                assert.equal(hero?.title, 'Walk undo seed', 'redo actually restored the seeded title edit');
              }
              if (name === 'page-view') assert.equal((r.state as Record<string, string>).pageView, ctx.pageId, 'page-view actually opened the named page');
              if (name === 'select') assert.equal((r.state as Record<string, string>).selectedId, ctx.blockId, 'select actually selected the named block');
            }
          }
        }
      }
    }

    // 3b. Walk every non-refused Home-only action ON Home (F, Opus #6):
    //     closed / asked / declined -> 423; allowed -> succeeds cleanly on Home and asserts real state change (no hub-pin/hub-move, no "That workspace is gone.").
    const homeActions = nonPersonActions.filter(a => actionScreen(a.name) === 'home');
    assert.ok(homeActions.length > 0, 'Home-only actions exist');
    assert.equal(homeActions.some(a => a.name === 'hub-pin' || a.name === 'hub-move'), false, 'hub-pin and hub-move are refused 403, not in Home walk');
    for (const state of ['closed', 'asked', 'declined'] as const) {
      if (state === 'declined') await decline(true);
      else {
        await reset([], true);
        if (state === 'asked') assert.equal((await run('connect', {}, 'astra', 'loopback')).status, 'asked');
      }
      for (const {rowId, name, data} of homeActions) {
        for (const surface of agentSurfaces) {
          assert.equal((await run('act', {action: name, data}, 'astra', surface)).status, 423, `${rowId}/${name} [Home/${state}/act/${surface}]`);
          assert.equal((await run('ui', {action: 'act', name, data}, 'astra', surface)).status, 423, `${rowId}/${name} [Home/${state}/ui/${surface}]`);
        }
      }
    }
    for (const {rowId, name, data} of homeActions) {
      for (const surface of agentSurfaces) {
        for (const [kind, makePayload] of [
          ['act', (d: Record<string, string>) => ({action: name, data: d})],
          ['ui', (d: Record<string, string>) => ({action: 'act', name, data: d})],
        ] as const) {
          const ctx = await reset(['astra'], true);
          const actionData = {...data};
          if (name === 'hub-open') actionData.id = ctx.projectId;
          if (name === 'ws-switch') {
            actionData.id = await page.evaluate(() => {
              const book = JSON.parse(localStorage.getItem('aphrodite-workspaces-v1') || '{}');
              return book.activeId || book.workspaces?.[0]?.id || 'personal';
            });
          }
          if (name === 'hub-filter') actionData.filter = 'recent';
          if (name === 'hub-view') actionData.view = 'grid';
          if (name === 'hub-theme') actionData.scheme = 'light';
          const r = await run(kind, makePayload(actionData), 'astra', surface);
          assert.equal(r.status, undefined, `${rowId}/${name} [Home/open/${kind}/${surface}] unexpected status: ${JSON.stringify(r)}`);
          assert.equal(r.error, undefined, `${rowId}/${name} [Home/open/${kind}/${surface}] unexpected error: ${JSON.stringify(r)}`);
          if (name === 'hub-open') assert.equal((r.state as Record<string, string>).screen, 'editor', 'hub-open actually opened the board');
        }
      }
    }
    // Restore a clean board with the seeded HTML page for the Home hidden-board walk below.
    const postWalkCtx = await reset(['astra'], false, true);
    const postHtml = await run('apply', {
      reason: 'Seed HTML page for Home walk.',
      base_revision: postWalkCtx.revision,
      ops: [{op: 'html_page', name: 'Walk HTML', html: '<p>Walk body</p>'}],
    }, 'astra', 'loopback');
    assert.equal(postHtml.ok, true, JSON.stringify(postHtml));
    const walkSectionPageId = postWalkCtx.pageId;
    const walkHtmlPageId = (postHtml.created_pages as Array<{page_id: string}>)[0].page_id;

    // 4. Walk EVERY person-only row and EVERY person-only control from the pinned snapshot:
    //    static act / ui(act) refused with 403 in closed, asked, and allowed modes across all surfaces.
    const personOnlyRows = commands.filter(r => pinnedWalk[r.id].personOnly);
    const personOnlyActions = new Map<string, string>();
    for (const row of commands) {
      const pin = pinnedWalk[row.id];
      if (pin.personOnly) {
        assert.deepEqual(pin.surfaces, {ui: true, mcp: false, loopback: false, inApp: false}, `${row.id} is person-only and must have no agent surfaces`);
        assert.equal(row.route, undefined, `${row.id} must have no route`);
        assert.equal(row.mcp, undefined, `${row.id} must have no MCP tool`);
      }
      for (const c of row.controls) {
        if (c.kind === 'action' && (c.author === 'person-only' || pin.personOnly || agentControlRefusal(c.name))) personOnlyActions.set(c.name, row.id);
      }
    }

    for (const mode of ['closed', 'asked', 'declined', 'astra-allowed'] as const) {
      if (mode === 'declined') await decline(false);
      else await reset(mode === 'astra-allowed' ? ['astra'] : [], false);
      if (mode === 'asked') assert.equal((await run('connect', {}, 'astra', 'loopback')).status, 'asked');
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
              `person-only ${actionName} (${rowId}) via ${kind} on ${surface} (${mode}) must be 403, got ${JSON.stringify(reply)}`,
            );
          }
        }
      }
    }

    // 5. Palette person-only commands (M1):
    //    - In the editor: disconnected (closed & asked) gets 423 without consulting palette; allowed gets 403.
    const palettePersonOnly = await page.evaluate(
      () => (window as unknown as {scene: {palettePersonOnly: () => Array<{id: string; action: string; query: string}>}}).scene.palettePersonOnly(),
    );
    assert.ok(palettePersonOnly.length > 0, 'palette includes person-only rows');
    for (const mode of ['closed', 'asked', 'declined', 'astra-allowed'] as const) {
      if (mode === 'declined') await decline(false);
      else await reset(mode === 'astra-allowed' ? ['astra'] : [], false);
      if (mode === 'asked') assert.equal((await run('connect', {}, 'astra', 'loopback')).status, 'asked');
      const wantStatus = mode === 'astra-allowed' ? 403 : 423;
      for (const entry of palettePersonOnly) {
        for (const surface of agentSurfaces) {
          for (const [kind, payload] of [
            ['command', {query: entry.query}],
            ['ui', {action: 'command', query: entry.query}],
          ] as const) {
            const reply = await run(kind, payload, 'astra', surface);
            assert.equal(reply.status, wantStatus, `palette "${entry.query}" (${entry.action}) via ${kind} on ${surface} (${mode}) must be ${wantStatus}, got ${JSON.stringify(reply)}`);
          }
        }
      }
    }

    // 6. M1: On Home with a hidden board of EACH kind (section page and HTML page):
    //    - closed / asked -> 423 on every surface for dynamic command queries (never leaking hidden board kind via 403 vs 423);
    //    - allowed -> screen:"home", visible:false (never resolving against the hidden board's palette);
    //    - static person-only act -> still 403 even with door closed on Home.
    for (const hiddenKind of ['section', 'html'] as const) {
      const ctx = await reset(['astra'], false);
      const targetPageId = hiddenKind === 'html' ? walkHtmlPageId : walkSectionPageId;
      await run('act', {action: 'page', data: {id: targetPageId}, reason: `Open ${hiddenKind} page before Home.`, base_revision: ctx.revision}, 'astra', 'loopback');
      for (const mode of ['closed', 'asked', 'declined'] as const) {
        if (mode === 'declined') await decline(true);
        else await reset([], true);
        if (mode === 'asked') assert.equal((await run('connect', {}, 'astra', 'loopback')).status, 'asked');
        for (const query of ['save', 'view', 'Save the picked page as HTML', 'View only']) {
          for (const surface of agentSurfaces) {
            for (const [kind, payload] of [['command', {query}], ['ui', {action: 'command', query}]] as const) {
              const reply = await run(kind, payload, 'astra', surface);
              assert.equal(reply.status, 423, `Home ${mode} (${hiddenKind} hidden) ${kind} "${query}" on ${surface} must be 423, got ${JSON.stringify(reply)}`);
            }
          }
        }
        assert.equal((await run('act', {action: 'view-only'}, 'astra', 'loopback')).status, 403, `Home ${mode} static person-only stays 403`);
      }
      await reset(['astra'], true);
      for (const query of ['save', 'view', 'Save the picked page as HTML', 'View only']) {
        const reply = await run('command', {query}, 'astra', 'loopback');
        assert.equal(reply.screen, 'home', `Home allowed (${hiddenKind} hidden) "${query}": ${JSON.stringify(reply)}`);
        assert.equal(reply.visible, false);
        assert.notEqual(reply.status, 403, `Home allowed must not resolve against hidden ${hiddenKind} board`);
      }
    }

    // 7. Control-less person-only rows (human.tool-*): checked honestly via judge() + pinned snapshot + route/tool absence (O7).
    const controlLessPersonOnly = personOnlyRows.filter(r => !r.controls.some(c => c.kind === 'action'));
    assert.ok(controlLessPersonOnly.length > 0, 'control-less human.tool-* rows exist');
    const openAuth: Authority = {mode: 'connected', holder: null, now: NOW, allowed: ['astra']};
    for (const row of controlLessPersonOnly) {
      assert.equal(pinnedWalk[row.id].grade, 'human', `${row.id} is graded human`);
      assert.equal(isPersonOnlyRow(row), true, `${row.id} is person-only`);
      const judged = judge(row.kind ?? HUMAN_ONLY_KIND, 'astra', openAuth);
      assert.equal(judged.allow, false, `${row.id} refused by judge even when connected`);
      assert.equal(!judged.allow && judged.status, 403);
      // Bind a temporary control to verify personOnlyRow() refuses any screen control attached to this row.
      const probeAction = `probe-${row.id.replace(/\./g, '-')}`;
      row.controls.push({kind: 'action', name: probeAction});
      try {
        assert.equal(personOnlyRow(probeAction), row.id, `${row.id} refuses any control attached to it`);
      } finally {
        row.controls.pop();
      }
    }

    // 8. Explicit person-only matrix check: connect, disconnect, Claude Code overwrite confirmation, and approval.
    for (const action of ['agent-connect', 'agent-connect-toggle', 'ask-allow', 'ask-decline', 'agent-disconnect', 'agent-forget', 'approve', 'approve-export']) {
      assert.ok(personOnlyActions.has(action), `person-only matrix must cover ${action}`);
    }
    for (const rowId of ['human.door', 'human.approve', 'human.tool-ask', 'human.tool-preview', 'human.tool-connect', 'human.tool-repoint', 'human.tool-remove']) {
      const row = commandById[rowId];
      assert.ok(row, `${rowId} must exist in the command table`);
      assert.equal(pinnedWalk[rowId].grade, 'human', `${rowId} must be graded human`);
      assert.equal(pinnedWalk[rowId].personOnly, true, `${rowId} must be person-only`);
    }
    assert.match(connectRs, /pub async fn connect_apply[\s\S]*?confirm_replacement/, 'Claude Code overwrite confirmation lives in Tauri connect_apply');
    const rustRoutesBlock = agentRs.slice(agentRs.indexOf('pub const ROUTES'), agentRs.indexOf('];', agentRs.indexOf('pub const ROUTES')));
    assert.doesNotMatch(rustRoutesBlock, /connect_apply|connect_remove|connect_ask|connect_preview|repoint/, 'no agent route reaches Claude Code registration or overwrite confirmation');
    assert.ok(!tools.some(t => /connect_apply|connect_remove|connect_ask|connect_preview|repoint/.test(t.name)), 'no MCP tool reaches Claude Code registration or overwrite confirmation');
  } finally {
    await browser.close();
  }
});
