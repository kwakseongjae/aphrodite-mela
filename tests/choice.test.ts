/**
 * The page the person chose (src/choice/choice.ts), as acts and as what a board holds: who may act, what a choice keeps,
 * what a saved one is read as. What changes, undos and agents do to it is tests/choice-ledger.test.ts.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject, makeBlock, parseProject, type Page, type Project} from '../src/model.ts';
import {newBoard} from '../src/editor/starter.ts';
import {textHash} from '../src/ledger/sha256.ts';
import {pageHtml} from '../src/render.ts';
import {frameWidth} from '../src/editor/space.ts';
import {CHOICE_ERROR, choiceStatus, contentOf, decide, fitKept, hold, KEPT_BUDGET, keptSize, MAX_CHOICE_REASON, MAX_EARLIER, openKept, printOf, shownPrints, vouch, type Actor, type Order} from '../src/choice/choice.ts';

const AT = '2026-12-22T05:00:00.000Z';
const html = (id: string, text = id): Page => ({id, name: 'Page ' + id, blocks: [], kind: 'html', html: `<p>${text}</p>`});
const media = (id: string): Page => ({id, name: 'Picture', blocks: [], kind: 'media', media: {src: 'media:' + 'a'.repeat(64), mime: 'image/png', width: 10, height: 10}});
const board = (...pages: Page[]): Project => ({...initialProject(), pages, activePageId: pages[0].id});
let n = 0;
const me = (over: Partial<Actor> = {}): Actor => ({author: {kind: 'person', name: 'you'}, person: {id: '', name: ''}, at: AT, id: `choice-${++n}`, ...over});
const pick = (p: Project, page: string, more: Partial<Extract<Order, {act: 'choose'}>> = {}): Order => ({board: p.id, act: 'choose', page, shown: shownPrints(p, p.pages.map(x => x.id)), ...more});
function chosen(p: Project, order: Order, actor = me()) {
  const done = decide(p, order, actor);
  assert.ok(done.ok, JSON.stringify(done));
  const fit = fitKept(done.choices, print => done.texts[print] ?? p.kept?.[print]);
  hold(p, fit.choices, fit.kept);
  return p.choices!;
}

test('a choice holds its id, page, reason, time, person and every page it was chosen over', () => {
  const p = board(html('a'), html('b'), media('c'));
  const {standing} = chosen(p, pick(p, 'a', {compared: ['a', 'b'], reason: '  첫 화면이\n더 또렷해요 '}), me({person: {id: 'u1', name: '지수'}}));
  assert.deepEqual({id: standing!.id, at: standing!.at, by: standing!.by, reason: standing!.reason}, {id: `choice-${n}`, at: AT, by: {id: 'u1', name: '지수'}, reason: '첫 화면이 더 또렷해요'});
  assert.deepEqual([standing!.page.name, standing!.over.map(x => x.id)], ['Page a', ['b']]);
  assert.equal(choiceStatus(p), 'chosen');
  const all = board(html('a'), html('b'), media('c'));
  assert.deepEqual(chosen(all, pick(all, 'c')).standing!.over.map(x => x.id), ['a', 'b'], 'chosen without comparing, it is chosen over every page the board shows');
  const one = board(html('a'));
  assert.deepEqual(chosen(one, pick(one, 'a')).standing!.over, [], 'and over none on a board of one page');
});

test('nobody but a person decides, whatever act they send', () => {
  const p = board(html('a'), html('b'));
  chosen(p, pick(p, 'a'));
  const id = p.choices!.standing!.id, before = JSON.stringify(p);
  for (const author of [{kind: 'agent', name: 'claude-code'}, {kind: 'unknown', name: 'system'}, {kind: 'person', name: 'you', elsewhere: true}] as Actor['author'][])
    for (const order of [pick(p, 'b'), {board: p.id, act: 'reason', choice: id, reason: 'x'}, {board: p.id, act: 'withdraw', choice: id}] as Order[])
      assert.deepEqual(decide(p, order, me({author})), {ok: false, code: 'person_only', error: CHOICE_ERROR});
  assert.equal(JSON.stringify(p), before);
});

test('a choice is refused over pages that changed since they were shown, are gone, hidden or too few', () => {
  const p = board(html('a'), html('b')), order = pick(p, 'a', {compared: ['a', 'b']}) as Extract<Order, {act: 'choose'}>;
  const code = (o: Order, q = p, actor = me()) => { const r = decide(q, o, actor); return r.ok ? 'ok' : r.code; };
  p.pages[1].html = '<p>new</p>';
  assert.equal(code(order), 'changed', 'a page beside the chosen one counts too');
  assert.equal(code(pick(p, 'a', {shown: {}})), 'changed', 'nothing shown, nothing chosen');
  assert.equal(code(pick(p, 'a', {compared: ['a']})), 'compared');
  assert.equal(code(pick(p, 'a', {compared: ['b', 'c']})), 'no_page');
  assert.equal(code(pick(p, 'z')), 'no_page');
  const fresh = newBoard('New');
  assert.equal(code(pick(fresh, fresh.pages[0].id), fresh), 'no_page', 'the empty page a new board hides is no page to choose');
  assert.equal(code(pick(p, 'a', {reason: '가'.repeat(MAX_CHOICE_REASON + 1)})), 'reason');
  assert.equal(code(pick(p, 'a', {reason: '😀'.repeat(MAX_CHOICE_REASON)})), 'ok', 'counted in characters as a person counts them');
  chosen(p, pick(p, 'a'));
  assert.equal(code(pick(p, 'b'), p, me({id: p.choices!.standing!.id})), 'used_id');
  assert.equal(code({board: p.id, act: 'withdraw', choice: 'another'}), 'none');
});

test('a screen holds the board and the pages it showed: a copy of the board, or a page added since, is not what the person chose among', () => {
  const p = board(html('a'), html('b')), order = pick(p, 'a'), copy = {...parseProject(JSON.stringify(p)), id: 'copy'};
  const code = (q: Project, o: Order) => { const r = decide(q, o, me()); return r.ok ? 'ok' : r.code; };
  assert.equal(code(copy, order), 'changed', 'the same pages on another board');
  chosen(p, order);
  const standing = p.choices!.standing!.id, received = {...parseProject(JSON.stringify(p)), id: 'copy'};
  for (const act of ['reason', 'withdraw'] as const) assert.equal(code(received, {board: p.id, act, choice: standing}), 'changed', 'nor the same choice on it');
  const drawn = pick(p, 'a'); p.pages.push(html('late'));
  assert.equal(code(p, drawn), 'changed', 'a page the person never saw is not one they passed over');
  assert.equal(code(p, pick(p, 'a')), 'ok');
});

test('choosing again keeps the one before; a reason is written only by who chose; withdrawing leaves none', () => {
  const p = board(html('a'), html('b')), jisu = {id: 'u1', name: '지수'}, minho = {id: 'u2', name: '민호'};
  const first = chosen(p, pick(p, 'a', {reason: 'One'}), me({person: jisu})).standing!;
  const theirs = decide(p, {board: p.id, act: 'reason', choice: first.id, reason: 'Mine now'}, me({person: minho}));
  assert.equal(!theirs.ok && theirs.code, 'not_yours');
  assert.equal(chosen(p, {board: p.id, act: 'reason', choice: first.id, reason: 'Two'}, me({person: jisu})).standing!.reason, 'Two');
  const again = chosen(p, pick(p, 'b'), me({person: minho}));
  assert.deepEqual([again.standing!.page.id, again.earlier.map(c => [c.id, c.reason, c.ended!.how])], ['b', [[first.id, 'Two', 'replaced']]]);
  const gone = chosen(p, {board: p.id, act: 'withdraw', choice: again.standing!.id}, me({person: jisu}));
  assert.equal(gone.standing, undefined);
  assert.deepEqual(gone.earlier.map(c => c.ended!.how), ['withdrawn', 'replaced']);
  assert.equal(choiceStatus(p), 'none');
});

test('content is what a page shows: not its name, and a section page\'s look with its sections', () => {
  const p = board(html('a'), {id: 's', name: 'Sections', blocks: [makeBlock('hero', true)]}, media('m')), print = (i: number) => printOf(p, p.pages[i]);
  const was = [print(0), print(1), print(2)];
  p.pages.forEach(x => { x.name += '!'; }); p.name = 'Other'; p.brief = 'Other'; p.system = {...p.system, name: 'Renamed', description: 'x', originalMarkdown: '# x'};
  assert.deepEqual([print(0), print(1), print(2)], was);
  p.system = {...p.system, accent: '#123456'};
  assert.deepEqual([print(0) === was[0], print(1) === was[1], print(2) === was[2]], [true, false, true], 'a colour is on the section page and on no other');
  assert.equal(print(1), printOf(parseProject(JSON.stringify(p)), p.pages[1]), 'saved and read, the same');
});

test('the kept pages open as they were after the board lost them, each text kept once', () => {
  const p = board(html('a', 'same'), html('b', 'same'), {id: 's', name: 'Sections', blocks: [makeBlock('hero', true)]}, media('m'));
  p.system = {...p.system, accent: '#123456'};
  const words = contentOf(p, p.pages[2]);
  const {standing} = chosen(p, pick(p, 'a'));
  assert.equal(Object.keys(p.kept!).length, 3, 'two pages of one text keep it once');
  assert.equal(p.kept![textHash(words)], words);
  p.pages = [html('z')]; p.activePageId = 'z'; p.system = {...p.system, accent: '#ffffff'};
  const read = parseProject(JSON.stringify(p)), open = (i: number) => { const o = openKept(read, [standing!.page, ...standing!.over][i]); assert.ok('page' in o, JSON.stringify(o)); return o; };
  assert.equal(open(0).page.html, '<p>same</p>');
  assert.equal(open(2).board.system.accent, '#123456', 'a section page comes back in the colours it had');
  assert.equal(open(2).page.blocks[0].kind, 'hero');
  assert.equal(open(3).page.media!.src, 'media:' + 'a'.repeat(64));
  assert.equal(open(0).board.pages.length, 1);
  read.kept![standing!.page.print] = '<p>swapped</p>';
  assert.deepEqual(openKept(read, standing!.page), {left: 'missing'}, 'a text that is not what its hash says is not shown as the page');
});

test('a kept page opens as it was drawn, what it was drawn without included, whatever the board is drawn with since, and at its width', () => {
  const p = board(html('a'), {id: 's', name: 'Sections', blocks: [makeBlock('hero', true), makeBlock('cta')]}, media('m'));
  p.space = {frames: {a: {x: 0, y: 0, preset: 'mobile'}, s: {x: 600, y: 0, preset: 'custom', width: 700}}};
  delete p.contentLanguage; delete p.system.headingFamily; delete p.system.surface;
  const was = pageHtml(p, p.pages[1]), {standing} = chosen(p, pick(p, 'a')), pages = [standing!.page, ...standing!.over];
  assert.deepEqual(pages.map(x => x.width), [390, 700, undefined]);
  Object.assign(p.system, {headingFamily: 'Papyrus', surface: '#ff0000', accent: '#00ff00', type: {heading: {size: 90}}}); p.contentLanguage = 'ko'; p.space = {frames: {}};
  const read = parseProject(JSON.stringify(p));
  for (const kept of pages) {
    const open = openKept(read, kept);
    assert.ok('page' in open, kept.id);
    assert.equal(printOf(open.board, open.page), kept.print, kept.id);
    if (kept.width) assert.equal(frameWidth(open.board.space!.frames[kept.id]), kept.width, kept.id);
    if (kept.id === 's') assert.equal(pageHtml(open.board, open.page), was);
  }
});

test('what does not fit is said in the choice: the standing choice\'s page is kept before any other', () => {
  const big = (id: string, size: number) => html(id, id.repeat(size)), p = board(big('a', 1_900_000), big('b', 1_900_000), big('c', 1_900_000), html('d'));
  const {standing} = chosen(p, pick(p, 'c'));
  assert.deepEqual([standing!.page, ...standing!.over].map(x => [x.id, x.left]), [['c', undefined], ['a', undefined], ['b', 'room'], ['d', undefined]]);
  assert.ok(keptSize(p.kept) <= KEPT_BUDGET);
  assert.deepEqual(openKept(p, standing!.over[1]), {left: 'room'});
  const next = chosen(p, pick(p, 'b'));
  assert.deepEqual([next.standing!.page.left, next.earlier[0].page.left], [undefined, 'room'], 'an earlier choice\'s pages give way first');
  assert.equal(next.earlier[0].page.name, 'Page c', 'and its name and the choice stay');
});

test('a board keeps its newest earlier choices, and says no more than that', () => {
  const p = board(html('a'), html('b'));
  for (let i = 0; i < MAX_EARLIER + 5; i++) chosen(p, pick(p, i % 2 ? 'a' : 'b'));
  assert.equal(p.choices!.earlier.length, MAX_EARLIER);
  assert.equal(p.choices!.earlier[0].id, `choice-${n - 1}`);
  assert.equal(new Set(p.choices!.earlier.map(c => c.id)).size, MAX_EARLIER);
});

test('a saved choice reads back the same; one that does not hold together goes and the board opens', () => {
  const p = board(html('a'), html('b'));
  chosen(p, pick(p, 'a', {reason: 'Clear'})); chosen(p, pick(p, 'b'));
  const read = parseProject(JSON.stringify(p));
  assert.deepEqual([read.choices, read.kept], [p.choices, p.kept]);
  const broken = (change: (c: any) => void) => { const raw = JSON.parse(JSON.stringify(p)); change(raw); return parseProject(JSON.stringify(raw)); };
  assert.equal(broken(r => { r.choices.standing.by = {kind: 'agent', name: 'bot'}; }).choices!.standing, undefined, 'an agent is no one who chose');
  assert.equal(broken(r => { r.choices.standing.reason = 'x'.repeat(201); }).choices!.standing, undefined);
  assert.equal(broken(r => { r.choices.standing.ended = r.choices.earlier[0].ended; }).choices!.standing, undefined);
  assert.equal(broken(r => { r.choices.earlier[0].id = r.choices.standing.id; }).choices!.earlier.length, 0, 'one id is one choice');
  assert.equal(broken(r => { r.choices = 'yes'; }).choices, undefined);
  assert.equal(broken(r => { r.kept = {}; }).choices!.standing!.page.left, 'missing');
  assert.equal(broken(r => { r.kept['f'.repeat(64)] = 'stray'; }).kept!['f'.repeat(64)], undefined, 'a text no choice names goes');
});

test('a file\'s choice is the other copy\'s: marked, its texts checked, and never chosen here', () => {
  const p = board(html('a'), html('b'));
  chosen(p, pick(p, 'a')); chosen(p, pick(p, 'b'));
  const print = p.choices!.standing!.over[0].print, file = parseProject(JSON.stringify(p));
  file.kept![print] = '<script>other()</script>';
  vouch(file, AT, 'file');
  assert.equal(choiceStatus(file), 'chosen_elsewhere');
  assert.ok(file.choices!.earlier.every(c => c.elsewhere && c.ended!.by.elsewhere));
  assert.equal(file.choices!.standing!.over[0].left, 'missing', 'a text that is not what its hash says is not kept');
  const mine = decide(file, {board: file.id, act: 'reason', choice: file.choices!.standing!.id, reason: 'x'}, me());
  assert.equal(!mine.ok && mine.code, 'not_yours', 'nobody here writes a reason under their name');
  chosen(file, pick(file, 'b'));
  assert.equal(choiceStatus(file), 'chosen');
});

test('a board whose chosen page is not what was chosen needs another look when it comes in, and one without it has no choice', () => {
  const p = board(html('a'), html('b'));
  chosen(p, pick(p, 'a'));
  const other = parseProject(JSON.stringify(p)); other.pages[0].html = '<p>changed on disk</p>';
  vouch(other, AT);
  assert.deepEqual(other.choices!.standing!.look, {at: AT, by: [{kind: 'unknown', name: 'unknown'}]});
  const gone = parseProject(JSON.stringify(p)); gone.pages.shift(); gone.activePageId = 'b';
  vouch(gone, AT);
  assert.deepEqual([gone.choices!.standing, gone.choices!.earlier[0].ended!.how], [undefined, 'deleted']);
  const same = parseProject(JSON.stringify(p)); vouch(same, AT);
  assert.deepEqual(same.choices, p.choices);
});
