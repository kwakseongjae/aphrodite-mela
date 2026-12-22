// Nothing of a fetched page can run, and nothing in it can point at the person's files (0.3-H4, its fix 1). The page is parsed
// into a tree, cleaned there and written out from the tree, so no cut can join two pieces of text into new markup and nothing
// parse5 dropped can come back as text. Cleaning runs again on its own output until a round changes nothing and the text is
// stable (bounded; past the bound the reading is refused). What is handed over is read once more, both ways a reader may parse
// it, and refused if anything could still run or load. A policy that forbids every script goes first in its head: a second
// lock that holds even if all of this missed something.
import {defaultTreeAdapter as tree, html as H, parse, serialize, type DefaultTreeAdapterTypes as T} from 'parse5';
import postcss, {type AtRule} from 'postcss';
import values from 'postcss-value-parser';

/** What was taken out, by kind. External scripts are also never fetched (the report's notFetched.script). */
export type Removed = {externalScripts: number; inlineScripts: number; handlers: number; scriptAddresses: number; refreshes: number;
  setCookies: number; bases: number; srcdocs: number; animations: number};
export const noneRemoved = (): Removed => ({externalScripts: 0, inlineScripts: 0, handlers: 0, scriptAddresses: 0, refreshes: 0,
  setCookies: 0, bases: 0, srcdocs: 0, animations: 0});
export type Found = (issue: {address: string; code: string; kind?: 'script'}) => void;
/** The policy every fetched page carries first in its head. With the frame's own policy both are enforced, so the stricter wins. */
export const LOCK = "script-src 'none'; object-src 'none'; base-uri 'none'";
/** Rounds of cleaning before a page that will not settle is refused (`unsafe_rounds`). Ordinary pages settle in two. */
export const ROUNDS = 4;

/** Attributes a browser loads or follows as an address. */
const ADDRESS = new Set(['href', 'xlink:href', 'src', 'srcset', 'imagesrcset', 'action', 'formaction', 'data', 'poster', 'background', 'cite',
  'longdesc', 'lowsrc', 'dynsrc', 'ping', 'manifest', 'codebase', 'archive', 'classid', 'profile', 'usemap']);
const ANIMATION = /^(?:animate|set|animatetransform|animatemotion)$/i;
/** An address as a browser reads it: tabs and newlines dropped anywhere, leading and trailing controls and spaces dropped. */
export const browserAddress = (value: string) => value.replace(/[\t\n\r]/g, '').replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '');
const scriptAddress = (value: string) => /^(?:javascript|vbscript):|^data:text\/html/i.test(browserAddress(value));
const MEDIA = /^media:([0-9a-f]{64})(?:#.*)?$/s;
type Attribute = T.Element['attrs'][number];
const keyOf = (a: Attribute) => a.prefix ? a.prefix + ':' + a.name : a.name;
const attrOf = (e: T.Element, name: string) => e.attrs.find(a => a.name.toLowerCase() === name)?.value;
const isElement = (node: T.ChildNode): node is T.Element => 'tagName' in node;

/** Every element under `parent`, template contents included; a copy, so the caller may detach as it goes. */
function elementsUnder(parent: T.ParentNode): T.Element[] {
  const out: T.Element[] = [], stack: T.ChildNode[] = [...parent.childNodes].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if (!isElement(node)) continue;
    out.push(node);
    const children = [...node.childNodes, ...(node.tagName === 'template' ? (node as T.Template).content.childNodes : [])];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return out;
}

/**
 * One round of cleaning, on the tree. Removes every script element (any case, any namespace, any type), every on… attribute,
 * every srcdoc, a script address (javascript:, vbscript:, data:text/html) in any address attribute or SVG animation value,
 * an animation that would write a link or a handler, a base (its href is handed back for resolving), a refresh, a set-cookie
 * and every <noscript>: the frame runs with scripts on, so its content is never shown, and leaving it would let a reader
 * with scripts off parse the page another way. An address naming the person's own files (media:, page:, file:, asset:)
 * is written `#`, unless it is a file this reading fetched (`known`). Returns how many things it changed.
 */
function clean(doc: T.Document, removed: Removed, found: Found, known: ReadonlySet<string>, base: {href?: string}): number {
  let changes = 0;
  const gone = new Set<T.Element>();
  for (const e of elementsUnder(doc)) {
    let p: T.ParentNode | null = e.parentNode, inside = false;
    for (; p && 'tagName' in p; p = p.parentNode) if (gone.has(p as T.Element)) { inside = true; break; }
    if (inside) continue;
    const tag = e.tagName.toLowerCase(), equiv = tag === 'meta' ? attrOf(e, 'http-equiv')?.trim().toLowerCase() : undefined;
    const target = ANIMATION.test(tag) ? (attrOf(e, 'attributename') ?? '').trim().toLowerCase() : '';
    let kind: keyof Removed | undefined;
    if (tag === 'script') {
      const src = attrOf(e, 'src') ?? attrOf(e, 'href');
      kind = src === undefined ? 'inlineScripts' : 'externalScripts';
      if (src !== undefined) found({address: src, code: 'not_fetched', kind: 'script'});
    } else if (tag === 'base') {
      kind = 'bases';
      if (base.href === undefined && attrOf(e, 'href') !== undefined) base.href = attrOf(e, 'href');
    } else if (equiv === 'refresh') kind = 'refreshes';
    else if (equiv === 'set-cookie') kind = 'setCookies';
    else if (ANIMATION.test(tag) && /^(?:href|xlink:href)$|^on/.test(target)) kind = 'animations';
    if (kind || tag === 'noscript') {
      if (kind) removed[kind]++;
      gone.add(e);
      tree.detachNode(e);
      changes++;
      continue;
    }
    const attrs: Attribute[] = [];
    for (const a of e.attrs) {
      const key = keyOf(a), address = browserAddress(a.value);
      if (/^on/i.test(a.name)) removed.handlers++;
      else if (key === 'srcdoc') removed.srcdocs++;
      else if ((ADDRESS.has(key) || /^(?:to|from|by)$/.test(key)) && scriptAddress(a.value)) removed.scriptAddresses++;
      else if (key === 'values' && a.value.split(';').some(scriptAddress)) removed.scriptAddresses++;
      else {
        const own = ADDRESS.has(key) && key !== 'srcset' && key !== 'imagesrcset' && /^(?:media|page|file|asset):|^https?:\/\/asset\.localhost(?:[/:?#]|$)/i.test(address);
        if (own && !(MEDIA.test(address) && known.has(MEDIA.exec(address)![1]))) {
          found({address: a.value, code: 'outside'});
          attrs.push({...a, value: '#'});
          changes++;
        } else attrs.push(a);
        continue;
      }
      changes++;
    }
    e.attrs = attrs;
  }
  return changes;
}

/** A picture written into the page as a data: address, kept only where it is shown as a picture: nothing in an image runs or loads. */
const DATA_PICTURE = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i;
/** A font written into a stylesheet, kept only in @font-face. */
const DATA_FONT = /^data:(?:font\/[\w.+-]+|application\/(?:font-woff|x-font-[\w.+-]+|vnd\.ms-fontobject))[;,]/i;
/** What a link the person may follow can be: nothing is loaded from it. */
const LINKS = ['https:', 'http:', 'mailto:'];
/** Where an address sits: a link, a picture, a font in @font-face, or anywhere else. */
type Where = 'link' | 'picture' | 'font' | 'other';

/** Whether an address may stay: a file this reading fetched, a fragment, a picture or font written in where it is one, or (on a link) an absolute https, http or mailto address. */
function allowed(value: string, where: Where, known: ReadonlySet<string>) {
  const address = browserAddress(value), media = MEDIA.exec(address);
  if (media) return known.has(media[1]) && address === value;
  if (address.startsWith('#')) return true;
  if (where === 'picture' || where === 'font') return DATA_PICTURE.test(address) || (where === 'font' && DATA_FONT.test(address));
  if (where !== 'link' || !/^(?:https?:\/\/|mailto:)/.test(value)) return false;
  try { return LINKS.includes(new URL(value).protocol); } catch { return false; }
}
const linkPlace = (e: T.Element, key: string) => (e.tagName === 'a' || e.tagName === 'area') && (key === 'href' || key === 'xlink:href');
/** Where a browser shows an address only as a picture: an img, a source inside a picture, an SVG image. */
const picturePlace = (e: T.Element, key: string) => (e.tagName === 'img' && (key === 'src' || key === 'srcset'))
  || (e.tagName === 'source' && (key === 'src' || key === 'srcset') && (e.parentNode as T.Element | null)?.tagName === 'picture')
  || (e.tagName === 'image' && e.namespaceURI === H.NS.SVG && (key === 'href' || key === 'xlink:href'));
const whereOf = (e: T.Element, key: string): Where => linkPlace(e, key) ? 'link' : picturePlace(e, key) ? 'picture' : 'other';

/** A srcset's candidates as a browser splits them: an address runs to the next space (so a data: address keeps its commas), its descriptors to the next comma. */
function candidates(value: string): {url: string; descriptors: string}[] {
  const out: {url: string; descriptors: string}[] = [], space = /[\t\n\f\r ]/;
  let i = 0;
  while (i < value.length) {
    while (i < value.length && (space.test(value[i]) || value[i] === ',')) i++;
    if (i >= value.length) break;
    let start = i;
    while (i < value.length && !space.test(value[i])) i++;
    let url = value.slice(start, i), descriptors = '';
    if (url.endsWith(',')) url = url.replace(/,+$/, '');
    else {
      start = i;
      for (let depth = 0; i < value.length && (value[i] !== ',' || depth > 0); i++) depth = value[i] === '(' ? depth + 1 : value[i] === ')' ? Math.max(0, depth - 1) : depth;
      descriptors = value.slice(start, i).trim();
    }
    out.push({url, descriptors});
  }
  return out;
}

/** A CSS value with every url() and image-set address a fetched file, a fragment, a picture (or in @font-face a font) written in, or `#`; and how many it changed. */
function placeUrls(value: string, known: ReadonlySet<string>, where: 'picture' | 'font' = 'picture'): {value: string; changes: number} {
  const parsed = values(value);
  let changes = 0;
  const set = (node: values.Node | undefined) => {
    if (!node || (node.type !== 'word' && node.type !== 'string') || allowed(node.value, where, known)) return;
    Object.assign(node, {type: 'string', quote: '"', value: '#'});
    changes++;
  };
  parsed.walk(node => {
    if (node.type !== 'function') return;
    if (node.value.toLowerCase() === 'url') { set(node.nodes.find(n => n.type !== 'space' && n.type !== 'comment')); return false; }
    if (/image-set$/i.test(node.value)) for (const n of node.nodes) if (n.type === 'string') set(n);
  });
  return {value: changes ? values.stringify(parsed.nodes) : value, changes};
}

/** A style text with every url() placed (placeUrls) and no @import; undefined when it does not parse. */
function placeCss(css: string, known: ReadonlySet<string>): {css: string; changes: number} | undefined {
  let root, changes = 0;
  try { root = postcss.parse(css); } catch { return undefined; }
  root.walkAtRules(/^import$/i, rule => { rule.remove(); changes++; });
  const fix = (value: string, where: 'picture' | 'font' = 'picture') => { const placed = placeUrls(value, known, where); changes += placed.changes; return placed.value; };
  root.walkDecls(decl => {
    const face = decl.parent?.type === 'atrule' && (decl.parent as AtRule).name.toLowerCase() === 'font-face';
    const next = fix(decl.value, face ? 'font' : 'picture');
    if (next !== decl.value) decl.value = next;
  });
  root.walkAtRules(rule => { const next = fix(rule.params); if (next !== rule.params) rule.params = next; });
  return {css: root.toString(), changes};
}
/** SVG presentation attributes (mask, filter, clip-path, marker-*, fill, cursor …) take url() as CSS does. */
const urlIn = (value: string) => /url\s*\(/i.test(value);

/** Every address made one the rule allows (A link is resolved against the page's base); returns how many changed. */
function place(doc: T.Document, known: ReadonlySet<string>, base: string): number {
  let changes = 0;
  for (const e of elementsUnder(doc)) {
    for (const a of e.attrs) {
      const key = keyOf(a);
      if (key === 'srcset' || key === 'imagesrcset') {
        const next = candidates(a.value).map(c => [allowed(c.url, whereOf(e, key), known) ? c.url : '#', c.descriptors].filter(Boolean).join(' ')).join(', ');
        if (next !== a.value) { a.value = next; changes++; }
      } else if (ADDRESS.has(key) && !allowed(a.value, whereOf(e, key), known)) {
        let next = '#';
        const address = browserAddress(a.value), media = MEDIA.exec(address);
        if (media && known.has(media[1])) next = address;
        else if (address.startsWith('#')) next = address;
        else if (linkPlace(e, key)) { try { const to = new URL(address, base); if (LINKS.includes(to.protocol)) next = to.href; } catch { /* # */ } }
        a.value = next;
        changes++;
      } else if (key === 'style') {
        const placed = placeCss(a.value, known);
        if (!placed) { a.value = ''; changes++; } else if (placed.changes) { a.value = placed.css; changes++; }
      } else if (urlIn(a.value)) {
        const placed = placeUrls(a.value, known);
        if (placed.changes) { a.value = placed.value; changes++; }
      }
    }
    if (e.tagName === 'style') {
      const text = e.childNodes.map(n => 'value' in n ? n.value : '').join('');
      const placed = placeCss(text, known);
      if (!placed) { tree.detachNode(e); changes++; }
      else if (placed.changes) {
        e.childNodes = [];
        tree.insertText(e, placed.css);
        changes++;
      }
    }
  }
  return changes;
}

function head(doc: T.Document): T.Element {
  const root = doc.childNodes.find(isElement)!;
  return root.childNodes.find(n => isElement(n) && n.tagName === 'head') as T.Element;
}
const locked = (e: T.ChildNode | undefined) => !!e && isElement(e) && e.tagName === 'meta' && e.attrs.length === 2 &&
  attrOf(e, 'http-equiv') === 'Content-Security-Policy' && attrOf(e, 'content') === LOCK;

/** Puts the policy first in the head unless it is there already; returns 1 when it put it. */
function lock(doc: T.Document): number {
  const at = head(doc);
  if (locked(at.childNodes.find(isElement))) return 0;
  const meta = tree.createElement('meta', H.NS.HTML, [{name: 'http-equiv', value: 'Content-Security-Policy'}, {name: 'content', value: LOCK}]);
  if (at.childNodes.length) tree.insertBefore(at, meta, at.childNodes[0]);
  else tree.appendChild(at, meta);
  return 1;
}

/** Cleaning to a fixed point, before the page is planned. Hands back the first base's href, to resolve the page's own addresses. */
export function stripPage(html: string, removed = noneRemoved(), found: Found = () => undefined): {html: string; base?: string} {
  const base: {href?: string} = {};
  let text = html;
  for (let round = 0; round < ROUNDS; round++) {
    const doc = parse(text);
    const changes = clean(doc, removed, found, new Set(), base);
    const out = serialize(doc);
    if (!changes && out === text) return {html: out, base: base.href};
    text = out;
  }
  throw 'unsafe_rounds';
}

/** The policy alone, put first in the head; nothing else is changed. */
export function lockPage(html: string): string {
  const doc = parse(html);
  lock(doc);
  return serialize(doc);
}

/**
 * What a reading hands over: cleaned again, every address placed, the policy first in its head, to a fixed point, and then
 * checked. Throws `unsafe_<kind>` (or `unsafe_rounds`) rather than hand over anything that could run or load.
 */
export function seal(html: string, page: {known: ReadonlySet<string>; base: string}, removed: Removed, found: Found): string {
  let text = html;
  for (let round = 0; round < ROUNDS; round++) {
    const doc = parse(text);
    const changes = clean(doc, removed, found, page.known, {}) + place(doc, page.known, page.base) + lock(doc);
    const out = serialize(doc);
    if (!changes && out === text) {
      const kind = unsafe(out, page.known);
      if (kind) throw 'unsafe_' + kind;
      return out;
    }
    text = out;
  }
  throw 'unsafe_rounds';
}

/** The first kind of thing in a document that could still run or load, read both ways a parser may read it; undefined when none. */
export function unsafe(html: string, known: ReadonlySet<string>): string | undefined {
  for (const scriptingEnabled of [true, false]) {
    const doc = parse(html, {scriptingEnabled});
    if (!locked(head(doc).childNodes.find(isElement))) return 'lock';
    for (const e of elementsUnder(doc)) {
      const tag = e.tagName.toLowerCase(), equiv = tag === 'meta' ? attrOf(e, 'http-equiv')?.trim().toLowerCase() : undefined;
      if (tag === 'script') return 'script';
      if (tag === 'base') return 'base';
      if (tag === 'noscript') return 'noscript';
      if (equiv === 'refresh' || equiv === 'set-cookie') return 'refresh';
      if (ANIMATION.test(tag) && /^(?:href|xlink:href)$|^on/.test((attrOf(e, 'attributename') ?? '').trim().toLowerCase())) return 'animation';
      if (tag === 'style') { const placed = placeCss(e.childNodes.map(n => 'value' in n ? n.value : '').join(''), known); if (!placed || placed.changes) return 'address'; }
      for (const a of e.attrs) {
        const key = keyOf(a);
        if (/^on/i.test(a.name)) return 'handler';
        if (key === 'srcdoc') return 'srcdoc';
        if (/^(?:to|from|by)$/.test(key) && scriptAddress(a.value)) return 'address';
        if (key === 'values' && a.value.split(';').some(scriptAddress)) return 'address';
        if (key === 'srcset' || key === 'imagesrcset') { if (candidates(a.value).some(c => !allowed(c.url, whereOf(e, key), known))) return 'address'; }
        else if (ADDRESS.has(key) && !allowed(a.value, whereOf(e, key), known)) return 'address';
        if (key === 'style' && placeCss(a.value, known)?.changes !== 0) return 'address';
        if (key !== 'style' && !ADDRESS.has(key) && urlIn(a.value) && placeUrls(a.value, known).changes) return 'address';
      }
    }
  }
  return undefined;
}
