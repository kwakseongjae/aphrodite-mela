/** What a board is kept as (src/workspace/kinds.ts): who sets it, what a record refuses, and when a one-off moves to the archive. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {commands} from '../src/agent/commands.mjs';
import {initialProject, type Project} from '../src/model.ts';
import {begin, choose, end, newHistory} from '../src/ledger/session.ts';
import type {Author} from '../src/ledger/types.ts';
import {shownPrints} from '../src/choice/choice.ts';
import {importedProject, LIBRARY_KEY, markOpened, readLibrary, upsertProject, type Library, type ProjectEntry} from '../src/workspace/library.ts';
import {archiveDue, boardKinds, daysLeft, kindOf, movesAt, ONEOFF_DAYS, recordHolds, setArchived, setKind, type BoardKind} from '../src/workspace/kinds.ts';
import {readBoardFile, writeBoardFile} from '../src/board-file.ts';

const day = (n: number, ms = 0) => new Date(Date.UTC(2026, 11, 1) + n * 86_400_000 + ms).toISOString();
const ME = {author: {kind: 'person' as const, name: 'you'}, person: {id: 'u1', name: '지수'}};
const lib = (p: Project = initialProject(), at = day(0)): Library => upsertProject({version: 1, entries: []}, p, at);
const set = (library: Library, kind: BoardKind, at: string, who = ME) => { const r = setKind(library, library.entries[0].project.id, kind, who, at); assert.ok('library' in r, JSON.stringify(r)); return r.library; };
const edit = (p: Project, at: string, change: (p: Project) => void) => { const h = newHistory(p), before = begin(p, h); change(p); return end(p, before, {author: ME.author, source: 'editor:change', at}, h); };
const store = (l: unknown) => ({getItem: (k: string) => k === LIBRARY_KEY ? JSON.stringify(l) : null, setItem() {}});

test('every board there is is a draft, and so is one of a kind this version does not know', () => {
  const l = lib();
  assert.equal(kindOf(l.entries[0]), 'draft');
  assert.equal(kindOf({kind: 'legal-hold'} as never), 'draft');
  const read = readLibrary(store({version: 1, entries: [{...l.entries[0], kind: 'legal-hold', kindAt: 'x', kindBy: 3, countFrom: {}, archivedBy: 'someone'}]}));
  assert.equal(read.entries.length, 1, 'and the library still opens');
  assert.equal(movesAt(read.entries[0], day(20000)), undefined);
});

test('only a person sets a kind or reopens a record', () => {
  const record = set(lib(), 'record', day(1));
  assert.deepEqual([record.entries[0].kind, record.entries[0].kindAt, record.entries[0].kindBy], ['record', day(1), {id: 'u1', name: '지수'}]);
  for (const author of [{kind: 'agent', name: 'claude-code'}, {kind: 'unknown', name: 'system'}, {kind: 'person', name: 'you', elsewhere: true}] as Author[])
    for (const kind of boardKinds) { const r = setKind(record, record.entries[0].project.id, kind, {...ME, author}, day(2)); assert.ok('code' in r && r.code === 'person_only' && r.status === 403); }
  assert.equal(kindOf(set(record, 'draft', day(2)).entries[0]), 'draft');
  assert.deepEqual(Object.keys(set(record, 'draft', day(2)).entries[0]).filter(k => k.startsWith('kind')), []);
  const none = setKind(record, 'z', 'draft', ME, day(2)), odd = setKind(record, record.entries[0].project.id, 'x' as never, ME, day(2));
  assert.deepEqual(['code' in none && none.code, 'code' in odd && odd.code], ['no_board', 'unknown_kind']);
});

test('a record refuses every edit there is, and what else changes the board, and lets everyone look at another page', () => {
  for (const row of commands) if (row.grade === 'edit') assert.ok(recordHolds(row), row.id);
  assert.ok(!recordHolds(commands.find(r => r.id === 'chrome.page-switch')));
  const also = commands.filter(r => r.grade !== 'edit' && recordHolds(r)).map(r => r.id).sort();
  assert.deepEqual(also.filter(id => id !== 'human.choice'), ['outside.image-delete', 'outside.image-import', 'outside.keep', 'outside.project-delete', 'outside.shelf', 'outside.unkeep', 'outside.vault-write']);
  for (const row of commands) if (row.grade === 'read') assert.ok(!recordHolds(row), row.id);
});

test('a record keeps the board it holds whatever a save brings, and a save of a board nothing changed keeps its date', () => {
  const p = initialProject(); p.pages.push({id: 'second', name: 'Second', blocks: []});
  const record = set(lib(p), 'record', day(1)), id = record.entries[0].project.id;
  const changed = JSON.parse(JSON.stringify(record.entries[0].project)) as Project; changed.brief = 'Slipped past every guard';
  assert.equal(upsertProject(record, changed, day(2)).entries[0], record.entries[0]);
  const opened = JSON.parse(JSON.stringify(record.entries[0].project)) as Project; opened.activePageId = 'second';
  assert.equal(upsertProject(record, opened, day(2)), record);
  const draft = lib(p, day(0)), looked = {...JSON.parse(JSON.stringify(draft.entries[0].project)), activePageId: 'second'} as Project;
  assert.equal(upsertProject(draft, looked, day(2)), draft, 'which page is open is no change');
  looked.shelf = [{kind: 'hero', provider: 'own', variant: 'split'}];
  assert.deepEqual([upsertProject(draft, looked, day(2)).entries[0].updatedAt, upsertProject(draft, looked, day(2)).entries[0].project.activePageId], [day(2), 'second'], 'a change is, though no history says it, and the page goes with it');
  const h = newHistory(opened), done = choose(opened, {board: opened.id, act: 'choose', page: 'second', shown: shownPrints(opened, opened.pages.map(x => x.id))}, {...ME, at: day(2), id: 'c1'}, h, 'choice:make');
  assert.ok(done.ok);
  assert.equal(upsertProject(record, opened, day(2)).entries[0].project.choices, undefined, 'a choice is a change to a record too');
  assert.equal(id, opened.id);
});

test('a one-off moves to the archive 30 days after its last change, not after it was opened, and is never deleted', () => {
  const p = initialProject(); let l = set(lib(p, day(0)), 'oneoff', day(0));
  edit(p, day(10), x => { x.brief = 'Changed'; }); l = upsertProject(l, p, day(10));
  edit(p, day(20), x => { x.pages.push({id: 'n', name: 'N', blocks: []}); }); l = upsertProject(l, p, day(20)); p.activePageId = 'n';
  l = markOpened(upsertProject(l, p, day(25)), p.id, day(28));
  assert.equal(movesAt(l.entries[0], day(20000)), Date.parse(day(20 + ONEOFF_DAYS)), 'going to a page and opening it count for nothing');
  assert.equal(daysLeft(l.entries[0], day(20)), 30);
  assert.equal(daysLeft(l.entries[0], day(49, 1)), 1);
  assert.equal(archiveDue(l, day(50, -1)).library, l, 'a moment before, nothing');
  assert.equal(archiveDue(l, day(50), p.id).library, l, 'the board in front of someone waits');
  const due = archiveDue(l, day(50));
  assert.deepEqual(due.moved, [p.id]);
  assert.equal(due.library.entries.length, 1);
  assert.deepEqual([due.library.entries[0].archived, due.library.entries[0].archivedAt, due.library.entries[0].archivedBy, due.library.entries[0].project], [true, day(50), 'days', l.entries[0].project]);
  assert.equal(archiveDue(due.library, day(500)).moved.length, 0);
});

test('taking a one-off out of the archive, and making a board one, give 30 days from then', () => {
  const p = initialProject(), old = upsertProject({version: 1, entries: []}, p, day(0));
  let l = set(old, 'oneoff', day(100));
  assert.equal(movesAt(l.entries[0], day(20000)), Date.parse(day(130)), 'an old board made a one-off is not gone the same day');
  l = archiveDue(l, day(130)).library;
  const out = setArchived(l, p.id, false, day(200));
  assert.deepEqual([out.entries[0].archived, out.entries[0].archivedAt, out.entries[0].archivedBy, movesAt(out.entries[0], day(20000))], [false, undefined, undefined, Date.parse(day(230))]);
  assert.equal(setArchived(out, p.id, true, day(201)).entries[0].archivedBy, undefined, 'put there by hand, it says so');
  for (const kind of ['draft', 'record'] as const) assert.equal(archiveDue(set(old, kind, day(0)), day(9999)).moved.length, 0, kind);
});

/** An edit made and saved by one clock, as the app makes one. */
const save = (l: Library, p: Project, at: string, change: (p: Project) => void) => { edit(p, at, change); return upsertProject(l, p, at); };
test('a clock once set ahead keeps no one-off past 30 days from when it was put right, whether it was edited, made a one-off or taken out while it ran ahead', () => {
  for (const ahead of ['edited', 'made', 'taken out'] as const) {
    const p = initialProject(); let l = lib(p);
    if (ahead !== 'made') l = set(l, 'oneoff', day(0));
    if (ahead === 'edited') l = save(l, p, day(9000), x => { x.brief = 'From the future'; });
    else if (ahead === 'made') l = set(l, 'oneoff', day(9000));
    else l = setArchived(setArchived(l, p.id, true, day(1)), p.id, false, day(9000));
    const looked = archiveDue(l, day(5));
    assert.deepEqual([looked.moved, daysLeft(looked.library.entries[0], day(5))], [[], 30], `${ahead}: the clock put right, its days begin`);
    assert.equal(archiveDue(looked.library, day(35, -1)).moved.length, 0);
    assert.deepEqual(archiveDue(looked.library, day(35)).moved, [p.id], `${ahead}, and never edited again`);
    const again = save(l, p, day(10), x => { x.brief = 'Now'; });
    assert.equal(movesAt(again.entries[0], day(20000)), Date.parse(day(40)), `${ahead}, and edited again`);
  }
});

test('a change counts from when it was made here: one whose record was left out, one made by a clock set back, a choice, and not a save that changed nothing', () => {
  const p = initialProject(); let l = set(lib(p), 'oneoff', day(0));
  p.brief = 'No room for a history'; delete p.ledger; l = upsertProject(l, p, day(20));
  assert.equal(movesAt(l.entries[0], day(20000)), Date.parse(day(50)), 'the board changed, though no history says so');
  l = save(l, p, day(10), x => { x.brief = 'By a clock set back'; });
  assert.equal(movesAt(l.entries[0], day(20000)), Date.parse(day(40)));
  const h = newHistory(p);
  assert.ok(choose(p, {board: p.id, act: 'choose', page: p.pages[0].id, shown: shownPrints(p, p.pages.map(x => x.id))}, {...ME, at: day(12), id: 'c1'}, h, 'choice:make').ok);
  l = upsertProject(l, p, day(12));
  assert.equal(movesAt(l.entries[0], day(20000)), Date.parse(day(42)), 'choosing is a change');
  assert.equal(upsertProject(l, p, day(30)), l, 'saving it again is none');
});

test('what another copy did is no change here: a received board saved again as it is counts from when it was made a one-off', () => {
  const q = initialProject(); edit(q, day(20), x => { x.brief = 'Theirs'; }); q.ledger!.changes.forEach(c => { c.author.elsewhere = true; });
  const l = set(lib(q, day(0)), 'oneoff', day(1)), looked = {...q, activePageId: q.pages[0].id};
  assert.equal(movesAt(upsertProject(l, looked, day(25)).entries[0], day(20000)), Date.parse(day(31)));
});

test('the kind goes out in a board file as information, and a received board starts as a draft', async () => {
  const p = initialProject(), host = {maxBytes: 1000, stat: async () => undefined, read: async () => undefined, put: async () => { throw new Error('none'); }} as never;
  const got = await readBoardFile((await writeBoardFile(p, host, {kind: 'record'})).bytes, host);
  assert.equal(got.sentAs, 'record');
  assert.equal(kindOf(upsertProject({version: 1, entries: []}, got.project, day(0)).entries[0]), 'draft');
  assert.ok(!JSON.stringify(got.project).includes('record'));
  assert.equal((await readBoardFile((await writeBoardFile(p, host)).bytes, host)).sentAs, 'draft');
  const forged = {...JSON.parse(JSON.stringify(p)), kind: 'record', kindAt: day(0)};
  assert.equal(kindOf(upsertProject({version: 1, entries: []}, importedProject(JSON.stringify(forged), {version: 1, entries: []}), day(0)).entries[0]), 'draft');
});

test('the archive date and the kind survive a save, a rename beside the editor and a read', () => {
  const p = initialProject(), l = setArchived(set(lib(p), 'record', day(1)), p.id, true, day(2)), again = readLibrary(store(upsertProject(l, p, day(3))));
  const {kind, kindAt, archived, archivedAt} = again.entries[0] as ProjectEntry;
  assert.deepEqual([kind, kindAt, archived, archivedAt], ['record', day(1), true, day(2)]);
});

test('over random kinds, edits, agents\' calls, archiving, saving and a clock that jumps both ways, a record holds still, only a person says a kind, no one-off is moved early or kept past its days, and nothing is ever deleted', () => {
  const BOT: Author = {kind: 'agent', name: 'claude-code'}, seen = new Set<string>();
  for (let seed = 1; seed <= 200; seed++) {
    let s = seed * 7919, clock = 0, off = 0; // how wrong the clock on this Mac is now
    const next = (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor(s / 65536) % n; }, any = <T>(list: readonly T[]) => list[next(list.length)];
    const boards = [initialProject(), initialProject()].map((p, i) => ({...p, id: 'board-' + i}));
    let l: Library = boards.reduce((lib, p) => upsertProject(lib, p, day(0)), {version: 1, entries: []} as Library);
    for (let i = 0; i < 40; i++) {
      clock += next(4) * 86_400_000 * next(5);
      if (next(12) === 0) off = off ? 0 : (next(2) ? 1 : -1) * next(4000) * 86_400_000;
      const now = day(0, clock + off), id = any(boards).id, was = l, before = l.entries.find(e => e.project.id === id)!, author = any([ME.author as Author, BOT]), what = any(['kind', 'kind', 'edit', 'edit', 'edit unsaid', 'slip', 'archive', 'time', 'time', 'read', 'open', 'look'] as const);
      const p = JSON.parse(JSON.stringify(before.project)) as Project;
      if (what === 'kind') { const kind = any(boardKinds), r = setKind(l, id, kind, {...ME, author} as typeof ME, now); assert.equal('library' in r, author.kind === 'person'); if ('library' in r) { l = r.library; assert.equal(kindOf(l.entries.find(e => e.project.id === id)), kind); } }
      else if (what === 'edit') { const h = newHistory(p), b = begin(p, h); p.brief = 'b' + i; end(p, b, {author, source: 'editor:change', at: now}, h); l = upsertProject(l, p, now); }
      else if (what === 'edit unsaid') { p.brief = 'u' + i; delete p.ledger; l = upsertProject(l, p, now); }
      else if (what === 'look') { p.activePageId = any(p.pages).id; l = upsertProject(l, p, now); assert.equal(l, was); }
      else if (what === 'slip') { p.pages.push({id: 'slip' + i, name: 'S', blocks: []}); l = upsertProject(l, p, now); }
      else if (what === 'archive') l = setArchived(l, id, !before.archived, now);
      else if (what === 'time') {
        const open = any([undefined, id]), due = archiveDue(l, now, open); l = due.library;
        for (const e of was.entries) {
          const moved = due.moved.includes(e.project.id), one = kindOf(e) === 'oneoff' && !e.archived;
          assert.ok(!moved || one);
          if (moved) assert.ok(Date.parse(now) - Date.parse(e.countFrom!) >= ONEOFF_DAYS * 86_400_000);
          else if (one && e.project.id !== open) assert.ok(movesAt(l.entries.find(x => x.project.id === e.project.id)!, now)! > Date.parse(now), `seed ${seed}, step ${i}: one whose days are over stayed`);
          // With the clock right, a one-off never waits longer than its days, however wrong the clock was when it was last touched.
          if (!off && one) assert.ok(movesAt(l.entries.find(x => x.project.id === e.project.id)!, now) === undefined || movesAt(l.entries.find(x => x.project.id === e.project.id)!, now)! <= Date.parse(now) + ONEOFF_DAYS * 86_400_000, `seed ${seed}, step ${i}: a day still to come was believed`);
        }
      }
      else if (what === 'read') l = readLibrary(store(l));
      else l = markOpened(l, id, now);
      seen.add(what);
      const at = `seed ${seed}, step ${i}, ${what} by ${author.kind}`;
      assert.deepEqual(l.entries.map(e => e.project.id).sort(), boards.map(b => b.id), `${at}: a board is gone`);
      for (const e of l.entries) {
        const old = was.entries.find(x => x.project.id === e.project.id)!;
        if (!(what === 'kind' && author.kind === 'person')) assert.equal(kindOf(e), kindOf(old), `${at}: a kind changed by itself`);
        if (kindOf(old) === 'record' && kindOf(e) === 'record') assert.deepEqual(JSON.parse(JSON.stringify(e.project)), JSON.parse(JSON.stringify(old.project)), `${at}: a record moved`);
        if (what === 'open' || what === 'read') assert.equal(movesAt(e, now), movesAt(old, now), `${at}: opening moved the day`);
      }
    }
  }
  assert.equal(seen.size, 9);
});
