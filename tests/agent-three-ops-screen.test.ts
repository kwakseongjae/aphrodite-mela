/**
 * 0.3-N1c on the real editor: each of the three ops against the person's own press on the same target
 * (drive both, compare the boards), and what the person is looking at while an agent uses them: the
 * page on screen, the page seen on its own, the selection, a new board's hidden page. On every agent
 * surface, behind the door, against an older revision, and as a batch that fails on its last op.
 */
import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.browser.close(); });

const WHY = 'The person asked for a second version of this screen.';
type Any = Record<string, any>;
const run = <T = Any>(kind: string, payload: object = {}, surface = 'loopback') =>
  rig.page.evaluate<T>(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, 'claude-code', ${JSON.stringify(surface)})`);
const board = async (): Promise<Any> => JSON.parse(await rig.page.evaluate<string>('scene.boardJson()'));
const shown = async (): Promise<Any> => (await run('state')).state;
const revision = async () => (await run('state')).revision as string;
const seq = async () => (await run('state')).seq as number;
const apply = async (payload: Any, surface = 'loopback') => run('apply', {reason: WHY, base_revision: await revision(), ...payload}, surface);
/** The person's own press: a real click on a button carrying the action, as the board's controls carry it. */
async function press(action: string, data: Record<string, string> = {}) {
  await rig.page.evaluate(([action, data]) => {
    const b = document.createElement('button');
    b.id = 'n1c-probe'; b.dataset.action = action as string;
    for (const [k, v] of Object.entries(data as Record<string, string>)) b.dataset[k] = v;
    Object.assign(b.style, {position: 'fixed', left: '0', top: '0', width: '24px', height: '24px', zIndex: '2147483647'});
    document.body.append(b);
  }, [action, data] as const);
  await rig.page.locator('#n1c-probe').click();
  await rig.page.evaluate(() => document.querySelector('#n1c-probe')?.remove());
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
}
async function personUndo() {
  await rig.page.keyboard.press('Meta+z');
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
}
/** The design, with every page or block id `base` did not have named NEW0, NEW1, ... in page order, and without the open page unless asked. */
function design(base: Any, p: Any, withOpenPage = false): Any {
  const known = new Set(base.pages.flatMap((pg: Any) => [pg.id, ...pg.blocks.map((b: Any) => b.id)]));
  const fresh: string[] = [];
  for (const pg of p.pages) { if (!known.has(pg.id)) fresh.push(pg.id); for (const b of pg.blocks) if (!known.has(b.id)) fresh.push(b.id); }
  const {ledger: _ledger, activePageId, ...rest} = p;
  let text = JSON.stringify(withOpenPage ? {...rest, activePageId} : rest);
  fresh.forEach((id, i) => { text = text.split(id).join(`NEW${i}`); });
  return JSON.parse(text);
}

/** The sample board with a second section page beside it, the first page open, its first block selected. */
async function twoPages() {
  const c0 = await run('contract');
  const p1 = c0.active_page_id as string;
  const seeded = await run('apply', {reason: WHY, base_revision: c0.revision, patch: [{op: 'insert_page', index: c0.pages.length, page: {id: 'n1c-two', name: 'Second', blocks: [
    {id: 'n1c-hero', kind: 'hero', title: 'Second hero', text: '', label: 'Go', image: '', filled: false},
    {id: 'n1c-cta', kind: 'cta', title: 'Second cta', text: '', label: 'Now', image: '', filled: false},
  ]}}]});
  assert.equal(seeded.ok, true, JSON.stringify(seeded));
  const x = (await run('contract')).pages.find((p: Any) => p.page_id === p1).blocks[0].block_id as string;
  await run('act', {action: 'select', data: {id: x}});
  assert.equal((await shown()).selectedId, x);
  return {p1, p2: 'n1c-two', x};
}

beforeEach(async () => {
  await rig.page.setViewportSize({width: 1440, height: 900});
  await rig.page.goto('http://localhost/');
  await rig.page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
  await rig.page.goto('http://localhost/');
  await rig.page.locator('[data-action="welcome-sample"]').click();
  await rig.page.locator('.space-frame.active').waitFor();
  await rig.page.evaluate('scene.board()');
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
});

test('each op leaves the board as the person\'s own press on the same target leaves it, and the person\'s undo takes it back exactly', async () => {
  const {p1, x} = await twoPages();
  const cases: Array<{name: string; press: string; op: Any; samePage: boolean}> = [
    {name: 'duplicate', press: 'duplicate-block', op: {page_id: p1, ops: [{op: 'duplicate', block_id: x}]}, samePage: false},
    {name: 'duplicate_page', press: 'duplicate-page', op: {ops: [{op: 'duplicate_page', page_id: p1}]}, samePage: false},
    {name: 'delete_page', press: 'delete-page', op: {ops: [{op: 'delete_page', page_id: p1}]}, samePage: true},
  ];
  // A mobile frame to copy: the copy's frame is the desktop one any new frame gets, by the person's press and by the op.
  const mobile = await apply({ops: [{op: 'frame', page_id: p1, preset: 'mobile'}]});
  assert.equal(mobile.ok, true, JSON.stringify(mobile).slice(0, 400));
  for (const c of cases) {
    await run('act', {action: 'select', data: {id: x}});
    const start = await board();
    assert.equal(start.activePageId, p1, c.name);
    await press(c.press);
    const byPerson = await board();
    assert.notDeepEqual(design(start, byPerson), design(start, start), `${c.name}: the person's press changed the board`);
    await personUndo();
    assert.deepEqual(design(start, await board(), true), design(start, start, true), `${c.name}: the person's undo of their own press`);
    await run('act', {action: 'select', data: {id: x}});
    const at = await seq();
    const answer = await apply(c.op);
    assert.equal(answer.ok, true, `${c.name}: ${JSON.stringify(answer).slice(0, 400)}`);
    assert.equal(await seq(), at + 1, `${c.name}: one change`);
    const byAgent = await board();
    assert.deepEqual(design(start, byAgent, c.samePage), design(start, byPerson, c.samePage), `${c.name}: the same end state as the person's press`);
    const last = (await run('changes', {since: at})).changes.at(-1);
    assert.equal(last.author.name, 'claude-code', c.name);
    assert.equal(last.author.kind, 'agent', c.name);
    assert.equal(last.reason, WHY, c.name);
    assert.equal(last.source, 'agent:apply', c.name);
    if (c.name === 'duplicate') {
      const copy = byAgent.pages.find((p: Any) => p.id === p1).blocks[1];
      assert.deepEqual(answer.duplicated_blocks, [{block_id: copy.id, from_block_id: x, page_id: p1}], 'the reply names the new block');
    }
    if (c.name === 'duplicate_page') assert.deepEqual(answer.created_pages, [{page_id: byAgent.pages.at(-1).id, name: byAgent.pages.at(-1).name}], 'the reply names the new page');
    if (c.samePage) {
      assert.equal((await shown()).selectedId, '', 'the page on screen went, and its selection with it, as after the person\'s delete');
    } else {
      assert.equal(byAgent.activePageId, p1, `${c.name}: the page open stays open`);
      assert.equal((await shown()).selectedId, x, `${c.name}: the selection stays`);
    }
    await personUndo();
    assert.deepEqual(design(start, await board(), true), design(start, start, true), `${c.name}: the person's undo takes the agent's change back exactly`);
  }
});

test('on a page not on screen, nothing the person sees moves', async () => {
  const {p1, p2, x} = await twoPages();
  const look = async () => { const s = await shown(); return {frame: s.frame, selectedId: s.selectedId, pageView: s.pageView}; };
  const was = await look();
  assert.deepEqual(was, {frame: p1, selectedId: x, pageView: ''});
  for (const payload of [
    {page_id: p2, ops: [{op: 'duplicate', block_id: 'n1c-hero'}]},
    {ops: [{op: 'duplicate_page', page_id: p2}]},
    {ops: [{op: 'delete_page', page_id: p2}]},
  ]) {
    const answer = await apply(payload);
    assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 400));
    assert.deepEqual(await look(), was, JSON.stringify(payload.ops));
  }
  // The person on a page that is not the first the board shows; the agent deletes the first: the board does not jump to the next one.
  const seeded = await run('apply', {reason: WHY, base_revision: await revision(), patch: [{op: 'insert_page', index: (await board()).pages.length, page: {id: 'n1c-three', name: 'Third', blocks: [
    {id: 'n1c-three-hero', kind: 'hero', title: 'Third hero', text: '', label: 'Go', image: '', filled: false},
  ]}}, {op: 'insert_page', index: (await board()).pages.length + 1, page: {id: 'n1c-four', name: 'Fourth', blocks: [
    {id: 'n1c-four-hero', kind: 'hero', title: 'Fourth hero', text: '', label: 'Go', image: '', filled: false},
  ]}}]});
  assert.equal(seeded.ok, true, JSON.stringify(seeded).slice(0, 400));
  const moved = await run('act', {action: 'page', data: {id: 'n1c-four'}, reason: WHY, base_revision: await revision()});
  assert.equal(moved.ok, true, JSON.stringify(moved).slice(0, 400));
  await run('act', {action: 'select', data: {id: 'n1c-four-hero'}});
  const there = await look();
  assert.deepEqual(there, {frame: 'n1c-four', selectedId: 'n1c-four-hero', pageView: ''});
  const first = (await board()).pages[0].id;
  assert.notEqual(first, 'n1c-four');
  const gone = await apply({ops: [{op: 'delete_page', page_id: first}]});
  assert.equal(gone.ok, true, JSON.stringify(gone).slice(0, 400));
  assert.deepEqual(await look(), there, 'the page open and its selection stay; the board does not open the first page it has left');
  assert.equal((await board()).activePageId, 'n1c-four');
});

test('with a page seen on its own: it stays in view until it is the page deleted, and then the board is back as it was', async () => {
  const {p1, p2, x} = await twoPages();
  await press('page-view', {id: p2});
  assert.equal((await shown()).pageView, p2);
  let copy = '';
  for (const payload of [
    {page_id: p2, ops: [{op: 'duplicate', block_id: 'n1c-hero'}]},
    {ops: [{op: 'duplicate_page', page_id: p2}]},
  ]) {
    const answer = await apply(payload);
    assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 400));
    if (answer.created_pages) copy = answer.created_pages[0].page_id;
    assert.equal((await shown()).pageView, p2, `still seen on its own after ${JSON.stringify(payload.ops)}`);
  }
  const gone = await apply({ops: [{op: 'delete_page', page_id: p2}]});
  assert.equal(gone.ok, true, JSON.stringify(gone).slice(0, 400));
  const back = await shown();
  assert.equal(back.pageView, '', 'the page seen on its own went, so the person is back on the board');
  assert.equal(back.frame, p1, 'on the page that was open behind it');
  assert.equal(back.selectedId, x, 'with what was selected there');
  assert.equal((await board()).activePageId, p1);
  // The page open behind the one seen on its own goes: the one seen on its own stays in view.
  await press('page-view', {id: copy});
  assert.equal((await shown()).pageView, copy);
  const behind = await apply({ops: [{op: 'delete_page', page_id: p1}]});
  assert.equal(behind.ok, true, JSON.stringify(behind).slice(0, 400));
  assert.equal((await shown()).pageView, copy, 'still seen on its own');
  const now = await board();
  assert.ok(now.pages.some((p: Any) => p.id === now.activePageId) && now.activePageId !== p1, 'behind it, the board opened a page it still has');
});

test('on a new board whose first page is hidden', async () => {
  await rig.page.evaluate("scene.board('Starter')");
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const c0 = await run('contract');
  const starter = c0.active_page_id as string;
  const made = await run('apply', {reason: WHY, base_revision: c0.revision, ops: [{op: 'html_page', name: 'Briefing', html: '<h1>Week 47</h1>'}]});
  assert.equal(made.ok, true, JSON.stringify(made));
  const h = made.created_pages[0].page_id as string;
  assert.equal((await shown()).frame, h, 'the board shows the html page');
  const section = await run('apply', {reason: WHY, base_revision: await revision(), patch: [{op: 'insert_page', index: 2, page: {id: 'n1c-sec', name: 'Sections', blocks: [
    {id: 'n1c-sec-hero', kind: 'hero', title: 'Hero', text: '', label: 'Go', image: '', filled: false},
  ]}}]});
  assert.equal(section.ok, true, JSON.stringify(section).slice(0, 400));
  const twin = await apply({page_id: 'n1c-sec', ops: [{op: 'duplicate', block_id: 'n1c-sec-hero'}]});
  assert.equal(twin.ok, true, JSON.stringify(twin).slice(0, 400));
  assert.equal(twin.duplicated_blocks[0].from_block_id, 'n1c-sec-hero');
  assert.deepEqual((await board()).pages.find((p: Any) => p.id === 'n1c-sec').blocks.map((b: Any) => b.title), ['Hero', 'Hero']);
  assert.equal((await shown()).frame, h, 'the copy does not take the screen');
  assert.equal((await board()).starter, starter, 'the empty first page stays hidden');
  const dropped = await apply({ops: [{op: 'delete_page', page_id: 'n1c-sec'}]});
  assert.equal(dropped.ok, true, JSON.stringify(dropped).slice(0, 400));
  assert.equal((await shown()).frame, h);
  const copy = await apply({ops: [{op: 'duplicate_page', page_id: h}]});
  assert.equal(copy.ok, true, JSON.stringify(copy));
  const c = copy.created_pages[0].page_id as string;
  assert.equal((await shown()).frame, h, 'the copy does not take the screen');
  assert.equal((await board()).starter, starter, 'the empty first page stays hidden');
  const gone = await apply({ops: [{op: 'delete_page', page_id: h}]});
  assert.equal(gone.ok, true, JSON.stringify(gone));
  assert.equal((await shown()).frame, c, 'the page on screen went; the board shows the first page it has left');
  assert.equal((await board()).starter, starter);
  const hidden = await apply({ops: [{op: 'delete_page', page_id: starter}]});
  assert.equal(hidden.ok, true, JSON.stringify(hidden));
  const after = await board();
  assert.deepEqual(after.pages.map((p: Any) => p.id), [c]);
  assert.equal(after.starter, undefined, 'the hidden mark went with its page');
  assert.equal((await shown()).frame, c, 'what the person sees did not move');
  const last = await apply({ops: [{op: 'delete_page', page_id: c}]});
  assert.equal(last.status, 409, JSON.stringify(last));
  assert.match(String(last.error), /only page/);
});

test('every agent surface reaches them; behind a closed door, against an older revision, or in a batch that fails last, nothing changes', async () => {
  const {p1, p2, x} = await twoPages();
  for (const surface of ['loopback', 'mcp', 'inApp']) {
    const at = await seq();
    const answer = await apply({page_id: p2, ops: [{op: 'duplicate', block_id: 'n1c-hero'}, {op: 'duplicate_page', page_id: p2}]}, surface);
    assert.equal(answer.ok, true, `${surface}: ${JSON.stringify(answer).slice(0, 400)}`);
    assert.equal(await seq(), at + 1, surface);
  }
  const still = async () => ({seq: await seq(), board: design(await board(), await board(), true)});
  const was = await still();
  const old = await revision();
  const mixed = {page_id: p2, ops: [
    {op: 'duplicate', block_id: 'n1c-hero'},
    {op: 'duplicate_page', page_id: p1},
    {op: 'update', block_id: 'n1c-cta', fields: {title: 'Changed'}},
    {op: 'delete_page', page_id: p2},
    {op: 'delete', block_id: 'no-such-block'},
  ]};
  const failed = await apply(mixed);
  assert.equal(failed.ok, undefined, JSON.stringify(failed).slice(0, 400));
  assert.equal(failed.failed_at, 4);
  assert.deepEqual(await still(), was, 'a batch that fails on its last op leaves nothing');
  await rig.page.evaluate("scene.resetDoor([], false)");
  for (const op of [{op: 'duplicate', block_id: x}, {op: 'duplicate_page', page_id: p1}, {op: 'delete_page', page_id: p2}]) {
    const shut = await run('apply', {reason: WHY, base_revision: old, page_id: p1, ops: [op]});
    assert.equal(shut.status, 423, JSON.stringify(shut).slice(0, 300));
  }
  assert.deepEqual(await still(), was, 'behind the door nothing changes');
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const moved = await apply({page_id: p1, ops: [{op: 'update', block_id: x, fields: {title: 'Moved on'}}]});
  assert.equal(moved.ok, true);
  const now = await still();
  for (const op of [{op: 'duplicate', block_id: x}, {op: 'duplicate_page', page_id: p1}, {op: 'delete_page', page_id: p2}]) {
    const stale = await run('apply', {reason: WHY, base_revision: old, page_id: p1, ops: [op]});
    assert.equal(stale.status, 409, JSON.stringify(stale).slice(0, 300));
  }
  assert.deepEqual(await still(), now, 'against an older revision nothing changes');
});
