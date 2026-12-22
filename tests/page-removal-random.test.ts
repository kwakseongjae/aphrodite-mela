/**
 * 0.3-N1c fix 3: over random runs of everything that takes a page away or turns one into a proposal, a board keeps a page,
 * keeps one that is not a proposal while it has one, opens a page that is there, and still reads. The agent's ops and patches,
 * undo and redo, Use this and Keep as page are the app's own functions; the person's Delete and Discard are written as
 * src/main.ts (delete-page, proposal-discard) does them.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject, makeBlock, pagesLeftRefusal, parseProject, type Page, type Project} from '../src/model.ts';
import {parseBatch} from '../src/agent/ops.ts';
import {runBatch} from '../src/agent/apply.ts';
import {designContract} from '../src/agent/contract.ts';
import {resolveProposal} from '../src/agent/proposals.ts';
import {ensureSpace} from '../src/editor/space.ts';
import {firstShown, isStarterPage, newBoard, placeNewFrames, shownPage} from '../src/editor/starter.ts';
import {begin, end, newHistory, stepForScreen} from '../src/ledger/session.ts';

const AGENT = {kind: 'agent' as const, name: 'claude-code'}, PERSON = {kind: 'person' as const, name: 'you'};
const RUNS = 300, STEPS = 30;
const own = (page: Page) => page.proposal?.fromPageId === page.id;
const ofItself = (p: Project) => p.pages.filter(own).map(x => x.id);
/** How often a run pressed each control, and on a proposal of itself: a run that never does proves nothing. */
const pressed: Record<string, number> = {};

function play(run: number): void {
  let seed = run * 7919 + 1, made = 0;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)];
  const proposal = (id: string, from: string): Page => ({id, name: id, blocks: [makeBlock('hero')], proposal: {fromPageId: from, label: 'Option', kind: 'agent'}});
  let p: Project = rnd() < .5 ? newBoard('New') : initialProject();
  // A received board may hold a proposal of itself, and proposals of it; no batch makes one.
  if (rnd() < .6) { p.pages.push(proposal('own', 'own')); if (rnd() < .5) p.pages.push(proposal('of-own', 'own')); }
  if (rnd() < .3) { p.pages = p.pages.filter(x => x.proposal || !p.pages.some(own)); p.activePageId = p.pages[0].id; delete p.starter; }
  ensureSpace(p);
  const h = newHistory(p);
  const change = (author: typeof AGENT | typeof PERSON, source: string, act: () => void) => { const before = begin(p, h); act(); placeNewFrames(p); ensureSpace(p); end(p, before, {author, source, reason: 'x'}, h); };
  const agent = (payload: Record<string, unknown>) => {
    const parsed = parseBatch({reason: 'x', base_revision: 'r2:1:2:3', ...payload});
    if ('error' in parsed) return;
    change(AGENT, 'agent:apply', () => { const r = runBatch(p, parsed.batch, ''); if (r.ok) p = {...r.project, ...(p.ledger ? {ledger: p.ledger} : {})}; });
  };
  const steps: Record<string, () => void> = {
    page: () => agent({ops: [{op: 'html_page', name: 'h', html: '<p>x</p>'}]}),
    delete_page: () => agent({ops: [{op: 'delete_page', page_id: pick(p.pages).id}]}),
    duplicate_page: () => agent({ops: [{op: 'duplicate_page', page_id: pick(p.pages).id}]}),
    'patch, one': () => agent({patch: [{op: 'set', on: 'project', field: 'activePageId', value: pick(p.pages).id}, {op: 'remove_page', page_id: pick(p.pages).id}]}),
    'patch, many': () => agent({patch: p.pages.filter(() => rnd() < .7).map(x => ({op: 'remove_page', page_id: x.id}))}),
    'patch, proposal': () => { const id = `q${made++}`; agent({patch: [{op: 'insert_page', index: 0, page: proposal(id, rnd() < .2 ? id : pick(p.pages).id)}]}); },
    'patch, made a proposal': () => agent({patch: [{op: 'set', on: 'page', page_id: pick(p.pages).id, field: 'proposal', value: {fromPageId: pick(p.pages).id, label: 'Option', kind: 'agent'}}]}),
    Delete: () => { const id = shownPage(p).id, left = p.pages.filter(x => x.id !== id); if (!pagesLeftRefusal(p.pages, left)) change(PERSON, 'editor:change', () => { p.pages = left; p.activePageId = firstShown(p).id; }); },
    Discard: () => { const q = pick(p.pages.filter(x => x.proposal)), left = p.pages.filter(x => x !== q); if (q && !pagesLeftRefusal(p.pages, left)) change(PERSON, 'editor:change', () => { const from = q.proposal!.fromPageId; p.pages = left; if (p.activePageId === q.id) p.activePageId = left.some(x => x.id === from) ? from : firstShown(p).id; }); },
    'Use this': () => settle('replace'), 'Keep as page': () => settle('keep'),
    undo: () => { p = stepForScreen(p, 'undo', h, rnd() < .5 ? AGENT : PERSON, 'x')?.project ?? p; },
    redo: () => { p = stepForScreen(p, 'redo', h, rnd() < .5 ? AGENT : PERSON, 'x')?.project ?? p; },
  };
  const settle = (mode: 'replace' | 'keep') => {
    const q = pick(p.pages.filter(x => x.proposal)), source = q?.proposal!.fromPageId, there = p.pages.some(x => x.id === source);
    if (!q) return;
    for (const key of [mode, ...(own(q) ? [`${mode} on itself`] : there && own(p.pages.find(x => x.id === source)!) ? [`${mode} on one of it`] : [])]) pressed[key] = (pressed[key] ?? 0) + 1;
    change(PERSON, 'editor:change', () => { resolveProposal(p, q.id, mode); });
    assert.equal(p.pages.some(x => x.id === source), there, 'the source stays');
  };
  const log: string[] = [];
  for (let k = 0; k < STEPS; k++) {
    const name = pick(Object.keys(steps)), plain = p.pages.some(x => !x.proposal), hidden = p.pages.filter(x => isStarterPage(p, x)).map(x => x.id), selves = ofItself(p);
    log.push(name);
    try {
      steps[name]();
      assert.ok(p.pages.length, 'a page');
      assert.ok(p.pages.some(x => x.id === p.activePageId), 'the open page is on the board');
      const agents = !['Delete', 'Discard', 'Use this', 'Keep as page', 'undo', 'redo'].includes(name);
      if (!['undo', 'redo', 'patch, made a proposal'].includes(name) && plain) assert.ok(p.pages.some(x => !x.proposal), 'a page that is not a proposal');
      if (agents) { for (const id of hidden) assert.ok(p.pages.some(x => x.id === id), 'the hidden page'); assert.deepEqual(ofItself(p).filter(id => !selves.includes(id)), [], 'no batch makes a proposal of itself'); }
      parseProject(JSON.stringify(p));
      designContract(p, '');
      assert.ok(!(p.ledger?.changes ?? []).some(c => c.source === 'untracked'), 'every change has an author');
    } catch (error) { throw new Error(`run ${run}: ${log.join(' > ')}: ${error instanceof Error ? error.message : String(error)}`); }  }
}

test('whatever takes a page away, a board keeps one, opens one that is there, and still reads', () => {
  for (let run = 1; run <= RUNS; run++) play(run);
  for (const key of ['replace', 'keep', 'replace on itself', 'keep on itself', 'replace on one of it', 'keep on one of it']) assert.ok(pressed[key] > 20, `${key}: pressed ${pressed[key] ?? 0} times`);
});
