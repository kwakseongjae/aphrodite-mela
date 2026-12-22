/**
 * A picture of the image library that a choice shows (0.3-CH fix 1): on the chosen page, on a page it was chosen over, or on a
 * page kept with a choice. No agent deletes it; the person can, is told, and the choice then needs another look.
 */
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';
import {desk, PICTURE, type Desk} from './support/fake-desktop';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.close(); });

const block = (id: string, image: string) => ({id, kind: 'hero', title: 'T', text: 'x', label: 'L', image, filled: true});
/** A section page showing a picture of the board's own beside the chosen page, and one showing a picture every board shares. */
async function withPictures(d: Desk) {
  const made = await d.agent('apply', {reason: 'Pictures.', base_revision: (await d.agent('state')).revision, patch: [
    {op: 'insert_page', index: 0, page: {id: 'own', name: 'Own', blocks: [block('b1', 'local:' + PICTURE.project)]}},
    {op: 'insert_page', index: 1, page: {id: 'shared', name: 'Shared', blocks: [block('b2', 'local:' + PICTURE.everywhere)]}}]});
  assert.ok(made.ok, JSON.stringify(made));
}
const choose = async (d: Desk, page: string, compared: string) => d.press({action: 'choice-make', board: await d.id(), page, compared, shown: await d.scene<string>('shown()')});
const pictures = (d: Desk) => d.page.evaluate(() => (window as any).disk().images.map((i: any) => i.id)) as Promise<string[]>;

test('an agent deletes no picture a choice shows: chosen, passed over or only kept, on this board or another, from the editor or Home', async () => {
  const d = await desk(rig);
  try {
    await withPictures(d); await choose(d, 'own', 'own shared');
    const refused = async (what: string) => { for (const id of [PICTURE.project, PICTURE.everywhere]) { const r = await d.agent('library', {action: 'delete', id}); assert.deepEqual([r.status, r.code], [409, 'chosen'], what + JSON.stringify(r)); assert.match(r.error, /only they can delete it/); } assert.equal((await pictures(d)).length, 2, what); };
    await refused('on the pages themselves');
    assert.ok((await d.agent('apply', {reason: 'Gone.', base_revision: (await d.agent('state')).revision, patch: [{op: 'set', on: 'project', field: 'activePageId', value: 'free-0'}, {op: 'remove_page', page_id: 'own'}, {op: 'remove_page', page_id: 'shared'}]})).ok);
    await refused('only on the pages kept');
    await d.scene('home()'); await refused('from Home');
  } finally { await d.close(); }
});

test('a choice on another board that shows the picture needs another look too, and says who took it', async () => {
  const d = await desk(rig);
  try {
    await withPictures(d); await choose(d, 'shared', 'shared free-0');
    const id = await d.id();
    await d.scene("board('다른 보드')"); await d.scene('edit()');
    await d.press({action: 'local-refresh'}); await d.press({action: 'local-delete-confirm', id: PICTURE.everywhere});
    const there = await d.page.evaluate(b => JSON.parse((window as any).disk().data).entries.find((e: any) => e.project.id === b).project, id) as any;
    assert.deepEqual([there.choices.standing.look?.by, there.ledger.changes.at(-1).choice.act], [[{kind: 'person', name: 'you'}], 'needs_look']);
    assert.equal(await d.scene('choice()'), 'none', 'the board open has no choice, and gets none');
  } finally { await d.close(); }
});

test('a picture only a page let go of to make room shows is still the person\'s to delete, and the choice then needs another look when an undo brings the page back', async () => {
  for (const [picture, page] of [[PICTURE.everywhere, 'shared']] as const) for (const deletes of [false, true]) {
    const d = await desk(rig);
    try {
      await withPictures(d); await choose(d, 'free-0', 'free-0 ' + page);
      assert.ok((await d.agent('apply', {reason: 'Gone.', base_revision: (await d.agent('state')).revision, ops: [{op: 'delete_page', page_id: page}]})).ok);
      const id = await d.id(), there = async () => await d.page.evaluate(b => JSON.parse((window as any).disk().data).entries.find((e: any) => e.project.id === b).project, id) as any;
      await d.scene("board('다른 보드')"); await d.scene("freePages(['하나','둘','셋'])"); await d.scene('edit()'); await d.scene('grow(10)');
      await d.scene('noRoom()');
      assert.equal((await there()).choices.standing.over[0].left, 'room');
      const refused = await d.agent('library', {action: 'delete', id: picture});
      assert.deepEqual([refused.status, refused.code], [409, 'chosen'], JSON.stringify(refused));
      if (deletes) { await d.press({action: 'local-refresh'}); await d.press({action: 'local-delete-confirm', id: picture}); assert.equal((await pictures(d)).includes(picture), false); }
      await d.scene('grow(20)'); await d.page.keyboard.press('Meta+z'); await d.page.waitForTimeout(100);
      const back = (await there()).choices.standing;
      assert.deepEqual([back.over[0].left, !!back.look], [undefined, deletes]);
    } finally { await d.close(); }
  }
});

test('the export counts the pictures of what is to go: one only an old look shows is counted once the person includes it', async () => {
  const d = await desk(rig);
  try {
    await withPictures(d); await choose(d, 'free-0', 'free-0 own');
    assert.ok((await d.agent('apply', {reason: 'Gone.', base_revision: (await d.agent('state')).revision, ops: [{op: 'delete_page', page_id: 'own'}, {op: 'delete_page', page_id: 'shared'}]})).ok);
    await d.scene('waitForCardNudge()'); await d.page.locator('.ui-cluster [data-action="export"]').click();
    const count = d.page.locator('[data-export-carried]'); await d.page.waitForTimeout(200);
    assert.equal(await count.isVisible(), false, 'nothing that goes shows a picture');
    await d.page.locator('#modal-root .ui-check:has([data-export-old])').click(); await count.waitFor({state: 'visible'});
    assert.match(await count.innerText(), /그림·영상 1개/);
  } finally { await d.close(); }
});

test('forgetting says that copies saved earlier on this Mac hold the words until they are saved over', async () => {
  const d = await desk(rig);
  try {
    for (const page of ['free-0', 'free-1']) await choose(d, page, 'free-0 free-1');
    await d.press({action: 'choice-forget-all', board: await d.id()});
    assert.match(await d.page.locator('#toast').innerText(), /전에 고른 것 1개를.*변경 기록에는 골랐던 때만 남아요\. 이 Mac에 전에 저장해 둔 사본에는 새로 저장될 때까지 남아 있어요\./);
  } finally { await d.close(); }
});

test('the person can, is told before, and the choice needs another look whoever undoes what', async () => {
  const d = await desk(rig);
  try {
    await withPictures(d); await choose(d, 'free-0', 'free-0 own');
    await d.press({action: 'local-refresh'});
    await d.press({action: 'local-delete', id: PICTURE.everywhere});
    assert.doesNotMatch(await d.page.locator('#modal-root .modal').innerText(), /다시 보고 골라야/, 'a picture no choice shows is deleted as ever');
    await d.page.locator('#modal-root [data-action="local-delete-confirm"]').click(); await d.page.locator('#modal-root .modal').waitFor({state: 'detached'});
    assert.equal(await d.scene('choice()'), 'chosen');
    await d.press({action: 'local-delete', id: PICTURE.project});
    assert.match(await d.page.locator('#modal-root .modal').innerText(), /비교한 페이지에 쓰인 그림이에요.*다시 보고 골라야/s);
    await d.page.locator('#modal-root [data-action="local-delete-confirm"]').click(); await d.page.locator('#modal-root .modal').waitFor({state: 'detached'});
    assert.deepEqual(await pictures(d), []);
    assert.equal(await d.scene('choice()'), 'needs_look');
    const {project} = await d.entry();
    assert.deepEqual([project.choices.standing.look.by, project.ledger.changes.at(-1).choice.act, project.ledger.changes.at(-1).ops], [[{kind: 'person', name: 'you'}], 'needs_look', []]);
    await d.page.keyboard.press('Meta+z'); await d.page.keyboard.press('Meta+Shift+z');
    assert.equal(await d.scene('choice()'), 'needs_look', 'the choice taken back and made again is still of a page without its picture');
  } finally { await d.close(); }
});
