/**
 * A person and a connected agent on one board, end to end: the agent asks, the person allows it by name, both edit side by
 * side, each change is recorded under who made it with the reason given, and the person's disconnect ends the agent's editing.
 *
 *   node scripts/verify-computer-use.mjs
 */
import assert from 'node:assert/strict';
import {openApp, runChecks, sleep, waitFor} from './lib/headless.mjs';

/** The agent's five calls, by name. HERO_ID, PAGE_ID and REV_ID stand for what the board has when each is sent. */
const calls = [
  {route: 'apply', payload: {page_id: 'PAGE_ID', ops: [{op: 'add', component_kind: 'features'}], reason: 'Show what makes the collection distinct.', base_revision: 'REV_ID'}},
  {route: 'apply', payload: {page_id: 'PAGE_ID', ops: [{op: 'add', component_kind: 'cta'}], reason: 'Give the visitor a next step.', base_revision: 'REV_ID'}},
  {route: 'act', payload: {action: 'select', data: {id: 'HERO_ID'}}},
  {route: 'apply', payload: {page_id: 'PAGE_ID', ops: [{op: 'update', block_id: 'HERO_ID', fields: {eyebrow: 'A NEW PERSPECTIVE ON LIGHT'}}], reason: 'Say what the lamps are for.', base_revision: 'REV_ID'}},
  {route: 'act', payload: {action: 'zoom-fit'}},
];

const {agent, evaluate, personPresses, presses, send, close, openSectionBoard, chooseView} =
  await openApp({port: 4186, cdp: 9337, profile: '/tmp/aphrodite-demo-profile'});
const checks = [];
const check = (name, fn) => checks.push([name, fn]);
const blocks = () => evaluate(`document.querySelectorAll('#design-canvas [data-block-id]').length`);
const run = (route, payload) => agent(route, payload, 'astra');
async function pressControl(selector) {
  const p = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent', {type,...p,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
  await sleep(200);
}

check('the person opens a board of sections and allows Astra’s request', async () => {
  await openSectionBoard();
  assert.equal(await evaluate(`document.querySelector('#app').dataset.screen`), 'editor');
  assert.equal((await run('connect', {})).status, 'asked');
  await pressControl('#modal-root [data-action="ask-allow"]');
  assert.equal((await run('state')).state.writes, 'on');
});

check('the conversation panel names the allowed agent', async () => {
  await chooseView('chat');
  assert.match(await evaluate(`document.querySelector('.ui-frame-chat-agent').textContent`), /astra/i);
});

check('the person can edit while Astra is connected', async () => {
  const before = await blocks(), seq = (await run('state')).seq;
  await personPresses('select', {id: await evaluate(`document.querySelector('#design-canvas [data-block-id]').dataset.blockId`)});
  await personPresses('duplicate-block');
  assert.equal(await blocks(), before + 1);
  assert.equal((await run('changes', {since:seq})).changes[0].author.kind, 'person');
  await sleep(5_300);
});

for (const {route, payload} of calls) {
  check(`the agent's ${route} call lands: ${payload.reason ?? payload.action}`, async () => {
    if (payload.data?.id === 'HERO_ID' || payload.page_id === 'PAGE_ID' || payload.ops?.some(op => op.block_id === 'HERO_ID')) {
      const contract = await run('contract');
      const heroId = contract.pages.find(p => p.active).blocks.find(b => b.kind === 'hero').block_id;
      if (payload.data?.id === 'HERO_ID') payload.data.id = heroId;
      if (payload.page_id === 'PAGE_ID') payload.page_id = contract.active_page_id;
      for (const op of payload.ops ?? []) if (op.block_id === 'HERO_ID') op.block_id = heroId;
    }
    const before = await run('state');
    if (payload.base_revision === 'REV_ID') payload.base_revision = before.revision;
    const reply = await run(route, payload);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    if (payload.reason) {
      const {changes} = await run('changes', {since:before.seq});
      assert.equal(changes.length, 1);
      assert.equal(changes[0].author.name, 'astra');
      assert.equal(changes[0].reason, payload.reason);
    } else if (payload.action === 'select') assert.equal((await run('contract')).selection.block_id, payload.data.id);
  });
}

check('disconnecting ends Astra’s editing permission', async () => {
  // The panel's own control, pressed by the keyboard: it opens the connection window, and its switch closes the door.
  await chooseView('chat');
  await evaluate(`document.querySelector('.ui-frame-chat-agent [data-action="agent-connect"]').focus()`);
  await presses('Enter');
  await waitFor(() => evaluate(`!!document.querySelector('#modal-root [data-action="agent-connect-toggle"]')`), 'the connection window', 20);
  await evaluate(`document.querySelector('#modal-root [data-action="agent-connect-toggle"]').focus()`);
  await presses('Enter');
  await sleep(300);
  assert.equal((await run('state')).state.writes, 'off');
  const denied = await run('act', {action:'add',data:{kind:'cta'},reason:'Test disconnect',base_revision:'stale'});
  assert.equal(denied.status, 423, denied.error);
  assert.match(denied.error, /writing is off/);
  assert.equal(await evaluate(`document.querySelector('.ui-frame-chat-agent .status-dot') === null`), true, 'and the panel no longer says it is connected');
});

await runChecks(checks, close);
