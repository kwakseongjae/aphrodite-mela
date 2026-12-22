/**
 * Stage 2 gate: the semantic surface, against a running app.
 *
 * Reads the design contract, changes a page with one batched call, and checks the two properties the
 * whole tool surface rests on — that a batch lands as a single undo step, and that a batch with a bad
 * operation in it lands nothing at all.
 *
 *   node scripts/verify-agent-tools.mjs
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {openApp, runChecks, sleep} from './lib/headless.mjs';

const {agent, personPresses: pressDoor, personSubmits, presses, evaluate, send, close, openNewBoard} = await openApp({port: 4184, cdp: 9335, profile: '/tmp/aphrodite-tools-profile'});
const checks = [];
const check = (name, fn) => checks.push([name, fn]);
const blockCount = () => evaluate(`document.querySelectorAll('#design-canvas [data-block-id]').length`);

check('a new board opens and the door is opened by the person', async () => {
  await openNewBoard('Harness');
  assert.equal(await evaluate(`document.querySelector('#app').dataset.screen`), 'editor', 'the editor is open');
  await pressDoor('agent-connect-toggle');
  await sleep(250);
  assert.equal((await agent('state')).state.writes, 'on');
  // Flipping the switch leaves its dialog open, as it does for a person; they close it to carry on.
  await presses('Escape');
  await sleep(250);
  assert.equal(await evaluate(`document.querySelector('#modal-root').children.length`), 0, 'no dialog is in the way');
});

check('the contract describes the project in design words', async () => {
  const contract = await agent('contract');
  assert.equal(contract.schema, 'aphrodite.contract/1');
  assert.ok(contract.project.project_id, 'the project has an id');
  assert.ok(Array.isArray(contract.pages) && contract.pages.length >= 1);
  assert.ok(contract.pages[0].frame.preset, 'a page is a frame with a preset');
  assert.equal(typeof contract.pages[0].block_count, 'number');
});

check('the tokens name the variables the page is painted with', async () => {
  const tokens = await agent('tokens');
  assert.equal(tokens.schema, 'aphrodite.tokens/1');
  assert.ok(tokens.tokens['--brand'], 'the brand token is there');
  assert.match(tokens.usage, /var\(--brand\)/);
});

check('the vocabulary lists the kinds an agent may add', async () => {
  const vocabulary = await agent('components');
  const hero = vocabulary.components.find(c => c.component_kind === 'hero');
  assert.ok(hero, 'hero is in the catalogue');
  assert.ok(hero.variants.includes('stacked'));
});

/** Every batch carries a reason now; it is shown to the person beside the change. */
const WHY = 'verify-agent-tools: checking the batch edit path.';
const rev = async () => (await agent('changes', {limit: 1})).revision;
const activePage = async () => (await agent('contract')).pages.find(p => p.active).page_id;

let beforeCount = 0;
check('one call adds three components', async () => {
  beforeCount = await blockCount();
  const result = await agent('apply', {reason: WHY, base_revision: await rev(), page_id: await activePage(), ops: [
    {op: 'add', component_kind: 'hero', variant: 'stacked', content: {title: '빛으로 완성하는 공간'}},
    {op: 'add', component_kind: 'features'},
    {op: 'add', component_kind: 'cta', content: {label: '자세히 보기'}},
  ]});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.applied, 3);
  assert.equal(await blockCount(), beforeCount + 3, 'three more components are on the canvas');
});

check('the receipt says what changed', async () => {
  const contract = await agent('contract');
  assert.ok(contract.active_page_id && contract.selection?.block_id, 'the contract names the open page and selected block');
  const literal = await agent('apply', {reason: WHY, base_revision: await rev(), page_id: contract.active_page_id, ops: [{op: 'update', block_id: 'selection', fields: {label: '지금 보기'}}]});
  assert.equal(literal.status, 400, JSON.stringify(literal));
  assert.match(literal.error ?? '', /selection/);
  const result = await agent('apply', {reason: WHY, base_revision: await rev(), page_id: contract.active_page_id, ops: [{op: 'update', block_id: contract.selection.block_id, fields: {label: '지금 보기'}}]});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.receipt, 'a receipt came back');
  assert.equal(result.receipt.changedNodes.length, 1, 'exactly one component changed');
  assert.ok(result.receipt.savedRevision, 'the receipt carries the new revision');
});

check('a batch without a reason is refused and nothing lands', async () => {
  const before = await blockCount();
  const result = await agent('apply', {base_revision: await rev(), page_id: await activePage(), ops: [{op: 'add', component_kind: 'cta'}]});
  assert.match(result.error ?? '', /reason/, JSON.stringify(result));
  assert.equal(await blockCount(), before);
});

check('the ledger names the agent and keeps its reason', async () => {
  const result = await agent('changes', {});
  assert.equal(result.ok, true, JSON.stringify(result));
  const last = result.changes.at(-1);
  assert.equal(last.author.kind, 'agent');
  assert.equal(last.reason, WHY);
  assert.equal(last.revision, result.revision, 'the newest change produced the revision on screen');
});

check('the batch is one undo step, not three', async () => {
  const before = await blockCount();
  await presses('z', 4); // ⌘Z
  await sleep(250);
  const afterOne = await blockCount();
  assert.equal(afterOne, before, 'the first undo takes back the single-op call');
  await presses('z', 4);
  await sleep(250);
  assert.equal(await blockCount(), beforeCount, 'the second undo takes back all three at once');
});

check('the undo just pressed was a person, so the screen is theirs for a moment', async () => {
  const refused = await agent('apply', {reason: WHY, base_revision: await rev(), page_id: await activePage(), ops: [{op: 'add', component_kind: 'hero'}]});
  assert.equal(refused.status, 409, JSON.stringify(refused));
  assert.match(refused.error, /the person is using the screen/);
  await sleep(5_200); // their hold expires in five seconds; the rest of the run needs the lease back
});

check('a batch with a bad operation changes nothing at all', async () => {
  const before = await blockCount();
  const result = await agent('apply', {reason: WHY, base_revision: await rev(), page_id: await activePage(), ops: [
    {op: 'add', component_kind: 'hero'},
    {op: 'add', component_kind: 'testimonial'},
    {op: 'delete', block_id: 'no-such-block'},
  ]});
  assert.ok(result.error, 'the call was refused');
  assert.equal(result.applied, 0);
  assert.equal(result.failed_at, 2, 'it says which operation failed');
  assert.equal(await blockCount(), before, 'the two good operations did not land either');
});

check('an unknown component kind is refused with the real ones listed', async () => {
  const result = await agent('apply', {reason: WHY, base_revision: await rev(), page_id: await activePage(), ops: [{op: 'add', component_kind: 'hero-large'}]});
  assert.match(result.error, /unknown ops\[0\]\.component_kind "hero-large"/);
  assert.match(result.error, /Closest match: "hero"/);
});

const choice = () => evaluate(`document.querySelector('#app').dataset.choice`);
const CHOSEN = '<p>As it was chosen</p>', OTHER = '<p>The other page</p>', hash = text => createHash('sha256').update(text).digest('hex');
let chosenPage = '';
check('an agent cannot put the choice back with redo, nor take it away with undo', async () => {
  const made = await agent('apply', {reason: WHY, base_revision: await rev(), ops: [{op: 'html_page', name: 'To choose', html: CHOSEN}, {op: 'html_page', name: 'Beside it', html: OTHER}]});
  assert.ok(made.ok, JSON.stringify(made).slice(0, 300));
  chosenPage = made.created_pages[0].page_id;
  const other = made.created_pages[1].page_id, board = (await agent('contract')).project.project_id;
  // What a screen showed of an html page is the hash of its html (src/choice/choice.ts printOf).
  await pressDoor('choice-make', {board, page: chosenPage, compared: `${chosenPage} ${other}`, shown: JSON.stringify({[chosenPage]: hash(CHOSEN), [other]: hash(OTHER)})});
  await sleep(250);
  assert.equal(await choice(), 'chosen', 'the person chose');
  const chooseSeq = String((await agent('state')).seq);
  await presses('z', 4);
  await sleep(250);
  assert.equal(await choice(), 'none', 'and took it back with ⌘Z');
  await sleep(5_200);
  const r0 = await rev();
  for (const [kind, payload] of [['act', {action: 'redo', data: {seq: chooseSeq}, reason: WHY, base_revision: r0}], ['ui', {action: 'act', name: 'redo', data: {seq: chooseSeq}, reason: WHY, base_revision: r0}]]) {
    const refused = await agent(kind, payload);
    assert.equal(refused.status, 403, `${kind}: ${JSON.stringify(refused)}`);
    assert.match(refused.error, /person's decision/);
    assert.equal(await choice(), 'none', `${kind} chose nothing`);
  }
  for (const [kind, payload] of [['command', {query: 'Redo', reason: WHY, base_revision: r0}], ['ui', {action: 'command', query: 'Redo', reason: WHY, base_revision: r0}]]) {
    const refused = await agent(kind, payload);
    assert.equal(refused.status, 403, `palette Redo is refused 403: ${JSON.stringify(refused)}`);
    assert.equal(await choice(), 'none');
  }
  await presses('z', 4 | 8);
  await sleep(250);
  assert.equal(await choice(), 'chosen', "the person's own ⌘⇧Z puts it back");
  await sleep(5_200);
  const undone = await agent('act', {action: 'undo', data: {seq: chooseSeq}, reason: WHY, base_revision: await rev()});
  assert.equal(undone.status, 403, JSON.stringify(undone));
  assert.equal(await choice(), 'chosen');
});


/* 0.3-CH: a patch that puts the chosen page back after a change leaves it needing the person's look. */
check('an agent that puts the chosen page back after a change does not settle it', async () => {
  assert.equal(await choice(), 'chosen', 'the person chose it above');
  for (const value of ['<p>A page the agent tried</p>', CHOSEN]) {
    const r = await agent('apply', {reason: WHY, base_revision: await rev(), patch: [{op: 'set', on: 'page', page_id: chosenPage, field: 'html', value}]});
    assert.ok(r.ok, JSON.stringify(r).slice(0, 300));
    assert.equal(await choice(), 'needs_look', `after the page became ${JSON.stringify(value)}`);
  }
  assert.equal((await agent('contract')).choice.status, 'needs_look');
});

/* 0.3-R ②: the revision binds the board and its frames as well as the design. */
const library = () => evaluate(`JSON.parse(localStorage.getItem('aphrodite-project-library-v1')).entries.map(e => ({id: e.project.id, name: e.project.name}))`);
check('a revision read on one board is refused on a copy with the same design (409, nothing changes)', async () => {
  const a = await agent('contract');
  const id = a.project.project_id, name = a.project.name, revision = a.revision;
  await pressDoor('home');
  await sleep(400);
  await pressDoor('hub-duplicate', {id});
  await sleep(300);
  const copy = (await library()).find(e => e.id !== id && e.name === `${name} copy`);
  assert.ok(copy, 'the person duplicated it');
  await pressDoor('hub-rename', {id: copy.id});
  await sleep(250);
  assert.equal(await personSubmits('#hub-rename-form', {name}), true);
  await sleep(300);
  await pressDoor('hub-open', {id: copy.id});
  await sleep(500);
  const b = await agent('contract');
  assert.equal(b.project.project_id, copy.id, 'the copy is open');
  assert.deepEqual([b.project.name, b.pages.map(p => p.page_id)], [name, a.pages.map(p => p.page_id)], 'with the same name and the same pages');
  await sleep(5_200);
  const {seq} = await agent('changes', {limit: 1});
  const refused = await agent('apply', {reason: WHY, base_revision: revision, patch: [{op: 'set', on: 'project', field: 'brief', value: 'Meant for the other board'}]});
  assert.equal(refused.status, 409, JSON.stringify(refused).slice(0, 300));
  assert.equal((await agent('changes', {limit: 1})).seq, seq, 'nothing changed');
  assert.notEqual((await agent('contract', {format: 'detailed'})).project.brief, 'Meant for the other board');
  // The copy starts a history of its own, so A's revision is not in it: the 409 says so and lists no change.
  assert.match(refused.error, /is not one of this board's/);
  assert.deepEqual(refused.changes, []);
  const unknown = await agent('changes', {since: 'r2:0:0:0'});
  assert.deepEqual([unknown.unknown_since, unknown.changes.length], [true, 0], 'a revision no history here holds is said to be unknown, with no changes');
});

check('a revision read before the person resized a frame is refused (409, nothing changes)', async () => {
  const {revision} = await agent('contract');
  // The frame's size menu, with the person's own mouse; a window wide enough for the menu to open on screen.
  await send('Emulation.setDeviceMetricsOverride', {width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false});
  await sleep(300);
  const mouse = async selector => {
    const p = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({block: 'center', inline: 'center'}); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; return el.contains(document.elementFromPoint(x, y)) ? {x, y} : null; })()`);
    assert.ok(p, `${selector} is on screen and nothing covers it`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', {type, x: p.x, y: p.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1});
    await sleep(300);
  };
  // 0.3-N5: the page's size beside its name opens the page width menu.
  await mouse('.space-frame.active .ui-frame-size[data-pop="frame-width"]');
  await mouse('.ui-pop[data-pop-menu="frame-width"] [data-preset="mobile"]');
  await send('Emulation.clearDeviceMetricsOverride');
  const after = await agent('contract');
  assert.equal(after.pages[0].frame.preset, 'mobile', 'the person resized the frame');
  assert.notEqual(after.revision, revision);
  await sleep(5_200);
  const {seq} = await agent('changes', {limit: 1});
  const page_id = after.pages[0].page_id;
  const refused = await agent('apply', {reason: WHY, base_revision: revision, page_id, ops: [{op: 'frame', preset: 'desktop'}]});
  assert.equal(refused.status, 409, JSON.stringify(refused).slice(0, 300));
  assert.equal((await agent('changes', {limit: 1})).seq, seq, 'nothing changed');
  assert.equal((await agent('contract')).pages[0].frame.preset, 'mobile');
  const sent = await agent('apply', {reason: WHY, base_revision: refused.revision, page_id, ops: [{op: 'frame', preset: 'desktop'}]});
  assert.ok(sent.ok, `sent again with the revision the 409 gave, it lands: ${JSON.stringify(sent).slice(0, 300)}`);
  assert.equal(sent.receipt.savedRevision, sent.revision, 'the receipt and the reply name the same revision');
  const last = (await agent('changes', {since: sent.seq - 1})).changes.at(-1);
  assert.equal(last.revision, sent.revision, 'and so does the ledger');
});

/* 0.3-R fix 1 #12: an edit and a system change written against the revision read before the person typed are refused,
   and change nothing: the person's words are saved first, as their own change, and the revision then is not the one read.
   Each call meets words of its own not yet saved (fix 2 #12), so taking out either late check fails this. */
check('edit and system sent with the revision read before the person typed are refused with a 409, and the board keeps what they typed', async () => {
  await send('Emulation.clearDeviceMetricsOverride');
  await sleep(5_200);
  const added = await agent('apply', {reason: WHY, base_revision: await rev(), page_id: await activePage(), ops: [{op: 'add', component_kind: 'hero'}]});
  assert.ok(added.ok, JSON.stringify(added).slice(0, 200));
  const block = added.receipt.changedNodes[0]?.id;
  assert.ok(block, 'a block to edit');
  const system = (await agent('contract')).system.id;
  // Each call starts from its own revision and words typed after it and not yet saved (0.3-R fix 2 #12): the one before it
  // has saved the earlier words, so only the check made after the commit can refuse each.
  for (const [kind, payload, words] of [['edit', {reason: WHY, blockId: block, field: 'title', text: 'Agent title'}, ' typed'], ['system', {reason: WHY, id: system === 'toss' ? 'mono' : 'toss'}, ' again']]) {
    await pressDoor('select', {id: block});
    await sleep(300);
    const {revision} = await agent('changes', {limit: 1});
    assert.equal(await evaluate(`(() => { const t = document.querySelector('[data-field="title"]'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); return document.activeElement === t; })()`), true);
    await send('Input.insertText', {text: words});
    await sleep(5_200);
    const r = await agent(kind, {...payload, base_revision: revision});
    assert.equal(r.status, 409, `${kind}: ${JSON.stringify(r).slice(0, 200)}`);
  }
  const after = await agent('contract');
  assert.equal(after.system.id, system, 'the system is as it was');
  assert.match(await evaluate(`document.querySelector('[data-block-id="${block}"]')?.textContent ?? ''`), /typed again/, 'and the title is what the person typed');
});

/* 0.3-R ③: the desktop cannot save half of a surrogate pair on its own, and a refused write holds up every write after it. */
check('an agent\'s text holding half of a surrogate pair is refused on its value, wherever it is, and nothing changes', async () => {
  const {seq, revision: r1} = await agent('changes', {limit: 1});
  const pid = await activePage();
  for (const [kind, payload] of [
    ['apply', {reason: WHY, base_revision: r1, patch: [{op: 'set', on: 'project', field: 'brief', value: 'a \ud800 b'}]}],
    ['apply', {reason: 'Why \udc00', base_revision: r1, page_id: pid, ops: [{op: 'add', component_kind: 'hero'}]}],
    ['edit', {reason: WHY, base_revision: r1, blockId: 'block-1', field: 'title', text: 'x\ud83d'}],
    ['system', {reason: WHY, base_revision: r1, tokens: {accent: '#123456'}, name: 'Half \ud800'}],
  ]) {
    const r = await agent(kind, payload);
    assert.equal(r.status, 400, `${kind}: ${JSON.stringify(r).slice(0, 200)}`);
    assert.match(r.error, /half of a surrogate pair/);
  }
  assert.equal((await agent('changes', {limit: 1})).seq, seq, 'nothing changed');
});

/* 0.3-N1c: the three named ops end to end, by id: a component copied, a page copied, then that copy deleted. One change each,
   the agent's, and the page open stays open. */
check('duplicate, duplicate_page and delete_page land by id as one change each, and the page open stays open', async () => {
  const contract = await agent('contract');
  const open = contract.active_page_id;
  const page = contract.pages.find(p => p.page_id === open && !p.kind && p.blocks.length) ?? contract.pages.find(p => !p.kind && p.blocks.length);
  assert.ok(page, 'a section page with a component to copy');
  const seq = async () => (await agent('changes', {limit: 1})).seq;
  const start = await seq();
  const copied = await agent('apply', {reason: WHY, base_revision: await rev(), page_id: page.page_id, ops: [{op: 'duplicate', block_id: page.blocks[0].block_id}]});
  assert.equal(copied.ok, true, JSON.stringify(copied));
  assert.equal(copied.duplicated_blocks?.[0]?.from_block_id, page.blocks[0].block_id, 'the reply names the copy');
  assert.equal((await agent('contract')).active_page_id, open, 'copying a component does not move the open page');
  const made = await agent('apply', {reason: WHY, base_revision: await rev(), ops: [{op: 'duplicate_page', page_id: page.page_id}]});
  assert.equal(made.ok, true, JSON.stringify(made));
  const copy = made.created_pages[0].page_id;
  assert.equal((await agent('contract')).active_page_id, open, 'copying a page does not open the copy');
  const gone = await agent('apply', {reason: WHY, base_revision: await rev(), ops: [{op: 'delete_page', page_id: copy}]});
  assert.equal(gone.ok, true, JSON.stringify(gone));
  assert.equal(await seq(), start + 3, 'one change each');
  const after = await agent('contract');
  assert.equal(after.active_page_id, open, 'the page open stays open');
  assert.equal(after.pages.some(p => p.page_id === copy), false, 'the copy is gone');
  const last = (await agent('changes', {since: start})).changes.at(-1);
  assert.equal(last.author.kind, 'agent');
  assert.equal(last.reason, WHY);
});

check('reading needs no door, writing does', async () => {
  await pressDoor('agent-disconnect');
  await sleep(200);
  const contract = await agent('contract');
  assert.equal(contract.schema, 'aphrodite.contract/1', 'the contract still reads');
  const refused = await agent('apply', {reason: WHY, base_revision: contract.revision, page_id: contract.pages.find(p => p.active).page_id, ops: [{op: 'add', component_kind: 'hero'}]});
  assert.equal(refused.status, 423, JSON.stringify(refused));
});

await runChecks(checks, close);
