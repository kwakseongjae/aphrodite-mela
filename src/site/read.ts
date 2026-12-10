// Reading someone else's page without running it (0.3-H4). The page, and each stylesheet, picture and font it names, comes
// through the native reader one address at a time (src-tauri/src/site.rs: every check on every hop, one operation's budgets).
// Here what came back becomes what the import engine already reads: files keyed by their absolute address, with relative
// references resolved against the final address and any <base href>. So resolvePage and rewriteCss inline the sheets, put
// pictures and fonts in by hash, and leave frames, video and sound as written. Nothing of the page can run: strip() takes its
// scripts and every other way to run code out first. Nothing is recorded until landSite, which is the person's import-html
// press, in one undoable change.
import {refusal, type Dispatch} from '../agent/dispatch';
import {carriedNow} from '../board-file';
import {htmlProblem, MAX_PAGE_HTML} from '../free-page';
import {attr, decode, elements, inDocument, metadata, type Element} from '../import/document';
import {IMPORT_HTML, place, type GrantedFiles, type ImportTarget, type PreparedDocument} from '../import/html';
import {resolvePage} from '../import/page';
import {ImportFiles, References, type NetworkReference} from '../import/references';
import postcss from 'postcss';
import values from 'postcss-value-parser';
import {siteCard, type SiteCard} from './card';
import {keepCard, notPerson, openSite, type Purpose, type SiteTransport} from './native';

export type {Purpose} from './native';
/** Where a landed page came from. Written only by the person's landing. */
export type SiteOrigin = {address: string; finalAddress: string; fetchedAt: string; kind: 'other-site'};
export type NotFetched = 'script' | 'frame' | 'video' | 'audio';
export type SiteIssue = {address: string; code: string; kind?: 'stylesheet' | 'file' | 'font' | NotFetched};
/** What strip() took out of a fetched page, by kind. External scripts are also never fetched (notFetched.script). */
export type Removed = {externalScripts: number; inlineScripts: number; handlers: number; javascriptUrls: number; refreshes: number; bases: number; srcdocs: number};
/** What did not come and why, as codes; the screens write the sentences. */
export type SiteReport = {
  notFetched: Record<NotFetched, number>;
  removed: Removed;
  fetched: {stylesheets: number; files: number; bytes: number};
  issues: SiteIssue[];
  overflow: number;
};
export type SiteProgress = {step: 'page'} | {step: 'styles' | 'files'; done: number; of: number} | {step: 'card'};
export type PreparedSite = {
  purpose: Purpose;
  origin: SiteOrigin;
  /** The page as it would land: shown behind the wall first (its pictures by transport.media), recorded only by landSite. */
  document: PreparedDocument;
  /** The pictures and fonts the page names, by hash: held by the reading until landSite publishes them. */
  media: string[];
  /** The page as fetched and decoded, and its stylesheets' texts: read by the card, never shown and never landed. */
  page: string;
  sheets: {url: string; text: string}[];
  report: SiteReport;
  transport: SiteTransport;
};
export type LandedSite = {page: {id: string; name: string}; origin: SiteOrigin; files: {count: number; bytes: number}; report: SiteReport; finishIssue?: {code: string}};

export const MAX_ISSUES = 128;
const code = (error: unknown) => typeof error === 'string' && /^[a-z_]{2,40}$/.test(error) ? error : 'io';

/** Absolute addresses by number. A synthetic name `uN/r.css` stands for address N in the engine's file and folder logic. */
class Addresses {
  private readonly index = new Map<string, number>();
  private readonly list: {asked: string; final?: string}[] = [];
  constructor(private readonly page: string) {}
  name(url: string) {
    let id = this.index.get(url);
    if (id === undefined) { id = this.list.length; this.list.push({asked: url}); this.index.set(url, id); }
    return 'u' + id + '/r.css';
  }
  private entry(name: string) {
    const m = /^u(\d+)(?:\/|$)/.exec(name);
    return m ? this.list[Number(m[1])] : undefined;
  }
  address(name: string) { return this.entry(name)?.asked ?? ''; }
  arrived(name: string, final: string) { const e = this.entry(name); if (e) e.final = final; }
  /** What a folder of the engine stands for: the page, or the final address of the resource it holds. */
  base(directory: string) { const e = directory ? this.entry(directory) : undefined; return e ? e.final ?? e.asked : this.page; }
}

/** Every reference in a fetched sheet made absolute against that sheet's final address, so one left as written means the same wherever the sheet lands. */
function absolute(css: string, base: string): string {
  let root;
  try { root = postcss.parse(css); } catch { return css; }
  // Only where CSS names an address: url(), the strings of image-set(), and the string an @import starts with.
  const fix = (value: string, imports = false) => {
    const parsed = values(value);
    let changed = false;
    const set = (target: values.Node | undefined) => {
      if (!target || (target.type !== 'word' && target.type !== 'string')) return;
      const raw = target.value.trim();
      if (!raw || /\\/.test(raw) || /^(?:[a-z][\w+.-]*:|#)/i.test(raw)) return;
      try { target.value = new URL(raw, base).href; changed = true; } catch { return; }
      if (target.type === 'word') Object.assign(target, {type: 'string', quote: '"'});
    };
    parsed.walk(node => {
      if (node.type !== 'function') return;
      if (node.value.toLowerCase() === 'url') { if (node.nodes.length === 1) set(node.nodes[0]); return false; }
      if (/image-set$/i.test(node.value)) for (const n of node.nodes) if (n.type === 'string') set(n);
    });
    if (imports) set(parsed.nodes.find(n => n.type !== 'space' && n.type !== 'comment'));
    return changed ? values.stringify(parsed.nodes) : value;
  };
  root.walkDecls(decl => { decl.value = fix(decl.value); });
  root.walkAtRules(/^import$/i, rule => { rule.params = fix(rule.params, true); });
  return root.toString();
}

class SiteReferences extends References {
  readonly sheets: {url: string; text: string}[] = [];
  private readonly failed = new Map<string, string>();
  private inlined = 0;
  constructor(source: ImportFiles, private readonly book: Addresses, private readonly charsets: Map<string, string | null | undefined>,
    private readonly purpose: Purpose, private readonly blocked: Set<string>, private readonly room: number,
    private readonly issue: (issue: SiteIssue) => void) {
    super(source, ({name, code}) => issue({address: name, code}));
  }

  // A fetched sheet's references are absolute (above), so a skipped one never changes meaning when its sheet is inlined:
  // the engine's undo for relative references left in another folder has nothing to guard here.
  skip(name: string, code: string) { this.issue({address: name, code}); }

  address(url: string, directory: string | null) {
    const raw = url.trim();
    // Someone else's page cannot name a file on the person's board or machine.
    if (/^(?:media|page|file|asset):/i.test(raw) || /^https?:\/\/asset\.localhost(?:[/:?#]|$)/i.test(raw)) return {kind: 'outside'} as const;
    if (!raw || /^(?:[#?]|data:)/i.test(raw)) return {kind: 'keep'} as const;
    let to: URL;
    try { to = new URL(raw, this.book.base(directory ?? '')); } catch { return {kind: 'outside'} as const; }
    if (to.protocol !== 'https:' && to.protocol !== 'http:') return {kind: 'keep'} as const;
    const fragment = to.hash;
    to.hash = '';
    return {kind: 'local', name: this.book.name(to.href), fragment} as const;
  }

  // Scripts are never located, so never fetched or inlined; the scan has counted them.
  locate(url: string, directory: string | null, kind: NetworkReference['kind'] = 'other') {
    return kind === 'script' ? undefined : super.locate(url, directory, kind);
  }

  async text(name: string, url: string, tag: 'script' | 'style', fallback: string) {
    if (tag !== 'style') return undefined;
    let bytes: Uint8Array;
    try { bytes = await this.source.read(name, 'style'); } catch (error) { this.issue({address: url, code: code(error), kind: 'stylesheet'}); return undefined; }
    const charset = this.charsets.get(name) ?? fallback;
    let length = 0;
    try { length = decode(bytes, 'css', charset).text.length; } catch { /* the engine reports it */ }
    if (this.inlined + length > this.room) { this.issue({address: url, code: 'page_full', kind: 'stylesheet'}); return undefined; }
    const sheet = await super.text(name, url, tag, charset);
    if (!sheet) return undefined;
    this.inlined += sheet.text.length;
    const text = absolute(sheet.text, this.book.base(name));
    this.sheets.push({url: this.book.base(name), text});
    return {...sheet, text};
  }

  async media(url: string, directory: string | null, kind: NetworkReference['kind'] = 'other'): Promise<string> {
    const to = this.address(url, directory);
    if (to.kind === 'outside') { this.issue({address: url, code: 'outside'}); return '#'; }
    // Video and sound are counted by the scan and never fetched; a reading fetches no pictures or fonts at all.
    if (to.kind !== 'local' || this.blocked.has(to.name) || this.purpose === 'read') return url;
    const failed = this.failed.get(to.name);
    if (failed) { this.issue({address: url, code: failed, kind: kind === 'font' ? 'font' : 'file'}); return url; }
    if (!this.locate(url, directory, kind)) return url;
    try {
      const file = await this.source.binary(to.name);
      this.names.add(to.name);
      this.files.set(file.sha, file.bytes);
      return 'media:' + file.sha + to.fragment;
    } catch (error) {
      this.failed.set(to.name, code(error));
      this.issue({address: url, code: code(error), kind: kind === 'font' ? 'font' : 'file'});
      return url;
    }
  }
}

const ADDRESSES = new Set(['src', 'href', 'xlink:href', 'poster', 'data', 'action', 'formaction', 'background']);
/** Someone else's page cannot name a file on the person's board or one of their pages: such an address is written as `#`. */
function ownNames(source: string, nodes: Element[], issue: (issue: SiteIssue) => void): string {
  const edits: {start: number; end: number; value: string}[] = [];
  for (const e of nodes) for (const a of e.attrs) {
    const key = a.prefix ? a.prefix + ':' + a.name : a.name, at = e.sourceCodeLocation?.attrs?.[key];
    if (!ADDRESSES.has(key) || !at || !/^\s*(?:media|page):/i.test(a.value)) continue;
    edits.push({start: at.startOffset, end: at.endOffset, value: key + '="#"'});
    issue({address: a.value, code: 'outside'});
  }
  let out = '', from = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) { out += source.slice(from, edit.start) + edit.value; from = edit.end; }
  return out + source.slice(from);
}

/** Attributes a browser follows as an address, an SVG animation's values among them. */
const FOLLOWED = new Set(['href', 'xlink:href', 'src', 'action', 'formaction', 'data', 'poster', 'background', 'cite', 'longdesc', 'lowsrc', 'dynsrc', 'to', 'from', 'values', 'by']);
/** A javascript: address as a browser reads one: leading controls and spaces dropped, tabs and newlines dropped anywhere. */
const scripted = (value: string) => /^javascript:/i.test(value.replace(/[\t\n\r]/g, '').replace(/^[\x00-\x20]+/, ''));

/**
 * Nothing of a fetched page can run (planner's ruling, 2026-12-10). Its scripts are remote scripts, inline or not. So every
 * script element goes, in any case and any namespace, and so does every on… attribute, every javascript: address, every
 * frame's inline document, a refresh that would send the page elsewhere, and the base. The base's href is handed back to
 * resolve the page's own addresses, and nothing on the board resolves through it. This is one place, before the page is
 * planned, so the preview and the landing get the same document. A person's own files never come this way.
 */
function strip(source: string, removed: Removed, issue: (issue: SiteIssue) => void): {source: string; base?: string} {
  const cuts: {start: number; end: number}[] = [];
  let base: string | undefined, until = 0;
  for (const e of elements(source)) {
    const loc = e.sourceCodeLocation!;
    if (loc.startOffset < until) continue;
    const equiv = e.tagName === 'meta' ? attr(e, 'http-equiv')?.trim().toLowerCase() : undefined;
    if (e.tagName === 'script' || e.tagName === 'base' || equiv === 'refresh' || equiv === 'set-cookie') {
      if (e.tagName === 'script') {
        const src = attr(e, 'src') ?? e.attrs.find(a => a.name === 'href')?.value;
        if (src === undefined) removed.inlineScripts++;
        else { removed.externalScripts++; issue({address: src, code: 'not_fetched', kind: 'script'}); }
      } else if (e.tagName === 'base') {
        removed.bases++;
        if (base === undefined && attr(e, 'href') !== undefined && inDocument(e)) base = attr(e, 'href');
      } else removed.refreshes++;
      cuts.push({start: loc.startOffset, end: loc.endOffset});
      until = loc.endOffset;
      continue;
    }
    for (const a of e.attrs) {
      const key = a.prefix ? a.prefix + ':' + a.name : a.name, at = loc.attrs?.[key];
      if (!at) continue;
      if (/^on/i.test(a.name)) removed.handlers++;
      else if (key === 'srcdoc') removed.srcdocs++;
      else if (FOLLOWED.has(key) && scripted(a.value)) removed.javascriptUrls++;
      else continue;
      cuts.push({start: at.startOffset, end: at.endOffset});
    }
  }
  let out = '', from = 0;
  for (const cut of cuts.sort((a, b) => a.start - b.start)) {
    if (cut.start < from) continue;
    out += source.slice(from, cut.start);
    from = cut.end;
  }
  return {source: out + source.slice(from), base};
}

/** What the page names that is never fetched: frames, video and sound. Scripts are already gone (strip). */
function scan(nodes: Element[], base: string, book: Addresses, issue: (issue: SiteIssue) => void) {
  const notFetched: Record<NotFetched, number> = {script: 0, frame: 0, video: 0, audio: 0};
  const blocked = new Set<string>();
  const named = (value: string | undefined, kind: NotFetched, block = false) => {
    if (value === undefined || !value.trim()) return;
    notFetched[kind]++;
    issue({address: value, code: 'not_fetched', kind});
    try { const to = new URL(value.trim(), base); to.hash = ''; if (block && /^https?:$/.test(to.protocol)) blocked.add(book.name(to.href)); } catch { /* not an address */ }
  };
  for (const e of nodes) {
    const parent = (e.parentNode as Element | null)?.tagName;
    if (['iframe', 'frame', 'embed'].includes(e.tagName)) named(attr(e, 'src'), 'frame');
    else if (e.tagName === 'object') named(attr(e, 'data'), 'frame');
    else if (e.tagName === 'video' || e.tagName === 'audio') named(attr(e, 'src'), e.tagName, true);
    else if ((e.tagName === 'source' || e.tagName === 'track') && (parent === 'video' || parent === 'audio')) named(attr(e, 'src'), parent, true);
    else if (e.tagName === 'source' && parent !== 'picture') named(attr(e, 'src'), 'video', true);
  }
  return {notFetched, blocked};
}

/**
 * Opens an address and prepares its page, for the person only: an agent, a forged person or nobody is refused before any
 * request. Reading ('read') fetches the page and its stylesheets; bringing in ('bring') also fetches its pictures and fonts.
 * Fails with a code when the page itself cannot come (an address code, a fetch code, or the engine's too_large, empty,
 * not_html, invalid_html). A resource that cannot come never fails the page: it is in the report.
 */
export async function prepareSite(address: string, purpose: Purpose, dispatch: Dispatch | undefined,
  options: {onProgress?: (progress: SiteProgress) => void} = {}): Promise<PreparedSite> {
  if (notPerson(dispatch)) throw 'person_only';
  const {page, transport} = await openSite(address, purpose, dispatch);
  try {
    options.onProgress?.({step: 'page'});
    const {text: decoded, encoding} = decode(page.body, 'html', 'utf-8', {charset: page.charset});
    if (decoded.length > MAX_PAGE_HTML) throw 'too_large';
    if (!decoded.trim()) throw 'empty';
    if (!/^\s*</.test(decoded) || (!elements(decoded).length && !/^\s*<!doctype\s+html[\s>]/i.test(decoded))) throw 'not_html';
    const removed: Removed = {externalScripts: 0, inlineScripts: 0, handlers: 0, javascriptUrls: 0, refreshes: 0, bases: 0, srcdocs: 0};
    const report: SiteReport = {notFetched: {script: 0, frame: 0, video: 0, audio: 0}, removed,
      fetched: {stylesheets: 0, files: 0, bytes: page.body.length}, issues: [], overflow: 0};
    const issue = (found: SiteIssue) => { if (report.issues.length < MAX_ISSUES) report.issues.push(found); else report.overflow++; };
    const stripped = strip(decoded, removed, issue);
    const source = ownNames(stripped.source, elements(stripped.source), issue), nodes = elements(source);
    const {name, width} = metadata(nodes);
    // The page's own addresses resolve against its base when that is a web address; the base itself is gone from the page.
    let base = page.finalAddress;
    try {
      const to = stripped.base === undefined ? undefined : new URL(stripped.base.trim(), page.finalAddress);
      if (to && /^https?:$/.test(to.protocol)) base = to.href;
    } catch { /* not an address: the page's own address stands */ }
    const book = new Addresses(base);
    const {notFetched, blocked} = scan(nodes, base, book, issue);
    report.notFetched = {...notFetched, script: removed.externalScripts};
    const links = nodes.filter(e => e.tagName === 'link' && (attr(e, 'rel') ?? '').toLowerCase().split(/\s+/).includes('stylesheet')).length;
    const charsets = new Map<string, string | null | undefined>();
    const progress = {styles: 0, files: 0};
    const files: GrantedFiles = {names: [],
      async read(name, kind) {
        if (kind !== 'style') throw 'not_fetched';
        const got = await transport.style(book.address(name));
        book.arrived(name, got.finalAddress);
        charsets.set(name, got.charset);
        report.fetched.stylesheets++;
        report.fetched.bytes += got.body.length;
        options.onProgress?.({step: 'styles', done: ++progress.styles, of: Math.max(links, progress.styles)});
        return got.body;
      },
      async media(name) {
        const got = await transport.file(book.address(name));
        book.arrived(name, got.finalAddress);
        report.fetched.files++;
        report.fetched.bytes += got.bytes;
        options.onProgress?.({step: 'files', done: ++progress.files, of: progress.files});
        return {sha: got.sha, mime: got.mime, bytes: got.bytes};
      },
    };
    const held = new ImportFiles(files);
    const refs = new SiteReferences(held, book, charsets, purpose, blocked, MAX_PAGE_HTML - source.length, issue);
    const html = await resolvePage(source, nodes, refs, encoding);
    const media = [...new Set([...refs.names].flatMap(name => held.media.get(name)?.sha ?? []))];
    if (htmlProblem(html)) throw 'invalid_html';
    const host = new URL(page.finalAddress).host;
    return {
      purpose, media, page: decoded, sheets: refs.sheets, report, transport,
      origin: {address: page.address, finalAddress: page.finalAddress, fetchedAt: new Date().toISOString(), kind: 'other-site'},
      document: {file: host, bytes: page.body.length, title: name, width, html, names: refs.names, files: refs.files},
    };
  } catch (error) {
    await transport.close().catch(() => undefined);
    throw error;
  }
}

/** The card of a prepared page: measured values and labelled guesses (./card.ts). */
export function cardOf(site: PreparedSite, readAt = site.origin.fetchedAt): SiteCard {
  return siteCard({page: site.page, sheets: site.sheets, address: site.origin.address, finalAddress: site.origin.finalAddress, readAt});
}

/** Reads a site for its card alone: the page and its stylesheets, nothing landed and nothing kept open. */
export async function readSite(address: string, dispatch: Dispatch | undefined, options: {onProgress?: (progress: SiteProgress) => void} = {}) {
  const site = await prepareSite(address, 'read', dispatch, options);
  try {
    options.onProgress?.({step: 'card'});
    return {card: cardOf(site), origin: site.origin, report: site.report};
  } finally { await site.transport.close().catch(() => undefined); }
}

/** Keeps a card with its address in the archive, by the person's shell only (src-tauri/src/references.rs). */
export async function keepSiteCard(card: SiteCard, dispatch: Dispatch | undefined, project?: string) {
  if (notPerson(dispatch)) throw 'person_only';
  return keepCard({kind: 'link', url: card.identity.address, title: card.identity.title.value ?? '', addedBy: 'human'}, card, dispatch, project);
}

/**
 * Where a landed page keeps its origin. On this base no page field carries one: the field is the planner's to name (the
 * bring-in screens are adding importOrigin on another branch). Until it is named, the origin goes back in the result only.
 */
function writeOrigin(_page: {id: string}, _origin: SiteOrigin) { /* the page field is pending: see STATUS-H4.md */ }

/**
 * Lands a prepared page on the current board as a free page, in one undoable change, on the person's import-html row, with
 * its pictures and fonts published by hash. An agent, a forged person or nobody is refused before anything is staged.
 */
export async function landSite(site: PreparedSite, dispatch: Dispatch | undefined, target: ImportTarget): Promise<LandedSite> {
  if (!dispatch || refusal(dispatch, IMPORT_HTML)) throw 'person_only';
  if (site.purpose !== 'bring') throw 'not_in_reading';
  const board = target.current().id;
  const shas = site.media;
  let staged: Awaited<ReturnType<SiteTransport['stage']>> = [], kept: string[] = [], landed: LandedSite | undefined, refused: string | undefined;
  try {
    staged = shas.length ? await site.transport.stage(shas) : [];
    target.commit(() => {
      const project = target.current();
      if (project.id !== board) { refused = 'board_changed'; return; }
      const placed = place(project, [site.document], target);
      if ('code' in placed) { refused = placed.code; return; }
      project.pages = placed.project.pages;
      project.space = placed.project.space;
      const page = project.pages[project.pages.length - 1];
      writeOrigin(page, site.origin);
      carriedNow(project, shas);
      kept = shas;
      landed = {page: {id: page.id, name: page.name}, origin: site.origin, report: site.report,
        files: {count: shas.length, bytes: shas.reduce((sum, sha) => sum + (site.document.files.get(sha) ?? 0), 0)}};
    }, dispatch, IMPORT_HTML);
  } finally {
    // As importHtml: a page that landed stays landed when settling its files fails, and says so; an earlier error is never masked.
    const accepted = new Set(kept);
    try { await site.transport.finish(staged.flatMap(f => f.receipt ? [[f.receipt, accepted.has(f.sha)] as [string, boolean]] : [])); }
    catch (error) { if (landed) landed.finishIssue = {code: code(error)}; }
  }
  if (!landed) throw refused ?? 'io';
  return landed;
}
