import {test} from 'node:test';
import assert from 'node:assert/strict';
import {personAt, sourceFor} from '../src/agent/dispatch';
import {newBoard} from '../src/editor/starter';
import {ensureSpace} from '../src/editor/space';
import {begin, end, newHistory} from '../src/ledger/session';
import {importHtml, type ImportTarget} from '../src/import/html';
import {landSite, prepareSite} from '../src/site/read';
import {fakeWeb, PNG} from './support/site-web';

/**
 * Planner's ruling (2026-12-10): a fetched page keeps no way to run code. Its scripts, inline or external, are remote scripts,
 * and the owner's passed mock says the page's scripts do not run. One function strips them before the page is planned, so
 * the preview and the landing get the same document. A person's own files are untouched: this is only the fetched path.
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
    return {html: site.document.html, removed: site.report.removed, notFetched: site.report.notFetched, requested: web.requested, site};
  } finally { web.remove(); }
}

// [what the page holds, what must be gone, what must stay, the count it adds, what is done and why it is the safe one]
const table: [string, RegExp[], RegExp[], Record<string, number>, string][] = [
  ['<script>alert(1)</script><p>x</p>', [/<script/i, /alert/], [/<p>x<\/p>/], {inlineScripts: 1},
    'an inline script is removed with its text: it came from the remote page, so it is a remote script'],
  ['<SCRIPT SRC="/a.js"></SCRIPT>', [/<script/i, /a\.js/], [], {externalScripts: 1},
    'an external script is removed, never fetched: uppercase tags are the same element to the parser'],
  ['<ScRiPt>x()</sCrIpT>', [/<script/i, /x\(\)/], [], {inlineScripts: 1}, 'mixed case is the same element'],
  ['<script type="application/ld+json">{"a":1}</script>', [/<script/i], [], {inlineScripts: 1},
    'a data block goes too: no script element of any type is left, so no type can be mistaken for inert'],
  ['<svg><script>alert(1)</script><circle r="1"/></svg>', [/<script/i, /alert/], [/<circle r="1"\/>/], {inlineScripts: 1},
    'a script inside SVG runs in an HTML page as any other does'],
  ['<svg><script href="/b.js"/></svg>', [/<script/i, /b\.js/], [], {externalScripts: 1}, 'an SVG script that names a file is external'],
  ['<template><script>x()</script></template>', [/<script/i], [/<template><\/template>/], {inlineScripts: 1},
    'a script waiting in a template could be cloned in later'],
  ['<img src="hero" ONERROR="a()" alt="">', [/onerror/i, /a\(\)/], [/alt=""/], {handlers: 1}, 'an event attribute in any case is removed'],
  ['<img src="hero"\n  onerror  =  "a()" alt="">', [/onerror/i], [/alt=""/], {handlers: 1}, 'whitespace around = is the same attribute'],
  ['<p onclick="a()" onmouseover=\'b()\' on="x">p</p>', [/onclick/, /onmouseover/, /\son=/], [/<p\s*>p<\/p>/], {handlers: 3},
    'every attribute named on…, quoted or not, even one that names no event'],
  ['<svg onload="a()"><animate onbegin="b()"/></svg>', [/onload/, /onbegin/], [/<svg\s*>/], {handlers: 2}, 'SVG has handlers of its own'],
  ['<a href="javascript:alert(1)">a</a>', [/javascript/i], [/<a\s*>a<\/a>/], {javascriptUrls: 1}, 'a javascript: link is removed'],
  ['<a href="  JaVaScRiPt:alert(1)">a</a>', [/javascript/i], [], {javascriptUrls: 1}, 'case and leading spaces are what a browser forgives'],
  ['<a href="java&#x09;script:alert(1)">a</a>', [/script:/i], [], {javascriptUrls: 1}, 'a tab inside the scheme is dropped by the URL parser, so it is read without it'],
  ['<a href="&#106;avascript:alert(1)">a</a>', [/avascript:/i], [], {javascriptUrls: 1}, 'an entity in the value is decoded by the HTML parser first'],
  ['<form action="javascript:a()"><button formaction="javascript:b()">b</button></form>', [/javascript/i], [/<button\s*>b<\/button>/], {javascriptUrls: 2},
    'a form and its buttons'],
  ['<iframe src="javascript:a()"></iframe>', [/javascript/i], [/<iframe\s*><\/iframe>/], {javascriptUrls: 1}, 'a frame'],
  ['<svg><a xlink:href="javascript:a()"><text>t</text></a></svg>', [/javascript/i], [/<text>t<\/text>/], {javascriptUrls: 1}, 'an SVG link'],
  ['<svg><a><animate attributeName="href" to="javascript:a()"/></a></svg>', [/javascript/i], [/attributeName="href"/], {javascriptUrls: 1},
    'an SVG animation that would set a link to a javascript: URL'],
  ['<iframe srcdoc="&lt;script&gt;a()&lt;/script&gt;"></iframe>', [/srcdoc/, /a\(\)/], [/<iframe\s*><\/iframe>/], {srcdocs: 1},
    'a frame\'s inline document is a page of its own: none is kept'],
  ['<meta http-equiv="Refresh" content="0;url=https://elsewhere.example/">', [/refresh/i, /elsewhere/], [], {refreshes: 1},
    'a page that sends itself elsewhere navigates without the person\'s press'],
  ['<p title="javascript: a word" data-x="javascript:">w</p><a href="mailto:a@b.example">m</a><a href="/about">x</a>', [], [/title="javascript: a word"/, /href="mailto:a@b\.example"/, /href="\/about"/], {},
    'words in a title, a data- attribute, mail links and ordinary links stay: they run nothing'],
  ['<noscript><p>Turn scripts on</p></noscript>', [], [/<noscript>/], {}, 'noscript holds no script; its text is inert in the frame'],
];

test('a fetched page loses every way to run code, case by case, and the report counts each kind removed', async () => {
  for (const [body, gone, kept, counts, why] of table) {
    const {html, removed, requested} = await fetched(body);
    const tail = html.slice(html.indexOf('<body>'));
    for (const pattern of gone) assert.doesNotMatch(tail, pattern, why);
    for (const pattern of kept) assert.match(tail, pattern, why);
    const expected = {externalScripts: 0, inlineScripts: 0, handlers: 0, javascriptUrls: 0, refreshes: 0, bases: 0, srcdocs: 0, ...counts};
    assert.deepEqual(removed, expected, why);
    assert.ok(!requested.some(a => /\.js$/.test(a)), 'no script was asked for: ' + why);
  }
});

test('a base is used to read the page\'s own addresses, then removed', async () => {
  const {html, removed, requested} = await fetched('<base href="https://cdn.example/assets/"><img src="hero" alt="">');
  assert.ok(requested.includes('https://cdn.example/assets/hero'), 'the picture came from where the base pointed');
  assert.doesNotMatch(html, /<base/i, 'nothing on the board resolves through a base the person cannot see');
  assert.match(html, /<img src="media:[0-9a-f]{64}" alt="">/);
  assert.equal(removed.bases, 1);
  const scripted = await fetched('<base href="javascript:a()"><img src="hero" alt="">');
  assert.ok(scripted.requested.includes('https://site.example/hero'), 'a base that is not a web address is ignored');
  assert.doesNotMatch(scripted.html, /<base|javascript/i);
});

test('the preview and the landing are the same stripped document, and a person\'s own file keeps its scripts', async () => {
  const project = newBoard('Test');
  ensureSpace(project);
  const history = newHistory(project);
  const target: ImportTarget = {current: () => project, storage: () => ({library: {version: 1, entries: []}, limit: {unit: 'bytes', limit: 100_000_000}}), defaultName: n => 'Sheet ' + n,
    commit(change, dispatch, row) { const before = begin(project, history); change(); end(project, before, {author: dispatch.author, source: sourceFor(row)}, history); }};
  const web = fakeWeb({'https://site.example/': {body: '<!doctype html><title>t</title><p onclick="a()">p</p><script>b()</script>'}});
  web.install();
  try {
    const site = await prepareSite('https://site.example/', 'bring', person);
    assert.doesNotMatch(site.document.html, /onclick|<script/);
    await landSite(site, person, target);
    assert.equal(project.pages[1].html, site.document.html, 'what was shown is what landed');
  } finally { web.remove(); }
  await importHtml({text: '<!doctype html><title>mine</title><p onclick="a()">p</p><script>b()</script>'}, person, target);
  assert.match(project.pages[2].html!, /<p onclick="a\(\)">p<\/p><script>b\(\)<\/script>/, 'the person\'s own page is theirs as written');
});
