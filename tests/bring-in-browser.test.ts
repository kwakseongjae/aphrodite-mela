import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, truncate, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {keyboardBrowser} from './support/keyboard-browser';
import {BOARD_FILE} from '../src/board-file';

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
    localStorage.setItem('aphrodite-theme', 'light');
    localStorage.setItem('aphrodite-onboarding-v1', JSON.stringify({welcomed: true, toured: true}));
  });
  await page.reload();
  await page.evaluate('scene.board("빛공방 가을 주문")');
});

type NativeMock = {
  pick?: Partial<Record<'files' | 'folder' | 'tree' | 'treeLater', unknown>>;
  files?: Record<string, Record<string, string>>;
  media?: Record<string, Record<string, {sha: string; bytes: number; mime: string}>>;
  publishDelayMs?: number;
  describe?: Record<string, unknown>;
};

async function installNativeMock(mock: NativeMock) {
  await rig.page.evaluate(`(() => {
    window.__APHRODITE_IMPORT__ = 'test-shell';
    window.__MOCK_IMPORT__ = ${JSON.stringify(mock)};
    window.__TAURI_INTERNALS__ = {
      async invoke(cmd, args = {}) {
        const state = window.__MOCK_IMPORT__;
        if (cmd === 'html_project_pick') {
          // The one "폴더" row picks a folder deeper (tree) and the app reads from what it holds whether it is one board or several.
          if (args.tree) return state.pick?.tree ?? state.pick?.folder ?? null;
          return state.pick?.[args.folder ? 'folder' : 'files'] ?? null;
        }
        if (cmd === 'html_import_read') {
          // A test holds every read on this latch while it presses something mid-plan.
          if (window.__READ_GATE__) await window.__READ_GATE__.promise;
          const text = state.files?.[args.grant]?.[args.name];
          if (text === undefined) return Promise.reject('missing');
          return new TextEncoder().encode(text).buffer;
        }
        if (cmd === 'html_project_inspect') {
          const m = state.media?.[args.grant]?.[args.name];
          if (!m) return Promise.reject('missing');
          return Promise.resolve(m);
        }
        if (cmd === 'html_project_describe') return state.describe?.[args.grant] ?? state.pick?.folder ?? state.pick?.tree ?? null;
        if (cmd === 'html_project_check') return Promise.resolve(null);
        if (cmd === 'html_project_publish') {
          if (state.publishDelayMs) return new Promise(r => setTimeout(() => r(null), state.publishDelayMs));
          return Promise.resolve(null);
        }
        return Promise.reject('unexpected invoke: ' + cmd);
      },
    };
  })()`);
}

const board = async () => JSON.parse(await rig.page.evaluate('scene.boardJson()') as string);
const library = async () => JSON.parse(await rig.page.evaluate(() => localStorage.getItem('aphrodite-project-library-v1') || '{"entries":[]}'));
const holdReads = () => rig.page.evaluate(() => { let release!: () => void; const promise = new Promise<void>(r => { release = r; }); (window as any).__READ_GATE__ = {promise, release}; });
const releaseReads = () => rig.page.evaluate(() => { const gate = (window as any).__READ_GATE__; (window as any).__READ_GATE__ = undefined; gate?.release(); });
const toastTexts = () => rig.page.evaluate(() => [...document.querySelectorAll('#toast [data-toast]')].map(t => ({text: (t as HTMLElement).innerText, undo: !!t.querySelector('[data-action="undo"]')})));
const twoPageFolder: NativeMock = {
  pick: {folder: {issues: [], folders: [{grant: 'g2', name: '봄', names: ['a.html', 'b.html'], overflow: 0, issues: []}]}},
  files: {g2: {'a.html': '<title>A</title><img src="x.png">', 'b.html': '<title>B</title><p>b</p>'}},
  media: {g2: {'x.png': {sha: 'c'.repeat(64), bytes: 10, mime: 'image/png'}}},
};

test('rail and Home menus say Bring in / 넣기, have no address row, and empty Home shows the quiet invite', async () => {
  const {page} = rig;
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  const railMenu = page.locator('[data-pop-menu="rail-file"]');
  await railMenu.waitFor({state: 'visible'});
  const railText = await railMenu.innerText();
  assert.doesNotMatch(railText, /주소…|An address…/);
  // Two bring-in rows (owner 2026-12-10 D1): 파일 and 폴더, with no trailing "…"; a folder of projects is read from what the folder holds.
  const rowText = async (menu: typeof railMenu, act: string) => (await menu.locator(`[data-action="${act}"]`).innerText()).trim();
  assert.equal(await rowText(railMenu, 'pick-html'), '파일');
  assert.equal(await rowText(railMenu, 'pick-folder'), '폴더');
  assert.equal(await railMenu.locator('[data-action="pick-tree"]').count(), 0);
  assert.doesNotMatch(railText, /…/);
  await page.keyboard.press('Escape');

  await page.evaluate(() => {
    localStorage.setItem('aphrodite-project-library-v1', JSON.stringify({version: 1, entries: []}));
  });
  await page.reload();
  assert.ok(await page.locator('.folio-empty').isVisible());
  assert.match(await page.locator('.folio-empty').innerText(), /가지고 있는 HTML 파일을 여기에 끌어다 놓거나, 넣기에서 폴더를 골라 보세요\. 폴더 하나가 보드 하나가 돼요\./);
  await page.locator('.folio-bring-in > summary').click();
  const homeMenu = page.locator('.folio-bring-in .ui-menu');
  assert.ok(await homeMenu.isVisible());
  assert.doesNotMatch(await homeMenu.innerText(), /주소…|An address…|…/);
  assert.equal(await rowText(homeMenu, 'pick-html'), '파일');
  assert.equal(await rowText(homeMenu, 'pick-folder'), '폴더');
  assert.equal(await rowText(homeMenu, 'import-project'), `.${BOARD_FILE.extension} 파일`, 'the board file row is named by the extension the export writes');
  assert.equal(await homeMenu.locator('[data-action="pick-tree"]').count(), 0);
});

test('look before it lands on board: shows pages, siblings, stays-out, won’t-move, Escape cancels without writing, apply lands with origin and one-step undo', async () => {
  const {page} = rig;
  await installNativeMock({
    pick: {
      folder: {
        issues: [],
        folders: [{
          grant: 'g1',
          name: '봄 시즌 아티팩트',
          names: ['spring.html', 'event.html'],
          overflow: 0,
          issues: [{name: 'launch.jsx', code: 'not_html'}, {name: 'memo.pdf', code: 'not_html'}],
        }],
      },
    },
    files: {
      g1: {
        'spring.html': '<title>봄 신제품 소개</title><img src="hero.png"><script src="https://cdn.example.invalid/gsap.min.js"></script><p>Spring</p>',
        'event.html': '<title>매장 이벤트 안내</title><link rel="stylesheet" href="../outside/brand.css"><p>Event</p>',
      },
    },
    media: {
      g1: {'hero.png': {sha: 'a'.repeat(64), bytes: 420_000, mime: 'image/png'}},
    },
  });

  const before = await board();
  const trigger = page.locator('.ui-rail [data-pop="rail-file"]');
  await trigger.click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();

  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  const text = await sheet.innerText();
  assert.match(text, /봄 신제품 소개/);
  assert.match(text, /매장 이벤트 안내/);
  assert.match(text, /launch\.jsx/);
  assert.match(text, /React/);
  assert.match(text, /brand\.css/);
  assert.match(text, /gsap\.min\.js/);
  assert.match(text, /인터넷에 접속하지 않아요/);
  assert.equal(await sheet.locator('[data-action="bring-in-apply"]').innerText(), '이 보드에 넣기');

  // Escape closes without recording anything and restores focus
  await page.keyboard.press('Escape');
  await sheet.waitFor({state: 'detached'});
  assert.equal((await board()).pages.length, before.pages.length);

  // Open again and apply onto current board
  await trigger.click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  await sheet.waitFor({state: 'visible'});
  await sheet.locator('[data-action="bring-in-apply"]').click();
  await sheet.waitFor({state: 'detached'});

  const after = await board();
  assert.equal(after.pages.length, before.pages.length + 2);
  const landed = after.pages.find((p: any) => p.name === '봄 신제품 소개');
  assert.ok(landed);
  assert.equal(landed.importOrigin?.file, 'spring.html');
  assert.equal(landed.importOrigin?.folder, '봄 시즌 아티팩트');

  // Properties card shows where the first landed page (alphabetical: event.html) came from
  await page.keyboard.press('Meta+k');
  await page.locator('#command-list [data-action="card-tab"][data-tab="props"]').first().click();
  assert.match(await page.locator('.card-body').innerText(), /들어온 곳/);
  assert.match(await page.locator('.card-body').innerText(), /event\.html/);
  assert.match(await page.locator('.card-body').innerText(), /봄 시즌 아티팩트/);

  // One undo takes the whole bring-in back
  await page.locator('#toast [data-action="undo"]').click();
  assert.equal((await board()).pages.length, before.pages.length);
});

test('more than 30 pages shows split notice and creates multiple boards via acceptSplit', async () => {
  const {page} = rig;
  const names = Array.from({length: 34}, (_, i) => `p${String(i + 1).padStart(2, '0')}.html`);
  const files = Object.fromEntries(names.map((n, i) => [n, `<title>시안 ${i + 1}</title><p>${i}</p>`]));
  await installNativeMock({
    pick: {
      folder: {issues: [], folders: [{grant: 'g34', name: '랜딩 시안 모음', names, overflow: 0, issues: []}]},
    },
    files: {g34: files},
  });

  await page.evaluate('scene.home()');
  await page.locator('.folio-bring-in > summary').click();
  await page.locator('.folio-bring-in [data-action="pick-folder"]').click();

  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  assert.match(await sheet.innerText(), /30/);
  assert.equal(await sheet.locator('[data-action="bring-in-apply"]').innerText(), '새 보드 2개 만들기');
  await sheet.locator('[data-action="bring-in-apply"]').click();
  await sheet.waitFor({state: 'detached'});

  // Several boards created -> stays on Home and shows both new boards
  assert.ok(await page.locator('.folio-home').isVisible());
  assert.match(await page.locator('#project-grid').innerText(), /랜딩 시안 모음/);
});

test('folder of folders shows checklist, updates count on uncheck, allows stopping between boards, and keeps landed boards whole', async () => {
  const {page} = rig;
  await installNativeMock({
    publishDelayMs: 250,
    pick: {
      tree: {
        issues: [],
        folders: [
          {grant: 'root', name: '내 아티팩트', names: ['top.html'], overflow: 0, issues: []},
          {grant: 'c1', name: '봄 시즌', directory: '봄 시즌', names: ['a.html'], overflow: 0, issues: []},
          {grant: 'c2', name: '주간 브리핑', directory: '주간 브리핑', names: ['b.html'], overflow: 0, issues: []},
          {grant: 'c3', name: '리서치 노트', directory: '리서치 노트', names: ['r.html'], overflow: 0, issues: [{name: 'old', code: 'depth_limit'}]},
          {grant: 'c4', name: '보관', directory: '보관', names: [], overflow: 0, issues: []},
        ],
      },
    },
    files: {
      root: {'top.html': '<title>Top</title><img src="t.png">'},
      c1: {'a.html': '<title>A</title><img src="a.png">'},
      c2: {'b.html': '<title>B</title><img src="b.png">'},
      c3: {'r.html': '<title>R</title><img src="r.png">'},
      c4: {},
    },
    media: {
      root: {'t.png': {sha: '1'.repeat(64), bytes: 100, mime: 'image/png'}},
      c1: {'a.png': {sha: '2'.repeat(64), bytes: 100, mime: 'image/png'}},
      c2: {'b.png': {sha: '3'.repeat(64), bytes: 100, mime: 'image/png'}},
      c3: {'r.png': {sha: '4'.repeat(64), bytes: 100, mime: 'image/png'}},
    },
  });

  await page.evaluate('scene.home()');
  await page.locator('.folio-bring-in > summary').click();
  await page.locator('.folio-bring-in [data-action="pick-folder"]').click();

  const sheet = page.locator('#modal-root [data-bring-in-sheet="tree"]');
  await sheet.waitFor({state: 'visible'});
  assert.match(await sheet.innerText(), /old/);
  assert.equal(await sheet.locator('[data-action="bring-in-apply"]').innerText(), '보드 4개 만들기');

  // Empty folder checkbox is disabled
  assert.equal(await sheet.locator('input[data-bring-in-folder]:disabled').count(), 1);

  // Uncheck one folder -> CTA count drops from 4 to 3
  await sheet.locator('input[data-bring-in-folder]:not(:disabled)').nth(1).uncheck();
  assert.equal(await sheet.locator('[data-action="bring-in-apply"]').innerText(), '보드 3개 만들기');

  // Start and press Stop between boards
  await sheet.locator('[data-action="bring-in-apply"]').click();
  await sheet.locator('[data-action="bring-in-stop"]').click();
  await page.waitForFunction(() => !!document.querySelector('#modal-root [data-bring-in-outcome="partial"]'));
  assert.match(await sheet.innerText(), /그대로 남아요|stay whole/);
});

test('dropping loose HTML opens look sheet; dropping a folder opens picker fallback; dropping a PDF shows its reason only', async () => {
  const {page} = rig;
  const dir = await mkdtemp(join(tmpdir(), 'l2a-drop-'));
  const cdp = await page.context().newCDPSession(page);
  const dropPath = async (selector: string, filePath: string) => {
    const box = await page.locator(selector).boundingBox();
    assert.ok(box, `missing drop target ${selector}`);
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
    const data = {items: [], files: [filePath], dragOperationsMask: 1};
    await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
    await cdp.send('Input.dispatchDragEvent', {type: 'dragEnter', x, y, data});
    await cdp.send('Input.dispatchDragEvent', {type: 'dragOver', x, y, data});
    await cdp.send('Input.dispatchDragEvent', {type: 'drop', x, y, data});
  };
  try {
    const htmlFile = join(dir, 'dropped.html');
    const folderPath = join(dir, '봄 폴더');
    const pdfFile = join(dir, 'report.pdf');
    await writeFile(htmlFile, '<title>Dropped Page</title><p>Hello</p>');
    await mkdir(folderPath);
    await writeFile(join(folderPath, 'index.html'), '<title>Inside</title><p>Hi</p>');
    await writeFile(pdfFile, '%PDF-1.4\n');

    // 1. Loose HTML drop onto board -> look sheet
    await dropPath('#canvas-scroll', htmlFile);
    const look = page.locator('#modal-root [data-bring-in-sheet="look"]');
    await look.waitFor({state: 'visible'});
    assert.match(await look.innerText(), /Dropped Page/);
    await page.keyboard.press('Escape');
    await look.waitFor({state: 'detached'});

    // 2. Folder drop onto Home -> folder_picker_required fallback with picker button
    await page.evaluate('scene.home()');
    await dropPath('.folio-main', folderPath);
    const fallback = page.locator('#modal-root [data-bring-in-sheet="refusal"]');
    await fallback.waitFor({state: 'visible'});
    assert.match(await fallback.innerText(), /봄 폴더/);
    assert.ok(await fallback.locator('[data-action="pick-folder"]').isVisible());
    await page.keyboard.press('Escape');
    await fallback.waitFor({state: 'detached'});

    // 3. Unsupported PDF drop -> reason only, no apply button
    await dropPath('.folio-main', pdfFile);
    await fallback.waitFor({state: 'visible'});
    assert.match(await fallback.innerText(), /PDF/);
    assert.equal(await fallback.locator('[data-action="bring-in-apply"]').count(), 0);
    await page.keyboard.press('Escape');
  } finally {
    await cdp.detach().catch(() => {});
    await rm(dir, {recursive: true, force: true});
  }
});

test('look sheet scrolls inside itself with primary button visible at 1024x640, and agents get 403 on every bring-in action', async () => {
  const {page} = rig;
  await page.setViewportSize({width: 1024, height: 640});
  const dir = await mkdtemp(join(tmpdir(), 'l2a-scroll-'));
  try {
    const file = join(dir, 'page.html');
    await writeFile(file, '<title>Tall Look</title><img src="a.png"><img src="b.png"><img src="c.png"><img src="d.png"><img src="e.png"><script src="https://cdn.invalid/x.js"></script><p>hi</p>');
    await page.locator('.ui-rail [data-pop="rail-file"]').click();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('.ui-pop [data-action="pick-html"]').click(),
    ]);
    await chooser.setFiles(file);
    const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
    await sheet.waitFor({state: 'visible'});
    const box = await sheet.locator('[data-action="bring-in-apply"]').boundingBox();
    assert.ok(box && box.y + box.height <= 640, `primary button must stay inside 1024x640 viewport: ${JSON.stringify(box)}`);
    await page.keyboard.press('Escape');
  } finally {
    await rm(dir, {recursive: true, force: true});
  }

  // Agents get 403 on every new bring-in control
  await page.evaluate('scene.mark()');
  for (const act of ['pick-html', 'pick-folder', 'bring-in-apply', 'bring-in-where', 'bring-in-stop']) {
    const reply = await page.evaluate(action => (window as any).aphroditeAgent.run('act', {action}, 'astra'), act);
    assert.equal(reply.status, 403, `agent act ${act} must return 403, got ${JSON.stringify(reply)}`);
  }
});

test('a sheet acts on the plan it shows: while "새 보드로" is planning again the primary press does nothing, then it makes the new board and leaves this one alone', async () => {
  const {page} = rig;
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  await installNativeMock(twoPageFolder);
  const here = (await board()).id;
  const pagesHere = (await board()).pages.length;
  const othersBefore = (await library()).entries.filter((e: any) => e.project.id !== here).length;
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  await holdReads();
  await sheet.locator('[data-action="bring-in-where"][data-where="new"]').click();
  const apply = sheet.locator('[data-action="bring-in-apply"]');
  await page.waitForFunction(() => document.querySelector('#modal-root [data-action="bring-in-apply"]')?.hasAttribute('disabled'));
  assert.equal(await apply.getAttribute('aria-busy'), 'true', 'the primary says it is busy while the sheet plans again');
  assert.equal(await sheet.locator('[data-action="bring-in-where"][data-where="current"]').isDisabled(), true, 'the destination cannot be switched mid-plan');
  await apply.click({force: true});
  await page.waitForTimeout(200);
  assert.equal(await sheet.count(), 1, 'the press during the re-plan did nothing');
  await releaseReads();
  await page.waitForFunction(() => !document.querySelector('#modal-root [data-action="bring-in-apply"]')?.hasAttribute('disabled'));
  assert.equal(await apply.innerText(), '새 보드 만들기');
  await apply.click();
  await sheet.waitFor({state: 'detached'});
  const entries = (await library()).entries;
  assert.equal(entries.filter((e: any) => e.project.id !== here).length, othersBefore + 1, 'one new board was made');
  assert.equal(entries.find((e: any) => e.project.id === here).project.pages.length, pagesHere, 'this board is untouched');
  const made = entries.find((e: any) => e.project.name === '봄');
  assert.ok(made, 'the new board carries the folder name');
  assert.equal(made.project.pages.length, 2);
  assert.equal((await board()).id, made.project.id, 'the person is on the new board');
  const said = await toastTexts();
  assert.ok(said.some(t => t.text.includes('"봄" 보드를 만들었어요.')), JSON.stringify(said));
  assert.deepEqual(errors, []);
});

test('Escape while the sheet is planning again closes it cleanly and nothing lands', async () => {
  const {page} = rig;
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  await installNativeMock(twoPageFolder);
  const before = await board();
  const entriesBefore = (await library()).entries.length;
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  await holdReads();
  await sheet.locator('[data-action="bring-in-where"][data-where="new"]').click();
  await page.keyboard.press('Escape');
  await sheet.waitFor({state: 'detached'});
  await releaseReads();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#modal-root [data-bring-in-sheet]').count(), 0, 'the finished re-plan does not bring the sheet back');
  assert.deepEqual(await toastTexts(), [], 'nothing is said about a sheet that was closed');
  assert.equal((await board()).pages.length, before.pages.length);
  assert.equal((await library()).entries.length, entriesBefore);
  assert.deepEqual(errors, []);
});

test('on a board, more pages than fit here go to new boards only: "이 보드에" says why and cannot be chosen, and this board is untouched', async () => {
  const {page} = rig;
  const names = Array.from({length: 34}, (_, i) => `p${String(i + 1).padStart(2, '0')}.html`);
  const files = Object.fromEntries(names.map((n, i) => [n, `<title>시안 ${i + 1}</title><p>${i}</p>`]));
  await installNativeMock({pick: {folder: {issues: [], folders: [{grant: 'g34', name: '랜딩 시안 모음', names, overflow: 0, issues: []}]}}, files: {g34: files}});
  const here = await board();
  const othersBefore = (await library()).entries.filter((e: any) => e.project.id !== here.id).length;
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  const hereSeg = sheet.locator('[data-action="bring-in-where"][data-where="current"]');
  assert.equal(await sheet.locator('[data-action="bring-in-where"][data-where="new"]').getAttribute('aria-checked'), 'true', 'the sheet opens on "새 보드로"');
  assert.equal(await hereSeg.getAttribute('aria-disabled'), 'true');
  assert.equal(await hereSeg.getAttribute('data-why'), '한 보드에는 30개까지 놓여요. 페이지가 34개라 이 보드에 다 놓을 수 없어요.');
  assert.match(await sheet.locator('.ui-bi-split').innerText(), /이 보드에 다 놓을 수 없어요\. 새 보드 2개로 나눠 넣어요: "랜딩 시안 모음"에 30개, "랜딩 시안 모음 \(2\)"에 4개\./);
  assert.equal(await sheet.locator('.ui-bi-foot-note').count(), 0, 'no undo note where one undo would not take it all back');
  await hereSeg.click({force: true});
  await page.waitForTimeout(150);
  assert.equal(await sheet.locator('[data-action="bring-in-where"][data-where="new"]').getAttribute('aria-checked'), 'true', 'pressing "이 보드에" changes nothing');
  const apply = sheet.locator('[data-action="bring-in-apply"]');
  assert.equal(await apply.innerText(), '새 보드 2개 만들기');
  await apply.click();
  await sheet.waitFor({state: 'detached'});
  const entries = (await library()).entries;
  const kept = entries.find((e: any) => e.project.id === here.id).project;
  assert.equal(kept.pages.length, here.pages.length, 'this board holds what it held');
  assert.equal(kept.ledger?.changes?.length ?? 0, here.ledger?.changes?.length ?? 0, 'and no change was recorded on it');
  const made = entries.filter((e: any) => e.project.id !== here.id);
  assert.equal(made.length, othersBefore + 2, 'two new boards were made');
  assert.ok(await page.locator('.folio-home').isVisible(), 'several boards made: the person sees them on Home');
  const said = await toastTexts();
  assert.ok(said.some(t => t.text.includes('보드 2개를 만들었어요.') && !t.undo), JSON.stringify(said));
});

test('focus enters each bring-in sheet on its first control, not its close button, and Escape gives it back to the opener', async () => {
  const {page} = rig;
  const focusInSheet = () => page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    return {inside: !!a?.closest('#modal-root .ui-bi-modal'), action: a?.dataset.action ?? a?.tagName ?? '', close: a?.classList.contains('ui-icon-btn') ?? false};
  });
  await installNativeMock({
    publishDelayMs: 250,
    pick: {
      folder: twoPageFolder.pick!.folder,
      treeLater: {issues: [], folders: [
        {grant: 'root', name: '묶음', names: [], overflow: 0, issues: []},
        {grant: 'c1', name: '가', directory: '가', names: ['a.html'], overflow: 0, issues: []},
        {grant: 'c2', name: '나', directory: '나', names: ['b.html'], overflow: 0, issues: []},
      ]},
    },
    files: {...twoPageFolder.files, c1: {'a.html': '<title>A</title><img src="a.png">'}, c2: {'b.html': '<title>B</title><img src="b.png">'}},
    media: {...twoPageFolder.media, c1: {'a.png': {sha: '2'.repeat(64), bytes: 100, mime: 'image/png'}}, c2: {'b.png': {sha: '3'.repeat(64), bytes: 100, mime: 'image/png'}}},
  });
  // Look
  const trigger = page.locator('.ui-rail [data-pop="rail-file"]');
  await trigger.click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const look = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await look.waitFor({state: 'visible'});
  await page.waitForFunction(() => !!document.activeElement?.closest('#modal-root .ui-bi-modal'));
  assert.deepEqual(await focusInSheet(), {inside: true, action: 'bring-in-apply', close: false});
  // Switching where it goes keeps the keyboard in the sheet through the re-plan.
  await look.locator('[data-action="bring-in-where"][data-where="new"]').click();
  await page.waitForFunction(() => document.querySelector('#modal-root [data-action="bring-in-apply"]')?.textContent === '새 보드 만들기');
  assert.equal((await focusInSheet()).inside, true);
  const before = await board();
  await page.keyboard.press('Escape');
  await look.waitFor({state: 'detached'});
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.pop), 'rail-file', 'focus goes back to what opened it');
  assert.equal((await board()).ledger?.changes?.length ?? 0, before.ledger?.changes?.length ?? 0, 'Escape records nothing');

  // Refusal
  await page.evaluate('scene.home()');
  const dir = await mkdtemp(join(tmpdir(), 'l2a-focus-'));
  const cdp = await page.context().newCDPSession(page);
  try {
    const pdf = join(dir, 'report.pdf');
    await writeFile(pdf, '%PDF-1.4\n');
    const box = (await page.locator('.folio-main').boundingBox())!;
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
    const data = {items: [], files: [pdf], dragOperationsMask: 1};
    await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', {type, x, y, data});
    const refusal = page.locator('#modal-root [data-bring-in-sheet="refusal"]');
    await refusal.waitFor({state: 'visible'});
    await page.waitForFunction(() => !!document.activeElement?.closest('#modal-root .ui-bi-modal'));
    assert.deepEqual(await focusInSheet(), {inside: true, action: 'close-modal', close: false});
    await page.keyboard.press('Escape');
    await refusal.waitFor({state: 'detached'});
  } finally {
    await cdp.detach().catch(() => {});
    await rm(dir, {recursive: true, force: true});
  }

  // Tree, then its outcome after Stop: the same 폴더 row, on a folder whose inner folders hold the pages
  await page.evaluate(() => { const p = (window as any).__MOCK_IMPORT__.pick; p.tree = p.treeLater; });
  await page.locator('.folio-bring-in > summary').click();
  await page.locator('.folio-bring-in [data-action="pick-folder"]').click();
  const tree = page.locator('#modal-root [data-bring-in-sheet="tree"]');
  await tree.waitFor({state: 'visible'});
  await page.waitForFunction(() => !!document.activeElement?.closest('#modal-root .ui-bi-modal'));
  assert.deepEqual(await focusInSheet(), {inside: true, action: 'bring-in-apply', close: false});
  await tree.locator('[data-action="bring-in-apply"]').click();
  await tree.locator('[data-action="bring-in-stop"]').click();
  await page.waitForFunction(() => !!document.querySelector('#modal-root [data-bring-in-outcome="partial"]'));
  await page.waitForFunction(() => !!document.activeElement?.closest('#modal-root .ui-bi-modal'));
  assert.deepEqual(await focusInSheet(), {inside: true, action: 'close-modal', close: false});
});

test('while a bring-in runs, the keys that open a dialog do nothing, and Stop stays on top until it ends', async () => {
  const {page} = rig;
  await installNativeMock({
    publishDelayMs: 600,
    pick: {tree: {issues: [], folders: [
      {grant: 'root', name: '묶음', names: [], overflow: 0, issues: []},
      {grant: 'c1', name: '가', directory: '가', names: ['a.html'], overflow: 0, issues: []},
      {grant: 'c2', name: '나', directory: '나', names: ['b.html'], overflow: 0, issues: []},
      {grant: 'c3', name: '다', directory: '다', names: ['c.html'], overflow: 0, issues: []},
    ]}},
    files: {c1: {'a.html': '<img src="1.png">'}, c2: {'b.html': '<img src="2.png">'}, c3: {'c.html': '<img src="3.png">'}},
    media: {c1: {'1.png': {sha: '1'.repeat(64), bytes: 9, mime: 'image/png'}}, c2: {'2.png': {sha: '2'.repeat(64), bytes: 9, mime: 'image/png'}}, c3: {'3.png': {sha: '3'.repeat(64), bytes: 9, mime: 'image/png'}}},
  });
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="tree"]');
  await sheet.waitFor({state: 'visible'});
  await sheet.locator('[data-action="bring-in-apply"]').click();
  await page.locator('#modal-root .ui-bi-busy').waitFor({state: 'visible'});
  for (const key of ['Meta+k', 'Meta+/', 'Control+k']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#command-search').count(), 0, `${key} opens no quick actions over the bring-in`);
    assert.equal(await page.locator('.ui-keys-modal').count(), 0, `${key} opens no shortcuts sheet over the bring-in`);
    assert.equal(await page.locator('#modal-root [data-action="bring-in-stop"]').count(), 1, `Stop is still there after ${key}`);
  }
  await page.waitForFunction(() => !document.querySelector('#modal-root .ui-bi-busy'), null, {timeout: 20000});
});

const DOT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function dropOnBoard(paths: string[]) {
  const {page} = rig;
  const cdp = await page.context().newCDPSession(page);
  try {
    const box = (await page.locator('#canvas-scroll').boundingBox())!;
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
    const data = {items: [], files: paths, dragOperationsMask: 1};
    await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', {type, x, y, data});
  } finally { await cdp.detach().catch(() => {}); }
}

test('one drop, one answer: a picture and a page dropped together land, the picture first, and the sheet says so; nothing refuses itself', async () => {
  const {page} = rig;
  const dir = await mkdtemp(join(tmpdir(), 'l2a-mixed-'));
  try {
    await writeFile(join(dir, 'dot.png'), DOT_PNG);
    await writeFile(join(dir, 'page.html'), '<title>Dropped Page</title><p>Hello</p>');
    const before = await board();
    await dropOnBoard([join(dir, 'dot.png'), join(dir, 'page.html')]);
    const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
    await sheet.waitFor({state: 'visible'});
    assert.equal(await sheet.locator('[data-bring-in-landed]').innerText(), '함께 놓은 그림·영상 1개는 이미 보드에 놓았어요.');
    const mid = await board();
    assert.equal(mid.pages.length, before.pages.length + 1, 'the picture is already on the board');
    assert.equal(mid.pages.at(-1).kind, 'media');
    await sheet.locator('[data-action="bring-in-apply"]').click();
    await sheet.waitFor({state: 'detached'});
    const after = await board();
    assert.equal(after.pages.length, before.pages.length + 2, 'the page lands too: the drop did not refuse itself');
    assert.ok(after.pages.some((p: any) => p.name === 'Dropped Page'));
    const said = await toastTexts();
    assert.ok(said.some(t => t.text.includes('페이지 1개를 넣었어요.') && t.undo), JSON.stringify(said));
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('one drop, one answer: every file of a drop that cannot come in is named with its reason in one sheet, and nothing lands', async () => {
  const {page} = rig;
  const dir = await mkdtemp(join(tmpdir(), 'l2a-refused-'));
  try {
    await writeFile(join(dir, 'notes.txt'), 'not a picture');
    await writeFile(join(dir, 'huge.mp4'), Buffer.from([0, 0, 0, 0x20, ...Buffer.from('ftypisom')]));
    await truncate(join(dir, 'huge.mp4'), 100 * 1024 * 1024 + 1);
    const before = await board();
    await dropOnBoard([join(dir, 'notes.txt'), join(dir, 'huge.mp4')]);
    const sheet = page.locator('#modal-root [data-bring-in-sheet="refusal"]');
    await sheet.waitFor({state: 'visible'});
    const text = await sheet.innerText();
    assert.match(text, /notes\.txt/);
    assert.match(text, /보드에는 HTML 페이지, 그림, 영상만 놓여요/);
    assert.match(text, /"huge\.mp4" 파일은 101 MB예요\. 브라우저에서는 보드에 놓는 파일이 100 MB까지이고, 데스크톱 앱에서는 500 MB까지예요\./, 'the picture or video refusal is in the person\'s language (fix 2 L-c)');
    assert.match(text, /이 파일들은 보드에 넣을 수 없어요/);
    assert.equal((await toastTexts()).length, 0, 'nothing is said in a second place');
    const after = await board();
    assert.equal(after.pages.length, before.pages.length);
    assert.equal(after.ledger?.changes?.length ?? 0, before.ledger?.changes?.length ?? 0, 'no change was recorded');
    await page.keyboard.press('Escape');
    await sheet.waitFor({state: 'detached'});
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

async function installHandOver(handed: {grant: string; name: string; html: string}[], extra: NativeMock = {}) {
  await installNativeMock(extra);
  await rig.page.evaluate(`(() => {
    const handed = ${JSON.stringify(handed)};
    window.__TAKES__ = 0;
    const inner = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args = {}) => {
      if (cmd === 'html_import_take') { window.__TAKES__++; return handed.splice(0).map(h => ({grant: h.grant, names: [h.name], overflow: 0})); }
      if (cmd === 'html_project_describe' && window.__FILES_BY_GRANT__[args.grant]) { return {issues: [], folders: [{grant: args.grant, name: args.grant, names: [window.__FILES_BY_GRANT__[args.grant].name], overflow: 0, issues: []}]}; }
      if (cmd === 'html_import_read' && window.__FILES_BY_GRANT__[args.grant]) return new TextEncoder().encode(window.__FILES_BY_GRANT__[args.grant].html).buffer;
      return inner(cmd, args);
    };
    window.__FILES_BY_GRANT__ = Object.fromEntries(handed.map(h => [h.grant, h]));
  })()`);
}

test('files macOS hands over together open one sheet with all of them', async () => {
  const {page} = rig;
  await installHandOver([{grant: 'o1', name: 'one.html', html: '<title>First handed</title>'}, {grant: 'o2', name: 'two.html', html: '<title>Second handed</title>'}]);
  await page.evaluate('scene.htmlOpened()');
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  const text = await sheet.innerText();
  assert.match(text, /First handed/);
  assert.match(text, /Second handed/);
  assert.equal(await page.locator('#modal-root [data-bring-in-sheet]').count(), 1);
});

test('a hand-over that arrives while a bring-in runs waits until it ends, then opens; it never replaces the running one', async () => {
  const {page} = rig;
  await installHandOver([{grant: 'o1', name: 'late.html', html: '<title>Handed late</title>'}], {
    publishDelayMs: 400,
    pick: {tree: {issues: [], folders: [
      {grant: 'root', name: '묶음', names: [], overflow: 0, issues: []},
      {grant: 'c1', name: '가', directory: '가', names: ['a.html'], overflow: 0, issues: []},
      {grant: 'c2', name: '나', directory: '나', names: ['b.html'], overflow: 0, issues: []},
    ]}},
    files: {c1: {'a.html': '<img src="1.png">'}, c2: {'b.html': '<img src="2.png">'}},
    media: {c1: {'1.png': {sha: '1'.repeat(64), bytes: 9, mime: 'image/png'}}, c2: {'2.png': {sha: '2'.repeat(64), bytes: 9, mime: 'image/png'}}},
  });
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const tree = page.locator('#modal-root [data-bring-in-sheet="tree"]');
  await tree.waitFor({state: 'visible'});
  await tree.locator('[data-action="bring-in-apply"]').click();
  await page.locator('#modal-root .ui-bi-busy').waitFor({state: 'visible'});
  await page.evaluate('scene.htmlOpened()');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => (window as any).__TAKES__), 0, 'nothing is taken while the bring-in runs');
  assert.equal(await page.locator('#modal-root [data-action="bring-in-stop"]').count(), 1, 'the running bring-in keeps its Stop');
  const look = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await look.waitFor({state: 'visible', timeout: 20000});
  assert.match(await look.innerText(), /Handed late/);
  assert.equal(await page.evaluate(() => (window as any).__TAKES__), 1);
  // It opened after the landing had gone where it goes, so it plans for where the person now is.
  assert.ok(await page.locator('.folio-home').isVisible(), 'the two new boards were landed on Home first');
  assert.ok((await toastTexts()).some(t => t.text.includes('보드 2개를 만들었어요.')));
  await look.locator('[data-action="bring-in-apply"]').click();
  await look.waitFor({state: 'detached'});
  assert.ok((await library()).entries.some((e: any) => e.project.pages.some((p: any) => p.name === 'Handed late')), 'the handed page lands where the sheet said');
});

test('a new board name that a kept board already has is refused in the sheet before anything is spent, and the person can change it and press again', async () => {
  const {page} = rig;
  await installNativeMock(twoPageFolder);
  await page.evaluate('scene.edit()');
  const here = await board();
  assert.ok((await library()).entries.some((e: any) => e.project.name === here.name), 'the board in view is kept under its name');
  await page.evaluate('scene.home()');
  await page.locator('.folio-bring-in > summary').click();
  await page.locator('.folio-bring-in [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  const name = page.locator('#bring-in-board-name');
  const apply = sheet.locator('[data-action="bring-in-apply"]');
  await name.fill(here.name);
  assert.equal(await apply.isDisabled(), true, 'the primary cannot be pressed with a name that is taken');
  assert.equal(await page.locator('#bring-in-name-why').innerText(), `"${here.name}" 보드가 이미 있어요. 다른 이름을 지어 주세요.`);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'bring-in-board-name', 'the person keeps typing where they were');
  await name.fill('봄 시안');
  assert.equal(await apply.isDisabled(), false);
  assert.equal(await page.locator('#bring-in-name-why').isHidden(), true);
  await apply.click();
  await sheet.waitFor({state: 'detached'});
  assert.ok((await library()).entries.some((e: any) => e.project.name === '봄 시안'));
});

test('what goes wrong while choosing or looking again is said in the person\'s language', async () => {
  const {page} = rig;
  await page.evaluate(() => localStorage.setItem('aphrodite-ui-language', 'en'));
  await page.reload();
  await page.evaluate('scene.board("Autumn orders")');
  await installNativeMock(twoPageFolder);
  await page.evaluate(`(() => { const inner = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = async (cmd, args = {}) => {
    if (cmd === 'html_project_pick' && window.__EXPIRE_PICK__) throw 'expired_grant';
    if (cmd === 'html_import_read' && window.__EXPIRE_READ__) throw 'expired_grant';
    return inner(cmd, args); }; })()`);
  const expired = 'File access expired while you were looking. Choose the file or folder again.';
  await page.evaluate(() => { (window as any).__EXPIRE_PICK__ = true; });
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent?.includes('File access expired'));
  assert.ok((await toastTexts()).some(t => t.text.includes(expired)));
  await page.evaluate(() => { (window as any).__EXPIRE_PICK__ = false; });
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  await page.evaluate(() => { (window as any).__EXPIRE_READ__ = true; });
  await page.evaluate(() => { document.querySelector('#toast')!.innerHTML = ''; });
  await sheet.locator('[data-action="bring-in-where"][data-where="new"]').click();
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent?.includes('File access expired'));
  const said = await toastTexts();
  assert.ok(!said.some(t => /[가-힣]/.test(t.text)), 'no Korean in an English window');
  await page.waitForFunction(() => !document.querySelector('#modal-root [data-action="bring-in-apply"]')?.hasAttribute('disabled'));
  assert.equal(await sheet.locator('[data-action="bring-in-where"][data-where="current"]').getAttribute('aria-checked'), 'true', 'the sheet stays on the plan it shows');
});

async function countCalls() {
  await rig.page.evaluate(() => {
    const w = window as any;
    w.__CALLS__ = {};
    const inner = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (cmd: string, args: unknown) => { w.__CALLS__[cmd] = (w.__CALLS__[cmd] ?? 0) + 1; return inner(cmd, args); };
  });
  return async () => rig.page.evaluate(() => (window as any).__CALLS__ as Record<string, number>);
}
const libraryText = () => rig.page.evaluate(() => localStorage.getItem('aphrodite-project-library-v1'));

test('nothing lands before the press: no file is published, no change is recorded, the library is as it was and no board is made', async () => {
  const {page} = rig;
  await installNativeMock(twoPageFolder);
  await page.evaluate('scene.edit()');
  const calls = await countCalls();
  const before = await board(), kept = await libraryText();
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  await sheet.locator('[data-action="bring-in-where"][data-where="new"]').click();
  await page.waitForFunction(() => document.querySelector('#modal-root [data-action="bring-in-apply"]')?.textContent === '새 보드 만들기');
  await page.keyboard.press('Escape');
  await sheet.waitFor({state: 'detached'});
  const seen = await calls();
  assert.ok((seen.html_import_read ?? 0) > 0, 'the pages were read to be shown');
  assert.equal(seen.html_project_publish ?? 0, 0, 'no file was published');
  assert.equal(seen.html_project_check ?? 0, 0, 'no grant was spent on landing');
  const after = await board();
  assert.equal(after.ledger?.changes?.length ?? 0, before.ledger?.changes?.length ?? 0, 'no change was recorded');
  assert.deepEqual(after.pages.map((p: any) => p.id), before.pages.map((p: any) => p.id));
  assert.equal(await libraryText(), kept, 'the library is as it was: no board was made');
});

test('one undo takes the whole bring-in back: pages and their places as before, the undo recorded as undoing that one change', async () => {
  const {page} = rig;
  await installNativeMock(twoPageFolder);
  const before = await board();
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  await sheet.locator('[data-action="bring-in-apply"]').click();
  await sheet.waitFor({state: 'detached'});
  const landed = await board();
  assert.equal(landed.pages.length, before.pages.length + 2);
  const brought = landed.ledger.changes.at(-1);
  assert.equal(brought.source, 'board:import-html');
  assert.equal(landed.ledger.changes.length, (before.ledger?.changes?.length ?? 0) + 1, 'the bring-in is one change');
  await page.locator('#toast [data-action="undo"]').click();
  const back = await board();
  assert.deepEqual(back.pages, before.pages, 'the pages are as they were');
  assert.deepEqual(back.space.frames, before.space.frames, 'and so are their places on the board');
  assert.equal(back.ledger.changes.at(-1).undoes, brought.seq, 'one undo, recorded as undoing the bring-in');
});

test('Stop: the boards already made are whole, and the boards not started do not exist', async () => {
  const {page} = rig;
  await installNativeMock({
    publishDelayMs: 300,
    pick: {tree: {issues: [], folders: [
      {grant: 'root', name: '묶음', names: [], overflow: 0, issues: []},
      {grant: 'c1', name: '가 폴더', directory: '가 폴더', names: ['a1.html', 'a2.html'], overflow: 0, issues: []},
      {grant: 'c2', name: '나 폴더', directory: '나 폴더', names: ['b.html'], overflow: 0, issues: []},
      {grant: 'c3', name: '다 폴더', directory: '다 폴더', names: ['c.html'], overflow: 0, issues: []},
    ]}},
    files: {c1: {'a1.html': '<img src="1.png">', 'a2.html': '<p>2</p>'}, c2: {'b.html': '<img src="2.png">'}, c3: {'c.html': '<img src="3.png">'}},
    media: {c1: {'1.png': {sha: '1'.repeat(64), bytes: 9, mime: 'image/png'}}, c2: {'2.png': {sha: '2'.repeat(64), bytes: 9, mime: 'image/png'}}, c3: {'3.png': {sha: '3'.repeat(64), bytes: 9, mime: 'image/png'}}},
  });
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="tree"]');
  await sheet.waitFor({state: 'visible'});
  await sheet.locator('[data-action="bring-in-apply"]').click();
  await sheet.locator('[data-action="bring-in-stop"]').click();
  await page.waitForFunction(() => !!document.querySelector('#modal-root [data-bring-in-outcome="partial"]'));
  const rows = await page.evaluate(() => [...document.querySelectorAll('#modal-root .ui-bi-res')].map(li => ({name: li.querySelector('b')?.textContent, done: li.classList.contains('is-done')})));
  const entries = (await library()).entries.map((e: any) => e.project);
  const made = rows.filter(r => r.done).map(r => r.name), notMade = rows.filter(r => !r.done).map(r => r.name);
  assert.ok(made.length >= 1 && notMade.length >= 1, JSON.stringify(rows));
  const planned: Record<string, number> = {'가 폴더': 2, '나 폴더': 1, '다 폴더': 1};
  for (const name of made) {
    const kept = entries.find((p: any) => p.name === name);
    assert.ok(kept, `${name} was made and kept`);
    assert.equal(kept.pages.length, planned[name!], `${name} is whole`);
  }
  for (const name of notMade) assert.ok(!entries.some((p: any) => p.name === name), `${name} was not started and does not exist`);
  assert.match(await page.locator('#modal-root [data-bring-in-outcome]').innerText(), made.length === 1 ? /보드 1개를 만들고 멈췄어요/ : /보드 \d+개를 만들고 멈췄어요/);
});

test('each bring-in handler checks for itself that a person pressed it, even past the gate in front of it', async () => {
  const {page} = rig;
  const press = (act: string, data: Record<string, string> = {}) => page.evaluate(([a, d]) => (window as any).scene.agentPress(a, d).then(() => 'quiet', (e: unknown) => `threw ${String(e)}`), [act, data] as const);
  await installNativeMock({...twoPageFolder, publishDelayMs: 300, pick: {...twoPageFolder.pick, treeLater: {issues: [], folders: [
    {grant: 'root', name: '묶음', names: [], overflow: 0, issues: []},
    {grant: 'c1', name: '가', directory: '가', names: ['a.html'], overflow: 0, issues: []},
    {grant: 'c2', name: '나', directory: '나', names: ['b.html'], overflow: 0, issues: []},
  ]}}, files: {...twoPageFolder.files, c1: {'a.html': '<img src="1.png">'}, c2: {'b.html': '<img src="2.png">'}},
  media: {...twoPageFolder.media, c1: {'1.png': {sha: '1'.repeat(64), bytes: 9, mime: 'image/png'}}, c2: {'2.png': {sha: '2'.repeat(64), bytes: 9, mime: 'image/png'}}}});
  const calls = await countCalls();
  for (const act of ['pick-html', 'pick-folder']) assert.equal(await press(act), 'quiet', `${act} is refused by its handler before anything runs`);
  assert.equal((await calls()).html_project_pick ?? 0, 0, 'no picker opened for an agent');
  assert.equal(await page.locator('input[data-upload]').count(), 0, 'no browser picker either');

  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  const before = await board();
  assert.equal(await press('bring-in-where', {where: 'new'}), 'quiet');
  await page.waitForTimeout(200);
  assert.equal(await sheet.locator('[data-action="bring-in-where"][data-where="current"]').getAttribute('aria-checked'), 'true', 'an agent did not switch where it goes');
  assert.equal(await press('bring-in-apply'), 'quiet');
  assert.equal((await board()).pages.length, before.pages.length, 'an agent landed nothing');
  assert.equal(await sheet.count(), 1, 'the person\'s sheet is still open');
  await page.keyboard.press('Escape');

  await page.evaluate(() => { const p = (window as any).__MOCK_IMPORT__.pick; p.tree = p.treeLater; });
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const tree = page.locator('#modal-root [data-bring-in-sheet="tree"]');
  await tree.waitFor({state: 'visible'});
  await tree.locator('[data-action="bring-in-apply"]').click();
  await page.locator('#modal-root [data-action="bring-in-stop"]').waitFor({state: 'visible'});
  assert.equal(await press('bring-in-stop'), 'quiet');
  await page.waitForFunction(() => !document.querySelector('#modal-root .ui-bi-busy'), null, {timeout: 20000});
  assert.equal(await page.locator('#modal-root [data-bring-in-outcome]').count(), 0, 'an agent did not stop the person\'s bring-in: every board was made');
});

test('on a view-only board a dropped page keeps no byte and changes nothing, and a board locked while the sheet is open is not written to', async () => {
  const {page} = rig;
  const dir = await mkdtemp(join(tmpdir(), 'l2a-locked-'));
  try {
    const id = (await board()).id;
    await page.evaluate(([i]) => (window as any).scene.storeLock(i, true), [id]);
    await page.evaluate('scene.redraw()');
    await page.evaluate('scene.watchFileWrites()');
    const before = await board();
    await writeFile(join(dir, 'locked.html'), '<title>Locked drop</title><p>x</p>');
    await dropOnBoard([join(dir, 'locked.html')]);
    const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
    await sheet.waitFor({state: 'visible'});
    const here = sheet.locator('[data-action="bring-in-where"][data-where="current"]');
    assert.equal(await here.getAttribute('aria-disabled'), 'true');
    assert.equal(await sheet.locator('[data-action="bring-in-apply"]').innerText(), '새 보드 만들기');
    await here.click({force: true});
    await page.waitForTimeout(150);
    assert.equal(await sheet.locator('[data-action="bring-in-where"][data-where="new"]').getAttribute('aria-checked'), 'true');
    await page.keyboard.press('Escape');
    await sheet.waitFor({state: 'detached'});
    const after = await board();
    assert.equal(after.ledger?.changes?.length ?? 0, before.ledger?.changes?.length ?? 0);
    assert.equal(after.pages.length, before.pages.length);
    assert.equal(await page.evaluate('scene.fileWrites()'), 0, 'no byte was kept');

    // Unlocked while the sheet opens on this board, locked before the press: the press writes nothing.
    await page.evaluate(([i]) => (window as any).scene.storeLock(i, false), [id]);
    await page.evaluate('scene.redraw()');
    await installNativeMock(twoPageFolder);
    await page.locator('.ui-rail [data-pop="rail-file"]').click();
    await page.locator('.ui-pop [data-action="pick-folder"]').click();
    await sheet.waitFor({state: 'visible'});
    assert.equal(await sheet.locator('[data-action="bring-in-apply"]').innerText(), '이 보드에 넣기');
    await page.evaluate(([i]) => (window as any).scene.storeLock(i, true), [id]);
    await sheet.locator('[data-action="bring-in-apply"]').click();
    await page.waitForTimeout(400);
    assert.ok((await toastTexts()).some(t => t.text.includes('보기 전용이라 고치지 않았어요.')), 'the person is told the board is View only');
    assert.equal(await page.locator('#modal-root [data-bring-in-outcome]').count(), 0, 'nothing was tried on it');
    const locked = await board();
    assert.equal(locked.pages.length, before.pages.length, 'nothing landed on the locked board');
    assert.equal(locked.ledger?.changes?.length ?? 0, before.ledger?.changes?.length ?? 0);
    assert.equal(await page.evaluate('scene.fileWrites()'), 0);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('a board that fills while the sheet is open is not chosen again: "이 보드에" then says why, and the sheet stays on new boards', async () => {
  const {page} = rig;
  await installNativeMock(twoPageFolder);
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  await sheet.locator('[data-action="bring-in-where"][data-where="new"]').click();
  await page.waitForFunction(() => document.querySelector('#modal-root [data-action="bring-in-apply"]')?.textContent === '새 보드 만들기');
  await page.evaluate('scene.fillPages()');
  await sheet.locator('[data-action="bring-in-where"][data-where="current"]').click();
  await page.waitForFunction(() => document.querySelector('#modal-root [data-where="current"]')?.getAttribute('aria-disabled') === 'true');
  assert.equal(await sheet.locator('[data-action="bring-in-where"][data-where="current"]').getAttribute('data-why'), '이 보드에는 이미 페이지가 30개 있어서 더 놓을 수 없어요.');
  assert.equal(await sheet.locator('[data-action="bring-in-where"][data-where="new"]').getAttribute('aria-checked'), 'true');
  assert.equal(await sheet.locator('[data-action="bring-in-apply"]').innerText(), '새 보드 만들기');
});

const busyTree: NativeMock = {
    publishDelayMs: 1500,
    pick: {tree: {issues: [], folders: [
      {grant: 'root', name: '묶음', names: [], overflow: 0, issues: []},
      {grant: 'c1', name: '가', directory: '가', names: ['a.html'], overflow: 0, issues: []},
      {grant: 'c2', name: '나', directory: '나', names: ['b.html'], overflow: 0, issues: []},
      {grant: 'c3', name: '다', directory: '다', names: ['c.html'], overflow: 0, issues: []},
    ]}},
    files: {c1: {'a.html': '<img src="1.png">'}, c2: {'b.html': '<img src="2.png">'}, c3: {'c.html': '<img src="3.png">'}},
    media: {c1: {'1.png': {sha: '1'.repeat(64), bytes: 9, mime: 'image/png'}}, c2: {'2.png': {sha: '2'.repeat(64), bytes: 9, mime: 'image/png'}}, c3: {'3.png': {sha: '3'.repeat(64), bytes: 9, mime: 'image/png'}}},
  };

test('nothing opens over a running bring-in and the board is not left, by any key, page view or an earlier Undo (fix 2 M-a)', async () => {
  const {page} = rig;
  await installNativeMock({...twoPageFolder, ...busyTree, pick: {...twoPageFolder.pick, treeLater: busyTree.pick!.tree}, files: {...twoPageFolder.files, ...busyTree.files}, media: {...twoPageFolder.media, ...busyTree.media}});
  // An earlier bring-in leaves an Undo in a notice.
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const look = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await look.waitFor({state: 'visible'});
  await look.locator('[data-action="bring-in-apply"]').click();
  await look.waitFor({state: 'detached'});
  const landed = await board();
  await page.evaluate(() => { const p = (window as any).__MOCK_IMPORT__.pick; p.tree = p.treeLater; });
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const tree = page.locator('#modal-root [data-bring-in-sheet="tree"]');
  await tree.waitFor({state: 'visible'});
  await tree.locator('[data-action="bring-in-apply"]').click();
  await page.locator('#modal-root .ui-bi-busy').waitFor({state: 'visible'});
  for (const key of ['Meta+Alt+k', 'Control+Alt+k', 'Meta+Shift+k', 'Meta+Alt+/', 'Control+Alt+/', 'Meta+k', 'Meta+/']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(80);
    assert.equal(await page.locator('#command-search').count(), 0, key + ' opens no quick actions over the bring-in');
    assert.equal(await page.locator('.ui-keys-modal').count(), 0, key + ' opens no shortcuts sheet');
    assert.equal(await page.locator('#modal-root [data-action="bring-in-stop"]').count(), 1, 'Stop is still there after ' + key);
  }
  await page.evaluate('scene.page()');
  assert.equal(await page.locator('#page-view-root .page-view').count(), 0, 'no page is seen on its own over the bring-in');
  await page.evaluate(() => (document.querySelector('#toast [data-action="undo"]') as HTMLElement | null)?.click());
  await page.waitForTimeout(150);
  assert.equal((await board()).pages.length, landed.pages.length, 'an earlier Undo changes nothing while the bring-in runs (L-d)');
  await page.waitForFunction(() => !document.querySelector('#modal-root .ui-bi-busy'), null, {timeout: 30000});
  assert.equal(await page.locator('#modal-root [data-bring-in-outcome]').count(), 0, 'the bring-in ended whole');
});

test('from Home, a running bring-in is not left for a board, by an agent press or by a link (fix 2 M-a)', async () => {
  const {page} = rig;
  await installNativeMock(busyTree);
  await page.evaluate('scene.edit()');
  const id = (await board()).id;
  await page.evaluate('scene.home()');
  await page.evaluate("scene.resetDoor(['claude-code'], true)");
  await page.locator('.folio-bring-in > summary').click();
  await page.locator('.folio-bring-in [data-action="pick-folder"]').click();
  const tree = page.locator('#modal-root [data-bring-in-sheet="tree"]');
  await tree.waitFor({state: 'visible'});
  await tree.locator('[data-action="bring-in-apply"]').click();
  await page.locator('#modal-root .ui-bi-busy').waitFor({state: 'visible'});
  const reply = await page.evaluate(i => (window as any).aphroditeAgent.run('act', {action: 'hub-open', data: {id: i}}, 'claude-code', 'loopback'), id);
  assert.notEqual(reply.ok, true, JSON.stringify(reply));
  void page.evaluate(i => (window as any).scene.followLink(i), id);
  await page.waitForTimeout(300);
  assert.ok(await page.locator('.folio-home').isVisible(), 'still on Home');
  assert.equal(await page.locator('#modal-root [data-action="bring-in-stop"]').count(), 1, 'the bring-in still runs with its Stop');
  await page.waitForFunction(() => !document.querySelector('#modal-root .ui-bi-busy'), null, {timeout: 30000});
});

test('a mixed drop promises only the undo it gives: one undo takes the pages, the picture placed first needs one more (fix 2 M-b)', async () => {
  const {page} = rig;
  const dir = await mkdtemp(join(tmpdir(), 'l2a-undo-'));
  try {
    // Bytes of its own: a picture whose bytes an earlier test of this run already kept fails to measure in this rig (see STATUS).
    await writeFile(join(dir, 'dot.png'), Buffer.concat([DOT_PNG, Buffer.from([0xab])]));
    await writeFile(join(dir, 'page.html'), '<title>Dropped Page</title><p>Hello</p>');
    const before = await board();
    await dropOnBoard([join(dir, 'dot.png'), join(dir, 'page.html')]);
    const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
    await sheet.waitFor({state: 'visible'});
    const note = (await sheet.locator('.ui-bi-foot-note').innerText()).trim();
    assert.equal(note, '넣은 뒤 ⌘Z 한 번이면 페이지가 빠져요. 먼저 놓인 그림·영상은 ⌘Z 한 번을 더 눌러야 빠져요.');
    await sheet.locator('[data-action="bring-in-apply"]').click();
    await sheet.waitFor({state: 'detached'});
    assert.equal((await board()).pages.length, before.pages.length + 2);
    await page.locator('#toast [data-action="undo"]').click();
    const once = await board();
    assert.equal(once.pages.length, before.pages.length + 1, 'one undo takes the page back out');
    assert.ok(!once.pages.some((p: any) => p.name === 'Dropped Page'));
    assert.ok(once.pages.some((p: any) => p.kind === 'media'), 'the picture is still there, as the sheet said');
    await page.locator('#canvas-scroll').click({position: {x: 5, y: 5}});
    await page.keyboard.press('Meta+z');
    assert.equal((await board()).pages.length, before.pages.length, 'one more undo takes the picture');
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('on a view-only board a mixed drop answers once, naming the picture with the lock sentence (fix 2 L-a)', async () => {
  const {page} = rig;
  const dir = await mkdtemp(join(tmpdir(), 'l2a-lockmix-'));
  try {
    const id = (await board()).id;
    await page.evaluate(([i]) => (window as any).scene.storeLock(i, true), [id]);
    await page.evaluate('scene.redraw()');
    await writeFile(join(dir, 'dot.png'), DOT_PNG);
    await writeFile(join(dir, 'page.html'), '<title>Locked</title><p>x</p>');
    await dropOnBoard([join(dir, 'dot.png'), join(dir, 'page.html')]);
    const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
    await sheet.waitFor({state: 'visible'});
    assert.match(await sheet.innerText(), /dot\.png: 보기 전용이라 고치지 않았어요\./);
    assert.deepEqual(await toastTexts(), [], 'nothing is said in a second place');
    await page.keyboard.press('Escape');
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('a picture past the twelve placed at a time is named with why (fix 2 L-b)', async () => {
  const {page} = rig;
  const dir = await mkdtemp(join(tmpdir(), 'l2a-thirteen-'));
  try {
    const paths: string[] = [];
    for (let i = 1; i <= 13; i++) { const p = join(dir, 'p' + String(i).padStart(2, '0') + '.png'); await writeFile(p, Buffer.concat([DOT_PNG, Buffer.from([i])])); paths.push(p); }
    await writeFile(join(dir, 'page.html'), '<title>Thirteen</title><p>x</p>');
    await dropOnBoard([...paths, join(dir, 'page.html')]);
    const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
    await sheet.waitFor({state: 'visible'});
    const text = await sheet.innerText();
    assert.match(text, /함께 놓은 그림·영상 12개는 이미 보드에 놓았어요/);
    assert.match(text, /p13\.png: 그림·영상은 한 번에 12개까지 놓여요\. 이 파일들은 다시 놓아 주세요\./);
    await page.keyboard.press('Escape');
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('a folder whose inner folders hold no pages is one board, and its inner folders are named as not looked through, as the native one-folder read says (fix 2 #4)', async () => {
  const {page} = rig;
  await installNativeMock({
    pick: {tree: {issues: [], folders: [{grant: 'site', name: '사이트', names: ['index.html'], overflow: 0, issues: []}]}},
    describe: {site: {issues: [], folders: [{grant: 'site', name: '사이트', names: ['index.html'], overflow: 0, issues: [{name: 'blog', code: 'depth_limit'}]}]}},
    files: {site: {'index.html': '<title>Home</title><p>x</p>'}},
  });
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  assert.match(await sheet.innerText(), /blog/);
  assert.match(await sheet.innerText(), /안쪽 폴더 "blog"의 파일은 살펴보지 않았어요/);
});

async function holdDiskWrites() {
  await rig.page.evaluate(() => {
    const w = window as any, inner = w.__TAURI_INTERNALS__.invoke;
    w.__HOLD_WRITE__ = false;
    w.__TAURI_INTERNALS__.invoke = (cmd: string, args: any = {}) => {
      if (cmd === 'workspace_read') return Promise.resolve({revision: 0, path: '/held', data: null});
      if (cmd === 'workspace_write') return w.__HOLD_WRITE__ ? new Promise(yes => { w.finishWrite = () => { w.__HOLD_WRITE__ = false; yes(args.expected + 1); }; }) : Promise.resolve(args.expected + 1);
      return inner(cmd, args);
    };
    w.scene.attachDisk();
  });
}

test('a new-board landing waits for the board in view to be left and the disk to catch up, and a hand-over waits with it (fix 2 #5: L6, bringInLanding)', async () => {
  const {page} = rig;
  await installHandOver([{grant: 'o1', name: 'late.html', html: '<title>Handed during landing</title>'}], twoPageFolder);
  await holdDiskWrites();
  const here = (await board()).id;
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  await page.locator('.ui-pop [data-action="pick-folder"]').click();
  const sheet = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await sheet.waitFor({state: 'visible'});
  await sheet.locator('[data-action="bring-in-where"][data-where="new"]').click();
  await page.waitForFunction(() => document.querySelector('#modal-root [data-action="bring-in-apply"]')?.textContent === '새 보드 만들기');
  await page.evaluate(() => { (window as any).__HOLD_WRITE__ = true; });
  await sheet.locator('[data-action="bring-in-apply"]').click();
  await page.waitForFunction(() => typeof (window as any).finishWrite === 'function', null, {timeout: 10000});
  await page.waitForTimeout(400);
  assert.equal((await board()).id, here, 'the new board does not open before the disk has caught up');
  await page.evaluate('scene.htmlOpened()');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#modal-root [data-bring-in-sheet]').count(), 0, 'a hand-over waits while the landing is under way');
  await page.evaluate(() => (window as any).finishWrite());
  await page.waitForFunction(h => JSON.parse((window as any).scene.boardJson()).id !== h, here, {timeout: 10000});
  const handed = page.locator('#modal-root [data-bring-in-sheet="look"]');
  await handed.waitFor({state: 'visible', timeout: 10000});
  assert.match(await handed.innerText(), /Handed during landing/);
  assert.equal(await handed.locator('[data-action="bring-in-apply"]').innerText(), '이 보드에 넣기', 'it plans for the board the landing opened');
});
