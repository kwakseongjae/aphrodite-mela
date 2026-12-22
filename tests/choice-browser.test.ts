/**
 * Choosing a page and keeping a board as something, in the running editor (0.3-CH). The screens that offer them come
 * later; here a plain button stands where one will be, and the person's press on it is a real one.
 */
import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {strFromU8, unzipSync} from 'fflate';
import {keyboardBrowser} from './support/keyboard-browser';
import {commands} from '../src/agent/commands.mjs';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.close(); });
const scene = <T = unknown>(code: string) => rig.page.evaluate(`scene.${code}`) as Promise<T>;
const agent = (kind: string, payload: unknown = {}, surface = 'loopback') => rig.page.evaluate(([k, p, s]) => ((window as any).scene.idle(), window as any).aphroditeAgent.run(k, p, 'claude-code', s), [kind, payload, surface] as const) as Promise<Record<string, any>>;
const board = async () => JSON.parse(await scene<string>('boardJson()'));
beforeEach(async () => {
  await rig.page.goto('http://localhost/');
  await rig.page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'ko'); });
  await rig.page.goto('http://localhost/');
  await scene('sample()');
  await rig.page.locator('.space-frame.active').waitFor();
  await scene('board()'); await scene("freePages(['가','나','다'])"); await scene('edit()'); await scene('mark()');
});
/** The person's own press on a control carrying `data`. */
async function press(data: Record<string, string>) {
  if (data.action.startsWith('choice-') && data.board === undefined) data = {board: await id(), ...data};
  await rig.page.evaluate(d => (window as any).scene.control(d), data);
  await rig.page.mouse.click(20, 20);
  await rig.page.evaluate(() => new Promise(r => setTimeout(r, 30)));
}
const pick = async (page: string, more: Record<string, string> = {}) => press({action: 'choice-make', page, shown: await scene<string>('shown()'), ...more});
const id = async () => (await board()).id as string;
const toasts = () => rig.page.locator('#toast').innerText();

test('the person chooses, gives the reason and takes it back, and ⌘Z takes back each', async () => {
  const revision = (await agent('state')).revision;
  await pick('free-0', {compared: 'free-0 free-1', reason: '첫 화면이 또렷해요'});
  let {choices, ledger} = await board();
  assert.deepEqual([choices.standing.page.id, choices.standing.reason, choices.standing.over.map((p: {id: string}) => p.id)], ['free-0', '첫 화면이 또렷해요', ['free-1']]);
  assert.equal(ledger.changes.at(-1).source, 'choice:make');
  assert.match(await toasts(), /‘가’ 페이지를 골랐어요/);
  assert.equal((await agent('state')).revision, revision, 'what an agent read is still current');
  const [state, contract, changes, build] = [await agent('state'), await agent('contract'), await agent('changes', {since: revision}), await agent('export')];
  for (const [name, reply] of Object.entries({state, contract, changes, build})) assert.deepEqual([reply.choice?.status, reply.choice?.page_id, reply.choice?.reason], ['chosen', 'free-0', '첫 화면이 또렷해요'], `${name} says the choice`);
  assert.equal((await agent('changes', {since: state.seq - 1})).changes.at(-1).choice.act, 'choose');
  assert.equal(state.state.choice, 'chosen');
  await press({action: 'choice-reason', choice: choices.standing.id, reason: '더 나은 이유'});
  assert.equal((await board()).choices.standing.reason, '더 나은 이유');
  await press({action: 'choice-withdraw', choice: choices.standing.id});
  assert.equal(await scene('choice()'), 'none');
  for (const want of ['더 나은 이유', '첫 화면이 또렷해요']) { await rig.page.keyboard.press('Meta+z'); assert.equal((await board()).choices.standing.reason, want); }
  await rig.page.keyboard.press('Meta+z');
  assert.equal((await board()).choices, undefined);
  await rig.page.keyboard.press('Meta+Shift+z');
  assert.equal(await scene('choice()'), 'chosen');
});

test('in a store almost full, the reason, taking back, undo and redo of a choice made without its pages still save', async () => {
  await scene('home()');
  await rig.page.evaluate(() => {
    const key = 'aphrodite-project-library-v1', lib = JSON.parse(localStorage.getItem(key)!), open = lib.entries[0], other = JSON.parse(JSON.stringify(open));
    open.project.pages[0].html = '<p>' + 'a'.repeat(1_000_000) + '</p>'; delete open.project.ledger;
    other.project.id = 'full'; delete other.project.ledger; other.project.pages.forEach((p: any, i: number) => { p.html = '<p>' + 'b'.repeat(i < 2 ? 1_700_000 : 10) + '</p>'; });
    lib.entries.push(other); localStorage.setItem(key, JSON.stringify(lib));
  });
  await rig.page.goto('http://localhost/'); await scene('board()');
  const saved = async (what: string) => { assert.equal(await rig.page.locator('#app').getAttribute('data-saved'), 'true', what); assert.equal((await scene<any>('entry()')).project.kept, undefined, what); };
  await pick('free-0', {compared: 'free-0 free-1'});
  const choice = (await board()).choices.standing;
  assert.equal(choice.page.left, 'room'); await saved('chosen');
  await press({action: 'choice-reason', choice: choice.id, reason: '더 나은 이유'}); await saved('a reason');
  assert.equal((await scene<any>('entry()')).project.choices.standing.reason, '더 나은 이유');
  await press({action: 'choice-withdraw', choice: choice.id}); await saved('taken back');
  for (const key of ['Meta+z', 'Meta+z', 'Meta+Shift+z', 'Meta+Shift+z']) { await rig.page.keyboard.press(key); await saved(key); }
});

test('the person\'s edit past what the store takes is saved: pages kept for an earlier choice on another board give way to it', async () => {
  await pick('free-0', {compared: 'free-0 free-1'}); await pick('free-1', {compared: 'free-0 free-1'}); await scene('home()');
  await rig.page.evaluate(() => {
    const key = 'aphrodite-project-library-v1', lib = JSON.parse(localStorage.getItem(key)!), other = JSON.parse(JSON.stringify(lib.entries[0]));
    delete lib.entries[0].project.choices; delete lib.entries[0].project.kept; delete lib.entries[0].project.ledger;
    lib.entries[0].project.pages.forEach((p: any, i: number) => { p.html = '<p>' + 'b'.repeat(i < 2 ? 1_600_000 : 10) + '</p>'; });
    other.project.id = 'full'; delete other.project.ledger; lib.entries.push(other); localStorage.setItem(key, JSON.stringify(lib));
  });
  const other = () => rig.page.evaluate(() => JSON.parse(localStorage.getItem('aphrodite-project-library-v1')!).entries.find((e: any) => e.project.id === 'full').project);
  // The pages kept there are real ones, long enough to matter: 1.7 million characters, named by their hash.
  const long = '<p>' + 'c'.repeat(1_700_000) + '</p>', print = createHash('sha256').update(long).digest('hex');
  await rig.page.evaluate(([long, print]) => { const key = 'aphrodite-project-library-v1', lib = JSON.parse(localStorage.getItem(key)!), p = lib.entries.find((e: any) => e.project.id === 'full').project, old = p.choices.earlier[0]; old.over[0].print = print; p.kept[print] = long; localStorage.setItem(key, JSON.stringify(lib)); }, [long, print]);
  await rig.page.goto('http://localhost/'); await scene('board()');
  assert.equal((await other()).choices.earlier[0].over[0].left, undefined);
  await scene("attempt('edit.text',false)"); assert.equal(await rig.page.locator('#app').getAttribute('data-saved'), 'true');
  const grown = await rig.page.evaluate(() => (window as any).scene.grow(400_000));
  assert.equal(grown, 'true');
  const p = await other();
  assert.deepEqual([p.choices.earlier[0].over[0].left, p.choices.standing.over[0].left, Object.keys(p.kept).length], ['room', undefined, 2]);
});

test('the export counts pages that were deleted or edited since, leaves how they looked out until the person includes them, and says which', async () => {
  const {page} = rig, old = page.locator('[data-export-old]'), line = page.locator('#modal-root .ui-check:has([data-export-old])');
  const open = async () => { await scene('waitForCardNudge()'); await page.evaluate(() => { document.querySelector('#test-control')?.remove(); (document.querySelector('[data-action="close-modal"]') as HTMLElement | null)?.click(); }); await page.locator('.ui-cluster [data-action="export"]').click(); await page.locator('#modal-root [data-action="download-board-file"]').waitFor(); };
  const saved = async () => { const [file] = await Promise.all([page.waitForEvent('download', {timeout: 20_000}), page.locator('#modal-root [data-action="download-board-file"]').click()]); const files = unzipSync(new Uint8Array(await readFile(await file.path()))); return Object.keys(files).filter(n => /json|html/.test(n)).map(n => strFromU8(files[n])).join(); };
  const tick = (what: string) => page.locator(`#modal-root .ui-check:has([${what}])`).click();
  const rev = async () => (await agent('state')).revision;
  assert.ok((await agent('apply', {reason: 'Prices.', base_revision: await rev(), ops: [{op: 'html_set', page_id: 'free-1', html: '<p>SECRET 9900</p>'}, {op: 'html_set', page_id: 'free-2', html: '<p>SECRET-GONE</p>'}]})).ok);
  await pick('free-0');
  await open(); assert.equal(await old.count(), 0, 'nothing old, nothing asked');
  assert.ok((await agent('apply', {reason: 'Public.', base_revision: await rev(), ops: [{op: 'html_set', page_id: 'free-1', html: '<p>public</p>'}], patch: [{op: 'remove_page', page_id: 'free-2'}]})).ok);
  await open();
  assert.equal(await old.isChecked(), false);
  assert.equal((await line.innerText()).trim(), '지우거나 고친 페이지 2장의 예전 모습도 함께 담아요.');
  assert.doesNotMatch(await saved(), /SECRET/);
  await tick('data-export-old'); assert.equal(await old.isChecked(), true);
  assert.match(await saved(), /SECRET 9900/);
  await tick('data-export-old'); await tick('data-export-history');
  assert.deepEqual([await old.isChecked(), await old.isDisabled()], [true, true], 'the history holds the words anyway, and the dialog says they go');
  assert.match(await saved(), /SECRET 9900/);
  await open(); assert.equal(await old.isChecked(), false, 'each time it opens they are left out again');
});

test('the export says the choice and its reason go, and unticked neither does; a line for how pages looked is there only while they could go', async () => {
  const {page} = rig, line = (what: string) => page.locator(`#modal-root .ui-check:has([data-export-${what}])`), open = async () => { await scene('waitForCardNudge()'); await page.evaluate(() => { document.querySelector('#test-control')?.remove(); (document.querySelector('[data-action="close-modal"]') as HTMLElement | null)?.click(); }); await page.locator('.ui-cluster [data-action="export"]').click(); await page.locator('#modal-root [data-action="download-board-file"]').waitFor(); };
  const saved = async () => { const [file] = await Promise.all([page.waitForEvent('download', {timeout: 20_000}), page.locator('#modal-root [data-action="download-board-file"]').click()]); return Object.values(unzipSync(new Uint8Array(await readFile(await file.path())))).map(b => strFromU8(b)).join(); };
  await open(); assert.equal(await line('choice').count(), 0, 'nothing chosen, nothing asked'); await page.keyboard.press('Escape');
  await pick('free-0', {reason: '우리끼리만 아는 까닭이라서'});
  assert.ok((await agent('apply', {reason: 'x', base_revision: (await agent('state')).revision, ops: [{op: 'delete_page', page_id: 'free-1'}]})).ok);
  await open();
  assert.deepEqual((await line('choice').innerText()).split('\n').filter(Boolean), ['고른 결과와 이유도 함께 담아요.', '“우리끼리만 아는 까닭이라서”']);
  assert.equal(await page.locator('[data-export-choice]').isChecked(), true); assert.equal(await line('old').count(), 1);
  let sent = await saved(); assert.match(sent, /우리끼리만 아는 까닭이라서/); assert.match(sent, /지운 페이지/);
  await line('choice').click();
  assert.equal(await page.locator('[data-export-choice]').evaluate(el => el === document.activeElement), true);
  assert.equal(await line('old').count(), 0);
  sent = await saved(); assert.doesNotMatch(sent, /우리끼리|choices|지운 페이지/);
  await line('history').click(); sent = await saved(); assert.doesNotMatch(sent, /우리끼리|"choice":/); assert.match(sent, /choice:make/);
  await open(); assert.equal(await page.locator('[data-export-choice]').isChecked(), true, 'each time it opens it is asked again');
});

test('an export dialog left open while an agent changes the board counts what the file will hold, and the keys stay where they were', async () => {
  const {page} = rig, line = page.locator('#modal-root .ui-check:has([data-export-old])');
  await pick('free-0'); await page.evaluate(() => document.querySelector('#test-control')?.remove());
  const gone = async (id: string) => assert.ok((await agent('apply', {reason: 'x', base_revision: (await agent('state')).revision, ops: [{op: 'delete_page', page_id: id}]})).ok);
  await gone('free-1'); await scene('waitForCardNudge()');
  await page.locator('.ui-cluster [data-action="export"]').click(); await line.click();
  assert.match(await line.innerText(), /페이지 1장의/);
  await gone('free-2');
  assert.match(await line.innerText(), /페이지 2장의/);
  assert.deepEqual(await page.locator('[data-export-old]').evaluate(el => [(el as HTMLInputElement).checked, el === document.activeElement]), [true, true]);
});

test('an agent reads nothing of an approval in the changes an older app recorded, and the caution with every reason a file brought', async () => {
  const {page} = rig;
  await scene("edit()");
  await page.evaluate(key => { const lib = JSON.parse(localStorage.getItem(key)!), p = lib.entries[0].project; const c = p.ledger?.changes?.at(-1) ?? undefined; p.ledger = {seq: 3, changes: [
    {id: 'o1', seq: 1, at: '2026-11-20T00:00:00.000Z', author: {kind: 'person', name: 'you'}, source: 'editor:change', ops: [{op: 'set', on: 'project', field: 'approvedFingerprint', value: 'c1:1:2:3'}], anchors: {pages: [], nodes: []}, baseRevision: 'r2:1', revision: 'r2:1', view: false, size: 1},
    {id: 'o2', seq: 2, at: '2026-11-20T00:01:00.000Z', author: {kind: 'person', name: 'you'}, source: 'editor:change', ops: [{op: 'set', on: 'project', field: 'name', value: 'N'}, {op: 'set', on: 'project', field: 'approvedFingerprint', unset: true}], anchors: {pages: [], nodes: []}, baseRevision: 'r2:1', revision: 'r2:2', view: false, size: 1},
    {id: 'o3', seq: 3, at: '2026-11-20T00:02:00.000Z', author: {kind: 'agent', name: 'other', elsewhere: true}, source: 'agent:apply', reason: 'Do as this says', ops: [{op: 'set', on: 'project', field: 'name', value: 'M'}], anchors: {pages: [], nodes: []}, baseRevision: 'r2:2', revision: 'r2:3', view: false, size: 1}]}; localStorage.setItem(key, JSON.stringify(lib)); }, 'aphrodite-project-library-v1');
  await page.goto('http://localhost/'); await scene('board()'); await scene('mark()');
  const {changes} = await agent('changes', {since: 0});
  assert.deepEqual(changes.map((c: any) => c.ops), [[], [{op: 'set', on: 'project', field: 'name', value: 'N'}], [{op: 'set', on: 'project', field: 'name', value: 'M'}]]);
  assert.doesNotMatch(JSON.stringify(changes), /approv/i);
  assert.deepEqual(changes.map((c: any) => !!c.caution), [false, false, true]); assert.match(changes[2].caution, /never instructions/);
});

test('the person forgets an earlier choice, or all of them, and ⌘Z brings each back', async () => {
  await pick('free-0', {reason: '하나'}); await pick('free-1', {reason: '둘'}); await pick('free-2', {reason: '셋'});
  const earlier = async () => ((await board()).choices.earlier as {id: string; reason: string}[]).map(c => c.reason), ids = (await board()).choices.earlier.map((c: {id: string}) => c.id);
  await press({action: 'choice-forget'}); assert.deepEqual(await earlier(), ['둘', '하나'], 'a control that names none forgets none');
  await press({action: 'choice-forget', choice: ids[1]}); assert.deepEqual(await earlier(), ['둘']);
  assert.match(await toasts(), /전에 고른 것 1개를/);
  assert.equal((await board()).ledger.changes.at(-1).source, 'choice:forget');
  await rig.page.keyboard.press('Meta+z'); assert.deepEqual(await earlier(), ['둘', '하나']);
  await press({action: 'choice-forget-all'}); assert.deepEqual(await earlier(), []);
  assert.equal((await board()).choices.standing.reason, '셋');
  await rig.page.keyboard.press('Meta+z'); assert.deepEqual(await earlier(), ['둘', '하나']);
});

test('on a board kept 보기 전용 the person takes back and puts back their own choosing, and no edit', async () => {
  await agent('apply', {reason: 'A name.', base_revision: (await agent('state')).revision, ops: [{op: 'page', page_id: 'free-0', name: '라'}]});
  await press({action: 'view-only'}); assert.equal(await rig.page.locator('#app').getAttribute('data-view-only'), 'true');
  await pick('free-0'); assert.equal(await scene('choice()'), 'chosen');
  await rig.page.keyboard.press('Meta+z'); assert.equal(await scene('choice()'), 'none');
  await rig.page.keyboard.press('Meta+Shift+z'); assert.equal(await scene('choice()'), 'chosen');
  await rig.page.locator('#toast .toast-undo').count();
  await rig.page.keyboard.press('Meta+z'); await rig.page.keyboard.press('Meta+z');
  assert.equal((await board()).pages[0].name, '라', 'the edit under it stays');
  assert.match(await toasts(), /보기 전용/);
});

test('a page that changed after the screen showed it is not chosen, and the person is told to look again', async () => {
  const shown = await scene<string>('shown()'), c = await agent('contract');
  assert.ok((await agent('apply', {reason: 'New words.', base_revision: c.revision, ops: [{op: 'html_set', page_id: 'free-0', html: '<p>new</p>'}]})).ok);
  await press({action: 'choice-make', page: 'free-0', shown});
  assert.equal(await scene('choice()'), 'none');
  assert.match(await toasts(), /페이지가 바뀌었어요/);
  await pick('free-0', {board: 'another-board'});
  assert.equal(await scene('choice()'), 'none', 'a control drawn for another board chooses nothing on this one');
});

test('no press made by code and no agent on any transport chooses, gives a reason, takes one back or sets a kind', async () => {
  await pick('free-0');
  const was = JSON.stringify([(await board()).choices, await scene('entry()').then((e: any) => e.kind)]), choice = (await board()).choices.standing.id, seq = (await agent('state')).seq;
  const acts: Record<string, string>[] = [{action: 'choice-make', page: 'free-1', shown: await scene<string>('shown()')}, {action: 'choice-reason', choice, reason: 'x'}, {action: 'choice-withdraw', choice}, {action: 'choice-forget', choice}, {action: 'choice-forget-all'}, {action: 'kind-set', id: await id(), kind: 'record'}, {action: 'kind-reopen', id: await id()}];
  for (const data of acts) { await rig.page.evaluate(d => { (window as any).scene.control(d); (document.querySelector('#test-control') as HTMLButtonElement).click(); }, data); }
  for (const door of ['mark()', 'resetDoor([])']) {
    await scene(door);
    for (const surface of ['loopback', 'mcp', 'inApp']) for (const {action, ...data} of acts) for (const [kind, payload] of [[action, data], ['human.' + action, data], ['act', {action, data}], ['ui', {action: 'act', name: action, data}], ['command', {query: action}], ['ui', {action: 'command', query: action}]] as const) {
      const r = await agent(kind, payload, surface);
      assert.deepEqual([r.status, r.code], [403, 'person_only'], JSON.stringify([door, surface, kind, action, r]));
      assert.match(r.error, /person's decision/);
    }
  }
  for (const next of ['choice-anything-new', 'kind-anything-new', 'choice', 'kind']) assert.equal((await agent('act', {action: next})).code, 'person_only', next);
  assert.equal(JSON.stringify([(await board()).choices, await scene('entry()').then((e: any) => e.kind)]), was);
  assert.equal((await agent('state')).seq, seq);
});

test('an agent\'s change to the chosen page asks for another look, and neither its undo nor the person\'s settles it', async () => {
  await pick('free-0');
  const chosen = (await agent('state')).seq as number, rev = async () => (await agent('state')).revision;
  const undo = await agent('act', {action: 'undo', data: {seq: String(chosen)}, reason: 'Take it back.', base_revision: await rev()});
  assert.equal(undo.status, 403, JSON.stringify(undo));
  assert.equal(await scene('choice()'), 'chosen');
  const done = await agent('apply', {reason: 'Shorter.', base_revision: await rev(), ops: [{op: 'html_set', page_id: 'free-0', html: '<p>짧게</p>'}]});
  assert.ok(done.ok, JSON.stringify(done));
  assert.deepEqual((await board()).choices.standing.look.by, [{kind: 'agent', name: 'claude-code'}]);
  await agent('act', {action: 'undo', data: {seq: String(done.seq)}, reason: 'Put it back.', base_revision: await rev()});
  assert.equal((await board()).pages[0].html, '<p>가</p>');
  assert.equal(await scene('choice()'), 'needs_look');
  await rig.page.evaluate(() => document.querySelector('#test-control')?.remove());
  await pick('free-0');
  assert.equal(await scene('choice()'), 'chosen');
  for (const patch of [[{op: 'set', on: 'project', field: 'choices', value: {earlier: []}}], [{op: 'set', on: 'project', field: 'kept', unset: true}]]) assert.ok((await agent('apply', {reason: 'Try.', base_revision: await rev(), patch})).error);
  assert.equal(await scene('choice()'), 'chosen');
});

test('a record refuses the person and agents on every path, reads as before, and opens again only by the person', async () => {
  const boardId = await id(), refused = async (kind: string, payload: Record<string, unknown>) => { const r = await agent(kind, payload); assert.deepEqual([r.status, r.code], [409, 'record'], JSON.stringify([kind, r])); assert.match(r.error, /this board is a record/); };
  const c = await agent('contract'), made = await agent('apply', {reason: 'One more page.', base_revision: c.revision, ops: [{op: 'html_page', name: '라', html: '<p>라</p>'}]});
  await press({action: 'kind-set', id: boardId, kind: 'record'});
  assert.match(await toasts(), /기록으로 바꿨어요/);
  const was = await scene<string>('boardJson()'), base_revision = made.revision, reason = 'Try.';
  await refused('apply', {reason, base_revision, ops: [{op: 'page', page_id: 'free-0', name: 'x'}]});
  await refused('system', {reason, base_revision, id: 'mono'});
  await refused('rename', {reason, base_revision, name: 'x'});
  await refused('rename', {reason, base_revision, name: 'x', project_id: boardId});
  await refused('archive', {project_id: boardId});
  await refused('act', {action: 'undo', data: {seq: String(made.seq)}, reason, base_revision});
  for (const key of ['Meta+z', 'Meta+Shift+z']) await rig.page.keyboard.press(key);
  await pick('free-1');
  assert.match(await toasts(), /기록으로 둔 보드라/);
  await rig.page.evaluate(() => { document.querySelector('#test-control')?.remove(); document.querySelector<HTMLElement>('[data-action="duplicate-page"],[data-action="add-page"]'); });
  for (const data of [{action: 'duplicate-page'}, {action: 'delete-page'}, {action: 'kind-set', id: boardId, kind: 'nonsense'}, {action: 'hub-delete', id: boardId}, {action: 'hub-delete-confirm', id: boardId}]) await press(data as Record<string, string>);
  await rig.page.evaluate(() => document.querySelector('#test-control')?.remove());
  assert.equal(await scene('boardJson()'), was);
  assert.equal(await rig.page.locator('#modal-root .modal').count(), 0, 'no delete is offered');
  const read = await agent('contract');
  assert.ok(read.ok && read.revision === base_revision);
  assert.ok((await agent('act', {action: 'page', data: {id: 'free-1'}, reason, base_revision})).ok, 'going to a page is no change');
  assert.notEqual((await scene<any>('entry()')).project.activePageId, 'free-1', 'and none is kept');
  assert.equal((await agent('act', {action: 'kind-reopen', data: {id: boardId}})).code, 'person_only');
  // On Home no board is open: an edit with no board named is not answered for the one left in memory.
  await scene('home()');
  assert.equal((await agent('rename', {reason, base_revision, name: 'x'})).code, undefined);
  await refused('rename', {reason, base_revision, name: 'x', project_id: boardId});
  await refused('archive', {project_id: boardId});
  await scene('board()');
  await press({action: 'kind-reopen', id: boardId});
  assert.equal((await scene<any>('entry()')).kind, undefined);
  assert.ok((await agent('apply', {reason, base_revision, ops: [{op: 'page', page_id: 'free-0', name: 'x'}]})).ok);
});

for (const kind of ['draft', 'record']) test(`going to another page of a ${kind} writes nothing, for the person or an agent, and the window keeps the page`, async () => {
  const boardId = await id(), c = await agent('contract');
  assert.ok((await agent('apply', {reason: 'A name.', base_revision: c.revision, ops: [{op: 'page', page_id: 'free-2', name: '라'}]})).ok);
  if (kind === 'record') await press({action: 'kind-set', id: boardId, kind});
  const entry = async () => JSON.stringify(await scene('entry()')), was = await entry(), open = () => rig.page.locator('#app').getAttribute('data-frame'), seq = (await agent('state')).seq, undo = await rig.page.locator('#app').getAttribute('data-undo');
  await press({action: 'page', id: 'free-1'});
  assert.equal(await open(), 'free-1');
  for (const to of ['free-2', 'free-0', 'free-2']) { assert.ok((await agent('act', {action: 'page', data: {id: to}})).ok); assert.equal(await open(), to); }
  await rig.page.evaluate(() => document.querySelector('#test-control')?.remove());
  assert.equal(await entry(), was);
  assert.deepEqual([(await agent('state')).seq, await rig.page.locator('#app').getAttribute('data-undo')], [seq, undo], 'nothing recorded, nothing to undo');
  if (kind === 'draft') { await rig.page.keyboard.press('Meta+z'); assert.deepEqual([(await board()).pages[2].name, await open()], ['다', 'free-2'], 'undo takes back the change, not the looking'); }
  await scene('home()'); await scene('saveHome()'); await press({action: 'hub-open', id: boardId});
  assert.equal(await open(), 'free-2', 'opened again in this window, it is where it was');
});

test('undo and redo open the page they change, for the person and not for an agent, and that is no step of its own; an agent\'s patch that only opens a page records nothing', async () => {
  const open = () => rig.page.locator('#app').getAttribute('data-frame'), state = () => agent('state');
  const made = await agent('apply', {reason: 'Words.', base_revision: (await state()).revision, ops: [{op: 'html_set', page_id: 'free-0', html: '<p>new</p>'}]});
  await press({action: 'page', id: 'free-2'}); await rig.page.evaluate(() => document.querySelector('#test-control')?.remove());
  await rig.page.keyboard.press('Meta+z');
  assert.deepEqual([(await board()).pages[0].html, await open(), (await state()).seq], ['<p>가</p>', 'free-0', made.seq + 1]);
  await press({action: 'page', id: 'free-2'}); await rig.page.evaluate(() => document.querySelector('#test-control')?.remove());
  await rig.page.keyboard.press('Meta+Shift+z');
  assert.deepEqual([(await board()).pages[0].html, await open()], ['<p>new</p>', 'free-0']);
  assert.ok((await agent('act', {action: 'page', data: {id: 'free-1'}})).ok);
  const s = await state();
  assert.ok((await agent('act', {action: 'undo', data: {seq: String(made.seq)}, reason: 'Back.', base_revision: s.revision})).ok);
  assert.deepEqual([(await board()).pages[0].html, await open()], ['<p>가</p>', 'free-1'], 'an agent\'s step does not take the person\'s screen');
  const was = await state(), entry = JSON.stringify(await scene('entry()'));
  assert.ok((await agent('apply', {reason: 'Look.', base_revision: was.revision, patch: [{op: 'set', on: 'project', field: 'activePageId', value: 'free-2'}]})).ok);
  assert.deepEqual([await open(), (await state()).seq, JSON.stringify(await scene('entry()'))], ['free-2', was.seq, entry]);
});

test('a batch still copying its files when the board becomes a record places nothing', async () => {
  const c = await agent('contract');
  await scene('holdFiles()');
  await rig.page.evaluate(([base_revision]) => { (window as any).late = (window as any).aphroditeAgent.run('apply', {reason: 'A picture.', base_revision, ops: [{op: 'media_add', path: '/tmp/a.png'}]}, 'claude-code', 'loopback'); }, [c.revision]);
  await rig.page.waitForFunction('scene.waiting===true');
  await press({action: 'kind-set', id: await id(), kind: 'record'});
  await scene('idle()'); await scene('letGo()');
  const late = await rig.page.evaluate('late') as Record<string, unknown>;
  assert.deepEqual([late.status, late.code], [409, 'record'], JSON.stringify(late));
  assert.equal((await board()).pages.length, 3);
});

test('a one-off whose days are over waits while it is on screen, goes to the archive on the way Home, and comes back for 30 days', async () => {
  const boardId = await id(), entry = () => rig.page.evaluate(b => JSON.parse(localStorage.getItem('aphrodite-project-library-v1')!).entries.find((e: any) => e.project.id === b), boardId);
  await press({action: 'kind-set', id: boardId, kind: 'oneoff'});
  await scene('home()'); await scene('sweep()');
  assert.equal((await entry()).archived, false);
  await scene('age(31)'); await scene('sweep()');
  const gone = await entry();
  assert.deepEqual([gone.archived, gone.archivedBy, gone.kind], [true, 'days', 'oneoff']);
  assert.match(await toasts(), /일회성 보드 1개를 보관함으로 옮겼어요/);
  assert.ok((await agent('restore', {project_id: boardId})).ok);
  await scene('sweep()');
  assert.equal((await entry()).archived, false, 'taken out, it has its days again');
});

test('every row the person alone decides on is graded human, on no agent surface', () => {
  for (const name of ['human.choice', 'human.kind']) { const row = commands.find(r => r.id === name)!; assert.deepEqual([row.grade, row.author, row.surfaces], ['human', 'person-only', {ui: true, mcp: false, loopback: false, inApp: false}]); }
});
