/**
 * The page the person chose on a board, why, and over what (0.3-CH).
 *
 * A board has at most one standing choice and keeps the earlier ones. Only a person makes, changes, gives a reason to,
 * withdraws or forgets one: every act here asks who is acting and refuses anyone else, whatever let the call that far. The state is
 * not in the patch vocabulary (src/ledger/patch.ts), so no op, patch or batch can say one, and a change recorded for
 * anyone keeps the choices the board had (src/ledger/session.ts).
 *
 * What the chosen page and the pages it was chosen over held is kept beside the choices, each text once under its hash,
 * so they open after the page is edited or deleted. Pictures and videos stay named as the page names them.
 *
 * Nothing here reads the clock, makes an id, touches the screen, supposes one person or reads a change's number: a server
 * holds a team's boards to the same rules with the same code.
 */
import {parseProject, systems, type DesignSystem, type Page, type Project} from '../model';
import type {Author} from '../ledger/types';
import {canonicalJson} from '../canonical';
import {textHash} from '../ledger/sha256';
import {isStarterPage, visiblePages} from '../editor/starter';
import {framePresets, frameWidth, type FrameLayout} from '../editor/space';
import {htmlProblem} from '../free-page';
import {localRefsIn} from '../design/local-images';
import {clip, wholeText} from '../text';

/** Who chose. Both may be empty: this app does not ask the person's name yet, and a team's server fills them. */
export type Person = {id: string; name: string};
/** Why a kept page is not there: no room for it, a file that came without it, or one it was left out of by whoever sent it (withoutOldPages). */
export type Left = 'room' | 'missing' | 'withheld';
/** A page as it was. `print` names its content in `Project.kept`; `left` says why it is not there. `width` is its frame's, to show it at, and no part of its content. */
export type KeptPage = {id: string; name: string; kind: 'html' | 'media' | 'sections'; print: string; width?: number; left?: Left};
/** The page's content changed after it was chosen: when last, and everyone who changed it, neither said in a file sent without its history (withoutHistory). Only a new choice is without it. */
export type Look = {at?: string; by: Author[]};
export type Ended = {at: string; how: 'replaced' | 'withdrawn' | 'deleted'; by: Author};
/** `over` is every page it was chosen over, itself left out: none on a board of one page. `elsewhere`: a file said so, nobody here chose it. */
export type Choice = {id: string; at: string; by: Person; page: KeptPage; over: KeptPage[]; reason?: string; look?: Look; elsewhere?: true; ended?: Ended};
/** `earlier` is newest first. */
export type Choices = {standing?: Choice; earlier: Choice[]};
export type Kept = Record<string, string>;

export const MAX_CHOICE_REASON = 200;
/** How many earlier choices a board keeps; the oldest goes when one more comes. The history still says it was made. */
export const MAX_EARLIER = 20;
/**
 * What the kept pages of one board take at most, in characters as saved. Measured on 147 pages an AI made for review
 * (2026-12-22): half are under 9,000 characters, and the thirty longest a board takes come to 3.8 million together, all kept.
 */
export const KEPT_BUDGET = 4_000_000;
const MAX_CHANGERS = 10;
const UNKNOWN: Author = {kind: 'unknown', name: 'unknown'};

export type RefusalCode = 'person_only' | 'no_page' | 'changed' | 'compared' | 'reason' | 'none' | 'not_yours' | 'used_id';
export type Refused = {ok: false; code: RefusalCode; error: string};
export const CHOICE_ERROR = "choosing a page, giving the reason and taking a choice back are the person's decision, and no agent command can make them. Tell them which pages are ready to compare and ask them to choose.";
const refused = (code: RefusalCode, error: string): Refused => ({ok: false, code, error});

/* ---------- a page's content ---------- */

/** A design system in two: what a section page is painted with, and its names, its source and what it only carries, which it is not. */
function splitSystem(system: DesignSystem) {
  const {id, name, description, source, originalMarkdown, carried, ...painted} = system;
  return {painted, said: {id, name, description, source, ...(originalMarkdown !== undefined ? {originalMarkdown} : {}), ...(carried ? {carried} : {})}};
}
type Board = Pick<Project, 'pages' | 'system' | 'contentLanguage'>;
const kindOf = (page: Page): KeptPage['kind'] => page.kind === 'html' ? 'html' : page.kind === 'media' ? 'media' : 'sections';
/**
 * What the page shows, as one text: an html page its html, a picture or a video its file, a section page its sections and
 * the design system and language they are painted with, in the shape a read keeps. Its name, its place and its size are not content.
 */
export function contentOf(board: Board, page: Page): string {
  if (page.kind === 'html') return page.html ?? '';
  if (page.kind === 'media') return canonicalJson(page.media ?? null);
  let blocks = page.blocks, system = board.system;
  try {
    const read = parseProject(JSON.stringify({version: 1, id: 'page', name: 'page', brief: '', system, pages: [{id: page.id, name: page.name, blocks}], activePageId: page.id}), 'en');
    blocks = read.pages[0].blocks; system = read.system;
  } catch { /* judged as it is */ }
  return canonicalJson({blocks, system: splitSystem(system).painted, language: board.contentLanguage ?? null});
}
export const printOf = (board: Board, page: Page): string => textHash(contentOf(board, page));
const asChosen = (board: Board, page: Page, kept: KeptPage): boolean => kindOf(page) === kept.kind && printOf(board, page) === kept.print;
/** The prints of the pages a screen shows, taken as it is drawn: a choice made on it is refused once one of them changed (choose). */
export function shownPrints(board: Board, ids: readonly string[]): Record<string, string> {
  return Object.fromEntries(board.pages.filter(p => ids.includes(p.id)).map(p => [p.id, printOf(board, p)]));
}
function sameContent(before: Board, was: Page, after: Board, now: Page): boolean {
  if (kindOf(was) !== kindOf(now)) return false;
  return now.kind === 'html' ? was.html === now.html : contentOf(before, was) === contentOf(after, now);
}

/* ---------- the person's acts ---------- */

/** `board` is the board the screen showed: a copy of one may hold the same pages, and even the same choice. */
export type Order = {board: string} & (
  /** `compared` is every page put side by side, the chosen one among them; left out, it is every page the board shows. `shown` is shownPrints of the screen, and holds every page the choice is made among: one the person did not see is never one they passed over. */
  | {act: 'choose'; page: string; compared?: readonly string[]; shown: Readonly<Record<string, string>>; reason?: string}
  /** Both name the choice the screen showed, so one made since is never the one changed. */
  | {act: 'reason'; choice: string; reason?: string}
  | {act: 'withdraw'; choice: string}
  /** One earlier choice, or every one with `choice` left out, gone from the board with the pages only it keeps: words the person will not send on. */
  | {act: 'forget'; choice?: string});
export type Actor = {author: Author; person: Person; at: string; id: string};
/** An earlier choice taken off the list, and how far from its end it was: more may have come at the front when it is put back. */
type Taken = {choice: Choice; fromEnd: number};
/** What an act did, for the undo that takes it back. `dropped` is the oldest earlier choice, which had to make room. */
export type Act =
  | {act: 'choose'; choice: Choice; over?: Choice; dropped?: Taken}
  | {act: 'reason'; choice: Choice; before?: string; after?: string}
  | {act: 'withdraw'; choice: Choice; at: string; by: Author; dropped?: Taken}
  | {act: 'forget'; choice: Choice; taken: Taken[]};
export type Decided = {ok: true; choices: Choices; texts: Kept; act: Act};

/** One line of at most MAX_CHOICE_REASON characters, undefined when there is none, or why not. */
function oneLine(raw: string | undefined): {reason?: string} | Refused {
  const reason = wholeText(raw ?? '').replace(/\s+/g, ' ').trim(), length = [...reason].length;
  if (length > MAX_CHOICE_REASON) return refused('reason', `the reason is ${length} characters; it holds at most ${MAX_CHOICE_REASON}.`);
  return reason ? {reason} : {};
}
const without = <T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> => { const copy = {...value}; for (const key of keys) delete copy[key]; return copy; };
const ended = (choice: Choice, how: Ended['how'], by: Author, at: string): Choice => ({...choice, ended: {at, how, by}});
const capped = (choices: Choices): Choices => ({...choices, earlier: choices.earlier.slice(0, MAX_EARLIER)});
const droppedOf = (earlier: Choice[]): {dropped?: Taken} => earlier.length > MAX_EARLIER ? {dropped: {choice: earlier[earlier.length - 1], fromEnd: 0}} : {};
function putBack(earlier: Choice[], taken: readonly Taken[]): Choice[] {
  const out = earlier.filter(c => !taken.some(t => t.choice.id === c.id));
  for (const t of [...taken].sort((a, b) => a.fromEnd - b.fromEnd)) out.splice(Math.max(0, out.length - t.fromEnd), 0, t.choice);
  return out;
}
const everyChoice = (choices: Choices | undefined): Choice[] => choices ? [...(choices.standing ? [choices.standing] : []), ...choices.earlier] : [];

export function decide(board: Project, order: Order, actor: Actor): Decided | Refused {
  if (actor.author.kind !== 'person' || actor.author.elsewhere) return refused('person_only', CHOICE_ERROR);
  if (order.board !== board.id) return refused('changed', 'that was another board. Look at this one, then choose.');
  const now: Choices = board.choices ?? {earlier: []}, by: Person = {id: actor.person.id, name: clip(wholeText(actor.person.name), 100)};
  if (order.act === 'choose') {
    const line = oneLine(order.reason);
    if ('ok' in line) return line;
    if (everyChoice(now).some(c => c.id === actor.id)) return refused('used_id', 'a choice has an id of its own, never one used before.');
    const on = visiblePages(board), page = on.find(p => p.id === order.page);
    if (!page) return refused('no_page', 'the page to choose is not on the board.');
    const asked = order.compared ? [...new Set(order.compared)] : on.map(p => p.id);
    if (asked.some(id => !on.some(p => p.id === id))) return refused('no_page', 'a page that was compared is not on the board.');
    if (!asked.includes(page.id) || (asked.length < 2 && on.length > 1)) return refused('compared', 'a choice is made among two or more pages, the chosen one with them.');
    const texts: Kept = {}, keep = (p: Page): KeptPage => { const text = contentOf(board, p), print = textHash(text), frame = board.space?.frames[p.id]; texts[print] = text; return {id: p.id, name: wholeText(p.name), kind: kindOf(p), print, ...(frame ? {width: frameWidth(frame)} : {})}; };
    const kept = keep(page), over = on.filter(p => p.id !== page.id && asked.includes(p.id)).map(keep);
    for (const p of [kept, ...over]) if (order.shown[p.id] !== p.print) return refused('changed', 'the pages changed since they were shown. Look at them again, then choose.');
    const choice: Choice = {id: actor.id, at: actor.at, by, page: kept, over, ...line};
    const earlier = [...(now.standing ? [ended(now.standing, 'replaced', actor.author, actor.at)] : []), ...now.earlier];
    return {ok: true, texts, choices: capped({standing: choice, earlier}), act: {act: 'choose', choice, ...(now.standing ? {over: now.standing} : {}), ...droppedOf(earlier)}};
  }
  if (order.act === 'forget') {
    const taken = now.earlier.flatMap((c, i): Taken[] => order.choice === undefined || c.id === order.choice ? [{choice: c, fromEnd: now.earlier.length - 1 - i}] : []);
    if (!taken.length) return refused('none', 'that is not one of the earlier choices this board has now.');
    return {ok: true, texts: {}, choices: {...now, earlier: now.earlier.filter(c => !taken.some(t => t.choice.id === c.id))}, act: {act: 'forget', choice: taken[0].choice, taken}};
  }
  const standing = now.standing;
  if (!standing || standing.id !== order.choice) return refused('none', 'that is not the choice this board has now.');
  if (order.act === 'withdraw') {
    const earlier = [ended(standing, 'withdrawn', actor.author, actor.at), ...now.earlier];
    return {ok: true, texts: {}, choices: capped({earlier}), act: {act: 'withdraw', choice: standing, at: actor.at, by: actor.author, ...droppedOf(earlier)}};
  }
  // The reason stands under the name of who chose, so only they write it, and nobody here writes one a file brought.
  if (standing.elsewhere || standing.by.id !== by.id || standing.by.name !== by.name) return refused('not_yours', 'only the person who chose writes the reason. Choose the page again to give your own.');
  const line = oneLine(order.reason);
  if ('ok' in line) return line;
  const next: Choice = {...without(standing, 'reason'), ...line};
  return {ok: true, texts: {}, choices: {...now, standing: next}, act: {act: 'reason', choice: next, ...(standing.reason !== undefined ? {before: standing.reason} : {}), ...(line.reason !== undefined ? {after: line.reason} : {})}};
}

/* ---------- what everything else does to a choice ---------- */

const sameAuthor = (a: Author, b: Author) => a.kind === b.kind && a.name === b.name && !!a.elsewhere === !!b.elsewhere;
function looked<T extends {look?: Look}>(choice: T, by: Author, at: string): T & {look: Look} {
  const list = (choice.look?.by ?? []).filter(a => !sameAuthor(a, by));
  return {...choice, look: {at, by: [...list, by].slice(-MAX_CHANGERS)}};
}
/**
 * Where a change by `author` leaves the choices `before` had, whatever the change wrote there: a chosen page whose content
 * is another needs another look, and says who changed it; one that is gone leaves no standing choice. Nothing else moves
 * them, and nothing here ever takes a mark away or puts a choice back. The same object when nothing moved.
 */
export function settle(choices: Choices | undefined, before: Board, after: Board, author: Author, at: string): Choices | undefined {
  const standing = choices?.standing;
  if (!choices || !standing) return choices;
  const now = after.pages.find(p => p.id === standing.page.id), was = before.pages.find(p => p.id === standing.page.id);
  if (!now) return capped({earlier: [ended(standing, 'deleted', author, at), ...choices.earlier]});
  if (was && sameContent(before, was, after, now)) return choices;
  return {...choices, standing: looked(standing, author, at)};
}

/** Whether this choice shows the image library's picture `id`: on the page chosen or one it was chosen over, as they are now, or as they are kept. */
function shows(board: Pick<Project, 'pages' | 'kept'>, choice: Choice, id: string): boolean {
  const all = [choice.page, ...choice.over], ids = new Set(all.map(p => p.id));
  return localRefsIn({pages: board.pages.filter(p => ids.has(p.id)), kept: Object.fromEntries(all.flatMap(p => board.kept?.[p.print] !== undefined ? [[p.print, board.kept[p.print]]] : []))}).includes(id);
}
/** The board with the pages its choices let go of to make room, `gone`, beside those it keeps: an undo brings them back (src/workspace/library.ts bringBack), with their pictures. */
function remembered<T extends Pick<Project, 'kept' | 'choices'>>(board: T, gone: Kept | undefined): T {
  if (!gone) return board;
  const named = new Set(everyChoice(board.choices).flatMap(c => [c.page, ...c.over].map(p => p.print)));
  return {...board, kept: {...Object.fromEntries(Object.entries(gone).filter(([print]) => named.has(print))), ...board.kept}};
}
/** Whether deleting that picture would empty what the person chose among: no agent may (main.ts). */
export const choiceShows = (board: Pick<Project, 'pages' | 'kept' | 'choices'>, id: string, gone?: Kept): boolean => (!!board.choices?.standing && shows(board, board.choices.standing, id)) || localRefsIn({pages: [], kept: remembered(board, gone).kept}).includes(id);
/** The choices once that picture was deleted, by `author`: each that shows it needs another look. The same object when none does. */
export function pictureGone(given: Pick<Project, 'pages' | 'kept' | 'choices'>, id: string, author: Author, at: string, gone?: Kept): Choices | undefined {
  const board = remembered(given, gone), had = given.choices;
  if (!had || !everyChoice(had).some(c => shows(board, c, id))) return had;
  const mark = (c: Choice) => shows(board, c, id) ? looked(c, author, at) : c;
  return {...(had.standing ? {standing: mark(had.standing)} : {}), earlier: had.earlier.map(mark)};
}

/** What is true of each choice seen, by its id: the page it chose, who changed that page, and that it was deleted. An undo takes none of it back but the deletion, when it is the person's own (takeBackDeletion). */
export type Facts = Map<string, {page: string; look?: Look; gone?: Ended}>;
export function noteFacts(facts: Facts, choices: Choices | undefined): void {
  for (const c of everyChoice(choices)) facts.set(c.id, {...facts.get(c.id), page: c.page.id, ...(c.look ? {look: c.look} : {}), ...(c.ended?.how === 'deleted' ? {gone: c.ended} : {})});
}
/** A change to the page of a choice that does not stand (settle watches the one that does): the undo that would bring that choice back finds it needs another look. */
export function noteTouched(facts: Facts, standing: string | undefined, before: Board, after: Board, author: Author, at: string): void {
  const same = new Map<string, boolean>();
  for (const [id, fact] of facts) {
    const was = id === standing ? undefined : before.pages.find(p => p.id === fact.page), now = after.pages.find(p => p.id === fact.page);
    if (!was) continue;
    if (!same.has(fact.page)) same.set(fact.page, !!now && sameContent(before, was, after, now));
    if (!same.get(fact.page)) facts.set(id, {...fact, look: looked(fact, author, at).look});
  }
}
/** The person's own deletion of the chosen page, for the undo that takes it back: the page as it was deleted, and what the list let go of. */
export type Deletion = {id: string; print: string; dropped?: Taken};
export function deletionOf(before: Board & Pick<Project, 'choices'>): Deletion | undefined {
  const c = before.choices?.standing, page = c && before.pages.find(p => p.id === c.page.id);
  return c && page && {id: c.id, print: printOf(before, page), ...(before.choices!.earlier.length >= MAX_EARLIER ? {dropped: {choice: before.choices!.earlier[MAX_EARLIER - 1], fromEnd: 0}} : {})};
}
/** The choices once the person took their own deletion back: the choice stands as it did, when the page is what it was. The same object when it does not. */
export function takeBackDeletion(choices: Choices | undefined, own: Deletion, board: Board, facts: Facts): Choices | undefined {
  const held = choices?.earlier.find(c => c.id === own.id), page = held && board.pages.find(p => p.id === held.page.id);
  if (!choices || choices.standing || !held || held.ended?.how !== 'deleted' || !page || printOf(board, page) !== own.print) return choices;
  facts.set(held.id, without(facts.get(held.id) ?? {page: page.id}, 'gone') as {page: string});
  const earlier = choices.earlier.filter(c => c !== held);
  return {standing: without(held, 'ended'), earlier: own.dropped ? putBack(earlier, [own.dropped]) : earlier};
}
/** The choices with `choice` standing again, as far as what happened to its page since allows. */
function standAgain(choice: Choice, earlier: Choice[], board: Board, facts: Facts, author: Author, at: string): Choices {
  const fact = facts.get(choice.id), page = board.pages.find(p => p.id === choice.page.id);
  let back: Choice = {...without(choice, 'ended'), ...(fact?.look ? {look: fact.look} : {})};
  if (fact?.gone || !page) return capped({earlier: [{...back, ended: fact?.gone ?? {at, how: 'deleted', by: author}}, ...earlier]});
  if (!back.look && !asChosen(board, page, back.page)) back = looked(back, UNKNOWN, at);
  return {standing: back, earlier};
}
/** The person's own act taken back or done again (src/ledger/session.ts step asks who it is). */
export function stepAct(choices: Choices | undefined, act: Act, direction: 'undo' | 'redo', board: Board, facts: Facts, author: Author, at: string): Choices {
  const now: Choices = choices ?? {earlier: []};
  if (act.act === 'forget') return {...now, earlier: direction === 'undo' ? putBack(now.earlier, act.taken) : now.earlier.filter(c => !act.taken.some(t => t.choice.id === c.id))};
  const next = stepOne(now, act, direction, board, facts, author, at);
  return capped(direction === 'undo' && act.act !== 'reason' && act.dropped ? {...next, earlier: putBack(next.earlier, [act.dropped])} : next);
}
function stepOne(now: Choices, act: Exclude<Act, {act: 'forget'}>, direction: 'undo' | 'redo', board: Board, facts: Facts, author: Author, at: string): Choices {
  const id = act.choice.id, others = now.earlier.filter(c => c.id !== id);
  const held = everyChoice(now).find(c => c.id === id);
  if (act.act === 'reason') {
    const reason = direction === 'undo' ? act.before : act.after;
    const put = (c: Choice): Choice => c.id === id ? {...without(c, 'reason'), ...(reason !== undefined ? {reason} : {})} : c;
    return {...(now.standing ? {standing: put(now.standing)} : {}), earlier: now.earlier.map(put)};
  }
  const standing = now.standing && now.standing.id !== id ? now.standing : undefined;
  if (act.act === 'withdraw') {
    if (direction === 'redo') return {...(standing ? {standing} : {}), earlier: held && !held.ended ? [ended(held, 'withdrawn', act.by, act.at), ...others] : now.earlier};
    return held?.ended?.how === 'withdrawn' && !standing ? standAgain(held, others, board, facts, author, at) : now;
  }
  if (direction === 'redo') return standAgain(act.choice, [...(standing ? [ended(standing, 'replaced', author, act.choice.at)] : []), ...others], board, facts, author, at);
  const over = act.over, was = over && others.find(c => c.id === over.id);
  if (!over || standing || (was && was.ended?.how !== 'replaced')) return {...(standing ? {standing} : {}), earlier: others};
  return standAgain(was ?? over, others.filter(c => c.id !== over.id), board, facts, author, at);
}

/* ---------- the kept texts ---------- */

/** What a text takes in the saved board, with its name. */
const roomOf = (print: string, text: string) => print.length + 6 + JSON.stringify(text).length;
export const keptSize = (kept: Kept | undefined): number => kept ? Object.entries(kept).reduce((n, [print, text]) => n + roomOf(print, text), 0) : 0;
/**
 * The choices with as much of their pages as `room` takes, each text once: the standing choice's page first, then what it
 * was chosen over, then the earlier choices, newest first. A page with no room says so in the choice (`left`); its name
 * and the choice stay. A text there is room for again, still in `texts`, comes back.
 */
export function fitKept(choices: Choices, texts: (print: string) => string | undefined, room = KEPT_BUDGET): {choices: Choices; kept?: Kept} {
  const kept: Kept = {}, no = new Set<string>();
  let used = 0;
  const fit = (page: KeptPage): KeptPage => {
    const bare = without(page, 'left') as KeptPage;
    if (page.print in kept) return bare;
    if (no.has(page.print)) return {...bare, left: 'room'};
    const text = texts(page.print);
    if (text === undefined) return {...bare, left: page.left ?? 'missing'};
    const takes = roomOf(page.print, text);
    if (used + takes > Math.min(room, KEPT_BUDGET)) { no.add(page.print); return {...bare, left: 'room'}; }
    used += takes; kept[page.print] = text;
    return bare;
  };
  const all = (c: Choice): Choice => ({...c, page: fit(c.page), over: c.over.map(fit)});
  const standing = choices.standing && all(choices.standing), earlier = choices.earlier.map(all);
  return {choices: {...(standing ? {standing} : {}), earlier}, ...(Object.keys(kept).length ? {kept} : {})};
}
/** The choices once `ids` gave up the pages only they keep, to make room elsewhere (src/workspace/library.ts makeRoom): each says so (`left`), and `freed` is what went. */
export function giveWay(choices: Choices, kept: Kept, ids: ReadonlySet<string>): {choices: Choices; kept?: Kept; freed: Kept} {
  const stay = new Set(everyChoice(choices).filter(c => !ids.has(c.id)).flatMap(c => [c.page, ...c.over].flatMap(p => p.left ? [] : [p.print])));
  const freed = Object.fromEntries(Object.entries(kept).filter(([print]) => !stay.has(print)));
  const bare = (p: KeptPage): KeptPage => p.left || stay.has(p.print) ? p : {...p, left: 'room'}, all = (c: Choice): Choice => ({...c, page: bare(c.page), over: c.over.map(bare)});
  const rest = Object.fromEntries(Object.entries(kept).filter(([print]) => stay.has(print)));
  return {choices: {...(choices.standing ? {standing: all(choices.standing)} : {}), earlier: choices.earlier.map(all)}, ...(Object.keys(rest).length ? {kept: rest} : {}), freed};
}
/** Puts choices and their texts on a board, in place, leaving no empty field. */
export function hold(board: Project, choices: Choices | undefined, kept: Kept | undefined): void {
  if (choices && (choices.standing || choices.earlier.length)) board.choices = choices; else delete board.choices;
  if (board.choices && kept) board.kept = kept; else delete board.kept;
}
/**
 * The board as it goes out without its history: the choice that stands, with its reason, its time and who chose, and the
 * pages it was made over. The earlier choices and the pages only they keep stay here, with who changed the chosen page and
 * when, and with the fact that the board was once approved.
 */
export function withoutHistory(board: Project): Project {
  const {ledger: _ledger, approvedBefore: _approved, choices, kept, ...rest} = board, standing = choices?.standing;
  if (!standing) return rest;
  const fit = fitKept({standing: standing.look ? {...standing, look: {by: []}} : standing, earlier: []}, print => kept?.[print]);
  const out: Project = rest;
  hold(out, fit.choices, fit.kept);
  return out;
}
/** The kept texts, by print, that no page on the board shows now: as a page was before it was deleted or edited. */
function oldPrints(board: Project): Set<string> {
  const now = new Map(board.pages.map(p => [p.id, p])), prints = new Map<string, string>(), old = new Set<string>(), shown = new Set<string>();
  for (const c of everyChoice(board.choices)) for (const p of [c.page, ...c.over]) {
    if (board.kept?.[p.print] === undefined) continue;
    const page = now.get(p.id);
    if (page && !prints.has(p.id)) prints.set(p.id, printOf(board, page));
    (page && kindOf(page) === p.kind && prints.get(p.id) === p.print ? shown : old).add(p.print);
  }
  return new Set([...old].filter(print => !shown.has(print)));
}
/** How many pages go out with the board as they were before they were deleted or edited, kept by the choices it carries: an export says so. */
export function oldPagesKept(board: Project): number {
  const old = oldPrints(board);
  return new Set(everyChoice(board.choices).flatMap(c => [c.page, ...c.over]).filter(p => old.has(p.print)).map(p => p.id)).size;
}
/** The board with none of them: whoever corrected a page does not expect its old words to leave. The choices stay, their reasons too, and each such page says it was left out. */
export function withoutOldPages(board: Project): Project {
  const old = oldPrints(board);
  if (!old.size) return board;
  const bare = (p: KeptPage): KeptPage => old.has(p.print) ? {...p, left: 'withheld'} : p, all = (c: Choice): Choice => ({...c, page: bare(c.page), over: c.over.map(bare)});
  const {standing, earlier} = board.choices!, out = {...board}, texts = Object.fromEntries(Object.entries(board.kept!).filter(([print]) => !old.has(print)));
  hold(out, {...(standing ? {standing: all(standing)} : {}), earlier: earlier.map(all)}, Object.keys(texts).length ? texts : undefined);
  return out;
}
/** The board with every page a choice names called what it is called now, and `deleted` when it is gone: what it was called goes with how it looked. */
export function tellPresentNames(board: Project, deleted: string): Project {
  if (!board.choices) return board;
  const now = new Map(board.pages.map(p => [p.id, p.name])), told = (p: KeptPage): KeptPage => ({...p, name: now.get(p.id) ?? deleted}), all = (c: Choice): Choice => ({...c, page: told(c.page), over: c.over.map(told)}), {standing, earlier} = board.choices;
  return {...board, choices: {...(standing ? {standing: all(standing)} : {}), earlier: earlier.map(all)}};
}
/** The board with nothing of what was chosen on it, why, or over what. */
export function withoutChoices(board: Project): Project { const {choices: _choices, kept: _kept, ...rest} = board; return rest; }
/** A page as it was when it was chosen or passed over, on a board of its own to draw it on, or why it cannot be shown. */
export function openKept(board: Project, page: KeptPage): {board: Project; page: Page} | {left: Left} {
  const text = board.kept?.[page.print];
  if (text === undefined) return {left: page.left ?? 'missing'};
  // Shown only as what it says it is: a text that is no longer its hash is not the page as it was.
  if (textHash(text) !== page.print) return {left: 'missing'};
  const shown = readKept(page, text);
  if (!shown) return {left: 'missing'};
  const {choices: _choices, kept: _kept, ledger: _ledger, space: _space, starter: _starter, contentLanguage: _language, ...rest} = board;
  // What it is painted with is what it was painted with, a value it did not have left unset: only the system's names are the board's of today.
  return {page: shown.page, board: {...rest, ...(shown.painted ? {system: {...splitSystem(board.system).said, ...shown.painted}} : {}), ...(shown.language ? {contentLanguage: shown.language} : {}), ...(page.width ? {space: {frames: {[page.id]: frameOf(page.width)}}} : {}), pages: [shown.page], activePageId: shown.page.id}};
}
function frameOf(width: number): FrameLayout {
  const preset = framePresets.find(p => p.id !== 'custom' && p.width === width);
  return {x: 0, y: 0, ...(preset ? {preset: preset.id} : {preset: 'custom', width})};
}
function readKept(kept: KeptPage, text: string): {page: Page; painted?: ReturnType<typeof splitSystem>['painted']; language?: 'ko' | 'en'} | undefined {
  try {
    const base = {id: kept.id, name: kept.name, blocks: []};
    if (kept.kind === 'html') return htmlProblem(text) ? undefined : {page: {...base, kind: 'html', html: text}};
    const value = JSON.parse(text) as {blocks?: Page['blocks']; system?: DesignSystem; language?: 'ko' | 'en' | null};
    const page: Page = kept.kind === 'media' ? {...base, kind: 'media', media: value as unknown as Page['media']} : {...base, blocks: value.blocks!};
    const system = kept.kind === 'media' ? systems[0] : {id: 'kept', name: 'kept', description: '', source: '', ...value.system};
    // Held to what a board's own page must be, in the shape a read keeps.
    const read = parseProject(JSON.stringify({version: 1, id: 'kept', name: 'kept', brief: '', system, pages: [page], activePageId: page.id, ...(kept.kind === 'sections' && value.language ? {contentLanguage: value.language} : {})}), 'en');
    return kept.kind === 'media' ? {page: read.pages[0]} : {page: read.pages[0], painted: splitSystem(read.system).painted, ...(read.contentLanguage ? {language: read.contentLanguage} : {})};
  } catch { return undefined; }
}

/* ---------- reading ---------- */

const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const ID = /^[a-zA-Z0-9_-]{1,200}$/, PRINT = /^[0-9a-f]{64}$/;
const when = (v: unknown): v is string => text(v, 40) && Number.isFinite(Date.parse(v));
function readAuthor(v: unknown): Author | undefined {
  const a = v as Author | undefined;
  return a && ['person', 'agent', 'unknown'].includes(a.kind) && text(a.name, 100) ? {kind: a.kind, name: a.name, ...(a.elsewhere === true ? {elsewhere: true as const} : {})} : undefined;
}
function readPage(v: unknown): KeptPage | undefined {
  const p = v as KeptPage | undefined;
  if (!p || typeof p !== 'object' || !text(p.id, 200) || !ID.test(p.id) || !text(p.name, 100) || !['html', 'media', 'sections'].includes(p.kind) || !text(p.print, 64) || !PRINT.test(p.print)) return undefined;
  return {id: p.id, name: p.name, kind: p.kind, print: p.print, ...(Number.isInteger(p.width) && p.width! >= 240 && p.width! <= 3200 ? {width: p.width} : {}), ...(p.left === 'room' || p.left === 'missing' || p.left === 'withheld' ? {left: p.left} : {})};
}
function readChoice(v: unknown): Choice | undefined {
  const c = v as Choice | undefined;
  if (!c || typeof c !== 'object' || !text(c.id, 200) || !ID.test(c.id) || !when(c.at) || !c.by || !text(c.by.id, 200) || !text(c.by.name, 100) || !Array.isArray(c.over) || c.over.length > 100) return undefined;
  const page = readPage(c.page), over = c.over.map(readPage);
  if (!page || over.some(p => !p)) return undefined;
  const line = c.reason === undefined ? {} : typeof c.reason === 'string' ? oneLine(c.reason) : undefined;
  if (!line || 'ok' in line) return undefined;
  let look: Look | undefined, end: Ended | undefined;
  if (c.look !== undefined) { const by = Array.isArray(c.look?.by) ? c.look.by.map(readAuthor) : []; if (!c.look || (c.look.at !== undefined && !when(c.look.at)) || by.length > MAX_CHANGERS || by.some(a => !a)) return undefined; look = {...(c.look.at ? {at: c.look.at} : {}), by: by as Author[]}; }
  if (c.ended !== undefined) { const by = readAuthor(c.ended?.by); if (!by || !when(c.ended.at) || !['replaced', 'withdrawn', 'deleted'].includes(c.ended.how)) return undefined; end = {at: c.ended.at, how: c.ended.how, by}; }
  return {id: c.id, at: c.at, by: {id: c.by.id, name: c.by.name}, page, over: over as KeptPage[], ...line, ...(look ? {look} : {}), ...(c.elsewhere === true ? {elsewhere: true as const} : {}), ...(end ? {ended: end} : {})};
}
/**
 * Reads saved choices. One that does not hold together is dropped, never a reason to refuse the board, and a text nothing
 * names goes. Whether the texts and the chosen page are what the choice says is asked where a board comes in (vouch).
 */
export function readChoices(rawChoices: unknown, rawKept: unknown): {choices?: Choices; kept?: Kept} {
  const raw = rawChoices as {standing?: unknown; earlier?: unknown} | undefined;
  if (!raw || typeof raw !== 'object') return {};
  const seen = new Set<string>(), once = (c: Choice | undefined): c is Choice => !!c && !seen.has(c.id) && !!seen.add(c.id);
  const first = readChoice(raw.standing), standing = first && !first.ended && once(first) ? first : undefined;
  const earlier = (Array.isArray(raw.earlier) ? raw.earlier.slice(0, MAX_EARLIER) : []).map(readChoice).filter(once).filter(c => c.ended);
  if (!standing && !earlier.length) return {};
  const texts = (rawKept && typeof rawKept === 'object' ? rawKept : {}) as Record<string, unknown>;
  return fitKept({...(standing ? {standing} : {}), earlier}, print => Object.hasOwn(texts, print) && typeof texts[print] === 'string' ? texts[print] as string : undefined);
}
/**
 * Holds a board's choices to the board as it comes in, in place: a chosen page that is gone or is not what was chosen says
 * so. From a file, every choice is marked as another copy's, whoever it names (nobody here chose it), and each kept text
 * must be what its hash and its kind say or is left out.
 */
export function vouch(board: Project, at: string, from: 'library' | 'file' = 'library'): void {
  if (!board.choices) return;
  let choices = board.choices, kept = board.kept;
  if (from === 'file') {
    const away = (a: Author): Author => ({...a, elsewhere: true}), good = new Set<string>();
    for (const c of everyChoice(choices)) for (const p of [c.page, ...c.over]) { const t = kept?.[p.print]; if (t !== undefined && !good.has(p.print) && textHash(t) === p.print && readKept(p, t)) good.add(p.print); }
    const mark = (c: Choice): Choice => ({...c, elsewhere: true, ...(c.look ? {look: {...c.look, by: c.look.by.map(away)}} : {}), ...(c.ended ? {ended: {...c.ended, by: away(c.ended.by)}} : {})});
    const texts = kept;
    ({choices, kept} = fitKept({...(choices.standing ? {standing: mark(choices.standing)} : {}), earlier: choices.earlier.map(mark)}, print => good.has(print) ? texts![print] : undefined));
  }
  const standing = choices.standing, page = standing && board.pages.find(p => p.id === standing.page.id);
  if (standing && !page) choices = capped({earlier: [ended(standing, 'deleted', UNKNOWN, at), ...choices.earlier]});
  else if (standing && page && !standing.look && (isStarterPage(board, page) || !asChosen(board, page, standing.page))) choices = {...choices, standing: looked(standing, UNKNOWN, at)};
  hold(board, choices, kept);
}

/* ---------- what is said of it ---------- */

export type ChoiceStatus = 'none' | 'chosen' | 'needs_look' | 'chosen_elsewhere';
export function choiceStatus(board: Pick<Project, 'choices'>): ChoiceStatus {
  const c = board.choices?.standing;
  return !c ? 'none' : c.look ? 'needs_look' : c.elsewhere ? 'chosen_elsewhere' : 'chosen';
}
