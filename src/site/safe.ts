// Stub: the first strip, moved here unchanged (range cuts on the source text). Fix 1 replaces it.
import {attr, elements, inDocument, type Element} from '../import/document';

export type Removed = {externalScripts: number; inlineScripts: number; handlers: number; scriptAddresses: number; refreshes: number; setCookies: number; bases: number; srcdocs: number; animations: number};
export const noneRemoved = (): Removed => ({externalScripts: 0, inlineScripts: 0, handlers: 0, scriptAddresses: 0, refreshes: 0, setCookies: 0, bases: 0, srcdocs: 0, animations: 0});
export type Found = (issue: {address: string; code: string; kind?: 'script'}) => void;
export const LOCK = "script-src 'none'; object-src 'none'; base-uri 'none'";

const ADDRESSES = new Set(['src', 'href', 'xlink:href', 'poster', 'data', 'action', 'formaction', 'background']);
/** Someone else's page cannot name a file on the person's board or one of their pages: such an address is written as `#`. */
function ownNames(source: string, nodes: Element[], issue: Found): string {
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
function strip(source: string, removed: Removed, issue: Found): {source: string; base?: string} {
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
      else if (FOLLOWED.has(key) && scripted(a.value)) removed.scriptAddresses++;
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


export function stripPage(html: string, removed = noneRemoved(), found: Found = () => undefined): {html: string; base?: string} {
  const {source, base} = strip(html, removed, found);
  return {html: ownNames(source, elements(source), found), base};
}
export const lockPage = (html: string) => html;
export const seal = (html: string, _page: {known: ReadonlySet<string>; base: string}, _removed: Removed, _found: Found) => html;
export const unsafe = (_html: string, _known: ReadonlySet<string>): string | undefined => undefined;
