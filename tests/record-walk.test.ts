/**
 * A record holds still on every way in (0.3-CH fix 1). Every row the kinds list says a record holds is carried out here on a
 * record, through the editor's own dispatcher and on a Mac that writes whatever it is asked to: by the person's press and by an
 * agent's command. The same acts on a draft do land, so none of them is a way that goes nowhere.
 */
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {commands} from '../src/agent/commands.mjs';
import {recordHolds} from '../src/workspace/kinds.ts';
import {keyboardBrowser} from './support/keyboard-browser';
import {desk, PICTURE, type Desk} from './support/fake-desktop';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.close(); });

const files = async (d: Desk, go: () => Promise<unknown>, file: string) => {
  const chooser = d.page.waitForEvent('filechooser', {timeout: 1_500}).catch(() => undefined); await go();
  const picker = await chooser; if (picker) { await picker.setFiles(file); await d.page.waitForTimeout(150); }
};
// Real files: a browser hands over a picked one as the person's own act, and one made up in the page as code's.
const folder = mkdtempSync(join(tmpdir(), 'record-walk-')), PNG = join(folder, 'a.png'), NOTE = join(folder, 'brief.md');
writeFileSync(PNG, Buffer.from('iVBORw0KGgo=', 'base64')); writeFileSync(NOTE, '# Brief');
after(() => { for (const f of [PNG, NOTE]) unlinkSync(f); rmdirSync(folder); });
const KEPT = 'd'.repeat(15);
/** The ways to carry out what is not an edit to the design, each by its row. */
const ways: Record<string, Record<string, (d: Desk) => Promise<unknown>>> = {
  'human.choice': {press: async d => d.press({action: 'choice-make', board: await d.id(), page: 'free-0', shown: await d.scene<string>('shown()')})},
  'outside.shelf': {press: async d => d.press({action: 'explorer-pin', kind: 'hero', provider: 'own', variant: 'split'})},
  'outside.image-import': {agent: d => d.agent('library', {action: 'import', scope: 'project', name: 'a', base64: 'iVBORw0KGgo='}), press: d => files(d, () => d.press({action: 'local-import', scope: 'project'}), PNG)},
  'outside.image-delete': {agent: d => d.agent('library', {action: 'delete', id: PICTURE.project}), press: d => d.press({action: 'local-delete-confirm', id: PICTURE.everywhere})},
  'outside.keep': {agent: d => d.agent('keep', {url: 'https://example.com/b', title: 'B'}), press: d => d.press({action: 'reference-lookup', id: KEPT + '0'})},
  'outside.unkeep': {agent: d => d.agent('unkeep', {id: KEPT + '0'}), press: async d => { await d.agent('references'); await d.press({action: 'reference-delete', id: await d.page.evaluate(() => (window as any).disk().references.at(-1).id)}); }},
  'outside.vault-write': {press: async d => { await d.press({action: 'vault-open', id: await d.id()}); await files(d, () => d.page.locator('#modal-root [data-action="vault-import"]').click(), NOTE); await d.page.evaluate(() => (document.querySelector('#modal-root [data-action="close-modal"]') as HTMLElement | null)?.click()); }},
  'outside.project-delete': {press: async d => d.press({action: 'hub-delete-confirm', id: await d.id()})},
};
const agents: Record<string, (d: Desk) => Promise<Record<string, any>>> = {
  'edit.apply': async d => d.agent('apply', {reason: 'Try.', base_revision: (await d.agent('state')).revision, ops: [{op: 'page', page_id: 'free-0', name: 'x'}]}),
  'edit.system': async d => d.agent('system', {reason: 'Try.', base_revision: (await d.agent('state')).revision, id: 'mui'}),
  'edit.project-rename': async d => d.agent('rename', {reason: 'Try.', base_revision: (await d.agent('state')).revision, name: 'x'}),
  'edit.undo': async d => { const s = await d.agent('state'); return d.agent('act', {action: 'undo', data: {seq: String(s.seq)}, reason: 'Try.', base_revision: s.revision}); },
};

test('every row a record holds is refused where it is carried out, the person and an agent alike, and the same act lands on a draft', async () => {
  const rows = commands.filter(r => recordHolds(r));
  assert.deepEqual(rows.filter(r => r.grade !== 'edit').map(r => r.id).sort(), Object.keys(ways).sort(), 'each has a way to be carried out here');
  const d = await desk(rig);
  try {
    await d.scene("keepAs('record')");
    const was = await d.held();
    await d.clear();
    const still = async (what: string) => { assert.deepEqual(await d.calls(), [], what); assert.equal(await d.held(), was, what); };
    for (const row of rows) {
      if (row.grade === 'edit') for (const agent of [false, true]) { assert.notEqual(await d.scene(`attempt('${row.id}',${agent})`), 'done', row.id); await still(`${row.id} by ${agent ? 'an agent' : 'the person'}`); }
      if (agents[row.id]) { assert.equal((await agents[row.id](d)).code, 'record', row.id); await still(`${row.id}, the command`); }
      for (const [by, go] of Object.entries(ways[row.id] ?? {})) {
        const reply = await go(d);
        if (by === 'agent') assert.deepEqual([(reply as any).status, (reply as any).code], [409, 'record'], row.id);
        await still(`${row.id} by ${by}`);
      }
    }
    // From Home, where no board is open, a record's own folder is out of reach, and a picture it shows is kept.
    await d.scene('home()');
    const id = JSON.parse(was)[0][0][0].id;
    assert.match((await d.agent('library', {action: 'delete', id: PICTURE.project})).error, /no image/);
    assert.equal(await d.held(), was);
    await d.scene('board()'); assert.equal(await d.id(), id);
    // The same acts on a draft: what holds them is the record, not the way they were tried.
    await d.scene("keepAs('draft')");
    for (const [row, all] of Object.entries(ways)) for (const [by, go] of Object.entries(all)) {
      const before = await d.held();
      await go(d);
      await d.page.waitForTimeout(30);
      assert.notEqual(await d.held(), before, `${row} by ${by} changes a draft`);
    }
  } finally { await d.close(); }
});
