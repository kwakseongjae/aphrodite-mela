import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {commands, commandById} from '../src/agent/commands.mjs';
import * as commandsMod from '../src/agent/commands.mjs';
import * as authorityMod from '../src/agent/authority';
import {parseAgentCommand} from '../src/agent/bridge';
import {keyboardBrowser} from './support/keyboard-browser';

const oneSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;

const EXPECTED_BLOCK_ROWS = ['edit.move', 'edit.duplicate', 'edit.delete', 'edit.image'];
const EXPECTED_PAGE_ROWS = ['edit.add', 'edit.page-duplicate', 'edit.page-delete', 'edit.page-rename', 'edit.vibe', 'edit.direction'];

test('command table declares target ("block" | "page") on every screen edit row that acts on the selected block or page on screen', () => {
  const rowTarget = (commandsMod as Record<string, unknown>).rowTarget as ((row: unknown) => 'block' | 'page' | undefined) | undefined;
  assert.equal(typeof rowTarget, 'function', 'commands.mjs exports rowTarget(row)');

  const blockRows = commands.filter(r => rowTarget!(r) === 'block').map(r => r.id);
  const pageRows = commands.filter(r => rowTarget!(r) === 'page').map(r => r.id);
  assert.deepEqual(blockRows.sort(), [...EXPECTED_BLOCK_ROWS].sort());
  assert.deepEqual(pageRows.sort(), [...EXPECTED_PAGE_ROWS].sort());

  // Screen verbs accept block_id and page_id in their schemas and parser.
  for (const id of ['screen.act', 'screen.command', 'screen.ui']) {
    const props = (commandById[id].input as {properties: Record<string, unknown>}).properties;
    assert.ok('block_id' in props, `${id} schema exposes block_id`);
    assert.ok('page_id' in props, `${id} schema exposes page_id`);
  }
  const parsedAct = parseAgentCommand('act', {action: 'delete-block', block_id: 'b-1', reason: 'Remove it.', base_revision: 'r2:1'});
  assert.ok('command' in parsedAct && parsedAct.command.kind === 'act' && (parsedAct.command as {blockId?: string}).blockId === 'b-1');
  const parsedCmd = parseAgentCommand('command', {query: 'Duplicate the picked page', page_id: 'p-1', reason: 'Copy it.', base_revision: 'r2:1'});
  assert.ok('command' in parsedCmd && parsedCmd.command.kind === 'command' && (parsedCmd.command as {pageId?: string}).pageId === 'p-1');
  const parsedUi = parseAgentCommand('ui', {action: 'act', name: 'delete-page', page_id: 'p-1', reason: 'Remove it.', base_revision: 'r2:1'});
  assert.ok('command' in parsedUi && parsedUi.command.kind === 'act' && (parsedUi.command as {pageId?: string}).pageId === 'p-1');

  // Literal "selection" is refused with 400 at parse time too.
  const selAct = parseAgentCommand('act', {action: 'delete-block', block_id: 'selection', reason: 'Remove it.', base_revision: 'r2:1'});
  assert.ok('error' in selAct, 'act refuses literal block_id "selection"');

  // Judge helper reads target directly from the row.
  const checkTarget = (authorityMod as Record<string, unknown>).checkTarget as
    | ((row: unknown, given: {blockId?: string; pageId?: string}, current: {blockId: string; pageId: string}) => {ok: true} | {ok: false; status: 400 | 409; error: string})
    | undefined;
  assert.equal(typeof checkTarget, 'function', 'authority.ts exports checkTarget(row, given, current)');
  const missB = checkTarget!(commandById['edit.delete'], {}, {blockId: 'b1', pageId: 'p1'});
  assert.equal(missB.ok, false);
  assert.equal(!missB.ok && missB.status, 400);
  const staleB = checkTarget!(commandById['edit.delete'], {blockId: 'b1'}, {blockId: 'b2', pageId: 'p1'});
  assert.equal(staleB.ok, false);
  assert.equal(!staleB.ok && staleB.status, 409);
  assert.deepEqual(checkTarget!(commandById['edit.delete'], {blockId: 'b2'}, {blockId: 'b2', pageId: 'p1'}), {ok: true});

  const missP = checkTarget!(commandById['edit.page-delete'], {}, {blockId: 'b1', pageId: 'p1'});
  assert.equal(missP.ok, false);
  assert.equal(!missP.ok && missP.status, 400);
  const staleP = checkTarget!(commandById['edit.page-delete'], {pageId: 'p1'}, {blockId: 'b1', pageId: 'p2'});
  assert.equal(staleP.ok, false);
  assert.equal(!staleP.ok && staleP.status, 409);
  assert.deepEqual(checkTarget!(commandById['edit.page-delete'], {pageId: 'p2'}, {blockId: 'b1', pageId: 'p2'}), {ok: true});
});

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.browser.close(); });

beforeEach(async () => {
  await rig.page.setViewportSize({width: 1440, height: 900});
  await rig.page.goto('http://localhost/');
  await rig.page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
  await rig.page.goto('http://localhost/');
  await rig.page.locator('[data-action="welcome-sample"]').click();
  await rig.page.locator('.space-frame.active').waitFor();
  await rig.page.evaluate('scene.board()');
  await rig.page.evaluate('scene.mark()');
});

const run = <T = Record<string, any>>(kind: string, payload: object = {}, surface = 'loopback') =>
  rig.page.evaluate<T>(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, 'claude-code', ${JSON.stringify(surface)})`);

test('every target-dependent screen edit row refuses missing (400) and stale (409) targets and succeeds with the right target across act, command and ui', async () => {
  const resetBoard = async () => {
    await rig.page.evaluate('scene.dispatchBoard(false)');
    await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
    // Seed a second page so page switching and delete-page have two pages.
    const c0 = await run('contract');
    const p1 = c0.active_page_id as string;
    const made = await run('apply', {
      reason: 'Add second page for target tests.',
      base_revision: c0.revision,
      ops: [{op: 'page', name: 'Second'}, {op: 'add', component_kind: 'hero'}, {op: 'add', component_kind: 'cta'}],
    });
    assert.equal(made.ok, true, JSON.stringify(made));
    const p2 = made.created_pages[0].page_id as string;
    // Switch back to p1 and select its second block (so move-up/move-down both work, and p1's hero is available as stale block).
    const rev1 = (await run('state')).revision;
    const sw = await run('act', {action: 'page', data: {id: p1}, reason: 'Back to first page.', base_revision: rev1});
    assert.equal(sw.ok, true, JSON.stringify(sw));
    const c1 = await run('contract');
    const page1 = c1.pages.find((p: any) => p.page_id === p1);
    const heroId = page1.blocks.find((b: any) => b.kind === 'hero').block_id as string;
    const otherBlockId = page1.blocks.find((b: any) => b.block_id !== heroId).block_id as string;
    // Select heroId so hero is selected and otherBlockId is the stale/other block.
    await run('act', {action: 'select', data: {id: heroId}});
    const live = await run('contract');
    return {p1, p2, heroId, otherBlockId, rev: live.revision as string};
  };

  type RowCase = {
    rowId: string;
    target: 'block' | 'page';
    action: string;
    data?: Record<string, string>;
    paletteQuery?: string;
    expectBlockSelected?: 'hero' | 'other';
  };

  const cases: RowCase[] = [
    {rowId: 'edit.move', target: 'block', action: 'move-down', paletteQuery: 'Move the picked block down', expectBlockSelected: 'hero'},
    {rowId: 'edit.duplicate', target: 'block', action: 'duplicate-block', expectBlockSelected: 'hero'},
    {rowId: 'edit.delete', target: 'block', action: 'delete-block', expectBlockSelected: 'hero'},
    {rowId: 'edit.image', target: 'block', action: 'apply-sample', data: {sample: 'desk-lamp'}, expectBlockSelected: 'hero'},
    {rowId: 'edit.add', target: 'page', action: 'add', data: {kind: 'cta'}, paletteQuery: 'Add CTA'},
    {rowId: 'edit.page-duplicate', target: 'page', action: 'duplicate-page', paletteQuery: 'Duplicate the picked page'},
    {rowId: 'edit.page-delete', target: 'page', action: 'delete-page'},
    {rowId: 'edit.page-rename', target: 'page', action: 'page-menu'},
    {rowId: 'edit.vibe', target: 'page', action: 'autofill', paletteQuery: 'Get Vibe'},
    {rowId: 'edit.direction', target: 'page', action: 'propose-directions'},
  ];

  // Ensure our test list matches every row carrying target in the table.
  assert.deepEqual(
    cases.map(c => c.rowId).sort(),
    [...EXPECTED_BLOCK_ROWS, ...EXPECTED_PAGE_ROWS].sort(),
  );

  for (const rowCase of cases) {
    const verbs: Array<{label: string; kind: 'act' | 'command' | 'ui'; build: (targetArg: Record<string, string>, rev: string) => Record<string, unknown>}> = [
      {label: 'act', kind: 'act', build: (t, rev) => ({action: rowCase.action, ...(rowCase.data ? {data: rowCase.data} : {}), ...t, reason: 'Target test.', base_revision: rev})},
      {label: 'ui(act)', kind: 'ui', build: (t, rev) => ({action: 'act', name: rowCase.action, ...(rowCase.data ? {data: rowCase.data} : {}), ...t, reason: 'Target test.', base_revision: rev})},
    ];
    if (rowCase.paletteQuery) {
      verbs.push(
        {label: 'command', kind: 'command', build: (t, rev) => ({query: rowCase.paletteQuery!, ...t, reason: 'Target test.', base_revision: rev})},
        {label: 'ui(command)', kind: 'ui', build: (t, rev) => ({action: 'command', query: rowCase.paletteQuery!, ...t, reason: 'Target test.', base_revision: rev})},
      );
    }

    for (const verb of verbs) {
      let ctx = await resetBoard();
      const key = rowCase.target === 'block' ? 'block_id' : 'page_id';
      const rightId = rowCase.target === 'block' ? ctx.heroId : ctx.p1;
      const staleId = rowCase.target === 'block' ? ctx.otherBlockId : ctx.p2;
      const beforeSeq = (await run('state', {}, 'loopback')).seq as number;

      // 1 & 2. Missing target (400) and stale target (409) across all 3 surfaces change nothing.
      for (const surface of ['loopback', 'mcp', 'inApp'] as const) {
        const missing = await run(verb.kind, verb.build({}, ctx.rev), surface);
        assert.equal(missing.status, 400, `${rowCase.rowId}/${verb.label}/${surface} missing ${key}: ${JSON.stringify(missing)}`);
        assert.equal(oneSentence(String(missing.error ?? '')), 1, `${rowCase.rowId}/${verb.label} missing error must be one sentence: ${missing.error}`);
        assert.equal((await run('state', {}, surface)).seq, beforeSeq, `${rowCase.rowId}/${verb.label} missing changed nothing`);

        const stale = await run(verb.kind, verb.build({[key]: staleId}, ctx.rev), surface);
        assert.equal(stale.status, 409, `${rowCase.rowId}/${verb.label}/${surface} stale ${key}: ${JSON.stringify(stale)}`);
        assert.equal(oneSentence(String(stale.error ?? '')), 1, `${rowCase.rowId}/${verb.label} stale error must be one sentence: ${stale.error}`);
        assert.match(String(stale.error ?? ''), /changed/i, `${rowCase.rowId}/${verb.label} stale error says selection/page changed: ${stale.error}`);
        assert.equal((await run('state', {}, surface)).seq, beforeSeq, `${rowCase.rowId}/${verb.label} stale changed nothing`);
      }

      // 3. Right target succeeds on each surface (resetting between mutating calls).
      for (const [i, surface] of (['loopback', 'mcp', 'inApp'] as const).entries()) {
        if (i > 0) ctx = await resetBoard();
        const liveRightId = rowCase.target === 'block' ? ctx.heroId : ctx.p1;
        const right = await run(verb.kind, verb.build({[key]: liveRightId}, ctx.rev), surface);
        assert.equal(right.error, undefined, `${rowCase.rowId}/${verb.label}/${surface} right ${key} should succeed: ${JSON.stringify(right)}`);
        assert.equal(right.status, undefined, `${rowCase.rowId}/${verb.label}/${surface} right ${key} status: ${JSON.stringify(right)}`);
        assert.equal(right.ok, true, `${rowCase.rowId}/${verb.label}/${surface} right ${key} ok: ${JSON.stringify(right)}`);
      }
    }
  }

  // Real race scenario from the brief: agent reads rev R + heroId, person clicks another block (rev unchanged),
  // agent sends act delete-block with block_id=heroId and rev R -> refused 409, person's newly picked block stays!
  {
    const ctx = await resetBoard();
    await rig.page.locator(`.space-frame.active [data-block-id="${ctx.otherBlockId}"]`).click();
    await rig.page.waitForTimeout(100);
    // Clear human lease wait via resetDoor while keeping selection on otherBlockId.
    await rig.page.evaluate(() => {
      // keep current selection, only clear human lease by toggling mark via scene
      const sel = document.querySelector('#app')!.getAttribute('data-selected-id');
      (window as unknown as {scene: {resetDoor: (a: string[], h: boolean) => void}}).scene.resetDoor(['claude-code'], false);
      return sel;
    });
    const afterPick = await run('contract');
    assert.equal(afterPick.revision, ctx.rev, 'picking another block did not move revision');
    assert.equal(afterPick.selection.block_id, ctx.otherBlockId, 'person picked the other block');

    const refused = await run('act', {action: 'delete-block', block_id: ctx.heroId, reason: 'Delete hero.', base_revision: ctx.rev});
    assert.equal(refused.status, 409, `stale delete-block must be 409: ${JSON.stringify(refused)}`);
    const stillThere = await run('contract');
    const blocks = stillThere.pages.find((p: any) => p.page_id === ctx.p1).blocks.map((b: any) => b.block_id);
    assert.ok(blocks.includes(ctx.otherBlockId), 'person’s newly picked block was not deleted');
    assert.ok(blocks.includes(ctx.heroId), 'hero was not deleted either');
  }

  // The person's own press is untouched (no block_id/page_id needed on UI click).
  {
    const ctx = await resetBoard();
    const countBefore = (await run('contract')).pages.find((p: any) => p.page_id === ctx.p1).block_count as number;
    await rig.page.locator('.inspector [data-action="delete-block"]').click();
    await rig.page.waitForTimeout(100);
    const countAfter = (await run('contract')).pages.find((p: any) => p.page_id === ctx.p1).block_count as number;
    assert.equal(countAfter, countBefore - 1, 'person clicking delete-block directly still deletes the selected block');
  }
});
