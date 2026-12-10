import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as commandsMod from '../src/agent/commands.mjs';
import {commands, commandById, isPersonOnlyRow, personOnlyRow} from '../src/agent/commands.mjs';
import * as authorityMod from '../src/agent/authority';
import type {Authority} from '../src/agent/authority';
import {renderChannelRoutes, renderCommandTableMarkdown, renderGuideTools} from '../src/agent/docs.mjs';
import {playbook} from '../src/agent/playbook.mjs';
import {agentSurfaces} from '../src/agent/dispatch';
import {keyboardBrowser} from './support/keyboard-browser';

const EXPECTED_SIX = ['hub-open', 'page', 'redo', 'select', 'undo', 'zoom-fit'];
const NOW = 1_700_000_000_000;

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;

before(async () => {
  rig = await keyboardBrowser();
  await rig.page.goto('http://127.0.0.1/');
  await rig.page.evaluate('scene.board()');
  await rig.page.locator('.space-frame.active').waitFor();
});

after(async () => {
  await rig?.browser.close();
});

const runAgent = <T = Record<string, any>>(
  kind: string,
  payload: Record<string, unknown> = {},
  surface = 'loopback',
  caller = 'claude-code',
) =>
  rig.page.evaluate<T>(
    `window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, ${JSON.stringify(caller)}, ${JSON.stringify(surface)})`,
  );

test('commands.mjs marks only the six pressable controls with agentPress, updates refusal sentences, removes branch-only schema keys, and projects the mark into docs and tool descriptions', () => {
  const mod = commandsMod as Record<string, unknown>;
  assert.equal(typeof mod.agentMayPress, 'function', 'commands.mjs exports agentMayPress');
  assert.equal(typeof mod.agentPressableActions, 'function', 'commands.mjs exports agentPressableActions');
  assert.equal(typeof mod.defaultAgentControlRefusal, 'string', 'commands.mjs exports defaultAgentControlRefusal');
  assert.equal(typeof mod.agentCommandRefusal, 'string', 'commands.mjs exports agentCommandRefusal');
  assert.equal('hasTableAction' in mod, false, 'hasTableAction is removed along with resolveAgentPalette');

  const mainSrc = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(mainSrc, /\bresolveAgentPalette\b/, 'resolveAgentPalette is removed from src/main.ts');

  const agentCommandRefusal = mod.agentCommandRefusal as string;
  assert.equal(agentCommandRefusal.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length, 1, `agentCommandRefusal must be one sentence: ${agentCommandRefusal}`);
  assert.doesNotMatch(agentCommandRefusal, /\bpalette\b/i, `agentCommandRefusal must not mention palette: ${agentCommandRefusal}`);
  assert.match(agentCommandRefusal, /\bact\b/);
  assert.match(agentCommandRefusal, /aphrodite_apply_edits/);
  for (const name of EXPECTED_SIX) {
    assert.ok(agentCommandRefusal.includes(name), `agentCommandRefusal must name ${name}: ${agentCommandRefusal}`);
  }

  const agentMayPress = mod.agentMayPress as (name: unknown) => boolean;
  const agentPressableActions = mod.agentPressableActions as () => string[];
  const agentControlRefusal = mod.agentControlRefusal as (name: unknown) => string | undefined;
  const defaultRefusal = mod.defaultAgentControlRefusal as string;

  assert.deepEqual([...agentPressableActions()].sort(), EXPECTED_SIX, 'exactly six controls carry agentPress: true');

  const marked = commands
    .flatMap(r => r.controls.flatMap(c => c.kind === 'action' && c.agentPress ? [c.name] : []))
    .sort();
  assert.deepEqual(marked, EXPECTED_SIX);

  for (const name of EXPECTED_SIX) {
    assert.equal(agentMayPress(name), true, `${name} must be pressable`);
    assert.equal(agentControlRefusal(name), undefined, `${name} must not have an agent control refusal`);
  }

  // Unlisted action and every non-marked non-person-only action are refused by default.
  assert.equal(agentMayPress('unlisted-probe-action'), false);
  assert.equal(agentControlRefusal('unlisted-probe-action'), defaultRefusal);
  assert.match(defaultRefusal, /aphrodite_apply_edits/);
  assert.match(defaultRefusal, /select, page and zoom-fit/);

  // Corrected refusal sentences (Section 1 & Section 6).
  const applyImg = agentControlRefusal('apply-sample') ?? '';
  assert.doesNotMatch(applyImg, /reference picture/i, `applyImageRefusal must not mention board reference picture: ${applyImg}`);
  assert.match(applyImg, /aphrodite_apply_edits/);
  for (const action of ['collection-image-clear', 'collection-image-demo']) {
    const msg = agentControlRefusal(action) ?? '';
    assert.doesNotMatch(msg, /not available to agents yet|cannot be set by an agent yet/i, `${action} must not claim unavailability while patch exists: ${msg}`);
    assert.doesNotMatch(msg, /\bpatch\b/i, `${action} must not advertise patch: ${msg}`);
    assert.match(msg, /no named op/i, `${action} must say there is no named op yet: ${msg}`);
  }
  // 0.3-N1c: these three have a named op now, and their refusals point at it.
  for (const [action, op] of [['duplicate-block', 'duplicate'], ['duplicate-page', 'duplicate_page'], ['delete-page', 'delete_page']]) {
    const msg = agentControlRefusal(action) ?? '';
    assert.doesNotMatch(msg, /\bpatch\b|no named op/i, `${action} must not advertise patch or say there is no op: ${msg}`);
    assert.match(msg, new RegExp(`aphrodite_apply_edits with \\{"op":"${op}"`), `${action} must point at the ${op} op: ${msg}`);
  }
  const cmdsRefusal = agentControlRefusal('commands') ?? '';
  assert.doesNotMatch(cmdsRefusal, /action "command"/i, `commandsModalRefusal must not point at action "command": ${cmdsRefusal}`);
  assert.match(cmdsRefusal, /aphrodite_use_interface/);
  const zoomFrame = agentControlRefusal('zoom-frame') ?? '';
  assert.equal(zoomFrame.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length, 1, `zoomFrameRefusal must be one sentence: ${zoomFrame}`);
  assert.match(zoomFrame, /act page/i, `zoomFrameRefusal must point to act page: ${zoomFrame}`);
  assert.match(zoomFrame, /nav:\s*"fit"/i, `zoomFrameRefusal must name nav: "fit": ${zoomFrame}`);
  assert.match(zoomFrame, /reason.*base_revision|base_revision.*reason/i, `zoomFrameRefusal must name reason and base_revision: ${zoomFrame}`);
  assert.match(zoomFrame, /act zoom-fit/i, `zoomFrameRefusal must name act zoom-fit: ${zoomFrame}`);

  // Tool description, generated lines for screen.act/screen.command, and playbook read the mark directly and name the six.
  const uiDesc = commandById['screen.ui'].mcp?.description ?? '';
  const uiProps = (commandById['screen.ui'].input.properties ?? {}) as Record<string, {enum?: string[]}>;
  assert.deepEqual(uiProps.action?.enum, ['act'], 'aphrodite_use_interface offers only act, never command');
  assert.equal('query' in uiProps, false, 'aphrodite_use_interface drops query');
  assert.doesNotMatch(uiDesc, /palette/i, 'aphrodite_use_interface description has no palette wording');
  assert.doesNotMatch(JSON.stringify(commandById['screen.ui'].input), /palette/i, 'aphrodite_use_interface schema has no palette wording');
  for (const name of EXPECTED_SIX) {
    assert.ok(uiDesc.includes(name), `aphrodite_use_interface description must name pressable control ${name}`);
  }
  const cmdRow = commandById['screen.command'];
  const cmdQueryDesc = String(((cmdRow.input.properties as Record<string, {description?: string}>).query?.description) ?? '');
  assert.match(cmdRow.label.en, /refused for agents/i, 'screen.command label says it is refused for agents');
  assert.match(cmdQueryDesc, /refused for agents/i, 'screen.command query description says it is refused for agents');
  assert.doesNotMatch(cmdQueryDesc, /palette/i, 'screen.command query description drops palette wording');
  const guideTools = renderGuideTools();
  const cmdTable = renderCommandTableMarkdown();
  const channelRoutes = renderChannelRoutes();
  assert.match(playbook, /command.*refused|refused.*command/i, 'playbook must say command is refused');
  for (const name of EXPECTED_SIX) {
    assert.ok(playbook.includes(name), `playbook must name pressable control ${name}`);
    assert.ok(cmdTable.includes(`\`${name}\``), `generated command table must name pressable control ${name}`);
  }
  for (const line of [
    guideTools.split('\n').find(l => l.includes('`screen.act`')) ?? '',
    guideTools.split('\n').find(l => l.includes('`screen.command`')) ?? '',
    cmdTable.split('\n').find(l => l.includes('`screen.act`')) ?? '',
    cmdTable.split('\n').find(l => l.includes('`screen.command`')) ?? '',
    channelRoutes.split('\n').find(l => l.includes('`POST /agent/act`')) ?? '',
    channelRoutes.split('\n').find(l => l.includes('`POST /agent/command`')) ?? '',
  ]) {
    assert.ok(line, 'generated line for screen.act / screen.command exists');
    for (const name of EXPECTED_SIX) {
      assert.ok(line.includes(name), `generated line must name ${name}: ${line}`);
    }
  }
  const demoDoc = readFileSync(new URL('../docs/DEMO-ASTRA-5MIN.md', import.meta.url), 'utf8');
  assert.doesNotMatch(demoDoc, /\/agent\/command/, 'DEMO-ASTRA-5MIN.md must use /agent/act instead of /agent/command');
  assert.match(demoDoc, /\/agent\/act.*zoom-fit/, 'DEMO-ASTRA-5MIN.md calls act zoom-fit');

  // Branch-only schema keys added solely for now-refused screen presses are removed.
  const keysOf = (id: string) => Object.keys((commandById[id].input?.properties as Record<string, unknown> | undefined) ?? {});
  assert.equal(keysOf('edit.reference').includes('id'), false, 'edit.reference drops branch-only id');
  assert.equal(keysOf('edit.tokens').includes('family'), false, 'edit.tokens drops branch-only family');
  assert.equal(keysOf('edit.frame').includes('id'), false, 'edit.frame drops branch-only id');
  assert.equal(keysOf('edit.brief').includes('value'), false, 'edit.brief drops branch-only value');
  assert.deepEqual(keysOf('outside.save-file'), [], 'outside.save-file returns to NOTHING');
  assert.equal(keysOf('outside.vault').includes('id'), false, 'outside.vault drops branch-only id');
  assert.deepEqual(keysOf('outside.project-open'), ['id'], 'outside.project-open keeps only id for hub-open');
  assert.deepEqual(keysOf('chrome.home'), [], 'chrome.home returns to NOTHING');
  assert.deepEqual(keysOf('chrome.select'), ['id'], 'chrome.select keeps only id for select (drops tab)');
  assert.deepEqual(keysOf('chrome.panels'), [], 'chrome.panels returns to NOTHING');
  assert.deepEqual(keysOf('chrome.request'), [], 'chrome.request returns to NOTHING');
  assert.deepEqual(keysOf('chrome.dialogs'), [], 'chrome.dialogs returns to NOTHING');
  assert.deepEqual(keysOf('chrome.page-view'), [], 'chrome.page-view returns to NOTHING');
  assert.deepEqual(keysOf('chrome.catalog'), [], 'chrome.catalog returns to NOTHING');
  assert.deepEqual(keysOf('chrome.library'), [], 'chrome.library returns to NOTHING');
  assert.deepEqual(keysOf('chrome.vault'), [], 'chrome.vault returns to NOTHING');
  assert.deepEqual(keysOf('chrome.language'), [], 'chrome.language returns to NOTHING');
  // outside.export-files keeps without_history for aphrodite_export_files (download-bundle press is refused).
  assert.deepEqual(keysOf('outside.export-files'), ['without_history']);
  assert.equal(agentMayPress('download-bundle'), false);
});

test('one gate order function covers (verb x door state x kind of control) cleanly', () => {
  const mod = authorityMod as Record<string, unknown>;
  assert.equal(typeof mod.judgeScreenVerb, 'function', 'authority.ts exports judgeScreenVerb');
  const judgeScreenVerb = mod.judgeScreenVerb as (
    verb: 'act' | 'command' | 'ui-act' | 'ui-command',
    input: string,
    caller: string,
    authority: Authority,
  ) => {allow: boolean; status?: number; error?: string; code?: string};

  const doorStates: Array<{label: string; auth: Authority; open: boolean; leaseHeld: boolean}> = [
    {label: 'closed', auth: {mode: 'design', holder: null, now: NOW}, open: false, leaseHeld: false},
    {label: 'other-allowed', auth: {mode: 'connected', holder: null, now: NOW, allowed: ['other']}, open: false, leaseHeld: false},
    {label: 'person-lease', auth: {mode: 'connected', holder: {label: 'human', since: NOW}, now: NOW, allowed: ['astra']}, open: true, leaseHeld: true},
    {label: 'other-lease', auth: {mode: 'connected', holder: {label: 'other', since: NOW}, now: NOW, allowed: ['astra']}, open: true, leaseHeld: true},
    {label: 'allowed', auth: {mode: 'connected', holder: null, now: NOW, allowed: ['astra']}, open: true, leaseHeld: false},
  ];
  const verbs = ['act', 'command', 'ui-act', 'ui-command'] as const;

  // 1. Static person-only names (including human.tool-*): 403 + code 'person_only' in EVERY door state on ALL 4 verbs.
  for (const name of ['approve', 'ask-allow', 'skill-install', 'tool-connect', 'view-only', 'hub-delete']) {
    for (const verb of verbs) {
      for (const s of doorStates) {
        const res = judgeScreenVerb(verb, name, 'astra', s.auth);
        assert.equal(res.allow, false, `${verb}/${name}/${s.label}`);
        assert.equal(res.status, 403, `${verb}/${name}/${s.label}: expected 403, got ${JSON.stringify(res)}`);
        assert.equal(res.code, 'person_only', `${verb}/${name}/${s.label}: expected code person_only, got ${JSON.stringify(res)}`);
      }
    }
  }

  // 2. command / ui-command for any non-person-only query (even "Zoom to fit", "go", "View only"): 423 when closed, 403 agentCommandRefusal when open (never resolving a palette).
  for (const verb of ['command', 'ui-command'] as const) {
    for (const query of ['View only', 'Zoom to fit', 'go', 'tab', 'add', 'agent', 'delete-block', 'move-up', 'unlisted-probe-action']) {
      for (const s of doorStates) {
        const res = judgeScreenVerb(verb, query, 'astra', s.auth);
        assert.equal(res.allow, false);
        if (!s.open) {
          assert.equal(res.status, 423, `${verb}/"${query}"/${s.label}: door precedes refusal`);
        } else {
          assert.equal(res.status, 403, `${verb}/"${query}"/${s.label}: command refused 403 when open`);
          assert.equal(res.code, undefined, `${verb}/"${query}"/${s.label}: no person_only code`);
          assert.equal(res.error, (commandsMod as Record<string, unknown>).agentCommandRefusal, `${verb}/"${query}"/${s.label}`);
        }
      }
    }
  }

  // 3. Refused act controls (specific and default, plus unlisted): 423 when closed, 403 when open (even under lease).
  for (const [input, specific] of [
    ['add', true],
    ['move-up', true],
    ['choose-system', false],
    ['unlisted-probe-action', false],
  ] as const) {
    for (const verb of ['act', 'ui-act'] as const) {
      for (const s of doorStates) {
        const res = judgeScreenVerb(verb, input, 'astra', s.auth);
        assert.equal(res.allow, false);
        if (!s.open) {
          assert.equal(res.status, 423, `${verb}/${input}/${s.label}: door precedes non-pressable refusal`);
        } else {
          assert.equal(res.status, 403, `${verb}/${input}/${s.label}: non-pressable refused 403 when open`);
          assert.equal(res.code, undefined, `${verb}/${input}/${s.label}: non-person-only control has no person_only code`);
          if (specific) assert.notEqual(res.error, commandsMod.defaultAgentControlRefusal);
          else assert.equal(res.error, commandsMod.defaultAgentControlRefusal);
        }
      }
    }
  }

  // 4. Pressable act control (`zoom-fit`): 423 closed, 409 under lease, allow when open and quiet.
  for (const verb of ['act', 'ui-act'] as const) {
    for (const s of doorStates) {
      const res = judgeScreenVerb(verb, 'zoom-fit', 'astra', s.auth);
      if (!s.open) {
        assert.equal(res.allow, false);
        assert.equal(res.status, 423, `${verb}/zoom-fit/${s.label}`);
      } else if (s.leaseHeld) {
        assert.equal(res.allow, false);
        assert.equal(res.status, 409, `${verb}/zoom-fit/${s.label}`);
      } else {
        assert.equal(res.allow, true, `${verb}/zoom-fit/${s.label}`);
      }
    }
  }
});

test('every action name in commands.mjs and in action() of src/main.ts (plus an unlisted name) is refused 403 unless marked agentPress, across all surfaces', async () => {
  const {page} = rig;
  const mainSrc = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const fnStart = mainSrc.indexOf('async function action(');
  const fnEnd = mainSrc.indexOf('\nfunction ', fnStart + 1);
  assert.ok(fnStart >= 0 && fnEnd > fnStart, 'located async function action() in src/main.ts');
  const switchCases = [...new Set([...mainSrc.slice(fnStart, fnEnd).matchAll(/case\s+'([a-z0-9-]+)'\s*:/g)].map(m => m[1]))];
  const tableActions = [...new Set(commands.flatMap(r => r.controls.filter(c => c.kind === 'action').map(c => c.name)))];
  const allActionNames = [...new Set([...tableActions, ...switchCases, 'unlisted-probe-action'])].sort();
  for (const name of EXPECTED_SIX) {
    assert.ok(tableActions.includes(name), `commands.mjs action controls include ${name}`);
    assert.ok(switchCases.includes(name), `action() switch cases include ${name}`);
  }
  for (const name of tableActions) assert.ok(allActionNames.includes(name), `walk includes table action ${name}`);
  for (const name of switchCases) assert.ok(allActionNames.includes(name), `walk includes switch action ${name}`);
  assert.ok(allActionNames.length >= tableActions.length + 1, `union (${allActionNames.length}) must hold every table action (${tableActions.length}) plus the unlisted probe`);
  assert.ok(allActionNames.length >= switchCases.length + 1, `union (${allActionNames.length}) must hold every action() switch case (${switchCases.length}) plus the unlisted probe`);

  const sixSet = new Set(EXPECTED_SIX);
  await page.evaluate('scene.board()');
  await page.evaluate("scene.resetDoor(['claude-code'], false)");

  // Walk every non-six action in a single in-page batch across act + ui(act) on all 3 surfaces.
  const refusedNames = allActionNames.filter(n => !sixSet.has(n));
  assert.equal(refusedNames.length, allActionNames.length - EXPECTED_SIX.length, 'every action name in the table/switch union outside the six pressable controls is walked');
  const failures = await page.evaluate(
    async ({names, surfaces}: {names: string[]; surfaces: readonly string[]}) => {
      const bad: string[] = [];
      const run = (window as any).aphroditeAgent.run;
      for (const name of names) {
        for (const surface of surfaces) {
          const rAct = await run('act', {action: name, data: {}}, 'claude-code', surface);
          if (rAct.status !== 403 || !rAct.error || /[가-힣]/.test(String(rAct.error))) {
            bad.push(`act ${name} [${surface}]: ${JSON.stringify(rAct)}`);
          }
          const rUi = await run('ui', {action: 'act', name, data: {}}, 'claude-code', surface);
          if (rUi.status !== 403 || rUi.error !== rAct.error || rUi.code !== rAct.code) {
            bad.push(`ui(act) ${name} [${surface}]: ${JSON.stringify(rUi)} vs ${JSON.stringify(rAct)}`);
          }
        }
      }
      return bad;
    },
    {names: refusedNames, surfaces: agentSurfaces},
  );
  assert.deepEqual(failures, [], `every non-marked control must be refused 403 in English:\n${failures.slice(0, 15).join('\n')}`);

  // Verify disconnected door-before-refusal on non-person-only controls, and person-only-before-door on static person-only names.
  await page.evaluate('scene.resetDoor([], false)');
  for (const name of ['add', 'move-up', 'choose-system', 'close-modal', 'proposal-apply', 'shortcuts', 'unlisted-probe-action']) {
    const r = await runAgent('act', {action: name, data: {}});
    assert.equal(r.status, 423, `disconnected act ${name} must return 423, got ${JSON.stringify(r)}`);
  }
  for (const name of ['approve', 'ask-allow', 'view-only', 'hub-delete', 'skill-install']) {
    for (const [kind, payload] of [
      ['act', {action: name}],
      ['ui', {action: 'act', name}],
      ['command', {query: name}],
      ['ui', {action: 'command', query: name}],
    ] as const) {
      const r = await runAgent(kind, payload);
      assert.equal(r.status, 403, `disconnected ${kind} ${name} must stay 403, got ${JSON.stringify(r)}`);
      assert.equal(r.code, 'person_only', `disconnected ${kind} ${name} must carry code person_only, got ${JSON.stringify(r)}`);
    }
  }
});

test('command and ui command are refused without resolving any palette (editor and Home, without claiming lease), and six pressable controls never return silent ok', async () => {
  const {page} = rig;
  await page.evaluate('scene.board()');
  await page.evaluate("scene.resetDoor(['claude-code'], false)");

  const rev = () => runAgent('state').then(s => s.revision as string);
  const c0 = await runAgent('contract');
  const p1 = c0.pages[0].page_id as string;
  const b1 = c0.pages[0].blocks[0].block_id as string;

  // Add an inactive page named "Delete Block" to prove command never matches page titles or palette entries.
  const madeTrap = await runAgent('apply', {
    reason: 'Add page titled Delete Block to test command refusal.',
    base_revision: await rev(),
    ops: [{op: 'page', name: 'Delete Block'}, {op: 'add', component_kind: 'cta'}],
  });
  assert.equal(madeTrap.ok, true, JSON.stringify(madeTrap));
  const p2 = madeTrap.created_pages[0].page_id as string;
  const backToP1 = await runAgent('act', {action: 'page', data: {id: p1}, reason: 'Return to first page.', base_revision: await rev()});
  assert.equal(backToP1.ok, true, JSON.stringify(backToP1));

  // Every non-person-only command / ui command query returns 403 agentCommandRefusal without switching pages or resolving any palette.
  const expectedCmdRefusal = (commandsMod as Record<string, unknown>).agentCommandRefusal as string;
  for (const query of ['go', 'Go to frame', 'delete', 'delete-block', 'Move up', 'Undo', 'Zoom to fit', 'tab', 'add', 'shortcuts']) {
    for (const [kind, payload] of [
      ['command', {query, reason: 'Try command.', base_revision: await rev()}],
      ['ui', {action: 'command', query, reason: 'Try ui command.', base_revision: await rev()}],
    ] as const) {
      const r = await runAgent(kind, payload);
      assert.equal(r.status, 403, `${kind} "${query}" must be refused 403, got ${JSON.stringify(r)}`);
      assert.equal(r.code, undefined, `${kind} "${query}" must not carry person_only code, got ${JSON.stringify(r)}`);
      assert.equal(r.error, expectedCmdRefusal, `${kind} "${query}" refusal`);
    }
  }
  assert.equal((await runAgent('contract')).active_page_id, p1, 'command never switched away from p1');

  // On Home while connected, command is still refused 403 without claiming the write lease (Neon L2).
  await page.evaluate("scene.resetDoor(['claude-code', 'other-agent'], true)");
  for (const [kind, payload] of [
    ['command', {query: 'delete-block'}],
    ['ui', {action: 'command', query: 'Zoom to fit'}],
  ] as const) {
    const r = await runAgent(kind, payload);
    assert.equal(r.status, 403, `Home ${kind} must be 403, got ${JSON.stringify(r)}`);
    assert.equal(r.error, expectedCmdRefusal);
  }
  const guideAfterHomeCmd = await runAgent('guide');
  assert.doesNotMatch(String(guideAfterHomeCmd.guide ?? ''), /write lease is held by/i, 'refused Home command must not claim the write lease');
  const otherAfterHomeCmd = await runAgent('board', {name: 'Lease Free Check'}, 'loopback', 'other-agent');
  assert.equal(otherAfterHomeCmd.ok, true, `another allowed agent must not be blocked by a lease from refused Home command: ${JSON.stringify(otherAfterHomeCmd)}`);
  await page.evaluate("scene.resetDoor(['claude-code'], false)");

  // 1. select: absent, empty, unknown, wrong-page -> 404; Page View -> 409; valid block -> ok.
  const contract = await runAgent('contract');
  const b2 = (contract.pages as Array<{page_id: string; blocks: Array<{block_id: string}>}>).find(p => p.page_id === p2)!.blocks[0].block_id;

  for (const data of [{}, {id: ''}, {id: 'no-such-block'}, {id: b2}]) {
    const r = await runAgent('act', {action: 'select', data});
    assert.equal(r.status, 404, `select ${JSON.stringify(data)} must be 404, got ${JSON.stringify(r)}`);
  }
  const okSel = await runAgent('act', {action: 'select', data: {id: b1}});
  assert.equal(okSel.ok, true, JSON.stringify(okSel));
  assert.equal((await runAgent('contract')).selection?.block_id, b1);

  // 2. page: missing id -> 400; unknown id -> 404; bad nav -> 400; already active without nav:"fit" -> 409; valid switch -> ok.
  assert.equal((await runAgent('act', {action: 'page', data: {}, reason: 'No id.', base_revision: await rev()})).status, 400);
  assert.equal((await runAgent('act', {action: 'page', data: {id: 'no-such-page'}, reason: 'Bad id.', base_revision: await rev()})).status, 404);
  assert.equal((await runAgent('act', {action: 'page', data: {id: p2, nav: 'bad'}, reason: 'Bad nav.', base_revision: await rev()})).status, 400);
  assert.equal((await runAgent('act', {action: 'page', data: {id: p1}, reason: 'Already active.', base_revision: await rev()})).status, 409);
  const seqBeforeFit = (await runAgent('state')).seq as number;
  const fitActive = await runAgent('act', {action: 'page', data: {id: p1, nav: 'fit'}, reason: 'Fit active page.', base_revision: await rev()});
  assert.equal(fitActive.ok, true, JSON.stringify(fitActive));
  assert.equal((await runAgent('state')).seq, seqBeforeFit, 'fitting the already-active page records no ledger change');
  const switched = await runAgent('act', {action: 'page', data: {id: p2}, reason: 'Switch to second page.', base_revision: await rev()});
  assert.equal(switched.ok, true, JSON.stringify(switched));
  assert.equal((await runAgent('contract')).active_page_id, p2);

  // 3. zoom-fit: works in editor, refuses 409 in Page View (and select, page without nav, and page nav:fit refuse 409 in Page View).
  assert.equal((await runAgent('act', {action: 'zoom-fit'})).ok, true);
  await page.evaluate(id => {
    const btn = document.createElement('button');
    btn.id = 'test-pv-open';
    btn.dataset.action = 'page-view';
    btn.dataset.id = id;
    Object.assign(btn.style, {position: 'fixed', left: '0', top: '0', width: '24px', height: '24px', zIndex: '2147483647'});
    document.body.append(btn);
  }, p2);
  await page.locator('#test-pv-open').click();
  await page.evaluate(() => document.querySelector('#test-pv-open')?.remove());
  assert.equal(await page.locator('#app').getAttribute('data-page-view'), p2, 'Page View opened');
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  assert.equal((await runAgent('act', {action: 'zoom-fit'})).status, 409, 'zoom-fit in Page View must error 409');
  assert.equal((await runAgent('act', {action: 'select', data: {id: b2}})).status, 409, 'select in Page View must error 409');
  const seqInPv = (await runAgent('state')).seq as number;
  const pageInPv = await runAgent('act', {action: 'page', data: {id: p1}, reason: 'Switch behind Page View.', base_revision: await rev()});
  assert.equal(pageInPv.status, 409, `page without nav in Page View must error 409, got ${JSON.stringify(pageInPv)}`);
  assert.equal(String(pageInPv.error ?? '').trim().split(/(?<=[.!?])\s+/).filter(Boolean).length, 1, `page in Page View refusal must be one sentence: ${pageInPv.error}`);
  assert.equal((await runAgent('state')).seq, seqInPv, 'refused page switch in Page View records no ledger change');
  assert.equal((await runAgent('act', {action: 'page', data: {id: p1, nav: 'fit'}, reason: 'Fit in Page View.', base_revision: await rev()})).status, 409, 'page nav:fit in Page View must error 409');
  await page.locator('[data-action="page-view-close"]').click();
  assert.equal(await page.locator('#app').getAttribute('data-page-view'), '', 'Page View closed');

  // 3b. Hidden-starter edges: select refuses 409 when activePageId is the hidden starter (never ok with 0 selected blocks);
  // activating the visible page lets select succeed; naming the hidden starter reveals it with 0 ledger changes.
  await page.evaluate("scene.board('Starter Edge Board'); scene.resetDoor(['claude-code'], false)");
  const starterId = (await runAgent('contract')).pages[0].page_id as string;
  const seedVis = await runAgent('apply', {
    reason: 'Insert a visible section page while starter stays hidden.',
    base_revision: await rev(),
    patch: [{
      op: 'insert_page',
      index: 1,
      page: {
        id: 'vis-p',
        name: 'Visible Section',
        blocks: [{id: 'vis-b', kind: 'hero', title: 'Visible Hero', text: 'Body', label: 'CTA', image: '', filled: true}],
      },
    }],
  });
  assert.equal(seedVis.ok, true, JSON.stringify(seedVis));
  assert.equal((await runAgent('contract')).active_page_id, 'vis-p');
  const selHidden = await runAgent('act', {action: 'select', data: {id: 'vis-b'}});
  assert.notEqual(selHidden.ok, true, `select on hidden-starter board must not answer ok with nothing selected: ${JSON.stringify(selHidden)}`);
  assert.equal(selHidden.status, 409, `select on hidden-starter board must answer 409: ${JSON.stringify(selHidden)}`);
  assert.doesNotMatch(String(selHidden.error ?? ''), /not the active page/i, `hidden-starter select refusal must not contradict reads: ${selHidden.error}`);
  assert.match(String(selHidden.error ?? ''), /first page has not been opened yet/i, `hidden-starter select refusal states what is true: ${selHidden.error}`);
  assert.match(String(selHidden.error ?? ''), /act page.*"vis-p"|act page with "vis-p"/i, `hidden-starter select refusal points to act page with vis-p: ${selHidden.error}`);
  assert.equal(await page.locator('#design-canvas .block-wrap.selected').count(), 0);

  // Opening vis-p with act page (including nav:"fit") records a page switch because activePageId moves off the hidden starter, then select succeeds.
  const seqBeforeOpenVis = (await runAgent('state')).seq as number;
  const activateVis = await runAgent('act', {action: 'page', data: {id: 'vis-p', nav: 'fit'}, reason: 'Open visible page.', base_revision: await rev()});
  assert.equal(activateVis.ok, true, JSON.stringify(activateVis));
  assert.equal((await runAgent('state')).seq, seqBeforeOpenVis + 1, 'opening the visible page off the hidden starter records a page switch even with nav:"fit"');
  const selAfter = await runAgent('act', {action: 'select', data: {id: 'vis-b'}});
  assert.equal(selAfter.ok, true, JSON.stringify(selAfter));
  assert.equal(await page.locator('#design-canvas .block-wrap.selected[data-block-id="vis-b"]').count(), 1, 'DOM selects vis-b');
  assert.ok(await page.locator('.inspector [data-field="title"]').count() > 0, 'inspector renders selected block fields');

  // Revealing a hidden starter page via act page succeeds without recording a ledger change (stated exception).
  await page.evaluate("scene.board('Starter Reveal Board'); scene.resetDoor(['claude-code'], false)");
  const revealId = (await runAgent('contract')).pages[0].page_id as string;
  assert.equal(await page.locator(`.space-frame[data-page-id="${revealId}"][hidden]`).count(), 1, 'starter starts hidden');
  const seqBeforeReveal = (await runAgent('state')).seq as number;
  const revealed = await runAgent('act', {action: 'page', data: {id: revealId, nav: 'fit'}, reason: 'Reveal starter page.', base_revision: await rev()});
  assert.equal(revealed.ok, true, JSON.stringify(revealed));
  assert.equal((await runAgent('state')).seq, seqBeforeReveal, 'revealing starter page records no ledger change');
  assert.equal(await page.locator(`.space-frame[data-page-id="${revealId}"]:not([hidden])`).count(), 1, 'starter is now visible');

  // 4. hub-open: 409 in editor; on Home rejects unknown key `name` (400), missing id (400), unknown id (404), opens valid id.
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  const boardId = (await runAgent('contract')).project.project_id as string;
  assert.equal((await runAgent('act', {action: 'hub-open', data: {id: boardId}})).status, 409);
  await page.evaluate("scene.resetDoor(['claude-code'], true)");
  assert.equal((await runAgent('act', {action: 'hub-open', data: {id: boardId, name: 'extra'}})).status, 400);
  assert.equal((await runAgent('act', {action: 'hub-open', data: {}})).status, 400);
  assert.equal((await runAgent('act', {action: 'hub-open', data: {id: 'no-such-board'}})).status, 404);
  const opened = await runAgent('act', {action: 'hub-open', data: {id: boardId}});
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal((await runAgent('state')).state.screen, 'editor');
});

test('zoom-fit, page fit, history leaving/nothing-to-step, and stepRefusals break all behave honestly when nothing happens (Opus L1)', async () => {
  const {page} = rig;
  const rev = () => runAgent('state').then(s => s.revision as string);

  // 1. zoom-fit with nothing to fit (empty new board where only the hidden starter exists) -> 409.
  await page.evaluate("scene.board('Empty Zoom Board'); scene.resetDoor(['claude-code'], false)");
  const emptyZoom = await runAgent('act', {action: 'zoom-fit'});
  assert.equal(emptyZoom.status, 409, `empty board zoom-fit must return 409: ${JSON.stringify(emptyZoom)}`);
  assert.match(String(emptyZoom.error ?? ''), /No visible frames/i);

  // 2. page with nav:"fit" when fitFrame cannot fit the frame -> 409.
  await page.evaluate("scene.resetDoor(['claude-code'], false, true)");
  const activeId = (await runAgent('contract')).active_page_id as string;
  await page.evaluate(id => {
    const frame = document.querySelector<HTMLElement>(`.space-frame[data-page-id="${id}"]`);
    if (frame) frame.hidden = true;
  }, activeId);
  try {
    const noFit = await runAgent('act', {action: 'page', data: {id: activeId, nav: 'fit'}, reason: 'Try fit hidden frame.', base_revision: await rev()});
    assert.equal(noFit.status, 409, `page nav:fit when frame cannot fit must return 409: ${JSON.stringify(noFit)}`);
    assert.match(String(noFit.error ?? ''), /Cannot fit that page/i);
  } finally {
    await page.evaluate(id => {
      const frame = document.querySelector<HTMLElement>(`.space-frame[data-page-id="${id}"]`);
      if (frame) frame.hidden = false;
    }, activeId);
  }

  // 3a. history with empty undo stack -> 409 ("nothing to undo").
  const emptyUndo = await runAgent('act', {action: 'undo', data: {seq: '1'}, reason: 'Undo empty stack.', base_revision: await rev()});
  assert.equal(emptyUndo.status, 409, `empty undo stack must return 409: ${JSON.stringify(emptyUndo)}`);
  assert.match(String(emptyUndo.error ?? ''), /nothing to undo/i);

  // 3b. history when stepForScreen returns null (!done, e.g. redo cleared by untracked drift) -> 409 ("Nothing to redo.").
  const edited = await runAgent('apply', {
    reason: 'Seed one edit to undo.',
    base_revision: await rev(),
    ops: [{op: 'page', name: 'Drift Target'}],
  });
  assert.equal(edited.ok, true, JSON.stringify(edited));
  const editSeq = String((await runAgent('state')).seq);
  const undone = await runAgent('act', {action: 'undo', data: {seq: editSeq}, reason: 'Undo to populate redo.', base_revision: await rev()});
  assert.equal(undone.ok, true, JSON.stringify(undone));
  // Mutate project outside commit() so edits.redo still has editSeq at the top check, then reconcile() inside step() clears redo and returns null (!done).
  await page.evaluate("scene.drift('Drifted Name')");
  const nothingToRedo = await runAgent('act', {action: 'redo', data: {seq: editSeq}, reason: 'Redo after drift.', base_revision: await rev()});
  assert.equal(nothingToRedo.status, 409, `redo with !done must return 409: ${JSON.stringify(nothingToRedo)}`);
  assert.match(String(nothingToRedo.error ?? ''), /Nothing to redo/i);

  // 3c. history while the board is being left (leaving > 0) -> 409 ("being saved or left").
  const edited2 = await runAgent('apply', {
    reason: 'Seed edit before leaving check.',
    base_revision: await rev(),
    ops: [{op: 'page', name: 'Leaving Target'}],
  });
  assert.equal(edited2.ok, true, JSON.stringify(edited2));
  const seqLeaving = String((await runAgent('state')).seq);
  const revLeaving = await rev();
  const leavingBoardId = (await runAgent('contract')).project.project_id as string;
  await page.evaluate(id => {
    (window as any).aphroditeHoldWrites(true);
    (window as any).aphroditeOpenLink(`aphrodite://open?board=${encodeURIComponent(id)}`);
  }, leavingBoardId);
  await page.waitForFunction(() => (window as any).aphroditeLeaving() > 0);
  try {
    const whileLeaving = await runAgent('act', {action: 'undo', data: {seq: seqLeaving}, reason: 'Undo while leaving.', base_revision: revLeaving});
    assert.equal(whileLeaving.status, 409, `history while leaving must return 409: ${JSON.stringify(whileLeaving)}`);
    assert.match(String(whileLeaving.error ?? ''), /being saved or left/i);
  } finally {
    await page.evaluate(() => { (window as any).aphroditeHoldWrites(false); });
    await page.waitForFunction(() => (window as any).aphroditeLeaving() === 0);
  }

  // 4. stepRefusals: refused approval undo returns 403, leaves the board approved, and records no ledger change or write count.
  await page.evaluate("scene.resetDoor(['claude-code'], false, true)");
  await page.evaluate('scene.pick()');
  await page.locator('.review-card [data-action="approve"]').press('Enter');
  assert.equal(await page.evaluate('scene.approved()'), true, 'person approved the board');
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  const approveState = await runAgent('state');
  const approveSeq = String(approveState.seq);
  const approveRev = approveState.revision as string;
  const writesBefore = await page.locator('[data-connect-writes]').textContent();
  const refusedUndo = await runAgent('act', {action: 'undo', data: {seq: approveSeq}, reason: 'Try undoing approval.', base_revision: approveRev});
  assert.equal(refusedUndo.status, 403, `undoing approval must return 403: ${JSON.stringify(refusedUndo)}`);
  assert.match(String(refusedUndo.error ?? ''), /person's decision/);
  assert.equal(await page.evaluate('scene.approved()'), true, 'refused approval undo leaves the board approved');
  const stateAfterRefusal = await runAgent('state');
  assert.equal(String(stateAfterRefusal.seq), approveSeq, 'refused approval undo records no ledger change');
  assert.equal(stateAfterRefusal.revision, approveRev, 'refused approval undo leaves the board revision unchanged');
  const changesAfterRefusal = await runAgent('changes', {since: Number(approveSeq), include_view: true});
  assert.deepEqual(changesAfterRefusal.changes, [], 'refused approval undo appends no entry to changes');
  assert.equal(await page.locator('[data-connect-writes]').textContent(), writesBefore, 'refused approval undo increments no connected-agent write count');
});
