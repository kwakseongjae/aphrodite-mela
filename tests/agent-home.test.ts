import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {commandById, personOnlyRow} from '../src/agent/commands.mjs';
import {parseAgentCommand} from '../src/agent/bridge';
import {gateFor, judge} from '../src/agent/authority';
import {keyboardBrowser} from './support/keyboard-browser';

const NOW = 1_700_000_000_000;
const CLOSED = {mode: 'design' as const, holder: null, now: NOW};
const OPEN = {mode: 'connected' as const, holder: null, now: NOW, allowed: ['claude-code']};

test('Home rows exist by name with the right grades, surfaces, and person-only deletes', () => {
  const find = commandById['read.find'];
  assert.ok(find, 'read.find exists');
  assert.equal(find.grade, 'read');
  assert.equal(find.route?.method, 'GET');
  assert.equal(find.route?.path, '/agent/find');
  assert.equal(find.mcp?.name, 'aphrodite_find');
  assert.equal(judge(find.kind!, 'claude-code', CLOSED).allow, true);

  const create = commandById['outside.project-new'];
  assert.equal(create.grade, 'outside');
  assert.equal(create.route?.method, 'POST');
  assert.equal(create.route?.path, '/agent/board');
  assert.equal(create.mcp?.name, 'aphrodite_create_board');
  assert.equal(judge(create.kind!, 'claude-code', CLOSED).allow, false);

  const rename = commandById['edit.project-rename'];
  assert.equal(rename.grade, 'edit');
  assert.equal(rename.reason, 'required');
  assert.equal(rename.revision, 'checked');
  assert.equal(rename.route?.method, 'POST');
  assert.equal(rename.route?.path, '/agent/rename');
  assert.equal(rename.mcp?.name, 'aphrodite_rename_board');
  assert.ok((rename.input.required as string[] | undefined)?.includes('reason'));
  assert.ok((rename.input.required as string[] | undefined)?.includes('base_revision'));

  const archive = commandById['outside.project-archive'];
  assert.ok(archive, 'outside.project-archive exists');
  assert.equal(archive.grade, 'outside');
  assert.equal(archive.route?.path, '/agent/archive');
  assert.equal(archive.mcp?.name, 'aphrodite_archive_board');

  const restore = commandById['outside.project-restore'];
  assert.ok(restore, 'outside.project-restore exists');
  assert.equal(restore.grade, 'outside');
  assert.equal(restore.route?.path, '/agent/restore');
  assert.equal(restore.mcp?.name, 'aphrodite_restore_board');

  // Anything that deletes or opens a file from disk stays the person's alone.
  for (const [act, row] of [
    ['hub-delete', 'outside.project-delete'],
    ['hub-delete-confirm', 'outside.project-delete'],
    ['ws-delete', 'outside.workspace-delete'],
    ['ws-delete-confirm', 'outside.workspace-delete'],
    ['import-project', 'outside.import'],
  ] as const) {
    assert.equal(personOnlyRow(act), row, act);
    assert.equal(commandById[row].author, 'person-only', row);
    assert.deepEqual(commandById[row].surfaces, {ui: true, mcp: false, loopback: false, inApp: false}, row);
  }
});

test('Home row parsers validate inputs and rename requires reason and base_revision', () => {
  const f = parseAgentCommand('find', {query: '찻집', scope: 'all', include_archived: 'true', limit: '10', offset: '2'});
  assert.ok('command' in f && f.command.kind === 'find', 'error' in f ? f.error : '');
  assert.deepEqual(f.command, {kind: 'find', query: '찻집', scope: 'all', includeArchived: true, limit: 10, offset: 2});
  assert.ok('error' in parseAgentCommand('find', {scope: 'everything'}));
  assert.ok('error' in parseAgentCommand('find', {limit: 51}));
  assert.ok('error' in parseAgentCommand('find', {limit: 0}));
  assert.ok('error' in parseAgentCommand('find', {offset: -1}));

  const created = parseAgentCommand('board', {name: 'Launch brief', workspace_id: 'personal'});
  assert.ok('command' in created && created.command.kind === 'board', 'error' in created ? created.error : '');
  assert.ok('error' in parseAgentCommand('board', {name: '   '}));

  const noRev = parseAgentCommand('rename', {name: 'Renamed', reason: 'Update title.'});
  assert.ok('error' in noRev);
  assert.match(noRev.error, /base_revision.*(?:aphrodite_get_contract|aphrodite_get_changes)/);
  const noReason = parseAgentCommand('rename', {name: 'Renamed', base_revision: 'r2:1:2:3'});
  assert.ok('error' in noReason && /reason/.test(noReason.error));
  const okRename = parseAgentCommand('rename', {project_id: 'p1', name: 'Renamed', reason: 'Update title.', base_revision: 'r2:1:2:3'});
  assert.ok('command' in okRename && okRename.command.kind === 'rename');
  assert.equal(judge(gateFor(okRename.command), 'claude-code', OPEN).allow, true);

  const arch = parseAgentCommand('archive', {project_id: 'board-1'});
  assert.ok('command' in arch && arch.command.kind === 'archive');
  assert.ok('error' in parseAgentCommand('archive', {}));
  const rest = parseAgentCommand('restore', {project_id: 'board-1'});
  assert.ok('command' in rest && rest.command.kind === 'restore');
  assert.ok('error' in parseAgentCommand('restore', {}));
});

test('findInLibrary searches boards, pages, and text with bounded paginated replies', async () => {
  const {findInLibrary, FIND_MAX_LIMIT, FIND_MAX_SNIPPET} = await import('../src/agent/find');
  const {newBoard} = await import('../src/editor/starter');
  const {initialProject} = await import('../src/model');
  const {entryFor} = await import('../src/workspace/library');
  const sample = initialProject();
  sample.name = 'Tea House Launch';
  sample.pages.push({
    id: 'html-brief',
    name: 'Briefing Notes',
    blocks: [],
    kind: 'html',
    html: '<style>.hidden-token{color:red}</style><script>const secret="ignore-script-word";</script><h1>Seasonal Oolong Menu</h1><p>' + 'word '.repeat(60) + 'match-needle-here ' + 'tail '.repeat(60) + '</p>',
  });
  const empty = newBoard('Empty Hidden Starter');
  const archived = newBoard('Old Archive Board');
  const lib = {
    version: 1 as const,
    entries: [
      entryFor(sample, '2026-12-06T00:00:00.000Z', 'personal'),
      entryFor(empty, '2026-12-06T00:01:00.000Z', 'personal'),
      {...entryFor(archived, '2026-12-06T00:02:00.000Z', 'personal'), archived: true},
    ],
  };
  const boardHit = findInLibrary(lib, {query: 'Tea House'});
  assert.ok(boardHit.matches.some(m => m.kind === 'board' && m.project_id === sample.id && Boolean(m.revision)));
  assert.ok(!boardHit.matches.some(m => m.project_id === archived.id), 'archived boards stay out by default');

  const archivedHit = findInLibrary(lib, {query: 'Archive', includeArchived: true});
  assert.ok(archivedHit.matches.some(m => m.kind === 'board' && m.project_id === archived.id && m.archived === true));

  const pageHit = findInLibrary(lib, {query: 'Briefing', scope: 'pages'});
  assert.ok(pageHit.matches.some(m => m.kind === 'page' && m.page_id === 'html-brief'));
  assert.equal(findInLibrary(lib, {query: '', scope: 'pages', projectId: empty.id}).matches.length, 0, 'hidden starter page is not listed');

  const textHit = findInLibrary(lib, {query: 'match-needle-here', scope: 'text'});
  assert.equal(textHit.matches.length, 1);
  assert.equal(textHit.matches[0].kind, 'text');
  assert.ok(textHit.matches[0].snippet.length <= FIND_MAX_SNIPPET);
  assert.match(textHit.matches[0].snippet, /match-needle-here/);
  assert.equal(findInLibrary(lib, {query: 'ignore-script-word', scope: 'text'}).matches.length, 0, 'script content is excluded');

  const sectionHit = findInLibrary(lib, {query: 'slower life', scope: 'text'});
  assert.ok(sectionHit.matches.some(m => m.kind === 'text' && m.block_id));

  // Bounded pagination reports total, bound, next_offset, and how to ask for more.
  const firstPage = findInLibrary(lib, {query: '', scope: 'boards', includeArchived: true, limit: 2, offset: 0});
  assert.equal(firstPage.matches.length, 2);
  assert.equal(firstPage.total, 3);
  assert.equal(firstPage.more, true);
  assert.equal(firstPage.next_offset, 2);
  assert.equal(firstPage.max_limit, FIND_MAX_LIMIT);
  assert.match(firstPage.hint, /offset 2/);
  const secondPage = findInLibrary(lib, {query: '', scope: 'boards', includeArchived: true, limit: 2, offset: 2});
  assert.equal(secondPage.matches.length, 1);
  assert.equal(secondPage.more, false);
});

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
});

const runAgent = <T = Record<string, any>>(kind: string, payload: object = {}, surface = 'loopback') =>
  rig.page.evaluate<T>(`window.aphroditeAgent.run(${JSON.stringify(kind)}, ${JSON.stringify(payload)}, 'claude-code', ${JSON.stringify(surface)})`);

test('an agent creates, finds, renames, archives and restores boards by name while deletes stay 403', async () => {
  // Reading with find works even while the door is closed.
  const closedFind = await runAgent('find', {query: ''});
  assert.equal(closedFind.ok, true, JSON.stringify(closedFind));
  assert.ok(closedFind.matches.length >= 1);
  // Creating, renaming, archiving, restoring refuse with 423 while the door is closed.
  assert.equal((await runAgent('board', {name: 'Blocked'})).status, 423);
  assert.equal((await runAgent('rename', {name: 'Blocked', reason: 'Rename.', base_revision: 'r2:1:2:3'})).status, 423);
  assert.equal((await runAgent('archive', {project_id: closedFind.matches[0].project_id})).status, 423);
  assert.equal((await runAgent('restore', {project_id: closedFind.matches[0].project_id})).status, 423);

  await rig.page.evaluate('scene.mark()');
  const openBefore = await runAgent('contract');
  // Create a new board while another board is open: does not hijack the person's active board.
  const created = await runAgent('board', {name: 'Autumn Campaign'}, 'mcp');
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.ok(created.project_id && created.revision);
  assert.equal((await runAgent('contract')).project.project_id, openBefore.project.project_id, 'the open board stays in front of the person');

  // Find locates the new board with its revision.
  const found = await runAgent('find', {query: 'Autumn Campaign'}, 'mcp');
  assert.equal(found.ok, true);
  const hit = found.matches.find((m: any) => m.kind === 'board' && m.project_id === created.project_id);
  assert.ok(hit, JSON.stringify(found));
  assert.equal(hit.revision, created.revision);

  // Rename the closed board by project_id: stale or missing revision is refused; valid revision succeeds and writes to its ledger.
  assert.equal((await runAgent('rename', {project_id: created.project_id, name: 'Winter Campaign', reason: 'Shift season.'})).status, 400);
  assert.equal((await runAgent('rename', {project_id: created.project_id, name: 'Winter Campaign', reason: 'Shift season.', base_revision: 'r2:stale'})).status, 409);
  const renamed = await runAgent('rename', {project_id: created.project_id, name: 'Winter Campaign', reason: 'Shift season.', base_revision: hit.revision}, 'mcp');
  assert.equal(renamed.ok, true, JSON.stringify(renamed));
  assert.equal(renamed.name, 'Winter Campaign');
  assert.notEqual(renamed.revision, hit.revision);

  // Archive and restore work by name from both Editor and Home.
  const archived = await runAgent('archive', {project_id: created.project_id}, 'mcp');
  assert.equal(archived.ok, true, JSON.stringify(archived));
  assert.equal(archived.archived, true);
  assert.equal((await runAgent('find', {query: 'Winter Campaign'})).matches.length, 0);
  assert.equal((await runAgent('find', {query: 'Winter Campaign', include_archived: true})).matches.length, 1);

  await rig.page.evaluate('scene.home()');
  const restored = await runAgent('restore', {project_id: created.project_id}, 'loopback');
  assert.equal(restored.ok, true, JSON.stringify(restored));
  assert.equal(restored.archived, false);
  assert.equal((await runAgent('find', {query: 'Winter Campaign'})).matches.length, 1);

  // Destructive deletes and file open are refused 403 on Home across every agent surface.
  for (const surface of ['loopback', 'mcp', 'inApp']) {
    for (const action of ['hub-delete', 'hub-delete-confirm', 'ws-delete', 'ws-delete-confirm', 'import-project']) {
      const denied = await runAgent('act', {action, data: {id: created.project_id}}, surface);
      assert.equal(denied.status, 403, `${surface} ${action}: ${JSON.stringify(denied)}`);
    }
  }
  assert.equal((await runAgent('find', {query: 'Winter Campaign'})).matches.length, 1, 'board was not deleted');
});
