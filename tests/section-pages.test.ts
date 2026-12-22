/**
 * 0.3-L4b: a new board looks empty. The section page every project is made with is kept (the model, its fingerprint, the
 * ledger and undo do not change), but while it carries the new board's mark it is not drawn, not listed and takes no
 * place on the board; nothing on screen makes a page from sections any more.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject, makeBlock, parseProject, fingerprint, agentRevision, type Project} from '../src/model.ts';
import {parseBatch, type Batch} from '../src/agent/ops.ts';
import {runBatch} from '../src/agent/apply.ts';
import {newBoard, isStarterPage, visiblePages, hasSectionPage, placementSpace} from '../src/editor/starter.ts';
import {dockShortcut} from '../src/editor/dock.ts';
import {railHtml, frameMenus} from '../src/editor/frame.ts';
import {moaPage} from './support/moa-page';
import {begin, end, newHistory, stepForScreen} from '../src/ledger/session';
import {commandTable} from '../src/editor/command-palette.ts';
import {referencesPanelHtml, type Reference} from '../src/design/references.ts';
import {ensureSpace} from '../src/editor/space.ts';

const REASON = 'The person asked for this.';
const batch = (payload: Record<string, unknown>): Batch => { const parsed = parseBatch({reason: REASON, base_revision: 'r2:1:2:3', ...payload}); if ('error' in parsed) throw new Error(parsed.error); return parsed.batch; };
/** A project as the new-project form makes one: the starter section page, with no sections. */
function fresh(): Project { const p = newBoard('Empty'); ensureSpace(p); return p; }
const PAGE = '<!doctype html><html><body><h1>Briefing</h1></body></html>';

test('a new board shows no page: its starter is not drawn, and there is no section page to use the tools on', () => {
  const p = fresh();
  assert.equal(isStarterPage(p, p.pages[0]), true);
  assert.deepEqual(visiblePages(p), []);
  assert.equal(hasSectionPage(p), false);
});

test('the sample, and any board whose first page has sections, is drawn as before', () => {
  const p = initialProject();
  assert.equal(isStarterPage(p, p.pages[0]), false);
  assert.deepEqual(visiblePages(p).map(x => x.id), p.pages.map(x => x.id));
  assert.equal(hasSectionPage(p), true);
});

test('a page an agent puts on a new board is the only thing on it, and takes the place the starter would have', () => {
  const p = fresh();
  const made = runBatch(p, batch({ops: [{op: 'html_page', name: 'Briefing', html: PAGE}]}), '');
  if (!made.ok) throw new Error(made.error);
  const q = made.project;
  assert.deepEqual(visiblePages(q).map(x => x.name), ['Briefing']);
  assert.equal(hasSectionPage(q), false, 'an html page is not a section page: the section tools stay away');
  const placed = q.space!.frames[visiblePages(q)[0].id];
  assert.deepEqual([placed.x, placed.y], [0, 0], 'it sits where the board starts, not to the right of an empty frame no one sees');
});

test('a new section frame is drawn, empty, and brings the section tools; the starter stays out of sight', () => {
  const p = fresh();
  const made = runBatch(p, batch({ops: [{op: 'page', name: 'Landing'}]}), '');
  if (!made.ok) throw new Error(made.error);
  assert.deepEqual(visiblePages(made.project).map(x => x.name), ['Landing']);
  assert.equal(hasSectionPage(made.project), true);
});

test('only the first page can be the starter: an empty section page made later is a frame the person asked for', () => {
  const p = fresh();
  const later = {id: 'later', name: 'Frame', blocks: []};
  p.pages.push(later);
  assert.equal(isStarterPage(p, later), false);
  assert.deepEqual(visiblePages(p).map(x => x.id), ['later']);
});

test('deciding what to draw changes nothing that is saved: the fingerprint, the revision and the ledger are as made', () => {
  const p = fresh();
  const before = {json: JSON.stringify(p), print: fingerprint(p), revision: agentRevision(p)};
  visiblePages(p); hasSectionPage(p); placementSpace(p);
  assert.deepEqual({json: JSON.stringify(p), print: fingerprint(p), revision: agentRevision(p)}, before);
  assert.equal(p.ledger, undefined, 'a new board has no ledger yet, and drawing it does not start one');
});

test('the space the next item is placed in leaves the starter out, and keeps every other frame', () => {
  const p = fresh();
  const made = runBatch(p, batch({ops: [{op: 'html_page', name: 'One', html: PAGE}]}), '');
  if (!made.ok) throw new Error(made.error);
  const q = made.project;
  assert.deepEqual(Object.keys(placementSpace(q).frames), [visiblePages(q)[0].id]);
  assert.ok(q.space!.frames[q.pages[0].id], 'the starter keeps its frame in the saved space');
});

test('a board whose first page is shown (no mark) places the next item beside it, not on top of it', () => {
  const p = initialProject(); p.pages[0].blocks = []; ensureSpace(p);
  const made = runBatch(p, batch({ops: [{op: 'html_page', name: 'Beside', html: PAGE}]}), '');
  if (!made.ok) throw new Error(made.error);
  const beside = made.project.space!.frames[made.created[0]];
  assert.ok(beside.x > 0, 'the empty page is on the board, so the new one goes to its right');
});

/* Pages are no longer made from sections: whether a board has one changes no tool and no key. */
test('no board, with a section page or without, offers to make a page from sections: not the rail, its menus, a key or 빠른 실행', () => {
  const state = {language:'en' as const,panelOpen:true,boardName:'Board',saveBadge:'',viewOnly:false,marks:'',zoom:100,empty:false,emptyWhy:'',view:'chat' as const,panelPin:false,cardPin:false};
  const menus = frameMenus({language: 'en', panelOpen: true, viewOnly: false, media: false, theme: 'system'}, '');
  const actions = [railHtml(state), ...Object.values(menus)].flatMap(html => [...html.matchAll(/data-(?:action|pop)="([\w-]+)"/g)].map(m => m[1]));
  actions.push(...commandTable({hasSelection: true, canUndo: true, canRedo: true, viewport: 'desktop'}).map(c => c.action));
  for (const gone of ['rail-block', 'component-explorer', 'reference', 'autofill', 'systems', 'theme-review', 'brief', 'moa-recipe', 'pointer-lab', 'add', 'add-section', 'focus-component-search']) assert.ok(!actions.includes(gone), gone);
  assert.ok(actions.includes('new-frame'));
  assert.ok(commandTable({hasSelection: false, canUndo: false, canRedo: false, viewport: 'desktop'}).some(c => c.action === 'tab' && c.data?.tab === 'archive'), 'the Archive still opens from the palette');
  for (const key of ['A', 'R', 'G']) assert.equal(dockShortcut(key), null, key);
  assert.equal(dockShortcut('F')?.tool?.action, 'new-frame');
});

test('the Archive keeps its pictures and links, and offers no analysis', () => {
  const kept: Reference = {id: 'a1', kind: 'link', scope: 'shared', url: 'https://www.example.com/a', title: 'A lamp', addedAt: '2026-09-16T09:00:00Z', addedBy: 'you'};
  const html = referencesPanelHtml([kept], 'all', false, true);
  assert.doesNotMatch(html, /analy/i);
  for (const action of ['reference-add-image', 'reference-add-link', 'reference-open', 'reference-delete', 'reference-scope']) assert.match(html, new RegExp(`data-action="${action}"`), action);
});

test('a board an older app made opens as it was: its sample pages, what it set aside, its reference and its history, and a step back still works', () => {
  const p = initialProject();
  p.pages.push(moaPage()); p.shelf = [{kind: 'button', provider: 'mui', variant: 'outline'}]; p.reference = '/assets/chair.jpg';
  p.pages[0].vibeReceipt = {packId: 'lighting', changedFields: 3, source: 'local-authored-demo', imageSource: 'none', modelCalled: false};
  p.pages.push({id: 'p1', name: 'One', blocks: [makeBlock('hero', true)], proposal: {fromPageId: p.pages[0].id, label: 'Split', kind: 'reference-direction'}});
  ensureSpace(p);
  const history = newHistory(p), title = p.pages[0].blocks[1].title;
  // Changes recorded under names the command table no longer has.
  for (const source of ['vibe:apply', 'catalog:add', 'theme:draft-applied', 'design:apply-source']) {
    const before = begin(p, history);
    p.pages[0].blocks[1].title = source;
    end(p, before, {author: {kind: 'person', name: 'you'}, source}, history);
  }
  const read = parseProject(JSON.stringify(p));
  assert.deepEqual(JSON.parse(JSON.stringify(read)), JSON.parse(JSON.stringify(p)));
  assert.deepEqual(read.ledger!.changes.map(c => c.source), ['vibe:apply', 'catalog:add', 'theme:draft-applied', 'design:apply-source']);
  let back = read;
  for (let i = 0; i < 4; i++) back = stepForScreen(back, 'undo', history, {kind: 'person', name: 'you'})!.project;
  assert.equal(back.pages[0].blocks[1].title, title);
});
