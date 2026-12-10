/**
 * 0.3-L2a fix 1 (B2): where a page came from is written only by the person's bring-in, and no agent reads it.
 * An agent's patch that carries importOrigin is refused on every transport, as before the field existed;
 * the change an agent reads (aphrodite_get_changes, a stale 409) and every other read leave it out;
 * the person's own undo and redo put the page back with its origin.
 */
import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.close(); });

beforeEach(async () => {
  const {page} = rig;
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('http://localhost/');
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('aphrodite-ui-language', 'ko');
    localStorage.setItem('aphrodite-onboarding-v1', JSON.stringify({welcomed: true, toured: true}));
  });
  await page.reload();
  await page.evaluate('scene.board("빛공방 가을 주문")');
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
});

const SURFACES = ['loopback', 'mcp', 'inApp'] as const;
const run = <T = Record<string, any>>(kind: string, payload: object, surface: string) =>
  rig.page.evaluate<T>(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, 'claude-code', ${JSON.stringify(surface)})`);
const board = async () => JSON.parse(await rig.page.evaluate('scene.boardJson()') as string);

async function personBringsIn() {
  const {page} = rig;
  await page.evaluate(`(() => {
    window.__APHRODITE_IMPORT__ = 'test-shell';
    const files = {'secret-file-7Q.html': '<title>Neutral</title><p>plain</p>'};
    window.__TAURI_INTERNALS__ = {
      async invoke(cmd, args = {}) {
        const folder = {issues: [], folders: [{grant: 'g', name: '대표-개인폴더-7Q', names: Object.keys(files), overflow: 0, issues: []}]};
        if (cmd === 'html_project_pick') return args.folder ? folder : null;
        if (cmd === 'html_project_describe') return folder;
        if (cmd === 'html_import_read') { const t = files[args.name]; if (t === undefined) throw 'missing'; return new TextEncoder().encode(t).buffer; }
        if (cmd === 'html_project_check' || cmd === 'html_project_publish') return null;
        throw 'unexpected invoke: ' + cmd;
      },
    };
  })()`);
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  await sheet.locator('[data-action="bring-in-apply"]').click();
  await sheet.waitFor({state: 'detached'});
  const landed = (await board()).pages.find((p: any) => p.importOrigin?.file === 'secret-file-7Q.html');
  assert.ok(landed, 'the person\'s bring-in records where the page came from');
  return landed;
}

test('an agent patch that carries importOrigin is refused on every transport, and nothing lands', async () => {
  for (const surface of SURFACES) {
    const revision = (await run('contract', {}, surface)).revision;
    assert.ok(revision, `contract on ${surface} gives a revision`);
    const before = await board();
    const res = await run('apply', {
      reason: 'Add the contract page the person mentioned.',
      base_revision: revision,
      patch: [{op: 'insert_page', index: 0, page: {id: `forged-${surface}`, name: 'Contract', blocks: [], kind: 'html', html: '<p>x</p>',
        importOrigin: {file: 'contract.html', folder: '대표 개인 폴더', via: 'pick', at: '2026-12-01T09:00:00Z', files: ['logo.png']}}}],
    }, surface);
    assert.notEqual(res.ok, true, `${surface}: ${JSON.stringify(res)}`);
    assert.match(String(res.error), /carries "importOrigin"/, `${surface}: ${JSON.stringify(res)}`);
    const after = await board();
    assert.equal(after.pages.length, before.pages.length, `${surface}: no page landed`);
    assert.ok(!after.pages.some((p: any) => p.importOrigin), `${surface}: no page carries an origin an agent wrote`);
  }
});

test('no agent read carries where a person\'s page came from, and the person\'s undo and redo keep it', async () => {
  const {page} = rig;
  const landed = await personBringsIn();
  for (const surface of SURFACES) {
    const reads: [string, object][] = [
      ['changes', {}], ['changes', {include_view: true}], ['changes', {since: 0}], ['contract', {}], ['contract', {page_id: landed.id}], ['state', {}],
      ['html', {page_id: landed.id}], ['text', {page_id: landed.id}], ['export', {format: 'contract'}], ['find', {query: 'Neutral'}], ['tokens', {}],
    ];
    for (const [kind, payload] of reads) {
      const text = JSON.stringify(await run(kind, payload, surface));
      assert.ok(!text.includes('7Q'), `${kind} ${JSON.stringify(payload)} on ${surface} names the person's folder or file: ${text.slice(0, 400)}`);
      assert.ok(!text.includes('importOrigin'), `${kind} on ${surface} carries importOrigin`);
    }
  }
  const pages = (await board()).pages.length;
  await page.locator('#toast [data-action="undo"]').click();
  assert.equal((await board()).pages.length, pages - 1, 'one undo takes the page back out');
  await page.keyboard.press('Meta+Shift+z');
  const back = (await board()).pages.find((p: any) => p.id === landed.id);
  assert.ok(back, 'redo puts the page back');
  assert.deepEqual(back.importOrigin, landed.importOrigin, 'with where it came from');
});

test('an agent cannot set where a page came from either, on any transport (fix 2 #5)', async () => {
  for (const surface of SURFACES) {
    const before = await board();
    const revision = (await run('contract', {}, surface)).revision;
    const res = await run('apply', {
      reason: 'Mark where this page came from.',
      base_revision: revision,
      patch: [{op: 'set', on: 'page', page_id: before.pages[0].id, field: 'importOrigin', value: {file: 'contract.html', folder: '대표 개인 폴더', via: 'pick'}}],
    }, surface);
    assert.notEqual(res.ok, true, surface + ': ' + JSON.stringify(res));
    assert.match(String(res.error), /importOrigin/);
    const after = await board();
    assert.ok(!after.pages.some((p: any) => p.importOrigin), surface + ': no page carries an origin an agent set');
    assert.equal(after.ledger?.changes?.length ?? 0, before.ledger?.changes?.length ?? 0);
  }
});
