import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {commandById} from '../src/agent/commands.mjs';
import {keyboardBrowser} from './support/keyboard-browser';

const oneSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;

test('edit.undo and edit.redo declare seq as required string input in the command table', () => {
  for (const id of ['edit.undo', 'edit.redo']) {
    const input = commandById[id].input as {properties?: Record<string, {type?: string}>; required?: string[]};
    assert.equal(input.properties?.seq?.type, 'string', `${id} must declare seq as a string property`);
    assert.ok(input.required?.includes('seq'), `${id} must mark seq as required`);
  }
});

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;

before(async () => {
  rig = await keyboardBrowser();
});

after(async () => {
  await rig?.browser.close();
});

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

const runAgent = <T = Record<string, any>>(kind: string, payload: Record<string, unknown> = {}, surface = 'loopback', caller = 'claude-code') =>
  rig.page.evaluate<T>(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, ${JSON.stringify(caller)}, ${JSON.stringify(surface)})`);

test('an agent undo or redo without a valid change seq is refused with 400 and changes nothing', async () => {
  const before = await runAgent('contract');
  const pageId = before.active_page_id as string;
  const hero = before.pages.find((p: any) => p.page_id === pageId).blocks.find((b: any) => b.kind === 'hero');
  const edited = await runAgent('edit', {blockId: hero.block_id, field: 'title', text: 'Edited once', reason: 'Seed undoable change.', base_revision: before.revision});
  assert.equal(edited.ok, true, JSON.stringify(edited));

  const badUndoCalls: Array<[string, Record<string, unknown>, number]> = [
    ['act', {action: 'undo', reason: 'Missing seq.', base_revision: edited.revision}, 400],
    ['act', {action: 'undo', data: {seq: ''}, reason: 'Empty seq.', base_revision: edited.revision}, 400],
    ['act', {action: 'undo', data: {seq: 'abc'}, reason: 'Non-numeric seq.', base_revision: edited.revision}, 400],
    ['act', {action: 'undo', data: {seq: '0'}, reason: 'Zero seq.', base_revision: edited.revision}, 400],
    ['ui', {action: 'act', name: 'undo', reason: 'UI act missing seq.', base_revision: edited.revision}, 400],
    ['command', {query: 'Undo', reason: 'Palette undo without seq.', base_revision: edited.revision}, 403],
    ['ui', {action: 'command', query: 'Undo', reason: 'UI command undo without seq.', base_revision: edited.revision}, 403],
    ['act', {action: 'redo', reason: 'Missing redo seq.', base_revision: edited.revision}, 400],
    ['ui', {action: 'act', name: 'redo', reason: 'UI act redo missing seq.', base_revision: edited.revision}, 400],
  ];
  for (const [kind, payload, want] of badUndoCalls) {
    const res = await runAgent(kind, payload);
    assert.equal(res.status, want, `${kind} ${JSON.stringify(payload)} -> ${JSON.stringify(res)}`);
    assert.equal(oneSentence(String(res.error ?? '')), 1, `must be one sentence: ${res.error}`);
  }
  // Empty redo stack with a valid seq -> 409, nothing changes.
  const emptyRedo = await runAgent('act', {action: 'redo', data: {seq: String(edited.seq)}, reason: 'Nothing to redo.', base_revision: edited.revision});
  assert.equal(emptyRedo.status, 409, JSON.stringify(emptyRedo));
  assert.equal(oneSentence(String(emptyRedo.error ?? '')), 1, `must be one sentence: ${emptyRedo.error}`);

  const after = await runAgent('contract');
  const heroAfter = after.pages.find((p: any) => p.page_id === pageId).blocks.find((b: any) => b.block_id === hero.block_id);
  assert.equal(heroAfter.title, 'Edited once', 'refused undo/redo calls must not change the board');
  assert.equal(after.seq, edited.seq);

  // Undo once so Redo is enabled in the palette, then confirm command/ui(command) Redo is refused 403.
  const undone = await runAgent('act', {action: 'undo', data: {seq: String(edited.seq)}, reason: 'Undo so redo is enabled.', base_revision: edited.revision});
  assert.equal(undone.ok, true, JSON.stringify(undone));
  for (const [kind, payload] of [
    ['command', {query: 'Redo', reason: 'Palette redo without seq.', base_revision: undone.revision}],
    ['ui', {action: 'command', query: 'Redo', reason: 'UI palette redo without seq.', base_revision: undone.revision}],
  ] as Array<[string, Record<string, unknown>]>) {
    const res = await runAgent(kind, payload);
    assert.equal(res.status, 403, `${kind} ${JSON.stringify(payload)} -> ${JSON.stringify(res)}`);
    assert.equal(oneSentence(String(res.error ?? '')), 1, `must be one sentence: ${res.error}`);
  }
});

test('an agent undo names its own change: a page the person went to since is no step of its own, one they changed since is refused 409, and the matching seq undoes and redoes the exact change', async () => {
  const initial = await runAgent('contract');
  const p1 = initial.pages[0].page_id as string;
  const p2 = initial.pages[1].page_id as string;
  const hero = initial.pages[0].blocks.find((b: any) => b.kind === 'hero');
  const origTitle = hero.title as string;

  // 1. Agent edits hero title on p1 -> gets seq S and revision R.
  const edited = await runAgent('edit', {blockId: hero.block_id, field: 'title', text: 'Agent M2 title', reason: 'Update hero title.', base_revision: initial.revision});
  assert.equal(edited.ok, true, JSON.stringify(edited));
  const agentSeq = edited.seq as number;
  const agentRev = edited.revision as string;

  // 2. Person clicks p2 tab: looking is no change, so nothing is recorded; then they change the board, on top of the agent's.
  await rig.page.locator(`[data-action="page"][data-id="${p2}"]`).first().click();
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const afterSwitch = await runAgent('contract');
  assert.equal(afterSwitch.active_page_id, p2, 'person switched to p2');
  assert.equal(afterSwitch.revision, agentRev, 'page switch did not move agent revision');
  assert.equal(afterSwitch.seq, agentSeq, 'page switch recorded nothing');
  await rig.page.evaluate("scene.attempt('edit.brief',false)");
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const changed = await runAgent('contract');

  // 3. Agent sends act undo naming its own change seq with revision R -> must be 409, leaving p2 active and edit intact.
  const refused = await runAgent('act', {action: 'undo', data: {seq: String(agentSeq)}, reason: 'Take back my title edit.', base_revision: changed.revision});
  assert.equal(refused.status, 409, `expected 409 when another step is on top, got ${JSON.stringify(refused)}`);
  assert.equal(oneSentence(String(refused.error ?? '')), 1, `must be one sentence: ${refused.error}`);
  const afterRefusal = await runAgent('contract');
  assert.equal(afterRefusal.active_page_id, p2, 'the person stays where they were');
  assert.equal(afterRefusal.pages[0].blocks.find((b: any) => b.block_id === hero.block_id).title, 'Agent M2 title');
  assert.equal(afterRefusal.seq, changed.seq);

  // 4. Person presses ⌘Z to undo their own change -> now agentSeq is back on top of the undo stack.
  await rig.page.keyboard.press('Meta+z');
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const taken = await runAgent('contract');
  assert.equal(taken.active_page_id, p2, 'and it does not take them back to the page they came from');

  // 5. Agent undoes its own change by naming agentSeq -> succeeds and reverts hero title.
  const undone = await runAgent('act', {action: 'undo', data: {seq: String(agentSeq)}, reason: 'Undo my title edit.', base_revision: taken.revision});
  assert.equal(undone.ok, true, JSON.stringify(undone));
  const afterUndo = await runAgent('contract');
  assert.equal(afterUndo.pages[0].blocks.find((b: any) => b.block_id === hero.block_id).title, origTitle, 'undo actually reverted hero title');

  // 6. Redo with a non-top seq -> 409, nothing changes.
  const badRedo = await runAgent('act', {action: 'redo', data: {seq: String(agentSeq + 99)}, reason: 'Wrong redo seq.', base_revision: afterUndo.revision});
  assert.equal(badRedo.status, 409, JSON.stringify(badRedo));
  assert.equal(oneSentence(String(badRedo.error ?? '')), 1, `must be one sentence: ${badRedo.error}`);
  assert.equal((await runAgent('contract')).pages[0].blocks.find((b: any) => b.block_id === hero.block_id).title, origTitle);

  // 7. Redo naming agentSeq -> succeeds and restores the agent edit.
  const redone = await runAgent('act', {action: 'redo', data: {seq: String(agentSeq)}, reason: 'Redo my title edit.', base_revision: afterUndo.revision});
  assert.equal(redone.ok, true, JSON.stringify(redone));
  assert.equal((await runAgent('contract')).pages[0].blocks.find((b: any) => b.block_id === hero.block_id).title, 'Agent M2 title', 'redo actually restored hero title');
});

test('naming the seq of a choice of the person on agent undo or redo is still refused 403 (HumanOnlyStep)', async () => {
  await rig.page.evaluate('scene.chooseControl()');
  await rig.page.locator('#test-choose').click();
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const chosenState = await runAgent('state');
  assert.equal(chosenState.state.choice, 'chosen');
  const chooseSeq = chosenState.seq as number;

  // Agent tries to undo the choice by naming its exact seq -> 403.
  const undoRefused = await runAgent('act', {action: 'undo', data: {seq: String(chooseSeq)}, reason: 'Try undo the choice.', base_revision: chosenState.revision});
  assert.equal(undoRefused.status, 403, JSON.stringify(undoRefused));
  assert.match(String(undoRefused.error ?? ''), /person's decision/i);
  assert.equal((await runAgent('state')).state.choice, 'chosen');

  // Person undoes the choice with ⌘Z -> now chooseSeq is on top of redo stack.
  await rig.page.keyboard.press('Meta+z');
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const openState = await runAgent('state');
  assert.equal(openState.state.choice, 'none');

  // Agent tries to redo the choice by naming chooseSeq -> 403.
  const redoRefused = await runAgent('act', {action: 'redo', data: {seq: String(chooseSeq)}, reason: 'Try redo the choice.', base_revision: openState.revision});
  assert.equal(redoRefused.status, 403, JSON.stringify(redoRefused));
  assert.match(String(redoRefused.error ?? ''), /person's decision/i);
  assert.equal((await runAgent('state')).state.choice, 'none');
});
