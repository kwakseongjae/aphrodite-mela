import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {agentCommandRefusal, agentControlRefusal, personOnlyRow} from '../src/agent/commands.mjs';
import {keyboardBrowser} from './support/keyboard-browser';

const oneSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;

const ALSO_CLOSED_SHORTCUTS: Array<{control: string; mustMention: RegExp; paletteQuery?: string}> = [
  {control: 'export', mustMention: /aphrodite_export_contract.*aphrodite_export_files/i, paletteQuery: 'Export'},
  {control: 'export-tab', mustMention: /aphrodite_export_contract.*aphrodite_export_files/i},
  {control: 'preview', mustMention: /aphrodite_get_render/i, paletteQuery: 'Preview'},
  {control: 'zoom-frame', mustMention: /zoom-fit|page/i, paletteQuery: 'Zoom to the picked page'},
  {control: 'pin-frame', mustMention: /before_block_id|aphrodite_apply_edits/i},
  {control: 'assembly-brief', mustMention: /not available to agents yet/i},
  {control: 'agent', mustMention: /not available to agents yet/i, paletteQuery: 'Assembly console'},
  {control: 'dev-copy', mustMention: /aphrodite_get_contract/i},
  {control: 'card-tab', mustMention: /aphrodite_get_contract/i, paletteQuery: 'Show code'},
  {control: 'commands', mustMention: /aphrodite_use_interface/i},
  {control: 'explorer-inspect', mustMention: /aphrodite_list_components/i},
  {control: 'shelf-inspect', mustMention: /not available to agents yet/i},
  {control: 'theme-review', mustMention: /aphrodite_set_design_system/i, paletteQuery: 'Compare colour and font drafts'},
  {control: 'proposal-blue', mustMention: /aphrodite_set_design_system/i},
  {control: 'proposal-green', mustMention: /aphrodite_set_design_system/i},
  {control: 'proposal-full', mustMention: /aphrodite_set_design_system/i},
  {control: 'proposal-back', mustMention: /aphrodite_set_design_system/i},
];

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
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
});

const run = <T = Record<string, any>>(kind: string, payload: object = {}, surface = 'loopback') =>
  rig.page.evaluate<T>(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, 'claude-code', ${JSON.stringify(surface)})`);

test('every control whose handler reads the current page, selection, or trusted-only input is also closed to agents with 403', async () => {
  for (const spec of ALSO_CLOSED_SHORTCUTS) {
    const sentence = agentControlRefusal(spec.control);
    assert.ok(sentence, `table must define agentControlRefusal for ${spec.control}`);
    assert.equal(oneSentence(sentence!), 1, `${spec.control} refusal must be one sentence: ${sentence}`);
    assert.match(sentence!, spec.mustMention, `${spec.control}: ${sentence}`);

    for (const surface of ['loopback', 'mcp', 'inApp'] as const) {
      for (const [kind, payload] of [
        ['act', {action: spec.control}],
        ['ui', {action: 'act', name: spec.control}],
      ] as const) {
        const res = await run(kind, payload, surface);
        assert.equal(res.status, 403, `${spec.control}/${kind}/${surface}: ${JSON.stringify(res)}`);
        assert.equal(res.error, sentence);
      }
      if (spec.paletteQuery) {
        for (const [kind, payload] of [
          ['command', {query: spec.paletteQuery}],
          ['ui', {action: 'command', query: spec.paletteQuery}],
        ] as const) {
          const res = await run(kind, payload, surface);
          assert.equal(res.status, 403, `palette "${spec.paletteQuery}" (${kind}/${surface}): ${JSON.stringify(res)}`);
          assert.equal(res.error, agentCommandRefusal);
        }
      }
    }
  }

  // open-link is person-only everywhere (previously a silent ok:true because !trusted broke immediately).
  assert.ok(personOnlyRow('open-link'), 'open-link is person-only in the command table');
  for (const surface of ['loopback', 'mcp', 'inApp'] as const) {
    const res = await run('act', {action: 'open-link', data: {href: 'https://example.com'}}, surface);
    assert.equal(res.status, 403, `open-link on ${surface}: ${JSON.stringify(res)}`);
  }

  // Person clicking Preview still opens the Preview modal.
  await rig.page.locator('[data-action="preview"]').first().click();
  await rig.page.locator('#modal-root .modal').waitFor();
  assert.match(await rig.page.locator('#modal-root .ui-modal-title').textContent() ?? '', /Preview/);
  await rig.page.keyboard.press('Escape');
});

test('data from an agent refuses any key outside the row input (including targetBoard, targetPage, targetItem) with 400 naming the key', async () => {
  const c = await run('contract');
  const rev = c.revision as string;
  const p1 = c.active_page_id as string;

  for (const badKey of ['targetBoard', 'targetPage', 'targetItem', 'bogus']) {
    for (const [kind, payload] of [
      ['act', {action: 'page', data: {id: p1, [badKey]: 'injected'}, reason: 'Try extra key.', base_revision: rev}],
      ['ui', {action: 'act', name: 'page', data: {id: p1, [badKey]: 'injected'}, reason: 'Try extra key.', base_revision: rev}],
      ['act', {action: 'zoom-fit', data: {[badKey]: 'injected'}}],
    ] as const) {
      const res = await run(kind, payload, 'loopback');
      assert.equal(res.status, 400, `${kind} with ${badKey} must be 400: ${JSON.stringify(res)}`);
      assert.equal(oneSentence(String(res.error ?? '')), 1, `error must be one sentence: ${res.error}`);
      assert.ok(String(res.error ?? '').includes(badKey), `error must name rejected key "${badKey}": ${res.error}`);
    }
  }
});

test('the six pressable controls never return ok:true silently when preconditions fail, and previously open controls are refused 403', async () => {
  const rev = async () => (await run('state')).revision as string;
  const activePageId = (await run('contract')).active_page_id as string;
  const pressableFailCases: Array<{label: string; action: string; data?: Record<string, string>; edit?: boolean; home?: boolean; wantStatus: number}> = [
    {label: 'page missing id', action: 'page', data: {}, edit: true, wantStatus: 400},
    {label: 'page unknown id', action: 'page', data: {id: 'no-such-page'}, edit: true, wantStatus: 404},
    {label: 'page invalid nav', action: 'page', data: {id: activePageId, nav: 'bad'}, edit: true, wantStatus: 400},
    {label: 'page already active without nav', action: 'page', data: {id: activePageId}, edit: true, wantStatus: 409},
    {label: 'select missing id', action: 'select', data: {}, wantStatus: 404},
    {label: 'select empty id', action: 'select', data: {id: ''}, wantStatus: 404},
    {label: 'select unknown block', action: 'select', data: {id: 'no-such-block'}, wantStatus: 404},
    {label: 'undo missing seq', action: 'undo', data: {}, edit: true, wantStatus: 400},
    {label: 'redo missing seq', action: 'redo', data: {}, edit: true, wantStatus: 400},
    {label: 'hub-open in editor', action: 'hub-open', data: {id: 'any'}, wantStatus: 409},
    {label: 'hub-open missing id on Home', action: 'hub-open', data: {}, home: true, wantStatus: 400},
    {label: 'hub-open unknown board on Home', action: 'hub-open', data: {id: 'no-such-board'}, home: true, wantStatus: 404},
  ];

  for (const tc of pressableFailCases) {
    await rig.page.evaluate(tc.home ? "scene.resetDoor(['claude-code'], true)" : "scene.resetDoor(['claude-code'], false)");
    const payload: Record<string, unknown> = {action: tc.action, ...(tc.data ? {data: tc.data} : {})};
    if (tc.edit) {
      payload.reason = 'No silent ok test.';
      payload.base_revision = await rev();
    }
    const res = await run('act', payload, 'loopback');
    assert.notEqual(res.ok, true, `${tc.label} must not silently return ok:true: ${JSON.stringify(res)}`);
    assert.ok(typeof res.error === 'string' && res.error.length > 0, `${tc.label} must return an error sentence: ${JSON.stringify(res)}`);
    assert.doesNotMatch(res.error, /[가-힣]/, `${tc.label} error must be English: ${res.error}`);
    assert.equal(res.status, tc.wantStatus, `${tc.label}: ${JSON.stringify(res)}`);
  }

  // Controls formerly open by default are now refused 403.
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  for (const name of [
    'frame-preset', 'choose-system', 'proposal-apply', 'proposal-export', 'proposal-accept',
    'brief-preset', 'reference-promote', 'assembly-log', 'assembly-review', 'vault-open',
    'font-install', 'update-install', 'panel-view', 'page-view', 'notice-open', 'set-language',
    'tour-next', 'shelf-remove', 'ws-switch', 'download-bundle', 'insert-root', 'request-focus',
  ]) {
    const res = await run('act', {action: name, data: {}}, 'loopback');
    assert.equal(res.status, 403, `${name} must now be refused 403, got ${JSON.stringify(res)}`);
    assert.equal(oneSentence(String(res.error ?? '')), 1, `${name} refusal must be one sentence: ${res.error}`);
    assert.doesNotMatch(String(res.error ?? ''), /[가-힣]/, `${name} refusal must be English: ${res.error}`);
  }
});
