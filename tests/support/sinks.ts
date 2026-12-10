// What a document could still run, read from the parsed result with parse5 both ways (scripting on and off), independent of
// the product's own check (src/site/safe.ts). Used by the site tests to assert on the parsed document, never on its text.
import {parse, type DefaultTreeAdapterTypes as T} from 'parse5';

const ADDRESS = /^(?:href|xlink:href|src|srcset|imagesrcset|action|formaction|data|poster|background|cite|longdesc|lowsrc|dynsrc|ping|manifest|codebase|archive|classid|profile|usemap)$/;
export const browserAddress = (value: string) => value.replace(/[\t\n\r]/g, '').replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '');
const scriptLike = (value: string) => /^(?:javascript|vbscript):|^data:text\/html/i.test(browserAddress(value));

export type Element = T.Element;
export function allElements(html: string, scriptingEnabled: boolean): Element[] {
  const found: Element[] = [], nodes: T.ChildNode[] = [...parse(html, {scriptingEnabled}).childNodes];
  while (nodes.length) {
    const node = nodes.pop()!;
    if (!('tagName' in node)) continue;
    found.push(node);
    nodes.push(...('content' in node ? (node as T.Template).content.childNodes : []), ...node.childNodes);
  }
  return found;
}
const key = (a: {name: string; prefix?: string}) => a.prefix ? a.prefix + ':' + a.name : a.name;

/** Every live sink in the document: [kind, detail]. Empty means nothing of it can run. */
export function sinks(html: string): [string, string][] {
  const out: [string, string][] = [];
  for (const scripting of [true, false]) for (const e of allElements(html, scripting)) {
    if (e.tagName === 'script') out.push(['script', e.namespaceURI]);
    if (e.tagName === 'base') out.push(['base', '']);
    const equiv = e.attrs.find(a => a.name === 'http-equiv')?.value.trim().toLowerCase();
    if (e.tagName === 'meta' && (equiv === 'refresh' || equiv === 'set-cookie')) out.push(['meta', equiv]);
    if (/^(?:animate|set|animatetransform|animatemotion)$/i.test(e.tagName)) {
      const target = e.attrs.find(a => a.name.toLowerCase() === 'attributename')?.value.trim().toLowerCase() ?? '';
      if (/^(?:href|xlink:href)$|^on/.test(target)) out.push(['animation', target]);
    }
    for (const a of e.attrs) {
      const name = key(a);
      if (/^on/i.test(a.name)) out.push(['handler', name]);
      else if (name === 'srcdoc') out.push(['srcdoc', '']);
      else if ((ADDRESS.test(name) || /^(?:to|from|by|values)$/.test(name)) && name !== 'values' && scriptLike(a.value)) out.push(['address', name + '=' + a.value]);
      else if (name === 'values' && a.value.split(';').some(scriptLike)) out.push(['address', name + '=' + a.value]);
    }
  }
  return out;
}

/** Every address the document can load or follow, with the element and attribute it sits in. */
export function addresses(html: string): {tag: string; name: string; value: string}[] {
  const out: {tag: string; name: string; value: string}[] = [];
  for (const e of allElements(html, false)) for (const a of e.attrs) if (ADDRESS.test(key(a))) out.push({tag: e.tagName, name: key(a), value: a.value});
  return out;
}
