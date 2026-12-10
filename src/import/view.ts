import {esc} from '../html';
import {icon} from '../design/icon';
import {shortcutLabel} from '../editor/shortcuts';
import type {Language} from '../i18n';
import {MAX_PAGES, type PageImportOrigin} from '../model';
import {word, type WordKey} from '../ui/words';
import type {BoardDescription, Destination, HtmlPlan, Outcome, PlanIssue} from './plan';

export const ALL_ENGINE_CODES = [
  'folder_picker_required', 'project_picker_required',
  'not_html', 'unreferenced', 'no_html', 'depth_limit', 'folder_limit', 'project_limit',
  'document_limit', 'board_limit', 'empty', 'invalid_html', 'too_large', 'hidden',
  'invalid_name', 'symlink', 'not_file', 'missing', 'denied', 'changed', 'encoding',
  'read_limit', 'copy_limit', 'library_limit', 'design_limit', 'invalid_project', 'io',
  'outside', 'outside_base', 'no_folder', 'unsupported', 'reference_limit', 'font_frame_limit',
  'invalid_candidate', 'namespace', 'event_handler', 'integrity', 'inactive_style', 'script_mode',
  'raw_end_tag', 'invalid_css', 'css_namespace', 'css_import_position', 'css_import_limit',
  'css_cycle', 'css_depth', 'css_order',
  'split_required', 'made', 'cancelled', 'not_started', 'stale_revision', 'board_changed',
  'name_changed', 'workspace_changed', 'commit_refused', 'expired_grant', 'invalid_grant',
  'invalid_plan', 'person_only', 'window_destroyed', 'progress_failed', 'diagnostic_limit',
] as const;

const SIMPLE_REASON: Partial<Record<string, WordKey>> = {
  project_picker_required: 'bring.r.project_picker_required',
  not_html: 'bring.r.not_html',
  unreferenced: 'bring.r.unreferenced',
  no_html: 'bring.r.no_html',
  folder_limit: 'bring.r.folder_limit',
  project_limit: 'bring.r.project_limit',
  board_limit: 'bring.r.board_limit',
  empty: 'bring.r.empty',
  invalid_html: 'bring.r.invalid_html',
  too_large: 'bring.r.too_large',
  hidden: 'bring.r.hidden',
  invalid_name: 'bring.r.invalid_name',
  symlink: 'bring.r.symlink',
  not_file: 'bring.r.not_file',
  missing: 'bring.r.missing',
  denied: 'bring.r.denied',
  changed: 'bring.r.changed',
  encoding: 'bring.r.encoding',
  read_limit: 'bring.r.read_limit',
  copy_limit: 'bring.r.copy_limit',
  library_limit: 'bring.r.library_limit',
  design_limit: 'bring.r.design_limit',
  invalid_project: 'bring.r.invalid_project',
  io: 'bring.r.io',
  outside: 'bring.r.outside',
  outside_base: 'bring.r.outside_base',
  no_folder: 'bring.r.no_folder',
  unsupported: 'bring.r.unsupported',
  reference_limit: 'bring.r.reference_limit',
  font_frame_limit: 'bring.r.font_frame_limit',
  invalid_candidate: 'bring.r.invalid_candidate',
  namespace: 'bring.r.namespace',
  event_handler: 'bring.r.event_handler',
  integrity: 'bring.r.integrity',
  inactive_style: 'bring.r.inactive_style',
  script_mode: 'bring.r.script_mode',
  raw_end_tag: 'bring.r.raw_end_tag',
  invalid_css: 'bring.r.invalid_css',
  css_namespace: 'bring.r.css_namespace',
  css_import_position: 'bring.r.css_import_position',
  css_import_limit: 'bring.r.css_import_limit',
  css_cycle: 'bring.r.css_cycle',
  css_depth: 'bring.r.css_depth',
  css_order: 'bring.r.css_order',
  split_required: 'bring.r.split_required',
  made: 'bring.r.made',
  cancelled: 'bring.r.cancelled',
  not_started: 'bring.r.not_started',
  stale_revision: 'bring.r.stale_revision',
  board_changed: 'bring.r.board_changed',
  name_changed: 'bring.r.name_changed',
  workspace_changed: 'bring.r.workspace_changed',
  commit_refused: 'bring.r.commit_refused',
  expired_grant: 'bring.r.expired_grant',
  invalid_grant: 'bring.r.invalid_grant',
  invalid_plan: 'bring.r.invalid_plan',
  person_only: 'bring.r.person_only',
  window_destroyed: 'bring.r.window_destroyed',
  progress_failed: 'bring.r.progress_failed',
};

export function reasonSentence(
  code: string,
  language: Language,
  ctx: {name?: string; fileKind?: string; count?: number; inTreeRow?: boolean} = {},
): string {
  if (code === 'folder_picker_required') {
    return ctx.name ? word('bring.r.folder_picker_named', language, {name: ctx.name}) : word('bring.r.folder_picker_required', language);
  }
  if (code === 'not_html') {
    const kind = (ctx.fileKind ?? '').toLowerCase();
    if (kind === 'jsx' || kind === 'tsx') return word('bring.r.not_html_jsx', language);
    if (kind === 'pdf') return word('bring.r.not_html_pdf', language);
    return word('bring.r.not_html', language);
  }
  if (code === 'no_html' && ctx.inTreeRow) return word('bring.r.no_html_row', language);
  if (code === 'depth_limit') return word('bring.r.depth_limit', language, {name: ctx.name || '…'});
  if (code === 'document_limit') return word('bring.r.document_limit', language, {n: String(ctx.count ?? 1)});
  if (code === 'diagnostic_limit') return word('bring.r.diagnostic_limit', language, {n: String(ctx.count ?? 1)});
  const key = SIMPLE_REASON[code];
  return key ? word(key, language) : word('bring.r.io', language);
}

/** The sentence for a new board's name that a kept board already has, or undefined when the name is free. */
export function boardNameTaken(name: string, taken: ReadonlySet<string> | undefined, language: Language): string | undefined {
  const wanted = name.trim();
  return wanted && taken?.has(wanted) ? word('bring.nameTaken', language, {name: wanted}) : undefined;
}

/** "a, b and c" in English; "a, b, c" in Korean. */
function listWords(items: readonly string[], language: Language): string {
  if (language !== 'en' || items.length < 2) return items.join(', ');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/**
 * Why a plan made for this board cannot land on it: everything it brings does not fit here, so the screen
 * sends it to new boards instead of splitting it between this board and new ones. Undefined when it all fits.
 */
export function wontFitHere(plan: HtmlPlan, language: Language): string | undefined {
  const usable = plan.boards.filter(b => !b.code && b.pages.length > 0);
  if (!usable.some(b => b.destination === 'new')) return undefined;
  const total = usable.reduce((n, b) => n + b.pages.length, 0);
  const room = usable.filter(b => b.destination === 'current').reduce((n, b) => n + b.pages.length, 0);
  if (total > MAX_PAGES) return word('bring.hereTooMany', language, {total: String(total)});
  return room ? word('bring.hereRoom', language, {room: String(room), total: String(total)}) : word('bring.hereFull', language);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb >= 100 ? Math.round(kb) : Math.round(kb * 10) / 10} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

function classifyFile(name: string): 'pic' | 'font' | 'style' | 'script' | 'media' | 'other' {
  const ext = name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif'].includes(ext)) return 'pic';
  if (['woff', 'woff2', 'ttf', 'otf', 'eot'].includes(ext)) return 'font';
  if (ext === 'css') return 'style';
  if (['js', 'mjs', 'cjs'].includes(ext)) return 'script';
  if (['mp4', 'webm', 'ogg', 'wav', 'mp3', 'm4a'].includes(ext)) return 'media';
  return 'other';
}

export function summarizeFiles(names: readonly string[], bytes: number | undefined, language: Language): string {
  const counts = {pic: 0, font: 0, style: 0, script: 0, media: 0, other: 0};
  for (const name of names) counts[classifyFile(name)]++;
  const parts: string[] = [];
  if (counts.pic) parts.push(word('bring.kindPictures', language, {n: String(counts.pic)}));
  if (counts.font) parts.push(counts.font === 1 ? word('bring.kindFontOne', language) : word('bring.kindFonts', language, {n: String(counts.font)}));
  if (counts.style) parts.push(word('bring.kindStyles', language, {n: String(counts.style)}));
  if (counts.script) parts.push(word('bring.kindScripts', language, {n: String(counts.script)}));
  if (counts.media) parts.push(word('bring.kindMedia', language, {n: String(counts.media)}));
  if (counts.other) parts.push(word('bring.kindOtherFiles', language, {n: String(counts.other)}));
  const joined = parts.join(' · ');
  if (bytes === undefined) return joined;
  if (!joined) return word('bring.filesJustSize', language, {n: String(names.length), size: formatBytes(bytes)});
  return word('bring.filesTotal', language, {parts: joined, size: formatBytes(bytes)});
}

function shortenUrl(raw: string): string {
  const clean = raw.replace(/^https?:\/\//i, '').replace(/^\/\//, '');
  if (clean.length <= 54) return clean;
  const slash = clean.indexOf('/');
  const last = clean.lastIndexOf('/');
  if (slash > 0 && last > slash) {
    const head = clean.slice(0, slash + 1);
    const tail = clean.slice(last);
    if (head.length + tail.length + 1 <= 54) return `${head}…${tail}`;
  }
  return `${clean.slice(0, 48)}…`;
}

export type StaysOutItem = {name: string; sentence: string; by?: string};
export type WontMoveItem = {url: string; sentence: string; by?: string};
export type LookPageRow = {name: string; file: string; width: number; bytesText: string; hasRemoteScript: boolean};
export type BringInProgress = {
  percent: number;
  text: string;
  canStop: boolean;
  boardStates?: Record<string, 'wait' | 'making' | 'done' | 'stopped' | 'failed'>;
};
export type BringInOutcomeView = {
  madeCount: number;
  hasNewBoards: boolean;
  title: string;
  note?: string;
  rows: {name: string; status: 'done' | 'stopped' | 'failed'; detail: string}[];
};

export type TreeRowView = {
  key: string;
  label: string;
  boardIds: string[];
  pagesCount: number;
  pagesLabel: string;
  isTopLevel: boolean;
  checked: boolean;
  disabled: boolean;
  isWarn: boolean;
  note?: string;
  stateLabel?: string;
  stateKind?: 'wait' | 'making' | 'done' | 'stopped' | 'failed';
};

export type RefusalView = {
  kind: 'refusal';
  title: string;
  message: string;
  icon: string;
  pickerAction?: 'pick-folder' | 'pick-html';
  pickerLabel?: string;
  details: StaysOutItem[];
};

export type LookView = {
  kind: 'look';
  title: string;
  kindLabel: string;
  icon: string;
  summary: string;
  landedNote?: string;
  splitNotice?: string;
  needsSplitConfirm: boolean;
  pages: LookPageRow[];
  extraPagesCount: number;
  totalPages: number;
  filesSummary?: string;
  staysOut: StaysOutItem[];
  wontMove: WontMoveItem[];
  hasNetworkNote: boolean;
  omittedNote?: string;
  canChooseDestination: boolean;
  currentBoardDisabledWhy?: string;
  destination: Destination;
  boardName: string;
  showBoardNameInput: boolean;
  nameTaken?: string;
  primaryLabel: string;
  primaryDisabled: boolean;
  replanning: boolean;
  undoNote?: string;
  progress?: BringInProgress;
  outcome?: BringInOutcomeView;
};

export type TreeView = {
  kind: 'tree';
  title: string;
  kindLabel: string;
  summary: string;
  rows: TreeRowView[];
  checkedBoardCount: number;
  selectedBoardIds: string[];
  needsSplitConfirm: boolean;
  primaryLabel: string;
  primaryDisabled: boolean;
  staysOut: StaysOutItem[];
  omittedNote?: string;
  progress?: BringInProgress;
  outcome?: BringInOutcomeView;
};

export type BringInView = RefusalView | LookView | TreeView;

export type BuildViewOptions = {
  language: Language;
  onBoard: boolean;
  destination: Destination;
  boardName: string;
  currentBoardDisabledWhy?: string;
  uncheckedFolders?: ReadonlySet<string>;
  progress?: BringInProgress;
  outcome?: Outcome[];
  stopped?: boolean;
  replanning?: boolean;
  /** Why "this board" cannot be chosen: what the plan brings does not all fit here (wontFitHere). */
  hereWontFit?: string;
  /** What the same drop did beside the plan: pictures and videos placed first, and the sentences for files that did not come in. */
  alongside?: {refused: readonly string[]; landed: number};
  /** Names of the boards already kept: a new board's name is checked against them before anything is spent. */
  takenNames?: ReadonlySet<string>;
};

function isTreePlan(plan: HtmlPlan): boolean {
  return plan.folders.some(f => f.directory !== undefined);
}

function pageNameMap(boards: readonly BoardDescription[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const b of boards) {
    for (const p of b.pages) {
      map.set(`${p.folder}/${p.file}`, p.name);
      map.set(p.file, p.name);
    }
  }
  return map;
}

function buildStaysOut(issues: readonly PlanIssue[], boards: readonly BoardDescription[], language: Language, excludeCodes: ReadonlySet<string> = new Set()): StaysOutItem[] {
  const names = pageNameMap(boards);
  const out: StaysOutItem[] = [];
  for (const issue of issues) {
    if (excludeCodes.has(issue.code)) continue;
    const docName = issue.document ? (names.get(`${issue.folder ?? ''}/${issue.document}`) ?? names.get(issue.document) ?? issue.document) : undefined;
    out.push({
      name: issue.name || issue.folder || '',
      sentence: reasonSentence(issue.code, language, {name: issue.name, fileKind: issue.fileKind}),
      by: docName ? word('bring.usedBy', language, {name: docName}) : undefined,
    });
  }
  return out;
}

function buildOmittedNote(plan: HtmlPlan, language: Language): string | undefined {
  const parts: string[] = [];
  const docOverflow = plan.omittedByCode.document_limit ?? 0;
  if (docOverflow > 0) parts.push(reasonSentence('document_limit', language, {count: docOverflow}));
  const other = plan.omitted - docOverflow;
  if (other > 0) parts.push(reasonSentence('diagnostic_limit', language, {count: other}));
  return parts.length ? parts.join(' ') : undefined;
}

function buildOutcomeView(outcomes: readonly Outcome[], boards: readonly BoardDescription[], language: Language): BringInOutcomeView {
  const destById = new Map(boards.map(b => [b.id, b.destination]));
  // Boards that were made, and nothing else: the board in view is never counted among them.
  const made = outcomes.filter(o => o.code === 'made' && destById.get(o.id) === 'new');
  const hasNewBoards = made.length > 0;
  const title = made.length === 1
    ? word('bring.partialTitleOne', language)
    : made.length ? word('bring.partialTitle', language, {made: String(made.length)}) : word('bring.partialNoneTitle', language);
  const rows = outcomes.map(o => {
    const status: 'done' | 'stopped' | 'failed' = o.code === 'made' ? 'done' : o.code === 'cancelled' || o.code === 'not_started' ? 'stopped' : 'failed';
    const detail = o.code === 'made'
      ? word('bring.treeDone', language)
      : o.code === 'cancelled'
        ? word('bring.treeStopped', language)
        : reasonSentence(o.code, language);
    return {name: o.name, status, detail};
  });
  return {
    madeCount: made.length,
    hasNewBoards,
    title,
    // "What was made stays whole" only when something was made (0.3-L2a fix 2 L-e).
    note: made.length ? word('bring.partialNote', language) : undefined,
    rows,
  };
}

export function buildBringInView(plan: HtmlPlan, opts: BuildViewOptions): BringInView {
  const {language} = opts;
  const usableBoards = plan.boards.filter(b => !b.code && b.pages.length > 0);
  // Each such sentence names its own file, so it is listed as it is.
  const refusedAlongside: StaysOutItem[] = (opts.alongside?.refused ?? []).map(sentence => ({name: '', sentence}));
  const landed = opts.alongside?.landed ?? 0;
  const landedNote = landed ? (landed === 1 ? word('bring.landedOne', language) : word('bring.landedMany', language, {n: String(landed)})) : undefined;

  // Zero usable boards -> compact refusal / drop-picker fallback sheet
  if (!usableBoards.length) {
    const first = plan.issues[0];
    if (first?.code === 'folder_picker_required') {
      return {
        kind: 'refusal',
        icon: 'folder-down',
        title: word('bring.refusalDropFolderTitle', language),
        message: reasonSentence('folder_picker_required', language, {name: first.name}),
        pickerAction: 'pick-folder',
        pickerLabel: word('bring.pickFolderBtn', language),
        details: [],
      };
    }
    if (first?.code === 'project_picker_required') {
      return {
        kind: 'refusal',
        icon: 'folder-down',
        title: word('bring.refusalDropTitle', language),
        message: reasonSentence('project_picker_required', language),
        pickerAction: 'pick-folder',
        pickerLabel: word('bring.pickFolderBtn', language),
        details: [],
      };
    }
    if (first?.code === 'folder_limit' || first?.code === 'project_limit') {
      return {
        kind: 'refusal',
        icon: 'folder-x',
        title: word('bring.refusalFolderTitle', language),
        message: reasonSentence(first.code, language, {name: first.name}),
        details: [],
      };
    }
    const nonEmptyIssues = plan.issues.filter(i => i.code !== 'no_html');
    if (refusedAlongside.length || landedNote) {
      const items = [...buildStaysOut(nonEmptyIssues, [], language), ...refusedAlongside];
      return {
        kind: 'refusal',
        icon: 'folder-x',
        title: word(items.length === 1 ? 'bring.refusalFileTitle' : 'bring.refusalFilesTitle', language),
        message: landedNote ?? word('bring.refusalEach', language),
        details: items,
      };
    }
    if (nonEmptyIssues.length === 1 && nonEmptyIssues[0].code === 'not_html') {
      const only = nonEmptyIssues[0];
      return {
        kind: 'refusal',
        icon: 'circle-minus',
        title: only.name || word('bring.refusalFileTitle', language),
        message: reasonSentence(only.code, language, {name: only.name, fileKind: only.fileKind}),
        details: [],
      };
    }
    if (nonEmptyIssues.length > 0) {
      const primary = nonEmptyIssues[0];
      return {
        kind: 'refusal',
        icon: 'folder-x',
        title: word('bring.refusalFileTitle', language),
        message: reasonSentence(primary.code, language, {name: primary.name, fileKind: primary.fileKind}),
        details: nonEmptyIssues.length > 1 ? buildStaysOut(nonEmptyIssues, [], language) : [],
      };
    }
    return {
      kind: 'refusal',
      icon: 'folder-x',
      title: word('bring.refusalEmptyTitle', language),
      message: reasonSentence('no_html', language),
      details: [],
    };
  }

  // Tree mode -> folder checklist sheet
  if (isTreePlan(plan)) {
    const unchecked = opts.uncheckedFolders ?? new Set<string>();
    const boardById = new Map(plan.boards.map(b => [b.id, b]));
    const rootFolder = plan.folders.find(f => f.directory === undefined);
    const title = rootFolder?.name || plan.folders[0]?.name || word('bring.kindTree', language);
    const rows: TreeRowView[] = [];
    for (const f of plan.folders) {
      const isTopLevel = f.directory === undefined;
      if (isTopLevel && f.pages === 0) continue; // Root with no loose top-level HTML is just the container
      const key = isTopLevel ? '__top__' : `dir:${f.directory}`;
      const validIds = f.boardIds.filter(id => {
        const b = boardById.get(id);
        return b && !b.code && b.pages.length > 0;
      });
      const disabled = validIds.length === 0;
      const checked = !disabled && !unchecked.has(key);
      const deepIssues = plan.issues.filter(i => i.code === 'depth_limit' && i.folder === f.name);
      const boardErrors = f.boardIds.map(id => boardById.get(id)).filter((b): b is BoardDescription => !!b && !!b.code);
      const notes: string[] = [];
      let isWarn = false;
      if (disabled) {
        if (boardErrors.length) {
          notes.push(reasonSentence(boardErrors[0].code!, language, {name: f.name}));
          isWarn = true;
        } else {
          notes.push(reasonSentence('no_html', language, {inTreeRow: true}));
        }
      } else {
        if (isTopLevel) {
          notes.push(f.pages === 1 ? word('bring.treeTopNoteOne', language, {name: f.name}) : word('bring.treeTopNote', language, {n: String(f.pages), name: f.name}));
        }
        if (validIds.length > 1) {
          const counts = validIds.map(id => String(boardById.get(id)!.pages.length)).join(' + ');
          notes.push(word('bring.treeSplit', language, {boards: String(validIds.length), counts}));
          isWarn = true;
        }
        for (const deep of deepIssues) {
          notes.push(reasonSentence('depth_limit', language, {name: deep.name}));
        }
      }
      let stateKind: TreeRowView['stateKind'];
      let stateLabel: string | undefined;
      if (opts.progress?.boardStates && validIds.length) {
        const states = validIds.map(id => opts.progress!.boardStates![id] ?? 'wait');
        stateKind = states.includes('making') ? 'making'
          : states.includes('failed') ? 'failed'
          : states.every(s => s === 'done') ? 'done'
          : states.includes('stopped') ? 'stopped'
          : 'wait';
        stateLabel = stateKind === 'making' ? word('bring.treeMaking', language)
          : stateKind === 'done' ? word('bring.treeDone', language)
          : stateKind === 'stopped' ? word('bring.treeStopped', language)
          : stateKind === 'failed' ? word('bring.treeFailed', language)
          : word('bring.treeWait', language);
      }
      rows.push({
        key,
        label: isTopLevel ? word('bring.treeTop', language) : f.name,
        boardIds: validIds,
        pagesCount: f.pages,
        pagesLabel: f.pages === 1 ? word('bring.treePageOne', language) : word('bring.treePages', language, {n: String(f.pages)}),
        isTopLevel,
        checked,
        disabled,
        isWarn,
        note: notes.length ? notes.join(' ') : undefined,
        stateKind,
        stateLabel,
      });
    }
    const selectedBoardIds = rows.filter(r => r.checked).flatMap(r => r.boardIds);
    const checkedBoardCount = selectedBoardIds.length;
    const primaryLabel = checkedBoardCount === 1
      ? word('bring.goTreeOne', language)
      : word('bring.goTree', language, {n: String(checkedBoardCount)});
    const treeExcluded = new Set(['no_html', 'depth_limit', 'unreferenced']);
    const staysOut = buildStaysOut(plan.issues, plan.boards, language, treeExcluded);
    return {
      kind: 'tree',
      title,
      kindLabel: word('bring.kindTree', language),
      summary: word('bring.treeSum', language),
      rows,
      checkedBoardCount,
      selectedBoardIds,
      needsSplitConfirm: plan.splits.length > 0,
      primaryLabel,
      primaryDisabled: checkedBoardCount === 0,
      staysOut,
      omittedNote: buildOmittedNote(plan, language),
      progress: opts.progress,
      outcome: opts.outcome ? buildOutcomeView(opts.outcome, plan.boards, language) : undefined,
    };
  }

  // Single folder or loose file(s) -> Look sheet
  const allPages = usableBoards.flatMap(b => b.pages);
  const totalPages = allPages.length;
  const distinctNames = new Set<string>();
  let totalFileBytes = 0;
  let totalFileCount = 0;
  for (const b of usableBoards) {
    for (const n of b.files.names) distinctNames.add(n);
    totalFileBytes += b.files.bytes;
    totalFileCount += b.files.count;
  }
  const filesNames = [...distinctNames].sort();
  const isLoose = plan.folders.length > 0 && plan.folders.every(f => f.loose);
  const defaultTitle = isLoose
    ? (allPages.length === 1 ? allPages[0].file : word('bring.kindFiles', language))
    : (plan.folders[0]?.name || usableBoards[0].name);
  const kindLabel = isLoose
    ? word(allPages.length === 1 ? 'bring.kindFile' : 'bring.kindFiles', language)
    : word('bring.kindFolder', language);
  const iconName = isLoose ? 'file-code-2' : 'folder';

  let summary: string;
  if (totalFileCount > 0) {
    if (totalPages === 1 && totalFileCount === 1) summary = word('bring.lookSumOneWithOne', language);
    else if (totalPages === 1) summary = word('bring.lookSumOneWithFiles', language, {files: String(totalFileCount)});
    else summary = word('bring.lookSumWithFiles', language, {pages: String(totalPages), files: String(totalFileCount)});
  } else {
    summary = totalPages === 1
      ? word('bring.lookSumOnePage', language)
      : word('bring.lookSumPagesOnly', language, {pages: String(totalPages)});
  }

  const MAX_SHOWN_PAGES = 10;
  const shown = allPages.slice(0, MAX_SHOWN_PAGES);
  const pages: LookPageRow[] = shown.map(p => ({
    name: p.name,
    file: p.file,
    width: p.width,
    bytesText: formatBytes(p.bytes),
    hasRemoteScript: p.network.script > 0,
  }));
  const extraPagesCount = Math.max(0, totalPages - shown.length);

  // Deduplicate network references per (url, page)
  const wontMove: WontMoveItem[] = [];
  const seenNet = new Set<string>();
  for (const p of allPages) {
    for (const ref of p.networkReferences) {
      const k = `${ref.url}|${p.name}`;
      if (seenNet.has(k)) continue;
      seenNet.add(k);
      wontMove.push({
        url: shortenUrl(ref.url),
        sentence: word(ref.kind === 'script' ? 'bring.r.network_script' : 'bring.r.network_other', language),
        by: word('bring.usedBy', language, {name: p.name}),
      });
    }
  }
  const hasNetworkNote = wontMove.length > 0 || allPages.some(p => p.remote > 0);
  const staysOut = [...buildStaysOut(plan.issues, plan.boards, language, new Set(['unreferenced'])), ...refusedAlongside];

  const newBoards = usableBoards.filter(b => b.destination === 'new');
  const needsSplitConfirm = plan.splits.length > 0;
  // The screen lands a plan on this board only when all of it fits here; otherwise it goes to new boards (0.3-L2a fix 1 A1).
  const parts: string[] = [];
  if (opts.destination === 'new' && opts.hereWontFit) parts.push(opts.hereWontFit);
  if (opts.destination === 'new' && needsSplitConfirm) {
    const breakdown = listWords(newBoards.map(b => word('bring.splitPart', language, {name: b.name, count: String(b.pages.length)})), language);
    parts.push(opts.hereWontFit
      ? word('bring.splitInto', language, {boards: String(newBoards.length), breakdown})
      : word('bring.splitNew', language, {total: String(totalPages), boards: String(newBoards.length), breakdown}));
  }
  const splitNotice = parts.length ? parts.join(' ') : undefined;

  const primaryLabel = opts.destination === 'current'
    ? word('bring.goHere', language)
    : newBoards.length > 1 ? word('bring.goNewMany', language, {n: String(newBoards.length)}) : word('bring.goNew', language);

  const defaultBoardName = opts.boardName || newBoards[0]?.name || defaultTitle;
  const showBoardNameInput = opts.destination === 'new' && newBoards.length === 1;
  const nameTaken = showBoardNameInput ? boardNameTaken(defaultBoardName, opts.takenNames, language) : undefined;
  // Only the undo it gives: what a mixed drop placed first is a change of its own (0.3-L2a fix 2 M-b).
  const undoNote = opts.destination === 'current' && usableBoards.every(b => b.destination === 'current')
    ? word(landed ? 'bring.undoNoteLanded' : 'bring.undoNote', language, {undo: shortcutLabel('undo')})
    : undefined;

  return {
    kind: 'look',
    title: defaultTitle,
    kindLabel,
    icon: iconName,
    summary,
    landedNote,
    splitNotice,
    needsSplitConfirm,
    pages,
    extraPagesCount,
    totalPages,
    filesSummary: totalFileCount > 0 ? summarizeFiles(filesNames, totalFileBytes, language) : undefined,
    staysOut,
    wontMove,
    hasNetworkNote,
    omittedNote: buildOmittedNote(plan, language),
    canChooseDestination: opts.onBoard,
    currentBoardDisabledWhy: opts.currentBoardDisabledWhy ?? opts.hereWontFit,
    destination: opts.destination,
    boardName: defaultBoardName,
    showBoardNameInput,
    nameTaken,
    primaryLabel: opts.replanning ? word('bring.replanning', language) : primaryLabel,
    primaryDisabled: !!opts.replanning || !!nameTaken,
    replanning: !!opts.replanning,
    undoNote,
    progress: opts.progress,
    outcome: opts.outcome ? buildOutcomeView(opts.outcome, plan.boards, language) : undefined,
  };
}

function staysOutListHtml(items: readonly StaysOutItem[], title: string): string {
  if (!items.length) return '';
  return `<section class="ui-bi-sec ui-bi-sec-out"><h3 class="ui-bi-sec-title"><span>${esc(title)}</span><span class="ui-bi-count">${items.length}</span></h3><ul class="ui-bi-outs">${items.map(it => `<li class="ui-bi-out">${icon('circle-minus', 'ui-icon ui-icon-sm')}<span>${it.name ? `<code>${esc(it.name)}</code>` : ''}<span class="ui-bi-out-why">${esc(it.sentence)}</span>${it.by ? `<small>${esc(it.by)}</small>` : ''}</span></li>`).join('')}</ul></section>`;
}

function outcomeBodyHtml(outcome: BringInOutcomeView): string {
  const rows = outcome.rows.map(r => `<li class="ui-bi-res is-${r.status}">${icon(r.status === 'done' ? 'circle-check' : r.status === 'stopped' ? 'circle-minus' : 'triangle-alert', 'ui-icon ui-icon-sm')}<span><b>${esc(r.name)}</b><small>${esc(r.detail)}</small></span></li>`).join('');
  return `<div class="ui-bi-outcome" data-bring-in-outcome="partial"><div class="ui-banner ui-banner-warn">${icon('triangle-alert', 'ui-icon ui-icon-sm')}<div class="ui-banner-body ui-bi-banner-stack"><strong class="ui-banner-title">${esc(outcome.title)}</strong>${outcome.note ? `<span class="ui-banner-text">${esc(outcome.note)}</span>` : ''}</div></div><ul class="ui-bi-res-list">${rows}</ul></div>`;
}

function outcomeFootHtml(outcome: BringInOutcomeView, language: Language): string {
  return `<footer class="ui-bi-foot"><span class="ui-bi-push"></span>${outcome.hasNewBoards ? `<button type="button" class="ui-btn ui-btn-secondary ui-btn-md" data-action="home">${esc(word('bring.goHome', language))}</button>` : ''}<button type="button" class="ui-btn ui-btn-primary ui-btn-md" data-action="close-modal" data-first-focus>${esc(word('bring.close', language))}</button></footer>`;
}

export function bringInSheetHtml(vm: BringInView, language: Language): string {
  if (vm.kind === 'refusal') {
    const details = vm.details.length ? staysOutListHtml(vm.details, word('bring.staysOut', language)) : '';
    const actions = vm.pickerAction
      ? `<button type="button" class="ui-btn ui-btn-quiet ui-btn-md" data-action="close-modal">${esc(word('bring.cancel', language))}</button><button type="button" class="ui-btn ui-btn-primary ui-btn-md" data-action="${esc(vm.pickerAction)}" data-first-focus>${esc(vm.pickerLabel ?? word('bring.pickFolderBtn', language))}</button>`
      : `<button type="button" class="ui-btn ui-btn-primary ui-btn-md" data-action="close-modal" data-first-focus>${esc(word('bring.close', language))}</button>`;
    return `<div class="ui-bi-sheet ui-bi-refusal" data-bring-in-sheet="refusal"><div class="ui-bi-refusal-body">${icon(vm.icon, 'ui-icon ui-bi-refusal-ic')}<h2 class="ui-bi-refusal-title">${esc(vm.title)}</h2><p class="ui-bi-refusal-text">${esc(vm.message)}</p>${details}</div><footer class="ui-bi-foot"><span class="ui-bi-push"></span>${actions}</footer></div>`;
  }

  if (vm.kind === 'tree') {
    const busy = !!vm.progress;
    const head = `<header class="ui-bi-head"><span class="ui-bi-ic">${icon('folders', 'ui-icon ui-icon-sm')}</span><span class="ui-bi-title"><h2>${esc(vm.title)}</h2><small>${esc(vm.kindLabel)}</small></span>${busy ? '' : `<button type="button" class="ui-icon-btn" data-action="close-modal" aria-label="${esc(word('bring.close', language))}">${icon('x', 'ui-icon')}</button>`}</header>`;
    if (vm.outcome) {
      return `<div class="ui-bi-sheet" data-bring-in-sheet="tree">${head}<div class="ui-bi-body">${outcomeBodyHtml(vm.outcome)}</div>${outcomeFootHtml(vm.outcome, language)}</div>`;
    }
    const rows = vm.rows.map(r => `<li class="ui-bi-prow${r.disabled ? ' is-off' : ''}${r.isWarn ? ' is-warn' : ''}${r.stateKind ? ` is-${r.stateKind}` : ''}" data-bring-in-row="${esc(r.key)}"><label class="ui-check"><input type="checkbox" class="ui-check-input" data-bring-in-folder="${esc(r.key)}"${r.checked ? ' checked' : ''}${r.disabled || busy ? ' disabled' : ''}><span class="ui-check-box">${icon('check', 'ui-icon ui-icon-xs')}</span><span class="ui-check-label"><b>${esc(r.label)}</b><small>${esc(r.pagesLabel)}</small></span></label>${r.stateLabel ? `<span class="ui-bi-pstate">${esc(r.stateLabel)}</span>` : ''}${r.note ? `<p class="ui-bi-pnote">${icon(r.isWarn ? 'triangle-alert' : 'info', 'ui-icon ui-icon-xs')}<span>${esc(r.note)}</span></p>` : ''}</li>`).join('');
    const foot = busy
      ? `<footer class="ui-bi-foot"><div class="ui-bi-busy" role="status" aria-live="polite"><span class="ui-progress"><span class="ui-progress-bar" style="width:${vm.progress!.percent}%"></span></span><span class="ui-bi-busy-text">${esc(vm.progress!.text)}</span></div><span class="ui-bi-push"></span>${vm.progress!.canStop ? `<button type="button" class="ui-btn ui-btn-secondary ui-btn-md" data-action="bring-in-stop">${icon('square', 'ui-icon ui-icon-xs')}<span>${esc(word('bring.stop', language))}</span></button>` : ''}</footer>`
      : `<footer class="ui-bi-foot"><span class="ui-bi-push"></span><button type="button" class="ui-btn ui-btn-quiet ui-btn-md" data-action="close-modal">${esc(word('bring.cancel', language))}</button><button type="button" class="ui-btn ui-btn-primary ui-btn-md" data-action="bring-in-apply" data-first-focus${vm.primaryDisabled ? ' disabled' : ''}>${esc(vm.primaryLabel)}</button></footer>`;
    return `<div class="ui-bi-sheet" data-bring-in-sheet="tree">${head}<p class="ui-bi-sum">${esc(vm.summary)}</p><div class="ui-bi-body"><ul class="ui-bi-prows">${rows}</ul>${staysOutListHtml(vm.staysOut, word('bring.staysOut', language))}${vm.omittedNote ? `<p class="ui-bi-note">${esc(vm.omittedNote)}</p>` : ''}</div>${foot}</div>`;
  }

  // Look sheet
  const busy = !!vm.progress;
  const head = `<header class="ui-bi-head"><span class="ui-bi-ic">${icon(vm.icon, 'ui-icon ui-icon-sm')}</span><span class="ui-bi-title"><h2>${esc(vm.title)}</h2><small>${esc(vm.kindLabel)}</small></span>${busy ? '' : `<button type="button" class="ui-icon-btn" data-action="close-modal" aria-label="${esc(word('bring.close', language))}">${icon('x', 'ui-icon')}</button>`}</header>`;
  if (vm.outcome) {
    return `<div class="ui-bi-sheet" data-bring-in-sheet="look">${head}<div class="ui-bi-body">${outcomeBodyHtml(vm.outcome)}</div>${outcomeFootHtml(vm.outcome, language)}</div>`;
  }
  const splitBanner = vm.splitNotice
    ? `<div class="ui-banner ui-banner-warn ui-bi-split">${icon('triangle-alert', 'ui-icon ui-icon-sm')}<div class="ui-banner-body"><span class="ui-banner-text">${esc(vm.splitNotice)}</span></div></div>`
    : '';
  const pagesList = `<section class="ui-bi-sec"><h3 class="ui-bi-sec-title"><span>${esc(word('bring.pages', language))}</span><span class="ui-bi-count">${vm.totalPages}</span></h3><ul class="ui-bi-pgs">${vm.pages.map(p => `<li class="ui-bi-pg"><span class="ui-bi-pg-badge" aria-hidden="true">${icon('file-code-2', 'ui-icon ui-icon-sm')}</span><span class="ui-bi-pg-tx"><b>${esc(p.name)}</b><small>${esc(p.file)} · ${p.width} · ${esc(p.bytesText)}</small>${p.hasRemoteScript ? `<small class="ui-bi-pg-warn">${icon('triangle-alert', 'ui-icon ui-icon-xs')}<span>${esc(word('bring.pgWarn', language))}</span></small>` : ''}</span></li>`).join('')}${vm.extraPagesCount ? `<li class="ui-bi-pg-more">${esc(word('bring.morePages', language, {n: String(vm.extraPagesCount)}))}</li>` : ''}</ul></section>`;
  const filesSec = vm.filesSummary
    ? `<section class="ui-bi-sec"><h3 class="ui-bi-sec-title">${esc(word('bring.filesWith', language))}</h3><p class="ui-bi-with">${esc(vm.filesSummary)}</p></section>`
    : '';
  const staysOutSec = staysOutListHtml(vm.staysOut, word('bring.staysOut', language));
  const wontMoveSec = vm.wontMove.length || vm.hasNetworkNote
    ? `<section class="ui-bi-sec ui-bi-sec-out">${vm.wontMove.length ? `<h3 class="ui-bi-sec-title"><span>${esc(word('bring.wontMove', language))}</span><span class="ui-bi-count">${vm.wontMove.length}</span></h3><ul class="ui-bi-outs">${vm.wontMove.map(w => `<li class="ui-bi-out is-half">${icon('triangle-alert', 'ui-icon ui-icon-sm')}<span><code>${esc(w.url)}</code><span class="ui-bi-out-why">${esc(w.sentence)}</span>${w.by ? `<small>${esc(w.by)}</small>` : ''}</span></li>`).join('')}</ul>` : ''}<p class="ui-bi-remote">${icon('wifi-off', 'ui-icon ui-icon-sm')}<span>${esc(word('bring.noNetwork', language))}</span></p></section>`
    : '';
  const whereSec = (vm.canChooseDestination || vm.showBoardNameInput) && !busy
    ? `<div class="ui-bi-where">${vm.canChooseDestination ? `<span class="ui-bi-where-lb">${esc(word('bring.where', language))}</span><div class="ui-seg ui-bi-seg" role="radiogroup" aria-label="${esc(word('bring.where', language))}"><button type="button" class="ui-seg-item" role="radio" data-action="bring-in-where" data-where="current" aria-checked="${vm.destination === 'current'}"${vm.currentBoardDisabledWhy ? ` aria-disabled="true" data-why="${esc(vm.currentBoardDisabledWhy)}"` : ''}${vm.replanning ? ' disabled' : ''}>${esc(word('bring.whereHere', language))}</button><button type="button" class="ui-seg-item" role="radio" data-action="bring-in-where" data-where="new" aria-checked="${vm.destination === 'new'}"${vm.replanning ? ' disabled' : ''}>${esc(word('bring.whereNew', language))}</button></div>` : ''}${vm.showBoardNameInput ? `<label class="ui-input ui-input-sm ui-bi-name"><span class="ui-bi-field-k">${esc(word('bring.boardName', language))}</span><input id="bring-in-board-name" type="text" maxlength="100" autocomplete="off" value="${esc(vm.boardName)}" aria-describedby="bring-in-name-why"${vm.nameTaken ? ' aria-invalid="true"' : ''}></label><p class="ui-bi-name-why" id="bring-in-name-why" role="status"${vm.nameTaken ? '' : ' hidden'}>${esc(vm.nameTaken ?? '')}</p>` : ''}</div>`
    : '';
  const foot = busy
    ? `<footer class="ui-bi-foot"><div class="ui-bi-busy" role="status" aria-live="polite"><span class="ui-progress"><span class="ui-progress-bar" style="width:${vm.progress!.percent}%"></span></span><span class="ui-bi-busy-text">${esc(vm.progress!.text)}</span></div><span class="ui-bi-push"></span>${vm.progress!.canStop ? `<button type="button" class="ui-btn ui-btn-secondary ui-btn-md" data-action="bring-in-stop">${icon('square', 'ui-icon ui-icon-xs')}<span>${esc(word('bring.stop', language))}</span></button>` : ''}</footer>`
    : `<footer class="ui-bi-foot">${vm.undoNote ? `<span class="ui-bi-foot-note">${icon('undo-2', 'ui-icon ui-icon-sm')}<span>${esc(vm.undoNote)}</span></span>` : '<span class="ui-bi-push"></span>'}<button type="button" class="ui-btn ui-btn-quiet ui-btn-md" data-action="close-modal">${esc(word('bring.cancel', language))}</button><button type="button" class="ui-btn ui-btn-primary ui-btn-md" data-action="bring-in-apply" data-first-focus${vm.primaryDisabled ? ' disabled' : ''}${vm.replanning ? ' aria-busy="true"' : ''}>${esc(vm.primaryLabel)}</button></footer>`;
  return `<div class="ui-bi-sheet" data-bring-in-sheet="look">${head}<p class="ui-bi-sum">${esc(vm.summary)}</p>${vm.landedNote ? `<p class="ui-bi-note" data-bring-in-landed>${esc(vm.landedNote)}</p>` : ''}${splitBanner}<div class="ui-bi-body">${pagesList}${filesSec}${staysOutSec}${wontMoveSec}${vm.omittedNote ? `<p class="ui-bi-note">${esc(vm.omittedNote)}</p>` : ''}</div>${whereSec}${foot}</div>`;
}

export function dropOverlayHtml(where: 'board' | 'home', state: 'valid' | 'refused', language: Language, reason?: string): string {
  const refused = state === 'refused';
  const ic = refused ? 'circle-minus' : 'folder-down';
  const text = refused
    ? (reason || word(where === 'home' ? 'bring.dropHomeUnsupported' : 'bring.dropUnsupported', language))
    : word(where === 'home' ? 'bring.dropHome' : 'bring.dropBoard', language);
  return `<div class="ui-scrim ui-bi-drop${where === 'home' ? ' is-home' : ''}${refused ? ' is-no' : ''}" data-bring-in-drop="${state}" aria-live="polite"><div class="ui-bi-drop-pill"><span class="ui-bi-drop-ic">${icon(ic, 'ui-icon')}</span><span class="ui-bi-drop-tx">${esc(text)}</span></div></div>`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The day a page came in, on the person's own calendar, as the mock writes it: "11월 30일" / "30 Nov". */
export function localDay(at: string, language: Language): string | undefined {
  const when = /^\d{4}-\d{2}-\d{2}T/.test(at) ? new Date(at) : undefined;
  if (!when || Number.isNaN(when.getTime())) return undefined;
  return word('bring.originDay', language, {month: language === 'ko' ? String(when.getMonth() + 1) : MONTHS[when.getMonth()], day: String(when.getDate())});
}

export function pageOriginHtml(origin: PageImportOrigin, language: Language): string {
  const rows: [string, string][] = [[word('bring.originFile', language), `<code>${esc(origin.file)}</code>`]];
  if (origin.folder) rows.push([word('bring.originFolder', language), esc(origin.folder)]);
  if ((origin.at && localDay(origin.at, language)) || origin.via) {
    const parts: string[] = [];
    const day = origin.at ? localDay(origin.at, language) : undefined;
    if (day) parts.push(day);
    if (origin.via) {
      parts.push(word(
        origin.via === 'drop' ? 'bring.originViaDrop' : origin.via === 'open' ? 'bring.originViaOpen' : 'bring.originViaPick',
        language,
      ));
    }
    rows.push([word('bring.originWhen', language), esc(parts.join(' · '))]);
  }
  if (origin.files?.length) {
    const sum = summarizeFiles(origin.files, undefined, language);
    if (sum) rows.push([word('bring.originWith', language), esc(sum)]);
  }
  return `<section class="inspector-section ui-bi-origin"><h2>${esc(word('bring.originTitle', language))}</h2><dl class="ui-frame-dl">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl></section>`;
}
