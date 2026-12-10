/**
 * 0.3-N1c: three things a person does with one press have a named op of their own (owner, 2026-12-09):
 * duplicate a component, duplicate a page, delete a page. By id only, with a reason and a revision, one
 * change for the person to undo, and the end state the person's own press leaves on the same target.
 * The person's presses themselves are driven beside these ops in tests/agent-three-ops-screen.test.ts.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject, makeBlock, approvalPrint, isApproved, MAX_PAGES, type Page, type Project} from '../src/model.ts';
import {parseBatch, opKinds, opControl, type Batch} from '../src/agent/ops.ts';
import {runBatch} from '../src/agent/apply.ts';
import {ensureSpace} from '../src/editor/space.ts';
import {newBoard, placeFrame, shownPage} from '../src/editor/starter.ts';
import {begin, end, newHistory, step} from '../src/ledger/session.ts';
import {designOf} from '../src/ledger/ledger.ts';
import {agentControlRefusal, commandById} from '../src/agent/commands.mjs';
import {applyOpSpecs} from '../src/agent/docs.mjs';
import {words} from '../src/ui/words.ts';

const REASON = 'The person asked for a second version of this screen.';
const REV = 'r2:1:2:3';
const AGENT = {kind: 'agent' as const, name: 'claude-code'};
const PERSON = {kind: 'person' as const, name: 'person'};
const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const batch = (payload: Record<string, unknown>): Batch => {
  const parsed = parseBatch({reason: REASON, base_revision: REV, ...payload});
  if ('error' in parsed) throw new Error(parsed.error);
  return parsed.batch;
};
const refusal = (payload: Record<string, unknown>): string => {
  const parsed = parseBatch({reason: REASON, base_revision: REV, ...payload});
  assert.ok('error' in parsed, `refused: ${JSON.stringify(payload)}`);
  return parsed.error;
};
const ran = (project: Project, payload: Record<string, unknown>, selected = '') => runBatch(project, batch(payload), selected);
const landed = (project: Project, payload: Record<string, unknown>, selected = '') => {
  const result = ran(project, payload, selected);
  assert.ok(result.ok, JSON.stringify(result));
  return result;
};

/** Three section pages, A open; B holds a layout frame with a child; frames placed as the editor places them. */
function board(): {p: Project; a: Page; b: Page; c: Page} {
  const p = initialProject();
  const a = p.pages[0];
  const frame = makeBlock('frame'), child = {...makeBlock('cta'), parentId: frame.id};
  const b: Page = {id: 'page-b', name: 'About', blocks: [makeBlock('hero'), frame, child, makeBlock('testimonial')]};
  const c: Page = {id: 'page-c', name: 'Contact', blocks: [makeBlock('cta')]};
  p.pages.push(b, c);
  ensureSpace(p);
  return {p, a, b, c};
}
const pageOf = (p: Project, id: string) => p.pages.find(x => x.id === id)!;

test('the three ops are in the vocabulary, each with the control a person presses for it', () => {
  for (const kind of ['duplicate', 'duplicate_page', 'delete_page']) assert.ok((opKinds as readonly string[]).includes(kind), kind);
  assert.deepEqual(opControl['duplicate' as never], {kind: 'action', name: 'duplicate-block'});
  assert.deepEqual(opControl['duplicate_page' as never], {kind: 'action', name: 'duplicate-page'});
  assert.deepEqual(opControl['delete_page' as never], {kind: 'action', name: 'delete-page'});
  const schema = (commandById['edit.apply'].input as {properties: {ops: {items: {properties: {op: {enum: string[]}}}}}}).properties.ops.items.properties.op.enum;
  for (const kind of ['duplicate', 'duplicate_page', 'delete_page']) assert.ok(schema.includes(kind), `edit.apply's schema offers ${kind}`);
});

test('each names its target by id: no page open, no selection', () => {
  assert.match(refusal({ops: [{op: 'duplicate', block_id: 'b-1'}]}), /Name the page: add "page_id"/, 'duplicate works on a named page, as update, move and delete do');
  assert.equal(refusal({page_id: 'page-b', ops: [{op: 'duplicate', block_id: 'selection'}]}), words['agent.selectionRefused'].en);
  assert.match(refusal({page_id: 'page-b', ops: [{op: 'duplicate'}]}), /ops\[0\]\.block_id/);
  for (const op of ['delete_page', 'duplicate_page']) {
    assert.match(refusal({ops: [{op}]}), /ops\[0\]\.page_id/, `${op} without a page`);
    assert.match(refusal({ops: [{op, page_id: 'not an id!'}]}), /ops\[0\]\.page_id/, `${op} with something that is not an id`);
    assert.match(refusal({ops: [{op, page_id: 'selection'}]}), /ops\[0\]\.page_id|selection/, `${op} naming the selection`);
    // A page op names its page itself, as html_set does; it does not need the batch's page_id.
    assert.deepEqual(batch({ops: [{op, page_id: 'page-b'}]}).ops, [{op, page_id: 'page-b'}]);
  }
});

test('an unknown id is a 404 with the sentence the other ops use', () => {
  const {p, a} = board();
  const dup = ran(p, {page_id: a.id, ops: [{op: 'duplicate', block_id: 'no-such-block'}]});
  const del = ran(p, {page_id: a.id, ops: [{op: 'delete', block_id: 'no-such-block'}]});
  assert.ok(!dup.ok && !del.ok);
  assert.equal(dup.status, 404);
  assert.equal(dup.error, del.error, 'duplicate says what delete says');
  const rename = ran(p, {ops: [{op: 'page', page_id: 'no-such-page', name: 'x'}]});
  assert.ok(!rename.ok);
  for (const op of ['delete_page', 'duplicate_page']) {
    const r = ran(p, {ops: [{op, page_id: 'no-such-page'}]});
    assert.ok(!r.ok, op);
    assert.equal(r.status, 404, op);
    assert.equal(r.error, rename.error, `${op} says what the page op says`);
  }
});

test('duplicate puts a copy right after the original on the named page, names it in the result, and leaves the person where they are', () => {
  const {p, a, b} = board();
  const picked = a.blocks[1].id;
  const r = landed(p, {page_id: b.id, ops: [{op: 'duplicate', block_id: b.blocks[0].id}]}, picked);
  const after = pageOf(r.project, b.id);
  assert.equal(after.blocks.length, b.blocks.length + 1);
  const copy = after.blocks[1];
  assert.notEqual(copy.id, b.blocks[0].id);
  assert.deepEqual({...copy, id: 'x'}, {...json(b.blocks[0]), id: 'x'}, 'the copy is the original but for its id');
  assert.deepEqual(after.blocks.filter(x => x.id !== copy.id), json(b.blocks), 'the rest of the page is as it was');
  assert.equal(r.selected, picked, 'the selection stays where the person put it');
  assert.equal(r.project.activePageId, p.activePageId, 'the page open stays open');
  assert.deepEqual((r as {duplicated?: unknown}).duplicated, [{block_id: copy.id, from_block_id: b.blocks[0].id, page_id: b.id}]);
  assert.deepEqual(pageOf(r.project, a.id), json(a), 'the page on screen is untouched');
  assert.deepEqual(r.project.space, p.space, 'no frame moves');
});

test('duplicate copies a layout frame as the person\'s press does: the frame, not its children', () => {
  const {p, b} = board();
  const frame = b.blocks[1];
  const r = landed(p, {page_id: b.id, ops: [{op: 'duplicate', block_id: frame.id}]});
  const after = pageOf(r.project, b.id);
  const copy = after.blocks[2];
  assert.equal(copy.kind, 'frame');
  assert.equal(copy.parentId, frame.parentId);
  assert.equal(after.blocks.filter(x => x.parentId === copy.id).length, 0, 'no child comes with it');
  assert.equal(after.blocks.filter(x => x.parentId === frame.id).length, 1, 'the child stays in the original');
});

test('duplicate keeps the limits a person meets: a full page, and a page with no sections', () => {
  const {p, b} = board();
  const full = pageOf(p, b.id);
  while (full.blocks.length < 100) full.blocks.push(makeBlock('cta'));
  const r = ran(p, {page_id: b.id, ops: [{op: 'duplicate', block_id: full.blocks[0].id}]});
  const add = ran(p, {page_id: b.id, ops: [{op: 'add', component_kind: 'cta'}]});
  assert.ok(!r.ok && !add.ok);
  assert.equal(r.error, add.error, 'the limit says what add says');
  const html = initialProject();
  html.pages[0] = {...html.pages[0], kind: 'html', html: '<h1>Page</h1>', blocks: []};
  ensureSpace(html);
  const free = ran(html, {page_id: html.pages[0].id, ops: [{op: 'duplicate', block_id: 'b-1'}]});
  assert.ok(!free.ok);
  assert.match(free.error, /html page, which has no sections/);
});

test('duplicate_page adds "<name> copy" last, with fresh ids, framed as any new frame; the person stays where they are', () => {
  const {p, a, b} = board();
  // The source is a mobile frame: the copy still gets the desktop frame every new frame gets, as the person's copy does.
  p.space!.frames[b.id] = {...p.space!.frames[b.id], preset: 'mobile'};
  const picked = a.blocks[0].id;
  const r = landed(p, {ops: [{op: 'duplicate_page', page_id: b.id}]}, picked);
  assert.equal(r.project.pages.length, p.pages.length + 1);
  const copy = r.project.pages.at(-1)!;
  assert.deepEqual(r.created, [copy.id], 'the result names the new page, as it names a page made');
  assert.equal(copy.name, 'About copy');
  assert.notEqual(copy.id, b.id);
  const ids = copy.blocks.map(x => x.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(!b.blocks.some(x => x.id === id), 'every component of the copy has an id of its own');
  const back = new Map(copy.blocks.map((x, i) => [x.id, b.blocks[i].id]));
  assert.deepEqual(copy.blocks.map(x => ({...x, id: back.get(x.id), parentId: x.parentId ? back.get(x.parentId) : undefined})), json(b.blocks).map(x => ({...x, parentId: x.parentId})), 'the copy is the page, its children under its own frame');
  assert.deepEqual(r.project.space!.frames[copy.id], placeFrame(p, 'desktop'), 'placed where a new desktop frame goes');
  assert.equal(r.project.activePageId, p.activePageId);
  assert.equal(r.selected, picked);
  assert.deepEqual(r.project.pages.slice(0, -1), json(p.pages), 'the other pages are untouched');
});

test('duplicate_page carries what a page holds besides its sections, as the person\'s copy does', () => {
  const {p} = board();
  const html: Page = {id: 'page-h', name: 'Briefing', blocks: [], kind: 'html', html: '<h1>Week 47</h1>'};
  const media: Page = {id: 'page-m', name: 'Shot', blocks: [], kind: 'media', media: {src: 'media:' + 'a'.repeat(64), mime: 'image/png', width: 32, height: 24}};
  const proposal: Page = {id: 'page-p', name: 'Option A', blocks: [makeBlock('hero')], proposal: {fromPageId: p.pages[0].id, label: 'Option A', kind: 'agent'}};
  p.pages.push(html, media, proposal);
  p.leftOut = ['a'.repeat(64)];
  ensureSpace(p);
  for (const source of [html, media, proposal]) {
    const r = landed(p, {ops: [{op: 'duplicate_page', page_id: source.id}]});
    const copy = r.project.pages.at(-1)!;
    const {id: _a, name: _b, blocks: _c, ...rest} = copy;
    const {id: _d, name: _e, blocks: _f, ...was} = json(source);
    assert.deepEqual(rest, was, source.name);
    assert.deepEqual(r.project.leftOut, p.leftOut, 'a file the board came without stays held back');
  }
});

test('duplicate_page keeps the thirty-page limit, counting the page a new board hides', () => {
  const p = newBoard('Full');
  ensureSpace(p);
  while (p.pages.length < MAX_PAGES) p.pages.push({id: `page-${p.pages.length}`, name: 'Full', blocks: []});
  ensureSpace(p);
  const r = ran(p, {ops: [{op: 'duplicate_page', page_id: 'page-1'}]});
  const made = ran(p, {ops: [{op: 'page', name: 'One more'}]});
  assert.ok(!r.ok && !made.ok);
  assert.equal(r.error, made.error, 'the limit says what the page op says');
});

test('delete_page takes the page and its frame; the page on screen stays unless it is the one deleted', () => {
  const {p, a, b, c} = board();
  const picked = a.blocks[0].id;
  const off = landed(p, {ops: [{op: 'delete_page', page_id: c.id}]}, picked);
  assert.deepEqual(off.project.pages.map(x => x.id), [a.id, b.id]);
  assert.equal(off.project.space!.frames[c.id], undefined, 'its frame goes with it');
  assert.deepEqual(off.project.space!.frames[a.id], p.space!.frames[a.id], 'no other frame moves');
  assert.equal(off.project.activePageId, a.id);
  assert.equal(off.selected, picked);
  const on = landed(p, {ops: [{op: 'delete_page', page_id: a.id}]}, picked);
  assert.deepEqual(on.project.pages.map(x => x.id), [b.id, c.id]);
  assert.equal(on.project.activePageId, b.id, 'the first page the board shows opens, as after the person\'s delete');
  assert.equal(on.selected, '', 'and nothing is selected');
});

test('delete_page of a page off screen keeps the page open, even when it is not the first the board shows', () => {
  const {p, a, c} = board();
  p.activePageId = c.id;
  const picked = c.blocks[0].id;
  const r = landed(p, {ops: [{op: 'delete_page', page_id: a.id}]}, picked);
  assert.equal(r.project.activePageId, c.id, 'the page open stays open; the board does not jump to its first page');
  assert.equal(r.selected, picked, 'and what is selected on it stays');
});

test('delete_page keeps the last page, and says so', () => {
  const p = initialProject();
  ensureSpace(p);
  const r = ran(p, {ops: [{op: 'delete_page', page_id: p.pages[0].id}]});
  assert.ok(!r.ok);
  assert.match(r.error, /only page/);
  assert.equal(r.status, 409);
});

test('on a new board whose first page is hidden: the visible page goes as the person\'s delete takes it, and the hidden page by its id', () => {
  const p = newBoard('Starter');
  const starter = p.pages[0].id;
  const shown: Page = {id: 'page-h', name: 'Briefing', blocks: [], kind: 'html', html: '<h1>Hi</h1>'};
  p.pages.push(shown);
  ensureSpace(p);
  assert.equal(p.activePageId, starter);
  assert.equal(shownPage(p).id, shown.id, 'the board shows the html page');
  const gone = landed(p, {ops: [{op: 'delete_page', page_id: shown.id}]});
  assert.deepEqual(gone.project.pages.map(x => x.id), [starter]);
  assert.equal(gone.project.activePageId, starter);
  assert.equal(gone.project.starter, starter, 'the empty first page stays hidden');
  const copy = landed(p, {ops: [{op: 'duplicate_page', page_id: shown.id}]});
  assert.equal(copy.project.activePageId, starter, 'what the person sees does not move');
  assert.equal(shownPage(copy.project).id, shown.id);
  const hidden = landed(p, {ops: [{op: 'delete_page', page_id: starter}]});
  assert.deepEqual(hidden.project.pages.map(x => x.id), [shown.id]);
  assert.equal(hidden.project.activePageId, shown.id, 'the page on screen becomes the open one; the person sees the same page');
  const h = newHistory(p), before = begin(p, h);
  const next = {...hidden.project};
  end(next, before, {author: AGENT, source: 'agent:apply', reason: REASON}, h);
  assert.equal(next.starter, undefined, 'the hidden mark goes with its page');
});

test('a batch lands whole or not at all, and a page deleted earlier in it is not there later', () => {
  const {p, a, b, c} = board();
  const before = JSON.stringify(p);
  const r = ran(p, {page_id: b.id, ops: [
    {op: 'duplicate', block_id: b.blocks[0].id},
    {op: 'duplicate_page', page_id: b.id},
    {op: 'delete_page', page_id: c.id},
    {op: 'update', block_id: 'no-such-block', fields: {title: 'x'}},
  ]});
  assert.ok(!r.ok);
  assert.equal(r.index, 3);
  assert.equal(JSON.stringify(p), before, 'the project passed in is untouched');
  const later = ran(p, {page_id: b.id, ops: [{op: 'delete_page', page_id: b.id}, {op: 'add', component_kind: 'cta'}]});
  assert.ok(!later.ok);
  assert.equal(later.index, 1);
  assert.equal(later.status, 404);
  assert.match(later.error, new RegExp(`no page ${b.id}`));
  // What a page deleted later in the batch held is not named in the reply.
  const gone = landed(p, {page_id: b.id, ops: [{op: 'duplicate', block_id: b.blocks[0].id}, {op: 'delete_page', page_id: b.id}]});
  assert.deepEqual(gone.duplicated, [], 'no copy is named on a page that went');
  const twice = ran(p, {ops: [{op: 'delete_page', page_id: c.id}, {op: 'duplicate_page', page_id: c.id}]});
  assert.ok(!twice.ok);
  assert.equal(twice.status, 404);
  void a;
});

test('each lands as one change in the ledger, the agent\'s with its reason, and the person\'s undo takes it back exactly', () => {
  for (const ops of [
    (b: Page) => ({page_id: b.id, ops: [{op: 'duplicate', block_id: b.blocks[0].id}]}),
    (b: Page) => ({ops: [{op: 'duplicate_page', page_id: b.id}]}),
    (b: Page) => ({ops: [{op: 'delete_page', page_id: b.id}]}),
    (b: Page) => ({page_id: b.id, ops: [{op: 'duplicate', block_id: b.blocks[0].id}, {op: 'duplicate_page', page_id: b.id}, {op: 'delete_page', page_id: 'page-c'}]}),
  ]) {
    const {p, b} = board();
    const h = newHistory(p);
    const was = json(designOf(p));
    const before = begin(p, h);
    const r = landed(p, ops(b));
    const next: Project = {...r.project, ...(p.ledger ? {ledger: p.ledger} : {})};
    const seq = next.ledger?.seq ?? 0;
    const change = end(next, before, {author: AGENT, source: 'agent:apply', reason: REASON}, h);
    assert.ok(change, 'a change is recorded');
    assert.equal(next.ledger!.seq, seq + 1, 'exactly one');
    assert.deepEqual(change!.author, AGENT);
    assert.equal(change!.reason, REASON);
    assert.equal(change!.source, 'agent:apply');
    assert.equal(h.undo.length, 1, 'one undo step');
    const undone = step(next, 'undo', h, PERSON);
    assert.ok(undone);
    assert.deepEqual(json(designOf(undone!.project)), was, 'the person\'s undo puts the board back as it was');
  }
});

test('none of them makes or brings back an approval', () => {
  const {p, b} = board();
  p.approvedFingerprint = approvalPrint(p);
  assert.ok(isApproved(p));
  for (const ops of [
    {page_id: b.id, ops: [{op: 'duplicate', block_id: b.blocks[0].id}]},
    {ops: [{op: 'duplicate_page', page_id: b.id}]},
    {ops: [{op: 'delete_page', page_id: b.id}]},
  ]) {
    const h = newHistory(p), before = begin(p, h);
    const next: Project = {...landed(p, ops).project};
    end(next, before, {author: AGENT, source: 'agent:apply', reason: REASON}, h);
    assert.equal(isApproved(next), false, JSON.stringify(ops.ops));
    assert.equal(next.approvedFingerprint, undefined);
  }
  // The person approves, then adds a page (the approval goes); the agent deleting that page brings back the approved design, not the approval.
  const q = board().p;
  q.approvedFingerprint = approvalPrint(q);
  const h = newHistory(q);
  let before = begin(q, h);
  q.pages.push({id: 'page-d', name: 'Later', blocks: [makeBlock('cta')]});
  ensureSpace(q);
  end(q, before, {author: PERSON, source: 'editor:change'}, h);
  assert.equal(isApproved(q), false);
  before = begin(q, h);
  const next: Project = {...landed(q, {ops: [{op: 'delete_page', page_id: 'page-d'}]}).project, ...(q.ledger ? {ledger: q.ledger} : {})};
  end(next, before, {author: AGENT, source: 'agent:apply', reason: REASON}, h);
  assert.equal(isApproved(next), false);
  assert.equal(next.approvedFingerprint, undefined);
});

test('the three refusals point at the ops, and the tool and its docs name them', () => {
  const dup = agentControlRefusal('duplicate-block') ?? '';
  assert.match(dup, /aphrodite_apply_edits with \{"op":"duplicate","block_id":…\} and page_id/);
  assert.match(agentControlRefusal('duplicate-page') ?? '', /aphrodite_apply_edits with \{"op":"duplicate_page","page_id":…\}/);
  assert.match(agentControlRefusal('delete-page') ?? '', /aphrodite_apply_edits with \{"op":"delete_page","page_id":…\}/);
  for (const action of ['duplicate-block', 'duplicate-page', 'delete-page']) {
    const said = agentControlRefusal(action) ?? '';
    assert.doesNotMatch(said, /no named op|\bpatch\b/i, action);
    assert.equal(said.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length, 1, `${action}: one sentence`);
  }
  const description = commandById['edit.apply'].mcp!.description;
  for (const op of ['`duplicate`', '`duplicate_page`', '`delete_page`', 'duplicated_blocks']) assert.ok(description.includes(op), `the tool description names ${op}`);
  const specs = applyOpSpecs();
  assert.deepEqual(specs.find(s => s.op === 'duplicate')?.fields, ['block_id']);
  assert.deepEqual(specs.find(s => s.op === 'duplicate_page')?.fields, ['page_id']);
  assert.deepEqual(specs.find(s => s.op === 'delete_page')?.fields, ['page_id']);
});
