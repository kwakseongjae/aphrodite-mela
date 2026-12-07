import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.browser.close(); });

const run = <T = Record<string, any>>(kind: string, payload: object = {}) =>
  rig.page.evaluate<T>(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, 'claude-code', 'loopback')`);

test('aphrodite_get_contract reports the page on screen in board view, Page View, hidden starter, and Home (B)', async () => {
  const {page} = rig;
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('http://localhost/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
  await page.goto('http://localhost/');
  await page.locator('[data-action="welcome-sample"]').click();
  await page.locator('.space-frame.active').waitFor();
  await page.evaluate('scene.board()');
  await page.evaluate('scene.mark()');

  // 1. Board view: page 1 active with a selected block.
  const c0 = await run('contract');
  const p1 = c0.active_page_id as string;
  const made = await run('apply', {
    reason: 'Add a second page for Page View.',
    base_revision: c0.revision,
    ops: [{op: 'html_page', name: 'Detail', html: '<h1>Detail</h1>'}],
  });
  assert.equal(made.ok, true, JSON.stringify(made));
  const p2 = made.created_pages[0].page_id as string;
  const b1 = c0.pages.find((p: any) => p.page_id === p1).blocks[0].block_id as string;
  await run('act', {action: 'select', data: {id: b1}});

  const onBoard = await run('contract');
  assert.equal(onBoard.active_page_id, p1);
  assert.equal(onBoard.selection?.block_id, b1);
  assert.equal(onBoard.selection?.page_id, p1);
  assert.equal((await run('state')).state.pageView, '');

  // 2. Page View on p2 while p1 stays activePageId in the background (person opens Page View).
  await page.evaluate(id => {
    const b = document.createElement('button');
    b.id = 'pv-open-probe';
    b.dataset.action = 'page-view';
    b.dataset.id = id;
    Object.assign(b.style, {position: 'fixed', left: '0', top: '0', width: '24px', height: '24px', zIndex: '2147483647'});
    document.body.append(b);
  }, p2);
  await page.locator('#pv-open-probe').click();
  await page.evaluate(() => document.querySelector('#pv-open-probe')?.remove());
  const inPageView = await run('contract');
  assert.equal(inPageView.active_page_id, p2, 'contract active_page_id is the page seen on its own');
  assert.equal(inPageView.pages.find((p: any) => p.page_id === p2).active, true);
  assert.equal(inPageView.pages.find((p: any) => p.page_id === p1).active, false);
  assert.equal(inPageView.selection, null, 'Page View has no background block selection');
  assert.equal((await run('state')).state.pageView, p2, 'state.pageView field stays');

  // Closing Page View restores board view reporting.
  await page.locator('[data-action="page-view-close"]').click();
  const afterClose = await run('contract');
  assert.equal(afterClose.active_page_id, p1);
  assert.equal(afterClose.selection?.block_id, b1);
  assert.equal((await run('state')).state.pageView, '');

  // 3. Hidden starter board: activePageId points at hidden starter while an added HTML page is shown on screen.
  await page.evaluate("scene.board('Starter Check')");
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  const starterBefore = await run('contract');
  const starterId = starterBefore.active_page_id as string;
  const addedHtml = await run('apply', {
    reason: 'Add first visible HTML page over hidden starter.',
    base_revision: starterBefore.revision,
    ops: [{op: 'html_page', name: 'Landing', html: '<h1>Landing</h1>'}],
  });
  assert.equal(addedHtml.ok, true, JSON.stringify(addedHtml));
  const landingId = addedHtml.created_pages[0].page_id as string;
  const overStarter = await run('contract');
  assert.equal(overStarter.active_page_id, landingId, 'shownPage wins over hidden starter page');
  assert.equal(overStarter.pages.find((p: any) => p.page_id === landingId).active, true);
  assert.equal(overStarter.pages.find((p: any) => p.page_id === starterId).active, false);
  assert.equal(overStarter.selection, null);

  // 4. Home: visible false, no pages, no active_page_id, no selection.
  await page.evaluate('scene.home()');
  const onHome = await run('contract');
  assert.equal(onHome.screen, 'home');
  assert.equal(onHome.visible, false);
  assert.equal(onHome.active_page_id, undefined);
  assert.equal(onHome.selection, undefined);
  assert.equal(onHome.pages, undefined);
});

test('missing page_id or block_id returns 404 everywhere (contract, html, text, apply ops and patch) (F)', async () => {
  const {page} = rig;
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('http://localhost/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
  await page.goto('http://localhost/');
  await page.locator('[data-action="welcome-sample"]').click();
  await page.locator('.space-frame.active').waitFor();
  await page.evaluate('scene.board()');
  await page.evaluate('scene.mark()');

  const c = await run('contract');
  const pageId = c.active_page_id as string;
  const rev = c.revision as string;

  // contract / html / text with missing page -> 404 (and contract has no ok:true).
  const badContract = await run('contract', {pageId: 'no-such-page'});
  assert.equal(badContract.status, 404, JSON.stringify(badContract));
  assert.equal(badContract.ok, undefined, '404 contract must not claim ok:true');
  assert.equal((await run('html', {page_id: 'no-such-page'})).status, 404);
  assert.equal((await run('text', {page_id: 'no-such-page'})).status, 404);

  // apply ops with missing page_id or block_id -> 404 (not 409).
  for (const [label, payload] of [
    ['top-level page_id', {reason: 'Test.', base_revision: rev, page_id: 'no-such-page', ops: [{op: 'add', component_kind: 'cta'}]}],
    ['update block_id', {reason: 'Test.', base_revision: rev, page_id: pageId, ops: [{op: 'update', block_id: 'no-such-block', fields: {title: 'x'}}]}],
    ['move block_id', {reason: 'Test.', base_revision: rev, page_id: pageId, ops: [{op: 'move', block_id: 'no-such-block', direction: 'up'}]}],
    ['delete block_id', {reason: 'Test.', base_revision: rev, page_id: pageId, ops: [{op: 'delete', block_id: 'no-such-block'}]}],
    ['add before_block_id', {reason: 'Test.', base_revision: rev, page_id: pageId, ops: [{op: 'add', component_kind: 'cta', before_block_id: 'no-such-block'}]}],
    ['html_set page_id', {reason: 'Test.', base_revision: rev, ops: [{op: 'html_set', page_id: 'no-such-page', html: '<p>x</p>'}]}],
    ['html_replace page_id', {reason: 'Test.', base_revision: rev, ops: [{op: 'html_replace', page_id: 'no-such-page', find: 'a', replace: 'b'}]}],
    ['page rename page_id', {reason: 'Test.', base_revision: rev, ops: [{op: 'page', page_id: 'no-such-page', name: 'X'}]}],
    ['frame page_id', {reason: 'Test.', base_revision: rev, ops: [{op: 'frame', page_id: 'no-such-page', preset: 'mobile'}]}],
    ['patch page_id', {reason: 'Test.', base_revision: rev, patch: [{op: 'set', on: 'page', page_id: 'no-such-page', field: 'name', value: 'X'}]}],
    ['patch block_id', {reason: 'Test.', base_revision: rev, patch: [{op: 'set', on: 'block', page_id: pageId, block_id: 'no-such-block', field: 'title', value: 'X'}]}],
  ] as const) {
    const res = await run('apply', payload);
    assert.equal(res.status, 404, `${label} must return 404, got ${JSON.stringify(res)}`);
  }
});
