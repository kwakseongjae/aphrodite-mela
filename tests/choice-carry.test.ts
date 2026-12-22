/**
 * Where a choice goes with its board (0.3-CH): saved, sent as a board file with and without its history, brought in as a
 * project file, started from as a new board, and held to what a board may be long. No file makes one.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {initialProject, MAX_PROJECT, parseProject, type Page, type Project} from '../src/model.ts';
import {LEDGER_RESERVE} from '../src/ledger/ledger.ts';
import {begin, choose, end, newHistory} from '../src/ledger/session.ts';
import {strFromU8, unzipSync} from 'fflate';
import {exportBundle} from '../src/export.ts';
import {choiceStatus, KEPT_BUDGET, keptSize, oldPagesKept, openKept, shownPrints, withoutHistory, withoutOldPages} from '../src/choice/choice.ts';
import type {Sent} from '../src/sent.ts';
import {duplicateProject, importedProject, LIBRARY_KEY, libraryRefusal, makeRoom, readLibrary, readTidied, savedText, upsertProject, utf8Length, withoutEarlierPages, type Library} from '../src/workspace/library.ts';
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
  const out = await writeBoardFile(p, host(), {history, old: true}), got = (await readBoardFile(out.bytes, host())).project;
  assert.deepEqual(out.left, []);
  assert.equal(choiceStatus(got), 'chosen_elsewhere');
  assert.deepEqual([got.choices!.standing!.reason, got.choices!.standing!.by, got.choices!.standing!.elsewhere], ['Clear', {id: 'u1', name: '지수'}, true]);
  const back = openKept(got, got.choices!.standing!.over[0]);
  assert.ok('page' in back && back.page.html!.includes(SHA));
  assert.equal(!!got.ledger, history);
});

test('a file sent without its history carries the standing choice and its pages alone: no earlier choice, no page only they keep, and no word of who changed what', async () => {
  const pages = [html('a', 'FIRST-A'), html('b', `B<img src="media:${SHA}">`), html('c', 'ONLY-C')], {p, h, edit} = chosen(pages, 'a', 'Why A');
  const agent = begin(p, h); p.pages[0].html = '<p>SECOND-A</p>'; end(p, agent, {author: {kind: 'agent', name: 'claude-code'}, source: 'agent:apply'}, h);
  assert.ok(choose(p, {board: p.id, act: 'choose', page: 'b', compared: ['b', 'c'], reason: 'Why B', shown: shownPrints(p, ['b', 'c'])}, {author: ME, person: {id: 'u1', name: '지수'}, at: AT, id: `carry-${++n}`}, h, 'choice:make').ok);
  edit(x => { x.pages = x.pages.filter(y => y.id === 'b'); x.activePageId = 'b'; });
  const later = begin(p, h); p.pages[0].html += '!'; end(p, later, {author: {kind: 'agent', name: 'claude-code'}, source: 'agent:apply'}, h);
  p.approvedBefore = true;
  assert.equal(oldPagesKept(p), 3, 'with its history, two deleted pages and an edited one go along as they were');
  assert.equal(oldPagesKept(withoutHistory(p)), 2, 'and without it, the chosen one and the one it was made over');
  // A page is cleaned in the app's window; here each html page goes as one saying it could not be, and the board's own file is what is read.
  (globalThis as {window?: unknown}).window ??= {};
  const words = async (project: Project, sent?: Sent) => { const file = unzipSync((await writeBoardFile(project, host(), sent)).bytes), zip = unzipSync(await exportBundle(project, undefined, host(), sent)); return {board: strFromU8(file['board.json']), zip: strFromU8(zip['project.aphrodite.json']), files: Object.keys(file)}; };
  const bare = await words(p, {old: true}), asked = await words(p), all = await words(p, {history: true});
  for (const [name, text] of Object.entries({board: bare.board, zip: bare.zip, agent: asked.zip})) {
    const sent = JSON.parse(text) as Project;
    assert.doesNotMatch(text, /FIRST-A|SECOND-A|Why A|claude-code|approvedBefore/, name);
    assert.deepEqual([sent.ledger, sent.choices!.earlier, sent.choices!.standing!.reason, sent.choices!.standing!.at, sent.choices!.standing!.by, sent.choices!.standing!.look], [undefined, [], 'Why B', AT, {id: 'u1', name: '지수'}, {by: []}], name);
    if (name === 'agent') { assert.doesNotMatch(text, /ONLY-C/, 'asked for without a history, the page deleted since stays here'); assert.deepEqual([sent.choices!.standing!.page.left, sent.choices!.standing!.over[0].left], ['withheld', 'withheld']); }
    else assert.match(text, /ONLY-C/, `${name}: the page it was chosen over goes when the person includes it`);
  }
  for (const [name, text] of Object.entries({board: all.board, zip: all.zip})) assert.match(text, /FIRST-A.*Why A|Why A.*FIRST-A/s, `${name} with its history: all of it`);
  const got = (await readBoardFile((await writeBoardFile(p, host())).bytes, host())).project;
  assert.deepEqual([choiceStatus(got), got.choices!.standing!.elsewhere, got.choices!.standing!.look], ['needs_look', true, {by: []}], 'that it changed since is still said');
});

test('left out of a file, how a page looked before it was deleted or edited stays here; the choice, its reason and the pages that are as they were go', async () => {
  const {p, edit} = chosen([html('a', 'NOW-A'), html('b', 'SECRET-B'), html('c', 'SECRET-C'), html('d', 'SAME'), html('e', 'SAME')]);
  assert.equal(oldPagesKept(p), 0); assert.equal(withoutOldPages(p), p, 'nothing old, nothing to leave out');
  edit(x => { x.pages[1].html = '<p>public</p>'; x.pages = x.pages.filter(y => y.id !== 'c' && y.id !== 'e'); });
  assert.equal(oldPagesKept(p), 2, 'an edited page and a deleted one, not one whose words are still on the board');
  const got = (await readBoardFile((await writeBoardFile(p, host())).bytes, host())).project, {standing} = got.choices!;
  assert.doesNotMatch(JSON.stringify(got), /SECRET/);
  assert.deepEqual([standing!.reason, standing!.page.left, standing!.over.map(x => [x.id, x.left])], ['Clear', undefined, [['b', 'withheld'], ['c', 'withheld'], ['d', undefined], ['e', undefined]]]);
  assert.deepEqual(openKept(got, standing!.over[0]), {left: 'withheld'}, 'and it says so wherever it is opened');
  assert.match(JSON.stringify(p.kept), /SECRET-B.*SECRET-C|SECRET-C.*SECRET-B/, 'the board here keeps its own');
});

test('what is left out of a file is in none of its bytes, whichever of the four things the person includes, in the board file and the files to build from alike', async () => {
  const p: Project = {...initialProject(), brief: 'BRIEF-FIRST', pages: [html('a'), {...html('b', 'LOOK-B'), name: 'GONE-B'}, {...html('c', 'LOOK-C'), name: 'WAS-C'}, html('d')], activePageId: 'a'}, h = newHistory(p), BOT = {kind: 'agent' as const, name: 'claude-code'};
  const pick = (page: string, reason: string) => assert.ok(choose(p, {board: p.id, act: 'choose', page, reason, shown: shownPrints(p, p.pages.map(x => x.id))}, {author: ME, person: {id: 'u1', name: '지수'}, at: AT, id: `carry-${++n}`}, h, 'choice:make').ok);
  const change = (by: typeof ME | typeof BOT, source: string, reason: string | undefined, go: () => void) => { const before = begin(p, h); go(); end(p, before, {author: by, source, ...(reason ? {reason} : {})}, h); };
  pick('d', 'WHY-EARLIER');
  change(BOT, 'agent:apply', 'HISTORY-REASON', () => { p.brief = 'BRIEF-SECOND'; });
  change(ME, 'editor:change', undefined, () => { p.brief = 'BRIEF-NOW'; });
  pick('a', 'WHY-NOW');
  change(ME, 'editor:change', undefined, () => { p.pages = p.pages.filter(x => x.id !== 'b'); p.pages[1].name = 'NOW-C'; p.pages[1].html = '<p>public</p>'; });
  (globalThis as {window?: unknown}).window ??= {};
  const was = JSON.stringify(p), yes = [true, false];
  for (const brief of yes) for (const choice of yes) for (const history of yes) for (const old of yes) {
    const sent: Sent = {brief, choice, history, old}, files = {board: (await writeBoardFile(p, host(), sent)).bytes, zip: await exportBundle(p, undefined, host(), sent)};
    for (const [kind, bytes] of Object.entries(files)) {
      const all = Object.entries(unzipSync(bytes)).map(([name, b]) => name + '\n' + strFromU8(b)).join('\n'), at = kind + ' ' + JSON.stringify(sent), looks = choice && (old || history);
      for (const [word, goes] of Object.entries({'BRIEF-NOW': brief, 'BRIEF-SECOND': brief && history, 'WHY-NOW': choice, 'WHY-EARLIER': choice && history, 'HISTORY-REASON': history, 'LOOK-B': looks, 'LOOK-C': looks, 'GONE-B': looks, 'WAS-C': looks, 'NOW-C': true, '지운 페이지': choice && !looks}))
        assert.equal(all.includes(word), goes, `${word}, ${at}`);
      assert.equal(/"(?:choices|kept|choice)":/.test(all), choice, at);
    }
    const got = (await readBoardFile(files.board, host())).project;
    assert.equal(choiceStatus(got) !== 'none', choice);
    if (history) {
      const changes = got.ledger!.changes;
      assert.equal(changes.length, p.ledger!.changes.length, 'every entry stays');
      assert.deepEqual(changes.filter(c => c.ops.some(op => op.op === 'set' && op.on === 'project' && op.field === 'brief')).map(c => c.author.kind), ['agent', 'person'], 'and says the description changed');
      assert.deepEqual(changes.filter(c => c.source === 'choice:make').length, 2, 'or that a page was chosen');
    }
  }
  assert.equal(JSON.stringify(p), was, 'the board here keeps all of it');
  const english = await writeBoardFile(p, host(), {language: 'en'});
  assert.match(strFromU8(unzipSync(english.bytes)['board.json']), /Deleted page/);
});

test('a library picture only an earlier choice shows is in the handoff with the history and not without it', async () => {
  const id = 'a'.repeat(16), section = (x: string, image: string): Page => ({id: x, name: x, blocks: [{...makeBlock('hero', true), id: x + '-hero', image}]});
  const {p, h, edit} = chosen([section('a', 'local:' + id), section('b', '')]);
  edit(x => { x.pages = [x.pages[1], section('c', '')]; x.activePageId = 'b'; });
  assert.ok(choose(p, {board: p.id, act: 'choose', page: 'b', shown: shownPrints(p, ['b', 'c'])}, {author: ME, person: {id: '', name: ''}, at: AT, id: `carry-${++n}`}, h, 'choice:make').ok);
  const names = async (sent?: Sent) => Object.keys(unzipSync(await exportBundle(p, async () => ({bytes: PNG, mime: 'image/png'}), host(), sent))).filter(x => x.includes('local-'));
  assert.deepEqual([(await names({history: true})).length, await names({old: true}), await names()], [1, [], []]);
});

test('a picture only an earlier choice keeps goes with the history and not without it', async () => {
  const {p, h, edit} = chosen([html('a', `<img src="media:${SHA}">`), html('b'), html('c')]);
  edit(x => { x.pages = x.pages.slice(1); x.activePageId = 'b'; });
  assert.ok(choose(p, {board: p.id, act: 'choose', page: 'b', shown: shownPrints(p, ['b', 'c'])}, {author: ME, person: {id: '', name: ''}, at: AT, id: `carry-${++n}`}, h, 'choice:make').ok);
  const names = async (sent?: Sent) => Object.keys(unzipSync((await writeBoardFile(p, host(), sent)).bytes)).filter(x => x.startsWith('media/'));
  assert.deepEqual([(await names({history: true})).length, await names()], [1, []]);
});

test('a board file whose kept page is not what its hash says opens, with that page said to be missing', async () => {
  const {p} = chosen([html('a'), html('b')]), print = p.choices!.standing!.over[0].print;
  p.kept![print] = '<p>swapped</p>';
  const got = (await readBoardFile((await writeBoardFile(p, host())).bytes, host())).project;
  assert.equal(got.choices!.standing!.over[0].left, 'missing');
});

test('a library past what the store takes lets go of kept pages first: of earlier choices, the oldest first, then of standing ones, never on the board someone is in or on a record, and a refusal names them when they are why', () => {
  const big = (x: string) => html('p-' + x, x.repeat(1000)), at = (d: number) => new Date(Date.UTC(2026, 11, d)).toISOString();
  /** A board that chose twice, on the days given, over pages it no longer has. */
  const twice = (name: string, first: number, second: number) => {
    const p: Project = {...initialProject(), id: name, pages: [big(name + '1'), html('b')], activePageId: 'b'}, h = newHistory(p);
    const pick = (page: string, day: number) => assert.ok(choose(p, {board: p.id, act: 'choose', page, shown: shownPrints(p, p.pages.map(x => x.id))}, {author: ME, person: {id: '', name: ''}, at: at(day), id: `${name}-${day}`}, h, 'choice:make').ok);
    pick('b', first);
    p.pages = [html('b'), big(name + '2')]; p.activePageId = 'b'; begin(p, h); pick('b', second);
    p.pages = [html('b')]; begin(p, h); delete p.ledger;
    return p;
  };
  let l = none; for (const p of [twice('x', 3, 9), twice('y', 1, 8), twice('open', 2, 7), twice('record', 4, 6)]) l = upsertProject(l, p, AT);
  l = {version: 1, entries: l.entries.map(e => e.project.id === 'record' ? {...e, kind: 'record' as const} : e)};
  const size = (x: Library) => utf8Length(JSON.stringify(x)), full = size(l), page = 2_200;
  const left = (x: Library) => x.entries.flatMap(e => [...e.project.choices!.earlier, e.project.choices!.standing!].filter(c => c.over.some(k => k.left)).map(c => c.id)).sort();
  assert.equal(makeRoom(l, {limit: full, unit: 'bytes'}, 'open'), l);
  for (const [short, gone] of [[1, ['y-1']], [page, ['x-3', 'y-1']], [2 * page, ['x-3', 'y-1', 'y-8']], [9 * page, ['x-3', 'x-9', 'y-1', 'y-8']]] as const) {
    const made = makeRoom(l, {limit: full - short, unit: 'bytes'}, 'open');
    assert.deepEqual(left(made), gone, String(short));
    if (short < 9 * page) assert.ok(size(made) <= full - short, String(short));
    assert.deepEqual(made.entries.map(e => [e.project.id, e.project.pages, e.updatedAt]), l.entries.map(e => [e.project.id, e.project.pages, e.updatedAt]));
    assert.deepEqual(readLibrary(store(JSON.stringify(made))).entries.map(e => e.project.choices), made.entries.map(e => e.project.choices), 'and it reads back the same');
  }
  assert.deepEqual(left(withoutEarlierPages(l, 'open')), ['x-3', 'y-1'], 'what a new choice may count on');
  const before = l.entries.find(e => e.project.id === 'open')!.project, after = {...before, brief: 'z'.repeat(500)}, room = LEDGER_RESERVE * 3;
  assert.match(libraryRefusal(l, before, after, {limit: full + room, unit: 'bytes'})!, /Pages kept with earlier choices take [\d,]+ of it, most on the board ".*": ask them to forget earlier choices there/);
  const only = {version: 1 as const, entries: l.entries.map(e => { const project = {...e.project}; project.choices = {standing: project.choices!.standing, earlier: []}; const kept = Object.entries(project.kept!).filter(([print]) => [project.choices!.standing!.page, ...project.choices!.standing!.over].some(k => k.print === print)); project.kept = Object.fromEntries(kept); return {...e, project}; })};
  assert.match(libraryRefusal(only, only.entries.find(e => e.project.id === 'open')!.project, {...only.entries.find(e => e.project.id === 'open')!.project, brief: 'z'.repeat(500)}, {limit: size(only) + room, unit: 'bytes'})!, /Pages kept with the person's choices take [\d,]+ of it, most on the board ".*": ask them to take a choice there back and then forget it/, 'with no earlier choice to forget, it does not ask for that');
  const records = {version: 1 as const, entries: l.entries.map(e => ({...e, kind: 'record' as const}))};
  assert.match(libraryRefusal({version: 1, entries: records.entries}, undefined, {...initialProject(), id: 'new', brief: 'z'.repeat(500)}, {limit: size(records) + room, unit: 'bytes'})!, /Make the page smaller/, 'nor for what a record holds');
  assert.match(libraryRefusal(l, before, after, {limit: room, unit: 'bytes'})!, /Make the page smaller/, 'and only then');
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
