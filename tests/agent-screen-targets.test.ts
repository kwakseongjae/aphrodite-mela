import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {agentCommandRefusal, commands, commandById} from '../src/agent/commands.mjs';
import * as commandsMod from '../src/agent/commands.mjs';
import * as authorityMod from '../src/agent/authority';
import {parseAgentCommand} from '../src/agent/bridge';
import {words} from '../src/ui/words';
import {keyboardBrowser} from './support/keyboard-browser';

const oneSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;

const REFUSED_BY_SECTION_1: Array<{rowId: string; controls: string[]; mustMention: RegExp; mustNotMention?: RegExp; paletteQuery?: string; hiddenPaletteQuery?: string}> = [
  {rowId: 'edit.add', controls: ['add', 'explorer-add', 'shelf-add', 'inspection-add'], mustMention: /aphrodite_apply_edits.*"add".*page_id/i, paletteQuery: 'Add CTA'},
  {rowId: 'edit.move', controls: ['move-up', 'move-down'], mustMention: /aphrodite_apply_edits.*"move".*block_id/i, paletteQuery: 'Move the selected block up', hiddenPaletteQuery: 'Move the selected block down'},
  {rowId: 'edit.duplicate', controls: ['duplicate-block'], mustMention: /aphrodite_apply_edits.*"duplicate".*block_id.*page_id/i, mustNotMention: /\bpatch\b|no named op/i},
  {rowId: 'edit.delete', controls: ['delete-block'], mustMention: /aphrodite_apply_edits.*"delete".*block_id/i},
  {rowId: 'edit.image', controls: ['apply-sample', 'apply-local'], mustMention: /aphrodite_apply_edits.*"update".*block_id.*image/i},
  {rowId: 'edit.image', controls: ['collection-image-clear', 'collection-image-demo'], mustMention: /no named op/i, mustNotMention: /\bpatch\b|cannot be set by an agent yet/i},
  {rowId: 'edit.page-duplicate', controls: ['duplicate-page'], mustMention: /aphrodite_apply_edits.*"duplicate_page".*page_id/i, mustNotMention: /\bpatch\b|no named op/i, paletteQuery: 'Duplicate the selected page'},
  {rowId: 'edit.page-delete', controls: ['delete-page'], mustMention: /aphrodite_apply_edits.*"delete_page".*page_id/i, mustNotMention: /\bpatch\b|no named op/i},
  {rowId: 'edit.page-rename', controls: ['page-menu'], mustMention: /aphrodite_apply_edits.*"page".*page_id.*name/i},
  {rowId: 'edit.vibe', controls: ['autofill', 'vibe-back', 'vibe-retry-replace', 'apply-vibe'], mustMention: /update/i, paletteQuery: 'Get Vibe'},
  {rowId: 'edit.direction', controls: ['analyze-reference', 'review-reference', 'compare-directions', 'choose-direction', 'propose-directions'], mustMention: /person/i},
];

test('target mechanism (row.target, rowTarget, checkTarget, targetIdsOf, block_id/page_id on act/command/ui, and 409 target words) is completely removed', () => {
  assert.equal('rowTarget' in commandsMod, false, 'commands.mjs must not export rowTarget');
  assert.equal('rowTarget' in authorityMod, false, 'authority.ts must not export rowTarget');
  assert.equal('checkTarget' in authorityMod, false, 'authority.ts must not export checkTarget');
  for (const row of commands) {
    assert.equal('target' in row, false, `${row.id} must not carry removed target property`);
  }
  for (const id of ['screen.act', 'screen.command', 'screen.ui']) {
    const props = (commandById[id].input as {properties: Record<string, unknown>}).properties;
    assert.equal('block_id' in props, false, `${id} schema must not expose block_id`);
    assert.equal('page_id' in props, false, `${id} schema must not expose page_id`);
  }
  const bridgeSrc = readFileSync(new URL('../src/agent/bridge.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(bridgeSrc, /\btargetIdsOf\b/, 'bridge.ts must remove targetIdsOf');
  const parsedAct = parseAgentCommand('act', {action: 'zoom-fit', block_id: 'b-1', page_id: 'p-1'});
  assert.ok('command' in parsedAct && parsedAct.command.kind === 'act');
  assert.equal('blockId' in parsedAct.command, false, 'parsed act command must not carry blockId');
  assert.equal('pageId' in parsedAct.command, false, 'parsed act command must not carry pageId');
  const parsedCmd = parseAgentCommand('command', {query: 'zoom-fit', block_id: 'b-1', page_id: 'p-1'});
  assert.ok('command' in parsedCmd && parsedCmd.command.kind === 'command');
  assert.equal('blockId' in parsedCmd.command, false, 'parsed command must not carry blockId');
  assert.equal('pageId' in parsedCmd.command, false, 'parsed command must not carry pageId');

  for (const removedKey of ['agent.targetBlockRequired', 'agent.targetPageRequired', 'agent.targetBlockChanged', 'agent.targetPageChanged']) {
    assert.equal(removedKey in words, false, `words.ts must remove ${removedKey}`);
  }
});

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.browser.close(); });

beforeEach(async () => {
  await rig.page.setViewportSize({width: 1440, height: 900});
  await rig.page.goto('http://localhost/');
  await rig.page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
  await rig.page.goto('http://localhost/');
  await rig.page.locator('[data-action="welcome-sample"]').click();
  await rig.page.locator('.space-frame.active').waitFor();
  await rig.page.evaluate('scene.board()');
  await rig.page.evaluate('scene.mark()');
});

const run = <T = Record<string, any>>(kind: string, payload: object = {}, surface = 'loopback') =>
  rig.page.evaluate<T>(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, 'claude-code', ${JSON.stringify(surface)})`);

test('every "instead" aphrodite_apply_edits route mutates only the named block or page across selection, Page View, and hidden starter', async () => {
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const c0 = await run('contract');
  const p1 = c0.active_page_id as string;
  const made = await run('apply', {
    reason: 'Create a second section page with hero, features, and cta.',
    base_revision: c0.revision,
    ops: [
      {op: 'page', name: 'Named Page'},
      {op: 'add', component_kind: 'hero', content: {title: 'Target Hero'}},
      {op: 'add', component_kind: 'features', content: {title: 'Target Features'}},
      {op: 'add', component_kind: 'cta', content: {title: 'Target CTA'}},
    ],
  });
  assert.equal(made.ok, true, JSON.stringify(made));
  const p2 = made.created_pages[0].page_id as string;

  // Switch back to p1 and select p1's first block; keep p2 off-screen, then also open Page View on p1.
  const sw = await run('act', {action: 'page', data: {id: p1}, reason: 'Back to page 1.', base_revision: (await run('state')).revision});
  assert.equal(sw.ok, true, JSON.stringify(sw));
  const c1 = await run('contract');
  const p1Blocks = c1.pages.find((p: any) => p.page_id === p1).blocks;
  const p2Blocks = c1.pages.find((p: any) => p.page_id === p2).blocks;
  const p1Selected = p1Blocks[0].block_id as string;
  await run('act', {action: 'select', data: {id: p1Selected}});

  const p2Hero = p2Blocks.find((b: any) => b.kind === 'hero').block_id as string;
  const p2Features = p2Blocks.find((b: any) => b.kind === 'features').block_id as string;
  const p2Cta = p2Blocks.find((b: any) => b.kind === 'cta').block_id as string;

  // 1. With p1 active & p1Selected selected, apply ops naming p2 mutate ONLY p2 (not p1).
  const p1SnapBefore = JSON.stringify(c1.pages.find((p: any) => p.page_id === p1).blocks);
  // add
  const added = await run('apply', {reason: 'Add testimonial to p2.', base_revision: (await run('state')).revision, page_id: p2, ops: [{op: 'add', component_kind: 'testimonial'}]});
  assert.equal(added.ok, true, JSON.stringify(added));
  // move p2Features up (before p2Hero)
  const moved = await run('apply', {reason: 'Move p2 features up.', base_revision: (await run('state')).revision, page_id: p2, ops: [{op: 'move', block_id: p2Features, direction: 'up'}]});
  assert.equal(moved.ok, true, JSON.stringify(moved));
  // update image with sample:desk-lamp and a local library id on p2Hero
  const imaged = await run('apply', {reason: 'Set sample image on p2 hero.', base_revision: (await run('state')).revision, page_id: p2, ops: [{op: 'update', block_id: p2Hero, image: 'sample:desk-lamp'}]});
  assert.equal(imaged.ok, true, JSON.stringify(imaged));
  const afterSample = (await run('contract')).pages.find((p: any) => p.page_id === p2).blocks.find((b: any) => b.block_id === p2Hero);
  assert.equal(afterSample.image, '/assets/samples/desk-lamp.webp', 'update image set sample on named hero');
  const localImaged = await run('apply', {reason: 'Set library image on p2 hero.', base_revision: (await run('state')).revision, page_id: p2, ops: [{op: 'update', block_id: p2Hero, image: '0123456789abcdef'}]});
  assert.equal(localImaged.ok, true, JSON.stringify(localImaged));
  const afterLocal = (await run('contract')).pages.find((p: any) => p.page_id === p2).blocks.find((b: any) => b.block_id === p2Hero);
  assert.equal(afterLocal.image, 'local:0123456789abcdef', 'update image set library id on named hero');
  // delete p2Cta
  const deleted = await run('apply', {reason: 'Delete p2 cta.', base_revision: (await run('state')).revision, page_id: p2, ops: [{op: 'delete', block_id: p2Cta}]});
  assert.equal(deleted.ok, true, JSON.stringify(deleted));
  // page rename p2
  const renamed = await run('apply', {reason: 'Rename p2.', base_revision: (await run('state')).revision, ops: [{op: 'page', page_id: p2, name: 'Renamed Target'}]});
  assert.equal(renamed.ok, true, JSON.stringify(renamed));

  const c2 = await run('contract');
  assert.equal(JSON.stringify(c2.pages.find((p: any) => p.page_id === p1).blocks), p1SnapBefore, 'p1 was completely untouched');
  const afterP2 = c2.pages.find((p: any) => p.page_id === p2);
  assert.equal(afterP2.name, 'Renamed Target');
  assert.equal(afterP2.blocks[0].block_id, p2Features, 'move reordered named block on p2');
  assert.equal(afterP2.blocks.find((b: any) => b.block_id === p2Hero).image, 'local:0123456789abcdef', 'update image kept library image on named hero');
  assert.equal(afterP2.blocks.some((b: any) => b.block_id === p2Cta), false, 'delete removed named block on p2');
  assert.equal(afterP2.blocks.some((b: any) => b.kind === 'testimonial'), true, 'add placed block on p2');

  // 2. Under Page View on p1, apply ops (move, delete, page rename) naming p2 still mutate ONLY p2 (Opus T5).
  await rig.page.evaluate('scene.page()');
  assert.equal((await run('state')).state.pageView, p1, 'Page View opened on p1');
  const p2Testimonial = afterP2.blocks.find((b: any) => b.kind === 'testimonial').block_id as string;
  const pvBatch = await run('apply', {
    reason: 'Move, delete, and rename on p2 during Page View of p1.',
    base_revision: (await run('state')).revision,
    page_id: p2,
    ops: [
      {op: 'move', block_id: p2Hero, direction: 'up'},
      {op: 'delete', block_id: p2Testimonial},
      {op: 'page', page_id: p2, name: 'Renamed In PV'},
    ],
  });
  assert.equal(pvBatch.ok, true, JSON.stringify(pvBatch));
  const c3 = await run('contract');
  assert.equal(c3.active_page_id, p1, 'Page View stayed on p1');
  const p2InPv = c3.pages.find((p: any) => p.page_id === p2);
  assert.equal(p2InPv.name, 'Renamed In PV');
  assert.equal(p2InPv.blocks[0].block_id, p2Hero, 'move worked on p2 under Page View');
  assert.equal(p2InPv.blocks.some((b: any) => b.block_id === p2Testimonial), false, 'delete worked on p2 under Page View');
  assert.equal(JSON.stringify(c3.pages.find((p: any) => p.page_id === p1).blocks), p1SnapBefore, 'p1 blocks stayed untouched under Page View');
  assert.equal(c3.pages.find((p: any) => p.page_id === p1).name, c1.pages.find((p: any) => p.page_id === p1).name);
  await rig.page.locator('[data-action="page-view-close"]').click();
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");

  // 3. With a hidden starter board and a visible section page, apply ops (update, add, move, delete) naming the visible section page mutate ONLY that page (Opus T5).
  await rig.page.evaluate("scene.board('Starter Apply Test')");
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const s0 = await run('contract');
  const starterId = s0.active_page_id as string;
  const visiblePageId = 'sec-visible-1';
  const seeded = await run('apply', {
    reason: 'Insert visible section page alongside hidden starter.',
    base_revision: s0.revision,
    patch: [{op: 'insert_page', index: 1, page: {id: visiblePageId, name: 'Visible Section', blocks: [
      {id: 'vis-hero', kind: 'hero', title: 'Old', text: '', label: 'Go', image: '', filled: false},
      {id: 'vis-cta', kind: 'cta', title: 'Act', text: '', label: 'Now', image: '', filled: false},
    ]}}],
  });
  assert.equal(seeded.ok, true, JSON.stringify(seeded));
  const s1 = await run('contract');
  assert.equal(s1.active_page_id, visiblePageId, 'shownPage is the visible section page');
  const upd = await run('apply', {
    reason: 'Update, add, move, and delete on visible section page.',
    base_revision: s1.revision,
    page_id: visiblePageId,
    ops: [
      {op: 'update', block_id: 'vis-hero', image: 'sample:desk-lamp'},
      {op: 'add', component_kind: 'testimonial'},
      {op: 'move', block_id: 'vis-cta', direction: 'up'},
      {op: 'delete', block_id: 'vis-cta'},
    ],
  });
  assert.equal(upd.ok, true, JSON.stringify(upd));
  const s2 = await run('contract');
  assert.equal(s2.pages.find((p: any) => p.page_id === starterId).block_count, 0, 'hidden starter stayed untouched');
  const vis = s2.pages.find((p: any) => p.page_id === visiblePageId);
  assert.equal(vis.block_count, 2);
  assert.equal(vis.blocks[0].block_id, 'vis-hero');
  assert.equal(vis.blocks[0].image, '/assets/samples/desk-lamp.webp');
  assert.equal(vis.blocks.some((b: any) => b.block_id === 'vis-cta'), false, 'delete removed vis-cta on visible page');
});

test('all ten screen-edit rows are refused 423 when closed and 403 when connected across act, command (including when hidden), and ui on all surfaces, while the person can still press them', async () => {
  const agentControlRefusal = (commandsMod as Record<string, unknown>).agentControlRefusal as (name: string) => string | undefined;
  assert.equal(typeof agentControlRefusal, 'function');

  for (const mode of ['closed', 'allowed'] as const) {
    await rig.page.evaluate(mode === 'allowed' ? "scene.resetDoor(['claude-code'], false)" : 'scene.resetDoor([], false)');
    const beforeSeq = (await run('state')).seq as number;
    const expectedStatus = mode === 'closed' ? 423 : 403;

    for (const spec of REFUSED_BY_SECTION_1) {
      for (const control of spec.controls) {
        const sentence = agentControlRefusal(control);
        assert.ok(sentence, `table must define agentControlRefusal for ${control} (${spec.rowId})`);
        assert.equal(oneSentence(sentence!), 1, `${control} refusal must be one English sentence: ${sentence}`);
        assert.match(sentence!, spec.mustMention, `${control} refusal must match ${spec.mustMention}: ${sentence}`);
        if (spec.mustNotMention) assert.doesNotMatch(sentence!, spec.mustNotMention, `${control} refusal must not match ${spec.mustNotMention}: ${sentence}`);

        for (const surface of ['loopback', 'mcp', 'inApp'] as const) {
          for (const [kind, payload] of [
            ['act', {action: control}],
            ['ui', {action: 'act', name: control}],
          ] as const) {
            const res = await run(kind, payload, surface);
            assert.equal(res.status, expectedStatus, `${mode}/${control}/${kind}/${surface}: ${JSON.stringify(res)}`);
            if (mode === 'allowed') assert.equal(res.error, sentence, `${mode}/${control}/${kind}/${surface} error matches table`);
          }
        }
      }

      if (spec.paletteQuery) {
        for (const surface of ['loopback', 'mcp', 'inApp'] as const) {
          const paletteCalls: Array<[string, Record<string, unknown>]> = [
            ['command', {query: spec.paletteQuery}],
            ['ui', {action: 'command', query: spec.paletteQuery}],
          ];
          for (const [kind, payload] of paletteCalls) {
            const res = await run(kind, payload, surface);
            assert.equal(res.status, expectedStatus, `${mode} palette "${spec.paletteQuery}" (${kind}/${surface}): ${JSON.stringify(res)}`);
            if (mode === 'allowed') assert.equal(res.error, agentCommandRefusal);
          }
        }
      }
    }
    assert.equal((await run('state')).seq, beforeSeq, `${mode} refusals changed nothing`);
  }

  // Neon L-1: clearing selection hides move-up / move-down from the person's palette, but command / ui(command)
  // still returns the 403 refusal sentence — NEVER "no palette command matches".
  await rig.page.evaluate("scene.board(); scene.resetDoor(['claude-code'], false)");
  assert.equal((await run('contract')).selection, null, 'nothing is selected');
  for (const query of ['Move the selected block up', 'Move the selected block down']) {
    for (const surface of ['loopback', 'mcp', 'inApp'] as const) {
      for (const [kind, payload] of [
        ['command', {query}],
        ['ui', {action: 'command', query}],
      ] as const) {
        const res = await run(kind, payload, surface);
        assert.equal(res.status, 403, `unselected ${kind} "${query}" on ${surface}: ${JSON.stringify(res)}`);
        assert.doesNotMatch(String(res.error ?? ''), /no palette command matches/i);
        assert.equal(res.error, agentCommandRefusal);
      }
    }
  }

  // The person's own press on delete-block still deletes the selected block.
  const c = await run('contract');
  const p1 = c.active_page_id as string;
  const b0 = c.pages.find((p: any) => p.page_id === p1).blocks[0].block_id as string;
  const countBefore = c.pages.find((p: any) => p.page_id === p1).block_count as number;
  await rig.page.locator(`.space-frame.active [data-block-id="${b0}"]`).click();
  await rig.page.locator('.inspector [data-action="delete-block"]').click();
  await rig.page.waitForTimeout(100);
  const countAfter = (await run('contract')).pages.find((p: any) => p.page_id === p1).block_count as number;
  assert.equal(countAfter, countBefore - 1, 'person clicking delete-block still works');
});
