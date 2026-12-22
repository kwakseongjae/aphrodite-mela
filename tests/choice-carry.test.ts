/**
 * Where a choice goes with its board (0.3-CH): saved, sent as a board file with and without its history, brought in as a
 * project file, started from as a new board, and held to what a board may be long. No file makes one.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {initialProject, MAX_PROJECT, parseProject, type Page, type Project} from '../src/model.ts';
import {designOf, LEDGER_RESERVE} from '../src/ledger/ledger.ts';
import {begin, choose, end, newHistory} from '../src/ledger/session.ts';
import {choiceStatus, KEPT_BUDGET, keptSize, openKept, shownPrints} from '../src/choice/choice.ts';
import {duplicateProject, importedProject, LIBRARY_KEY, readLibrary, readTidied, savedText, upsertProject, type Library} from '../src/workspace/library.ts';
import {filesNamed, readBoardFile, writeBoardFile} from '../src/board-file.ts';
import {localRefsIn} from '../src/design/local-images.ts';
import {makeBlock} from '../src/model.ts';
import {runBatch} from '../src/agent/apply.ts';

const AT = '2026-12-22T05:00:00.000Z', ME = {kind: 'person' as const, name: 'you'};
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const SHA = createHash('sha256').update(PNG).digest('hex');
const html = (id: string, text = id): Page => ({id, name: 'Page ' + id, blocks: [], kind: 'html', html: `<p>${text}</p>`});
const none: Library = {version: 1, entries: []};
let n = 0;
function chosen(pages: Page[], page = pages[0].id, reason = 'Clear') {
  const p: Project = {...initialProject(), pages, activePageId: pages[0].id}, h = newHistory(p);
  const done = choose(p, {board: p.id, act: 'choose', page, reason, shown: shownPrints(p, pages.map(x => x.id))}, {author: ME, person: {id: 'u1', name: '지수'}, at: AT, id: `carry-${++n}`}, h, 'choice:make');
  assert.ok(done.ok, JSON.stringify(done));
  return {p, h, edit: (change: (p: Project) => void) => { const before = begin(p, h); change(p); end(p, before, {author: ME, source: 'editor:change'}, h); }};
}
const store = (raw: string) => ({getItem: (key: string) => key === LIBRARY_KEY ? raw : null, setItem() {}});
const host = () => { const files = new Map([[SHA, PNG]]); return {maxBytes: 1_000_000, stat: async (s: string) => files.has(s) ? {bytes: PNG.length, mime: 'image/png'} : undefined, read: async (s: string) => files.get(s), put: async (b: Blob) => ({sha: SHA, mime: b.type, bytes: b.size})} as never; };

test('a choice and its kept pages are saved with the board and read back the same', () => {
  const {p} = chosen([html('a'), html('b')]), library = upsertProject(none, p, AT), read = readLibrary(store(JSON.stringify(library)));
  assert.deepEqual([read.entries[0].project.choices, read.entries[0].project.kept], [p.choices, p.kept]);
  assert.equal(readTidied(read), false);
});

test('a saved board whose chosen page was changed by something else says so when it is read, and is written back once', () => {
  const {p} = chosen([html('a'), html('b')]), library = JSON.parse(JSON.stringify(upsertProject(none, p, AT))) as Library;
  library.entries[0].project.pages[0].html = '<p>changed on disk</p>';
  const read = readLibrary(store(JSON.stringify(library)));
  assert.equal(choiceStatus(read.entries[0].project), 'needs_look');
  assert.equal(readTidied(read), true);
});

for (const history of [true, false]) test(`a board file ${history ? 'with' : 'without'} its history carries the choice, the kept pages and their pictures, as the other copy's`, async () => {
  const pages = [html('a'), html('b', `<img src="media:${SHA}">`)], {p, edit} = chosen(pages);
  edit(x => { x.pages = [x.pages[0]]; });
  assert.deepEqual(filesNamed(p), [SHA], 'a picture only a kept page shows still belongs to the board');
  const out = await writeBoardFile(history ? p : designOf(p), host()), got = (await readBoardFile(out.bytes, host())).project;
  assert.deepEqual(out.left, []);
  assert.equal(choiceStatus(got), 'chosen_elsewhere');
  assert.deepEqual([got.choices!.standing!.reason, got.choices!.standing!.by, got.choices!.standing!.elsewhere], ['Clear', {id: 'u1', name: '지수'}, true]);
  const back = openKept(got, got.choices!.standing!.over[0]);
  assert.ok('page' in back && back.page.html!.includes(SHA));
  assert.equal(!!got.ledger, history);
});

test('a board file whose kept page is not what its hash says opens, with that page said to be missing', async () => {
  const {p} = chosen([html('a'), html('b')]), print = p.choices!.standing!.over[0].print;
  p.kept![print] = '<p>swapped</p>';
  const got = (await readBoardFile((await writeBoardFile(p, host())).bytes, host())).project;
  assert.equal(got.choices!.standing!.over[0].left, 'missing');
});

test('a project file brings a choice in as the other copy\'s, whether or not its id is one this library has', () => {
  const {p} = chosen([html('a'), html('b')]), raw = JSON.stringify(p);
  for (const library of [none, upsertProject(none, p, AT)]) assert.equal(choiceStatus(importedProject(raw, library)), 'chosen_elsewhere');
});

test('a new board started from another has its pages and none of its choices', () => {
  const {p} = chosen([html('a'), html('b')]), copy = duplicateProject(p);
  assert.deepEqual([copy.pages, copy.choices, copy.kept, copy.ledger], [p.pages, undefined, undefined, undefined]);
  assert.equal(choiceStatus(p), 'chosen');
});

test('a picture from the image library that only a kept section page shows is named by the board', () => {
  const hero = makeBlock('hero', true); hero.image = 'local:0123456789abcdef';
  const {p, edit} = chosen([html('a'), {id: 's', name: 'S', blocks: [hero]}]);
  edit(x => { x.pages = [x.pages[0]]; });
  assert.deepEqual(localRefsIn(p), ['0123456789abcdef']);
});

test('the kept pages give way before the design does, and the history after them, and the board always saves', () => {
  const big = (id: string, size: number) => html(id, id.repeat(size)), {p, edit} = chosen([big('a', 1_500_000), big('b', 1_500_000), html('c')]);
  assert.ok(keptSize(p.kept) > 3_000_000 && keptSize(p.kept) <= KEPT_BUDGET);
  edit(x => { for (let i = 0; i < 9; i++) x.pages.push(big('p' + i, 850_000)); });
  assert.ok(JSON.stringify(p).length > MAX_PROJECT);
  const saved = parseProject(savedText(p));
  assert.equal(saved.pages.length, 12);
  assert.equal(choiceStatus(saved), 'chosen');
  assert.deepEqual([saved.choices!.standing!.page.left, saved.choices!.standing!.over[0].left], [undefined, 'room'], 'the chosen page stays longest');
  assert.ok(saved.ledger!.changes.length > 0);
});

test('an agent\'s batch neither sees the kept pages as its own nor pushes them out', () => {
  const big = (id: string, size: number) => html(id, id.repeat(size)), {p} = chosen([big('a', 1_900_000), html('b')]);
  const run = (project: Project, html: string) => runBatch(project, {ops: [{op: 'html_set', page_id: 'b', html}]}, '');
  const small = run(p, '<p>new</p>');
  assert.ok(small.ok);
  assert.ok(small.designChars < 1_910_000 + 5_000, 'the design is measured without them');
  assert.deepEqual([small.project.choices, small.project.kept], [p.choices, p.kept]);
  for (let i = 0; i < 7; i++) p.pages.push(big('p' + i, 960_000));
  const room = MAX_PROJECT - LEDGER_RESERVE - JSON.stringify({...p, ledger: undefined}).length;
  assert.ok(room > 100_000 && room < 1_900_000, String(room));
  const over = run(p, 'x'.repeat(room + 1000));
  assert.ok(!over.ok && over.code === 'design_limit' && /kept with the person's choices/.test(over.error), JSON.stringify(over).slice(0, 300));
  assert.ok(run(p, 'x'.repeat(room - 1000)).ok);
});
