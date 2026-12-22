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
import {dropStaleApproval, isApproved, parseProject, type Project} from '../model';
import {clip, mendHalfPairs} from '../text';
import {HUMAN_ONLY_ERROR} from '../agent/authority';
import {applyPatch, diffProject, type PatchOp} from './patch';
import {designOf, emptyLedger, record, MAX_REASON, UNDO_LIMIT, UNKNOWN, type Author, type Change, type UndoEntry} from './ledger';
import {APPROVAL_CLEARED, type ChoiceNote} from './types';
import {decide, fitKept, hold, keptSize, noteFacts, settle, stepAct, type Actor, type Choice, type Choices, type Facts, type Kept, type Order, type Refused} from '../choice/choice';
import {placeRevealed,settleStarter} from '../editor/starter';

export {APPROVAL_CLEARED} from './types';

/**
 * Holds a board's approval to the rule where a change is recorded, on the board itself (not a copy): a fingerprint the
 * content no longer matches goes, and so does one anyone but the person would bring (one other than the board had in
 * `before`, compared as fingerprints, so a step that left a standing approval as it was keeps it). True when it cleared.
 */
function settleApproval(project: Project, before: Project, author: Author, step = false): boolean {
  if (dropStaleApproval(project)) return true;
  // A board that came in already without it (a batch's result, read as a saved board is) lost it the same way. A step's
  // ops are the change it takes back or puts back, so one that takes an approval away is that change's, not a clearing.
  if (project.approvedFingerprint === undefined) return !step && before.approvedFingerprint !== undefined;
  if (author.kind === 'person') return false;
  if (isApproved(before) && before.approvedFingerprint === project.approvedFingerprint) return false;
  delete project.approvedFingerprint;
  return true;
}
/** The reason a change that cleared the approval records: the one it was given, then the note, which is never the part cut. */
function noted(reason: string | undefined): string {
  const given = reason === undefined ? undefined : clip(reason.trim(), MAX_REASON - APPROVAL_CLEARED.length - 3).trim();
  return given ? `${given} · ${APPROVAL_CLEARED}` : APPROVAL_CLEARED;
}
/** Mends half pairs (src/text.ts) in the board itself, the design and not its ledger, which records what was mended. */
function mendDesign(project: Project): void {
  const {ledger, choices, kept} = project;
  delete project.ledger; delete project.choices; delete project.kept;
  try { mendHalfPairs(project); } finally { if (ledger) project.ledger = ledger; if (choices) project.choices = choices; if (kept) project.kept = kept; }
}
const writesApproval = (ops: PatchOp[]) => ops.some(op => op.op === 'set' && op.on === 'project' && op.field === 'approvedFingerprint');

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

const nowIso = () => new Date().toISOString();
const noteOf = (act: ChoiceNote['act'], c: Choice, reason = c.reason): ChoiceNote => ({act, id: c.id, page: {id: c.page.id, name: c.page.name}, ...(act === 'choose' && c.over.length ? {over: c.over.map(p => ({id: p.id, name: p.name}))} : {}), ...((act === 'choose' || act === 'reason') && reason !== undefined ? {reason} : {})});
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
 * Records whatever changed since the state last seen as an `untracked` change. Redo is cleared with it:
 * what it would put back was taken from a state that is gone. Returns the design as it stands.
 */
function reconcile(project: Project, history: History): Project {
  if (history.last) {
    // Nobody can say whose the drift was, so it brings no approval: the clearing is part of the drift recorded.
    mendDesign(project);
    const cleared = settleApproval(project, history.last, UNKNOWN), at = nowIso();
    const choice = settleChoice(project, history.last, UNKNOWN, at, keptOf(history.last.choices, history));
    const drift = diffProject(history.last, designOf(project));
    if (drift.length) {
      record(ledgerOf(project), history.last, designOf(project), {author: UNKNOWN, source: 'untracked', at, ...(choice ? {choice} : {}), ...(cleared ? {reason: noted(undefined)} : {})}, drift);
      history.last = seen(project, history);
      history.generation++;
      history.redo = [];
    }
  } else history.last = seen(project, history);
  return history.last;
}

/** Call before an edit. Returns the design as it stands, for `end`. */
export function begin(project: Project, history: History): Project {
  return reconcile(project, history);
}

/** Call after an edit. Records it and makes it the next thing undo takes back; null when nothing changed. */
export function end(project: Project, before: Project, meta: {author: Author; source: string; reason?: string; at?: string}, history: History): Change | null {
  const at = meta.at ?? nowIso();
  // Half a pair on its own (the person's typing, a cut) is mended before it is recorded or saved (src/text.ts).
  mendDesign(project);
  // A change that reaches a new board's hidden page shows it, beside the frames, as part of this change (src/editor/starter.ts).
  const revealed = settleStarter(before, project);
  const cleared = settleApproval(project, before, meta.author), choice = settleChoice(project, before, meta.author, at, keptOf(before.choices, history));
  const done = record(ledgerOf(project), before, designOf(project), {...meta, at, ...(choice ? {choice} : {}), ...(cleared ? {reason: noted(meta.reason)} : {})});
  if (revealed) history.shownStarter = {id: before.starter!, through: project.ledger!.seq};
  // A page shown with nothing to record (the person going to it) is shown in the state the next change is read against too.
  if (!done) { if (revealed) history.last = seen(project, history); return null; }
  // A clearing is the system's, not a write of the approval: undoing this change is content, for anyone (step).
  if (cleared) done.undo.cleared = true;
  history.generation++;
  history.undo.push(done.undo);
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
export function choose(project: Project, order: Order, actor: Actor, history: History, source: string, fits: (board: Project) => boolean = () => true): {ok: true; change: Change} | Refused {
  const before = begin(project, history), done = decide(project, order, actor);
  if (!done.ok) return done;
  for (const [print, text] of Object.entries(done.texts)) history.kept.set(print, text);
  let next = fitKept(done.choices, print => history.kept.get(print));
  // No more than was kept already, so the board grows by the choice alone.
  if (order.act === 'choose' && !fits({...project, choices: next.choices, kept: next.kept})) next = fitKept(done.choices, print => history.kept.get(print), keptSize(project.kept));
  hold(project, next.choices, next.kept);
  const {change, undo} = record(ledgerOf(project), before, designOf(project), {author: actor.author, source, at: actor.at, choice: noteOf(done.act.act, done.act.choice)}, [])!;
  history.generation++;
  history.undo.push({...undo, choice: done.act});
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
  const cleared = settleApproval(project, before, meta.author), choice = settleChoice(project, before, meta.author, at, kept);
  return record(ledgerOf(project), before, designOf(project), {...meta, at, ...(choice ? {choice} : {}), ...(cleared ? {reason: noted(meta.reason)} : {})})?.change ?? null;
}

/**
 * An undo or redo that would give or take back the approval, asked for by someone other than the
 * person. Approving is theirs alone (src/agent/authority.ts), and history is not a way round that.
 */
export class HumanOnlyStep extends Error {
  constructor() { super(HUMAN_ONLY_ERROR); }
}

/**
 * A step the way the screen takes it (main.ts history): the step, then the project held to what a saved
 * one must be. Returns the project to show, parsed, with its ledger.
 */
export function stepForScreen(project: Project, direction: 'undo' | 'redo', history: History, author: Author, reason?: string): {project: Project; change: Change | null} | null {
  // The design is held to what a saved project must be before anything moves; the history is the
  // save's to fit (src/workspace/library.ts upsertProject), so a header this step adds never decides.
  let shown: Project | undefined;
  const done = step(project, direction, history, author, design => { shown = parseProject(JSON.stringify(design)); }, reason);
  return done && {project: {...shown!, ...(done.project.choices ? {choices: done.project.choices} : {}), ...(done.project.kept ? {kept: done.project.kept} : {}), ...(done.project.ledger ? {ledger: done.project.ledger} : {})}, change: done.change};
}

/** A step whose design could not be saved: nothing moved, the stacks, history and ledger as they were. */
export class StepDoesNotFit extends Error {}

/**
 * Takes back the last change, or puts back the last one taken back. Returns the project to show and
 * the change it appended, or null when there is nothing to do. The project passed in is not touched;
 * its ledger and shelf carry over to the one returned. Throws a `HumanOnlyStep` when anyone but the
 * person would move the approval, a `PatchError` when the step no longer fits the project, and a
 * `StepDoesNotFit` when `check` refuses the design it would show; every way the stacks, the history
 * and the ledger are left as they were, but for the redo an untracked change already cleared.
 */
export function step(project: Project, direction: 'undo' | 'redo', history: History, author: Author, check?: (design: Project) => void, reason?: string): {project: Project; change: Change | null} | null {
  // What changed behind the ledger is recorded first, even with nothing to step, so the step is only the step.
  reconcile(project, history);
  const from = direction === 'undo' ? history.undo : history.redo;
  const entry = from[from.length - 1];
  if (!entry) return null;
  const ops = direction === 'undo' ? entry.inverse : entry.ops;
  // The person's approve, taken back or given again, is theirs. A clearing the system made with an edit is not (`end`):
  // that step goes on, and the rule below keeps whatever it would bring of an approval from anyone but the person.
  if (author.kind !== 'person' && !entry.cleared && writesApproval(ops)) throw new HumanOnlyStep();
  // The person's choosing, its reason and its taking back are theirs to undo and redo, and nobody else's.
  if (author.kind !== 'person' && entry.choice) throw new HumanOnlyStep();
  const {choices: had, kept: _kept, ...current} = designOf(project) as Project, at = nowIso();
  const next = applyPatch(current, ops);
  mendDesign(next);
  settleStarter(current, next);
  if (history.shownStarter && entry.seq <= history.shownStarter.through) placeRevealed(next, history.shownStarter.id);
  const cleared = settleApproval(next, current, author, true);
  if (check) {
    try { check(next); }
    catch (error) { throw new StepDoesNotFit(error instanceof Error ? error.message : String(error)); }
  }
  // Content that comes back never takes a mark away and never brings a choice back; only the person's own act steps the choices themselves.
  let choice = settleChoice(next, {...current, choices: had}, author, at, keptOf(had, history));
  if (entry.choice) {
    const stepped = fitKept(stepAct(next.choices, entry.choice, direction, next, history.facts, author, at), print => history.kept.get(print));
    hold(next, stepped.choices, stepped.kept);
    choice = noteOf(entry.choice.act, entry.choice.choice, entry.choice.act === 'reason' ? (direction === 'undo' ? entry.choice.before : entry.choice.after) : undefined);
  }
  const ledger = ledgerOf(project);
  const done = record(ledger, current, next, {author, source: direction, at, ...(choice ? {choice} : {}), reason: cleared ? noted(reason) : reason, ...(direction === 'undo' ? {undoes: entry.seq} : {redoes: entry.seq})});
  history.generation++;
  from.pop();
  (direction === 'undo' ? history.redo : history.undo).push(entry);
  next.ledger = ledger;
  history.last = seen(next, history);
  // A step that changes nothing (its effect was already gone) still moves the stacks, and records nothing.
  return {project: next, change: done ? done.change : null};
}
