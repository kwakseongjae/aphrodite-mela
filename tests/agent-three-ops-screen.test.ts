/**
 * 0.3-N1c on the real editor: each of the three ops against the person's own press on the same target
 * (drive both, compare the boards), and what the person is looking at while an agent uses them: the
 * page on screen, the page seen on its own, the selection, a new board's hidden page. On every agent
 * surface, behind the door, against an older revision, and as a batch that fails on its last op.
 */
import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rmdir, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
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
const lastToast = async () => (await rig.page.evaluate(() => [...document.querySelectorAll('#toast .ui-toast-text')].map(e => e.textContent ?? ''))).at(-1) ?? '';
const KEEP_GONE = 'The page this proposal was made from is gone. The proposal is now a page of its own.';
const USE_GONE = 'The page this proposal was made from is gone, so nothing was replaced. The proposal is now a page of its own.';
/** A press that leaves what it opened open: the person's hold on the screen is waited out instead of cleared. */
async function pressAndWait(action: string) {
  await rig.page.evaluate((a) => { const b = document.createElement('button'); b.id = 'n1c-probe'; b.dataset.action = a; Object.assign(b.style, {position: 'fixed', left: '0', top: '0', width: '24px', height: '24px', zIndex: '2147483647'}); document.body.append(b); }, action);
  await rig.page.locator('#n1c-probe').click();
  await rig.page.evaluate(() => document.querySelector('#n1c-probe')?.remove());
  await new Promise(resolve => setTimeout(resolve, 5_200)); // the person's press holds the screen for five seconds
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

/** A board of sections with a second section page beside it, the first page open, its first block selected. */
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
  await rig.page.evaluate('scene.sample()');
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
  // Ruling 6: the person stays on the page; when the page itself changes, it is drawn again with the change.
  await rig.page.evaluate(() => { (document.querySelector('.page-view-body') as HTMLElement).dataset.n1c = 'before'; });
  const twin = await apply({page_id: p2, ops: [{op: 'duplicate', block_id: 'n1c-hero'}]});
  assert.equal(twin.ok, true, JSON.stringify(twin).slice(0, 400));
  assert.equal((await shown()).pageView, p2, 'still the same page, seen on its own');
  assert.equal(await rig.page.evaluate(() => document.querySelectorAll('.page-view-body[data-n1c="before"]').length), 0, 'drawn again with the change');
  assert.equal(await rig.page.evaluate((id) => document.querySelectorAll(`.page-view[data-page-view="${id}"]`).length, p2), 1);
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

test('on a new board, the hidden first page is not a target, and the person\'s undo takes the board back to before the agent\'s page', async () => {
  await rig.page.evaluate("scene.board('Starter')");
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const start = await board();
  const c0 = await run('contract');
  const starter = c0.active_page_id as string;
  assert.equal(start.starter, starter);
  const made = await run('apply', {reason: WHY, base_revision: c0.revision, ops: [{op: 'html_page', name: 'Briefing', html: '<h1>Week 47</h1>'}]});
  assert.equal(made.ok, true, JSON.stringify(made));
  const at = await seq();
  for (const op of ['delete_page', 'duplicate_page']) {
    const refused = await apply({ops: [{op, page_id: starter}]});
    assert.equal(refused.status, 409, `${op}: ${JSON.stringify(refused).slice(0, 300)}`);
    assert.match(String(refused.error), /not shown yet/);
  }
  for (const op of ['delete_page', 'duplicate_page']) {
    const sneaked = await apply({page_id: starter, ops: [{op: 'add', component_kind: 'hero'}, {op, page_id: starter}]});
    assert.equal(sneaked.status, 409, `add then ${op}: ${JSON.stringify(sneaked).slice(0, 300)}`);
  }
  assert.equal(await seq(), at, 'nothing reached the ledger');
  assert.equal((await shown()).frame, made.created_pages[0].page_id, 'nothing moved on screen');
  await personUndo();
  const back = await board();
  assert.deepEqual(design(start, back, true), design(start, start, true), 'the board is as it was before the agent\'s html page');
  assert.equal(back.starter, starter, 'the first page is hidden again');
});

test('on a new board whose first page is hidden, the visible pages are targets as the person\'s presses leave them', async () => {
  await rig.page.evaluate("scene.board('Starter')");
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const c0 = await run('contract');
  const starter = c0.active_page_id as string;
  const made = await run('apply', {reason: WHY, base_revision: c0.revision, ops: [{op: 'html_page', name: 'X', html: '<h1>X</h1>'}, {op: 'html_page', name: 'Y', html: '<h1>Y</h1>'}]});
  assert.equal(made.ok, true, JSON.stringify(made));
  const [x, y] = made.created_pages.map((p: Any) => p.page_id as string);
  assert.equal((await shown()).frame, x, 'the board shows the first html page while the hidden page is open');
  // Ruling 7: the person's delete of the page on screen against the op on the same page, the open page compared too.
  const start = await board();
  assert.equal(start.activePageId, starter);
  await press('delete-page');
  const byPerson = await board();
  assert.equal(byPerson.activePageId, y, 'the person\'s delete opens the next page shown');
  await personUndo();
  assert.deepEqual(design(start, await board()), design(start, start), 'the undo is exact');
  assert.equal((await board()).activePageId, x, 'and it opens the page it brought back, which is no part of the design');
  const gone = await apply({ops: [{op: 'delete_page', page_id: x}]});
  assert.equal(gone.ok, true, JSON.stringify(gone).slice(0, 400));
  assert.deepEqual(design(start, await board(), true), design(start, byPerson, true), 'the op leaves what the person\'s delete leaves, open page and all');
  const h = y;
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
  const shownGone = await apply({ops: [{op: 'delete_page', page_id: h}]});
  assert.equal(shownGone.ok, true, JSON.stringify(shownGone));
  assert.equal((await shown()).frame, c, 'the page on screen went; the board shows the first page it has left');
  assert.equal((await board()).starter, starter);
  const last = await apply({ops: [{op: 'delete_page', page_id: c}]});
  assert.equal(last.ok, true, JSON.stringify(last));
  const empty = await board();
  assert.deepEqual(empty.pages.map((p: Any) => p.id), [starter], 'back to the empty board, its first page still hidden');
  assert.equal(empty.starter, starter);
  const none = await apply({ops: [{op: 'delete_page', page_id: starter}]});
  assert.equal(none.status, 409, JSON.stringify(none));
});

/* Ruling 3: a proposal whose source page is gone, by the agent's delete_page or by the person's own delete. */
async function proposalsOnP1() {
  const {p1} = await twoPages();
  const seeded = await run('apply', {reason: WHY, base_revision: await revision(), patch: [
    {op: 'insert_page', index: (await board()).pages.length, page: {id: 'n1c-pr1', name: 'Option A', blocks: [{id: 'n1c-pr1-hero', kind: 'hero', title: 'A', text: '', label: 'Go', image: '', filled: false}], proposal: {fromPageId: p1, label: 'Option A', kind: 'reference-direction'}}},
    {op: 'insert_page', index: (await board()).pages.length + 1, page: {id: 'n1c-pr2', name: 'Option B', blocks: [{id: 'n1c-pr2-hero', kind: 'hero', title: 'B', text: '', label: 'Go', image: '', filled: false}], proposal: {fromPageId: p1, label: 'Option B', kind: 'reference-direction'}}},
  ]});
  assert.equal(seeded.ok, true, JSON.stringify(seeded).slice(0, 400));
  return p1;
}
async function answerAfterSourceGone(p1: string) {
  const contract = await run('contract');
  for (const id of ['n1c-pr1', 'n1c-pr2']) assert.deepEqual(contract.pages.find((p: Any) => p.page_id === id).proposal, {label: id === 'n1c-pr1' ? 'Option A' : 'Option B', kind: 'reference-direction', from_page_id: null, from_page_gone: true}, `${id}: the contract does not point at the page that is gone`);
  assert.equal((await board()).pages.some((p: Any) => p.id === p1), false);
  for (const [action, id, said] of [['proposal-keep', 'n1c-pr1', KEEP_GONE], ['proposal-accept', 'n1c-pr2', USE_GONE]]) {
    const at = await seq();
    await press(action, {id});
    assert.equal(await lastToast(), said, `${action}: the notice says what happened`);
    assert.equal(await seq(), at + 1, `${action}: one change`);
    const page = (await board()).pages.find((p: Any) => p.id === id);
    assert.equal(page?.proposal, undefined, `${action}: a page of its own`);
    assert.equal((await run('contract')).pages.find((p: Any) => p.page_id === id).proposal, undefined);
  }
}

test('a proposal whose source page an agent deleted answers both buttons truthfully', async () => {
  const p1 = await proposalsOnP1();
  const gone = await apply({ops: [{op: 'delete_page', page_id: p1}]});
  assert.equal(gone.ok, true, JSON.stringify(gone).slice(0, 400));
  await answerAfterSourceGone(p1);
});

test('a proposal whose source page the person deleted answers both buttons truthfully', async () => {
  const p1 = await proposalsOnP1();
  assert.equal((await shown()).frame, p1);
  await press('delete-page');
  await answerAfterSourceGone(p1);
});

/* Ruling 8: a page menu open while an agent leaves one page tells the truth, and a press of Delete never does nothing silently. */
test('an open page menu says the only page cannot be deleted once an agent leaves one, and a press says why', async () => {
  const {p1} = await twoPages();
  await pressAndWait('page-menu');
  const row = () => rig.page.evaluate(() => { const b = document.querySelector('#modal-root .project-menu-actions [data-action="delete-page"]') as HTMLElement | null; return b ? {off: b.getAttribute('aria-disabled'), why: b.dataset.why ?? ''} : null; });
  assert.deepEqual(await row(), {off: null, why: ''}, 'two pages: Delete is offered');
  const others = (await board()).pages.filter((p: Any) => p.id !== p1).map((p: Any) => ({op: 'delete_page', page_id: p.id}));
  const left = await apply({ops: others});
  assert.equal(left.ok, true, JSON.stringify(left).slice(0, 400));
  assert.equal((await board()).pages.length, 1);
  assert.deepEqual(await row(), {off: 'true', why: 'This is the only page on the board.'}, 'the open menu says it cannot delete the only page');
  // The real row says why where the person reads it: its tooltip on hover, and to a screen reader as its description.
  const real = rig.page.locator('#modal-root .project-menu-actions [data-action="delete-page"]');
  assert.equal(await real.getAttribute('aria-description'), 'This is the only page on the board.');
  await real.hover();
  await rig.page.waitForFunction(() => document.querySelector('#ui-tip.is-on')?.textContent === 'This is the only page on the board.');
  const at = await seq();
  await real.click({force: true}); // Playwright waits for an enabled control; the person's press does not
  assert.equal(await seq(), at, 'pressing it removes nothing');
  assert.equal((await board()).pages.length, 1);
  // A press that still reaches the handler on the last page (a row drawn before the change) says why too.
  await press('delete-page');
  assert.equal(await lastToast(), 'This is the only page on the board.');
  assert.equal(await seq(), at);
});

test('the open page menu follows the pages both ways, with an html page on screen', async () => {
  const c0 = await run('contract');
  const made = await run('apply', {reason: WHY, base_revision: c0.revision, ops: [{op: 'html_page', name: 'Only', html: '<h1>Only</h1>'}]});
  assert.equal(made.ok, true, JSON.stringify(made).slice(0, 300));
  const only = made.created_pages[0].page_id as string;
  const rest = (await board()).pages.filter((p: Any) => p.id !== only).map((p: Any) => ({op: 'delete_page', page_id: p.id}));
  const left = await apply({ops: rest});
  assert.equal(left.ok, true, JSON.stringify(left).slice(0, 300));
  assert.equal((await shown()).frame, only, 'the html page is on screen, alone');
  await pressAndWait('page-menu');
  const row = () => rig.page.evaluate(() => { const b = document.querySelector('#modal-root .project-menu-actions [data-action="delete-page"]') as HTMLElement | null; return b ? {off: b.getAttribute('aria-disabled'), why: b.dataset.why ?? ''} : null; });
  assert.deepEqual(await row(), {off: 'true', why: 'This is the only page on the board.'}, 'one page: Delete says why not');
  const copy = await apply({ops: [{op: 'duplicate_page', page_id: only}]});
  assert.equal(copy.ok, true, JSON.stringify(copy).slice(0, 300));
  assert.deepEqual(await row(), {off: null, why: ''}, 'two pages: Delete is offered again');
  const gone = await apply({ops: [{op: 'delete_page', page_id: copy.created_pages[0].page_id}]});
  assert.equal(gone.ok, true, JSON.stringify(gone).slice(0, 300));
  assert.deepEqual(await row(), {off: 'true', why: 'This is the only page on the board.'}, 'one again: says why not again');
});

/* 0.3-N1c fix 2 (1): a board keeps a page that is not a proposal, for the person and on every agent path. */
const proposalPage = (id: string, from: string, label: string) => ({id, name: label, blocks: [{id: `${id}-hero`, kind: 'hero', title: label, text: '', label: 'Go', image: '', filled: false}], proposal: {fromPageId: from, label, kind: 'reference-direction'}});
async function onePageWithProposals() {
  const c0 = await run('contract');
  const s = c0.active_page_id as string;
  const others = c0.pages.filter((p: Any) => p.page_id !== s).map((p: Any) => ({op: 'delete_page', page_id: p.page_id}));
  if (others.length) assert.equal((await apply({ops: others})).ok, true);
  const n = (await board()).pages.length;
  const seeded = await run('apply', {reason: WHY, base_revision: await revision(), patch: [{op: 'insert_page', index: n, page: proposalPage('n1c-q1', s, 'Option A')}, {op: 'insert_page', index: n + 1, page: proposalPage('n1c-q2', s, 'Option B')}]});
  assert.equal(seeded.ok, true, JSON.stringify(seeded).slice(0, 300));
  return s;
}
const lastChange = async (since: number) => (await run('changes', {since})).changes.at(-1);

test('one page and its proposals: the person\'s delete, delete_page and patch keep the page, Discard may take a proposal, and undo is authored', async () => {
  const s = await onePageWithProposals();
  const at = await seq();
  assert.equal((await shown()).frame, s);
  await press('delete-page');
  assert.equal(await lastToast(), 'This is the only page on the board that is not a proposal.', 'the person\'s delete says why');
  const op = await apply({ops: [{op: 'delete_page', page_id: s}]});
  assert.equal(op.status, 409, JSON.stringify(op).slice(0, 300));
  const patched = await apply({patch: [{op: 'set', on: 'project', field: 'activePageId', value: 'n1c-q1'}, {op: 'remove_page', page_id: s}]});
  assert.equal(patched.status, 409, JSON.stringify(patched).slice(0, 300));
  assert.equal(await seq(), at, 'nothing reached the ledger');
  assert.ok((await board()).pages.some((p: Any) => p.id === s));
  await press('proposal-discard', {id: 'n1c-q1'});
  assert.equal(await seq(), at + 1, 'Discard of a proposal is one change');
  assert.equal((await lastChange(at)).author.kind, 'person');
  await personUndo();
  const undone = await lastChange(at + 1);
  assert.deepEqual([undone.author.kind, undone.source], ['person', 'undo'], 'the undo is the person\'s, tracked');
  assert.ok((await board()).pages.some((p: Any) => p.id === 'n1c-q1'), 'and the proposal is back');
});

test('proposals only: one may be discarded, the last says why and stays, and the board still reads and undoes', async () => {
  const s = await onePageWithProposals();
  // Built by hand: the one page that is not a proposal is made one (a patch sets the field; nothing is removed).
  const made = await run('apply', {reason: WHY, base_revision: await revision(), patch: [{op: 'set', on: 'page', page_id: s, field: 'proposal', value: {fromPageId: 'n1c-gone', label: 'Was the page', kind: 'agent'}}]});
  assert.equal(made.ok, true, JSON.stringify(made).slice(0, 300));
  assert.equal((await board()).pages.every((p: Any) => p.proposal), true, 'proposals only');
  const at = await seq();
  await press('proposal-discard', {id: 'n1c-q1'});
  await press('proposal-discard', {id: 'n1c-q2'});
  assert.equal(await seq(), at + 2, 'two of three may go');
  await press('proposal-discard', {id: s});
  assert.equal(await lastToast(), 'This is the only page on the board.', 'the last one says why, and no error is shown');
  assert.equal(await seq(), at + 2, 'the last one stays');
  assert.equal((await board()).pages.length, 1);
  const last = await apply({patch: [{op: 'remove_page', page_id: s}]});
  assert.equal(last.status, 409, JSON.stringify(last).slice(0, 300));
  assert.match(String(last.error), /only page on the board/);
  assert.equal((await run('contract')).pages.length, 1, 'the board still reads');
  await personUndo();
  const undone = await lastChange(at + 2);
  assert.deepEqual([undone.author.kind, undone.source], ['person', 'undo']);
  assert.equal((await board()).pages.length, 2);
});

/* 0.3-N1c fix 3: a page that is a proposal of itself reaches a board only in a file received; an agent's batch is refused. */
const OWN = {fromPageId: 'n1c-s', label: 'Own', kind: 'agent'};
let received = 0;
async function receive(rest: Any[]) {
  const {ledger: _ledger, starter: _starter, space: _space, approvedFingerprint: _approved, ...base} = await board();
  const id = `n1c-received-${++received}`;
  const file = {...base, id, name: 'Received', activePageId: 'n1c-s', pages: [{...proposalPage('n1c-s', 'n1c-s', 'Own'), proposal: OWN}, ...rest]};
  const [chooser] = await Promise.all([rig.page.waitForEvent('filechooser'), press('import-project')]);
  // By its path: Playwright fires an untrusted change for a buffer, which the app's file picker does not take.
  const dir = await mkdtemp(join(tmpdir(), 'n1c-received-')), path = join(dir, 'received.json');
  await writeFile(path, JSON.stringify(file));
  await chooser.setFiles(path);
  await rig.page.waitForFunction((id) => JSON.parse((window as any).scene.boardJson()).id === id, id);
  await unlink(path);
  await rmdir(dir);
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  assert.deepEqual((await board()).pages.find((p: Any) => p.id === 'n1c-s').proposal, OWN, 'the board came with a proposal of itself');
}
test('Use this and Keep as page on a received proposal of itself keep every page, open one that is there, and undo exactly', async () => {
  const q = proposalPage('n1c-q', 'n1c-s', 'Option'), t = {...proposalPage('n1c-t', 'n1c-s', 'T'), proposal: undefined};
  for (const {rest, action, id, said, left} of [
    {rest: [], action: 'proposal-accept', id: 'n1c-s', said: USE_GONE, left: ['n1c-s']},
    {rest: [t], action: 'proposal-accept', id: 'n1c-s', said: USE_GONE, left: ['n1c-s', 'n1c-t']},
    {rest: [t], action: 'proposal-keep', id: 'n1c-s', said: KEEP_GONE, left: ['n1c-s', 'n1c-t']},
    {rest: [q], action: 'proposal-keep', id: 'n1c-q', said: 'The proposal was kept as a page of its own.', left: ['n1c-s', 'n1c-q']},
    {rest: [q], action: 'proposal-accept', id: 'n1c-q', said: 'The proposal replaced its source page.', left: ['n1c-s']},
  ]) {
    await receive(rest);
    const start = await board(), at = await seq(), name = `${action} on ${id} of ${start.pages.length}`;
    assert.equal(await rig.page.locator(`.space-frame [data-action="${action}"][data-id="${id}"]`).count(), 1, `${name}: the frame offers it`);
    await press(action, {id});
    assert.equal(await lastToast(), said, name);
    const now = await board();
    assert.deepEqual(now.pages.map((p: Any) => p.id), left, name);
    assert.ok(left.includes(now.activePageId), `${name}: the open page is on the board`);
    assert.equal((await run('contract')).pages.length, left.length, `${name}: an agent still reads the board`);
    assert.equal(await seq(), at + 1, `${name}: one change`);
    assert.equal((await lastChange(at)).author.kind, 'person');
    await personUndo();
    assert.deepEqual(design(start, await board()), design(start, start), `${name}: the undo is exact`);
  }
});

test('an agent cannot make a page a proposal of itself, on any surface', async () => {
  const s = (await run('contract')).active_page_id as string, at = await seq();
  for (const surface of ['loopback', 'mcp', 'inApp']) {
    const refused = await apply({patch: [{op: 'set', on: 'page', page_id: s, field: 'proposal', value: {fromPageId: s, label: 'Option', kind: 'agent'}}]}, surface);
    assert.equal(refused.status, 409, `${surface}: ${JSON.stringify(refused).slice(0, 300)}`);
    assert.match(String(refused.error), new RegExp(`page ${s} cannot be a proposal of itself`), surface);
  }
  assert.equal(await seq(), at);
  assert.equal((await board()).pages.find((p: Any) => p.id === s).proposal, undefined);
});

/* 0.3-N1c fix 2 (2): the hidden first page through patch, on every agent surface. */
test('on a new board, a patch cannot remove the hidden first page on any surface, and the person\'s undo is exact', async () => {
  await rig.page.evaluate("scene.board('Starter')");
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const start = await board();
  const c0 = await run('contract');
  const starter = c0.active_page_id as string;
  const made = await run('apply', {reason: WHY, base_revision: c0.revision, ops: [{op: 'html_page', name: 'Briefing', html: '<h1>Week 47</h1>'}]});
  assert.equal(made.ok, true, JSON.stringify(made));
  const h = made.created_pages[0].page_id as string;
  const at = await seq();
  for (const surface of ['loopback', 'mcp', 'inApp']) {
    const refused = await apply({patch: [{op: 'set', on: 'project', field: 'activePageId', value: h}, {op: 'remove_page', page_id: starter}]}, surface);
    assert.equal(refused.status, 409, `${surface}: ${JSON.stringify(refused).slice(0, 300)}`);
    assert.match(String(refused.error), /not shown yet/);
  }
  assert.equal(await seq(), at);
  await personUndo();
  assert.deepEqual(design(start, await board(), true), design(start, start, true), 'the board is as it was before the agent\'s html page');
});

/* 0.3-N1c fix 2 (3, 4): the card's "more" menu follows the pages as the page menu does, and a row that cannot be used says why on the control itself. */
test('the card "more" menu offers Delete again when an agent copies the only page, and takes it back when the copy goes', async () => {
  const c0 = await run('contract');
  const only = c0.active_page_id as string;
  const others = c0.pages.filter((p: Any) => p.page_id !== only).map((p: Any) => ({op: 'delete_page', page_id: p.page_id}));
  if (others.length) assert.equal((await apply({ops: others})).ok, true);
  await rig.page.keyboard.press('Meta+k');
  await rig.page.locator('#command-search').fill('card-tab');
  await rig.page.locator('#command-list [data-action="card-tab"]').first().click();
  await rig.page.waitForFunction(() => document.querySelector('.studio')?.getAttribute('data-card-arriving') === 'false');
  await rig.page.locator('[data-pop="card-more"]').click();
  await new Promise(resolve => setTimeout(resolve, 5_200)); // the person's press holds the screen for five seconds
  const row = () => rig.page.evaluate(() => { const b = document.querySelector('.ui-pop [data-action="delete-page"]') as HTMLElement | null; return b ? {off: b.getAttribute('aria-disabled'), why: b.dataset.why ?? ''} : null; });
  assert.deepEqual(await row(), {off: 'true', why: 'This is the only page on the board.'});
  const copy = await apply({ops: [{op: 'duplicate_page', page_id: only}]});
  assert.equal(copy.ok, true, JSON.stringify(copy).slice(0, 300));
  assert.deepEqual(await row(), {off: null, why: ''}, 'two pages: offered');
  const gone = await apply({ops: [{op: 'delete_page', page_id: copy.created_pages[0].page_id}]});
  assert.equal(gone.ok, true, JSON.stringify(gone).slice(0, 300));
  assert.deepEqual(await row(), {off: 'true', why: 'This is the only page on the board.'}, 'one again');
});

test('in Korean, both notices name the proposal\'s source page', async () => {
  await rig.page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'ko'); });
  await rig.page.goto('http://localhost/');
  await rig.page.evaluate('scene.sample()');
  await rig.page.locator('.space-frame.active').waitFor();
  await rig.page.evaluate('scene.board()');
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const p1 = await proposalsOnP1();
  assert.equal((await apply({ops: [{op: 'delete_page', page_id: p1}]})).ok, true);
  await press('proposal-keep', {id: 'n1c-pr1'});
  assert.equal(await lastToast(), '이 제안의 원본 페이지는 없어졌어요. 제안을 별도 페이지로 남겼어요.');
  await press('proposal-accept', {id: 'n1c-pr2'});
  assert.equal(await lastToast(), '이 제안의 원본 페이지가 없어서 바꿀 것이 없었어요. 제안을 별도 페이지로 남겼어요.');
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
