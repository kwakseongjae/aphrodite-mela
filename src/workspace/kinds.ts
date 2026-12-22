/**
 * What a board is kept as (0.3-CH), on its library entry: 시안, the default and what every board without a kind is; 일회성,
 * which moves to the archive 30 days after its last change and is never deleted; 기록, which nobody changes, the person or
 * an agent, until a person reopens it.
 *
 * Only a person sets a kind or reopens a record: every act here asks who is acting. Nothing here reads the clock, the
 * screen or whose Mac this is, so a server keeps the same rules with the same code. View only (view-only.ts) is another
 * thing: it holds the person's own hands on one Mac and no agent. A record holds both, and answers first.
 */
import type {Author} from '../ledger/types';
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
/** Whether a record refuses this command-table row, whoever asks: every edit, and the rows above. */
export const recordHolds = (row: {id: string; grade: string} | undefined): boolean => !!row && (row.grade === 'edit' || RECORD_ROWS.has(row.id));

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

/** What a one-off's days are counted from, at `now`. A day still to come was written by a clock set ahead, and is read as now. */
const countedFrom = (entry: ProjectEntry, now: string): string => { const from = entry.countFrom ?? entry.updatedAt; return Date.parse(from) > Date.parse(now) ? now : from; };
/** The entry once its board changed (src/workspace/library.ts upsertProject): a one-off has its days again, counted from the save, so a change counts though its record was left out or its clock was set back. */
export const changedAt = (entry: ProjectEntry, now: string): ProjectEntry => kindOf(entry) === 'oneoff' ? {...entry, countFrom: now} : entry;
/** When a one-off moves to the archive, in milliseconds; undefined for any other board and one already there. */
export function movesAt(entry: ProjectEntry, now: string): number | undefined {
  return kindOf(entry) !== 'oneoff' || entry.archived ? undefined : Date.parse(countedFrom(entry, now)) + ONEOFF_DAYS * DAY;
}
/** Whole days left, as a card says it: at least 1 until the move is due. */
export const daysLeft = (entry: ProjectEntry, now: string): number | undefined => { const at = movesAt(entry, now); return at === undefined ? undefined : Math.max(0, Math.ceil((at - Date.parse(now)) / DAY)); };
/**
 * Moves every one-off whose days are over to the archive. `open` is a board someone has in front of them: it waits until they
 * leave it. A day a clock set ahead left is brought back to now, to be saved. The same library when nothing is to change.
 */
export function archiveDue(library: Library, now: string, open?: string): {library: Library; moved: string[]} {
  const moved: string[] = [], at = Date.parse(now);
  const entries = library.entries.map(e => {
    const due = movesAt(e, now);
    if (due === undefined) return e;
    if (due > at || e.project.id === open) { const from = countedFrom(e, now); return from === (e.countFrom ?? e.updatedAt) ? e : {...e, countFrom: from}; }
    moved.push(e.project.id);
    return {...e, archived: true, archivedAt: now, archivedBy: 'days' as const};
  });
  return entries.some((e, i) => e !== library.entries[i]) ? {library: {version: 1, entries}, moved} : {library, moved};
}

/**
 * This window's library with what another window made of its boards' kinds, as the store now says: a board that is a record
 * there is the record itself here, whatever this window had of it, and any other takes the kind alone. The same library when nothing differs.
 */
export function followKinds(library: Library, stored: Library): Library {
  const theirs = new Map(stored.entries.map(e => [e.project.id, e])), of = (e: ProjectEntry) => JSON.stringify([e.kind, e.kindAt, e.kindBy, e.countFrom]);
  const entries = library.entries.map(e => {
    const other = theirs.get(e.project.id);
    if (!other || (of(other) === of(e) && (kindOf(other) !== 'record' || JSON.stringify(other.project) === JSON.stringify(e.project)))) return e;
    if (kindOf(other) === 'record') return other;
    const {kind: _kind, kindAt: _at, kindBy: _by, countFrom: _from, ...rest} = e, {kind, kindAt, kindBy, countFrom} = other;
    return {...rest, ...(kind ? {kind} : {}), ...(kindAt ? {kindAt} : {}), ...(kindBy ? {kindBy} : {}), ...(countFrom ? {countFrom} : {})};
  });
  return entries.some((e, i) => e !== library.entries[i]) ? {version: 1, entries} : library;
}

const date = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v));
/** The kind fields of a saved entry: one that does not hold together goes, and never makes the library unreadable. (`clearedApproval` is what an older version noted of an approval.) */
export function readKind(raw: ProjectEntry): ProjectEntry {
  const {kindAt, kindBy, countFrom, archivedAt, archivedBy, clearedApproval: _cleared, ...entry} = raw as ProjectEntry & {clearedApproval?: unknown};
  return {...entry, ...(date(kindAt) ? {kindAt} : {}), ...(kindBy && typeof kindBy.id === 'string' && kindBy.id.length <= 200 && typeof kindBy.name === 'string' && kindBy.name.length <= 100 ? {kindBy: {id: kindBy.id, name: kindBy.name}} : {}), ...(date(countFrom) ? {countFrom} : {}), ...(date(archivedAt) ? {archivedAt} : {}), ...(archivedBy === 'days' ? {archivedBy} : {})};
}
