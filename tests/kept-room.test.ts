/**
 * Whose save may let the pages kept with a choice go (0.3-CH fix 2): the person's own hand, who is told once and gets them
 * back by undoing; never an agent, by any command there is, and never a save nobody asked for.
 */
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {commands} from '../src/agent/commands.mjs';
import {keyboardBrowser} from './support/keyboard-browser';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.close(); });
const KEY = 'aphrodite-project-library-v1', LIMIT = 5_000_000;
/** The editor on '연 보드', in a store with `left` characters to go; on '다른 보드' the person has chosen twice, each time over a long page since deleted. */
async function full(left: number, long = 150_000) {
  const {page, close} = await rig.openPage();
  page.setDefaultTimeout(10_000);
  await page.addInitScript('globalThis.__name = f => f;'); // what the test runner's compiler wraps functions in
  await page.goto('http://localhost/'); await page.evaluate(() => { localStorage.setItem('aphrodite-ui-language', 'ko'); }); await page.goto('http://localhost/');
  const scene = <T = unknown>(code: string) => page.evaluate(`scene.${code}`) as Promise<T>;
  const agent = (kind: string, payload: unknown = {}) => page.evaluate(([k, p]) => ((window as any).scene.idle(), window as any).aphroditeAgent.run(k, p, 'claude-code', 'loopback'), [kind, payload] as const) as Promise<Record<string, any>>;
  const press = async (data: Record<string, string>) => { await page.evaluate(d => (window as any).scene.control(d), data); await page.mouse.click(20, 20); await page.evaluate(() => { document.querySelector('#test-control')?.remove(); return new Promise(r => setTimeout(r, 40)); }); };
  await scene("board('다른 보드')"); await scene("freePages(['가','나'])"); await scene('edit()'); await scene('mark()');
  const other = (await scene<any>('entry()')).project.id as string;
  for (const [chosen, word] of [['free-0', 'E'], ['free-1', 'S']]) {
    const over = chosen === 'free-0' ? 'free-1' : 'free-0';
    assert.ok((await agent('apply', {reason: 'Long.', base_revision: (await agent('state')).revision, ops: [{op: 'html_set', page_id: over, html: '<p>' + word.repeat(long) + '</p>'}, {op: 'html_set', page_id: chosen, html: '<p>short ' + word + '</p>'}]})).ok);
    await press({action: 'choice-make', board: other, page: chosen, shown: await scene<string>('shown()')});
  }
  assert.ok((await agent('apply', {reason: 'Short.', base_revision: (await agent('state')).revision, ops: ['free-0', 'free-1'].map(page_id => ({op: 'html_set', page_id, html: '<p>x</p>'}))})).ok);
  await scene('home()');
  await scene("board('연 보드')"); await scene('edit()'); assert.equal(await scene('seed()'), 'true');
  const open = (await scene<any>('entry()')).project.id as string;
  await scene('home()');
  await page.evaluate(([key, other, open, limit, left]) => {
    const lib = JSON.parse(localStorage.getItem(key as string)!), entry = (id: unknown) => lib.entries.find((e: any) => e.project.id === id);
    delete entry(other).project.ledger; entry(other).project.name = '다른 보드'; entry(open).project.name = '연 보드'; delete entry(open).project.ledger;
    const filler = JSON.parse(JSON.stringify(entry(open))); filler.project.id = 'filler'; filler.project.name = '채움'; filler.project.pages = [0, 1, 2].map(i => ({id: 'f' + i, name: 'F', kind: 'html', blocks: [], html: ''})); filler.project.activePageId = 'f0'; delete filler.project.starter; delete filler.project.space;
    lib.entries.push(filler);
    let room = (limit as number) - (left as number) - JSON.stringify(lib).length;
    for (const p of filler.project.pages) { const n = Math.min(1_900_000, room); p.html = 'z'.repeat(n); room -= n; }
    lib.entries.sort((a: any, b: any) => Number(b.project.id === open) - Number(a.project.id === open));
    localStorage.setItem(key as string, JSON.stringify(lib));
  }, [KEY, other, open, LIMIT, left] as const);
  await page.goto('http://localhost/'); await scene('board()'); await scene('mark()');
  assert.equal((await scene<any>('entry()')).project.id, open);
  const stored = () => page.evaluate(k => ({length: localStorage.getItem(k)!.length, entries: JSON.parse(localStorage.getItem(k)!).entries as any[]}), KEY);
  /** What the other board keeps: the pages of its standing choice, and of the one before. */
  const kept = async (p?: any) => { p ??= (await stored()).entries.find(e => e.project.id === other).project; const has = (c: any) => c.over.every((k: any) => !k.left && p.kept?.[k.print] !== undefined); return {standing: has(p.choices.standing), earlier: has(p.choices.earlier[0])}; };
  return {page, close, scene, agent, press, stored, kept, other, open};
}
type Full = Awaited<ReturnType<typeof full>>;
const BOTH = {standing: true, earlier: true};

/** Every command an agent has that writes, and one call of it that makes the library longer, or as long as it can. */
const doors: Record<string, (d: Full, n: number) => Promise<Record<string, any>>> = {
  'edit.apply': async (d, n) => d.agent('apply', {reason: 'More.', base_revision: (await d.agent('state')).revision, ops: [{op: 'html_page', name: 'L' + n, html: '<p>' + 'l'.repeat(180_000) + '</p>'}]}),
  'edit.system': async (d, n) => d.agent('system', {reason: 'More.', base_revision: (await d.agent('state')).revision, name: 'S' + n, markdown: 'primary: #12345' + n % 10 + '\n' + 'm'.repeat(180_000 + n)}),
  'edit.text': async (d, n) => d.agent('edit', {reason: 'More.', base_revision: (await d.agent('state')).revision, blockId: 'b1', field: 'text', text: 't'.repeat(19_000 + n)}),
  'edit.project-rename': async (d, n) => { await d.agent('rename', {reason: 'More.', base_revision: (await d.agent('find', {scope: 'boards', query: '채움'})).matches[0].revision, project_id: 'filler', name: '채움' + 'n'.repeat(60 + n)}); return d.agent('rename', {reason: 'More.', base_revision: (await d.agent('state')).revision, name: 'n'.repeat(60 + n)}); },
  'outside.project-new': (d, n) => d.agent('board', {name: 'B'.repeat(80) + n}),
  'outside.project-archive': d => d.agent('archive', {project_id: 'filler'}),
  'outside.project-restore': d => d.agent('restore', {project_id: 'filler'}),
  'screen.act': async d => { const s = await d.agent('state'); return d.agent('act', {action: 'undo', data: {seq: String(s.seq)}, reason: 'Back.', base_revision: s.revision}); },
  'screen.ui': async d => { const s = await d.agent('state'); return d.agent('ui', {action: 'act', name: 'redo', data: {seq: String(s.seq - 1)}, reason: 'Forth.', base_revision: s.revision}); },
};
/** Those that write outside the library, and the one that never runs. */
const ELSEWHERE = ['screen.command', 'outside.image-import', 'outside.image-delete', 'outside.keep', 'outside.unkeep', 'outside.export-files'];

test('no command an agent has lets a kept page go, however full the store: refused or saved, and what was refused left no trace', async () => {
  assert.deepEqual(commands.filter(r => r.route && (r.grade === 'edit' || r.grade === 'outside')).map(r => r.id).sort(), [...Object.keys(doors), ...ELSEWHERE].sort(), 'a new way for an agent to write is walked here too');
  for (const left of [8_000, 1_300_000]) for (const [row, go] of Object.entries(doors)) {
    const d = await full(left);
    try {
      assert.equal(await d.scene('grow(10)'), 'true', 'a change to step');
      let refusals = 0;
      for (let n = 0; n < 6; n++) {
        const was = JSON.stringify(await d.scene('open()')), seq = (await d.agent('state')).seq, reply = await go(d, n), at = `${row}, ${left} left, call ${n}: ${JSON.stringify(reply).slice(0, 200)}`;
        const now = await d.stored();
        assert.deepEqual(await d.kept(), BOTH, at);
        assert.ok(now.length <= LIMIT, at);
        assert.equal(await d.page.locator('#app').getAttribute('data-saved'), 'true', at);
        if (reply.error && /past the/.test(reply.error)) { refusals++; assert.equal(reply.applied ?? 0, 0); if (row !== 'edit.project-rename') assert.equal(JSON.stringify(await d.scene('open()')), was, at + ': the board is as it was'); assert.equal((await d.agent('state')).seq, seq, at); }
      }
      if (['edit.apply', 'edit.system', ...(left < 1_000_000 ? ['edit.text', 'outside.project-new'] : [])].includes(row)) assert.ok(refusals > 0, `${row}, ${left} left: it was refused for want of room`);
    } finally { await d.close(); }
  }
});

test('an agent\'s refused change says what apply says, whichever command it came by', async () => {
  const d = await full(8_000);
  try {
    const said = (r: Record<string, any>) => { assert.match(r.error, /with this change the saved projects could come to [\d,]+ characters, past the 5,000,000/); return r.error.replace(/^ops: /, '').replace(/[\d,]+/g, 'N'); };
    const apply = said(await doors['edit.apply'](d, 0));
    for (const row of ['edit.system', 'edit.text', 'outside.project-new']) assert.equal(said(await doors[row](d, 0)), apply, row);
  } finally { await d.close(); }
});

const notes = (d: Full) => d.page.locator('#toast').innerText();
test('the person\'s edit lets go of earlier pages first and says so in a passing line, then of a standing choice\'s in one that stays with a way to that board; undoing it brings them back', async () => {
  const d = await full(1_100_000, 700_000);
  try {
    assert.equal(await d.scene('grow(1300000)'), 'true');
    assert.deepEqual(await d.kept(), {standing: true, earlier: false});
    assert.match(await notes(d), /전에 고른 것에 남겨 둔 페이지를 비웠어요: ‘다른 보드’ 2장/);
    assert.equal(await d.page.locator('#toast [data-action="board-open"]').count(), 0);
    assert.equal(await d.scene('grow(1700000)'), 'true');
    assert.deepEqual(await d.kept(), {standing: false, earlier: false});
    assert.match(await notes(d), /‘다른 보드’에서 고를 때 남겨 둔 페이지 2장을 비웠어요/);
    await d.scene('grow(1700001)');
    assert.equal(await d.page.locator('#toast [data-action="board-open"]').count(), 1, 'said once');
    await d.page.waitForTimeout(11_000);
    assert.match(await notes(d), /‘다른 보드’에서 고를 때/, 'and it stays');
    for (const want of [{standing: false, earlier: false}, {standing: true, earlier: false}, BOTH]) { await d.page.keyboard.press('Meta+z'); assert.deepEqual(await d.kept(), want); }
    assert.equal(await d.page.locator('#toast [data-action="board-open"]').count(), 0, 'the line that is no longer true goes');
    assert.match(await notes(d), /도로 담았어요: ‘다른 보드’ 2장/);
    await d.page.keyboard.press('Meta+Shift+z'); await d.page.keyboard.press('Meta+Shift+z');
    assert.deepEqual(await d.kept(), {standing: false, earlier: false}, 'and done again, they go again');
    await d.page.locator('#toast [data-action="board-open"]').click();
    await d.page.waitForFunction(() => document.querySelector<HTMLElement>('#app')!.dataset.project === '다른 보드');
  } finally { await d.close(); }
});

test('a new choice counts on the room earlier choices elsewhere will give, and keeps its pages', async () => {
  const d = await full(1_700_000, 700_000);
  try {
    assert.equal(await d.scene('grow(300000)'), 'true');
    await d.press({action: 'choice-make', board: d.open, page: 's', shown: await d.scene<string>('shown()')});
    const {project} = await d.scene<any>('entry()');
    assert.deepEqual(project.choices.standing.over.map((p: any) => p.left), [undefined, undefined]);
    assert.deepEqual(await d.kept(), BOTH, 'and nothing had to go yet');
  } finally { await d.close(); }
});

test('a save that does not fit names what the person can do: forget earlier choices, or take the standing one back first', async () => {
  const d = await full(300_000, 700_000);
  try {
    await d.page.evaluate(id => (window as any).aphroditeOpenLink('aphrodite://open?board=' + id), d.other);
    await d.page.waitForFunction(() => document.querySelector<HTMLElement>('#app')!.dataset.project === '다른 보드');
    await d.scene('threePages()');
    assert.equal(await d.scene('grow(400000)'), 'false');
    assert.match(await notes(d), /‘다른 보드’에서 전에 고른 것을 지우면 자리가 생겨요/);
    assert.equal(await d.scene('grow(550000)'), 'false');
    assert.match(await notes(d), /‘다른 보드’에서 고른 것을 거둔 뒤에 지우면 자리가 생겨요/);
  } finally { await d.close(); }
});

test('an agent\'s undo refused for want of room leaves the board, its history and the undo as they were', async () => {
  const d = await full(1_300_000);
  try {
    assert.equal(await d.scene('grow(180000)'), 'true');
    const short = await d.agent('apply', {reason: 'Shorter.', base_revision: (await d.agent('state')).revision, ops: [{op: 'html_set', page_id: 'h2', html: '<p>short</p>'}]});
    assert.ok(short.ok, JSON.stringify(short));
    const was = JSON.stringify(await d.scene('open()')), {seq, revision} = await d.agent('state');
    const refused = await d.agent('act', {action: 'undo', data: {seq: String(seq)}, reason: 'Back.', base_revision: revision});
    assert.equal(refused.status, 400, JSON.stringify(refused).slice(0, 300)); assert.match(refused.error, /past the/);
    assert.equal(JSON.stringify(await d.scene('open()')), was); assert.equal((await d.agent('state')).seq, seq);
    await d.page.keyboard.press('Meta+z');
    assert.equal((await d.scene<any>('open()')).pages[2].html.length > 180_000, true, 'and the person can still take it');
  } finally { await d.close(); }
});

test('a duplicate there is no room for says when the pages kept with choices are why, and what makes room', async () => {
  const d = await full(1_150_000);
  try {
    await d.scene('home()'); await d.press({action: 'hub-duplicate', id: d.other});
    assert.match(await notes(d), /이 보드를 복제하지 못했어요.*‘다른 보드’에서 전에 고른 것을 지우면 자리가 생겨요/s);
  } finally { await d.close(); }
});

test('the line with a way to a board goes when that board is deleted, and an agent cannot take that way', async () => {
  const d = await full(1_100_000, 700_000);
  try {
    for (const n of [1_300_000, 1_700_000]) assert.equal(await d.scene(`grow(${n})`), 'true');
    const way = d.page.locator('#toast [data-action="board-open"]');
    assert.equal(await way.count(), 1);
    await d.scene(`act({action:'board-open',id:'${d.other}'},true)`); await d.page.waitForTimeout(300);
    assert.equal((await d.scene<any>('open()')).id, d.open, 'asked for by an agent past the gate, the board on screen stays');
    await d.scene('home()'); await d.press({action: 'hub-delete-confirm', id: d.other});
    assert.equal((await d.stored()).entries.some(e => e.project.id === d.other), false);
    assert.equal(await way.count(), 0, 'no way to a board that is gone');
  } finally { await d.close(); }
});

test('the cleanup nobody asked for lets nothing go: with no room for it, it waits', async () => {
  const d = await full(30);
  try {
    await d.scene('home()'); await d.scene("later('filler')");
    await d.scene('sweep()');
    assert.deepEqual(await d.kept(), BOTH);
    assert.equal((await d.stored()).entries.some(e => e.archived), false);
    assert.equal(await notes(d), '');
  } finally { await d.close(); }
});
