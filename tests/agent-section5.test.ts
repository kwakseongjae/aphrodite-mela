import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {commands} from '../src/agent/commands.mjs';
import {judge} from '../src/agent/authority';
import * as contractMod from '../src/agent/contract';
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

test('Home rules: hub-pin and hub-move are refused 403, hub-duplicate stops naming aphrodite_create_board, and welcome-sample raises the same creation notice as aphrodite_create_board (Sec 5)', async () => {
  const {page} = rig;
  await page.evaluate("scene.resetDoor(['claude-code'], true)");
  const found = await runAgent('find', {query: ''});
  const boardId = (found.items ?? found.boards ?? found.results ?? found.projects)[0].project_id as string;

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

  // Clear existing toasts, then trigger welcome-sample as an agent -> must raise the same creation notice as aphrodite_create_board.
  await page.evaluate(() => { document.querySelectorAll('#toast .toast-dismiss').forEach(b => (b as HTMLElement).click()); });
  await page.evaluate("scene.resetDoor(['claude-code'], true)");
  const ws = await runAgent('act', {action: 'welcome-sample'});
  assert.equal(ws.ok, true, JSON.stringify(ws));
  const texts = await page.evaluate(() => [...document.querySelectorAll('#toast .ui-toast-text')].map(el => el.textContent?.trim() ?? ''));
  assert.ok(texts.some(t => /Claude Code created board/i.test(t)), `welcome-sample must raise creation notice like aphrodite_create_board, got ${JSON.stringify(texts)}`);
});

test('one page on screen for every read: state, render default page, and html/text link agree with contract under Page View and hidden starter (Sec 5)', async () => {
  const {page} = rig;
  const c0 = await runAgent('contract');
  const p1 = c0.pages[0].page_id as string;
  const p2 = c0.pages[1].page_id as string;
  const p2Name = c0.pages[1].name as string;
  const heroP1 = c0.pages[0].blocks[0].block_id as string;

  // Select a block on p1, then open Page View on p2.
  await page.evaluate(`(() => { window.aphroditeAgent.run('act', {action: 'select', data: {id: ${JSON.stringify(heroP1)}}}, 'claude-code', 'loopback'); })()`);
  await runAgent('act', {action: 'page-view', data: {id: p2}});

  const cPV = await runAgent('contract');
  const sPV = await runAgent('state');
  assert.equal(cPV.active_page_id, p2);
  assert.equal(cPV.selection, null);
  assert.equal(sPV.state.frame, p2, 'state.frame must match contract.active_page_id under Page View');
  assert.equal(sPV.state.page, p2Name, 'state.page must match open Page View page name');
  assert.equal(sPV.state.selectedId, '', 'state.selectedId must be blank under Page View just like contract.selection');

  // Mock desktop render_page to verify default page of render (when no page_id given) is p2.
  await page.evaluate(() => {
    (window as any).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) => {
        if (cmd === 'render_page' || cmd === 'render_free_page') return 'iVBORw0KGgo=';
        throw new Error(`unexpected invoke ${cmd}`);
      },
    };
  });
  const rendered = await runAgent('render', {});
  assert.equal(rendered.ok, true, JSON.stringify(rendered));
  assert.equal(rendered.page_id, p2, 'render without page_id must default to pageOnScreen() under Page View');

  // Now create a fresh board (hidden starter) and insert a visible section page via patch -> starter stays project.activePageId while visible page is shownPage.
  await page.evaluate("scene.board('Hidden Starter Board')");
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  const fresh = await runAgent('contract');
  const added = await runAgent('apply', {
    reason: 'Add a visible page while starter stays hidden.',
    base_revision: fresh.revision,
    patch: [{op: 'insert_page', index: 1, page: {id: 'sec-vis', name: 'Visible Section', blocks: [{id: 'hero-vis', kind: 'hero', title: 'Visible Hero', text: 'Copy', label: 'Go', filled: true}]}}],
  });
  assert.equal(added.ok, true, JSON.stringify(added));
  const cHidden = await runAgent('contract');
  const sHidden = await runAgent('state');
  assert.equal(cHidden.active_page_id, 'sec-vis');
  assert.equal(sHidden.state.frame, 'sec-vis', 'state.frame must match shownPage on hidden-starter board');
  assert.equal(sHidden.state.page, 'Visible Section', 'state.page must match shownPage name');
  const renderedHidden = await runAgent('render', {});
  assert.equal(renderedHidden.ok, true, JSON.stringify(renderedHidden));
  assert.equal(renderedHidden.page_id, 'sec-vis', 'render without page_id must use shownPage on hidden-starter board');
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
  await page.evaluate(() => {
    (window as any).__libCalls = [];
    (window as any).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args: any) => {
        if (cmd === 'image_library_list') {
          (window as any).__libCalls.push(args ?? {});
          if (args && args.project) {
            return {
              dir: '/mock/images',
              images: [
                {id: 'global-1', scope: 'global', name: 'Global.png', width: 100, height: 100, mime: 'image/png'},
                {id: 'board-1', scope: 'project', name: 'BoardOnly.png', width: 200, height: 200, mime: 'image/png'},
              ],
            };
          }
          return {
            dir: '/mock/images',
            images: [{id: 'global-1', scope: 'global', name: 'Global.png', width: 100, height: 100, mime: 'image/png'}],
          };
        }
        if (cmd === 'references_list') return [];
        if (cmd === 'taste_read') return {markdown: '', taste: {consent: 'off'}};
        if (cmd === 'image_library_read') return {mime: 'image/png', base64: 'iVBORw0KGgo='};
        throw new Error(`unexpected invoke ${cmd}`);
      },
    };
  });

  const homeLib = await runAgent('library', {action: 'list'}, 'loopback', 'uninvited');
  assert.equal(homeLib.ok, true, JSON.stringify(homeLib));
  assert.equal(homeLib.dir, '');
  assert.ok(homeLib.images.some((i: any) => i.id === 'global-1'));
  assert.equal(homeLib.images.some((i: any) => i.id === 'board-1'), false);

  // Person opens a board and opens Assets -> Local tab: board-scoped image MUST load and show.
  await page.evaluate('scene.board()');
  await page.evaluate(() => {
    const tabBtn = document.querySelector('[data-action="tab"][data-tab="assets"]') as HTMLElement | null;
    tabBtn?.click();
  });
  await page.locator('[data-action="asset-category"][data-category="local"]').click();
  await page.waitForTimeout(100);
  const libCalls = await page.evaluate(() => (window as any).__libCalls as Array<Record<string, unknown>>);
  assert.ok(libCalls.some(c => typeof c.project === 'string' && c.project.length > 0), `opening board Local tab must fetch project images: ${JSON.stringify(libCalls)}`);
  const localHtml = await page.locator('.library-content').innerHTML();
  assert.match(localHtml, /BoardOnly\.png/, 'person Local tab must show the board picture after unallowed Home library list');

  // 3. Enumerate every read-grade route for a not-allowed caller on Home.
  await page.evaluate('scene.resetDoor([], true)');
  const readRows = commands.filter(r => r.grade === 'read' && r.route);
  const surfaceReport: Record<string, {status: number | string; ok?: boolean; keys: string[]}> = {};
  for (const row of readRows) {
    const kind = row.route!.kind;
    const payload = kind === 'library' ? {action: 'list'}
      : kind === 'export' ? {format: 'contract'}
      : kind === 'html' || kind === 'text' ? {page_id: 'p1'}
      : {};
    const res = await runAgent(kind, payload, 'loopback', 'uninvited');
    surfaceReport[row.id] = {status: res.status ?? (res.error ? 'error' : 200), ok: res.ok, keys: Object.keys(res).sort()};
  }
  assert.equal(surfaceReport['read.find'].status, 423, 'read.find requires permission');
  assert.equal(surfaceReport['read.screenshot'].status, 423, 'read.screenshot requires permission');
  assert.equal(surfaceReport['read.state'].ok, true);
  assert.equal(surfaceReport['read.guide'].ok, true);
  assert.equal(surfaceReport['read.components'].ok, true);
  assert.equal(surfaceReport['read.contract'].ok, true);
  assert.equal(surfaceReport['read.images'].ok, true);
  assert.equal(surfaceReport['read.references'].status, 200);
  assert.equal(surfaceReport['read.taste'].status, 200);
  // Board-scoped reads on Home report no board open (never leak hidden board content).
  for (const id of ['read.tokens', 'read.changes', 'read.render', 'read.html', 'read.text', 'read.export-contract']) {
    assert.equal(surfaceReport[id].status, 'error', `${id} on Home must refuse with no-board error: ${JSON.stringify(surfaceReport[id])}`);
  }
});

test('handler errors reaching agents are English even when UI language is Korean, and focusModal focuses the top-most dialog (Sec 5)', async () => {
  const {page} = rig;

  // Switch UI language to Korean.
  await runAgent('act', {action: 'set-language', data: {lang: 'ko'}});
  assert.equal((await runAgent('state')).state.language, 'ko');

  // demo-reference fails fetch (404 in memory browser) -> agent gets English error, no Hangul.
  const demoErr = await runAgent('act', {action: 'demo-reference', reason: 'Try demo ref.', base_revision: (await runAgent('state')).revision});
  assert.ok(demoErr.error, JSON.stringify(demoErr));
  assert.doesNotMatch(String(demoErr.error), /[가-힣]/, `agent error must be English even in Korean UI: ${demoErr.error}`);

  // vault-open without desktop -> English error.
  const vaultErr = await runAgent('act', {action: 'vault-open'});
  assert.ok(vaultErr.error, JSON.stringify(vaultErr));
  assert.doesNotMatch(String(vaultErr.error), /[가-힣]/, `vault error must be English: ${vaultErr.error}`);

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
