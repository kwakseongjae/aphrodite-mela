/**
 * What a board is kept as (0.3-CH), on its library entry: 시안, the default and what every board without a kind is; 일회성,
 * which moves to the archive 30 days after its last change and is never deleted; 기록, which nobody changes, the person or
 * an agent, until a person reopens it.
 *
 * Only a person sets a kind or reopens a record: every act here asks who is acting. Nothing here reads the clock, the
 * screen or whose Mac this is, so a server keeps the same rules with the same code. View only (view-only.ts) is another
 * thing: it holds the person's own hands on one Mac and no agent. A record holds both, and answers first.
 */
import type {Author, Change} from '../ledger/types';
import type {Person} from '../choice/choice';
import type {Library, ProjectEntry} from './library';

export type BoardKind = 'draft' | 'oneoff' | 'record';
export const boardKinds: readonly BoardKind[] = ['draft', 'oneoff', 'record'];
/** The fields a kind adds to a library entry. `countFrom` is what a one-off's days are counted from: its last change, or the day it was made one or taken out of the archive. */
export type KindFields = {kind?: 'oneoff' | 'record'; kindAt?: string; kindBy?: Person; countFrom?: string; archivedAt?: string; archivedBy?: 'days'};
export const ONEOFF_DAYS = 30;
const DAY = 86_400_000;

/** A board with no kind, or one this version does not know, is a draft: nothing moves it or holds it by itself. */
export const kindOf = (entry: Pick<ProjectEntry, 'kind'> | undefined): BoardKind => entry?.kind === 'oneoff' || entry?.kind === 'record' ? entry.kind : 'draft';

export type KindRefusal = {code: 'person_only' | 'no_board' | 'unknown_kind' | 'record'; error: string; status: 400 | 403 | 404 | 409};
export const KIND_ERROR = "what a board is kept as (a draft, a one-off or a record), and reopening a record, are the person's decision, and no agent command can make them. Tell them why and let them do it.";
export const RECORD_ERROR = 'this board is a record: nobody changes it, the person or an agent, until the person reopens it. Reading it, exporting it and starting a new board from it still work. If it has to change, tell the person why and ask them to reopen it.';
export const recordRefusal = (): KindRefusal => ({code: 'record', error: RECORD_ERROR, status: 409});

/** Rows that change what belongs to a board without being an edit to its design. Moving a record between workspaces, pinning it and the person's archiving it arrange the library and leave the board as it is. */
const RECORD_ROWS: ReadonlySet<string> = new Set(['human.choice', 'outside.shelf', 'outside.image-import', 'outside.image-delete', 'outside.keep', 'outside.unkeep', 'outside.vault-write', 'outside.project-delete']);
/** Whether a record refuses this command-table row, whoever asks. Every edit is one but going to another page, which changes nothing on the board. */
export const recordHolds = (row: {id: string; grade: string} | undefined): boolean => !!row && (RECORD_ROWS.has(row.id) || (row.grade === 'edit' && row.id !== 'edit.page-switch'));

/** Sets what a board is kept as. The library given back is another one, or the refusal says why not. */
export function setKind(library: Library, id: string, kind: BoardKind, by: {author: Author; person: Person}, now: string): {library: Library} | KindRefusal {
  if (by.author.kind !== 'person' || by.author.elsewhere) return {code: 'person_only', error: KIND_ERROR, status: 403};
  if (!boardKinds.includes(kind)) return {code: 'unknown_kind', error: `a board is kept as one of: ${boardKinds.join(', ')}.`, status: 400};
  const entry = library.entries.find(e => e.project.id === id);
  if (!entry) return {code: 'no_board', error: 'that board is not in the library.', status: 404};
  if (kindOf(entry) === kind) return {library};
  const {kind: _kind, kindAt: _at, kindBy: _by, countFrom: _from, ...rest} = entry;
  return {library: put(library, entry, kind === 'draft' ? rest : {...rest, kind, kindAt: now, kindBy: {id: by.person.id, name: by.person.name}, ...(kind === 'oneoff' ? {countFrom: now} : {})})};
}
const put = (library: Library, entry: ProjectEntry, next: ProjectEntry): Library => ({version: 1, entries: library.entries.map(e => e === entry ? next : e)});

/** Into the archive or out of it. A one-off taken out has its 30 days again. */
export function setArchived(library: Library, id: string, archived: boolean, now: string): Library {
  const entry = library.entries.find(e => e.project.id === id);
  if (!entry || entry.archived === archived) return library;
  const {archivedAt: _at, archivedBy: _by, ...rest} = entry;
  return put(library, entry, archived ? {...rest, archived, archivedAt: now} : {...rest, archived, ...(kindOf(entry) === 'oneoff' ? {countFrom: now} : {})});
}

/** When the board itself last changed here: a change that moved its revision, or an act on its choice. Opening it, or going to another page, is none; nor is a change another copy made. */
export function lastChange(changes: readonly Change[] | undefined): string | undefined {
  for (let i = (changes?.length ?? 0) - 1; i >= 0; i--) { const c = changes![i]; if (!c.author.elsewhere && (c.choice || c.revision !== c.baseRevision)) return c.at; }
  return undefined;
}
const later = (a: string | undefined, b: string | undefined): string | undefined => !a || (b && Date.parse(b) > Date.parse(a)) ? b : a;
/** What a save leaves a one-off's days counted from: its newest change, never a day still to come. */
export function countedFrom(entry: ProjectEntry, now: string): KindFields {
  if (kindOf(entry) !== 'oneoff') return {};
  const changed = lastChange(entry.project.ledger?.changes), from = later(entry.countFrom, changed && Date.parse(changed) > Date.parse(now) ? now : changed);
  return from ? {countFrom: from} : {};
}
/** When a one-off moves to the archive, in milliseconds; undefined for any other board and one already there. */
export function movesAt(entry: ProjectEntry): number | undefined {
  if (kindOf(entry) !== 'oneoff' || entry.archived) return undefined;
  // A save has already brought it up to the newest change, held to the day it was saved: the history is not asked again.
  return Date.parse(entry.countFrom ?? entry.updatedAt) + ONEOFF_DAYS * DAY;
}
/** Whole days left, as a card says it: at least 1 until the move is due. */
export const daysLeft = (entry: ProjectEntry, now: string): number | undefined => { const at = movesAt(entry); return at === undefined ? undefined : Math.max(0, Math.ceil((at - Date.parse(now)) / DAY)); };
/** Moves every one-off whose days are over to the archive. `open` is a board someone has in front of them: it waits until they leave it. The same library when none is due. */
export function archiveDue(library: Library, now: string, open?: string): {library: Library; moved: string[]} {
  const moved: string[] = [], at = Date.parse(now);
  const entries = library.entries.map(e => { const due = movesAt(e); if (due === undefined || due > at || e.project.id === open) return e; moved.push(e.project.id); return {...e, archived: true, archivedAt: now, archivedBy: 'days' as const}; });
  return moved.length ? {library: {version: 1, entries}, moved} : {library, moved};
}

const date = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v));
/** The kind fields of a saved entry: one that does not hold together goes, and never makes the library unreadable. (`clearedApproval` is what an older version noted of an approval.) */
export function readKind(raw: ProjectEntry): ProjectEntry {
  const {kindAt, kindBy, countFrom, archivedAt, archivedBy, clearedApproval: _cleared, ...entry} = raw as ProjectEntry & {clearedApproval?: unknown};
  return {...entry, ...(date(kindAt) ? {kindAt} : {}), ...(kindBy && typeof kindBy.id === 'string' && kindBy.id.length <= 200 && typeof kindBy.name === 'string' && kindBy.name.length <= 100 ? {kindBy: {id: kindBy.id, name: kindBy.name}} : {}), ...(date(countFrom) ? {countFrom} : {}), ...(date(archivedAt) ? {archivedAt} : {}), ...(archivedBy === 'days' ? {archivedBy} : {})};
}
