/**
 * The editor's side of the ledger: one call before an edit, one after, and undo and redo.
 *
 * `main.ts` wraps every edit in `commit()`, and `commit()` calls `begin` and `end` from here. Keeping
 * the logic in this file means the rules — what counts as a change, what undo does, how deep it goes —
 * run under test without a browser.
 *
 * Something that changes the project outside `commit()` is caught too: `begin` and `step` compare the
 * project with the state last seen, and record the difference as an `untracked` change before the new
 * one, by an `unknown` author — not whoever happens to edit next. The ledger stays complete even when a
 * code path forgets to commit, and the source name says which kind of path to go and fix.
 */
import {parseProject, type Project} from '../model';
import {mendHalfPairs} from '../text';
import {applyPatch, diffProject} from './patch';
import {designOf, emptyLedger, forgetIn, record, remember, UNDO_LIMIT, UNKNOWN, type Author, type Change, type UndoEntry} from './ledger';
import type {ChoiceNote} from './types';
import {CHOICE_ERROR, decide, deletionOf, fitKept, hold, keptSize, noteFacts, noteTouched, pictureGone, printOf, settle, stepAct, takeBackDeletion, type Act, type Actor, type Choice, type Choices, type Facts, type Kept, type Order, type Refused} from '../choice/choice';
import {firstShown,placeRevealed,settleStarter} from '../editor/starter';

/** Mends half pairs (src/text.ts) in the board itself, the design and not its ledger, which records what was mended. */
function mendDesign(project: Project): void {
  const {ledger, choices, kept} = project;
  delete project.ledger; delete project.choices; delete project.kept;
  try { mendHalfPairs(project); } finally { if (ledger) project.ledger = ledger; if (choices) project.choices = choices; if (kept) project.kept = kept; }
}

export type History = {generation: number; undo: UndoEntry[]; redo: UndoEntry[]; last?: Project; shownStarter?: {id: string; through: number}; kept: Map<string, string>; facts: Facts};

/** Given the project as it opens, takes it as the baseline: what changes outside `commit()` from then on is recorded. */
export function newHistory(project?: Project): History {
  const history: History = {generation: 0, undo: [], redo: [], kept: new Map(), facts: new Map()};
  if (project) history.last = seen(project, history);
  return history;
}

/** The design and its choices, without the kept texts: those are many, never change, and stay in `history.kept`. */
const clone = (p: Project): Project => JSON.parse(JSON.stringify({...designOf(p), kept: undefined})) as Project;
/** The state last seen, and what is remembered of its choices for as long as the board is open: every kept text and every fact an undo may not take back. */
function seen(project: Project, history: History): Project {
  for (const [print, text] of Object.entries(project.kept ?? {})) history.kept.set(print, text);
  noteFacts(history.facts, project.choices);
  return clone(project);
}

function ledgerOf(project: Project) {
  if (!project.ledger) project.ledger = emptyLedger();
  return project.ledger;
}

/** Whether a board can be saved as it is given: what the library has room for (main.ts), asked before a page is kept. */
export type Fits = (board: Project) => boolean;
const anyRoom: Fits = () => true;
const nowIso = () => new Date().toISOString();
const noteOf = (act: ChoiceNote['act'], c: Choice, reason = c.reason): ChoiceNote => ({act, id: c.id, page: {id: c.page.id, name: c.page.name}, ...(act === 'choose' && c.over.length ? {over: c.over.map(p => ({id: p.id, name: p.name}))} : {}), ...((act === 'choose' || act === 'reason') && reason !== undefined ? {reason} : {})});
/** What was forgotten is not named by the note that says so. */
const noteOfAct = (act: Act): ChoiceNote => act.act !== 'forget' ? noteOf(act.act, act.choice) : {act: 'forget', id: act.choice.id, page: {id: act.choice.page.id, name: ''}, ...(act.taken.length > 1 ? {count: act.taken.length} : {})};
/** Takes what an act forgot out of the board's history too: its choices, and the words of pages nothing else keeps and the board does not show. */
function forgetWords(board: Project, act: Extract<Act, {act: 'forget'}>): Change[] {
  const {standing, earlier = []} = board.choices ?? {}, stay = new Set([...(standing ? [standing] : []), ...earlier].flatMap(c => [c.page, ...c.over].map(p => p.print)));
  for (const page of board.pages) stay.add(printOf(board, page));
  return forgetIn(board.ledger, new Set(act.taken.map(t => t.choice.id)), new Set(act.taken.flatMap(t => [t.choice.page, ...t.choice.over]).filter(p => !stay.has(p.print)).map(p => p.id)));
}
/**
 * The choices after a change, on the board itself: the ones the board had in `before`, whatever the change wrote, moved only
 * by what it did to the chosen page (src/choice/choice.ts settle). Returns what the change's record says of it.
 */
function settleChoice(project: Project, before: Project, author: Author, at: string, kept: Kept | undefined): ChoiceNote | undefined {
  const had = before.choices, choices = settle(had, before, project, author, at);
  hold(project, choices, kept);
  if (choices === had || !had?.standing) return undefined;
  return noteOf(choices?.standing ? 'needs_look' : 'page_deleted', had.standing);
}
/** The texts the board keeps now: those its choices name, from what the session has seen. */
function keptOf(choices: Choices | undefined, history: History): Kept | undefined {
  const kept: Kept = {};
  for (const c of choices ? [...(choices.standing ? [choices.standing] : []), ...choices.earlier] : []) for (const p of [c.page, ...c.over]) { const text = p.left ? undefined : history.kept.get(p.print); if (text !== undefined) kept[p.print] = text; }
  return Object.keys(kept).length ? kept : undefined;
}

/**
 * The choices with as many of their pages kept as `fits` says the board can be saved with, and when it cannot, no more than
 * `had`, what the board keeps now: nothing the person does to a choice grows the board by a kept page without asking for the room.
 */
function keepWithin(board: Project, choices: Choices, had: Kept | undefined, history: History, fits: Fits): {choices: Choices; kept?: Kept} {
  const texts = (print: string) => history.kept.get(print), all = fitKept(choices, texts), size = keptSize(had);
  return keptSize(all.kept) <= size || fits({...board, choices: all.choices, kept: all.kept}) ? all : fitKept(choices, texts, size);
}

/**
 * Records whatever changed since the state last seen as an `untracked` change. Redo is cleared with it:
 * what it would put back was taken from a state that is gone. Returns the design as it stands.
 */
function reconcile(project: Project, history: History): Project {
  if (history.last) {
    // Nobody can say whose the drift was, and it writes no choice: what it did to the chosen page is part of the drift recorded.
    mendDesign(project);
    const at = nowIso();
    const choice = settleChoice(project, history.last, UNKNOWN, at, keptOf(history.last.choices, history));
    noteTouched(history.facts, history.last.choices?.standing?.id, history.last, project, UNKNOWN, at);
    const drift = diffProject(history.last, designOf(project));
    if (drift.length) {
      record(ledgerOf(project), history.last, designOf(project), {author: UNKNOWN, source: 'untracked', at, ...(choice ? {choice} : {})}, drift);
      history.last = seen(project, history);
      history.generation++;
      history.redo = [];
    }
  } else history.last = seen(project, history);
  return history.last;
}

/** Which page is open is the window's own, not a change: the state the next change is read against has it too, and nothing is recorded. */
export function lookAt(project: Project, page: string, history: History): void {
  project.activePageId = page;
  if (history.last) history.last.activePageId = page;
}

/** Call before an edit. Returns the design as it stands, for `end`. */
export function begin(project: Project, history: History): Project {
  return reconcile(project, history);
}

/** What the person's own deletion of the page they chose leaves for its undo, which brings the choice back with the page (step). */
const ownDeletion = (note: ChoiceNote | undefined, before: Project, author: Author) => note?.act === 'page_deleted' && author.kind === 'person' ? {deleted: deletionOf(before)} : {deleted: undefined};
/** Call after an edit. Records it and makes it the next thing undo takes back; null when nothing changed. */
export function end(project: Project, before: Project, meta: {author: Author; source: string; reason?: string; at?: string}, history: History): Change | null {
  const at = meta.at ?? nowIso();
  // Half a pair on its own (the person's typing, a cut) is mended before it is recorded or saved (src/text.ts).
  mendDesign(project);
  // A change that reaches a new board's hidden page shows it, beside the frames, as part of this change (src/editor/starter.ts).
  const revealed = settleStarter(before, project);
  const choice = settleChoice(project, before, meta.author, at, keptOf(before.choices, history));
  noteTouched(history.facts, before.choices?.standing?.id, before, project, meta.author, at);
  const ops = diffProject(before, designOf(project));
  // Which page is open is where someone is looking, whoever says so and by whatever command: no change, so it is not recorded.
  if (ops.length && !choice && !revealed && ops.every(op => op.op === 'set' && op.on === 'project' && op.field === 'activePageId')) { lookAt(project, project.activePageId, history); return null; }
  const done = record(ledgerOf(project), before, designOf(project), {...meta, at, ...(choice ? {choice} : {})}, ops);
  if (revealed) history.shownStarter = {id: before.starter!, through: project.ledger!.seq};
  // A page shown with nothing to record (the person going to it) is shown in the state the next change is read against too.
  if (!done) { if (revealed) history.last = seen(project, history); return null; }
  history.generation++;
  history.undo.push({...done.undo, ...ownDeletion(choice, before, meta.author)});
  if (history.undo.length > UNDO_LIMIT) history.undo.shift();
  history.redo = [];
  history.last = seen(project, history);
  return done.change;
}

/**
 * The person chooses a page, gives the reason or takes the choice back (src/choice/choice.ts decide, which refuses anyone
 * else): one change with no op, one undo step. `fits` asks whether the board can be saved with the pages kept beside it; when
 * it cannot, the choice is made all the same and says which pages were not kept.
 */
export function choose(project: Project, order: Order, actor: Actor, history: History, source: string, fits: Fits = anyRoom): {ok: true; change: Change} | Refused {
  const before = begin(project, history), done = decide(project, order, actor);
  if (!done.ok) return done;
  for (const [print, text] of Object.entries(done.texts)) history.kept.set(print, text);
  const next = keepWithin(project, done.choices, project.kept, history, fits);
  hold(project, next.choices, next.kept);
  const forgot = done.act.act === 'forget' ? forgetWords(project, done.act) : undefined;
  const {change, undo} = record(ledgerOf(project), before, designOf(project), {author: actor.author, source, at: actor.at, choice: noteOfAct(done.act)}, [])!;
  history.generation++;
  history.undo.push({...undo, choice: done.act, ...(forgot ? {forgot} : {})});
  if (history.undo.length > UNDO_LIMIT) history.undo.shift();
  history.redo = [];
  history.last = seen(project, history);
  return {ok: true, change};
}

/**
 * A change to a board that is not open in the editor (Home's rename), by `meta.author`: the same rule as `end`, recorded in
 * that board's own ledger. It has no undo here; the editor's history starts when the board is opened. Null when nothing changed.
 */
export function changeAside(project: Project, change: (project: Project) => void, meta: {author: Author; source: string; reason?: string}): Change | null {
  const before = clone(project), kept = project.kept, at = nowIso();
  change(project);
  mendDesign(project);
  const choice = settleChoice(project, before, meta.author, at, kept);
  return record(ledgerOf(project), before, designOf(project), {...meta, at, ...(choice ? {choice} : {})})?.change ?? null;
}

/**
 * A picture of the image library is gone, by `meta.author`: nothing on the board says another thing, and a choice that shows
 * it, on a page kept or let go of (`gone`), needs another look (src/choice/choice.ts pictureGone). Not a step to undo, as the picture does not come back. True when a choice was marked.
 */
export function pictureDeleted(project: Project, id: string, meta: {author: Author; source: string}, history?: History, gone?: Kept): boolean {
  const before = history ? begin(project, history) : clone(project), at = nowIso(), had = project.choices, choices = pictureGone(project, id, meta.author, at, gone);
  if (choices === had) return false;
  hold(project, choices, project.kept);
  if (choices?.standing && choices.standing !== had?.standing) record(ledgerOf(project), before, designOf(project), {...meta, at, choice: noteOf('needs_look', choices.standing)}, []);
  if (history) { history.generation++; history.last = seen(project, history); }
  return true;
}

/**
 * An undo or redo of the person's own choosing, asked for by someone else. Choosing is theirs alone, and history is no way round that.
 */
export class HumanOnlyStep extends Error {
  constructor() { super(CHOICE_ERROR); }
}

/**
 * A step the way the screen takes it (main.ts history): the step, then the project held to what a saved
 * one must be. Returns the project to show, parsed, with its ledger.
 */
export function stepForScreen(project: Project, direction: 'undo' | 'redo', history: History, author: Author, reason?: string, fits: Fits = anyRoom): {project: Project; change: Change | null} | null {
  // The design is held to what a saved project must be before anything moves; the history is the
  // save's to fit (src/workspace/library.ts upsertProject), so a header this step adds never decides.
  let shown: Project | undefined;
  const done = step(project, direction, history, author, design => { shown = parseProject(JSON.stringify(design)); }, reason, fits);
  return done && {project: {...shown!, ...(done.project.choices ? {choices: done.project.choices} : {}), ...(done.project.kept ? {kept: done.project.kept} : {}), ...(done.project.ledger ? {ledger: done.project.ledger} : {})}, change: done.change};
}

/** A step whose design could not be saved: nothing moved, the stacks, history and ledger as they were. */
export class StepDoesNotFit extends Error {}

/**
 * Takes back the last change, or puts back the last one taken back. Returns the project to show and
 * the change it appended, or null when there is nothing to do. The project passed in is not touched;
 * its ledger and shelf carry over to the one returned. Throws a `HumanOnlyStep` when anyone but the
 * person would step the person's choosing, a `PatchError` when the step no longer fits the project, and a
 * `StepDoesNotFit` when `check` refuses the design it would show; every way the stacks, the history
 * and the ledger are left as they were, but for the redo an untracked change already cleared.
 */
export function step(project: Project, direction: 'undo' | 'redo', history: History, author: Author, check?: (design: Project) => void, reason?: string, fits: Fits = anyRoom): {project: Project; change: Change | null} | null {
  // What changed behind the ledger is recorded first, even with nothing to step, so the step is only the step.
  reconcile(project, history);
  const from = direction === 'undo' ? history.undo : history.redo;
  const entry = from[from.length - 1];
  if (!entry) return null;
  const ops = direction === 'undo' ? entry.inverse : entry.ops;
  // The person's choosing, its reason and its taking back are theirs to undo and redo, and nobody else's.
  if (author.kind !== 'person' && entry.choice) throw new HumanOnlyStep();
  const {choices: had, kept: _kept, ...current} = designOf(project) as Project, at = nowIso();
  const next = applyPatch(current, ops);
  // The page open may be one this step takes away: it was only being looked at, so another opens.
  if (!next.pages.some(p => p.id === next.activePageId)) next.activePageId = firstShown(next).id;
  mendDesign(next);
  settleStarter(current, next);
  if (history.shownStarter && entry.seq <= history.shownStarter.through) placeRevealed(next, history.shownStarter.id);
  if (check) {
    try { check(next); }
    catch (error) { throw new StepDoesNotFit(error instanceof Error ? error.message : String(error)); }
  }
  // Content that comes back never takes a mark away. A choice comes back only by the person's own hand: their act stepped, or their own deletion of the page taken back.
  const was = {...current, choices: had} as Project;
  let choice = settleChoice(next, was, author, at, keptOf(had, history));
  const deleted = direction === 'redo' ? ownDeletion(choice, was, author).deleted : entry.deleted;
  if (direction === 'undo' && entry.deleted && author.kind === 'person') {
    const back = takeBackDeletion(next.choices, entry.deleted, next, history.facts);
    if (back !== next.choices) {
      const kept = keepWithin({...next, ...(project.ledger ? {ledger: project.ledger} : {})}, back!, project.kept, history, fits);
      hold(next, kept.choices, kept.kept);
      choice = noteOf('page_deleted', back!.standing!);
    }
  }
  if (entry.choice) {
    const stepped = keepWithin({...next, ...(project.ledger ? {ledger: project.ledger} : {})}, stepAct(next.choices, entry.choice, direction, next, history.facts, author, at), project.kept, history, fits);
    hold(next, stepped.choices, stepped.kept);
    choice = entry.choice.act === 'reason' ? noteOf('reason', entry.choice.choice, direction === 'undo' ? entry.choice.before : entry.choice.after) : noteOfAct(entry.choice);
  }
  const ledger = ledgerOf(project);
  let forgot = entry.forgot;
  if (entry.choice?.act === 'forget') { if (direction === 'undo') remember(ledger, forgot ?? []); else forgot = forgetWords({...next, ledger}, entry.choice); }
  const done = record(ledger, current, next, {author, source: direction, at, ...(choice ? {choice} : {}), reason, ...(direction === 'undo' ? {undoes: entry.seq} : {redoes: entry.seq})});
  history.generation++;
  from.pop();
  (direction === 'undo' ? history.redo : history.undo).push({...entry, deleted, ...(forgot ? {forgot} : {})});
  next.ledger = ledger;
  history.last = seen(next, history);
  // A step that changes nothing (its effect was already gone) still moves the stacks, and records nothing.
  return {project: next, change: done ? done.change : null};
}
