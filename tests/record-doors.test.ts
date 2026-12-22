/**
 * The doors a record and a one-off's days stand on, each where it is easiest to lose (0.3-CH fix 1): a file copied before the
 * record is asked, a form left open while the board becomes one, a picture deleted from another board, a board taken out of the
 * archive, and the sweeps that nothing on screen starts. Taking any one of them away turns a test here or in record-walk red.
 */
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';
import {desk, PICTURE, type Desk} from './support/fake-desktop';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.close(); });
const on = (name: string, go: (d: Desk) => Promise<void>) => test(name, async () => { const d = await desk(rig); try { await go(d); } finally { await d.close(); } });
const stored = (d: Desk, id: string) => d.page.evaluate(b => JSON.parse((window as any).disk().data).entries.find((e: any) => e.project.id === b), id) as Promise<any>;
const toasts = (d: Desk) => d.page.locator('#toast').innerText();

on('an agent\'s batch on a record copies no file before it is refused, and its other two edits are refused the same', async d => {
  await d.scene("keepAs('record')"); await d.clear();
  const base_revision = (await d.agent('state')).revision, reason = 'Try.';
  for (const [kind, payload] of [['apply', {reason, base_revision, ops: [{op: 'media_add', path: '/tmp/a.png'}]}], ['system', {reason, base_revision, id: 'mui'}], ['edit', {reason, base_revision, blockId: 'any', field: 'title', text: 'x'}]] as const) {
    const r = await d.agent(kind, payload);
    assert.deepEqual([r.status, r.code], [409, 'record'], kind + JSON.stringify(r));
  }
  assert.deepEqual(await d.calls(), []);
});

on('an agent neither puts a record away nor takes one the person put away out again', async d => {
  const id = await d.id();
  await d.scene("keepAs('record')"); await d.scene('home()');
  assert.equal((await d.agent('archive', {project_id: id})).code, 'record');
  await d.press({action: 'hub-archive', id}); await d.page.waitForTimeout(300);
  assert.equal((await stored(d, id)).archived, true, 'the person may');
  assert.equal((await d.agent('restore', {project_id: id})).code, 'record');
  assert.equal((await stored(d, id)).archived, true);
});

on('a picture a record shows is not deleted from another board, by the person or an agent', async d => {
  const made = await d.agent('apply', {reason: 'A picture.', base_revision: (await d.agent('state')).revision, patch: [{op: 'insert_page', index: 0, page: {id: 's', name: 'S', blocks: [{id: 'b1', kind: 'hero', title: 'T', text: 'x', label: 'L', image: 'local:' + PICTURE.everywhere, filled: true}]}}]});
  assert.ok(made.ok, JSON.stringify(made));
  await d.scene("keepAs('record')"); await d.scene("board('다른 보드')"); await d.scene('edit()'); await d.scene('mark()'); await d.clear();
  await d.press({action: 'local-delete-confirm', id: PICTURE.everywhere});
  assert.match(await toasts(d), /기록으로 둔 보드에 쓰인 그림/);
  assert.equal((await d.agent('library', {action: 'delete', id: PICTURE.everywhere})).code, 'record');
  assert.deepEqual(await d.calls(), []);
});

on('a form left open while the board becomes a record writes nothing: a document, a reference', async d => {
  await d.press({action: 'vault-open', id: await d.id()});
  await d.page.locator('#modal-root [data-action="vault-note"]').click();
  await d.page.locator('#vault-note-form [name="text"]').fill('A note');
  await d.scene("keepAs('record')"); await d.clear();
  await d.page.locator('#vault-note-form [type="submit"]').click(); await d.page.waitForTimeout(80);
  assert.match(await toasts(d), /기록으로 둔 보드라/);
  assert.deepEqual(await d.calls(), []);
  await d.scene("keepAs('draft')"); await d.scene('board()');
  await d.press({action: 'reference-add-link'});
  await d.page.locator('#reference-form [name="url"]').fill('https://example.com/late');
  await d.scene("keepAs('record')"); await d.clear();
  await d.page.locator('#reference-form [type="submit"]').click(); await d.page.waitForTimeout(80);
  assert.deepEqual(await d.calls(), []);
});

on('a record offers no form for a document, and no file to choose', async d => {
  await d.scene("keepAs('record')");
  await d.press({action: 'vault-open', id: await d.id()});
  await d.page.locator('#modal-root [data-action="vault-note"]').click();
  assert.equal(await d.page.locator('#vault-note-form').count(), 0);
  let asked = false; d.page.on('filechooser', () => { asked = true; });
  await d.page.locator('#modal-root [data-action="vault-import"]').click(); await d.page.waitForTimeout(300);
  assert.equal(asked, false);
  assert.match(await toasts(d), /기록으로 둔 보드라/);
});

/** Every one-off on this Mac was last changed this many days earlier than it says. */
const older = (d: Desk, days: number) => d.page.evaluate(n => (window as any).changeDisk((disk: any) => { const lib = JSON.parse(disk.data); for (const e of lib.entries) if (e.kind === 'oneoff') e.countFrom = new Date(Date.parse(e.countFrom) - n * 86_400_000).toISOString(); disk.data = JSON.stringify(lib); }), days);

on('a one-off whose days ended while the app was closed goes to the archive as it opens', async d => {
  const id = await d.id();
  await d.scene("keepAs('oneoff')"); await d.scene('home()'); await d.scene('saveHome()'); await older(d, 31);
  await d.page.reload(); await d.page.waitForFunction(() => /보관함으로 옮겼어요/.test(document.querySelector('#toast')?.textContent ?? ''));
  assert.deepEqual([(await stored(d, id)).archived, (await stored(d, id)).archivedBy], [true, 'days']);
});

on('and on the way Home, for one left on screen while they ended', async d => {
  const id = await d.id();
  await d.scene("keepAs('oneoff')"); await d.scene('age(31)');
  await d.press({action: 'home'}); await d.page.waitForTimeout(200);
  assert.equal((await stored(d, id)).archived, true);
});

test('and within the hour, for one whose days end while the app is open', async () => {
  const {page, close} = await rig.openPage();
  try {
    await page.clock.install({time: new Date('2026-12-22T09:00:00Z')});
    await page.goto('http://localhost/');
    await page.evaluate("scene.board('일회성')"); await page.evaluate("scene.edit()"); await page.evaluate("scene.keepAs('oneoff')"); await page.evaluate('scene.home()'); await page.evaluate('scene.age(31)');
    const archived = () => page.evaluate(() => JSON.parse(localStorage.getItem('aphrodite-project-library-v1')!).entries[0].archived);
    await page.clock.runFor(1_800_000); assert.equal(await archived(), false);
    await page.clock.runFor(1_860_000); assert.equal(await archived(), true);
  } finally { await close(); }
});
