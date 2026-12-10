import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agentDispatch, personAt, sourceFor, type Dispatch} from '../src/agent/dispatch';
import {newBoard} from '../src/editor/starter';
import {ensureSpace} from '../src/editor/space';
import {begin, end, newHistory, stepForScreen} from '../src/ledger/session';
import type {ImportTarget} from '../src/import/html';
import {keepSiteCard, landSite, MAX_ISSUES, prepareSite, readSite} from '../src/site/read';
import {MAX_TEXT_BYTES} from '../src/import/document';
import {keepCard, openSite, readCard} from '../src/site/native';
import {noneRemoved} from '../src/site/safe';
import {fakeWeb, PNG, WOFF2, type Resource} from './support/site-web';
import {addresses, allElements} from './support/sinks';

const person = personAt({isTrusted: true})!;
function setup() {
  const project = newBoard('Test');
  ensureSpace(project);
  const history = newHistory(project);
  const target: ImportTarget = {current: () => project, storage: () => ({library: {version: 1, entries: []}, limit: {unit: 'bytes', limit: 100_000_000}}), defaultName: n => 'Sheet ' + n,
    commit(change, dispatch, row) {
      const before = begin(project, history);
      change();
      end(project, before, {author: dispatch.author, source: sourceFor(row)}, history);
    }};
  return {project, target, history};
}

async function withWeb<T>(resources: Record<string, Resource>, run: (web: ReturnType<typeof fakeWeb>) => Promise<T>) {
  const web = fakeWeb(resources);
  web.install();
  try { return await run(web); } finally { web.remove(); }
}

const STUDIO = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Studio Ono</title>
<link rel="stylesheet" href="css/site.css">
<link rel="stylesheet" href="https://cdn.example/theme">
<link rel="stylesheet" href="https://locked.example/private">
<link rel="stylesheet" href="media:${'b'.repeat(64)}">
<script src="/app.js"></script><script>document.title = 'changed';</script>
</head><body onload="go()">
<img src="/img/hero" alt="">
<img src="media:${'a'.repeat(64)}" alt="">
<video src="/media/loop.mp4" poster="/media/poster"></video>
<audio><source src="/media/theme.mp3"></audio>
<iframe src="https://maps.example/embed"></iframe>
<a href="/about">About</a> <a href="page:board-1">Board</a>
</body></html>`;

const studio: Record<string, Resource> = {
  'https://studio.example/work': {final: 'https://studio.example/work/', body: STUDIO},
  'https://studio.example/work/css/site.css': {body: '@font-face{font-family:Brand;src:url(../fonts/brand.woff2) format("woff2")}\nbody{background:url(/img/paper);font-family:Brand}\n.gone{background:url(missing.png)}'},
  'https://cdn.example/theme': {final: 'https://assets.example/v2/theme.css', body: '.band{background-image:url(bg)}'},
  'https://locked.example/private': {refuse: 'forbidden'},
  'https://studio.example/img/hero': {body: PNG},
  'https://studio.example/img/paper': {body: Uint8Array.from([...PNG, 1])},
  'https://studio.example/work/fonts/brand.woff2': {mime: 'font/woff2', body: WOFF2},
  'https://assets.example/v2/bg': {body: Uint8Array.from([...PNG, 2])},
  'https://studio.example/media/poster': {body: Uint8Array.from([...PNG, 3])},
};

test('reading another site is the person\'s: an agent, a forged person and nobody are refused before any request', async () => {
  await withWeb(studio, async web => {
    for (const d of [agentDispatch('agent', 'mcp'), agentDispatch('agent', 'loopback'), agentDispatch('agent', 'inApp'), {...person} as Dispatch, undefined]) {
      for (const purpose of ['read', 'bring'] as const) {
        await assert.rejects(prepareSite('https://studio.example/work', purpose, d), e => e === 'person_only');
      }
      await assert.rejects(readSite('https://studio.example/work', d), e => e === 'person_only');
      await assert.rejects(keepSiteCard({identity: {address: 'https://studio.example/work', title: {value: null}}} as never, d), e => e === 'person_only');
      // The adapter itself checks the author at every call: the native side cannot tell an agent's command run in this window from the person.
      await assert.rejects(openSite('https://studio.example/work', 'bring', d), e => e === 'person_only');
      await assert.rejects(keepCard({url: 'https://studio.example/work'}, {}, d), e => e === 'person_only');
      await assert.rejects(readCard('0123456789abcdef', d), e => e === 'person_only');
    }
    assert.deepEqual(web.calls, [], 'not one command was called');
  });
});

test('a page brought in inlines its sheets and brings pictures and fonts by hash, and no script, frame, video or sound is fetched', async () => {
  await withWeb(studio, async web => {
    const {project} = setup();
    const progress: string[] = [];
    const site = await prepareSite('https://studio.example/work', 'bring', person, {onProgress: p => progress.push(p.step)});
    const {html} = site.document;
    assert.deepEqual(site.origin.kind, 'other-site');
    assert.deepEqual([site.origin.address, site.origin.finalAddress], ['https://studio.example/work', 'https://studio.example/work/']);
    // Relative addresses resolve against the final address, and a sheet's against its own final address after a redirect.
    assert.ok(web.requested.includes('https://studio.example/work/css/site.css'));
    assert.ok(web.requested.includes('https://studio.example/work/fonts/brand.woff2'), 'a font resolves against its sheet');
    assert.ok(web.requested.includes('https://assets.example/v2/bg'), 'a redirected sheet resolves against where it ended');
    for (const never of ['/app.js', 'loop.mp4', 'theme.mp3', 'maps.example', 'media:']) {
      assert.ok(!web.requested.some(a => a.includes(never)), never + ' was never asked for');
    }
    assert.ok(!web.calls.some(([cmd]) => cmd === 'site_stage' || cmd === 'site_finish'), 'nothing is recorded while the page is only looked at');
    assert.equal(project.pages.length, 1);
    // The engine's own rewriting: sheets inlined, media by hash, scripts and other network references as written.
    assert.doesNotMatch(html, /href="css\/site\.css"/);
    assert.match(html, /<style>@font-face\{font-family:Brand;src:url\("media:[0-9a-f]{64}"\)/);
    assert.match(html, /<img src="media:[0-9a-f]{64}" alt="">/);
    assert.match(html, /<img src="#" alt="">/, 'a media: name from someone else\'s page points nowhere');
    assert.match(html, /<link rel="stylesheet" href="#">/, 'nor in a stylesheet link');
    assert.match(html, /<a href="#">Board<\/a>/, 'and a page: name is not a way to the person\'s own pages');
    assert.match(html, /<video src="#" poster="media:[0-9a-f]{64}">/, 'a video is never fetched, so its address points nowhere');
    assert.doesNotMatch(html, /<script|onload|go\(\)/, 'a fetched page keeps no script and no handler');
    assert.match(html, /<iframe src="#">/, 'nor does a frame');
    assert.match(html, /<link rel="stylesheet" href="#">\s*<link rel="stylesheet" href="#">/, 'a sheet that was refused, and one the page named by hash');
    assert.match(html, /<a href="https:\/\/studio\.example\/about">About<\/a>/, 'a plain link is an absolute web address to follow');
    assert.equal(site.media.length, 5, 'the hero, the poster, the paper, the band and the font');
    assert.deepEqual(site.report.notFetched, {script: 1, frame: 1, video: 1, audio: 1});
    assert.deepEqual(site.report.removed, {...noneRemoved(), externalScripts: 1, inlineScripts: 1, handlers: 1});
    assert.deepEqual(site.report.fetched.stylesheets, 2);
    const issues = site.report.issues.filter(i => i.code !== 'not_fetched');
    assert.deepEqual(issues, [
      {address: 'media:' + 'b'.repeat(64), code: 'outside'},
      {address: 'media:' + 'a'.repeat(64), code: 'outside'},
      {address: 'page:board-1', code: 'outside'},
      {address: 'https://studio.example/work/css/missing.png', code: 'not_found', kind: 'file'},
      {address: 'https://locked.example/private', code: 'forbidden', kind: 'stylesheet'},
    ], 'the page\'s own names for the person\'s files first, then the rest in page order, each with its code');
    assert.deepEqual(site.report.issues.filter(i => i.code === 'not_fetched').map(i => i.kind).sort(), ['audio', 'frame', 'script', 'video']);
    assert.deepEqual([...new Set(progress)], ['page', 'styles', 'files']);
    // The page can be shown behind the wall before anything is recorded: its pictures come from the reading's memory.
    const sha = site.media[0];
    assert.ok((await site.transport.media(sha)).length > 0);
  });
});

test('landing is one undoable change on the person\'s import row, with the files the page uses published', async () => {
  await withWeb(studio, async web => {
    const {project, target, history} = setup();
    const site = await prepareSite('https://studio.example/work', 'bring', person);
    for (const d of [agentDispatch('agent', 'mcp'), {...person} as Dispatch, undefined]) {
      await assert.rejects(landSite(site, d, target), e => e === 'person_only');
    }
    assert.ok(!web.calls.some(([cmd]) => cmd === 'site_stage'), 'a refused landing stages nothing');
    const landed = await landSite(site, person, target);
    assert.equal(project.pages.length, 2);
    const page = project.pages[1];
    assert.deepEqual(landed.page, {id: page.id, name: 'Studio Ono'});
    assert.equal(page.kind, 'html');
    assert.equal(page.html, site.document.html);
    assert.equal(project.ledger!.changes.length, 1);
    assert.equal(history.undo.length, 1);
    assert.equal(stepForScreen(project, 'undo', history, person.author)!.project.pages.length, 1, 'one undo takes the page back');
    assert.deepEqual(project.ledger!.changes[0].author, person.author);
    assert.equal(project.ledger!.changes[0].source, 'board:import-html');
    assert.deepEqual(landed.origin, site.origin);
    assert.deepEqual(landed.files.count, 5);
    const staged = web.calls.find(([cmd]) => cmd === 'site_stage')![1].shas as string[];
    assert.deepEqual(new Set(staged), new Set(site.media), 'pictures and fonts are staged; the inlined sheets are not files');
    const receipts = web.calls.find(([cmd]) => cmd === 'site_finish')![1].receipts as [string, boolean][];
    assert.equal(receipts.length, 5);
    assert.ok(receipts.every(([, keep]) => keep), 'every file the page names is published');
  });
});

test('a page that landed stays landed when its files cannot be settled, and says so', async () => {
  await withWeb(studio, async web => {
    const {project, target} = setup();
    const site = await prepareSite('https://studio.example/work', 'bring', person);
    site.transport = {...site.transport, finish: async () => { throw 'missing'; }};
    const landed = await landSite(site, person, target);
    assert.deepEqual(landed.finishIssue, {code: 'missing'});
    assert.equal(project.pages.length, 2);
    assert.equal(project.ledger!.changes.length, 1);
    void web;
  });
});

test('a landing that cannot be placed lets every staged file go', async () => {
  await withWeb(studio, async web => {
    const {target} = setup();
    const site = await prepareSite('https://studio.example/work', 'bring', person);
    // The person switches boards while the files are being staged.
    const other = setup(), stage = site.transport.stage;
    site.transport = {...site.transport, stage: async shas => { target.current = () => other.project; return stage(shas); }};
    await assert.rejects(landSite(site, person, target), e => e === 'board_changed');
    const receipts = web.calls.find(([cmd]) => cmd === 'site_finish')![1].receipts as [string, boolean][];
    assert.ok(receipts.length && receipts.every(([, keep]) => !keep));
    assert.equal(other.project.pages.length, 1);
  });
});

test('a reading fetches the page and its sheets and never a picture or a font, and lands nothing', async () => {
  await withWeb(studio, async web => {
    const {card, report} = await readSite('https://studio.example/work', person);
    assert.ok(!web.calls.some(([cmd]) => cmd === 'site_file'), 'no picture or font in a reading');
    assert.equal(web.calls[0][1].purpose, 'read');
    assert.equal(web.calls.at(-1)![0], 'site_close');
    assert.equal(report.fetched.stylesheets, 2);
    assert.equal(card.untrustedText.title, 'Studio Ono');
    assert.deepEqual(card.untrustedText.webFonts, [{family: 'Brand', sources: ['https://studio.example/work/fonts/brand.woff2']}]);
    const site = await prepareSite('https://studio.example/work', 'read', person);
    await assert.rejects(landSite(site, person, setup().target), e => e === 'not_in_reading');
  });
});

test('a page that cannot come fails with its code and leaves no reading open', async () => {
  for (const [resource, expected] of [
    [{refuse: 'forbidden'}, 'forbidden'],
    [{refuse: 'local_name'}, 'local_name'],
    [{body: 'just words'}, 'not_html'],
    [{body: '   '}, 'empty'],
  ] as [Resource, string][]) {
    await withWeb({'https://x.example/': resource}, async web => {
      await assert.rejects(prepareSite('https://x.example/', 'bring', person), e => e === expected);
      assert.equal(web.calls.filter(([cmd]) => cmd === 'site_close').length, resource.refuse ? 0 : 1);
    });
  }
});

test('a page is read as a browser reads it: a byte-order mark, then the header\'s charset, then the page\'s own first declaration, then UTF-8', async () => {
  const {readFileSync} = await import('node:fs');
  const korean = readFileSync(new URL('./fixtures/site/korean/index.html', import.meta.url));
  const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
  const bytes = (text: string) => Uint8Array.from(Buffer.from(text, 'latin1'));
  const KO = '한빛 공방 - 손으로 만드는 가구';
  const plain = new TextEncoder().encode('<!doctype html><title>Café ☕ 한글</title><p>x');
  const noMeta = bytes(latin(korean).replace(/<meta http-equiv[^>]*>/i, ''));
  // EUC-KR bytes that declare UTF-8, UTF-8 bytes that declare EUC-KR, and EUC-KR bytes whose first declaration is the http-equiv.
  const saysUtf8 = bytes(latin(korean).replace(/<meta http-equiv[^>]*>/i, '<meta charset="utf-8">'));
  const saysKorean = new TextEncoder().encode('<!doctype html><meta charset="euc-kr"><title>Café ☕ 한글</title><p>x');
  const twoMetas = bytes(latin(korean).replace(/(<meta http-equiv[^>]*>)/i, '$1<meta charset="utf-8">'));
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...plain]);
  for (const [row, body, charset, title] of [
    ['the http-equiv declaration, no header', korean, undefined, KO],
    ['the header alone', noMeta, 'EUC-KR', KO],
    ['the header and the declaration agree', korean, 'euc-kr', KO],
    ['the header over a declaration that disagrees', saysUtf8, 'euc-kr', KO],
    ['the header over a declaration that disagrees, the other way', saysKorean, 'utf-8', 'Café ☕ 한글'],
    ['a header the reader does not know is no header', korean, 'x-bogus-label', KO],
    ['the first declaration in the page', twoMetas, undefined, KO],
    ['a byte-order mark over the header', bom, 'euc-kr', 'Café ☕ 한글'],
    ['nothing declared', plain, undefined, 'Café ☕ 한글'],
  ] as [string, Uint8Array, string | undefined, string][]) {
    await withWeb({'https://hanbit.example/': {body, charset}, 'https://hanbit.example/hanbit.css': {body: readFileSync(new URL('./fixtures/site/korean/hanbit.css', import.meta.url))}}, async () => {
      const site = await prepareSite('https://hanbit.example/', 'read', person);
      assert.equal(site.document.title, title, row);
    });
  }
  // The header wins even when it is wrong, as in a browser: EUC-KR bytes under a UTF-8 header are not Korean.
  await withWeb({'https://hanbit.example/': {body: korean, charset: 'utf-8'}, 'https://hanbit.example/hanbit.css': {body: 'a{}'}}, async () => {
    const site = await prepareSite('https://hanbit.example/', 'read', person);
    assert.notEqual(site.document.title, KO);
    assert.ok(site.document.title?.includes('\uFFFD'), 'decoded as UTF-8, with replacement characters');
  });
});

test('a stylesheet is read the same way: its header\'s charset over its @charset, an unknown header skipped, then the page\'s encoding', async () => {
  const {readFileSync} = await import('node:fs');
  const korean = readFileSync(new URL('./fixtures/site/korean/index.html', import.meta.url));
  const sheet = readFileSync(new URL('./fixtures/site/korean/hanbit.css', import.meta.url));
  const swap = (from: RegExp, to: string) => Uint8Array.from(Buffer.from(Buffer.from(sheet).toString('latin1').replace(from, to), 'latin1'));
  for (const [row, body, charset, found] of [
    ['the header over an @charset that disagrees', swap(/@charset "euc-kr";/, '@charset "utf-8";'), 'euc-kr', '굴림'],
    ['an @charset under an unknown header', sheet, 'x-bogus-label', '굴림'],
    ['nothing declared: the page\'s encoding', swap(/@charset "euc-kr";/, ''), undefined, '굴림'],
    ['an unknown header and nothing declared: the page\'s encoding', new TextEncoder().encode('.plain{color:#123456}'), 'x-bogus-label', '#123456'],
  ] as [string, Uint8Array, string | undefined, string][]) {
    await withWeb({'https://hanbit.example/': {body: korean}, 'https://hanbit.example/hanbit.css': {body, charset}}, async () => {
      const site = await prepareSite('https://hanbit.example/', 'read', person);
      assert.ok(site.sheets.map(s => s.text).join('').includes(found), row + ': ' + JSON.stringify(site.report.issues));
      assert.deepEqual(site.report.issues.filter(i => i.address.endsWith('hanbit.css')), [], row);
    });
  }
});

test('every address left in a fetched page is a file it fetched, a picture or font written into it where nothing in it can run, a web link to follow, or #', async () => {
  const sha = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
  // A picture written into the page as a data: address, here an SVG that holds a script: as a picture it cannot run, as a document it could.
  const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><script>top.postMessage("svg-ran","*")</script></svg>');
  const png = 'data:image/png;base64,iVBORw0KGgo=', font = 'data:font/woff2;base64,d09GMgABAAA=';
  const own = '/%2FUsers%2Fme%2FLibrary%2FApplication%20Support%2Fstudio.aphrodite.mela%2Fboard-media%2F' + sha + '.png';
  const body = [
    '<img id="own" src="' + own + '">', '<img id="local" src="//localhost/%2FUsers%2Fme%2Fboard-media%2F' + sha + '.png">',
    '<img id="ctl" src="\x01media:' + sha + '">', '<img id="hero" src="/img/hero" srcset="/img/hero 1x, /none.png 2x">',
    '<div id="sty" style="background:url(' + own + ')">d</div>', '<style>.a{background:url(//localhost/x.png)}@import url(/more.css);</style>',
    '<a id="rel" href="/about">a</a>', '<a id="proto" href="//other.example/x">b</a>', '<a id="plain" href="http://plain.example/">c</a>',
    '<a id="mail" href="mailto:a@b.example">d</a>', '<a id="frag" href="#top">e</a>', '<a id="ws" href=" \x01HTTPS://Site.example/x ">f</a>',
    '<form id="form" action="/send"></form>', '<iframe id="frame" src="https://maps.example/"></iframe>', '<video id="video" src="/loop.mp4" poster="/none.png"></video>',
    '<link id="pre" rel="preload" href="/font.woff2">', '<object id="obj" data="/x.swf"></object>', '<svg><image id="svgimg" href="' + own + '"/></svg>',
    '<svg><rect id="mask" mask="url(' + own + ')" filter="url(//localhost/f.svg#f)" fill="url(#grad)" cursor="url(/c.cur), auto"/></svg>',
    // Pictures and fonts written into the page: kept only where they are shown as a picture or used as a font.
    '<img id="dsvg" src="' + svg + '">', '<img id="dpng" src="' + png + '" srcset="' + png + ' 1x, data:image/gif;base64,R0lGODlh 2x">',
    '<picture><source id="dsource" srcset="data:image/webp;base64,UklGRg== 1x"><img id="dpic" src="data:image/jpeg;base64,/9j/"></picture>',
    '<svg><image id="dimage" href="data:image/avif;base64,AAAA"/></svg>', '<div id="dsty" style="background-image:url(\'data:image/gif;base64,R0lGODlh\')">d</div>',
    '<style>.d{background:url(' + png + ')}@font-face{font-family:F;src:url(' + font + ') format("woff2"),url(data:application/x-font-ttf;base64,AAEAAA==)}.e{background:url(' + font + ')}.f{background:url("data:text/css,a")}</style>',
    // … and nowhere else, nor of any other type.
    '<object id="dobj" data="' + svg + '"></object>', '<iframe id="dframe" src="' + svg + '"></iframe>', '<svg><use id="duse" href="' + svg + '#a"/></svg>',
    '<embed id="demb" src="' + svg + '">', '<a id="dlink" href="' + png + '">g</a>', '<link id="dicon" rel="icon" href="' + png + '">',
    '<video><source id="dvsrc" src="' + png + '"></video>', '<img id="dtext" src="data:text/plain,hi">', '<img id="dapp" src="data:application/octet-stream;base64,AA==">',
    '<img id="dfont" src="' + font + '">',
    // A mail link and a plain http link are links to follow, on a link only.
    '<map><area id="marea" href="mailto:c@d.example"></map>', '<img id="himg" src="http://plain.example/x.png">', '<form id="mform" action="mailto:a@b.example"></form>',
  ].join('');
  await withWeb({'https://site.example/': {body: '<!doctype html><title>t</title>' + body}, 'https://site.example/img/hero': {body: PNG}}, async () => {
    const site = await prepareSite('https://site.example/', 'bring', person);
    const html = site.document.html, elements = allElements(html, false);
    const at = (id: string, name: string) => elements.find(e => e.attrs.some(a => a.name === 'id' && a.value === id))
      ?.attrs.find(a => (a.prefix ? a.prefix + ':' + a.name : a.name) === name)?.value;
    const hero = 'media:' + site.media[0];
    for (const [id, name, value] of [
      ['own', 'src', '#'], ['local', 'src', '#'], ['ctl', 'src', '#'], ['hero', 'src', hero], ['hero', 'srcset', hero + ' 1x, # 2x'],
      ['rel', 'href', 'https://site.example/about'], ['proto', 'href', 'https://other.example/x'], ['plain', 'href', 'http://plain.example/'], ['mail', 'href', 'mailto:a@b.example'],
      ['frag', 'href', '#top'], ['ws', 'href', 'https://site.example/x'], ['form', 'action', '#'], ['frame', 'src', '#'], ['video', 'src', '#'],
      ['video', 'poster', '#'], ['pre', 'href', '#'], ['obj', 'data', '#'], ['svgimg', 'href', '#'],
      ['mask', 'mask', 'url("#")'], ['mask', 'filter', 'url("#")'], ['mask', 'fill', 'url(#grad)'], ['mask', 'cursor', 'url("#"), auto'],
      ['dsvg', 'src', svg], ['dpng', 'src', png], ['dpng', 'srcset', png + ' 1x, data:image/gif;base64,R0lGODlh 2x'], ['dsource', 'srcset', 'data:image/webp;base64,UklGRg== 1x'],
      ['dpic', 'src', 'data:image/jpeg;base64,/9j/'], ['dimage', 'href', 'data:image/avif;base64,AAAA'], ['dsty', 'style', 'background-image:url(\'data:image/gif;base64,R0lGODlh\')'],
      ['dobj', 'data', '#'], ['dframe', 'src', '#'], ['duse', 'href', '#'], ['demb', 'src', '#'], ['dlink', 'href', '#'], ['dicon', 'href', '#'], ['dvsrc', 'src', '#'],
      ['dtext', 'src', '#'], ['dapp', 'src', '#'], ['dfont', 'src', '#'], ['marea', 'href', 'mailto:c@d.example'], ['himg', 'src', '#'], ['mform', 'action', '#'],
    ]) assert.equal(at(id, name), value, id + ' ' + name);
    // In a stylesheet: a picture anywhere, a font only in @font-face, and nothing else written in.
    assert.ok(html.includes('.d{background:url(' + png + ')}'), 'a picture in a style stays');
    assert.ok(html.includes('src:url(' + font + ') format("woff2"),url(data:application/x-font-ttf;base64,AAEAAA==)'), 'fonts in @font-face stay');
    assert.ok(html.includes('.e{background:url("#")}') && html.includes('.f{background:url("#")}'), 'a font outside @font-face, and text, do not');
    assert.match(html, /<div id="sty" style="background:url\(&quot;#&quot;\)">/);
    assert.match(html, /\.a\{background:url\("#"\)\}/);
    assert.doesNotMatch(html, /@import/, 'a sheet the page imports and that did not come is not left to load');
    for (const {name, value} of addresses(html)) {
      assert.ok(/^media:[0-9a-f]{64}(?:#.*)?$/.test(value) || /^#/.test(value) || /^https:\/\//.test(value) || name === 'srcset'
        || /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/.test(value) || /^(?:http:\/\/|mailto:)/.test(value) && name === 'href', name + '=' + value);
    }
    assert.ok(!html.includes(own) && !html.includes('localhost'), 'no shape of the frame\'s own addresses is left');
  });
});

test('a media: name in a style, on someone else\'s page, is refused as outside', async () => {
  const sha = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
  await withWeb({'https://site.example/': {body: '<!doctype html><title>t</title><p style="background:url(media:' + sha + ')">p</p><style>.b{background:url(media:' + sha + ')}</style>'}}, async () => {
    const site = await prepareSite('https://site.example/', 'bring', person);
    assert.deepEqual(site.report.issues.filter(i => i.code === 'outside').map(i => i.address), ['media:' + sha, 'media:' + sha]);
    assert.doesNotMatch(site.document.html, new RegExp(sha));
  });
  // A stylesheet the page links names the person's files the same way, and is refused the same way, each name as outside.
  const named = ['media:' + sha, 'page:board-1', 'file:///Users/me/secret.png', 'asset://localhost/x.png', 'https://asset.localhost/x.png'];
  await withWeb({'https://site.example/': {body: '<!doctype html><title>t</title><link rel="stylesheet" href="/a.css"><p class="a">p</p>'},
    'https://site.example/a.css': {body: named.map((url, i) => '.a' + i + '{background:url("' + url + '")}').join('')}}, async () => {
    const site = await prepareSite('https://site.example/', 'bring', person);
    assert.deepEqual(site.report.issues.filter(i => i.code === 'outside').map(i => i.address), named);
    for (const url of named) assert.ok(!site.document.html.includes(url), url);
  });
});

test('a page with no files of its own still lands only within its reading, and only once', async () => {
  await withWeb({'https://site.example/': {body: '<!doctype html><title>t</title><p>x</p>'}}, async () => {
    const {project, target} = setup();
    const site = await prepareSite('https://site.example/', 'bring', person);
    assert.deepEqual(site.media, []);
    await landSite(site, person, target);
    await assert.rejects(landSite(site, person, target), e => e === 'no_session', 'a second press lands nothing');
    const late = await prepareSite('https://site.example/', 'bring', person);
    await late.transport.close();
    await assert.rejects(landSite(late, person, target), e => e === 'no_session', 'nor does a reading that has ended');
    assert.equal(project.pages.length, 2);
  });
});

test('a landing hands back where its page came from, from writeOrigin alone: the address asked, the address it ended at, and when it was fetched', async () => {
  await withWeb({'https://site.example/start': {final: 'https://www.site.example/home/', body: '<!doctype html><title>t</title><p>x</p>'}}, async () => {
    const {project, target} = setup();
    const before = Date.now();
    const site = await prepareSite('https://site.example/start', 'bring', person);
    const after = Date.now();
    const landed = await landSite(site, person, target);
    assert.deepEqual(landed.origin, {address: 'https://site.example/start', finalAddress: 'https://www.site.example/home/', fetchedAt: landed.origin.fetchedAt, kind: 'other-site'});
    const when = Date.parse(landed.origin.fetchedAt);
    assert.ok(when >= before && when <= after, 'fetched between the press and the page being ready');
    assert.ok(Object.isFrozen(landed.origin) && landed.origin !== site.origin, 'written once, by writeOrigin, and not to be changed after');
    assert.deepEqual(Object.keys(project.pages[1]).sort(), ['blocks', 'html', 'id', 'kind', 'name'], 'no page key yet: the follow-up after the bring-in screens adds it (ruling 1)');
  });
  const {readFileSync} = await import('node:fs');
  const source = readFileSync(new URL('../src/site/read.ts', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.equal(code.match(/\bwriteOrigin\(/g)?.length, 2, 'defined once and called once, in landSite');
  assert.match(code.slice(code.indexOf('export async function landSite')), /origin: writeOrigin\(page, site\.origin\)/);
  assert.doesNotMatch(code, /importOrigin|\bpage\.origin\b|\.origin\s*=/, 'nothing else puts an origin on a page');
});

test('the reader\'s limits hold at their numbers: a page full of sheets, 128 issues, and one text of 6,000,000 bytes on both sides', async () => {
  const {readFileSync} = await import('node:fs');
  // Sheets are inlined while the page has room: the one that would pass what a free page holds is not, and says so.
  const sheet = '/*' + 'x'.repeat(1_100_000) + '*/a{}';
  await withWeb({'https://site.example/': {body: '<!doctype html><title>t</title><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css"><p>x</p>'},
    'https://site.example/a.css': {body: sheet}, 'https://site.example/b.css': {body: sheet}}, async () => {
    const site = await prepareSite('https://site.example/', 'read', person);
    assert.deepEqual(site.report.issues, [{address: '/b.css', code: 'page_full', kind: 'stylesheet'}]);
    assert.equal(site.sheets.length, 1);
  });
  // The report keeps 128 issues and counts the rest.
  await withWeb({'https://site.example/': {body: '<!doctype html><title>t</title>' + Array.from({length: 200}, (_, i) => '<iframe src="https://frames.example/' + i + '"></iframe>').join('')}}, async () => {
    const site = await prepareSite('https://site.example/', 'read', person);
    assert.equal(MAX_ISSUES, 128);
    assert.deepEqual([site.report.issues.length, site.report.overflow, site.report.notFetched.frame], [128, 72, 200]);
  });
  assert.equal(MAX_TEXT_BYTES, 6_000_000);
  assert.match(readFileSync(new URL('../src-tauri/src/references/fetch.rs', import.meta.url), 'utf8'), /const TEXT_BYTES: usize = 6_000_000;/);
});

test('a resource the reading\'s budgets, its deadline or its end refuse is an issue with that code, and the page still comes', async () => {
  const page = '<!doctype html><title>t</title><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css"><link rel="stylesheet" href="/c.css"><img src="/d.png"><img src="/e.png">';
  await withWeb({'https://site.example/': {body: page}, 'https://site.example/a.css': {refuse: 'request_limit'}, 'https://site.example/b.css': {refuse: 'byte_limit'},
    'https://site.example/c.css': {refuse: 'no_session'}, 'https://site.example/d.png': {refuse: 'timed_out'}, 'https://site.example/e.png': {refuse: 'request_limit'}}, async () => {
    const site = await prepareSite('https://site.example/', 'bring', person);
    assert.deepEqual(site.report.issues.map(i => [i.address, i.code, i.kind]), [
      ['/a.css', 'request_limit', 'stylesheet'], ['/b.css', 'byte_limit', 'stylesheet'], ['/c.css', 'no_session', 'stylesheet'], ['/d.png', 'timed_out', 'file'], ['/e.png', 'request_limit', 'file']]);
    assert.equal(site.document.title, 't');
  });
});
