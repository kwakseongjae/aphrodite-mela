import {before, after, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N7b: slimmed help menu, keyboard shortcuts sheet on ⌘/, bare ? and / open nothing on the board. */
let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.close(); });
beforeEach(async () => {
  if (rig.page.url() !== 'about:blank') await rig.page.evaluate(() => localStorage.clear());
  await rig.page.setViewportSize({width: 1440, height: 900});
  await rig.page.goto('http://localhost/');
  await rig.page.evaluate('scene.board()');
});

test('⌘/ and Ctrl+/ open and close the shortcuts sheet from anywhere including a focused text field', async () => {
  const {page} = rig;
  // From the board at rest: Meta+/ opens, Meta+/ closes.
  await page.keyboard.press('Meta+Slash');
  const modal = page.locator('#modal-root .ui-keys-modal');
  await modal.waitFor();
  assert.equal(await modal.count(), 1);
  assert.equal(await modal.locator('input').count(), 0, 'no search field');
  assert.equal(await modal.locator('[title]').count(), 0, 'no browser-default tooltip');
  assert.equal(await modal.locator('.ui-keys-group').count(), 4, 'four groups');
  await page.keyboard.press('Meta+Slash');
  assert.equal(await page.locator('#modal-root .modal').count(), 0, 'Meta+/ closes when already open');

  // From a focused text field (#request-text): Ctrl+/ opens, Esc closes and returns focus.
  const request = page.locator('#request-text');
  await request.focus();
  assert.ok(await request.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Control+Slash');
  await modal.waitFor();
  assert.equal(await modal.count(), 1, 'Ctrl+/ opens from a focused textarea');
  // Focus stays inside on Tab.
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => !!document.activeElement?.closest('#modal-root .ui-keys-modal')), 'Tab keeps focus inside');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal-root .modal').count(), 0, 'Esc closes the sheet');
  assert.ok(await request.evaluate(el => el === document.activeElement), 'focus returns to the text field');
});

test('bare ? and / open nothing on the board, / stays in the request bar, and / on Home focuses search', async () => {
  const {page} = rig;
  await page.mouse.click(720, 450);
  await page.keyboard.press('?');
  assert.equal(await page.locator('#modal-root .modal').count(), 0, 'bare ? opens nothing');
  await page.keyboard.press('/');
  assert.equal(await page.locator('#modal-root .modal').count(), 0, 'bare / opens nothing on the board');

  // Typing / in the request bar leaves / in the text.
  const request = page.locator('#request-text');
  await request.focus();
  await page.keyboard.type('/skill');
  assert.equal(await request.inputValue(), '/skill');
  assert.equal(await page.locator('#modal-root .modal').count(), 0);

  // ⌘K still opens Quick actions.
  await page.keyboard.press('Meta+k');
  await page.locator('#command-search').waitFor();
  await page.keyboard.press('Escape');

  // Home's / still focuses #project-search, while ⌘/ on Home focuses nothing and opens nothing.
  await page.evaluate('scene.home()');
  await page.evaluate(() => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', {key: '/', code: 'Slash', metaKey: true, bubbles: true, cancelable: true}));
  });
  assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'project-search', '⌘/ on Home does not focus search');
  assert.equal(await page.locator('#modal-root .modal').count(), 0, '⌘/ on Home opens no dialog');
  await page.keyboard.press('/');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'project-search');
});

test('European layouts zoom out on ⌘− (key:"-", code:"Slash") and open the sheet on ⌘⇧7 (key:"/", code:"Digit7"), while ⇧⌘/ opens nothing', async () => {
  const {page} = rig;
  const readZoom = () => page.evaluate(() => Number((document.getElementById('app')?.dataset.camera ?? '0,0,1').split(',')[2]));
  const sendKey = (init: {key: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean}) => page.evaluate(ev => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, cancelable: true, ...ev}));
  }, init);

  // European ⌘− arrives as key:'-', code:'Slash': must zoom out and open nothing.
  const zoomBefore = await readZoom();
  await sendKey({key: '-', code: 'Slash', metaKey: true});
  assert.equal(await page.locator('#modal-root .modal').count(), 0, '⌘− on European layout opens no sheet');
  assert.ok((await readZoom()) < zoomBefore, '⌘− on European layout zooms out');

  // US ⇧⌘/ arrives as key:'?', code:'Slash', shiftKey:true: must open nothing.
  await sendKey({key: '?', code: 'Slash', shiftKey: true, metaKey: true});
  assert.equal(await page.locator('#modal-root .modal').count(), 0, '⇧⌘/ opens nothing');

  // German ⌘⇧7 arrives as key:'/', code:'Digit7', shiftKey:true: must open and close the sheet.
  await sendKey({key: '/', code: 'Digit7', shiftKey: true, metaKey: true});
  await page.locator('#modal-root .ui-keys-modal').waitFor();
  assert.equal(await page.locator('#modal-root .ui-keys-modal').count(), 1, 'German ⌘⇧7 opens the sheet');
  await sendKey({key: '/', code: 'Digit7', shiftKey: true, metaKey: true});
  assert.equal(await page.locator('#modal-root .modal').count(), 0, 'German ⌘⇧7 closes the sheet');

  // IME / dead key with code:'Slash' and non-single-char key still opens the sheet.
  await sendKey({key: 'Dead', code: 'Slash', metaKey: true});
  await page.locator('#modal-root .ui-keys-modal').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal-root .modal').count(), 0);
});

test('the editor help menu has the 9 rows in order, opens the sheet on ⌘/, and Home has 3 rows', async () => {
  const {page} = rig;
  // Switch to Korean to verify Korean labels and order.
  await page.evaluate('scene.welcome()');
  await page.locator('#modal-root [data-action="set-language"][data-lang="ko"]').click();
  await page.keyboard.press('Escape');

  await page.locator('.help-fab > [data-pop="help"]').click();
  const menu = page.locator('.ui-pop[data-pop-menu="help"]');
  await menu.waitFor();
  const rows = await menu.locator('.ui-menu-item').evaluateAll(els =>
    els.map(el => ({
      action: (el as HTMLElement).dataset.action ?? el.getAttribute('href'),
      text: el.querySelector('span')?.textContent ?? '',
      key: el.querySelector('.ui-menu-key')?.textContent ?? '',
    })),
  );
  assert.equal(rows.length, 9, 'editor help menu has exactly 9 rows including the three theme rows');
  assert.deepEqual(rows.slice(0, 6), [
    {action: 'commands', text: '빠른 실행', key: '⌘K'},
    {action: 'shortcuts', text: '키보드 단축키', key: '⌘/'},
    {action: 'brand-kit', text: '브랜드 키트', key: ''},
    {action: 'https://github.com/kwakseongjae/aphrodite-mela/releases', text: '릴리스 노트', key: ''},
    {action: 'https://github.com/kwakseongjae/aphrodite-mela/issues', text: '문제 신고', key: ''},
    {action: 'language-settings', text: '언어', key: ''},
  ]);

  // Pressing the shortcuts row opens the sheet and closes the menu.
  await menu.locator('[data-action="shortcuts"]').click();
  assert.equal(await menu.count(), 0, 'menu closes');
  await page.locator('#modal-root .ui-keys-modal').waitFor();
  assert.equal(await page.locator('#modal-title').textContent(), '키보드 단축키');
  await page.keyboard.press('Escape');

  // Home help menu has 3 rows, no taste, no shortcuts.
  await page.evaluate('scene.home()');
  await page.locator('details.folio-help > summary').click();
  const homeRows = await page.locator('details.folio-help .ui-menu-item').evaluateAll(els =>
    els.map(el => ({
      action: (el as HTMLElement).dataset.action ?? el.getAttribute('href'),
      text: el.querySelector('span')?.textContent ?? '',
    })),
  );
  assert.deepEqual(homeRows, [
    {action: 'brand-kit', text: '브랜드 키트'},
    {action: 'https://github.com/kwakseongjae/aphrodite-mela/releases', text: '릴리스 노트'},
    {action: 'https://github.com/kwakseongjae/aphrodite-mela/issues', text: '문제 신고'},
  ]);
});

test('stored assembly runs in localStorage are never read (by getItem, key, Object.keys, or bracket access) or deleted across boot, Home, Archive, and a board', async () => {
  const {page} = rig;
  await page.evaluate('scene.edit()');
  const projectId = await page.evaluate(() => JSON.parse(localStorage.getItem('aphrodite-project-library-v1')!).entries[0].project.id as string);
  const legacyRun = JSON.stringify({
    schema: 'aphrodite.assembly-run/1',
    id: 'run-kept-1',
    startedAt: '2026-11-01T00:00:00.000Z',
    status: 'assembling',
    intent: 'kept user data',
    modelLabel: 'manual',
    projectId,
    initialRevision: 'abc',
    environment: {width: 1440, height: 900, appVersion: '0.1.0'},
    events: [{seq: 1, at: '2026-11-01T00:00:01.000Z', kind: 'run:started', pageId: 'p1', revision: 'abc', details: {}}],
    dropped: 0,
    usage: null,
    recording: null,
  });
  await page.evaluate(raw => {
    localStorage.setItem('aphrodite-assembly-latest', raw);
    localStorage.setItem('aphrodite-assembly-run:run-kept-1', raw);
  }, legacyRun);
  const watchPage = await page.context().newPage();
  await watchPage.setViewportSize({width: 1440, height: 900});
  // Wrap window.localStorage in a Proxy AND hook Storage.prototype so every read path (getItem,
  // key, Object.keys/entries/values/for..in, bracket/named property access, `in`, or prototype.call) is seen.
  await watchPage.addInitScript(`(() => {
    const reads = [];
    const real = window.localStorage;
    const origGet = Storage.prototype.getItem;
    const origKey = Storage.prototype.key;
    const note = (kind, k) => {
      if (typeof k === 'string' && k.startsWith('aphrodite-assembly-')) reads.push(kind + ':' + k);
    };
    Storage.prototype.getItem = function (k) {
      note('getItem', String(k));
      return origGet.call(this, k);
    };
    Storage.prototype.key = function (i) {
      const k = origKey.call(this, i);
      note('key', k);
      return k;
    };
    const proxy = new Proxy(real, {
      get(target, prop) {
        note('prop', prop);
        const val = Reflect.get(target, prop, target);
        return typeof val === 'function' ? val.bind(target) : val;
      },
      ownKeys(target) {
        const keys = Reflect.ownKeys(target);
        for (const k of keys) note('ownKeys', k);
        return keys;
      },
      getOwnPropertyDescriptor(target, prop) {
        note('desc', prop);
        return Reflect.getOwnPropertyDescriptor(target, prop);
      },
      has(target, prop) {
        note('in', prop);
        return Reflect.has(target, prop);
      },
    });
    Object.defineProperty(window, 'localStorage', { configurable: true, enumerable: true, get: () => proxy });
    window.__assemblyWatch = { reads, readRaw: k => origGet.call(real, k) };
  })();`);
  try {
    // Boot app with stored runs present, visit Home, open a board, open Assets/Archive.
    await watchPage.goto('http://localhost/');
    await watchPage.evaluate('scene.home()');
    await watchPage.locator('.folio-home, .ui-home').first().waitFor();
    await watchPage.evaluate('scene.board()');
    await watchPage.evaluate('scene.edit()');
    await watchPage.evaluate("scene.view('assets')");
    await watchPage.keyboard.press('Meta+k');
    await watchPage.locator('#command-search').waitFor();
    await watchPage.locator('#command-search').fill('Archive');
    await watchPage.locator('#command-list .ui-quick-row[data-action="tab"][data-tab="archive"].is-active').waitFor();
    await watchPage.keyboard.press('Enter');

    const after = await watchPage.evaluate(async () => {
      const w = (window as unknown as {__assemblyWatch: {reads: string[]; readRaw: (k: string) => string | null}}).__assemblyWatch;
      const readsBeforeSelfCheck = [...w.reads];
      // Self-check: every read path (key(), getItem(), Object.keys(), bracket read, and `in`) is caught.
      const scanned: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('aphrodite-assembly-')) scanned.push(k);
      }
      localStorage.getItem('aphrodite-assembly-latest');
      const enumKeys = Object.keys(localStorage).filter(k => k.startsWith('aphrodite-assembly-')).sort();
      const bracketRead = (localStorage as unknown as Record<string, string | undefined>)['aphrodite-assembly-latest'];
      const hasIn = 'aphrodite-assembly-run:run-kept-1' in localStorage;
      const readsAfterSelfCheck = [...w.reads];
      return {
        readsBeforeSelfCheck,
        readsAfterSelfCheck,
        scanned: scanned.sort(),
        enumKeys,
        bracketRead,
        hasIn,
        latest: w.readRaw('aphrodite-assembly-latest'),
        run: w.readRaw('aphrodite-assembly-run:run-kept-1'),
        receipts: (await (window as unknown as {aphroditeAgent: {run: (k: string) => Promise<{receipts: unknown[]}>}}).aphroditeAgent.run('state')).receipts,
      };
    });
    assert.deepEqual(after.readsBeforeSelfCheck, [], 'starting the app, opening Home, the archive, and a board performs zero reads of aphrodite-assembly-*');
    assert.deepEqual(after.scanned, ['aphrodite-assembly-latest', 'aphrodite-assembly-run:run-kept-1'], 'instrumentation self-check sees both keys via key()');
    assert.deepEqual(after.enumKeys, ['aphrodite-assembly-latest', 'aphrodite-assembly-run:run-kept-1'], 'instrumentation self-check sees both keys via Object.keys()');
    assert.equal(after.bracketRead, legacyRun, 'bracket read returns the stored value');
    assert.equal(after.hasIn, true, '`in` check sees the stored key');
    assert.ok(after.readsAfterSelfCheck.includes('getItem:aphrodite-assembly-latest'), 'instrumentation catches getItem');
    assert.ok(after.readsAfterSelfCheck.includes('key:aphrodite-assembly-run:run-kept-1'), 'instrumentation catches key() prefix scan');
    assert.ok(after.readsAfterSelfCheck.includes('ownKeys:aphrodite-assembly-latest'), 'instrumentation catches Object.keys(localStorage)');
    assert.ok(after.readsAfterSelfCheck.includes('prop:aphrodite-assembly-latest'), 'instrumentation catches localStorage[...] bracket read');
    assert.ok(after.readsAfterSelfCheck.includes('in:aphrodite-assembly-run:run-kept-1'), 'instrumentation catches `in localStorage`');
    assert.equal(after.latest, legacyRun, 'aphrodite-assembly-latest is untouched (neither resumed nor deleted)');
    assert.equal(after.run, legacyRun, 'aphrodite-assembly-run:* is untouched');
    assert.deepEqual(after.receipts, [], 'no stored assembly run is loaded into memory');

    const taste = await watchPage.evaluate(() =>
      (window as unknown as {aphroditeAgent: {run: (k: string) => Promise<{consent: string; taste: unknown; note: string}>}}).aphroditeAgent.run('taste'),
    );
    assert.deepEqual(taste, {
      consent: 'off',
      taste: null,
      note: 'This person has not turned taste on. There is nothing recorded — write in your own judgement, and do not ask them to turn it on.',
    }, 'agent taste read answers off in the browser bridge too');
  } finally {
    await watchPage.close();
  }
});

test('Quick actions finds Keyboard shortcuts by 단축키/shortcuts and opens the sheet; the sheet fits and scrolls in 1280×720 and 1024×640 windows', async () => {
  const {page} = rig;
  await page.keyboard.press('Meta+k');
  const search = page.locator('#command-search');
  await search.waitFor();
  await search.fill('shortcuts');
  const hit = page.locator('#command-list .ui-quick-row[data-action="shortcuts"].is-active');
  await hit.waitFor();
  assert.equal(await page.locator('#command-list .ui-quick-row').first().getAttribute('data-action'), 'shortcuts');
  await page.keyboard.press('Enter');
  await page.locator('#modal-root .ui-keys-modal').waitFor();
  await page.keyboard.press('Escape');

  await page.keyboard.press('Meta+k');
  await search.waitFor();
  await search.fill('단축키');
  await hit.waitFor();
  await page.keyboard.press('Enter');
  await page.locator('#modal-root .ui-keys-modal').waitFor();
  await page.keyboard.press('Escape');

  for (const lang of ['ko', 'en'] as const) {
    await page.evaluate(l => { localStorage.setItem('aphrodite-ui-language', l); }, lang);
    await page.reload();
    await page.evaluate('scene.board()');

    // 1280×720: nothing scrolls, no fade.
    await page.setViewportSize({width: 1280, height: 720});
    await page.keyboard.press('Meta+Slash');
    const modal = page.locator('#modal-root .ui-keys-modal');
    await modal.waitFor();
    const fit1280 = await page.evaluate(() => {
      const m = document.querySelector<HTMLElement>('#modal-root .ui-keys-modal')!;
      const body = m.querySelector<HTMLElement>('.ui-modal-body')!;
      const mr = m.getBoundingClientRect();
      return {
        inWindow: mr.left >= 0 && mr.top >= 0 && mr.right <= 1280.5 && mr.bottom <= 720.5,
        noHorizOverflow: body.scrollWidth <= body.clientWidth + 1,
        noVertScroll: body.scrollHeight <= body.clientHeight + 1,
        hasMore: m.classList.contains('has-more'),
        fadeOpacity: Number(getComputedStyle(m, '::after').opacity),
      };
    });
    assert.deepEqual(fit1280, {inWindow: true, noHorizOverflow: true, noVertScroll: true, hasMore: false, fadeOpacity: 0}, `${lang} sheet at 1280×720 does not scroll and shows no fade`);
    await page.keyboard.press('Escape');

    // 1024×640: scrolls, shows bottom fade (computed ::after opacity > 0 after transition) at top, opacity 0 at the end.
    await page.setViewportSize({width: 1024, height: 640});
    await page.keyboard.press('Meta+Slash');
    await modal.waitFor();
    await page.waitForFunction(() => {
      const m = document.querySelector<HTMLElement>('#modal-root .ui-keys-modal');
      return !!m && Number(getComputedStyle(m, '::after').opacity) > 0.9;
    }, undefined, {timeout: 2000});
    const topState = await page.evaluate(() => {
      const m = document.querySelector<HTMLElement>('#modal-root .ui-keys-modal')!;
      const body = m.querySelector<HTMLElement>('.ui-modal-body')!;
      const mr = m.getBoundingClientRect();
      const after = getComputedStyle(m, '::after');
      const topOpacity = Number(after.opacity);
      const topFadeBg = after.backgroundImage;
      const topHasMore = m.classList.contains('has-more');
      body.scrollTop = body.scrollHeight;
      body.dispatchEvent(new Event('scroll'));
      const lastNote = m.querySelectorAll<HTMLElement>('.ui-keys-note');
      const lr = lastNote[lastNote.length - 1].getBoundingClientRect();
      return {
        inWindow: mr.left >= 0 && mr.top >= 0 && mr.right <= 1024.5 && mr.bottom <= 640.5,
        noHorizOverflow: body.scrollWidth <= body.clientWidth + 1,
        scrolls: body.scrollHeight > body.clientHeight + 1,
        topHasMore,
        topOpacity,
        hasGradient: /linear-gradient/.test(topFadeBg),
        bottomHasMore: m.classList.contains('has-more'),
        bottomNoteVisibleAfterScroll: lr.bottom <= mr.bottom + 0.5,
      };
    });
    await page.waitForFunction(() => {
      const m = document.querySelector<HTMLElement>('#modal-root .ui-keys-modal');
      return !!m && Number(getComputedStyle(m, '::after').opacity) === 0;
    }, undefined, {timeout: 2000});
    const bottomOpacity = await page.evaluate(() => Number(getComputedStyle(document.querySelector<HTMLElement>('#modal-root .ui-keys-modal')!, '::after').opacity));
    assert.ok(topState.topOpacity > 0, `${lang} sheet at 1024×640 ::after computed opacity is above 0 when more content lies below (got ${topState.topOpacity})`);
    assert.equal(bottomOpacity, 0, `${lang} sheet at 1024×640 ::after computed opacity drops to 0 at the bottom`);
    assert.deepEqual({
      inWindow: topState.inWindow,
      noHorizOverflow: topState.noHorizOverflow,
      scrolls: topState.scrolls,
      topHasMore: topState.topHasMore,
      hasGradient: topState.hasGradient,
      bottomHasMore: topState.bottomHasMore,
      bottomNoteVisibleAfterScroll: topState.bottomNoteVisibleAfterScroll,
    }, {
      inWindow: true,
      noHorizOverflow: true,
      scrolls: true,
      topHasMore: true,
      hasGradient: true,
      bottomHasMore: false,
      bottomNoteVisibleAfterScroll: true,
    }, `${lang} sheet at 1024×640 shows bottom fade at top and hides it at the end`);
    await page.keyboard.press('Escape');
  }
});

test('the shortcuts sheet focuses its named dialog container synchronously on open in both languages and follows set-language', async () => {
  const {page} = rig;
  for (const lang of ['ko', 'en'] as const) {
    await page.evaluate(l => { localStorage.setItem('aphrodite-ui-language', l); }, lang);
    await page.reload();
    await page.evaluate('scene.board()');

    // Observe the activeElement at the microtask right when .ui-keys-modal mounts (before any setTimeout(0)).
    await page.evaluate(() => {
      (window as unknown as {__openFocus?: {tag: string; cls: string; role: string; labelledBy: string; behindFocused: boolean}}).__openFocus = undefined;
      const root = document.getElementById('modal-root')!;
      new MutationObserver(() => {
        const m = root.querySelector<HTMLElement>('.ui-keys-modal');
        if (!m) return;
        const active = document.activeElement as HTMLElement | null;
        (window as unknown as {__openFocus?: unknown}).__openFocus = {
          tag: active?.tagName ?? '',
          cls: active?.className ?? '',
          role: active?.getAttribute('role') ?? '',
          labelledBy: active?.getAttribute('aria-labelledby') ?? '',
          behindFocused: !!document.getElementById('app')?.contains(active),
        };
      }).observe(root, {childList: true});
    });

    // 1. Opened by ⌘/ from the request bar.
    const request = page.locator('#request-text');
    await request.focus();
    await page.keyboard.press('Meta+Slash');
    await page.locator('#modal-root .ui-keys-modal').waitFor();
    const byKey = await page.evaluate(() => (window as unknown as {__openFocus: unknown}).__openFocus);
    assert.deepEqual(byKey, {
      tag: 'SECTION',
      cls: 'modal ui-modal ui-keys-modal',
      role: 'dialog',
      labelledBy: 'modal-title',
      behindFocused: false,
    }, `${lang} ⌘/ focuses the named sheet container synchronously`);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.action), 'close-modal', `${lang} Tab moves inside sheet`);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => !!document.activeElement?.closest('#modal-root .ui-keys-modal')), true, `${lang} second Tab stays inside sheet`);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'request-text', `${lang} Escape returns focus to request bar`);

    // 2. Opened from the Help menu row (by keyboard Enter).
    await page.evaluate(() => { (window as unknown as {__openFocus?: unknown}).__openFocus = undefined; });
    await page.locator('.help-fab > [data-pop="help"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('.ui-pop[data-pop-menu="help"]').waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.locator('#modal-root .ui-keys-modal').waitFor();
    const byMenu = await page.evaluate(() => (window as unknown as {__openFocus: unknown}).__openFocus);
    assert.deepEqual(byMenu, {
      tag: 'SECTION',
      cls: 'modal ui-modal ui-keys-modal',
      role: 'dialog',
      labelledBy: 'modal-title',
      behindFocused: false,
    }, `${lang} Help menu row focuses the named sheet container synchronously`);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.matches('.help-fab > [data-pop="help"]')), true, `${lang} Escape returns focus to Help trigger`);
  }

  // 3. Agents are refused set-language (403); a person-side set-language redraws the open sheet and still restores focus to the original opener.
  await page.evaluate('scene.mark()');
  await page.locator('#request-text').focus();
  await page.keyboard.press('Meta+Slash');
  await page.locator('#modal-root .ui-keys-modal').waitFor();
  assert.equal(await page.locator('#modal-title').textContent(), 'Keyboard shortcuts');
  const refusedLang = await page.evaluate(() => (window as unknown as {aphroditeAgent: {run: (k: string, p: unknown) => Promise<{status?: number}>}}).aphroditeAgent.run('act', {action: 'set-language', data: {lang: 'ko'}}));
  assert.equal(refusedLang.status, 403, 'agent act set-language is refused (not in the six agentPress controls)');
  assert.equal(await page.locator('#modal-title').textContent(), 'Keyboard shortcuts', 'refused agent set-language leaves the open sheet unchanged');
  const setLang = (lang: 'ko' | 'en') => page.evaluate(l => {
    const b = document.createElement('button'); b.dataset.action = 'set-language'; b.dataset.lang = l;
    document.body.append(b); b.click(); b.remove();
  }, lang);
  await setLang('ko');
  assert.equal(await page.locator('#modal-title').textContent(), '키보드 단축키', 'open sheet redraws into Korean on set-language');
  assert.match(await page.locator('#modal-root .ui-keys-modal').innerText(), /보드에서 움직이기/);
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('ui-keys-modal')), true, 'focus stays on the sheet container after redraw');
  await setLang('en');
  assert.equal(await page.locator('#modal-title').textContent(), 'Keyboard shortcuts', 'open sheet redraws back into English');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'request-text', 'closing after language redraw still returns focus to request bar');
});

test('the rail blocks menu shows Get Vibe with its quiet second line in both languages and leaves other rows unchanged', async () => {
  const {page} = rig;
  for (const [lang, expectedSub] of [['ko', '샘플 문구와 그림 채우기'], ['en', 'Fill sample copy and images']] as const) {
    await page.evaluate(l => { localStorage.setItem('aphrodite-ui-language', l); }, lang);
    await page.reload();
    await page.evaluate('scene.board()');
    await page.locator('.ui-rail [data-pop="rail-block"]').click();
    const menu = page.locator('.ui-pop[data-pop-menu="rail-block"]');
    await menu.waitFor();
    const rows = await menu.locator('.ui-menu-item').evaluateAll(els => els.map(el => {
      const sub = el.querySelector<HTMLElement>('.ui-menu-sub');
      const name = el.querySelector<HTMLElement>('.ui-menu-name') ?? el.querySelector<HTMLElement>('span');
      const itemStyle = getComputedStyle(el);
      const subStyle = sub ? getComputedStyle(sub) : null;
      return {
        action: (el as HTMLElement).dataset.action ?? '',
        name: name?.textContent ?? '',
        sub: sub?.textContent ?? '',
        subSmaller: subStyle ? parseFloat(subStyle.fontSize) < parseFloat(itemStyle.fontSize) : false,
        subQuieter: subStyle ? subStyle.color !== itemStyle.color : false,
      };
    }));
    assert.deepEqual(rows.map(r => ({action: r.action, sub: r.sub})), [
      {action: 'component-explorer', sub: ''},
      {action: 'reference', sub: ''},
      {action: 'autofill', sub: expectedSub},
    ], `${lang} rail-block shows second line only on Get Vibe`);
    const vibe = rows.find(r => r.action === 'autofill')!;
    assert.equal(vibe.name, 'Get Vibe');
    assert.equal(vibe.subSmaller, true, `${lang} second line is smaller than row title`);
    assert.equal(vibe.subQuieter, true, `${lang} second line is quieter than row title`);
    await page.keyboard.press('Escape');
  }
});

test('closing a dialog after a set-language redraw returns focus to the replacement data-pop or data-action control', async () => {
  const {page} = rig;
  await page.evaluate('scene.mark()');
  const setLang = (lang: 'ko' | 'en') => page.evaluate(l => {
    const b = document.createElement('button'); b.dataset.action = 'set-language'; b.dataset.lang = l;
    document.body.append(b); b.click(); b.remove();
  }, lang);

  // 1. Shortcuts sheet opened from the Help button (data-pop="help"), redrawn by set-language, then closed with Esc.
  await page.locator('.help-fab > [data-pop="help"]').focus();
  await page.keyboard.press('Enter');
  await page.locator('.ui-pop[data-pop-menu="help"]').waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.locator('#modal-root .ui-keys-modal').waitFor();
  await setLang('ko');
  assert.equal(await page.locator('#modal-title').textContent(), '키보드 단축키');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal-root .modal').count(), 0);
  assert.equal(
    await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.matches('.help-fab > [data-pop="help"]')),
    true,
    'shortcuts sheet returns focus to the redrawn Help button (data-pop="help"), not body',
  );

  // 2. Another dialog (Export) opened from a data-action button, redrawn by set-language, then closed with Esc.
  await page.locator('.ui-cluster-right [data-action="export"]').focus();
  await page.keyboard.press('Enter');
  await page.locator('#modal-root .modal').waitFor();
  await setLang('en');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal-root .modal').count(), 0);
  assert.equal(
    await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.matches('.ui-cluster-right [data-action="export"]')),
    true,
    'Export dialog returns focus to the redrawn Export button (data-action="export"), not body',
  );
});

test('focus returns only to the exact same control after a redraw (two-button empty Home, removed item, and toast restoreFocus)', async () => {
  const {page} = rig;
  await page.evaluate('scene.mark()');

  // Prepare a one-board library JSON snapshot so we can transition empty Home -> non-empty Home during a dialog/toast.
  await page.evaluate("scene.board('Saved board'); scene.edit();");
  const oneBoardJson = await page.evaluate(() => localStorage.getItem('aphrodite-project-library-v1')!);

  // 1. Two-button empty Home: header "New board" vs empty-state "Create your first board" (both data-action="new-project").
  await page.evaluate(() => localStorage.clear());
  await page.goto('http://localhost/');
  await page.evaluate('scene.board(); scene.home();');
  assert.equal(await page.locator('[data-action="new-project"]').count(), 2, 'empty Home has two new-project buttons');

  const emptyNew = page.locator('.ui-empty [data-action="new-project"]');
  await emptyNew.focus();
  await page.keyboard.press('Enter');
  await page.locator('#new-project-form').waitFor();
  await page.evaluate('scene.redraw()');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal-root .modal').count(), 0);
  assert.equal(
    await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.matches('.ui-empty [data-action="new-project"]')),
    true,
    'closing New board after empty Home redraw returns focus to Create your first board, not header New board',
  );

  // When the empty state disappears while the dialog is open, focus must NOT jump to header "New board".
  await emptyNew.focus();
  await page.keyboard.press('Enter');
  await page.locator('#new-project-form').waitFor();
  await page.evaluate(json => { (window as unknown as {scene: {disk: (s: string) => void; reloadDisk: () => Promise<void>}}).scene.disk(json); return (window as unknown as {scene: {reloadDisk: () => Promise<void>}}).scene.reloadDisk(); }, oneBoardJson);
  assert.equal(await page.locator('.ui-empty [data-action="new-project"]').count(), 0, 'empty state is gone after board arrives');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal-root .modal').count(), 0);
  assert.equal(
    await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.matches('.ui-heading [data-action="new-project"]')),
    false,
    'when Create your first board is gone, focus must not jump to header New board',
  );

  // Shared restoreFocus path (toast dismissal) on two-button empty Home: returns to Create your first board on redraw, never guesses header New board when removed.
  await page.evaluate(() => localStorage.clear());
  await page.goto('http://localhost/');
  await page.evaluate('scene.board(); scene.home();');
  await page.locator('.ui-empty [data-action="new-project"]').focus();
  await page.evaluate('scene.toast()');
  await page.locator('#toast button').last().focus();
  await page.evaluate('scene.redraw()');
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#toast button').count(), 0);
  assert.equal(
    await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.matches('.ui-empty [data-action="new-project"]')),
    true,
    'toast dismissal after empty Home redraw returns focus to Create your first board, not header New board',
  );

  await page.locator('.ui-empty [data-action="new-project"]').focus();
  await page.evaluate('scene.toast()');
  await page.locator('#toast button').last().focus();
  await page.evaluate(json => { (window as unknown as {scene: {disk: (s: string) => void; reloadDisk: () => Promise<void>}}).scene.disk(json); return (window as unknown as {scene: {reloadDisk: () => Promise<void>}}).scene.reloadDisk(); }, oneBoardJson);
  await page.locator('#toast button').last().focus();
  while (await page.locator('#toast button').count()) {
    await page.locator('#toast button').last().focus();
    await page.keyboard.press('Space');
  }
  assert.equal(
    await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.matches('.ui-heading [data-action="new-project"]')),
    false,
    'toast dismissal when Create your first board is gone must not jump to header New board',
  );

  // 2. Opener whose item was removed: focus a layer row [data-action="select"][data-id="..."], open shortcuts sheet, agent deletes that block, press Esc -> focus must NOT jump to another layer row.
  const applyAsAgent = (ops: unknown[], reason: string) => page.evaluate(async ([o, r]) => {
    const run = (window as unknown as {aphroditeAgent: {run: (k: string, p: unknown, c: string) => Promise<Record<string, unknown>>}}).aphroditeAgent.run;
    const c = await run('contract', {}, 'claude-code') as {active_page_id: string; revision: string};
    return await run('apply', {page_id: c.active_page_id, base_revision: c.revision, ops: o, reason: r}, 'claude-code') as {ok?: boolean; error?: string};
  }, [ops, reason] as const);
  await page.evaluate(() => localStorage.clear());
  await page.goto('http://localhost/');
  await page.evaluate('scene.board(); scene.mark();');
  const add1 = await applyAsAgent([{op: 'add', component_kind: 'cta'}], 'Add second block for test');
  assert.equal(add1.ok, true, add1.error);
  await page.evaluate("scene.view('layers')");
  const layerIds = await page.locator('.layer-list [data-action="select"][data-id]').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.id!));
  assert.ok(layerIds.length >= 2, 'layers list has at least two rows');
  const targetId = layerIds[layerIds.length - 1];

  await page.locator(`.layer-list [data-action="select"][data-id="${targetId}"]`).focus();
  await page.evaluate('scene.welcome()');
  await page.locator('#modal-root .modal').waitFor();
  const del = await applyAsAgent([{op: 'delete', block_id: targetId}], 'Remove focused layer');
  assert.equal(del.ok, true, del.error);
  assert.equal(await page.locator(`.layer-list [data-action="select"][data-id="${targetId}"]`).count(), 0, 'deleted layer row is gone');
  assert.ok(await page.locator('.layer-list [data-action="select"][data-id]').count() >= 1, 'other layer rows remain visible');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal-root .modal').count(), 0);
  assert.equal(
    await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.matches('.layer-list [data-action="select"]')),
    false,
    'closing a dialog after its opener layer item was removed must not focus a different layer row',
  );

  // Toast dismissal after focused layer item was removed also refuses to jump to another layer row.
  await page.evaluate(() => localStorage.clear());
  await page.goto('http://localhost/');
  await page.evaluate('scene.board(); scene.mark();');
  const add2 = await applyAsAgent([{op: 'add', component_kind: 'cta'}], 'Add second block for toast test');
  assert.equal(add2.ok, true, add2.error);
  await page.evaluate("scene.view('layers')");
  const toastLayerIds = await page.locator('.layer-list [data-action="select"][data-id]').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.id!));
  const toastTargetId = toastLayerIds[toastLayerIds.length - 1];
  await page.locator(`.layer-list [data-action="select"][data-id="${toastTargetId}"]`).focus();
  await page.evaluate('scene.toast()');
  await page.locator('#toast button').last().focus();
  const del2 = await applyAsAgent([{op: 'delete', block_id: toastTargetId}], 'Remove focused layer during toast');
  assert.equal(del2.ok, true, del2.error);
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#toast button').count(), 0);
  assert.equal(
    await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.matches('.layer-list [data-action="select"]')),
    false,
    'dismissing a toast after the focused layer item was removed must not focus a different layer row',
  );
});
