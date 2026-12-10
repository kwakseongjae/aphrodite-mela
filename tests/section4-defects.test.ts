import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {importDesignMarkdown, initialProject, parseProject} from '../src/model';
import {keyboardBrowser} from './support/keyboard-browser';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;
before(async () => { rig = await keyboardBrowser(); });
after(async () => { await rig?.close(); });

const runAgent = (page: Awaited<ReturnType<typeof keyboardBrowser>>['page'], kind: string, payload: Record<string, unknown> = {}, caller = 'claude-code') =>
  page.evaluate(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, ${JSON.stringify(caller)}, 'loopback')`) as Promise<Record<string, any>>;

async function personClickAction(page: Awaited<ReturnType<typeof keyboardBrowser>>['page'], action: string, data: Record<string, string> = {}) {
  await page.evaluate(([act, d]) => {
    const b = document.createElement('button');
    b.id = 'sec4-person-probe';
    b.dataset.action = act;
    for (const [k, v] of Object.entries(d)) b.dataset[k] = v;
    Object.assign(b.style, {position: 'fixed', left: '0', top: '0', width: '24px', height: '24px', zIndex: '2147483647'});
    document.body.append(b);
  }, [action, data] as const);
  await page.locator('#sec4-person-probe').click();
  await page.evaluate(() => document.querySelector('#sec4-person-probe')?.remove());
}

test('a theme draft is cleared when switching boards; proposal-export downloads only on its own board and proposal-apply leaves another board unchanged (Neon H3, Opus M1)', async () => {
  const {page} = rig;
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('http://localhost/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
  await page.goto('http://localhost/');
  await page.locator('[data-action="welcome-sample"]').click();
  await page.locator('.space-frame.active').waitFor();
  // Use a clean board with one plain CTA block (no /assets/* images) so hasSectionPage() is true and exportBundle completes inside keyboardBrowser (positive control).
  await page.evaluate("scene.board('Board A'); scene.resetDoor(['claude-code'], false)");
  const aContract = await runAgent(page, 'contract');
  const boardAId = aContract.project.project_id as string;
  const seedA = await runAgent(page, 'apply', {
    reason: 'Seed a plain CTA block without sample assets.',
    base_revision: aContract.revision,
    page_id: aContract.active_page_id,
    ops: [{op: 'add', component_kind: 'cta'}],
  });
  assert.equal(seedA.ok, true, JSON.stringify(seedA));

  // Person opens theme review on Board A, picks the blue draft (#2255cc), captures it, proves proposal-export downloads on Board A, then closes.
  await personClickAction(page, 'theme-review');
  await page.locator('#modal-root [data-action="proposal-blue"]').click();
  assert.equal(await page.evaluate('scene.captureThemeDraft()'), boardAId, 'Board A has an open theme draft');
  const positiveDownload = page.waitForEvent('download', {timeout: 5000});
  await personClickAction(page, 'proposal-export');
  const dl = await positiveDownload;
  assert.equal(dl.suggestedFilename(), 'aphrodite-theme-draft.zip', 'positive control: proposal-export downloads on the board the draft belongs to');
  assert.equal((await page.locator('#toast').innerText()).trim(), '', 'positive control export raises no error toast');
  await page.keyboard.press('Escape');

  // Switching to Board B clears themeDraft so Board A's draft never follows the person.
  await page.evaluate("scene.board('Board B')");
  const boardBBefore = await runAgent(page, 'contract');
  assert.notEqual(boardBBefore.project.project_id, boardAId);
  const boardBAccentBefore = (await runAgent(page, 'state')).state.accent as string;
  assert.notEqual(boardBAccentBefore, '#2255cc');
  assert.equal(await page.evaluate('scene.themeDraftProject()'), null, 'openProject() must clear themeDraft');

  // Re-seed Board A's stale themeDraft while Board B is open and exercise proposal-apply & proposal-export as the person.
  // Note: applyThemeProposal (src/design/theme-proposal.ts) checks proposal.projectId !== project.id itself,
  // so src/main.ts's early return on proposal-apply cannot be isolated from the model guard; we assert Board B
  // stays unchanged and what the person is told (#toast stays silent — neither applied nor thrown).
  assert.equal(await page.evaluate('scene.restoreThemeDraft()'), boardAId, 'stale Board A themeDraft is present on Board B');
  let downloaded = false;
  const onDownload = () => { downloaded = true; };
  page.on('download', onDownload);
  try {
    const seqBefore = (await runAgent(page, 'state')).seq as number;
    await personClickAction(page, 'proposal-apply');
    await personClickAction(page, 'proposal-export');
    await page.waitForTimeout(300);
    assert.equal((await runAgent(page, 'state')).seq, seqBefore, 'proposal-apply refuses stale Board A draft on Board B');
    assert.equal((await runAgent(page, 'state')).state.accent, boardBAccentBefore, 'Board B accent stays untouched');
    assert.equal((await page.locator('#toast').innerText()).trim(), '', 'stale proposal-apply/export on Board B shows no applied or error toast to the person');
    assert.equal(downloaded, false, 'proposal-export refuses stale Board A draft on Board B');
  } finally {
    page.off('download', onDownload);
  }
});

test('a delayed loadLocalLibrary from Board A finishing after switching to Board B is dropped and Board B loads its own (Opus L5)', async () => {
  const desk = await keyboardBrowser();
  try {
    await desk.page.addInitScript(`(() => {
      window.__libCalls = [];
      window.__pendingBoardA = null;
      window.__boardAId = null;
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: (cmd, args) => {
          if (cmd === 'image_library_list') {
            window.__libCalls.push(args || {});
            const proj = args && args.project;
            if (proj && proj === window.__boardAId) {
              return new Promise(resolve => {
                window.__pendingBoardA = () => resolve({
                  dir: '/mock/images',
                  images: [{id: 'aaaaaaaaaaaaaaaa', scope: proj, name: 'BoardAOnly.png', width: 100, height: 100, bytes: 128, mime: 'image/png', modified: 1}],
                });
              });
            }
            if (proj) {
              return Promise.resolve({
                dir: '/mock/images',
                images: [{id: 'bbbbbbbbbbbbbbbb', scope: proj, name: 'BoardBOnly.png', width: 100, height: 100, bytes: 128, mime: 'image/png', modified: 1}],
              });
            }
            return Promise.resolve({dir: '/mock/images', images: []});
          }
          if (cmd === 'image_library_read') return Promise.resolve({mime: 'image/png', base64: 'iVBORw0KGgo='});
          if (cmd === 'workspace_read') return Promise.resolve({revision: 0, path: '/tmp/test', data: null});
          if (cmd === 'workspace_write') return Promise.resolve({revision: 1});
          if (cmd === 'agent_bridge_start') return Promise.resolve({port: 0, token: 't', file: '/tmp/e'});
          if (cmd === 'opened_take') return Promise.resolve({links: [], files: []});
          if (cmd === 'plugin:event|listen') return Promise.resolve(1);
          return Promise.resolve({});
        },
      };
    })();`);
    await desk.page.goto('http://localhost/');
    await desk.page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
    await desk.page.goto('http://localhost/');
    await desk.page.waitForFunction(() => Boolean((window as any).aphroditeAgent));

    // Open Board A (sample board with section pages) and start its Local tab fetch (held pending).
    await desk.page.evaluate('scene.board()');
    const boardAId = (await runAgent(desk.page, 'contract')).project.project_id as string;
    await desk.page.evaluate(id => { (window as any).__boardAId = id; }, boardAId);
    await desk.page.evaluate("scene.view('assets')");
    await desk.page.locator('[data-action="tab"][data-tab="assets"]').click();
    await desk.page.locator('[data-action="asset-category"][data-category="local"]').click();
    await desk.page.waitForFunction(() => typeof (window as any).__pendingBoardA === 'function');

    // Switch to Board B (and give it a section block so the Assets panel renders) while Board A's read is still in flight, then let Board A's delayed read resolve.
    await desk.page.evaluate("scene.board('Race Board B'); scene.resetDoor(['claude-code'], false)");
    const bContract = await runAgent(desk.page, 'contract');
    const boardBId = bContract.project.project_id as string;
    assert.notEqual(boardBId, boardAId);
    const addB = await runAgent(desk.page, 'apply', {
      reason: 'Seed section block on Board B.',
      base_revision: bContract.revision,
      page_id: bContract.active_page_id,
      ops: [{op: 'add', component_kind: 'hero'}],
    });
    assert.equal(addB.ok, true, JSON.stringify(addB));
    await desk.page.evaluate(() => { (window as any).__pendingBoardA(); });
    await desk.page.waitForTimeout(50);

    // Delayed Board A reply must have been dropped; localLibrary must still be undefined.
    assert.equal(await desk.page.evaluate('scene.localLib()'), undefined, 'delayed Board A library read must not populate Board B cache');

    // Person opens Board B's Local tab: must fetch {project: boardBId} and display BoardBOnly.png.
    await desk.page.evaluate("scene.view('assets')");
    await desk.page.locator('[data-action="tab"][data-tab="assets"]').click();
    await desk.page.locator('[data-action="asset-category"][data-category="local"]').click();
    await desk.page.waitForTimeout(150);
    const libCalls = await desk.page.evaluate(() => (window as any).__libCalls as Array<Record<string, unknown>>);
    assert.ok(libCalls.some(c => c.project === boardBId), `Board B Local tab must fetch {project: boardBId}, got ${JSON.stringify(libCalls)}`);
    const html = await desk.page.locator('.library-content').innerHTML();
    assert.match(html, /BoardBOnly\.png/, 'Board B Local tab shows Board B image');
    assert.doesNotMatch(html, /BoardAOnly\.png/, 'Board B Local tab never shows Board A image');
  } finally {
    await desk.close();
  }
});

test('an agent library list neither writes the shared cache nor bumps its generation while a person Local tab read is pending (Opus M4)', async () => {
  const desk = await keyboardBrowser();
  try {
    await desk.page.addInitScript(`(() => {
      window.__stagedCalls = [];
      window.__holdReads = false;
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: (cmd, args) => {
          if (cmd === 'image_library_list') {
            if (!window.__holdReads) {
              return Promise.resolve({dir: '/mock/images', images: []});
            }
            return new Promise(resolve => {
              window.__stagedCalls.push({args: args || {}, resolve});
            });
          }
          if (cmd === 'image_library_read') return Promise.resolve({mime: 'image/png', base64: 'iVBORw0KGgo='});
          if (cmd === 'workspace_read') return Promise.resolve({revision: 0, path: '/tmp/test', data: null});
          if (cmd === 'workspace_write') return Promise.resolve({revision: 1});
          if (cmd === 'agent_bridge_start') return Promise.resolve({port: 0, token: 't', file: '/tmp/e'});
          if (cmd === 'opened_take') return Promise.resolve({links: [], files: []});
          if (cmd === 'plugin:event|listen') return Promise.resolve(1);
          return Promise.resolve({});
        },
      };
    })();`);
    await desk.page.goto('http://localhost/');
    await desk.page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'en'); });
    await desk.page.goto('http://localhost/');
    await desk.page.waitForFunction(() => Boolean((window as any).aphroditeAgent));

    // Open a board with sections so Assets -> Local tab is available, and arm staged image_library_list calls.
    await desk.page.evaluate("scene.board(); scene.resetDoor(['claude-code'], false)");
    const boardId = (await runAgent(desk.page, 'contract')).project.project_id as string;
    await desk.page.evaluate(() => { (window as any).__holdReads = true; (window as any).__stagedCalls = []; });

    // 1. Person opens Local tab -> person's image_library_list is pending (index 0).
    await desk.page.evaluate("scene.view('assets')");
    await desk.page.locator('[data-action="tab"][data-tab="assets"]').click();
    await desk.page.locator('[data-action="asset-category"][data-category="local"]').click();
    await desk.page.waitForFunction(() => (window as any).__stagedCalls.length === 1);

    // 2. While person's read is pending, agent sends library list -> agent's image_library_list is pending (index 1).
    const agentPromise = desk.page.evaluate(
      () => (window as any).aphroditeAgent.run('library', {action: 'list'}, 'claude-code', 'loopback'),
    );
    await desk.page.waitForFunction(() => (window as any).__stagedCalls.length === 2);

    // 3. Person's reply resolves FIRST, then agent's reply resolves AFTER.
    await desk.page.evaluate(id => {
      const calls = (window as any).__stagedCalls;
      calls[0].resolve({
        dir: '/mock/images',
        images: [{id: '1111111111111111', scope: id, name: 'PersonPic.png', width: 120, height: 120, bytes: 128, mime: 'image/png', modified: 1}],
      });
    }, boardId);
    await desk.page.waitForTimeout(80);

    await desk.page.evaluate(id => {
      const calls = (window as any).__stagedCalls;
      calls[1].resolve({
        dir: '/mock/images',
        images: [{id: '2222222222222222', scope: id, name: 'AgentOnlyPic.png', width: 120, height: 120, bytes: 128, mime: 'image/png', modified: 2}],
      });
    }, boardId);
    const agentReply = await agentPromise;
    assert.equal(agentReply.ok, true, JSON.stringify(agentReply));
    assert.ok(agentReply.images.some((i: any) => i.name === 'AgentOnlyPic.png'), 'agent receives its own reply');

    // Person's panel must show PersonPic.png (NOT "0 · 0"), and shared localLibrary cache must NOT be overwritten by agent's reply.
    const panelHtml = await desk.page.locator('.library-content').innerHTML();
    assert.match(panelHtml, /PersonPic\.png/, 'person Local tab shows person pictures after agent read');
    assert.doesNotMatch(panelHtml, /AgentOnlyPic\.png/, 'agent read never overwrites person panel');
    const cached = await desk.page.evaluate(() => (window as any).scene.localLib() as {images: Array<{name: string}>} | undefined);
    assert.deepEqual(cached?.images.map(i => i.name), ['PersonPic.png'], 'shared localLibrary cache keeps person result untouched');
  } finally {
    await desk.close();
  }
});

test('errors through leave, guardSwitch, bounded, and saveWorkspaces reach agents in English even in Korean UI while person copy stays Korean (Neon M6, Opus L7)', async () => {
  const {page} = rig;
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('http://localhost/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'ko'); });
  await page.goto('http://localhost/');
  await page.locator('[data-action="welcome-sample"]').click();
  await page.locator('.space-frame.active').waitFor();
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  assert.equal((await runAgent(page, 'state')).state.language, 'ko');

  // Create a second workspace and put a board in it so hub-open must call saveWorkspaces(setActiveWorkspace(...)).
  const otherBoardId = await page.evaluate(() => {
    const wsKey = 'aphrodite-workspaces-v1';
    const libKey = 'aphrodite-project-library-v1';
    const ws = JSON.parse(localStorage.getItem(wsKey) || '{"activeId":"personal","workspaces":[{"id":"personal","name":"Personal"}]}');
    if (!ws.workspaces.some((w: any) => w.id === 'ws-other')) {
      ws.workspaces.push({id: 'ws-other', name: 'Other', color: '#2255cc'});
    }
    localStorage.setItem(wsKey, JSON.stringify(ws));
    const lib = JSON.parse(localStorage.getItem(libKey) || '{"entries":[]}');
    const copy = structuredClone(lib.entries[0]);
    copy.project.id = 'board-in-other-ws';
    copy.project.name = 'Other WS Board';
    copy.workspaceId = 'ws-other';
    lib.entries.push(copy);
    localStorage.setItem(libKey, JSON.stringify(lib));
    return 'board-in-other-ws';
  });
  await page.reload();
  await page.locator('#app').waitFor();
  await page.evaluate("scene.resetDoor(['claude-code'], true)");
  assert.equal((await runAgent(page, 'state')).state.language, 'ko');
  assert.equal((await runAgent(page, 'state')).state.screen, 'home');

  // Make workspace writes fail (simulating quota/storage failure) and call hub-open as an allowed agent.
  await page.evaluate(() => {
    const orig = Storage.prototype.setItem;
    (window as any).__origSetItem = orig;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'aphrodite-workspaces-v1') throw new Error('QuotaExceededError');
      return orig.call(this, k, v);
    };
  });
  try {
    const agentErr = await runAgent(page, 'act', {action: 'hub-open', data: {id: otherBoardId}});
    assert.ok(agentErr.error, `expected error when workspace storage fails: ${JSON.stringify(agentErr)}`);
    assert.doesNotMatch(String(agentErr.error), /[가-힣]/, `agent hub-open workspace error must be English in Korean UI: ${agentErr.error}`);
    assert.match(String(agentErr.error), /workspaces could not be stored/i);

    // Person clicking hub-open on the same failing store still sees Korean toast copy (person copy untouched).
    await personClickAction(page, 'hub-open', {id: otherBoardId});
    await page.waitForTimeout(100);
    const toastText = await page.locator('#toast').innerText();
    assert.match(toastText, /작업 공간을 저장하지 못해/, `person toast stays Korean: ${toastText}`);
  } finally {
    await page.evaluate(() => {
      if ((window as any).__origSetItem) Storage.prototype.setItem = (window as any).__origSetItem;
    });
  }

  // Behavioral check for leave() timeout in Korean UI: agent gets English, person gets Korean.
  await page.evaluate("scene.resetDoor(['claude-code'], true)");
  await page.evaluate(() => {
    const orig = window.setTimeout.bind(window);
    (window as any).__origSetTimeout = orig;
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: any[]) => orig(fn, typeof ms === 'number' && ms >= 10_000 ? 25 : ms, ...args)) as typeof setTimeout;
    (window as any).aphroditeHoldWrites(true);
  });
  try {
    const leaveErr = await runAgent(page, 'act', {action: 'hub-open', data: {id: otherBoardId}});
    assert.ok(leaveErr.error, `expected timeout error from leave(): ${JSON.stringify(leaveErr)}`);
    assert.doesNotMatch(String(leaveErr.error), /[가-힣]/, `agent leave() timeout error must be English in Korean UI: ${leaveErr.error}`);
    assert.match(String(leaveErr.error), /did not finish in 10 seconds/i);

    await personClickAction(page, 'hub-open', {id: otherBoardId});
    await page.waitForFunction(() => /10초 안에 끝나지 않아/.test(document.body.innerText));
  } finally {
    await page.evaluate(() => {
      (window as any).aphroditeHoldWrites(false);
      if ((window as any).__origSetTimeout) window.setTimeout = (window as any).__origSetTimeout;
    });
  }

  // bounded() and guardSwitch() are unreachable by agents, so dead agent=false parameters are removed.
  const mainTs = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(mainTs, /function bounded<T>\([^)]*agent\s*=/, 'unused agent parameter removed from bounded()');
  assert.doesNotMatch(mainTs, /function guardSwitch\([^)]*agent\s*=/, 'unused agent parameter removed from guardSwitch()');
});

test('board 200-limit, system bad radius/markdown, and invalid-project patch errors reach agents in English while person model errors stay Korean (Neon M5, Opus L2)', async () => {
  const {page} = rig;
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('http://localhost/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('aphrodite-ui-language', 'ko'); });
  await page.goto('http://localhost/');
  await page.locator('[data-action="welcome-sample"]').click();
  await page.locator('.space-frame.active').waitFor();
  await page.evaluate("scene.board(); scene.resetDoor(['claude-code'], false)");

  const rev = () => runAgent(page, 'state').then(s => s.revision as string);
  const c0 = await runAgent(page, 'contract');
  const p1 = c0.active_page_id as string;

  // 1. aphrodite_set_design_system on bad radius (50), bad tokens reaching parseProject(..., 'en'), and bad markdown -> English.
  const badRadius = await runAgent(page, 'system', {tokens: {radius: 50}, reason: 'Try radius 50.', base_revision: await rev()});
  assert.ok(badRadius.error, JSON.stringify(badRadius));
  assert.doesNotMatch(String(badRadius.error), /[가-힣]/, `system radius 50 must be English: ${badRadius.error}`);
  assert.match(String(badRadius.error), /radius.*48/i);

  const badTokensModel = await runAgent(page, 'system', {tokens: {description: 5}, reason: 'Try non-text token description.', base_revision: await rev()});
  assert.ok(badTokensModel.error, JSON.stringify(badTokensModel));
  assert.doesNotMatch(String(badTokensModel.error), /[가-힣]/, `system tokens parseProject error must be English: ${badTokensModel.error}`);
  assert.match(String(badTokensModel.error), /Invalid design tokens\./);

  const badMd = await runAgent(page, 'system', {markdown: 'no tokens here', reason: 'Try bad markdown.', base_revision: await rev()});
  assert.ok(badMd.error, JSON.stringify(badMd));
  assert.doesNotMatch(String(badMd.error), /[가-힣]/, `system bad markdown must be English: ${badMd.error}`);
  assert.match(String(badMd.error), /color token|primary: #RRGGBB/i);

  // 2. apply patch leaving project invalid -> English (reference, proposal, system radius).
  for (const [label, patch] of [
    ['bad reference', [{op: 'set', on: 'project', field: 'reference', value: 'javascript:alert(1)'}]],
    ['bad proposal', [{op: 'set', on: 'page', page_id: p1, field: 'proposal', value: {fromPageId: p1, label: 'x', kind: 'bogus'}}]],
    ['bad radius', [{op: 'set', on: 'system', field: 'radius', value: 50}]],
  ] as const) {
    const r = await runAgent(page, 'apply', {reason: `Try ${label}.`, base_revision: await rev(), patch});
    assert.ok(r.error, `${label}: ${JSON.stringify(r)}`);
    assert.doesNotMatch(String(r.error), /[가-힣]/, `patch ${label} must be English: ${r.error}`);
  }

  // Person-facing model errors stay Korean (untouched).
  const base = initialProject();
  assert.throws(() => importDesignMarkdown('no tokens here', 'bad.md', base.system), /명시적인 색상 토큰을 찾지 못했습니다/);
  assert.throws(() => parseProject(JSON.stringify({...base, reference: 'javascript:alert(1)'})), /프로젝트 참조가 올바르지 않습니다/);

  // 3. aphrodite_create_board at the 200-board limit -> English.
  await page.evaluate(() => {
    const libKey = 'aphrodite-project-library-v1';
    const lib = JSON.parse(localStorage.getItem(libKey) || '{"version":1,"entries":[]}');
    const template = lib.entries[0];
    while (lib.entries.length < 200) {
      const idx = lib.entries.length;
      const copy = structuredClone(template);
      copy.project.id = `limit-board-${idx}`;
      copy.project.name = `Board ${idx}`;
      copy.project.pages = [{id: `p-${idx}`, name: 'Home', blocks: []}];
      copy.project.activePageId = `p-${idx}`;
      lib.entries.push(copy);
    }
    localStorage.setItem(libKey, JSON.stringify(lib));
  });
  await page.reload();
  await page.locator('#app').waitFor();
  await page.evaluate("scene.resetDoor(['claude-code'], true)");

  const overLimit = await runAgent(page, 'board', {name: 'Board 201'});
  assert.ok(overLimit.error, `expected 200-board limit error: ${JSON.stringify(overLimit)}`);
  assert.doesNotMatch(String(overLimit.error), /[가-힣]/, `200-board limit error must be English: ${overLimit.error}`);
  assert.match(String(overLimit.error), /200/);
});
