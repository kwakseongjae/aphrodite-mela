import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  agentPressableActions,
  commandById,
  commands,
  personOnlyRow,
} from '../src/agent/commands.mjs';
import {agentDispatch, agentSurfaces, refusal} from '../src/agent/dispatch';
import {frameMenus, railHtml} from '../src/editor/frame';
import {workspaceHome} from '../src/workspace/home';
import {initialProject} from '../src/model';
import {entryFor} from '../src/workspace/library';
import {BOARD_FILE} from '../src/board-file';

const BRING_IN_ACTIONS = [
  'pick-html',
  'pick-folder',
  'bring-in-where',
  'bring-in-apply',
  'bring-in-stop',
] as const;

const BRING_IN_FIELDS = [
  'bring-in-board-name',
  'data-bring-in-folder',
] as const;

test('every bring-in control lives on edit.import-html, stays person-only on every transport, and adds no agentPress control', () => {
  const row = commandById['edit.import-html'];
  assert.ok(row);
  assert.equal(row.author, 'person-only');
  assert.deepEqual(row.surfaces, {ui: true, mcp: false, loopback: false, inApp: false});

  const actionNames = new Set(row.controls.filter(c => c.kind === 'action').map(c => c.name));
  const fieldNames = new Set(row.controls.filter(c => c.kind === 'field').map(c => c.name));
  for (const name of BRING_IN_ACTIONS) {
    assert.ok(actionNames.has(name), `edit.import-html must list action ${name}`);
    assert.equal(personOnlyRow(name), 'edit.import-html', `${name} must be person-only`);
  }
  for (const name of BRING_IN_FIELDS) {
    assert.ok(fieldNames.has(name), `edit.import-html must list field ${name}`);
  }

  // No new agent-pressable controls and no agent transport on import rows.
  assert.deepEqual(
    agentPressableActions().sort(),
    ['hub-open', 'page', 'redo', 'select', 'undo', 'zoom-fit'],
  );
  for (const surface of agentSurfaces) {
    const d = agentDispatch('astra', surface);
    assert.ok(refusal(d, 'edit.import-html'), `agent on ${surface} must be refused edit.import-html`);
  }
  assert.equal(commands.filter(r => r.id === 'read.import-plan')[0]?.surfaces.mcp, false);
  assert.equal(commands.filter(r => r.id === 'read.import-plan')[0]?.surfaces.loopback, false);
});

test('the rail entry reads Bring in / 넣기 and omits any address entry', () => {
  for (const [language, label, forbidden] of [
    ['ko', '넣기', '주소…'],
    ['en', 'Bring in', 'An address…'],
  ] as const) {
    const rail = railHtml({
      language, panelOpen: true, boardName: 'Demo', saveBadge: '', viewOnly: false, marks: '',
      zoom: 100, sections: false, empty: false, emptyWhy: '', view: 'chat', panelPin: false, cardPin: false,
    });
    assert.match(rail, new RegExp(`data-pop="rail-file"[^>]*aria-label="${label}"`));
    const menu = frameMenus({language, panelOpen: true, viewOnly: false, media: false, theme: 'system'}, '')['rail-file'];
    assert.match(menu, /data-action="pick-html"/);
    assert.match(menu, /data-action="pick-folder"/);
    assert.doesNotMatch(menu, /data-action="pick-tree"/, 'a folder of projects is read from what the folder holds, not a row of its own');
    assert.doesNotMatch(menu, /…/, 'no bring-in row ends in "…"');
    assert.match(menu, /data-action="pick-media"/);
    assert.ok(!menu.includes(forbidden), `rail-file (${language}) must not draw "${forbidden}"`);
  }
});

test('Home exposes the Bring in menu without an address entry and draws the quiet invite on empty Home', () => {
  const empty = {version: 1 as const, entries: []};
  const one = {version: 1 as const, entries: [entryFor(initialProject())]};
  for (const [language, label, emptyInvite, forbidden] of [
    ['ko', '넣기', '가지고 있는 HTML 파일을 여기에 끌어다 놓거나, 넣기에서 폴더를 골라 보세요. 폴더 하나가 보드 하나가 돼요.', '주소…'],
    ['en', 'Bring in', 'Drop an HTML file you already have here, or choose a folder from Bring in. Each folder becomes a board.', 'An address…'],
  ] as const) {
    const htmlEmpty = workspaceHome(empty, 'recent', '', '', 'system', language, 'grid');
    assert.match(htmlEmpty, /folio-bring-in/);
    assert.ok(htmlEmpty.includes(label), `Home (${language}) must show "${label}"`);
    assert.match(htmlEmpty, /data-action="pick-html"/);
    assert.match(htmlEmpty, /data-action="pick-folder"/);
    assert.doesNotMatch(htmlEmpty, /data-action="pick-tree"/);
    assert.ok(htmlEmpty.includes(`.${BOARD_FILE.extension} ${language === 'ko' ? '파일' : 'file'}`), 'the board file row is named by its extension');
    assert.match(htmlEmpty, /data-action="import-project"/);
    assert.ok(!htmlEmpty.includes(forbidden), `Home (${language}) must not draw "${forbidden}"`);
    assert.ok(htmlEmpty.includes(emptyInvite), `Empty Home (${language}) must include the quiet bring-in invite`);

    const htmlPopulated = workspaceHome(one, 'recent', '', '', 'system', language, 'grid');
    assert.match(htmlPopulated, /folio-bring-in/);
    assert.ok(!htmlPopulated.includes(emptyInvite));
  }
});
