/**
 * The board file: one board, as a zip, to hand to someone else's Aphrodite and open there as it was,
 * scripts and all (0.3-P3). `board.json` is the project without its pages' html, `pages/<id>.html` each html
 * page's document, `media/<sha256>.<extension>` each file the board names and `ledger/changes.json` its history.
 *
 * A file that comes in is someone else's, and nothing in it is taken on its word. Names are read off a list,
 * never used as a path: anything else, a folder climbed out of, a link, a name twice, refuses the whole file.
 * Every size is added up from the zip's own directory before a byte is unpacked, and no entry unpacks past
 * the size it declared or a cap of its own. The project is read by parseProject, each page by htmlProblem,
 * each file by its first bytes and the hash of its bytes, which must be its name, and the history by
 * readLedger. A received board is always a new board: a new id, and a choice it carries is the other copy's.
 */
import {Inflate, strFromU8, strToU8, zipSync, type Zippable} from 'fflate';
import {LEFT_OUT_ALL, MAX_LEFT_OUT, MAX_PROJECT, parseProject, uid, type Project} from './model';
import {filesNamed, htmlProblem, isFreePage, MAX_PAGE_HTML, mediaExtension, mediaNamed, sniffBoardFile, sniffMedia, type FrameHost} from './free-page';
import {LEDGER_BUDGET, readLedger} from './ledger/types';
import {fitSaved} from './ledger/ledger';
import {MAX_EXPORT_FILE} from './page-export';
import {savedText, utf8Length} from './workspace/library';
import {localRefsIn} from './design/local-images';
import {vouch} from './choice/choice';
import {asSent, type Sent} from './sent';
import {boardKinds, type BoardKind} from './workspace/kinds';
import {halfPairIn} from './text';
import {boardScheme} from './board-scheme.mjs';
import named from '../src-tauri/board-file.json';

/**
 * What a board file is called, in the one place it is named (src-tauri/board-file.json): its extension, MIME type
 * and macOS document type. Rust reads the same file, and tests hold tauri.conf.json to it.
 */
export const BOARD_FILE: {extension: string; mime: string; type: string; name: string; description: string} = named;
/** The file name a board goes out as: what `fileName` makes of it, with the board file's extension. */
export const isBoardFileName = (name: string) => name.toLowerCase().endsWith(`.${BOARD_FILE.extension}`);
/** The most a board file may be, packed and unpacked alike, in bytes: what any file the app writes to send may be (src-tauri/src/opened.rs refuses a bigger one the same). */
export const MAX_BOARD_FILE = MAX_EXPORT_FILE;
const MAX_ENTRIES = 2_000;
/** How much packed data is unpacked at a time, so an entry that runs on past what it declared is stopped within a few megabytes. */
const PIECE = 4096;

export class BoardFileError extends Error {}
const refuse = (why: string): never => { throw new BoardFileError(why); };

const FOLDERS = ['pages/', 'media/', 'ledger/', 'local/'];
const PAGE = /^pages\/(\d{4})\.html$/;
/** The entry an html page travels in: its place in the board, never its id, so ids that differ only in case both travel. */
const pageEntry = (index: number) => `pages/${String(index + 1).padStart(4, '0')}.html`;
/** board.json says which board file format it is; a reader refuses a newer one by name (0.3-P3-fix2 #6). */
const FORMAT_KEY = 'aphroditeBoardFile';
/** What the board was kept as where it was sent from (src/workspace/kinds.ts): information, never what it is here. */
const KIND_KEY = 'aphroditeSentAs';
export const BOARD_FILE_FORMAT = 1;
/**
 * What a board file's texts may come to, in characters, read as they are unpacked and counted the same by the writer
 * (0.3-P3-fix3 #6): what a project holds, and the file's own envelope (its format) on top. The texts are the project's
 * words less what JSON adds around them, so a project a save holds always fits.
 */
const MAX_TEXTS = MAX_PROJECT + JSON.stringify({[FORMAT_KEY]: BOARD_FILE_FORMAT, [KIND_KEY]: 'record'}).length;
const MEDIA = /^media\/([0-9a-f]{64})\.(png|jpg|gif|webp|mp4|webm|woff2?|ttf|otf|wav|ogg|mp3)$/;
/** A picture from the image library a section page shows (`local:<id>`), carried by its id: what src-tauri/src/image_library.rs keeps, at most 12 MB. */
const LOCAL = /^local\/([0-9a-f]{16})\.(png|jpg|webp)$/;
const MAX_LOCAL_BYTES = 12 * 1024 * 1024;
/** All of a board's words together, board.json and its pages, in bytes: a project's most characters at three bytes each. */
export const MAX_BOARD_WORDS = 3 * MAX_PROJECT;
const isWords = (name: string) => name === 'board.json' || PAGE.test(name);
/** The most bytes an entry may unpack to, by its name; undefined for a name a board file does not have. A text's cap is its cap in characters at three bytes each, the most UTF-8 spends on one. */
function entryCap(name: string, mediaBytes: number): number | undefined {
  if (name === 'board.json') return 3 * MAX_PROJECT;
  if (name === 'ledger/changes.json') return 3 * LEDGER_BUDGET;
  if (PAGE.test(name)) return 3 * MAX_PAGE_HTML;
  if (MEDIA.test(name)) return mediaBytes;
  if (LOCAL.test(name)) return MAX_LOCAL_BYTES;
  return undefined;
}

/**
 * What a board file may hold, one rule for the writer and the reader alike (0.3-P3-fix1): how many entries, each
 * within the cap its name has, all of them together and the words among them within theirs. With `packed`, the zip
 * around them is counted too, its headers and the most deflating a text can add, so a file the writer makes is one
 * the reader takes.
 */
export function checkEntries(entries: {name: string; size: number}[], mediaBytes: number, {packed = false}: {packed?: boolean} = {}): void {
  if (entries.length > MAX_ENTRIES) refuse(`it has ${entries.length} entries; a board file has at most ${MAX_ENTRIES.toLocaleString('en')}`);
  let total = 0, words = 0, file = 22;
  for (const {name, size} of entries) {
    const cap = entryCap(name, mediaBytes);
    if (cap === undefined) refuse(`${name.slice(0, 80)} is not something a board file holds`);
    if (size > cap!) refuse(`${name} unpacks to ${size.toLocaleString('en')} bytes; it may be at most ${cap!.toLocaleString('en')}`);
    total += size;
    if (isWords(name)) words += size;
    file += 30 + 46 + 2 * name.length + size + (MEDIA.test(name) || LOCAL.test(name) ? 0 : Math.ceil(size / 16_000) * 5 + 16);
  }
  if (total > MAX_BOARD_FILE) refuse(`it unpacks to more than ${MAX_BOARD_FILE.toLocaleString('en')} bytes; a board file holds at most ${MAX_BOARD_FILE.toLocaleString('en')}`);
  if (words > MAX_BOARD_WORDS) refuse(`its words come to more than ${MAX_BOARD_WORDS.toLocaleString('en')} bytes, more than one board holds`);
  if (packed && file > MAX_BOARD_FILE) refuse(`the board comes to more than ${MAX_BOARD_FILE.toLocaleString('en')} bytes as one file; a board file holds at most ${MAX_BOARD_FILE.toLocaleString('en')}`);
}

const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(bytes: Uint8Array): number { let c = -1; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }

type Entry = {name: string; method: number; crc: number; packed: number; size: number; at: number};
/**
 * The entries of a zip, read off its central directory and checked before anything is unpacked: only names a
 * board file has, each once (in any case), no link and nothing encrypted, stored or deflated only, every size
 * within its cap and all of them together within MAX_BOARD_FILE. `read` unpacks one entry, to no more than
 * the size it declared, and checks it against its CRC.
 */
export function readZip(bytes: Uint8Array, mediaBytes: number): {names: string[]; read: (name: string, progress?: (unpacked: number) => void) => Uint8Array} {
  if (bytes.length > MAX_BOARD_FILE) refuse(`the file is ${bytes.length.toLocaleString('en')} bytes; a board file holds at most ${MAX_BOARD_FILE.toLocaleString('en')}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true), u32 = (at: number) => view.getUint32(at, true);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) if (u32(at) === 0x06054b50 && at + 22 + u16(at + 20) === bytes.length) { end = at; break; }
  if (end < 0) refuse('it is not a zip file');
  const count = u16(end + 10), dirSize = u32(end + 12), dirAt = u32(end + 16);
  if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count) refuse('a zip in several parts is not a board file');
  if (count === 0xffff || dirAt === 0xffffffff || dirSize === 0xffffffff) refuse('a zip64 file is not a board file');
  if (count > MAX_ENTRIES) refuse(`it has ${count} entries; a board file has at most ${MAX_ENTRIES.toLocaleString('en')}`);
  if (dirAt + dirSize > end) refuse('its directory runs past where it ends');
  const entries = new Map<string, Entry>(), seen = new Set<string>();
  let total = 0, at = dirAt;
  for (let i = 0; i < count; i++) {
    if (at + 46 > dirAt + dirSize || u32(at) !== 0x02014b50) refuse('its directory is broken');
    const madeBy = u16(at + 4) >> 8, flags = u16(at + 8), method = u16(at + 10), crc = u32(at + 16), packed = u32(at + 20), size = u32(at + 24);
    const nameLength = u16(at + 28), extra = u16(at + 30), comment = u16(at + 32), disk = u16(at + 34), mode = u32(at + 38) >>> 16, local = u32(at + 42);
    if (at + 46 + nameLength > dirAt + dirSize) refuse('its directory is broken');
    const raw = bytes.subarray(at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extra + comment;
    if (!raw.every(b => b > 0x20 && b < 0x7f)) refuse('an entry has a name that is not plain text');
    const name = String.fromCharCode(...raw);
    if (seen.has(name.toLowerCase())) refuse(`it has ${name} twice`);
    seen.add(name.toLowerCase());
    if (madeBy === 3 && (mode & 0o170000) === 0o120000) refuse(`${name} is a link`);
    // A folder's own entry holds nothing; one that does is not a folder.
    // A folder's own entry is held to what every entry is (0.3-R): not encrypted, packed as a board file packs, no CRC for
    // nothing, and its header where the directory says, naming it.
    if (FOLDERS.includes(name)) {
      if (size !== 0 || packed > 2) refuse(`${name} is a folder with something in it`);
      if (flags & 1 || (method !== 0 && method !== 8) || disk || crc !== 0) refuse(`${name} is not a folder a board file holds`);
      if (local + 30 + name.length > dirAt || u32(local) !== 0x04034b50 || u16(local + 26) !== name.length || String.fromCharCode(...bytes.subarray(local + 30, local + 30 + name.length)) !== name) refuse(`${name} does not match its directory`);
      continue;
    }
    const cap = entryCap(name, mediaBytes);
    if (cap === undefined) refuse(`${name.slice(0, 80)} is not something a board file holds`);
    if (flags & 1) refuse(`${name} is encrypted`);
    if (method !== 0 && method !== 8) refuse(`${name} is packed in a way a board file is not`);
    if (disk || packed === 0xffffffff || size === 0xffffffff) refuse(`${name} is in a zip64 part`);
    if (size > cap!) refuse(`${name} unpacks to ${size.toLocaleString('en')} bytes; it may be at most ${cap!.toLocaleString('en')}`);
    if (method === 0 && packed !== size) refuse(`${name} says two sizes`);
    total += size;
    if (total > MAX_BOARD_FILE) refuse(`it unpacks to more than ${MAX_BOARD_FILE.toLocaleString('en')} bytes`);
    if (local + 30 > dirAt) refuse(`${name} starts past its data`);
    entries.set(name, {name, method, crc, packed, size, at: local});
  }
  // The words are counted before any is unpacked: a small file can declare a great deal of text.
  checkEntries([...entries.values()], mediaBytes);
  const read = (name: string, progress?: (unpacked: number) => void): Uint8Array => {
    const e = entries.get(name) ?? refuse(`it has no ${name}`);
    if (u32(e.at) !== 0x04034b50 || u16(e.at + 26) !== e.name.length || String.fromCharCode(...bytes.subarray(e.at + 30, e.at + 30 + e.name.length)) !== e.name) refuse(`${name} does not match its directory`);
    const from = e.at + 30 + u16(e.at + 26) + u16(e.at + 28);
    if (from + e.packed > dirAt) refuse(`${name} runs past its data`);
    const data = bytes.subarray(from, from + e.packed);
    let out: Uint8Array;
    if (e.method === 0) out = data;
    else {
      out = new Uint8Array(e.size);
      let filled = 0, ended = false;
      const inflate = new Inflate((chunk, final) => {
        progress?.(filled + chunk.length);
        if (filled + chunk.length > e.size) refuse(`${name} unpacks past the ${e.size.toLocaleString('en')} bytes it declared`);
        out.set(chunk, filled); filled += chunk.length; if (final) ended = true;
      });
      try { for (let i = 0; i < data.length; i += PIECE) inflate.push(data.subarray(i, i + PIECE), i + PIECE >= data.length); }
      catch (error) { if (error instanceof BoardFileError) throw error; refuse(`${name} could not be unpacked`); }
      if (!ended || filled !== e.size) refuse(`${name} unpacks to less than it declared`);
    }
    if (crc32(out) !== e.crc) refuse(`${name} is not what its directory says`);
    return out;
  };
  return {names: [...entries.keys()], read};
}

const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, '0')).join('');
const json = (input: Uint8Array | string, what: string): unknown => { try { return JSON.parse(typeof input === 'string' ? input : strFromU8(input)); } catch { return refuse(`${what} is not JSON`); } };
/** A page's text as it was written, a byte order mark at its front included. */
const plain = (bytes: Uint8Array) => new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
/** Where in a project (or what reads as one) half a surrogate pair stands on its own, said by page name: "the page \"Home\", its html". */
export function halfPairWhere(value: {pages?: unknown}): string | undefined {
  const at = halfPairIn(value);
  if (!at) return undefined;
  const page = /^pages\[(\d+)\]\.?(.*)$/.exec(at), pages = Array.isArray(value.pages) ? value.pages as {name?: unknown}[] : [];
  return page ? `the page "${String(pages[Number(page[1])]?.name ?? page[1]).slice(0, 80)}", its ${page[2] || 'text'}` : `the board's ${at}`;
}
/**
 * The id the image library gives a picture (src-tauri/src/image_library.rs content_id): 64-bit FNV-1a over its
 * bytes, as 16 hex digits. Worked in two 32-bit halves: the prime is 2^40 + 0x1b3.
 */
export function contentId(bytes: Uint8Array): string {
  let lo = 0x84222325, hi = 0xcbf29ce4;
  for (let i = 0; i < bytes.length; i++) {
    lo = (lo ^ bytes[i]) >>> 0;
    const low = lo * 0x1b3;
    hi = (Math.imul(hi, 0x1b3) + ((lo << 8) >>> 0) + Math.floor(low / 0x1_0000_0000)) >>> 0;
    lo = low >>> 0;
  }
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}
const MEDIA_NAMED = /media:([0-9a-f]{64})(?![0-9a-f])/g, LOCAL_NAMED = /local:([0-9a-f]{16})(?![0-9a-f])/g;

export {filesNamed};

/**
 * What goes out of a board (0.3-R ④): the host and the library lookup an export is given, holding back the files the
 * board came without (`leftOut`), as if this Mac had none of them, so a board file, a handoff or a page sent on never carries
 * them; `withheld` is filled with those an export asked for, for it to say how many it left out. What the board shows
 * is not changed: the frames are given the host as it is.
 */
export function outgoing<H extends Pick<FrameHost, 'stat' | 'read'>>(project: Project, host: H, local?: (id: string) => Promise<{bytes: Uint8Array; mime: string} | undefined>): {host: H; local?: (id: string) => Promise<{bytes: Uint8Array; mime: string} | undefined>; withheld: Set<string>; holds: (file: string) => boolean; all: boolean} {
  const without = new Set(project.leftOut ?? []), all = without.has(LEFT_OUT_ALL), withheld = new Set<string>();
  const holds = (file: string) => all || without.has(file), held = (file: string) => { if (!holds(file)) return false; withheld.add(file); return true; };
  // What a frame would draw is held back the same way, for a picture of the board that goes out (an agent's render, 0.3-R fix 2 #14).
  const drawn = host as H & Partial<Pick<FrameHost, 'frameCost' | 'frameMedia' | 'mediaUrl'>>;
  return {
    host: {...host, stat: async (sha: string) => held(sha) ? undefined : host.stat(sha), read: async (sha: string) => held(sha) ? undefined : host.read(sha),
      ...(drawn.frameCost ? {frameCost: async (sha: string) => held(sha) ? undefined : drawn.frameCost!(sha)} : {}),
      ...(drawn.frameMedia ? {frameMedia: async (sha: string) => held(sha) ? undefined : drawn.frameMedia!(sha)} : {}),
      ...(drawn.mediaUrl ? {mediaUrl: async (sha: string) => held(sha) ? undefined : drawn.mediaUrl!(sha)} : {})},
    ...(local ? {local: async (id: string) => held(`local:${id}`) ? undefined : local(id)} : {}),
    withheld, holds, all,
  };
}
/** What goes out with a board and what is held back, by the lookups its export makes (0.3-R fix 2 #18): the notice before an export counts from this. */
export async function outgoingCount(board: Project, go: {host: Pick<FrameHost, 'stat'>; local?: (id: string) => Promise<{bytes: Uint8Array; mime: string} | undefined>; holds: (file: string) => boolean; all: boolean}): Promise<{count: number; bytes: number; locals: number; held: number; all: boolean; pictures: number}> {
  // Counted by the lookups the exports make (0.3-R fix 3 #11): a library picture is counted only if it can be read, and
  // `pictures` leaves out the videos a handoff leaves out.
  let count = 0, bytes = 0, held = 0, pictures = 0, locals = 0;
  for (const sha of filesNamed(board)) { const file = await go.host.stat(sha); if (file) { count++; bytes += file.bytes; if (file.mime.startsWith('image/')) pictures++; } else if (go.holds(sha)) held++; }
  for (const id of localRefsIn(board)) { if (go.holds(`local:${id}`)) held++; else if (!go.local || await go.local(id)) locals++; }
  return {count, bytes, locals, held, all: go.all, pictures};
}
/**
 * Why an agent may not put `file` on the board (0.3-R fix 3 #7): one the board came without stays held back until the person
 * places it themselves, so an agent cannot let it go out, by its library id, by its hash or as a picture under another name.
 */
export function heldFromAgent(project: Project, file: string): string | undefined {
  if (!project.leftOut?.includes(file)) return undefined;
  return `this board came without ${file.startsWith('local:') ? `the library picture ${file.slice('local:'.length)}` : `the file media:${file}`}, so it does not go out with the board. Only the person can put it back, by placing it on the board themselves; ask them to.`;
}
/** Files put on the board directly, by the person or an agent (a drop, a paste, media_add, a picture added to the library): they come off the list. */
export function carriedNow(project: Project, files: string[]): boolean {
  if (!project.leftOut || project.leftOut.includes(LEFT_OUT_ALL)) return false;
  const kept = project.leftOut.filter(f => !files.includes(f));
  if (kept.length === project.leftOut.length) return false;
  if (kept.length) project.leftOut = kept; else delete project.leftOut;
  return true;
}

/** What a board file was read into: the project, never yet saved anywhere, the files it carried and those left out and why. */
export type ReadBoard = {
  /** What it was kept as where it was sent from, to say; here it starts as a draft, as every board does. */
  sentAs: BoardKind;
  project: Project; files: number; left: {file: string; why: string}[];
  /** The image library's pictures it carried, for the caller to put in this board's library once the board is in. */
  pictures: {id: string; mime: string; name: string; read: () => Uint8Array}[];
  /**
   * Puts the files it carried on this Mac. If one cannot be put, or the board then cannot go in the library, the files
   * already put stay where they are, named by no board (0.3-P3-fix4): removing them could remove one another board
   * has come to rely on, leaving them costs only disk.
   */
  place: () => Promise<void>;
};
const digest = async (bytes: Uint8Array) => hex(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));

/**
 * A board file's bytes from a file the person gave (the picker, a drop on the board): its size is looked at before a
 * byte is read, the same cap Finder's files meet (src-tauri/src/opened.rs), so a file too big is never read (0.3-P3-fix4).
 */
export async function boardFileBytes(file: {size: number; arrayBuffer(): Promise<ArrayBuffer>}): Promise<Uint8Array> {
  if (file.size > MAX_BOARD_FILE) refuse(`the file is ${file.size.toLocaleString('en')} bytes; a board file holds at most ${MAX_BOARD_FILE.toLocaleString('en')}`);
  return new Uint8Array(await file.arrayBuffer());
}

/**
 * Reads a board file someone else made. Everything in it is read and checked before anything is put anywhere: its
 * pages, its history, and each file by its first bytes and the hash of its bytes, which must be its name. A file
 * that does not hold together refuses the whole board, and nothing has been placed. A carried file that is not what
 * its name says is left out and said so, as is one it names and did not carry; nothing the board says is rewritten.
 * The caller checks the board fits the library, then places its files (place) and adds it.
 */
export async function readBoardFile(bytes: Uint8Array, host: Pick<FrameHost, 'put' | 'maxBytes'>): Promise<ReadBoard> {
  const zip = readZip(bytes, host.maxBytes);
  if (!zip.names.includes('board.json')) refuse('it has no board.json');
  const read = new Set<string>();
  const take = (name: string) => { read.add(name); return zip.read(name); };
  // Characters are counted as each text is unpacked, and the file is refused the moment they pass what a board holds.
  let characters = 0;
  const count = (text: string, what: string) => { characters += text.length; if (characters > MAX_TEXTS) refuse(`its words come to more than ${MAX_TEXTS.toLocaleString('en')} characters by ${what}, more than one board holds`); return text; };
  const raw = json(count(strFromU8(take('board.json')), 'board.json'), 'board.json') as {pages?: unknown; [key: string]: unknown};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.pages)) refuse('board.json is not a board');
  const format = raw[FORMAT_KEY];
  if (typeof format === 'number' && format > BOARD_FILE_FORMAT) refuse(`it was made by a newer Aphrodite (board file format ${format}); this one reads format ${BOARD_FILE_FORMAT}`);
  if (format !== BOARD_FILE_FORMAT) refuse('board.json does not say it is a board file this Aphrodite reads');
  const sentAs = boardKinds.find(k => k === raw[KIND_KEY]) ?? 'draft';
  delete raw[FORMAT_KEY]; delete raw[KIND_KEY];
  // What a file says about approval, its own id and its history is not read from board.json: a received
  // board is new, was approved nowhere on this Mac, and its history comes from ledger/ alone.
  delete raw.approvedFingerprint; delete raw.approvedBefore; delete raw.ledger; delete raw.leftOut;
  // The board is measured with the id it was written with, so one a save held still fits (0.3-P3-fix4); it is given
  // its own new id once read. An id a board could not have is measured as a new one.
  if (typeof raw.id !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(raw.id)) raw.id = uid();
  for (const [i, page] of (raw.pages as {id?: unknown; kind?: unknown; html?: unknown}[]).entries()) {
    if (!page || typeof page !== 'object') continue;
    delete page.html;
    if (page.kind !== 'html') continue;
    const name = pageEntry(i);
    if (!zip.names.includes(name)) refuse(`the page ${String(page.id).slice(0, 80)} has no html in the file`);
    let html: string;
    try { html = plain(take(name)); } catch (error) { if (error instanceof BoardFileError) throw error; refuse(`${name} is not UTF-8 text`); }
    count(html!, name);
    const problem = htmlProblem(html!);
    if (problem) refuse(`${name}: ${problem}`);
    page.html = html!;
  }
  const history = zip.names.includes('ledger/changes.json') ? json(count(strFromU8(take('ledger/changes.json')), 'ledger/changes.json'), 'ledger/changes.json') as {changes?: unknown} : undefined;
  // A change made in the other copy is that copy's, whoever it says made it: never this Mac's person or agents.
  // Marked before the history is read, so each change is counted with the mark.
  if (history && Array.isArray(history.changes)) for (const c of history.changes as {author?: Record<string, unknown>}[]) if (c && typeof c === 'object' && c.author && typeof c.author === 'object') c.author.elsewhere = true;
  // Half a surrogate pair is looked for in the values themselves: written out as JSON it is an escape, and looks whole.
  const half = halfPairWhere({...raw, ...(history ? {ledger: history} : {})});
  if (half) refuse(`${half} holds half of a surrogate pair on its own, which this Mac cannot save`);
  // What it received is kept word for word (0.3-P3-fix2 #5): a file it names but did not carry is said in `left`,
  // and shows wherever this Mac has the same file, as media are found by what they hold.
  const text = JSON.stringify({...raw, ...(history ? {ledger: history} : {})});
  const left: ReadBoard['left'] = [];
  const carried = new Map(zip.names.flatMap(n => { const m = MEDIA.exec(n); return m ? [[m[1], n] as const] : []; }));
  const verified: [string, string, string][] = [];
  for (const sha of new Set([...text.matchAll(MEDIA_NAMED)].map(m => m[1]))) {
    const name = carried.get(sha);
    if (!name) { left.push({file: sha, why: 'the file does not carry it'}); continue; }
    const data = take(name), mime = sniffBoardFile(data.subarray(0, 16));
    if (!mime || mediaExtension(mime) !== MEDIA.exec(name)![2]) { left.push({file: sha, why: 'it is not the picture, video, font or sound its name says'}); continue; }
    if (await digest(data) !== sha) { left.push({file: sha, why: 'its bytes are not the ones its name was made from'}); continue; }
    verified.push([sha, name, mime]);
  }
  const pictures: ReadBoard['pictures'] = [];
  const carriedLocal = new Map(zip.names.flatMap(n => { const m = LOCAL.exec(n); return m ? [[m[1], n] as const] : []; }));
  for (const id of new Set([...text.matchAll(LOCAL_NAMED)].map(m => m[1]))) {
    const name = carriedLocal.get(id);
    if (!name) { left.push({file: `local:${id}`, why: 'the file does not carry it'}); continue; }
    const data = take(name), mime = sniffMedia(data.subarray(0, 16));
    if (!mime || !['image/png', 'image/jpeg', 'image/webp'].includes(mime) || mediaExtension(mime) !== LOCAL.exec(name)![2]) { left.push({file: `local:${id}`, why: 'it is not the picture its name says'}); continue; }
    if (contentId(data) !== id) { left.push({file: `local:${id}`, why: 'its bytes are not the ones its name was made from'}); continue; }
    pictures.push({id, mime, name, read: () => zip.read(name)});
  }
  // Every entry is one the board names, and every one has been read and its CRC checked: a file holding anything else is not a board file.
  const stray = zip.names.find(n => !read.has(n));
  if (stray) refuse(`it holds ${stray.slice(0, 80)}, which the board does not name`);
  // The design first, then its history, held to what a saved project holds the way a save holds it (fitSaved).
  let project: Project;
  try {
    project = parseProject(JSON.stringify(raw));
    // The choice it carries is the other copy's, whoever it names: nobody here made it (src/choice/choice.ts).
    vouch(project, new Date().toISOString(), 'file');
    const ledger = history ? readLedger(history) : undefined;
    if (ledger) { project.ledger = ledger; fitSaved(project); }
    // Read again from the text it would be written as (0.3-R fix 3 #12): a history with no room left goes, not the board.
    project = parseProject(savedText(project));
    project.id = uid();
  } catch (error) { refuse(`board.json: ${error instanceof Error ? error.message : String(error)}`); }
  // What it came without, as this reader found it (0.3-R ④): shown wherever this Mac has it, never sent on with the board.
  if (left.length) project!.leftOut = [...new Set(left.map(l => l.file))];
  // A list that would be cut is no list: such a board is refused, never sent on with files it named and did not carry (0.3-R fix 2 #13).
  if ((project!.leftOut?.length ?? 0) > MAX_LEFT_OUT) refuse(`it names ${project!.leftOut!.length.toLocaleString('en')} files it does not carry; a board can keep a list of at most ${MAX_LEFT_OUT.toLocaleString('en')}`);
  // Held to the cap as it is written, its new id and that list in it (0.3-R fix 2 #19): a board that does not fit is refused here, before a file is placed.
  const saved = savedText(project!), length = saved.length;
  if (length > MAX_PROJECT) refuse(`board.json: with the id it is given here${project!.leftOut ? ' and the files it came without listed' : ''} the board would be ${length.toLocaleString('en')} characters; a board holds at most ${MAX_PROJECT.toLocaleString('en')}`);
  // The board given back is read from that text, so what is saved and what opens agree (0.3-R fix 3 #12).
  project = parseProject(saved);
  return {
    sentAs, project: project!, files: verified.length, left, pictures,
    place: async () => {
      for (const [sha, name, mime] of verified) {
        const stored = await host.put(new Blob([zip.read(name) as Uint8Array<ArrayBuffer>], {type: mime}));
        if (stored.sha !== sha) refuse(`${name} was kept under another name`);
      }
    },
  };
}

/**
 * Writes a board as a board file. Its entries are counted and measured first by the reader's own rule
 * (checkEntries), each file by what the host says it holds, and a board the reader would refuse is refused before
 * any file is read; the image library's pictures, small, are read first to be measured. Each html page is an entry
 * named by its place in the board (pages/0001.html), never by its id. A file the board names but does not have is
 * left out and said so.
 * That a board was approved on this Mac does not travel. The history does only when `history` asks for it, since the file is made to
 * be handed to someone else, and what else goes is `asSent`'s to say. The choices go with the pages kept beside them, inside
 * board.json, so an older Aphrodite still opens the file and reads no choice: all of them with the history, the standing one alone without it.
 */
export async function writeBoardFile(whole: Project, host: Pick<FrameHost, 'stat' | 'read'> & {local?: (id: string) => Promise<{bytes: Uint8Array; mime: string} | undefined>}, sent: Sent & {kind?: BoardKind} = {}): Promise<{bytes: Uint8Array; left: string[]}> {
  const project = asSent(whole, sent);
  const board = JSON.parse(JSON.stringify({...project, ledger: undefined, approvedBefore: undefined, leftOut: undefined})) as Project & Record<string, unknown>;
  board[FORMAT_KEY] = BOARD_FILE_FORMAT;
  if (sent.kind && sent.kind !== 'draft') board[KIND_KEY] = sent.kind;
  const texts: Record<string, string> = {};
  const half = halfPairWhere(project);
  if (half) refuse(`${half} holds half of a surrogate pair on its own, which no file can carry and no Mac can save. Write the whole character, or leave it out.`);
  for (const [i, page] of board.pages.entries()) if (isFreePage(page)) { texts[pageEntry(i)] = page.html; delete (page as {html?: string}).html; }
  texts['board.json'] = JSON.stringify(board);
  if (project.ledger) texts['ledger/changes.json'] = JSON.stringify(project.ledger);
  // The writer counts what the reader counts, and refuses what the reader would.
  const characters = Object.values(texts).reduce((n, t) => n + t.length, 0);
  if (characters > MAX_TEXTS) refuse(`its words come to ${characters.toLocaleString('en')} characters, more than one board holds`);
  const entries = Object.entries(texts).map(([name, text]) => ({name, size: utf8Length(text)}));
  // What it names is read off the board as it was when the writing began, before any wait (0.3-P3-fix3 #9).
  const locals = localRefsIn(project), named = filesNamed(project);
  const left: string[] = [], local: Zippable = {};
  for (const id of locals) {
    const got = await host.local?.(id), mime = got && sniffMedia(got.bytes.subarray(0, 16));
    if (!got || !mime || !['image/png', 'image/jpeg', 'image/webp'].includes(mime) || contentId(got.bytes) !== id) { left.push(`local:${id}`); continue; }
    const name = `local/${id}.${mediaExtension(mime)}`;
    entries.push({name, size: got.bytes.length});
    checkEntries(entries, MAX_BOARD_FILE, {packed: true});
    local[name] = [got.bytes, {level: 0}];
  }
  const sizes = new Map<string, {bytes: number; mime: string}>();
  for (const sha of named) { const file = await host.stat(sha); if (!file) left.push(sha); else { sizes.set(sha, file); entries.push({name: `media/${sha}.${mediaExtension(file.mime)}`, size: file.bytes}); } }
  try { checkEntries(entries, MAX_BOARD_FILE, {packed: true}); }
  catch (error) { if (error instanceof BoardFileError) refuse(`${error.message}. Take a video or two off the board, or send them apart.`); throw error; }
  const files: Zippable = {...local};
  for (const [name, text] of Object.entries(texts)) files[name] = strToU8(text);
  for (const [sha, file] of sizes) {
    const data = await host.read(sha), mime = data && sniffBoardFile(data.subarray(0, 16));
    if (!data || !mime || data.length !== file.bytes) { left.push(sha); continue; }
    files[`media/${sha}.${mediaExtension(mime)}`] = [data, {level: 0}];
  }
  return {bytes: zipSync(files, {level: 6}), left};
}

/**
 * An address that opens a board, and a page on it, in the app: `aphrodite://open?board=<id>&page=<id>`. It
 * names what to open and nothing else, so reading one opens and never edits: a link with anything more,
 * a path or a file among it, is not read at all. src-tauri/src/opened.rs reads it the same (tests/support/open-links.json).
 */
export type OpenLink = {board: string; page?: string};
const ID = /^[a-zA-Z0-9_-]{1,200}$/;
export function readOpenLink(href: string, scheme = boardScheme): OpenLink | undefined {
  if (href.length > 1000 || !href.toLowerCase().startsWith(scheme + ':') || !/^:\/\/open\/?\?/i.test(href.slice(scheme.length))) return undefined;
  const query = href.slice(href.indexOf('?') + 1);
  if (query.includes('#')) return undefined;
  const got: Record<string, string> = {};
  for (const pair of query.split('&')) {
    const [key, value, more] = pair.split('=');
    if (more !== undefined || value === undefined || (key !== 'board' && key !== 'page') || key in got || !ID.test(value)) return undefined;
    got[key] = value;
  }
  return got.board ? {board: got.board, ...(got.page ? {page: got.page} : {})} : undefined;
}
export function openLink(board: string, page?: string, scheme = boardScheme): string {
  return `${scheme}://open?board=${board}${page ? `&page=${page}` : ''}`;
}
