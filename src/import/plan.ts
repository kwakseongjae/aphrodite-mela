// A preview owns a private snapshot. Its serializable description is all the screen needs to draw.
// Only the original plan object can be applied, once. A preview never publishes media or a board.
import {runBatch} from '../agent/apply';
import {PERSON, refusal, sourceFor, type Dispatch} from '../agent/dispatch';
import {carriedNow} from '../board-file';
import {newBoard, placeFrame, visiblePages} from '../editor/starter';
import {INLINE_MEDIA, type StoredMedia} from '../free-page';
import {changeAside} from '../ledger/session';
import {agentRevision, MAX_PAGES, type Project} from '../model';
import {clip, wholeText} from '../text';
import {libraryRefusal, upsertProject, type Library} from '../workspace/library';
import {IMPORT_HTML, prepare, type GrantedFiles, type ImportTarget, type Issue, type PreparedDocument} from './html';
import {MAX_TEXT_BYTES} from './document';
import {copyBudget, ImportFiles, MAX_DIAGNOSTICS, MAX_DOCUMENTS, ReadBudget, treePath, readCode, References, type NetworkReference} from './references';

export type ProjectFolder = Pick<GrantedFiles, 'names' | 'read'> & {
  name: string; directory?: string; issues: Issue[]; overflow: number; loose?: boolean; unlisted?: Record<string, number>;
  inspect(name: string, limit: number): Promise<StoredMedia>;
  publish(hashes: string[]): Promise<void>;
  check(): Promise<void>;
};
export type ProjectSelection = {folders: ProjectFolder[]; issues: Issue[];};
export type PlanTarget = Omit<ImportTarget, 'storage'> & {
  storage(): ReturnType<ImportTarget['storage']> & {workspaceId: string;};
  /** Atomically install the whole entry or reject before installation. An asynchronous store acknowledges the write. */
  saveNew(update: (latest: Library) => Library, dispatch: Dispatch, row: 'outside.project-new'): void | Promise<void>;
};
export type Files = {count: number; bytes: number; names: string[];};
export type PageDescription = {
  file: string; folder: string; name: string; title: string | null; bytes: number; width: number;
  remote: number; network: References['network']; networkReferences: NetworkReference[]; files: Files;
};
export type Destination = 'current' | 'new';
export type BoardDescription = {
  id: string; name: string; destination: Destination; base_revision: string;
  pages: PageDescription[]; files: Files; code?: string;
};
export type PlanIssue = Issue & {folder?: string; document?: string; fileKind?: string;};
export type PlanFolder = {name: string; directory?: string; loose?: boolean; pages: number; boardIds: string[];};
export type PlanOptions = {via?: 'pick' | 'drop' | 'open'; at?: string;};
export type HtmlPlan = {
  boards: BoardDescription[]; folders: PlanFolder[]; issues: PlanIssue[]; omitted: number; omittedByCode: Record<string, number>;
  limits: string[]; splits: {folder: string; first: number; remaining: number;}[];
};
type Candidate = {doc: PreparedDocument; source: ProjectFolder; store: ImportFiles; refs: References; networkReferences: NetworkReference[];};
type PreparedBoard = {base: Project; next?: Project; resources: {source: ProjectFolder; hashes: string[];}[]; view: BoardDescription;};
type Pending = {boards: PreparedBoard[]; workspaceId: string;};
const pending = new WeakMap<HtmlPlan, Pending>();

function filesOf(docs: Candidate[]): Files {
  const sizes = new Map<string, number>(), names = new Set<string>();
  for (const {doc} of docs) {
    for (const [sha, bytes] of doc.files) sizes.set(sha, bytes);
    for (const name of doc.names) names.add(name);
  }
  return {names: [...names].sort(), count: sizes.size, bytes: [...sizes.values()].reduce((a, b) => a + b, 0)};
}

function availableName(raw: string, used: Set<string>) {
  const base = clip(wholeText(raw.trim()) || 'Untitled board', 100);
  let name = base, number = 2;
  while (used.has(name)) {
    const suffix = ' (' + number++ + ')';
    name = clip(base, 100 - suffix.length) + suffix;
  }
  used.add(name);
  return name;
}

function deepFreeze<T extends object>(obj: T): T {
  for (const child of Object.values(obj)) if (child && typeof child === 'object') deepFreeze(child);
  return Object.freeze(obj);
}

function build(base: Project, docs: Candidate[], view: BoardDescription, origin?: PlanOptions): Project {
  const ops = docs.map(({doc}, i) => ({op: 'html_page' as const, name: view.pages[i].name, html: doc.html, width: doc.width}));
  let input = base;
  if (view.destination === 'new') {
    // Give the first real page the starter's slot, including on a full thirty-page board.
    const first = ops.shift()!, id = base.pages[0].id;
    const frame = placeFrame(base, first.width === undefined ? 'desktop' : 'custom', first.width);
    input = {...base, starter: undefined, pages: [{id, name: first.name, html: first.html, kind: 'html', blocks: []}], space: {frames: {[id]: frame}}};
  }
  const batch = runBatch(input, {ops}, '');
  if (!batch.ok) throw batch.code ?? 'invalid_project';
  const landed = batch.project.pages.slice(-docs.length);
  docs.forEach(({source}, i) => {
    const p = view.pages[i];
    landed[i].importOrigin = {
      file: p.file,
      ...(!source.loose && source.name ? {folder: source.name} : {}),
      ...(origin?.via ? {via: origin.via} : {}),
      ...(origin?.at ? {at: origin.at} : {}),
      ...(p.files.names.length ? {files: [...p.files.names]} : {}),
    };
  });
  return batch.project;
}

function checkFit(library: Library, limit: ReturnType<ImportTarget['storage']>['limit'], board: PreparedBoard, workspaceId: string, nameOverride?: string) {
  const targetName = nameOverride ?? board.view.name;
  if (board.view.destination === 'new') {
    if (library.entries.length >= 200) throw 'library_limit';
    if (library.entries.some(e => e.project.name === targetName || e.project.id === board.view.id)) throw 'name_changed';
  }
  const candidate = nameOverride && board.next ? {...board.next, name: targetName} : board.next!;
  if (libraryRefusal(library, board.view.destination === 'new' ? undefined : board.base, candidate, limit, undefined, workspaceId)) throw 'library_limit';
}

function planCode(e: unknown) {
  return typeof e === 'string' && ['library_limit', 'design_limit', 'invalid_project', 'board_changed', 'stale_revision', 'name_changed', 'workspace_changed', 'commit_refused', 'folder_limit'].includes(e) ? e : readCode(e);
}

/** Loose DOM File objects carry only their own bytes. Never infer a parent from their names. */
function fromFiles(files: readonly File[]): ProjectSelection {
  const folders: ProjectFolder[] = [], issues: Issue[] = [];
  for (const file of files) {
    if (file.name.startsWith('.') || /[\\/\0]/.test(file.name)) {
      issues.push({name: file.name, code: file.name.startsWith('.') ? 'hidden' : 'invalid_name'});
      continue;
    }
    folders.push({
      name: file.name.replace(/\.html?$/i, ''), names: [file.name], loose: true, issues: [], overflow: 0,
      read: async (name, kind, limit) => {
        if (kind !== 'document' || name !== file.name) throw 'no_folder';
        if (file.size > MAX_TEXT_BYTES) throw 'too_large';
        if (file.size > limit) throw 'read_limit';
        return new Uint8Array(await file.arrayBuffer());
      },
      inspect: async () => {throw 'no_folder';}, publish: async () => {throw 'no_folder';}, check: async () => {},
    });
  }
  return {folders, issues};
}

/** Call inside the drop event. An OS project drop needs picker-grade discovery, including
 * entries WebKit may omit. Ask for one fresh pick before reading any member of the drop. */
export function describeHtmlDrop(transfer: DataTransfer): ProjectSelection | null {
  if (!transfer.types.includes('Files')) return null;
  // Inspect kinds only. Even a directory named "page.html" can have an item of kind "file".
  for (const item of transfer.items) {
    if (item.kind !== 'file') continue;
    try {
      const entry = item.webkitGetAsEntry?.();
      if (entry?.isDirectory) return {folders: [], issues: [{name: entry.name, code: 'folder_picker_required'}]};
    } catch { /* A protected or unreadable item takes the same whole-selection fallback. */ }
  }
  return {folders: [], issues: [{name: '', code: 'project_picker_required'}]};
}

/**
 * One "폴더" row (0.3-L2a fix 1 D1): a picked folder is a folder of projects (a board per inner folder, its own
 * top-level pages a board of their own) when an inner folder holds pages, and one board when none does.
 * Takes a selection picked a folder deeper.
 */
export function folderOrProjects(selection: ProjectSelection): ProjectSelection {
  const [root, ...inner] = selection.folders;
  if (!root || inner.some(folder => folder.names.length)) return selection;
  return {folders: [root], issues: selection.issues};
}

/** The selection is made by the panel or delivered by the OS. Only relative display names leave here. */
export async function planHtmlImport(input: ProjectSelection | File | readonly File[], destination: Destination, target: PlanTarget, options: PlanOptions = {}): Promise<HtmlPlan> {
  const selection = 'folders' in input ? input : fromFiles('arrayBuffer' in input ? [input] : input);
  const {library, limit, workspaceId} = target.storage();
  const current = destination === 'current' ? structuredClone(target.current()) : undefined;
  const used = new Set(library.entries.map(e => e.project.name));
  const limits = new Set<string>(), prepared: PreparedBoard[] = [];
  const plan: HtmlPlan = {boards: [], folders: [], issues: [], omitted: 0, omittedByCode: {}, limits: [], splits: []};
  const counts = {documents: 0, references: 0};
  const omit = (code: string, count = 1) => {
    if (code !== 'document_limit') limits.add('diagnostic_limit');
    if (code.endsWith('_limit') || code === 'too_large') limits.add(code);
    plan.omitted += count;
    plan.omittedByCode[code] = (plan.omittedByCode[code] ?? 0) + count;
  };
  const report = (issue: PlanIssue, kind: keyof typeof counts = 'documents') => {
    if (issue.code.endsWith('_limit') || issue.code === 'too_large') limits.add(issue.code);
    if (counts[kind]++ >= MAX_DIAGNOSTICS) { omit(issue.code); return; }
    const row = {...issue};
    if (kind === 'documents' && (row.code === 'not_html' || row.code === 'unreferenced')) {
      row.fileKind = row.name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? 'other';
    }
    plan.issues.push(row);
  };
  for (const issue of selection.issues) report(issue);
  let forecast = library;
  function board(docs: Candidate[], name: string, receiver?: Project) {
    const base = receiver ?? newBoard(availableName(name, used));
    const start = visiblePages(base).length + 1;
    const pages = docs.map((c, i) => ({
      file: c.doc.file, folder: c.source.name, title: c.doc.title || null,
      name: clip(c.doc.title || c.doc.file || target.defaultName(start + i), 60), bytes: c.doc.bytes, width: c.doc.width ?? 1440,
      remote: c.refs.remote, network: {...c.refs.network}, networkReferences: c.networkReferences, files: filesOf([c])
    }));
    const view: BoardDescription = {id: base.id, name: base.name, destination: receiver ? 'current' : 'new', base_revision: agentRevision(base), pages, files: filesOf(docs)};
    const resources = docs.map(({doc, store, source}) => ({
      source, hashes: [...new Set([...doc.names].flatMap(name => store.media.get(name)?.sha ?? []))],
    }));
    const item: PreparedBoard = {base, resources, view};
    try {
      item.next = build(base, docs, view, options);
      checkFit(forecast, limit, item, workspaceId);
      // Later folders must fit alongside the earlier boards' history as well as their pages.
      const saved = structuredClone(base);
      changeAside(saved, p => Object.assign(p, item.next), {author: PERSON, source: sourceFor(IMPORT_HTML)});
      forecast = upsertProject(forecast, saved, undefined, workspaceId);
    } catch (error) {
      delete item.next;
      view.code = planCode(error);
      report({name: view.name, code: view.code});
    }
    prepared.push(item);
    plan.boards.push(view);
    for (const c of docs) {
      const entry = folderBoardIds.get(c.source);
      if (entry && !entry.includes(view.id)) entry.push(view.id);
    }
  }

  const read = new ReadBudget(), copy = copyBudget();
  const tree = selection.folders.some(folder => folder.directory);
  const folderBoardIds = new Map<ProjectFolder, string[]>();
  const sources = selection.folders.map(folder => {
    folderBoardIds.set(folder, []);
    const input = {names: folder.names, read: folder.read.bind(folder), media: folder.inspect.bind(folder)};
    const files = new ImportFiles(input, {read, copy: folder.directory ? copyBudget() : copy,
      directory: tree ? folder.directory ?? '' : undefined, siblings: !folder.loose});
    const names = [...folder.names].sort();
    const overflow = folder.overflow + Math.max(0, names.length - MAX_DOCUMENTS);
    if (overflow) {
      limits.add('document_limit');
      omit('document_limit', overflow);
    }
    return {folder, input, files, names: names.slice(0, MAX_DOCUMENTS), overflow, accepted: 0, brought: new Set<string>()};
  });

  // Prepare at most one board's expanded HTML at a time. Even a small shared stylesheet
  // can expand into many large pages. Refused boards retain only their descriptions.
  const groups = current ? [sources] : sources.map(source => [source]);
  for (const group of groups) {
    const jobs = group.flatMap(source => source.names.map(file => ({file, source})));
    if (current) jobs.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
    const first = MAX_PAGES - (current?.pages.length ?? 0);
    let receiver = first ? current : undefined;
    let batch: Candidate[] = [];
    let accepted = 0;
    const flush = () => {
      if (batch.length) board(batch, batch[0].source.name, receiver);
      batch = [];
      receiver = undefined;
    };
    for (const {file, source} of jobs) {
      const folder = source.folder;
      const networkReferences: NetworkReference[] = [];
      const refs = new References(source.files, issue => report({...issue, folder: folder.name, document: file}, 'references'),
        reference => networkReferences.push(reference), folder.directory);
      try {
        const doc = await prepare(file, source.input, refs);
        batch.push({doc, source: folder, store: source.files, refs, networkReferences});
        source.accepted++;
        accepted++;
        for (const name of doc.names) {
          source.brought.add(name);
          const media = source.files.media.get(name);
          if (media?.mime.startsWith('font/') && media.bytes > INLINE_MEDIA) {
            report({name, code: 'font_frame_limit', folder: folder.name, document: file}, 'references');
          }
        }
      } catch (error) {
        const code = planCode(error);
        if (code === 'expired_grant' || code === 'invalid_grant') throw code;
        report({name: file, folder: folder.name, code});
      }
      if (batch.length === (receiver ? first : MAX_PAGES)) flush();
    }
    flush();
    const overflow = group.reduce((total, source) => total + source.overflow, 0);
    if (accepted + overflow > first) {
      plan.splits.push({
        folder: current?.name ?? group[0].folder.name, first: Math.min(first, accepted),
        remaining: Math.max(0, accepted - first) + overflow
      });
      limits.add('board_limit');
    }
  }
  // Discovery lists an asset in its containing folder even when another project used it.
  if (tree) {
    const directories = new Map(sources.map(s => [s.folder.directory ?? '', s]));
    for (const {folder, brought} of sources) {
      for (const name of brought) {
        const path = treePath(folder.directory ?? '', name);
        const slash = path.lastIndexOf('/');
        directories.get(slash < 0 ? '' : path.slice(0, slash))?.brought.add(path.slice(slash + 1));
      }
    }
  }
  for (const {folder, brought, accepted} of sources) {
    for (const issue of folder.issues) {
      if (issue.code !== 'unreferenced' || !brought.has(issue.name)) report({...issue, folder: folder.name});
    }
    const sampled = new Set(folder.issues.map(issue => issue.name));
    for (const [code, count] of Object.entries(folder.unlisted ?? {})) {
      // Remove used top-level assets even when discovery omitted their names from its sample.
      const used = code === 'unreferenced' ? [...brought].filter(n => !n.includes('/') && !sampled.has(n)).length : 0;
      if (count > used) omit(code, count - used);
    }
    if (!accepted) report({name: folder.name, code: 'no_html'});
    plan.folders.push({
      name: folder.name,
      ...(folder.directory !== undefined ? {directory: folder.directory} : {}),
      ...(folder.loose ? {loose: true} : {}),
      pages: accepted,
      boardIds: folderBoardIds.get(folder) ?? [],
    });
  }
  plan.limits = [...limits];
  pending.set(plan, {boards: prepared, workspaceId});
  return deepFreeze(plan);
}

export type Progress = {kind: 'board' | 'finished'; board: string;} | {kind: 'page'; board: string; page: string; index: number; total: number;};
export type RunOptions = {acceptSplit?: boolean; signal?: AbortSignal; boardIds?: readonly string[]; names?: Record<string, string>; onProgress?(event: Progress): void;};
export type Outcome = {id: string; name: string; code: string; pages: {id: string; name: string;}[]; unmade: {file: string; name: string; folder: string;}[];};

export async function applyHtmlPlan(plan: HtmlPlan, dispatch: Dispatch | undefined, target: PlanTarget, options: RunOptions = {}) {
  if (!dispatch || refusal(dispatch, IMPORT_HTML) || refusal(dispatch, 'outside.import')) throw 'person_only';
  const run = pending.get(plan);
  if (!run) throw 'invalid_plan';
  const selected = options.boardIds ? new Set(options.boardIds) : undefined;
  const activeBoards = selected ? run.boards.filter(b => selected.has(b.view.id)) : run.boards;
  if (activeBoards.some(b => b.view.destination === 'new') && refusal(dispatch, 'outside.project-new')) throw 'person_only';
  const renameFor = (view: BoardDescription) => {
    if (view.destination !== 'new') return undefined;
    const raw = options.names?.[view.id];
    if (typeof raw !== 'string') return undefined;
    const cleaned = clip(wholeText(raw.trim()), 100);
    return cleaned && cleaned !== view.name ? cleaned : undefined;
  };
  const boards: Outcome[] = run.boards.map(({view}) => ({
    id: view.id, name: renameFor(view) ?? view.name, code: 'not_started', pages: [],
    unmade: view.pages.map(({file, name, folder}) => ({file, name, folder})),
  }));
  const outcome = {boards, issues: plan.issues, omitted: plan.omitted, omittedByCode: plan.omittedByCode};
  if (plan.splits.length && !options.acceptSplit) {
    for (const b of boards) b.code = 'split_required';
    return outcome;
  }
  pending.delete(plan);
  for (const [index, board] of run.boards.entries()) {
    const {view, next, resources} = board, result = boards[index];
    if (selected && !selected.has(view.id)) {
      result.code = 'cancelled';
      continue;
    }
    if (options.signal?.aborted) {
      for (const remaining of boards.slice(index)) if (!selected || selected.has(remaining.id)) remaining.code = 'cancelled';
      break;
    }
    if (view.code || !next) {
      result.code = view.code ?? 'invalid_project';
      continue;
    }
    const nameOverride = renameFor(view);
    const displayName = nameOverride ?? view.name;
    try {
      const validate = (latest?: Library) => {
        const live = target.storage();
        if (live.workspaceId !== run.workspaceId) throw 'workspace_changed';
        if (view.destination === 'current') {
          const project = target.current();
          if (project.id !== view.id) throw 'board_changed';
          if (agentRevision(project) !== view.base_revision) throw 'stale_revision';
        }
        checkFit(latest ?? live.library, live.limit, board, run.workspaceId, nameOverride);
      };
      validate();
      options.onProgress?.({kind: 'board', board: displayName});
      const sources = new Set(resources.map(r => r.source));
      for (const source of sources) await source.check();
      const kept = new Set<string>();
      for (const [i, {source, hashes}] of resources.entries()) {
        const fresh = hashes.filter(sha => !kept.has(sha));
        if (fresh.length) await source.publish(fresh);
        for (const sha of fresh) kept.add(sha);
        options.onProgress?.({kind: 'page', board: displayName, page: view.pages[i].name, index: i + 1, total: resources.length});
      }
      for (const source of sources) await source.check();
      if (view.destination === 'new') {
        validate();
        const project = structuredClone(board.base);
        const renamedNext = nameOverride ? {...next, name: displayName} : next;
        if (nameOverride) project.name = displayName;
        changeAside(project, p => Object.assign(p, renamedNext), {author: dispatch.author, source: sourceFor(IMPORT_HTML), reason: dispatch.reason});
        await target.saveNew(latest => {
          validate(latest);
          return upsertProject(latest, project, undefined, run.workspaceId);
        }, dispatch, 'outside.project-new');
      } else {
        let committed = false;
        target.commit(() => {
          validate();
          const project = target.current();
          project.pages = next.pages;
          project.space = next.space;
          carriedNow(project, [...kept]);
          committed = true;
        }, dispatch, IMPORT_HTML);
        if (!committed) throw 'commit_refused';
      }
      result.pages = next.pages.slice(-resources.length).map(({id, name}) => ({id, name}));
      result.unmade = [];
      result.code = 'made';
    } catch (error) {
      result.code = planCode(error);
      break;
    }
    try {
      options.onProgress?.({kind: 'finished', board: displayName});
    } catch {
      return {...outcome, progressIssue: 'progress_failed'};
    }
    // Let the screen paint and deliver a cancel click even for sources already in memory.
    if (index + 1 < boards.length) await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return outcome;
}
