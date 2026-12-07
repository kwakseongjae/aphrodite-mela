import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {commands} from '../src/agent/commands.mjs';
import {judge} from '../src/agent/authority';
import * as contractMod from '../src/agent/contract';
import {openLink} from '../src/board-file';
import {keyboardBrowser} from './support/keyboard-browser';

const oneSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;

test('authority.ts says reading the open board (not blanket reading) and contract.ts exports shared screenPage helper', () => {
  const closed = judge('edit', 'claude-code', {mode: 'design', holder: null, now: 1_700_000_000_000});
  assert.equal(closed.allow, false);
  if (!closed.allow) {
    assert.match(closed.error, /Reading the open board works without it\./);
    assert.doesNotMatch(closed.error, /(?<!open board )Reading works without it/i);
  }
  const other = judge('edit', 'astra', {mode: 'connected', holder: null, now: 1_700_000_000_000, allowed: ['claude-code']});
  assert.equal(other.allow, false);
  if (!other.allow) {
    assert.match(other.error, /Reading the open board works without it\./);
  }
  const src = readFileSync(new URL('../src/agent/authority.ts', import.meta.url), 'utf8');
  assert.match(src, /Reading the open board is always allowed/);
  assert.equal(typeof (contractMod as Record<string, unknown>).screenPage, 'function', 'contract.ts must export screenPage');
  assert.equal(typeof (contractMod as Record<string, unknown>).screenSelectedBlock, 'function', 'contract.ts must export screenSelectedBlock');
});

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;

before(async () => {
  rig = await keyboardBrowser();
});

after(async () => {
  await rig?.browser.close();
});

beforeEach(async () => {
  await rig.page.setViewportSize({width: 1280, height: 800});
  await rig.page.goto('http://localhost/');
  await rig.page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
  await rig.page.goto('http://localhost/');
  await rig.page.locator('[data-action="welcome-sample"]').click();
  await rig.page.locator('.space-frame.active').waitFor();
  await rig.page.evaluate('scene.board()');
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
});

const runAgent = <T = Record<string, any>>(kind: string, payload: Record<string, unknown> = {}, surface = 'loopback', caller = 'claude-code') =>
  rig.page.evaluate<T>(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, ${JSON.stringify(caller)}, ${JSON.stringify(surface)})`);

test('Home rules: hub-pin and hub-move are refused 403 and hub-duplicate stops naming aphrodite_create_board (Sec 5)', async () => {
  const {page} = rig;
  await page.evaluate("scene.resetDoor(['claude-code'], true)");
  const found = await runAgent('find', {query: ''});
  const boardId = found.matches[0].project_id as string;

  for (const name of ['hub-pin', 'hub-move']) {
    for (const [kind, payload] of [
      ['act', {action: name, data: {id: boardId}}],
      ['ui', {action: 'act', name, data: {id: boardId}}],
    ] as Array<[string, Record<string, unknown>]>) {
      const res = await runAgent(kind, payload);
      assert.equal(res.status, 403, `${name} via ${kind} must be 403, got ${JSON.stringify(res)}`);
      assert.equal(oneSentence(String(res.error ?? '')), 1, `one sentence: ${res.error}`);
    }
  }

  const dup = await runAgent('act', {action: 'hub-duplicate', data: {id: boardId}});
  assert.equal(dup.status, 403, JSON.stringify(dup));
  assert.equal(oneSentence(String(dup.error ?? '')), 1, `one sentence: ${dup.error}`);
  assert.doesNotMatch(String(dup.error ?? ''), /aphrodite_create_board/, 'hub-duplicate refusal must not point at aphrodite_create_board');
  assert.match(String(dup.error ?? ''), /not available to agents yet/i);
});

test('one page on screen for every read: state, render default page, and html/text link agree with contract under Page View and hidden starter (Sec 5)', async () => {
  const {page} = rig;
  const c0 = await runAgent('contract');
  const p1 = c0.pages[0].page_id as string;
  const p2 = c0.pages[1].page_id as string;
  const p2Name = c0.pages[1].name as string;
  const heroP1 = c0.pages[0].blocks[0].block_id as string;

  // Select a block on p1, then person opens Page View on p2.
  await page.evaluate(`(() => { window.aphroditeAgent.run('act', {action: 'select', data: {id: ${JSON.stringify(heroP1)}}}, 'claude-code', 'loopback'); })()`);
  await page.evaluate(id => {
    const b = document.createElement('button');
    b.id = 's5-pv-open';
    b.dataset.action = 'page-view';
    b.dataset.id = id;
    Object.assign(b.style, {position: 'fixed', left: '0', top: '0', width: '24px', height: '24px', zIndex: '2147483647'});
    document.body.append(b);
  }, p2);
  await page.locator('#s5-pv-open').click();
  await page.evaluate(() => document.querySelector('#s5-pv-open')?.remove());

  const cPV = await runAgent('contract');
  const sPV = await runAgent('state');
  assert.equal(cPV.active_page_id, p2);
  assert.equal(cPV.selection, null);
  assert.equal(sPV.state.frame, p2, 'state.frame must match contract.active_page_id under Page View');
  assert.equal(sPV.state.page, p2Name, 'state.page must match open Page View page name');
  assert.equal(sPV.state.selectedId, '', 'state.selectedId must be blank under Page View just like contract.selection');

  // Desktop page to verify default page of render (when no page_id given) is p2 under Page View and sec-vis under hidden starter.
  const desk = await keyboardBrowser();
  try {
    await desk.page.addInitScript(`(() => {
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: (cmd) => {
          if (cmd === 'render_page' || cmd === 'render_free_page') return Promise.resolve('iVBORw0KGgo=');
          if (cmd === 'workspace_read') return Promise.resolve({revision: 0, path: '/tmp/test', data: null});
          if (cmd === 'workspace_write') return Promise.resolve({revision: 1});
          if (cmd === 'agent_bridge_start') return Promise.resolve({port: 0, token: 't', file: '/tmp/e'});
          if (cmd === 'opened_take') return Promise.resolve({links: [], files: []});
          if (cmd === 'plugin:event|listen') return Promise.resolve(1);
          return Promise.resolve({});
        },
      };
    })();`);
    await desk.page.goto('http://localhost/');
    await desk.page.waitForFunction(() => Boolean((window as any).aphroditeAgent));
    await desk.page.evaluate("scene.resetDoor(['claude-code'], false, true)");
    const runDesk = (kind: string, payload: Record<string, unknown> = {}) =>
      desk.page.evaluate(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, 'claude-code', 'loopback')`) as Promise<Record<string, any>>;

    const dc0 = await runDesk('contract');
    const deskProjId = dc0.project.project_id as string;
    const dp1 = dc0.active_page_id as string;
    const madeP2 = await runDesk('apply', {reason: 'Add second page for Page View render test.', base_revision: dc0.revision, ops: [{op: 'page', name: 'Desk Second'}]});
    assert.equal(madeP2.ok, true, JSON.stringify(madeP2));
    const dp2 = madeP2.created_pages[0].page_id as string;
    const madeHtml = await runDesk('apply', {reason: 'Add HTML page for link check.', base_revision: (await runDesk('state')).revision, ops: [{op: 'html_page', name: 'Desk HTML', html: '<h1>Desk HTML</h1>'}]});
    assert.equal(madeHtml.ok, true, JSON.stringify(madeHtml));
    const dHtml = madeHtml.created_pages[0].page_id as string;
    // Switch activePageId back to dp1 so Page View on dp2 differs from currentPage(project) (Opus T4).
    const backToP1 = await runDesk('act', {action: 'page', data: {id: dp1}, reason: 'Keep dp1 active under Page View.', base_revision: (await runDesk('state')).revision});
    assert.equal(backToP1.ok, true, JSON.stringify(backToP1));
    assert.equal((await runDesk('contract')).active_page_id, dp1);
    await desk.page.evaluate(id => {
      const b = document.createElement('button');
      b.id = 's5-desk-pv-open';
      b.dataset.action = 'page-view';
      b.dataset.id = id;
      Object.assign(b.style, {position: 'fixed', left: '0', top: '0', width: '24px', height: '24px', zIndex: '2147483647'});
      document.body.append(b);
    }, dp2);
    await desk.page.locator('#s5-desk-pv-open').click();
    await desk.page.evaluate(() => document.querySelector('#s5-desk-pv-open')?.remove());
    const rendered = await runDesk('render', {});
    assert.equal(rendered.ok, true, JSON.stringify(rendered));
    assert.equal(rendered.page_id, dp2, 'render without page_id must default to pageOnScreen() under Page View');
    // Neon Mutation 2: html/text link must point to the named HTML page (never currentPage dp1).
    const htmlInPv = await runDesk('html', {page_id: dHtml});
    const textInPv = await runDesk('text', {page_id: dHtml});
    assert.equal(htmlInPv.link, openLink(deskProjId, dHtml), `html link under Page View must name ${dHtml}: ${JSON.stringify(htmlInPv)}`);
    assert.equal(textInPv.link, openLink(deskProjId, dHtml), `text link under Page View must name ${dHtml}: ${JSON.stringify(textInPv)}`);

    // Hidden starter board with a visible section page and an HTML page inserted while starter stays hidden.
    await desk.page.evaluate("scene.board('Hidden Starter Board')");
    await desk.page.evaluate("scene.resetDoor(['claude-code'], false)");
    const fresh = await runDesk('contract');
    const hiddenProjId = fresh.project.project_id as string;
    const added = await runDesk('apply', {
      reason: 'Add a visible page while starter stays hidden.',
      base_revision: fresh.revision,
      patch: [
        {op: 'insert_page', index: 1, page: {id: 'sec-vis', name: 'Visible Section', blocks: []}},
        {op: 'insert_page', index: 2, page: {id: 'html-vis', name: 'Visible HTML', kind: 'html', html: '<p>Visible</p>', blocks: []}},
      ],
    });
    assert.equal(added.ok, true, JSON.stringify(added));
    const cHidden = await runDesk('contract');
    const sHidden = await runDesk('state');
    assert.equal(cHidden.active_page_id, 'sec-vis');
    assert.equal(sHidden.state.frame, 'sec-vis', 'state.frame must match shownPage on hidden-starter board');
    assert.equal(sHidden.state.page, 'Visible Section', 'state.page must match shownPage name');
    const renderedHidden = await runDesk('render', {});
    assert.equal(renderedHidden.ok, true, JSON.stringify(renderedHidden));
    assert.equal(renderedHidden.page_id, 'sec-vis', 'render without page_id must use shownPage on hidden-starter board');
    const htmlHidden = await runDesk('html', {page_id: 'html-vis'});
    const textHidden = await runDesk('text', {page_id: 'html-vis'});
    assert.equal(htmlHidden.link, openLink(hiddenProjId, 'html-vis'), `html link on hidden-starter board must name html-vis: ${JSON.stringify(htmlHidden)}`);
    assert.equal(textHidden.link, openLink(hiddenProjId, 'html-vis'), `text link on hidden-starter board must name html-vis: ${JSON.stringify(textHidden)}`);
  } finally {
    await desk.browser.close();
  }
});

test('not-allowed caller on Home sees blank state.viewport, does not poison localLibrary cache, and matches the documented Home read surface (Sec 5)', async () => {
  const {page} = rig;

  // 1. Set active frame to mobile in editor, then go to Home with door closed.
  const c0 = await runAgent('contract');
  await runAgent('apply', {reason: 'Switch to mobile.', base_revision: c0.revision, ops: [{op: 'frame', page_id: c0.active_page_id, preset: 'mobile'}]});
  await page.evaluate('scene.resetDoor([], true)');

  const st = await runAgent('state', {}, 'loopback', 'uninvited');
  assert.equal(st.ok, true);
  assert.equal(st.state.screen, 'home');
  assert.equal(st.state.viewport, '', 'state.viewport must be blank on Home for unallowed caller');

  // 2. Desktop mock for image_library_list: unallowed Home library list must NOT overwrite localLibrary cache.
  const desk = await keyboardBrowser();
  try {
    await desk.page.addInitScript(`(() => {
      window.__libCalls = [];
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: (cmd, args) => {
          if (cmd === 'image_library_list') {
            window.__libCalls.push(args || {});
            if (args && args.project) {
              return Promise.resolve({
                dir: '/mock/images',
                images: [
                  {id: '0123456789abcdef', scope: 'global', name: 'Global.png', width: 100, height: 100, bytes: 128, mime: 'image/png', modified: 1},
                  {id: 'fedcba9876543210', scope: args.project, name: 'BoardOnly.png', width: 200, height: 200, bytes: 256, mime: 'image/png', modified: 1},
                ],
              });
            }
            return Promise.resolve({
              dir: '/mock/images',
              images: [{id: '0123456789abcdef', scope: 'global', name: 'Global.png', width: 100, height: 100, bytes: 128, mime: 'image/png', modified: 1}],
            });
          }
          if (cmd === 'references_list') return Promise.resolve({entries: []});
          if (cmd === 'taste_read') return Promise.resolve({markdown: ''});
          if (cmd === 'image_library_read') return Promise.resolve({mime: 'image/png', base64: 'iVBORw0KGgo='});
          if (cmd === 'workspace_read') return Promise.resolve({revision: 0, path: '/tmp/test', data: null});
          if (cmd === 'workspace_write') return Promise.resolve({revision: 1});
          if (cmd === 'agent_bridge_start') return Promise.resolve({port: 0, token: 't', file: '/tmp/e'});
          if (cmd === 'opened_take') return Promise.resolve({links: [], files: []});
          if (cmd === 'plugin:event|listen') return Promise.resolve(1);
          return Promise.resolve({});
        },
      };
    })();`);
    await desk.page.goto('http://localhost/');
    await desk.page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
    await desk.page.goto('http://localhost/');
    await desk.page.waitForFunction(() => Boolean((window as any).aphroditeAgent));
    await desk.page.evaluate('scene.resetDoor([], true)');
    const runDesk = (kind: string, payload: Record<string, unknown> = {}, caller = 'uninvited') =>
      desk.page.evaluate(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, ${JSON.stringify(caller)}, 'loopback')`) as Promise<Record<string, any>>;

    // Neon Mutation 1: test localLibrary isolation WITHOUT openProject() clearing the cache in between.
    // Case A: starting with localLibrary === undefined on Home, unallowed library list must leave localLibrary undefined.
    await desk.page.evaluate('scene.board()');
    await desk.page.evaluate('scene.resetDoor([], true)');
    assert.equal(await desk.page.evaluate('scene.localLib()'), undefined, 'board switched to Home starts with undefined localLibrary');
    const homeLib = await runDesk('library', {action: 'list'});
    assert.equal(homeLib.ok, true, JSON.stringify(homeLib));
    assert.equal(homeLib.dir, '');
    assert.ok(homeLib.images.some((i: any) => i.id === '0123456789abcdef'));
    assert.equal(homeLib.images.some((i: any) => i.id === 'fedcba9876543210'), false);
    assert.equal(await desk.page.evaluate('scene.localLib()'), undefined, 'unallowed Home library list must not populate localLibrary cache');

    // Case B: person opens a board and loads its Local tab, then goes Home (no openProject); unallowed Home library list must NOT overwrite localLibrary with global-only images.
    await desk.page.evaluate('scene.board()');
    await desk.page.evaluate("scene.view('assets')");
    await desk.page.locator('[data-action="tab"][data-tab="assets"]').click();
    await desk.page.locator('[data-action="asset-category"][data-category="local"]').click();
    await desk.page.waitForTimeout(150);
    const libCalls = await desk.page.evaluate(() => (window as any).__libCalls as Array<Record<string, unknown>>);
    assert.ok(libCalls.some(c => typeof c.project === 'string' && c.project.length > 0), `opening board Local tab must fetch project images: ${JSON.stringify(libCalls)}`);
    const localHtml = await desk.page.locator('.library-content').innerHTML();
    assert.match(localHtml, /BoardOnly\.png/, 'person Local tab must show the board picture after unallowed Home library list');
    await desk.page.evaluate('scene.resetDoor([], true)');
    const homeLibAfter = await runDesk('library', {action: 'list'});
    assert.equal(homeLibAfter.ok, true, JSON.stringify(homeLibAfter));
    assert.equal(homeLibAfter.images.some((i: any) => i.id === 'fedcba9876543210'), false);
    const cachedAfter = await desk.page.evaluate(() => (window as any).scene.localLib() as {images: Array<{id: string}>} | undefined);
    assert.ok(cachedAfter?.images.some(i => i.id === 'fedcba9876543210'), `Home library list must not overwrite cached board localLibrary: ${JSON.stringify(cachedAfter)}`);

    // 3. Enumerate every read-grade route for a not-allowed caller on Home.
    await desk.page.evaluate('scene.resetDoor([], true)');
    const readRows = commands.filter(r => r.grade === 'read' && r.route);
    const surfaceReport: Record<string, {status: number | string; ok?: boolean; error?: unknown; keys: string[]}> = {};
    for (const row of readRows) {
      const kind = row.route!.path.replace(/^\/agent\//, '');
      const payload = kind === 'library' ? {action: 'list'}
        : kind === 'export' ? {format: 'contract'}
        : kind === 'html' || kind === 'text' ? {page_id: 'p1'}
        : kind === 'skill' ? {name: 'frontend-design'}
        : kind === 'find' ? {query: ''}
        : {};
      const res = await runDesk(kind, payload);
      surfaceReport[row.id] = {status: res.status ?? (res.error ? 'error' : 200), ok: res.ok, error: res.error, keys: Object.keys(res).sort()};
    }
    assert.equal(surfaceReport['read.find'].status, 423, 'read.find requires permission');
    assert.equal(surfaceReport['read.screenshot'].status, 423, 'read.screenshot requires permission');
    assert.equal(surfaceReport['read.state'].ok, true);
    assert.equal(surfaceReport['read.guide'].ok, true);
    assert.equal(surfaceReport['read.components'].ok, true);
    assert.equal(surfaceReport['read.images'].ok, true);
    assert.equal(surfaceReport['read.references'].status, 200, JSON.stringify(surfaceReport['read.references']));
    assert.equal(surfaceReport['read.taste'].status, 200, JSON.stringify(surfaceReport['read.taste']));
    for (const id of ['read.contract', 'read.tokens', 'read.html', 'read.text', 'read.changes', 'read.skills', 'read.skill']) {
      assert.deepEqual(surfaceReport[id].keys, ['hint', 'ok', 'screen', 'visible'], `${id} on Home must return only the closed-canvas stub (no last_project or board data): ${JSON.stringify(surfaceReport[id])}`);
    }
    for (const id of ['read.render', 'read.export-contract']) {
      assert.equal(surfaceReport[id].status, 'error', `${id} on Home must refuse with no-board error: ${JSON.stringify(surfaceReport[id])}`);
    }
    assert.equal(Object.keys(surfaceReport).length, 17, 'every read-grade route is accounted for');
  } finally {
    await desk.browser.close();
  }
});

test('handler errors reaching agents are English even when UI language is Korean, and focusModal focuses the top-most dialog (Sec 5)', async () => {
  const {page} = rig;

  // Person switches UI language to Korean.
  await page.evaluate(() => {
    const b = document.createElement('button');
    b.id = 's5-set-ko';
    b.dataset.action = 'set-language';
    b.dataset.lang = 'ko';
    Object.assign(b.style, {position: 'fixed', left: '0', top: '0', width: '24px', height: '24px', zIndex: '2147483647'});
    document.body.append(b);
  });
  await page.locator('#s5-set-ko').click();
  await page.evaluate(() => document.querySelector('#s5-set-ko')?.remove());
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  assert.equal((await runAgent('state')).state.language, 'ko');

  // Pressable controls and refused controls return English errors (no Hangul) even in Korean UI.
  const rev = (await runAgent('state')).revision as string;
  for (const [label, payload] of [
    ['page unknown id', {action: 'page', data: {id: 'no-such-page'}, reason: 'Bad id.', base_revision: rev}],
    ['select unknown id', {action: 'select', data: {id: 'no-such-block'}}],
    ['hub-open in editor', {action: 'hub-open', data: {id: 'any'}}],
    ['refused control', {action: 'demo-reference'}],
  ] as const) {
    const err = await runAgent('act', payload);
    assert.ok(err.error, `${label}: ${JSON.stringify(err)}`);
    assert.doesNotMatch(String(err.error), /[가-힣]/, `${label} agent error must be English even in Korean UI: ${err.error}`);
  }

  // focusModal() focuses the top-most (:scope > :last-child .modal) dialog when two backdrops exist.
  await page.evaluate(() => {
    const root = document.querySelector('#modal-root')!;
    root.innerHTML = `
      <div class="modal-backdrop ui-scrim" inert>
        <section class="modal ui-modal" role="dialog" tabindex="-1"><div class="modal-content"><button id="covered-btn">Covered</button></div></section>
      </div>
      <div class="modal-backdrop ui-scrim">
        <section class="modal ui-modal" role="dialog" tabindex="-1"><div class="modal-content"><button id="top-btn" class="primary-button">Top</button></div></section>
      </div>
    `;
    (window as any).scene.toast('Focus test');
  });
  await page.locator('#toast .toast-dismiss').first().focus();
  await page.locator('#toast .toast-dismiss').first().click();
  const focusedId = await page.evaluate(() => document.activeElement?.id ?? '');
  assert.equal(focusedId, 'top-btn', `focusModal must focus top-most modal control, got "${focusedId}"`);
});
