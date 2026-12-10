import {test} from 'node:test';
import assert from 'node:assert/strict';
import {personAt, sourceFor} from '../src/agent/dispatch';
import {newBoard} from '../src/editor/starter';
import {ensureSpace} from '../src/editor/space';
import {begin, end, newHistory} from '../src/ledger/session';
import {importHtml, type ImportTarget} from '../src/import/html';
import {landSite, prepareSite} from '../src/site/read';
import {LOCK, noneRemoved, stripPage, unsafe} from '../src/site/safe';
import {fakeWeb, PNG} from './support/site-web';
import {allElements, sinks} from './support/sinks';

/**
 * Planner's ruling (2026-12-10) and fix 1: a fetched page keeps no way to run code, and this is read on the parsed result, never
 * on its text. The strip works on the tree, runs to a fixed point and is verified, and the document carries a policy that
 * forbids every script. A person's own files are untouched: this is only the fetched path.
 */
const person = personAt({isTrusted: true})!;
async function fetched(body: string) {
  const web = fakeWeb({
    'https://site.example/': {body: '<!doctype html><html><head><title>t</title></head><body>' + body + '</body></html>'},
    'https://cdn.example/assets/hero': {body: PNG},
    'https://site.example/hero': {body: PNG},
  });
  web.install();
  try {
    const site = await prepareSite('https://site.example/', 'bring', person);
    return {html: site.document.html, removed: site.report.removed, requested: web.requested, site};
  } finally { web.remove(); }
}
const R = 'document.documentElement.dataset.ran=1';

// [what the page holds, what must stay (on the text), what must not be in the text, the count it adds, why this is the safe choice]
const table: [string, RegExp[], RegExp[], Partial<ReturnType<typeof noneRemoved>>, string][] = [
  ['<script>alert(1)</script><p>x</p>', [/<p>x<\/p>/], [/alert/], {inlineScripts: 1},
    'an inline script is removed with its text: it came from the remote page, so it is a remote script'],
  ['<SCRIPT SRC="/a.js"></SCRIPT>', [], [/a\.js/], {externalScripts: 1}, 'an external script is removed, never fetched: uppercase is the same element'],
  ['<ScRiPt>x()</sCrIpT>', [], [/x\(\)/], {inlineScripts: 1}, 'mixed case is the same element'],
  ['<script type="application/ld+json">{"a":1}</script>', [], [], {inlineScripts: 1},
    'a data block goes too: no script element of any type is left, so no type can be mistaken for inert'],
  ['<svg><script>alert(1)</script><circle r="1"/></svg>', [/<circle r="1"><\/circle>/], [/alert/], {inlineScripts: 1},
    'a script inside SVG runs in an HTML page as any other does'],
  ['<svg><script href="/b.js"/></svg>', [], [/b\.js/], {externalScripts: 1}, 'an SVG script that names a file is external'],
  ['<template><script>x()</script></template>', [/<template><\/template>/], [], {inlineScripts: 1}, 'a script waiting in a template could be cloned in later'],
  ['<div><template shadowrootmode="open"><img src="hero" onerror="a()"></template></div>', [/shadowrootmode/], [/onerror/], {handlers: 1},
    'a declarative shadow root is parsed into a live tree by the browser, so its content is cleaned like any other'],
  ['<img src="hero" ONERROR="a()" alt="">', [/alt=""/], [], {handlers: 1}, 'an event attribute in any case is removed'],
  ['<img src="hero"\n  onerror  =  "a()" alt="">', [/alt=""/], [], {handlers: 1}, 'whitespace around = is the same attribute'],
  ['<p onclick="a()" onmouseover=\'b()\' on="x">p</p>', [/<p>p<\/p>/], [], {handlers: 3}, 'every attribute named on…, even one that names no event'],
  ['<svg onload="a()"><animate onbegin="b()"/></svg>', [/<svg>/], [], {handlers: 2}, 'SVG has handlers of its own'],
  ['<details open ontoggle="a()">d</details>', [/<details open="">d<\/details>/], [], {handlers: 1}, 'a handler that fires on its own'],
  ['<a href="javascript:alert(1)">a</a>', [/<a>a<\/a>/], [/javascript/i], {scriptAddresses: 1}, 'a javascript: link is removed'],
  ['<a href="  JaVaScRiPt:alert(1)">a</a>', [], [/javascript/i], {scriptAddresses: 1}, 'case and leading spaces are what a browser forgives'],
  ['<a href="java&#x09;script:alert(1)">a</a>', [], [/script:/i], {scriptAddresses: 1}, 'a tab inside the scheme is dropped by the URL parser'],
  ['<a href="&#106;avascript:alert(1)">a</a>', [], [/avascript:/i], {scriptAddresses: 1}, 'an entity in the value is decoded by the HTML parser first'],
  ['<a href="\x01javascript:alert(1)">a</a>', [], [/javascript/i], {scriptAddresses: 1}, 'a leading control character is dropped by the URL parser'],
  ['<a href="vbscript:msgbox(1)">v</a>', [], [/vbscript/i], {scriptAddresses: 1}, 'vbscript: is treated as javascript:'],
  ['<iframe src="data:text/html,&lt;script&gt;a()&lt;/script&gt;"></iframe>', [/<iframe><\/iframe>/], [/data:/], {scriptAddresses: 1}, 'a data:text/html frame is a document of its own'],
  ['<form action="javascript:a()"><button formaction="javascript:b()">b</button></form>', [/<button>b<\/button>/], [/javascript/i], {scriptAddresses: 2}, 'a form and its buttons'],
  ['<iframe src="javascript:a()"></iframe>', [/<iframe><\/iframe>/], [/javascript/i], {scriptAddresses: 1}, 'a frame'],
  ['<svg><a xlink:href="javascript:a()"><text>t</text></a></svg>', [/<text>t<\/text>/], [/javascript/i], {scriptAddresses: 1}, 'an SVG link'],
  ['<math><mi href="javascript:a()">x</mi></math>', [/<mi>x<\/mi>/], [/javascript/i], {scriptAddresses: 1}, 'an href on any element, MathML included'],
  ['<svg><a><animate attributeName="href" to="javascript:a()"/></a></svg>', [], [/animate/i, /javascript/i], {animations: 1},
    'an SVG animation that would set a link goes whole: its values are addresses no other rule reads'],
  ['<svg><a><animate attributeName="href" values="#;javascript:a()"/></a></svg>', [], [/javascript/i], {animations: 1}, 'a values list, every item'],
  ['<svg><set attributeName="onclick" to="a()"/></svg>', [], [/<set/i, /onclick/i], {animations: 1}, 'an animation that would write a handler'],
  ['<svg><animate attributeName="fill" values="red;javascript:a()"/></svg>', [/attributeName="fill"/], [/javascript/i], {scriptAddresses: 1},
    'any item of a values list that is a script address'],
  ['<iframe srcdoc="&lt;script&gt;a()&lt;/script&gt;"></iframe>', [/<iframe><\/iframe>/], [/srcdoc/, /a\(\)/], {srcdocs: 1},
    'a frame\'s inline document is a page of its own: none is kept'],
  ['<meta http-equiv="Refresh" content="0;url=https://elsewhere.example/">', [], [/elsewhere/], {refreshes: 1},
    'a page that sends itself elsewhere navigates without the person\'s press'],
  ['<meta http-equiv="set-cookie" content="a=b">', [], [/set-cookie/i], {setCookies: 1}, 'a cookie a page tries to set by markup is counted under its own name'],
  ['<p title="javascript: a word" data-x="javascript:">w</p>', [/title="javascript: a word"/, /data-x="javascript:"/], [], {},
    'words in a title or a data- attribute stay: they run nothing and load nothing'],
  ['<noscript><p>Turn scripts on</p></noscript><p>after</p>', [/<p>after<\/p>/], [/noscript/i, /Turn scripts on/], {},
    'noscript goes: the frame runs with scripts on, so it is never shown, and a reader with scripts off would parse the page another way'],
  ['<noscript><p title="</noscript><img src=x onerror=a()>"></p></noscript>', [], [/onerror/, /noscript/i], {handlers: 1},
    'a noscript that ends early for a reader with scripts on: the image it lets out is cleaned, the rest goes with the noscript'],
  // Review A: text joined across a cut made new markup, and parse5 drops what WebKit keeps.
  ['<<script></script>img src=x onerror=' + R + '>', [], [/<img/], {inlineScripts: 1}, 'cut text never joins: the tree is written out, so the leftover < is text'],
  ['<<base>script>' + R + '<<base>/script>', [], [/<script/i], {bases: 2}, 'the same, with a base'],
  ['<<script></script>script>' + R + '<<script></script>/script>', [], [/<script/i], {inlineScripts: 2}, 'the same, a script spelled across two cuts'],
  ['<<meta http-equiv=refresh content=0>img src=x onerror=' + R + '>', [], [/<img/], {refreshes: 1}, 'the same, with a refresh'],
  // Review b's further shapes: a script spelled after a cut, and an attribute written twice.
  ['<<base href=x>img src=x onerror=' + R + '>', [], [/<img/], {bases: 1}, 'a base cut out of the middle joins nothing: what follows it stays text'],
  ['<<script></script>script>' + R + '</script>', [], [/<script/i], {inlineScripts: 1}, 'a script spelled after a cut is text: the leftover < is written out as text'],
  ['<<script src="/x.js"></script>script src="https://evil.example/y.js"></script>', [], [/<script/i], {externalScripts: 1}, 'the same with an external script: nothing is fetched and none is left'],
  ['<img src=x onerror=' + R + ' onerror=' + R + '>', [], [/onerror/], {handlers: 1}, 'a doubled attribute is one: the parser keeps the first, as a browser does, and it is removed'],
  ['<a href="javascript:' + R + '" href="javascript:' + R + '">a</a>', [/<a>a<\/a>/], [/javascript/i], {scriptAddresses: 1}, 'the same for a doubled javascript: address'],
  ['<a href="/ok" href="javascript:' + R + '">a</a>', [/<a href="https:\/\/site\.example\/ok">a<\/a>/], [/javascript/i], {}, 'the first of a doubled address is the one a browser reads, and the second is gone'],
  ['<select><img src=x onerror=' + R + '></select>', [/<select><\/select>/], [/<img|onerror/], {},
    'parse5 drops an image inside a select and WebKit keeps it: what is written out is parse5\'s tree, so the image is not in the text at all'],
  ['<select><svg onload=' + R + '></svg></select>', [/<select><\/select>/], [/<svg|onload/], {}, 'the same, with an SVG'],
  ['<table><img src="hero" onerror=' + R + '></table>', [/<table><\/table>/], [/onerror/], {handlers: 1}, 'foster parenting moves the image before the table; it is cleaned there'],
  ['<svg><style><img src="hero" onerror=' + R + '></style></svg>', [], [/onerror/], {handlers: 1}, 'an HTML element breaks out of SVG and is cleaned as one'],
  ['<math><mtext><table><mglyph><style><img src="hero" onerror=' + R + '>', [], [/onerror/], {handlers: 1},
    'namespace confusion that changes the tree when it is written out and read again: the strip runs again until nothing changes'],
  ['<!--><img src="hero" onerror=' + R + '>-->', [], [/onerror/], {handlers: 1}, 'a comment that ends early'],
  ['<p><![CDATA[><img src="hero" onerror=' + R + '>]]></p>', [], [/onerror/], {handlers: 1}, 'CDATA outside foreign content is a comment that ends at the first >'],
  ['<img src="hero"\x0conerror=' + R + '>', [], [/onerror/], {handlers: 1}, 'a form feed separates attributes as a space does'],
];

test('a fetched page loses every way to run code, case by case, read on the parsed result, and the report counts each kind', async () => {
  for (const [body, kept, gone, counts, why] of table) {
    const {html, removed, requested} = await fetched(body);
    assert.deepEqual(sinks(html), [], why);
    const tail = html.slice(html.indexOf('<body>'));
    for (const pattern of kept) assert.match(tail, pattern, why);
    for (const pattern of gone) assert.doesNotMatch(tail, pattern, why);
    assert.deepEqual(removed, {...noneRemoved(), ...counts}, why);
    assert.ok(!requested.some(a => /\.js$/.test(a)), 'no script was asked for: ' + why);
  }
});

test('every page it hands over forbids every script in its own policy, first in its head', async () => {
  for (const body of ['<p>x</p>', '<script>a()</script>', '<head><meta charset="euc-kr"><title>x</title></head><p>y</p>']) {
    const {html} = await fetched(body);
    const head = allElements(html, true).find(e => e.tagName === 'head')!;
    const first = head.childNodes.find(n => 'tagName' in n) as {tagName: string; attrs: {name: string; value: string}[]};
    assert.equal(first.tagName, 'meta');
    assert.deepEqual(first.attrs, [{name: 'http-equiv', value: 'Content-Security-Policy'}, {name: 'content', value: LOCK}]);
    assert.equal(LOCK, "script-src 'none'; object-src 'none'; base-uri 'none'");
  }
});

test('the strip runs to a fixed point and the check reads what is handed over', () => {
  // Written out and read again, this tree changes: one pass leaves a live image, the fixed point does not.
  const mxss = '<math><mtext><table><mglyph><style><img src=x onerror=a()>';
  assert.deepEqual(sinks(stripPage(mxss).html), []);
  for (const [html, kind] of [
    ['<script>a()</script>', 'script'], ['<img onerror=a()>', 'handler'], ['<a href="javascript:a()">a</a>', 'address'],
    ['<iframe srcdoc="x"></iframe>', 'srcdoc'], ['<base href="https://x.example/">', 'base'], ['<meta http-equiv=refresh content=0>', 'refresh'],
    ['<p style="background:url(https://x.example/a.png)">p</p>', 'address'], ['<img src="/x.png">', 'address'],
  ] as const) assert.equal(unsafe('<head><meta http-equiv="Content-Security-Policy" content="' + LOCK.replace(/'/g, '&#39;') + '"></head>' + html, new Set()), kind, html);
  assert.equal(unsafe('<p>x</p>', new Set()), 'lock', 'a document without the policy first in its head is refused');
});

test('a base is used to read the page\'s own addresses, then removed', async () => {
  const {html, removed, requested} = await fetched('<base href="https://cdn.example/assets/"><img src="hero" alt="">');
  assert.ok(requested.includes('https://cdn.example/assets/hero'), 'the picture came from where the base pointed');
  assert.deepEqual(allElements(html, true).filter(e => e.tagName === 'base'), [], 'nothing on the board resolves through a base the person cannot see');
  assert.match(html, /<img src="media:[0-9a-f]{64}" alt="">/);
  assert.equal(removed.bases, 1);
  const scripted = await fetched('<base href="javascript:a()"><img src="hero" alt="">');
  assert.ok(scripted.requested.includes('https://site.example/hero'), 'a base that is not a web address is ignored');
  assert.deepEqual(sinks(scripted.html), []);
});

test('the preview and the landing are the same sealed document, and a person\'s own file keeps its scripts', async () => {
  const project = newBoard('Test');
  ensureSpace(project);
  const history = newHistory(project);
  const target: ImportTarget = {current: () => project, storage: () => ({library: {version: 1, entries: []}, limit: {unit: 'bytes', limit: 100_000_000}}), defaultName: n => 'Sheet ' + n,
    commit(change, dispatch, row) { const before = begin(project, history); change(); end(project, before, {author: dispatch.author, source: sourceFor(row)}, history); }};
  const web = fakeWeb({'https://site.example/': {body: '<!doctype html><title>t</title><p onclick="a()">p</p><script>b()</script>'}});
  web.install();
  try {
    const site = await prepareSite('https://site.example/', 'bring', person);
    assert.deepEqual(sinks(site.document.html), []);
    await landSite(site, person, target);
    assert.equal(project.pages[1].html, site.document.html, 'what was shown is what landed');
  } finally { web.remove(); }
  await importHtml({text: '<!doctype html><title>mine</title><p onclick="a()">p</p><script>b()</script>'}, person, target);
  assert.match(project.pages[2].html!, /<p onclick="a\(\)">p<\/p><script>b\(\)<\/script>/, 'the person\'s own page is theirs as written');
});
