/**
 * What changes do to the page the person chose (src/ledger/session.ts): anyone's change to its content asks for another
 * look, no undo takes that away or brings a deleted choice back, and nobody but the person makes, changes or takes one
 * back. The last test holds the same over random sequences of edits, undos, agents' calls and boards sent and received.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agentRevision, initialProject, makeBlock, parseProject, type Page, type Project} from '../src/model.ts';
import {begin, changeAside, choose, end, HumanOnlyStep, newHistory, step, stepForScreen, type History} from '../src/ledger/session.ts';
import {applyPatch, diffProject, PatchError} from '../src/ledger/patch.ts';
import {textHash} from '../src/ledger/sha256.ts';
import {choiceStatus, contentOf, printOf, shownPrints, vouch, type Actor, type Choice} from '../src/choice/choice.ts';
import type {Author} from '../src/ledger/types.ts';
import {designOf} from '../src/ledger/ledger.ts';
import {importedProject} from '../src/workspace/library.ts';
import {readBoardFile, writeBoardFile} from '../src/board-file.ts';

const ME: Author = {kind: 'person', name: 'you'}, BOT: Author = {kind: 'agent', name: 'claude-code'}, AT = '2026-12-22T05:00:00.000Z';
const html = (id: string, text = id): Page => ({id, name: 'Page ' + id, blocks: [], kind: 'html', html: `<p>${text}</p>`});
/** An act on the choice, of the board in hand. */
type Bare = {act: 'reason'; choice: string; reason?: string} | {act: 'withdraw'; choice: string};
let n = 0;
const actor = (author = ME): Actor => ({author, person: {id: '', name: ''}, at: AT, id: `choice-${++n}`});
function rig(...pages: Page[]) {
  const r = {p: {...initialProject(), pages, activePageId: pages[0].id} as Project, h: undefined as unknown as History,
    edit(change: (p: Project) => void, author = ME) { const before = begin(r.p, r.h); change(r.p); return end(r.p, before, {author, source: 'editor:change'}, r.h); },
    choose(page: string, reason?: string, author = ME, compared?: string[]) { return choose(r.p, {board: r.p.id, act: 'choose', page, compared, reason, shown: shownPrints(r.p, r.p.pages.map(x => x.id))}, actor(author), r.h, 'choice:make'); },
    act(order: Bare, author = ME) { return choose(r.p, {board: r.p.id, ...order}, actor(author), r.h, 'choice:make'); },
    step(direction: 'undo' | 'redo', author = ME) { const done = stepForScreen(r.p, direction, r.h, author); if (done) r.p = done.project; return done; }};
  r.h = newHistory(r.p);
  return r;
}

test('choosing is one change in the history that moves no revision, and says what was chosen over what and why', () => {
  const r = rig(html('a'), html('b')), revision = agentRevision(r.p);
  const done = r.choose('a', 'Clearer');
  assert.ok(done.ok);
  assert.equal(agentRevision(r.p), revision, 'an agent\'s base_revision still holds');
  assert.deepEqual([done.change.ops, done.change.view, done.change.author], [[], false, ME]);
  assert.deepEqual(done.change.choice, {act: 'choose', id: r.p.choices!.standing!.id, page: {id: 'a', name: 'Page a'}, over: [{id: 'b', name: 'Page b'}], reason: 'Clearer'});
  assert.deepEqual(parseProject(JSON.stringify(r.p)).ledger!.changes.at(-1)!.choice, done.change.choice, 'and it is saved');
});

for (const author of [ME, BOT]) test(`a change to the chosen page by ${author.kind} asks for another look and says who, and content that comes back does not settle it`, () => {
  const r = rig(html('a'), html('b'));
  r.choose('a');
  r.edit(p => { p.pages[0].name = 'Renamed'; p.pages.reverse(); p.pages[0].html = '<p>other</p>'; p.name = 'x'; }, author);
  assert.equal(choiceStatus(r.p), 'chosen', 'its name, its place and another page leave the choice alone');
  const changed = r.edit(p => { p.pages[1].html = '<p>new</p>'; }, author)!;
  assert.equal(choiceStatus(r.p), 'needs_look');
  assert.deepEqual(r.p.choices!.standing!.look!.by, [author]);
  assert.equal(changed.choice!.act, 'needs_look');
  r.edit(p => { p.pages[1].html = '<p>a</p>'; }, ME);
  assert.equal(choiceStatus(r.p), 'needs_look', 'typed back');
  r.step('undo'); r.step('undo');
  assert.equal(r.p.pages[1].html, '<p>a</p>');
  assert.equal(choiceStatus(r.p), 'needs_look', 'or undone, by the person too');
  assert.ok(r.choose('a').ok);
  assert.equal(choiceStatus(r.p), 'chosen', 'only choosing again settles it');
});

const media = (id: string, sha = 'a'): Page => ({id, name: 'Picture', blocks: [], kind: 'media', media: {src: 'media:' + sha.repeat(64), mime: 'image/png', width: 10, height: 10}});
const sections = (id: string): Page => ({id, name: 'Sections', blocks: [{...makeBlock('hero', true), id: id + '-hero'}, {...makeBlock('cta'), id: id + '-cta'}]});
const page = (p: Project, id: string) => p.pages.find(x => x.id === id)!;
for (const [what, chosen, change] of [
  ['a section page: its words', 's', p => { page(p, 's').blocks[0].title = 'New'; }],
  ['a section page: a section more', 's', p => { page(p, 's').blocks.push({...makeBlock('footer'), id: 'more'}); }],
  ['a section page: their order', 's', p => { page(p, 's').blocks.reverse(); }],
  ['a section page: a colour it is painted with', 's', p => { p.system.accent = '#123456'; }],
  ['a section page: a font it had none of', 's', p => { p.system.headingFamily = 'Papyrus'; }],
  ['a section page: the language it is drawn in', 's', p => { p.contentLanguage = p.contentLanguage === 'ko' ? 'en' : 'ko'; }],
  ['a picture: another file', 'm', p => { page(p, 'm').media!.src = 'media:' + 'b'.repeat(64); }],
  ['a page: another kind of page', 'm', p => { const x = page(p, 'm'); delete x.media; x.kind = 'html'; x.html = '<p>x</p>'; }],
  ['a page: another kind with the same words', 'h', p => { const x = page(p, 'h'); delete x.html; x.kind = 'media'; x.media = media('x').media; }],
] as [string, string, (p: Project) => void][]) test(`it needs another look after a change to ${what}`, () => {
  const r = rig(sections('s'), media('m'), html('h', '')); page(r.p, 'h').html = contentOf(r.p, media('x')); r.h = newHistory(r.p);
  assert.ok(r.choose(chosen).ok);
  r.edit(change, BOT);
  assert.deepEqual([choiceStatus(r.p), r.p.choices!.standing!.look?.by], ['needs_look', [BOT]]);
});

test('no kind of page needs another look for its name, its place, its width, another page or what the board only says of its look', () => {
  for (const chosen of ['s', 'm', 'h']) {
    const r = rig(sections('s'), media('m'), html('h'), html('other')); r.choose(chosen);
    r.edit(p => { page(p, chosen).name = 'Other name'; p.pages.reverse(); p.space = {frames: {[chosen]: {x: 9, y: 9, preset: 'mobile'}}}; page(p, 'other').html = '<p>x</p>'; Object.assign(p.system, {name: 'Renamed', description: 'x', source: 'x', originalMarkdown: '# x', carried: {brand: '#fff'}}); p.brief = 'x'; }, BOT);
    if (chosen !== 's') r.edit(p => { p.system.accent = '#123456'; p.contentLanguage = 'ko'; });
    assert.equal(choiceStatus(r.p), 'chosen', chosen);
  }
});

test('everyone who changed the page is named, each once, the last one last', () => {
  const r = rig(html('a'), html('b')), other: Author = {kind: 'agent', name: 'codex'}, say = (text: string, author: Author) => r.edit(p => { p.pages[0].html = text; }, author);
  r.choose('a');
  say('1', BOT); say('2', ME); say('3', other); say('4', BOT);
  assert.deepEqual(r.p.choices!.standing!.look!.by, [ME, other, BOT]);
  r.p.pages[0].html = '5'; begin(r.p, r.h);
  assert.deepEqual(r.p.choices!.standing!.look!.by.at(-1), {kind: 'unknown', name: 'unknown'});
});

test('the order a file writes a page\'s keys in is no change to it', () => {
  const turned = (v: unknown): unknown => Array.isArray(v) ? v.map(turned) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, turned(x)])) : v;
  for (const chosen of ['s', 'm', 'h']) {
    const r = rig(sections('s'), media('m'), html('h')); r.choose(chosen);
    const read = parseProject(JSON.stringify(turned(r.p))); vouch(read, AT);
    assert.equal(choiceStatus(read), 'chosen', chosen);
    const h = newHistory(read), before = begin(read, h); read.pages = turned(read.pages) as Page[]; read.name = 'x'; end(read, before, {author: ME, source: 'editor:change'}, h);
    assert.equal(choiceStatus(read), 'chosen', chosen);
  }
});

test('deleting the chosen page leaves no choice standing, and undoing the deletion brings the page and not the choice', () => {
  const r = rig(html('a'), html('b'));
  r.choose('a', 'Why'); r.act({act: 'reason', choice: r.p.choices!.standing!.id, reason: 'Better why'});
  const gone = r.edit(p => { p.pages.shift(); p.activePageId = 'b'; }, BOT)!;
  assert.equal(gone.choice!.act, 'page_deleted');
  assert.deepEqual([r.p.choices!.standing, r.p.choices!.earlier[0].ended!.how, r.p.choices!.earlier[0].ended!.by], [undefined, 'deleted', BOT]);
  r.step('undo');
  assert.equal(r.p.pages.length, 2);
  assert.equal(choiceStatus(r.p), 'none');
  r.step('undo');
  assert.equal(r.p.choices!.earlier[0].reason, 'Why', 'the reason before it, and still no choice');
  r.step('undo'); r.step('redo');
  assert.equal(choiceStatus(r.p), 'none', 'a choice whose page was deleted does not come back by a redo');
});

test('the person\'s undo and redo of their own choosing work like any other', () => {
  const r = rig(html('a'), html('b'));
  r.choose('a', 'One');
  const first = JSON.stringify([r.p.choices, r.p.kept]);
  r.choose('b'); r.act({act: 'withdraw', choice: r.p.choices!.standing!.id});
  const last = JSON.stringify([r.p.choices, r.p.kept]);
  r.step('undo'); assert.equal(r.p.choices!.standing!.page.id, 'b');
  r.step('undo'); assert.equal(JSON.stringify([r.p.choices, r.p.kept]), first);
  r.step('undo'); assert.deepEqual([r.p.choices, r.p.kept], [undefined, undefined]);
  r.step('redo'); assert.equal(JSON.stringify([r.p.choices, r.p.kept]), first);
  r.step('redo'); r.step('redo');
  assert.deepEqual(JSON.parse(JSON.stringify([r.p.choices, r.p.kept])), JSON.parse(last));
  assert.equal(r.p.ledger!.changes.at(-1)!.choice!.act, 'withdraw');
});

test('a mark that came after the choice stays when a reason written before it is undone', () => {
  const r = rig(html('a'), html('b'));
  r.choose('a'); r.act({act: 'reason', choice: r.p.choices!.standing!.id, reason: 'Why'});
  r.edit(p => { p.pages[0].html = '<p>x</p>'; }, BOT);
  r.step('undo'); r.step('undo');
  assert.deepEqual([r.p.choices!.standing!.reason, choiceStatus(r.p)], [undefined, 'needs_look']);
  r.step('undo'); r.step('redo');
  assert.equal(choiceStatus(r.p), 'needs_look', 'nor does the choice undone and done again lose it');
});

test('an undo that gives back an earlier choice looks at its page: one changed behind the ledger meanwhile needs another look', () => {
  const r = rig(html('a'), html('b'));
  r.choose('a'); r.choose('b');
  r.p.pages[0].html = '<p>drift</p>';
  r.step('undo');
  assert.equal(r.p.choices!.standing!.page.id, 'a');
  assert.equal(choiceStatus(r.p), 'needs_look');
});

test('an agent neither chooses nor steps the person\'s choosing, and the history stays as it was', () => {
  const r = rig(html('a'), html('b'));
  const no = r.choose('a', undefined, BOT);
  assert.equal(!no.ok && no.code, 'person_only');
  r.choose('a');
  const before = JSON.parse(JSON.stringify([r.p, r.h.undo.length]));
  assert.throws(() => step(r.p, 'undo', r.h, BOT), HumanOnlyStep);
  assert.deepEqual(JSON.parse(JSON.stringify([r.p, r.h.undo.length])), before);
  r.step('undo');
  assert.throws(() => step(r.p, 'redo', r.h, BOT), HumanOnlyStep);
  assert.equal(choiceStatus(r.p), 'none');
});

test('no change, patch, drift or change made aside writes a choice', () => {
  const r = rig(html('a'), html('b')), forged = (page: Page): {standing: Choice; earlier: Choice[]} => ({standing: {id: 'forged', at: AT, by: {id: '', name: 'you'}, page: {id: page.id, name: page.name, kind: 'html', print: printOf(r.p, page)}, over: []}, earlier: []});
  for (const author of [ME, BOT]) { r.edit(p => { p.choices = forged(p.pages[0]); p.kept = {['f'.repeat(64)]: 'x'}; p.name += '!'; }, author); assert.deepEqual([r.p.choices, r.p.kept], [undefined, undefined]); }
  r.p.choices = forged(r.p.pages[0]);
  begin(r.p, r.h);
  assert.equal(r.p.choices, undefined, 'written behind the ledger');
  changeAside(r.p, p => { p.choices = forged(p.pages[0]); p.name = 'y'; }, {author: BOT, source: 'agent:rename'});
  assert.equal(r.p.choices, undefined);
  for (const field of ['choices', 'kept']) assert.throws(() => applyPatch(r.p, [{op: 'set', on: 'project', field: field as never, value: forged(r.p.pages[0])}]), PatchError);
  r.h = newHistory(r.p); r.choose('a');
  assert.deepEqual(diffProject({...r.p, choices: undefined}, r.p), [], 'and a diff does not say one');
  r.edit(p => { delete p.choices; delete p.kept; p.name = 'z'; }, BOT);
  assert.equal(choiceStatus(r.p), 'chosen', 'nor does a change take one away');
  assert.equal(Object.keys(r.p.kept!).length, 2);
});

test('a choice the board has no room for keeps the choice and says which pages were not kept', () => {
  const r = rig(html('a'), html('b'));
  choose(r.p, {board: r.p.id, act: 'choose', page: 'a', shown: shownPrints(r.p, ['a', 'b'])}, actor(), r.h, 'choice:make', () => false);
  assert.deepEqual([choiceStatus(r.p), r.p.kept, r.p.choices!.standing!.page.left, r.p.choices!.standing!.over[0].left], ['chosen', undefined, 'room', 'room']);
});

test('pages left out for want of room stay out, whatever the person does to the choice next, until there is room for them', () => {
  const r = rig(html('a'), html('b')), full = () => false;
  const act = (order: Record<string, unknown>, fits: () => boolean) => { const done = choose(r.p, {board: r.p.id, ...order} as never, actor(), r.h, 'choice:make', fits); assert.ok(done.ok, JSON.stringify(done)); };
  const step = (direction: 'undo' | 'redo', fits: () => boolean) => { r.p = stepForScreen(r.p, direction, r.h, ME, undefined, fits)!.project; };
  act({act: 'choose', page: 'a', shown: shownPrints(r.p, ['a', 'b'])}, full);
  const id = r.p.choices!.standing!.id, none = (what: string) => assert.equal(r.p.kept, undefined, what);
  act({act: 'reason', choice: id, reason: 'Clearer'}, full); none('a reason');
  act({act: 'withdraw', choice: id}, full); none('taking it back');
  for (const direction of ['undo', 'undo', 'undo', 'redo', 'redo', 'redo'] as const) { step(direction, full); none(direction); }
  step('undo', () => true);
  assert.deepEqual([r.p.choices!.standing!.page.left, Object.keys(r.p.kept!).length], [undefined, 2], 'and come back once there is');
});

const NO_FILES = {maxBytes: 1000, stat: async () => undefined, read: async () => undefined, put: async () => { throw new Error('there are none'); }} as never;
/** A small generator with a seed, so a failure names a run that fails again. */
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
test('over random edits, undos, agents\' calls and boards sent and received, a choice is only ever the person\'s', async () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 400; seed++) {
    const next = random(seed), any = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
    const r = rig(html('a'), html('b'), html('c'));
    // What must stay true of a choice for good, by its id.
    const marked = new Set<string>(), deleted = new Set<string>(), reasons = new Map<string, string | undefined>();
    for (let i = 0; i < 40; i++) {
      const was = JSON.parse(JSON.stringify(r.p)) as Project, revision = agentRevision(r.p), author = any([ME, BOT]), what = any(['edit', 'edit', 'rename', 'move', 'delete', 'add', 'undo', 'undo', 'redo', 'choose', 'choose', 'choose', 'reason', 'reason', 'withdraw', 'drift', 'drift', 'forge', 'aside', 'send', 'receive', 'receive', 'reopen'] as const);
      const page = any(r.p.pages), text = '<p>' + any(['a', 'b', 'x', 'y']) + '</p>', topped = (what === 'redo' ? r.h.redo : r.h.undo).at(-1);
      let theirs = false;
      if (what === 'edit') r.edit(p => { p.pages.find(x => x.id === page.id)!.html = text; }, author);
      else if (what === 'rename') r.edit(p => { p.pages.find(x => x.id === page.id)!.name = 'N' + i; }, author);
      else if (what === 'move') r.edit(p => { p.pages.push(p.pages.shift()!); }, author);
      else if (what === 'delete') { if (r.p.pages.length > 1) r.edit(p => { p.pages = p.pages.filter(x => x.id !== page.id); p.activePageId = p.pages[0].id; }, author); }
      else if (what === 'add') { if (r.p.pages.length < 5) r.edit(p => { p.pages.push(html('p' + seed + '-' + i, any(['a', 'x']))); }, author); }
      else if (what === 'undo' || what === 'redo') { theirs = author === ME && !!topped?.choice; try { r.step(what, author); assert.ok(!(author === BOT && topped?.choice), 'an agent stepped a choice'); } catch (error) { assert.ok(error instanceof HumanOnlyStep || error instanceof PatchError, String(error)); if (error instanceof PatchError) (what === 'undo' ? r.h.undo : r.h.redo).pop(); } }
      else if (what === 'choose') { const done = r.choose(page.id, any([undefined, 'Why ' + i]), author); assert.equal(done.ok, author === ME, JSON.stringify(done)); theirs = done.ok; }
      else if (what === 'reason' || what === 'withdraw') { const id = r.p.choices?.standing?.id ?? 'none', done = r.act(what === 'reason' ? {act: 'reason', choice: id, reason: 'R' + i} : {act: 'withdraw', choice: id}, author); assert.ok(!done.ok || author === ME); theirs = done.ok; }
      else if (what === 'drift') page.html = text;
      else if (what === 'forge') { r.p.choices = {...(r.p.choices ?? {earlier: []}), standing: {...(r.p.choices?.standing ?? {id: 'forged', at: AT, by: {id: '', name: ''}, over: []}), page: {id: page.id, name: page.name, kind: 'html', print: printOf(r.p, page)}} as Choice}; delete r.p.choices.standing!.look; r.edit(p => { p.brief = 'b' + i; }, author); }
      else if (what === 'aside') changeAside(r.p, p => { p.name = 'n' + i; p.pages[0].html = text; }, {author, source: 'home:rename'}), r.h = newHistory(r.p);
      else if (what === 'reopen') { r.p = parseProject(JSON.stringify(r.p)); vouch(r.p, AT); r.h = newHistory(r.p); }
      else if (what === 'receive') {
        // The board goes to another copy and work goes on there: as a project file, or as a board file with or without its history.
        const raw = JSON.stringify(r.p), sent = any(['project', 'board', 'bare'] as const);
        r.p = sent === 'project' ? importedProject(raw, {version: 1, entries: []}) : (await readBoardFile((await writeBoardFile(sent === 'bare' ? designOf(r.p) : r.p, NO_FILES)).bytes, NO_FILES)).project;
        r.h = newHistory(r.p);
        assert.notEqual(choiceStatus(r.p), 'chosen', `seed ${seed}, step ${i}: a received board says it was chosen here`);
      }
      else { const file = parseProject(JSON.stringify(r.p)); vouch(file, AT, 'file'); assert.ok([file.choices?.standing, ...(file.choices?.earlier ?? [])].every(c => !c || c.elsewhere)); assert.notEqual(choiceStatus(file), 'chosen'); }
      begin(r.p, r.h);
      seen.add(what);
      const at = `seed ${seed}, step ${i}, ${what} by ${author.kind}`, {standing, earlier = []} = r.p.choices ?? {}, all = [...(standing ? [standing] : []), ...earlier];
      if (!theirs) {
        assert.ok(!standing || standing.id === was.choices?.standing?.id, `${at}: a choice nobody made stands`);
        for (const c of all) assert.ok(reasons.has(c.id) && reasons.get(c.id) === c.reason, `${at}: a choice or its reason was written by nobody`);
      } else if (what !== 'undo' && what !== 'redo' || topped?.choice) assert.equal(agentRevision(r.p), revision, `${at}: a choice moved the revision`);
      assert.equal(new Set(all.map(c => c.id)).size, all.length, at);
      for (const c of all) {
        assert.ok(!marked.has(c.id) || c.look, `${at}: a mark went without a new choice`);
        for (const k of [c.page, ...c.over]) assert.ok(k.left ? !r.p.kept?.[k.print] : textHash(r.p.kept![k.print]) === k.print, `${at}: a kept page is neither here nor said to be missing`);
        if (c.look) marked.add(c.id);
        if (c.ended?.how === 'deleted') deleted.add(c.id);
        reasons.set(c.id, c.reason);
      }
      if (standing) {
        assert.ok(!standing.ended && !deleted.has(standing.id), `${at}: a choice whose page was deleted stands`);
        const on = r.p.pages.find(x => x.id === standing.page.id);
        assert.ok(on, `${at}: the chosen page is not on the board`);
        assert.ok(standing.look || printOf(r.p, on) === standing.page.print, `${at}: the page is not what was chosen, and nothing says so`);
      }
      assert.deepEqual(parseProject(JSON.stringify(r.p)).choices, r.p.choices, `${at}: not read as it was saved`);
    }
  }
  assert.equal(seen.size, 16, 'every kind of step ran');
});
