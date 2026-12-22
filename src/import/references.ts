// Resolve URL paths without a network or filesystem API. The native reader independently confines
// every open to its held directory. Query strings and fragments are never part of a disk filename.
import {MAX_PAGE_HTML, type StoredMedia} from '../free-page';
import {decode} from './document';
import type {GrantedFiles, Issue} from './html';

type Address = {kind: 'local'; name: string; fragment: string} | {kind: 'remote' | 'keep' | 'outside' | 'hidden'};
export function address(raw: string, directory: string, project?: string): Address {
  const url = raw.trim();
  if (/^(?:asset:|https?:\/\/asset\.localhost(?:[/:?#]|$))/i.test(url)) return {kind: 'outside'};
  if (/^(?:https?:|\/\/)/i.test(url)) return {kind: 'remote'};
  if (!url || /^(?:[#?]|data:|media:|page:)/i.test(url)) return {kind: 'keep'};
  let path: string;
  try { path = decodeURIComponent(url.split(/[?#]/, 1)[0]); } catch { return {kind: 'outside'}; }
  if (/^(?:\/|[a-z][\w+.-]*:)|[\\\x00-\x1f\x7f]/i.test(path)) return {kind: 'outside'};
  const parts = project ? [project] : [];
  for (const part of [...directory.split('/'), ...path.split('/')]) {
    if (part.startsWith('.') && part !== '.' && part !== '..') return {kind: 'hidden'};
    if (part === '..') { if (!parts.length) return {kind: 'outside'}; parts.pop(); }
    else if (part && part !== '.') parts.push(part);
  }
  // Keep display and grant names relative to the document's project.
  if (project) {
    if (parts[0] === project) parts.shift();
    else parts.unshift('..');
  }
  return {kind: 'local', name: parts.join('/'), fragment: url.match(/#.*$/)?.[0] ?? ''};
}
export const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

const codes = new Set(['not_html', 'invalid_html', 'outside', 'missing', 'denied', 'not_file', 'too_large', 'empty', 'unsupported', 'expired_grant', 'invalid_grant', 'person_only', 'invalid_name', 'hidden', 'changed', 'symlink', 'read_limit', 'copy_limit', 'window_destroyed', 'encoding', 'io']);
export const readCode = (error: unknown) => typeof error === 'string' && codes.has(error) ? error : 'io';

export const MAX_DOCUMENTS = 128;
export const MAX_DIAGNOSTICS = 128;
export const MAX_REFERENCES = 500;
export const READ_BYTES = 128 * 1024 * 1024;
export const COPY_BYTES = 100 * 1024 * 1024;
export type NetworkReference = {url: string; kind: 'script' | 'stylesheet' | 'font' | 'other'};

/** Names passed between the planner and a child grant are relative to that project. */
export function treePath(directory: string, name: string) {
  return name.startsWith('../') ? name.slice(3) : directory ? directory + '/' + name : name;
}

export class ReadBudget {
  private remaining = READ_BYTES;
  private readonly held = new Map<string, Set<number>>();

  allowance(key?: string) {
    return Math.max(this.remaining, ...(key === undefined ? [] : this.held.get(key) ?? []));
  }

  charge(size: number, key?: string) {
    const sizes = key === undefined ? undefined : this.held.get(key);
    if (sizes?.has(size)) return;
    if (size > this.remaining) throw 'read_limit';
    this.remaining -= size;
    if (key !== undefined) {
      if (sizes) sizes.add(size);
      else this.held.set(key, new Set([size]));
    }
  }
}

export const copyBudget = () => ({remaining: COPY_BYTES, hashes: new Set<string>()});
type Forecast = {read: ReadBudget; copy: ReturnType<typeof copyBudget>; directory?: string; siblings: boolean};

export class ImportFiles {
  readonly media = new Map<string, StoredMedia>();
  private readonly sheets = new Map<string, Promise<Uint8Array>>();
  private readonly reads: ReadBudget;
  private readonly copies: ReturnType<typeof copyBudget>;
  readonly siblings: boolean;
  constructor(readonly disk?: GrantedFiles, private readonly forecast?: Forecast) {
    this.reads = forecast?.read ?? new ReadBudget();
    this.copies = forecast?.copy ?? copyBudget();
    this.siblings = forecast?.siblings ?? !!disk;
  }

  private key(name: string) {
    if (this.forecast?.directory !== undefined) return treePath(this.forecast.directory, name);
  }

  async read(name: string, kind: 'document' | 'style' | 'script'): Promise<Uint8Array> {
    const cached = kind === 'style' && this.sheets.get(name);
    if (cached) return cached;
    const key = this.key(name), limit = this.reads.allowance(key);
    if (!limit) throw 'read_limit';
    const read = this.disk!.read(name, kind, limit).then(bytes => {
      this.reads.charge(bytes.length, key);
      return bytes;
    });
    if (kind === 'style') this.sheets.set(name, read);
    return read;
  }

  async binary(name: string) {
    const cached = this.media.get(name);
    if (cached) return cached;
    const key = this.key(name), read = this.reads.allowance(key);
    if (!read) throw 'read_limit';
    if (!this.forecast && !this.copies.remaining) throw 'copy_limit';
    const file = await this.disk!.media(name, this.forecast ? read : Math.min(this.copies.remaining, read));
    this.reads.charge(file.bytes, key);
    if (!this.forecast || !this.copies.hashes.has(file.sha)) {
      if (file.bytes > this.copies.remaining) throw 'copy_limit';
      this.copies.remaining -= file.bytes;
      if (this.forecast) this.copies.hashes.add(file.sha);
    }
    this.media.set(name, file);
    return file;
  }
}

export class References {
  readonly files = new Map<string, number>();
  readonly names = new Set<string>();
  private followed = 0;
  skippedCount = 0;
  remote = 0;
  readonly network = {script: 0, style: 0, font: 0, other: 0};
  remoteBase = false;
  noteNetwork(url: string, directory: string | null, kind: NetworkReference['kind'] = 'other', resolved = this.address(url, directory)) {
    const relativeToRemote = this.remoteBase && directory === null && url.trim() &&
      !/^(?:[a-z][\w+.-]*:|[?#]|\/\/)/i.test(url.trim());
    if (!relativeToRemote && resolved.kind !== 'remote') return;
    this.remote++;
    this.network[kind === 'stylesheet' ? 'style' : kind]++;
    this.onNetwork?.({url, kind});
  }
  private expanded = 0;
  constructor(readonly source: ImportFiles, private readonly report: (issue: Issue) => void,
    private readonly onNetwork?: (reference: NetworkReference) => void, private readonly projectDirectory?: string) {}

  address(url: string, directory: string | null) {
    return address(url, directory ?? '', this.projectDirectory);
  }

  checkpoint() {
    const names = new Set(this.names), files = new Map(this.files), expanded = this.expanded;
    return () => {
      this.expanded = expanded;
      for (const name of this.names) if (!names.has(name)) this.names.delete(name);
      for (const hash of this.files.keys()) if (!files.has(hash)) this.files.delete(hash);
    };
  }
  skip(name: string, code: string) { this.skippedCount++; this.report({name, code}); }
  locate(url: string, directory: string | null, kind: NetworkReference['kind'] = 'other') {
    const to = this.address(url, directory);
    this.noteNetwork(url, directory, kind, to);
    if (to.kind === 'outside' || to.kind === 'hidden') this.skip(url, to.kind);
    else if (to.kind === 'local') {
      if (directory === null) this.skip(url, 'outside_base');
      else if (!this.source.siblings) this.skip(url, 'no_folder');
      else if (this.followed >= MAX_REFERENCES) this.skip(url, 'reference_limit');
      else { this.followed++; return to; }
    }
    return undefined;
  }

  async media(url: string, directory: string | null, kind: NetworkReference['kind'] = 'other'): Promise<string> {
    const to = this.locate(url, directory, kind);
    if (!to) return portable(url);
    if (!/\.(?:png|jpe?g|gif|webp|mp4|webm|woff2?|ttf|otf|wav|ogg|mp3)$/i.test(to.name)) {
      this.skip(url, 'unsupported'); return portable(url);
    }
    try {
      const file = await this.source.binary(to.name);
      this.names.add(to.name);
      this.files.set(file.sha, file.bytes);
      return 'media:' + file.sha + to.fragment;
    } catch (error) { this.skip(url, readCode(error)); return portable(url); }
  }

  async text(name: string, url: string, tag: 'script' | 'style', fallback: string, transport?: {charset?: string | null}) {
    if (!(tag === 'style' ? /\.css$/i : /\.(?:js|mjs|cjs)$/i).test(name)) { this.skip(url, 'unsupported'); return; }
    let bytes: Uint8Array, decoded;
    try {
      bytes = await this.source.read(name, tag);
      decoded = decode(bytes, tag === 'style' ? 'css' : 'script', fallback, transport);
    } catch (error) { this.skip(url, readCode(error)); return; }
    const {text} = decoded;
    if (text.length > MAX_PAGE_HTML) { this.skip(url, 'too_large'); return; }
    // HTML raw text cannot represent an author-supplied closing tag unchanged.
    if (new RegExp(`</${tag}(?=[\\t\\n\\f\\r />])`, 'i').test(text)) { this.skip(url, 'raw_end_tag'); return; }
    this.expanded += text.length;
    if (this.expanded > MAX_PAGE_HTML) throw 'too_large';
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
    const sha = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    this.names.add(name);
    this.files.set(sha, bytes.length);
    return decoded;
  }
}

/** Machine addresses cannot be stored on any free page. Other refused resources stay behind the wall. */
export const portable = (url: string) => /^(?:file:|asset:|https?:\/\/asset\.localhost(?:[/:?#]|$))/i.test(url.trim()) ? '#' : url;
