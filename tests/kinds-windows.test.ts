/**
 * Two windows on one store (0.3-CH fix 1). In the browser build a board another window made a record is one here at once, as
 * it stands there; and the sweep of one-offs, which nobody asks for, never saves from a window the store has moved on from.
 */
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';
import {desk} from './support/fake-desktop';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.close(); });
const stored = (page: import('playwright-core').Page) => page.evaluate(() => JSON.parse(localStorage.getItem('aphrodite-project-library-v1')!).entries) as Promise<any[]>;

test('a choice made and a board made a record in one window hold in another that was open before', async () => {
  const one = await rig.openPage();
  try {
    const a = one.page; await a.goto('http://localhost/'); await a.evaluate("scene.board('함께 보는 보드'); scene.freePages(['가','나']); scene.edit(); scene.mark()");
    const b = await a.context().newPage(); await b.goto('http://localhost/'); await b.evaluate('scene.board(); scene.mark()');
    await a.evaluate(() => { const s = (window as any).scene; s.control({action: 'choice-make', board: s.entry().project.id, page: 'free-1', shown: s.shown()}); });
    await a.bringToFront(); await a.mouse.click(20, 20); await a.evaluate(() => (window as any).scene.keepAs('record'));
    await b.waitForFunction(() => document.querySelector<HTMLElement>('#app')!.dataset.boardKind === 'record');
    assert.equal(await b.evaluate('scene.choice()'), 'chosen', 'the board shown is the one made a record');
    const late = await b.evaluate(async () => { const w = window as any; w.scene.idle(); return w.aphroditeAgent.run('rename', {name: 'x', reason: 'Late.', base_revision: (await w.aphroditeAgent.run('state')).revision}, 'claude-code', 'loopback'); }) as {code?: string};
    assert.equal(late.code, 'record');
    await b.evaluate('scene.home(); scene.saveHome()');
    const [entry] = await stored(a);
    assert.deepEqual([entry.kind, entry.project.choices.standing.page.id, entry.project.name], ['record', 'free-1', 'Queued']);
    await a.evaluate(() => (window as any).scene.keepAs('draft'));
    await b.waitForFunction(() => !(window as any).scene.entry()?.kind);
  } finally { await one.close(); }
});

test('the sweep writes nothing over what another window saved, in the browser and on the desktop, and does its work once this one has read it', async () => {
  const one = await rig.openPage();
  try {
    const a = one.page; await a.goto('http://localhost/'); await a.evaluate("scene.board('일회성'); scene.edit(); scene.keepAs('oneoff'); scene.home(); scene.age(31)");
    await a.evaluate(() => { const key = 'aphrodite-project-library-v1', lib = JSON.parse(localStorage.getItem(key)!); lib.entries[0].project.name = '다른 창에서'; localStorage.setItem(key, JSON.stringify(lib)); });
    await a.evaluate('scene.sweep()');
    assert.deepEqual((await stored(a)).map(e => [e.project.name, e.archived]), [['다른 창에서', false]]);
  } finally { await one.close(); }
  const d = await desk(rig);
  try {
    await d.scene("keepAs('oneoff')"); await d.scene('home()'); await d.scene('saveHome()'); await d.scene('age(31)');
    await d.page.waitForFunction(() => document.querySelector<HTMLElement>('#app')!.dataset.saved === 'true');
    const revision = await d.page.evaluate(() => (window as any).disk().revision);
    await d.page.evaluate(() => (window as any).changeDisk((disk: any) => { disk.revision++; })); await d.clear();
    await d.scene('sweep()');
    assert.equal(await d.page.evaluate(() => (window as any).nativeCalls.includes('workspace_write')), false);
    assert.equal(await d.page.locator('#app').getAttribute('data-saved'), 'true', 'and this window is not left unable to save');
    await d.page.evaluate(r => (window as any).changeDisk((disk: any) => { disk.revision = r; }), revision);
    await d.scene('sweep()'); await d.page.waitForTimeout(100);
    assert.equal(await d.page.evaluate(() => JSON.parse((window as any).disk().data).entries.some((e: any) => e.archived)), true);
  } finally { await d.close(); }
});
