import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {chromium, webkit, type Browser, type BrowserType, type Page} from 'playwright-core';
import {browserLaunchArgs, killBrowserProcess, readBrowserPid, releaseBrowserTransport} from './support/keyboard-browser';
import {personAt} from '../src/agent/dispatch';
import {framedDocument, renderShell} from '../src/free-page';
import {prepareSite} from '../src/site/read';
import {lockPage, stripPage} from '../src/site/safe';
import {fakeWeb, PNG} from './support/site-web';

/**
 * Fix 1 (A4): what is handed over is run in a real browser, in the real frame a free page gets (framedDocument inside
 * renderShell's sandboxed frame), and nothing of the fetched page may run. Every payload sets a mark on the frame's document
 * if any of its code runs. Chromium always; WebKit when Playwright's WebKit is on this Mac (it is not installed here).
 * Each lock is held on its own: stripping alone stops every payload, and the policy alone stops every script.
 */
const R = 'document.documentElement.dataset.ran=1';
const payloads: string[] = [
  // Review A's four, and the two it named beside them.
  '<<script></script>img src=x onerror=' + R + '>',
  '<<base>script>' + R + '<<base>/script>',
  '<select><img src=x onerror=' + R + '></select>',
  '<select><svg onload=' + R + '></svg></select>',
  '<<script></script>script>' + R + '<<script></script>/script>',
  '<<meta http-equiv=refresh content=0>img src=x onerror=' + R + '>',
  // Review b's further shapes.
  '<<base href=x>img src=x onerror=' + R + '>',
  '<<script></script>script>' + R + '</script>', '<img src=x onerror=' + R + ' onerror=' + R + '>', '<img src=x onerror="" onerror=' + R + '>',
  // The first strip table, each now setting the mark.
  '<script>' + R + '</script>', '<SCRIPT>' + R + '</SCRIPT>', '<ScRiPt>' + R + '</sCrIpT>',
  '<svg><script>' + R + '</script></svg>', '<template><script>' + R + '</script></template>',
  '<img src=x ONERROR="' + R + '">', '<img src=x\n  onerror  =  "' + R + '">', '<p onmouseover="' + R + '" style="height:100px">p</p>',
  '<svg onload="' + R + '"></svg>', '<svg><animate onbegin="' + R + '" attributeName="x" dur="1ms"/></svg>',
  '<a href="javascript:' + R + '">a</a>', '<iframe src="javascript:' + R + '"></iframe>',
  '<iframe srcdoc="&lt;script&gt;parent.document.documentElement.dataset.ran=1&lt;/script&gt;"></iframe>',
  '<meta http-equiv="refresh" content="0;url=javascript:' + R + '">',
  '<base href="javascript:' + R + '//"><a href="x">x</a>',
  '<form action="javascript:' + R + '"><input type="submit"></form>',
  '<svg><a><animate attributeName="href" values="#;javascript:' + R + '" dur="1ms"/><text>t</text></a></svg>',
  '<svg><set attributeName="onclick" to="' + R + '"/></svg>',
  '<details open ontoggle="' + R + '">d</details>', '<input autofocus onfocus="' + R + '">', '<body onload="' + R + '">',
  '<video><source onerror="' + R + '"></video>', '<object data="javascript:' + R + '"></object>', '<embed src="javascript:' + R + '">',
  // Parser-difference families.
  '<table><img src=x onerror=' + R + '></table>', '<table><td><svg onload=' + R + '></svg></td></table>',
  '<noscript><img src=x onerror=' + R + '></noscript>', '<noscript><p title="</noscript><img src=x onerror=' + R + '>"></p></noscript>',
  '<div><template shadowrootmode="open"><img src=x onerror=' + R + '></template></div>',
  '<svg><style><img src=x onerror=' + R + '></style></svg>', '<svg><title><img src=x onerror=' + R + '></title></svg>',
  '<math><style><img src=x onerror=' + R + '></style></math>', '<math><mtext><table><mglyph><style><img src=x onerror=' + R + '>',
  '<svg></p><style><a id="</style><img src=x onerror=' + R + '>">',
  '<!--><img src=x onerror=' + R + '>-->', '<!-- --!><img src=x onerror=' + R + '>-->', '<p><![CDATA[><img src=x onerror=' + R + '>]]></p>',
  '<svg><![CDATA[</svg><img src=x onerror=' + R + '>]]></svg>', '<img src=x\x0conerror=' + R + '>', '<img src=x\tonerror=' + R + '>',
  '<a href="java&#x09;script:' + R + '">a</a>', '<a href="&#106;avascript:' + R + '">a</a>', '<a href="\x01javascript:' + R + '">a</a>',
  '<xmp><img src=x onerror=' + R + '></xmp>', '<textarea><img src=x onerror=' + R + '></textarea>', '<style><img src=x onerror=' + R + '></style>',
];
const page = (body: string) => '<!doctype html><html><head><title>t</title></head><body>' + body + '</body></html>';

// Chromium is launched the way the repository's other browser tests launch it (tests/support/keyboard-browser.ts): CHROME_BIN when
// given, Playwright's own build when it is here, and otherwise the installed Chrome, as on CI. WebKit only when it is on this Mac.
const engines: BrowserType[] = [chromium, ...(existsSync(webkit.executablePath()) ? [webkit] : [])];
const launched = new Map<BrowserType, Promise<{browser: Browser; pid?: number}>>();
function browserFor(engine: BrowserType) {
  let found = launched.get(engine);
  if (!found) {
    found = (async () => {
      if (engine !== chromium) return {browser: await engine.launch({headless: true})};
      const executablePath = process.env.CHROME_BIN, full = existsSync(chromium.executablePath());
      // The same arguments the page-view press test gives the installed Chrome, which otherwise drops a sandboxed srcdoc frame.
      const browser = await chromium.launch({executablePath, channel: executablePath || full ? undefined : 'chrome',
        args: [...browserLaunchArgs(executablePath), '--disable-features=', '--disable-gpu'], ignoreDefaultArgs: ['--allow-pre-commit-input']});
      return {browser, pid: await readBrowserPid(browser)};
    })();
    launched.set(engine, found);
  }
  return found;
}
// One browser per engine for the whole file, closed within a bound and killed past it.
after(async () => {
  for (const found of launched.values()) {
    const {browser, pid} = await found;
    const closed = await Promise.race([browser.close().then(() => true, () => true), new Promise<boolean>(r => setTimeout(() => r(false), 5000))]);
    if (!closed) { killBrowserProcess(pid); releaseBrowserTransport(browser); }
  }
});
// The shell is served from an address the page routes to itself: the installed Chrome (158 on this Mac) drops a sandboxed
// srcdoc frame put in with setContent, and served this way it loads as the app's frames do.
const served = new WeakMap<Page, {body: string}>();
async function tab(engine: BrowserType): Promise<Page> {
  const page = await (await (await browserFor(engine)).browser.newContext()).newPage();
  const doc = {body: ''};
  served.set(page, doc);
  await page.route('http://site-frame.test/', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: doc.body}));
  return page;
}
/**
 * Whether any code of the page ran in the frame a free page gets. Without a policy the page is followed by a sentinel image whose
 * error handler marks the end, so a slow machine is waited for rather than raced; with the policy no handler can run, and a
 * short wait after load stands in for it.
 */
async function ran(page: Page, html: string, sentinel = false) {
  const doc = sentinel ? html + '<img src="x" onerror="document.documentElement.dataset.done=1">' : html;
  served.get(page)!.body = renderShell(framedDocument(doc, {media: () => undefined, origins: []}), []);
  await page.goto('http://site-frame.test/', {waitUntil: 'load'});
  const frame = page.frames().find(f => f !== page.mainFrame());
  assert.ok(frame, 'the page has its frame');
  if (sentinel) await frame.waitForFunction(() => document.documentElement.dataset.done === '1', null, {timeout: 10_000});
  await page.waitForTimeout(sentinel ? 50 : 150);
  return frame.evaluate(() => document.documentElement.dataset.ran === '1');
}

test('the browsers this runs in', () => {
  assert.equal(engines[0], chromium, 'Chromium is always run');
  console.log('[site-frame] engines: ' + engines.map(e => e.name()).join(', ') + (engines.includes(webkit) ? '' : ' (WebKit is not on this Mac: its run is the planner\'s to arrange)'));
});

for (const engine of engines) {
  test(engine.name() + ': the frame runs a page\'s code when nothing stops it, so the mark can be seen', async () => {
    const tabPage = await tab(engine);
    assert.equal(await ran(tabPage, page('<img src=x onerror=' + R + '>'), true), true);
    assert.equal(await ran(tabPage, page('<script>' + R + '</script>'), true), true);
  });

  test(engine.name() + ': stripping alone leaves nothing that runs, for every payload', async () => {
    const tabPage = await tab(engine);
    for (const body of payloads) assert.equal(await ran(tabPage, stripPage(page(body)).html, true), false, body);
  });

  test(engine.name() + ': the policy alone stops every script, and the host\'s own script still runs', async () => {
    const tabPage = await tab(engine);
    for (const body of ['<script>' + R + '</script>', '<img src=x onerror=' + R + '>', '<svg onload=' + R + '></svg>', '<details open ontoggle=' + R + '>d</details>', '<body onload=' + R + '>'])
      assert.equal(await ran(tabPage, lockPage(page(body))), false, body);
    // The host's script ran before the page's policy was read: Esc inside the frame still reaches the host.
    await ran(tabPage, lockPage(page('<p>p</p>')));
    await tabPage.evaluate(() => { (window as unknown as {heard: unknown[]}).heard = []; addEventListener('message', e => (window as unknown as {heard: unknown[]}).heard.push(e.data)); });
    await tabPage.frames().find(f => f !== tabPage.mainFrame())!.locator('p').click();
    await tabPage.keyboard.press('Escape');
    await tabPage.waitForTimeout(100);
    assert.deepEqual(await tabPage.evaluate(() => (window as unknown as {heard: unknown[]}).heard), [{aphrodite: 'frame', kind: 'escape'}]);
  });

  test(engine.name() + ': an SVG picture written into the page shows and runs nothing of its script, which runs when the same SVG is a document', async () => {
    const context = await (await browserFor(engine)).browser.newContext();
    // Every window keeps what reaches it, from before any of its own code runs.
    await context.addInitScript(() => { const w = window as unknown as {heard: unknown[]}; w.heard = []; addEventListener('message', e => w.heard.push(e.data)); });
    const tabPage = await context.newPage();
    const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/><script>top.postMessage("svg-ran","*")</script></svg>');
    const docs: Record<string, string> = {};
    await tabPage.route('http://site-frame.test/*', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: docs[new URL(route.request().url()).pathname]}));
    const heard = () => tabPage.evaluate(() => (window as unknown as {heard: unknown[]}).heard.filter(d => d === 'svg-ran').length);
    // As a document in a frame with no policy, its script runs and reaches the top: what the next part looks for can be seen.
    docs['/control'] = '<!doctype html><iframe src="' + svg + '"></iframe>';
    await tabPage.goto('http://site-frame.test/control', {waitUntil: 'load'});
    await tabPage.waitForFunction(() => (window as unknown as {heard: unknown[]}).heard.includes('svg-ran'), null, {timeout: 10_000});
    // As the picture a reading keeps, in the frame a free page gets: it is shown, and nothing of it runs.
    const person = personAt({isTrusted: true})!;
    const web = fakeWeb({'https://site.example/': {body: page('<img id="pic" src="' + svg + '">')}});
    web.install();
    let html: string;
    try { html = (await prepareSite('https://site.example/', 'bring', person)).document.html; } finally { web.remove(); }
    assert.ok(html.includes('src="' + svg + '"'), 'the picture is kept as written');
    docs['/'] = renderShell(framedDocument(html, {media: () => undefined, origins: []}), []);
    await tabPage.goto('http://site-frame.test/', {waitUntil: 'load'});
    const frame = tabPage.frames().find(f => f !== tabPage.mainFrame())!;
    await frame.waitForFunction(() => { const img = document.getElementById('pic') as HTMLImageElement | null; return !!img && img.complete && img.naturalWidth === 8; }, null, {timeout: 10_000});
    await tabPage.waitForTimeout(150);
    assert.equal(await heard(), 0, 'shown as a picture, its script never ran');
    await context.close();
  });

  test(engine.name() + ': the document a reading hands over runs nothing, for every payload', async () => {
    const tabPage = await tab(engine);
    const person = personAt({isTrusted: true})!;
    for (const body of payloads) {
      const web = fakeWeb({'https://site.example/': {body: page(body)}, 'https://site.example/x': {body: PNG}});
      web.install();
      try {
        const site = await prepareSite('https://site.example/', 'bring', person);
        assert.equal(await ran(tabPage, site.document.html), false, body);
      } finally { web.remove(); }
    }
  });
}
