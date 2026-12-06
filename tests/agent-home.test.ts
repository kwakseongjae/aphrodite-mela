import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {commandById, isPersonOnlyRow, personOnlyRow} from '../src/agent/commands.mjs';
import {parseAgentCommand} from '../src/agent/bridge';
import {gateFor, judge} from '../src/agent/authority';
import {actionScreen} from '../src/editor/screens';
import {keyboardBrowser} from './support/keyboard-browser';

const NOW = 1_700_000_000_000;
const CLOSED = {mode: 'design' as const, holder: null, now: NOW};
const OPEN = {mode: 'connected' as const, holder: null, now: NOW, allowed: ['claude-code']};

test('Home rows exist by name with the right grades, surfaces, and person-only deletes', () => {
  const find = commandById['read.find'];
  assert.ok(find, 'read.find exists');
  assert.equal(find.grade, 'read');
  assert.equal(find.needsAllowed, true, 'read.find stays grade read with needsAllowed flag');
  assert.equal(find.route?.method, 'GET');
  assert.equal(find.route?.path, '/agent/find');
  assert.equal(find.mcp?.name, 'aphrodite_find');
  const closedFindJudge = judge(find.kind!, 'claude-code', CLOSED);
  assert.equal(closedFindJudge.allow, false);
  assert.equal(!closedFindJudge.allow && closedFindJudge.status, 423);
  assert.equal(judge(find.kind!, 'claude-code', OPEN).allow, true);

  const create = commandById['outside.project-new'];
  assert.equal(create.grade, 'outside');
  assert.equal(create.route?.method, 'POST');
  assert.equal(create.route?.path, '/agent/board');
  assert.equal(create.mcp?.name, 'aphrodite_create_board');
  assert.deepEqual(create.surfaces, {ui: false, mcp: true, loopback: true, inApp: true}, 'O6: creating without switching has no board-switching UI controls');
  assert.deepEqual(create.controls, [], 'O6: outside.project-new holds no board-switching screen controls');
  assert.equal(judge(create.kind!, 'claude-code', CLOSED).allow, false);

  const openBoard = commandById['outside.project-open'];
  assert.ok(openBoard, 'O6: outside.project-open holds the controls that take the person to another board');
  assert.equal(openBoard.grade, 'outside');
  assert.equal(openBoard.author, 'transport', 'O6: keeps the same grade and callers as before');
  assert.equal(isPersonOnlyRow(openBoard), false);
  assert.deepEqual(openBoard.surfaces, {ui: true, mcp: false, loopback: false, inApp: false});
  assert.equal(openBoard.route, undefined);
  assert.equal(openBoard.mcp, undefined);
  for (const act of ['new-project', 'hub-duplicate', 'welcome-sample', 'welcome-blank', 'hub-open']) {
    assert.ok(openBoard.controls.some(c => c.kind === 'action' && c.name === act), `O6: outside.project-open holds ${act}`);
  }
  assert.ok(openBoard.controls.some(c => c.kind === 'form' && c.id === 'new-project-form'), 'O6: outside.project-open holds new-project-form');
  assert.equal(actionScreen('welcome-sample'), 'home', 'O6: welcome-sample is Home-only for agents');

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
  assert.equal(restore.surfaces.ui, true, 'L3: Home restores through hub-archive on UI');
  assert.ok(restore.controls.some(c => c.kind === 'action' && c.name === 'hub-archive'), 'L3: outside.project-restore names hub-archive');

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

  // O4: JS find query limit counts Unicode characters (200) matching Rust and JSON Schema, and preserves literal '+'.
  for (const okQuery of ['a'.repeat(200), '가'.repeat(134), '가'.repeat(200), '🎨'.repeat(101), '🎨'.repeat(200), 'Tea+House']) {
    const res = parseAgentCommand('find', {query: okQuery});
    assert.ok('command' in res && res.command.kind === 'find' && res.command.query === okQuery, `accepts ${[...okQuery].length} chars: ${'error' in res ? res.error : ''}`);
  }
  for (const overQuery of ['a'.repeat(201), 'a'.repeat(301), '가'.repeat(201), '🎨'.repeat(201)]) {
    const res = parseAgentCommand('find', {query: overQuery});
    assert.ok('error' in res, `refuses ${[...overQuery].length} chars`);
  }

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

test('findInLibrary pins its limit and snippet bounds, never cuts a surrogate pair, normalises NFC, keeps long queries at match start, and caps only when dropping matches', async () => {
  const {findInLibrary, FIND_MAX_LIMIT, FIND_MAX_SNIPPET, FIND_MAX_SCAN_MATCHES} = await import('../src/agent/find');
  const {parse: parseWire} = await import('../mcp/aphrodite-mcp/wire.mjs');
  const {initialProject} = await import('../src/model');
  const {entryFor} = await import('../src/workspace/library');
  const {halfPairIn} = await import('../src/text');

  // O8: bounds are pinned so raising either breaks this test.
  assert.equal(FIND_MAX_LIMIT, 50);
  assert.equal(FIND_MAX_SNIPPET, 160);
  assert.equal(FIND_MAX_SCAN_MATCHES, 500);

  // H1: emoji at the ellipsis position (exact brief repro), lead cut, and tail cut all pass the MCP wire parser.
  const ellipsisBoard = initialProject();
  ellipsisBoard.name = 'Emoji Ellipsis';
  ellipsisBoard.brief = 'a'.repeat(158) + '🎨' + ' tail';

  const leadCutBoard = initialProject();
  leadCutBoard.name = 'Emoji Lead Cut';
  // Match at offset 120; lead = 120 - floor((160 - 6)/2) = 43. Put 🎨 at indices 42..43 so lead=43 lands on low surrogate!
  leadCutBoard.brief = 'x'.repeat(42) + '🎨' + 'y'.repeat(76) + 'needle' + 'z'.repeat(120);

  const tailCutBoard = initialProject();
  tailCutBoard.name = 'Emoji Tail Cut';
  // Match at offset 120 -> lead = 43, prefix '…' (1), tailBudget = 159, end-1 = 201. Put 🎨 at indices 200..201!
  tailCutBoard.brief = 'a'.repeat(120) + 'needle' + 'b'.repeat(74) + '🎨' + 'c'.repeat(50);

  // L4: NFD Korean on board/page/text vs NFC query (and vice versa), plus query longer than FIND_MAX_SNIPPET.
  const nfcBoard = initialProject();
  nfcBoard.name = '찻집 메뉴'.normalize('NFC');
  nfcBoard.brief = '계절 차'.normalize('NFD');
  const longNeedle = 'START-' + 'm'.repeat(168) + '-END';
  nfcBoard.pages.push({
    id: 'nfd-page',
    name: '가을 차판'.normalize('NFD'),
    blocks: [],
    kind: 'html',
    html: `<p>${'한글 본문 '.normalize('NFD')}${'p'.repeat(90)}${longNeedle}${'q'.repeat(90)}</p>`,
  });

  const lib = {
    version: 1 as const,
    entries: [ellipsisBoard, leadCutBoard, tailCutBoard, nfcBoard].map((p, i) => entryFor(p, `2026-12-06T00:0${i}:00.000Z`, 'personal')),
  };

  for (const res of [
    findInLibrary(lib, {query: ''}),
    findInLibrary(lib, {query: 'needle'}),
    findInLibrary(lib, {query: longNeedle, scope: 'text'}),
  ]) {
    const wire = JSON.stringify(res);
    assert.doesNotThrow(() => parseWire(wire), `wire parser accepts reply for query ${res.query.slice(0, 20)}`);
    assert.equal(halfPairIn(res), undefined, 'no half surrogate pair anywhere in reply');
    for (const m of res.matches) {
      if ('snippet' in m && m.snippet !== undefined) {
        assert.ok(m.snippet.length <= FIND_MAX_SNIPPET, `snippet length ${m.snippet.length} <= ${FIND_MAX_SNIPPET}`);
      }
    }
  }

  // L4: NFC/NFD equivalence across boards, pages, and text.
  assert.equal(findInLibrary(lib, {query: '찻집'.normalize('NFD'), scope: 'boards'}).matches.length, 1);
  assert.equal(findInLibrary(lib, {query: '계절 차'.normalize('NFC'), scope: 'boards'}).matches.length, 1);
  assert.equal(findInLibrary(lib, {query: '가을 차판'.normalize('NFC'), scope: 'pages'}).matches.length, 1);
  assert.equal(findInLibrary(lib, {query: '한글 본문'.normalize('NFC'), scope: 'text'}).matches.length, 1);

  // L4: a query longer than FIND_MAX_SNIPPET never starts the snippet past the beginning of the match.
  const longHit = findInLibrary(lib, {query: longNeedle, scope: 'text'});
  assert.equal(longHit.matches.length, 1);
  assert.ok(longHit.matches[0].kind === 'text');
  assert.ok(longHit.matches[0].snippet.includes('START-'), `snippet starts at match beginning, got: ${longHit.matches[0].snippet.slice(0, 40)}`);
  assert.ok(longHit.matches[0].snippet.length <= FIND_MAX_SNIPPET);

  // L1: capped is false at exactly FIND_MAX_SCAN_MATCHES text hits, and true only once a match is dropped.
  const makeTextLib = (hits: number) => {
    const pages: typeof ellipsisBoard.pages = [];
    let left = hits;
    let idx = 0;
    while (left > 0) {
      const take = Math.min(100, left);
      pages.push({
        id: `p-${idx++}`,
        name: `P${idx}`,
        blocks: Array.from({length: take}, (_, b) => ({id: `b-${idx}-${b}`, kind: 'cta' as const, title: 'cap-hit', text: '', label: '', image: '', filled: true})),
      });
      left -= take;
    }
    const p = {...initialProject(), id: 'cap-board', name: 'Cap Board', pages, activePageId: pages[0].id};
    return {version: 1 as const, entries: [entryFor(p, '2026-12-06T00:00:00.000Z', 'personal')]};
  };
  const exact = findInLibrary(makeTextLib(FIND_MAX_SCAN_MATCHES), {query: 'cap-hit', scope: 'text'});
  assert.equal(exact.total, FIND_MAX_SCAN_MATCHES);
  assert.equal(exact.capped, false, 'exact bound dropped nothing');
  const over = findInLibrary(makeTextLib(FIND_MAX_SCAN_MATCHES + 1), {query: 'cap-hit', scope: 'text'});
  assert.equal(over.total, FIND_MAX_SCAN_MATCHES);
  assert.equal(over.capped, true, '501st match was dropped');
});

test('findInLibrary maps case-expanding characters (U+0130) back to original snippet offsets and collapses whitespace in query and haystack (F)', async () => {
  const {findInLibrary, FIND_MAX_SNIPPET} = await import('../src/agent/find');
  const {initialProject} = await import('../src/model');
  const {entryFor} = await import('../src/workspace/library');

  // 1. Many Turkish dotted capitals İ (U+0130 -> "i\u0307", 2 UTF-16 units) before the match shift lower.indexOf past the real match.
  const turkish = initialProject();
  turkish.name = 'Istanbul Notes';
  turkish.brief = 'İ'.repeat(120) + 'TARGET_WORD' + 'z'.repeat(220);

  // 2. Multi-space / newline whitespace in both haystack and query must match and center the snippet on the match.
  const spaced = initialProject();
  spaced.name = 'Spaced   Title';
  spaced.brief = 'a'.repeat(130) + '  hello\n\n   world  ' + 'b'.repeat(130);
  spaced.pages.push({
    id: 'spaced-page',
    name: 'Autumn   Menu',
    blocks: [{id: 'sp-1', kind: 'cta', title: 'p'.repeat(120) + ' tea\n\t house ' + 'q'.repeat(120), text: '', label: '', image: '', filled: true}],
  });

  const lib = {
    version: 1 as const,
    entries: [
      entryFor(turkish, '2026-12-06T00:00:00.000Z', 'personal'),
      entryFor(spaced, '2026-12-06T00:01:00.000Z', 'personal'),
    ],
  };

  const tHit = findInLibrary(lib, {query: 'target_word', scope: 'boards'});
  assert.equal(tHit.matches.length, 1);
  assert.equal(tHit.matches[0].kind, 'board');
  assert.ok(tHit.matches[0].snippet && tHit.matches[0].snippet.includes('TARGET_WORD'), `U+0130 snippet must include TARGET_WORD, got: ${tHit.matches[0].snippet}`);
  assert.ok(tHit.matches[0].snippet.length <= FIND_MAX_SNIPPET);

  const sBoard = findInLibrary(lib, {query: 'hello   \n  world', scope: 'boards'});
  assert.equal(sBoard.matches.length, 1, 'multi-space/newline query matches multi-space/newline brief');
  assert.equal(sBoard.matches[0].kind, 'board');
  assert.ok(sBoard.matches[0].snippet && sBoard.matches[0].snippet.includes('hello world'), `snippet centers on collapsed match, got: ${sBoard.matches[0].snippet}`);

  const sPage = findInLibrary(lib, {query: 'autumn  menu', scope: 'pages'});
  assert.equal(sPage.matches.length, 1, 'collapsed whitespace matches page name');

  const sText = findInLibrary(lib, {query: 'tea   house', scope: 'text'});
  assert.equal(sText.matches.length, 1, 'collapsed whitespace matches block text');
  assert.equal(sText.matches[0].kind, 'text');
  assert.ok(sText.matches[0].snippet.includes('tea house'), `text snippet includes match: ${sText.matches[0].snippet}`);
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
  // O3: find is refused with 423 and its own connection sentence while the door is closed, on every surface.
  for (const surface of ['loopback', 'mcp', 'inApp']) {
    const closedFind = await runAgent('find', {query: ''}, surface);
    assert.equal(closedFind.status, 423, `${surface}: ${JSON.stringify(closedFind)}`);
    assert.doesNotMatch(closedFind.error ?? '', /writing is off/i);
    assert.match(closedFind.error ?? '', /not connected/i);
  }
  // Creating, renaming, archiving, restoring refuse with 423 while the door is closed.
  assert.equal((await runAgent('board', {name: 'Blocked'})).status, 423);
  assert.equal((await runAgent('rename', {name: 'Blocked', reason: 'Rename.', base_revision: 'r2:1:2:3'})).status, 423);
  assert.equal((await runAgent('archive', {project_id: 'any-board'})).status, 423);
  assert.equal((await runAgent('restore', {project_id: 'any-board'})).status, 423);

  await rig.page.evaluate('scene.mark()');
  const openBefore = await runAgent('contract');
  const openFind = await runAgent('find', {query: ''});
  assert.equal(openFind.ok, true, JSON.stringify(openFind));
  assert.ok(openFind.matches.length >= 1);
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

test('every edit row and surface checks the door (423) before arguments (400) before stale revision (409), including act/command/ui undo (M7, O5)', async () => {
  const {commands} = await import('../src/agent/commands.mjs');
  const editRouted = commands.filter(r => r.grade === 'edit' && r.route).map(r => r.id).sort();

  await rig.page.evaluate('scene.mark()');
  const contract = await runAgent('contract');
  const pageId = contract.active_page_id as string;
  const heroId = contract.pages.find((p: any) => p.page_id === pageId).blocks.find((b: any) => b.kind === 'hero').block_id as string;
  // Make one initial edit so Undo has a recorded step to undo (O5).
  const seed = await runAgent('edit', {blockId: heroId, field: 'title', text: 'Seed title', reason: 'Seed an undoable change.', base_revision: contract.revision});
  assert.equal(seed.ok, true, JSON.stringify(seed));

  const cases: Array<{rowId: string; kind: string; payload: (rev?: string) => Record<string, unknown>}> = [
    {rowId: 'edit.apply', kind: 'apply', payload: rev => ({page_id: pageId, ops: [{op: 'update', block_id: heroId, fields: {title: 'Apply title'}}], reason: 'Apply edit.', ...(rev ? {base_revision: rev} : {})})},
    {rowId: 'edit.text', kind: 'edit', payload: rev => ({blockId: heroId, field: 'title', text: 'Text edit', reason: 'Text edit.', ...(rev ? {base_revision: rev} : {})})},
    {rowId: 'edit.system', kind: 'system', payload: rev => ({id: 'mono', reason: 'Switch system.', ...(rev ? {base_revision: rev} : {})})},
    {rowId: 'edit.project-rename', kind: 'rename', payload: rev => ({name: 'Renamed board', reason: 'Rename board.', ...(rev ? {base_revision: rev} : {})})},
    {rowId: 'screen.act', kind: 'act', payload: rev => ({action: 'undo', data: {seq: String(seed.seq)}, reason: 'Undo via act.', ...(rev ? {base_revision: rev} : {})})},
    {rowId: 'screen.command', kind: 'command', payload: rev => ({query: 'Pointer lab page', reason: 'Add pointer lab via command.', ...(rev ? {base_revision: rev} : {})})},
    {rowId: 'screen.ui', kind: 'ui', payload: rev => ({action: 'act', name: 'undo', data: {seq: String(seed.seq)}, reason: 'Undo via ui act.', ...(rev ? {base_revision: rev} : {})})},
    {rowId: 'screen.ui', kind: 'ui', payload: rev => ({action: 'command', query: 'Pointer lab page', reason: 'Add pointer lab via ui command.', ...(rev ? {base_revision: rev} : {})})},
  ];
  assert.deepEqual([...new Set(cases.map(c => c.rowId))].sort(), editRouted, 'table-driven check covers every routed edit row');

  for (const surface of ['loopback', 'mcp', 'inApp']) {
    for (const c of cases) {
      // 1. Disconnected without base_revision -> 423 (never 400).
      await rig.page.evaluate('scene.resetDoor([], false)');
      const closed = await runAgent(c.kind, c.payload(), surface);
      assert.equal(closed.status, 423, `${c.rowId}/${c.kind} on ${surface} closed must be 423, got ${JSON.stringify(closed)}`);

      // 2. Connected without base_revision -> 400 naming base_revision, seq unchanged.
      await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
      const before = await runAgent('state', {}, surface);
      const noRev = await runAgent(c.kind, c.payload(), surface);
      assert.equal(noRev.status, 400, `${c.rowId}/${c.kind} on ${surface} without base_revision must be 400, got ${JSON.stringify(noRev)}`);
      assert.match(noRev.error ?? '', /base_revision/, `${c.rowId}/${c.kind}: ${noRev.error}`);
      assert.equal((await runAgent('state', {}, surface)).seq, before.seq, `${c.rowId}/${c.kind} without base_revision changed nothing`);

      // 3. Connected with stale base_revision -> 409 stale, seq unchanged.
      const stale = await runAgent(c.kind, c.payload('r2:stale'), surface);
      assert.equal(stale.status, 409, `${c.rowId}/${c.kind} on ${surface} stale must be 409, got ${JSON.stringify(stale)}`);
      assert.equal(stale.stale, true);
      assert.equal((await runAgent('state', {}, surface)).seq, before.seq);
    }
  }

  // 4. Connected with current base_revision and seq: act undo actually runs and records an undo.
  await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
  const live = await runAgent('state');
  const undone = await runAgent('act', {action: 'undo', data: {seq: String(seed.seq)}, reason: 'Undo seed edit.', base_revision: live.revision});
  assert.equal(undone.ok, true, JSON.stringify(undone));
  assert.equal((await runAgent('state')).seq, live.seq + 1);
});

test('on Home with the door closed, command returns 423 regardless of hidden HTML or section board while static person-only act stays 403 (M1)', async () => {
  // Prepare both a section-page hidden board and an HTML-page hidden board.
  for (const kind of ['section', 'html'] as const) {
    await rig.page.evaluate("scene.resetDoor(['claude-code'], false)");
    if (kind === 'html') {
      const rev = (await runAgent('state')).revision;
      const made = await runAgent('apply', {reason: 'Add html page.', base_revision: rev, ops: [{op: 'html_page', name: 'HTML Page', html: '<p>Hello</p>'}]});
      assert.equal(made.ok, true, JSON.stringify(made));
      const rev2 = (await runAgent('state')).revision;
      const switched = await runAgent('act', {action: 'page', data: {id: made.created_pages[0].page_id}, reason: 'Open html page.', base_revision: rev2});
      assert.equal(switched.ok, true, JSON.stringify(switched));
    }
    // Go to Home with door closed.
    await rig.page.evaluate('scene.resetDoor([], true)');
    for (const query of ['save', 'view', 'Save the picked page as HTML', 'View only']) {
      for (const [cmdKind, payload] of [['command', {query}], ['ui', {action: 'command', query}]] as const) {
        const res = await runAgent(cmdKind, payload);
        assert.equal(res.status, 423, `Home closed (${kind} hidden) ${cmdKind} "${query}" must be 423, got ${JSON.stringify(res)}`);
      }
    }
    // Statically named person-only actions still report 403 on Home even with door closed.
    for (const action of ['approve', 'agent-connect', 'view-only', 'hub-delete', 'download-page-html']) {
      assert.equal((await runAgent('act', {action})).status, 403, `Home closed static act ${action}`);
      assert.equal((await runAgent('ui', {action: 'act', name: action})).status, 403, `Home closed static ui ${action}`);
    }
    // Connected on Home: command never resolves against the hidden board's palette (returns Home hint, not 403).
    await rig.page.evaluate("scene.resetDoor(['claude-code'], true)");
    for (const query of ['save', 'view', 'Save the picked page as HTML', 'View only']) {
      const res = await runAgent('command', {query});
      assert.equal(res.screen, 'home', `Home open (${kind} hidden) command "${query}": ${JSON.stringify(res)}`);
      assert.equal(res.visible, false);
      assert.notEqual(res.status, 403, `Home open must not consult hidden board palette for "${query}"`);
    }
  }
});

test('renaming another board leaves the open board count alone, syncs Home project name, archiving the open board or repeating archive/restore returns 409, and library changes show notices in both languages (M2, M3)', async () => {
  const {page} = rig;
  const oneSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;
  const latestToast = () => page.evaluate(() => [...document.querySelectorAll('#toast .ui-toast-text')].map(el => el.textContent?.trim() ?? '').at(-1) ?? '');
  const connectCount = () => page.evaluate(() => document.querySelector('[data-connect-writes]')?.textContent?.trim() ?? '0');

  await page.evaluate('scene.mark()');
  const openA = await runAgent('contract');
  const openId = openA.project.project_id as string;
  assert.equal(await connectCount(), '0');

  // Create board B while A is open -> notice names agent and B; A's connected count stays 0.
  const createdB = await runAgent('board', {name: 'Side Project'}, 'mcp');
  assert.equal(createdB.ok, true, JSON.stringify(createdB));
  assert.equal(await connectCount(), '0', 'creating another board does not bump open board count');
  assert.match(await latestToast(), /Claude Code.*Side Project/, 'notice names agent and created board');

  // Rename board B while A is open -> notice names agent and B; A's connected count stays 0.
  const renamedB = await runAgent('rename', {project_id: createdB.project_id, name: 'Side Studio', reason: 'Update title.', base_revision: createdB.revision}, 'mcp');
  assert.equal(renamedB.ok, true, JSON.stringify(renamedB));
  assert.equal(await connectCount(), '0', 'renaming another board does not bump open board count (M2)');
  assert.match(await latestToast(), /Claude Code.*Side Studio/, 'notice names agent and renamed board');

  // Archiving the board currently open in the editor is refused with 409 and one sentence (M3).
  const archiveOpen = await runAgent('archive', {project_id: openId}, 'mcp');
  assert.equal(archiveOpen.status, 409, `archiving open board must be 409, got ${JSON.stringify(archiveOpen)}`);
  assert.equal(oneSentence(archiveOpen.error), 1, archiveOpen.error);

  // Archiving non-open board B succeeds and shows notice; archiving again returns 409.
  const archB = await runAgent('archive', {project_id: createdB.project_id}, 'mcp');
  assert.equal(archB.ok, true, JSON.stringify(archB));
  assert.match(await latestToast(), /Claude Code.*Side Studio/, 'notice names agent and archived board');
  const archAgain = await runAgent('archive', {project_id: createdB.project_id}, 'mcp');
  assert.equal(archAgain.status, 409, `re-archiving must be 409, got ${JSON.stringify(archAgain)}`);
  assert.equal(oneSentence(archAgain.error), 1, archAgain.error);

  // Restoring archived board B succeeds and shows notice; restoring again returns 409.
  const restB = await runAgent('restore', {project_id: createdB.project_id}, 'mcp');
  assert.equal(restB.ok, true, JSON.stringify(restB));
  assert.match(await latestToast(), /Claude Code.*Side Studio/, 'notice names agent and restored board');
  const restAgain = await runAgent('restore', {project_id: createdB.project_id}, 'mcp');
  assert.equal(restAgain.status, 409, `re-restoring active board must be 409, got ${JSON.stringify(restAgain)}`);
  assert.equal(oneSentence(restAgain.error), 1, restAgain.error);

  // Renaming board A from Home keeps in-memory project.name in sync for contract and guide (M2).
  // Clear earlier visible/queued notices first so the Home rename notice appears immediately rather than waiting behind them.
  while (await page.locator('#toast .toast-dismiss').count() > 0) {
    await page.locator('#toast .toast-dismiss').first().click();
  }
  await page.evaluate("scene.resetDoor(['claude-code'], true)");
  const renamedA = await runAgent('rename', {project_id: openId, name: 'Light Atelier Fresh', reason: 'Refresh title.', base_revision: openA.revision}, 'mcp');
  assert.equal(renamedA.ok, true, JSON.stringify(renamedA));
  const homeContract = await runAgent('contract');
  assert.equal(homeContract.last_project.name, 'Light Atelier Fresh', 'Home contract reflects renamed open board');
  assert.match(await latestToast(), /Claude Code.*Light Atelier Fresh/, 'Home rename shows notice');
  await page.evaluate('scene.board()');
  const editorGuide = await runAgent('guide');
  assert.match(editorGuide.guide, /Light Atelier Fresh/, 'Editor guide reflects in-memory project renamed from Home');

  // Renaming the open board through Home's UI form keeps in-memory project.name in sync too (M2).
  await page.evaluate('scene.home()');
  const openCard = page.locator(`[data-project-id="${openId}"]`);
  await openCard.locator('.folio-more summary').click();
  await openCard.locator('[data-action="hub-rename"]').click();
  await page.locator('#hub-rename-form input[name="name"]').fill('Light Atelier Studio');
  await page.locator('#hub-rename-form button[type="submit"]').click();
  const afterUiRename = await runAgent('contract');
  assert.equal(afterUiRename.last_project.name, 'Light Atelier Studio', 'Home contract reflects UI hub rename');
  await page.evaluate('scene.board()');
  assert.match((await runAgent('guide')).guide, /Light Atelier Studio/, 'Editor guide reflects UI hub rename');

  // Korean UI keeps agent refusals in English while the person's notices stay Korean (F).
  await page.evaluate(() => { localStorage.setItem('aphrodite-ui-language', 'ko'); });
  await page.reload();
  await page.locator('[data-action="welcome-sample"], [data-action="hub-open"]').first().waitFor();
  await page.evaluate('scene.board()');
  await page.evaluate('scene.resetDoor([], false)');
  const koFindClosed = await runAgent('find', {query: ''});
  assert.equal(koFindClosed.status, 423);
  assert.doesNotMatch(koFindClosed.error, /[가-힣]/, `readNeedsConnection to agent stays English in Korean UI: ${koFindClosed.error}`);
  assert.match(koFindClosed.error, /not connected/i);
  await page.evaluate('scene.mark()');
  const koOpen = await runAgent('contract');
  const koArchiveOpen = await runAgent('archive', {project_id: koOpen.project.project_id});
  assert.equal(koArchiveOpen.status, 409);
  assert.doesNotMatch(koArchiveOpen.error, /[가-힣]/, `archiveOpenRefused to agent stays English in Korean UI: ${koArchiveOpen.error}`);
  const koCreated = await runAgent('board', {name: '가을 시안'});
  assert.equal(koCreated.ok, true);
  assert.match(await latestToast(), /Claude Code.*가을 시안.*[가-힣]/, 'Korean notice names agent and board');
  const koRestoreActive = await runAgent('restore', {project_id: koCreated.project_id});
  assert.equal(koRestoreActive.status, 409);
  assert.match(koRestoreActive.error, /is already active, not archived/, `notArchived to agent stays English in Korean UI: ${koRestoreActive.error}`);
  assert.equal((await runAgent('archive', {project_id: koCreated.project_id})).ok, true);
  const koArchiveAgain = await runAgent('archive', {project_id: koCreated.project_id});
  assert.equal(koArchiveAgain.status, 409);
  assert.match(koArchiveAgain.error, /is already archived/, `alreadyArchived to agent stays English in Korean UI: ${koArchiveAgain.error}`);
});

test('an agent cannot open the sample over an open board in the editor, but can from Home and the person still can from Welcome (O6)', async () => {
  const {page} = rig;
  await page.evaluate('scene.mark()');
  const before = await runAgent('contract');
  const openId = before.project.project_id as string;

  // In the editor, welcome-sample from an agent is refused with 409 across surfaces and leaves the open board alone.
  for (const surface of ['loopback', 'mcp', 'inApp']) {
    for (const [kind, payload] of [
      ['act', {action: 'welcome-sample'}],
      ['ui', {action: 'act', name: 'welcome-sample'}],
    ] as const) {
      const res = await runAgent(kind, payload, surface);
      assert.equal(res.status, 409, `${surface}/${kind} welcome-sample in editor must be 409, got ${JSON.stringify(res)}`);
      assert.match(res.error ?? '', /Home/i);
    }
  }
  assert.equal((await runAgent('contract')).project.project_id, openId, 'open board was not replaced');

  // From Home, an allowed agent can still reach welcome-sample.
  await page.evaluate('scene.home()');
  const fromHome = await runAgent('act', {action: 'welcome-sample'}, 'loopback');
  assert.equal(fromHome.ok, true, `welcome-sample from Home should succeed: ${JSON.stringify(fromHome)}`);
  const openedSample = await runAgent('contract');
  assert.equal(openedSample.screen, 'editor');
  assert.notEqual(openedSample.project.project_id, openId, 'sample board opened from Home');

  // The person's own trusted click on welcome-sample from the Welcome sheet while in the editor still works.
  const currentId = openedSample.project.project_id as string;
  await page.evaluate('scene.welcome()');
  await page.locator('#modal-root [data-action="welcome-sample"]').click();
  await page.locator('.space-frame.active').waitFor();
  assert.notEqual((await runAgent('contract')).project.project_id, currentId, 'person click on welcome-sample still opens a fresh sample');
});

test('the second-line refusals inside hub-delete, hub-delete-confirm, ws-delete and ws-delete-confirm block untrusted clicks directly (O8)', async () => {
  const {page} = rig;
  await page.evaluate('scene.mark()');
  // Create a second board and go to Home, plus create a second workspace via trusted clicks.
  const side = await runAgent('board', {name: 'Protected Board'});
  assert.equal(side.ok, true, JSON.stringify(side));
  const boardId = side.project_id as string;
  await page.evaluate('scene.home()');
  await page.locator('.folio-ws summary').click();
  await page.locator('[data-action="ws-new"]').click();
  await page.locator('#workspace-form input[name="name"]').fill('Protected Workspace');
  await page.locator('#workspace-form button[type="submit"]').click();
  const wsId = await page.evaluate(() => {
    const book = JSON.parse(localStorage.getItem('aphrodite-workspaces-v1') ?? '{}') as {workspaces?: Array<{id: string; name: string}>};
    return book.workspaces?.find(w => w.name === 'Protected Workspace')?.id ?? '';
  });
  assert.ok(wsId, 'second workspace exists');

  const countBoards = () => page.evaluate(() => JSON.parse(localStorage.getItem('aphrodite-project-library-v1') ?? '{}').entries?.length ?? 0);
  const countWorkspaces = () => page.evaluate(() => JSON.parse(localStorage.getItem('aphrodite-workspaces-v1') ?? '{}').workspaces?.length ?? 0);
  const boardsBefore = await countBoards();
  const workspacesBefore = await countWorkspaces();

  // Directly dispatch untrusted synthetic clicks onto real DOM buttons for all four delete handlers, bypassing runAgentCommand.
  for (const [act, id] of [
    ['hub-delete', boardId],
    ['hub-delete-confirm', boardId],
    ['ws-delete', wsId],
    ['ws-delete-confirm', wsId],
  ] as const) {
    await page.evaluate(([actionName, targetId]) => {
      const b = document.createElement('button');
      b.dataset.action = actionName;
      b.dataset.id = targetId;
      document.querySelector('#app')!.append(b);
      b.click();
      b.remove();
    }, [act, id] as const);
    assert.equal(await page.locator('#modal-root .modal').count(), 0, `untrusted ${act} must not open a delete dialog`);
    assert.equal(await countBoards(), boardsBefore, `untrusted ${act} must not delete any board`);
    assert.equal(await countWorkspaces(), workspacesBefore, `untrusted ${act} must not delete any workspace`);
  }

  // Trusted person clicks on hub-delete + hub-delete-confirm and ws-delete + ws-delete-confirm still succeed.
  await page.locator('.folio-ws summary').click();
  await page.locator(`.folio-ws [data-action="ws-switch"]`).first().click();
  const card = page.locator(`[data-project-id="${boardId}"]`);
  await card.locator('.folio-more summary').click();
  await card.locator('[data-action="hub-delete"]').click();
  await page.locator('#modal-root [data-action="hub-delete-confirm"]').click();
  assert.equal(await countBoards(), boardsBefore - 1, 'trusted person hub-delete-confirm removes board');

  await page.locator('.folio-ws summary').click();
  await page.locator(`.folio-ws [data-action="ws-switch"][data-id="${wsId}"]`).click();
  await page.locator('.folio-ws summary').click();
  await page.locator('[data-action="ws-settings"]').click();
  await page.locator('#modal-root [data-action="ws-delete"]').click();
  await page.locator('#modal-root [data-action="ws-delete-confirm"]').click();
  assert.equal(await countWorkspaces(), workspacesBefore - 1, 'trusted person ws-delete-confirm removes workspace');
});

test('notices wait behind the allow dialog without data-over-ask, keep allow dialog hit-testable at 1280x720/1280x600/1024x520, protect person Undo and save-failure notices, and live full life after Escape and ⌘K (Sec 4)', async () => {
  const {page} = rig;
  const toastTexts = () => page.evaluate(() => [...document.querySelectorAll('#toast .ui-toast-text')].map(el => el.textContent?.trim() ?? ''));

  // 0. Static check: data-over-ask docking CSS is removed.
  const surfacesCss = readFileSync(new URL('../src/ui/screens/surfaces.css', import.meta.url), 'utf8');
  assert.doesNotMatch(surfacesCss, /data-over-ask/, 'surfaces.css must remove data-over-ask docking');

  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  const longName = (n: number) => `Long Board Name ${n} — ${'A'.repeat(42)}`;

  // 1. One notice raised before allow dialog opens, then allow dialog opens -> nothing drawn over allow dialog.
  const pre = await runAgent('board', {name: longName(1)}, 'mcp');
  assert.equal(pre.ok, true, JSON.stringify(pre));
  assert.ok((await toastTexts()).some(t => t.includes(longName(1))), 'create notice shown before allow dialog');

  const asked = await page.evaluate(() => (window as any).aphroditeAgent.run('connect', {}, 'other-agent', 'loopback'));
  assert.equal(asked.status, 'asked');
  await page.locator('.ask-modal').waitFor();
  assert.equal((await toastTexts()).length, 0, 'no notices may be drawn while allow dialog is open');
  assert.equal(await page.evaluate(() => document.querySelector('#toast')?.getAttribute('data-over-ask')), null, 'data-over-ask attribute must not be set');

  // 2. Four more long-name notices arrive while allow dialog is open (5 total pending).
  for (let i = 2; i <= 5; i++) {
    const made = await runAgent('board', {name: longName(i)}, 'mcp');
    assert.equal(made.ok, true, JSON.stringify(made));
  }
  assert.equal((await toastTexts()).length, 0, 'all 5 notices wait while allow dialog is open');

  // 3. Hit-test requester name, title, close button, decline and allow at 1280x720, 1280x600, and 1024x520.
  for (const vp of [{width: 1280, height: 720}, {width: 1280, height: 600}, {width: 1024, height: 520}]) {
    await page.setViewportSize(vp);
    const hits = await page.evaluate(() => {
      const selectors = ['.ask-who-name', '#ask-modal-title', '.ask-modal [data-action="close-modal"]', '.ask-modal [data-action="ask-decline"]', '.ask-modal [data-action="ask-allow"]'];
      return selectors.map(sel => {
        const el = document.querySelector(sel) as HTMLElement | null;
        if (!el) return {sel, ok: false, hit: 'missing'};
        const r = el.getBoundingClientRect();
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {sel, ok: !!at && (at === el || el.contains(at) || at.contains(el)), hit: at?.className ?? String(at)};
      });
    });
    for (const h of hits) {
      assert.equal(h.ok, true, `${vp.width}x${vp.height} ${h.sel} was obscured by ${h.hit}`);
    }
  }
  await page.setViewportSize({width: 1280, height: 720});

  // 4. Wait 1.5s while dialog is open, then close via Escape: Declined person toast keeps its line while longName(1) and longName(2) show immediately and longName(3) waits behind it.
  await page.waitForTimeout(1_500);
  await page.keyboard.press('Escape');
  await page.locator('.ask-modal').waitFor({state: 'detached'});
  const afterEscape = await toastTexts();
  assert.equal(afterEscape.length, 3, `expected 3 revealed lines, got ${JSON.stringify(afterEscape)}`);
  assert.ok(afterEscape[0].includes(longName(1)) && afterEscape[1].includes(longName(2)), `got ${JSON.stringify(afterEscape)}`);
  assert.match(afterEscape[2], /Declined/i, `person's Declined toast is preserved: ${JSON.stringify(afterEscape)}`);

  // Notice raised under dialog still lives past the time it would have expired had its clock run under the dialog.
  await page.waitForTimeout(3_000);
  assert.ok((await toastTexts()).some(t => t.includes(longName(1))), 'revealed notice lives its full life after Escape');

  // Dismissing the first two lines reveals longName(3) and the count line for the 2 overflow notices (all 5 shown or counted).
  await page.locator('#toast .toast-dismiss').first().click();
  assert.ok((await toastTexts()).some(t => t.includes(longName(3))), `third notice returns in full: ${JSON.stringify(await toastTexts())}`);
  await page.locator('#toast .toast-dismiss').first().click();
  const withCount = await toastTexts();
  assert.ok(withCount.some(t => /Agents changed boards 2 more times\./.test(t)), `expected count line for overflow notices, got ${JSON.stringify(withCount)}`);

  // Clear remaining toasts and human lease from clicking dismiss.
  while ((await toastTexts()).length > 0) {
    await page.locator('#toast .toast-dismiss').first().click();
  }
  await page.evaluate("scene.resetDoor(['claude-code'], false)");

  // 5. Notice raised under allow dialog replaced by trusted ⌘K (Neon M-2): shows immediately, lives full life, and expires cleanly (not frozen).
  const asked2 = await page.evaluate(() => (window as any).aphroditeAgent.run('connect', {}, 'cmdk-agent', 'loopback'));
  assert.equal(asked2.status, 'asked');
  await page.locator('.ask-modal').waitFor();
  const underCmdK = await runAgent('board', {name: 'Under CmdK Board'}, 'mcp');
  assert.equal(underCmdK.ok, true, JSON.stringify(underCmdK));
  assert.equal((await toastTexts()).length, 0);
  await page.waitForTimeout(1_500);
  await page.keyboard.press('Meta+k');
  await page.locator('#command-search').waitFor();
  assert.ok((await toastTexts()).some(t => t.includes('Under CmdK Board')), 'notice reveals when trusted ⌘K replaces allow dialog');
  await page.waitForTimeout(3_000);
  assert.ok((await toastTexts()).some(t => t.includes('Under CmdK Board')), 'notice still alive during full life after ⌘K');
  await page.waitForTimeout(3_500);
  assert.equal((await toastTexts()).some(t => t.includes('Under CmdK Board')), false, 'notice expires cleanly after full life (not frozen)');
  await page.keyboard.press('Escape');
  // Unanswered request returns after ⌘K closes; decline it cleanly.
  await page.locator('.ask-modal [data-action="ask-decline"]').click();
  await page.locator('.ask-modal').waitFor({state: 'detached'});

  // 6. Person's toast with Undo chip survives 3 visible/pending agent notices, and bumped newest agent notice returns later.
  while ((await toastTexts()).length > 0) {
    await page.locator('#toast .toast-dismiss').first().click();
  }
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  for (let i = 1; i <= 3; i++) {
    const r = await runAgent('board', {name: `Stack Board ${i}`}, 'mcp');
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  assert.equal((await toastTexts()).length, 3);
  // Person picks a block and deletes it -> person toast with Undo chip appears and bumps Stack Board 3 back to wait.
  await page.evaluate('scene.pick()');
  await page.locator('[data-action="delete-block"]').first().click();
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  assert.equal(await page.locator('#toast .toast-undo').count(), 1, 'person Undo toast appears immediately even with 3 agent notices visible');
  // 2 more agent notices arrive -> Undo toast stays untouched.
  for (let i = 4; i <= 5; i++) {
    const r = await runAgent('board', {name: `Stack Board ${i}`}, 'mcp');
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  assert.equal(await page.locator('#toast .toast-undo').count(), 1, 'person Undo toast survives pending agent notices');
  // Dismissing an earlier agent notice brings Stack Board 3 back in full.
  await page.locator('#toast .toast-dismiss').first().click();
  assert.ok((await toastTexts()).some(t => t.includes('Stack Board 3')), `bumped newest notice returns when a slot opens: ${JSON.stringify(await toastTexts())}`);

  // 7. Save-failure (Unmissable) notice is never pushed out by agent notices, and notice text runs through boardWords (Opus #9).
  while ((await toastTexts()).length > 0) {
    await page.locator('#toast .toast-dismiss').first().click();
  }
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  await page.evaluate(() => (window as any).scene.toast('Project changed since preview. Create a new preview.'));
  assert.ok((await toastTexts()).some(t => t.includes('Board changed since preview.')), 'notice translates project -> board for the person');
  for (let i = 6; i <= 10; i++) {
    const r = await runAgent('board', {name: `Flood Board ${i}`}, 'mcp');
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  assert.ok((await toastTexts()).some(t => t.includes('Board changed since preview.')), 'system/save-failure notice is never pushed out by agent notices');
});

test('agents cannot press hub-archive or other toggle/shortcut controls around named rows, while the person still can (D)', async () => {
  const {page} = rig;
  const oneSentence = (text: string) => text.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;
  const commandsMod = await import('../src/agent/commands.mjs') as Record<string, unknown>;
  const agentControlRefusal = commandsMod.agentControlRefusal as ((name: unknown) => string | undefined) | undefined;
  assert.equal(typeof agentControlRefusal, 'function', 'commands.mjs exports agentControlRefusal');

  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  const side = await runAgent('board', {name: 'Archive Guard Board'}, 'mcp');
  assert.equal(side.ok, true, JSON.stringify(side));
  const id = side.project_id as string;
  assert.equal((await runAgent('archive', {project_id: id}, 'mcp')).ok, true);

  // Move to Home where hub-archive would otherwise run.
  await page.evaluate('scene.home()');
  for (const surface of ['loopback', 'mcp', 'inApp']) {
    for (const [kind, payload] of [
      ['act', {action: 'hub-archive', data: {id}}],
      ['ui', {action: 'act', name: 'hub-archive', data: {id}}],
    ] as const) {
      const res = await runAgent(kind, payload, surface);
      assert.equal(res.status, 403, `hub-archive via ${kind}/${surface} must be 403, got ${JSON.stringify(res)}`);
      assert.equal(oneSentence(String(res.error ?? '')), 1, `one sentence: ${res.error}`);
      assert.match(String(res.error ?? ''), /aphrodite_archive_board/, `names aphrodite_archive_board: ${res.error}`);
      assert.match(String(res.error ?? ''), /aphrodite_restore_board/, `names aphrodite_restore_board: ${res.error}`);
    }
  }
  // Archived board stayed archived (not silently restored by hub-archive).
  assert.equal((await runAgent('find', {query: 'Archive Guard Board'})).matches.length, 0);
  assert.equal((await runAgent('find', {query: 'Archive Guard Board', include_archived: true})).matches.length, 1);

  // Other shortcut / toggle controls around named rows or Home workspace forms are refused 403 in one English sentence.
  const shortcuts: Array<[string, RegExp]> = [
    ['hub-rename', /aphrodite_rename_board/],
    ['hub-duplicate', /not available to agents yet/i],
    ['hub-pin', /arrangement|not available/i],
    ['hub-move', /arrangement|not available/i],
    ['ws-new', /workspace/i],
    ['ws-settings', /workspace/i],
    ['ws-pick-color', /workspace/i],
    ['ws-pick-emoji', /workspace/i],
    ['ws-clear-image', /workspace/i],
    ['local-delete', /aphrodite_delete_image/],
    ['local-delete-confirm', /aphrodite_delete_image/],
    ['reference-delete', /aphrodite_forget_reference/],
    ['taste-consent', /taste/i],
    ['taste-forget', /taste/i],
  ];
  for (const [actName, pattern] of shortcuts) {
    assert.ok(agentControlRefusal!(actName), `table defines agentControlRefusal for ${actName}`);
    for (const [kind, payload] of [
      ['act', {action: actName, data: {id}}],
      ['ui', {action: 'act', name: actName, data: {id}}],
    ] as const) {
      const res = await runAgent(kind, payload, 'loopback');
      assert.equal(res.status, 403, `${actName} via ${kind} must be 403, got ${JSON.stringify(res)}`);
      assert.equal(oneSentence(String(res.error ?? '')), 1, `${actName} refusal must be one sentence: ${res.error}`);
      assert.match(String(res.error ?? ''), pattern, `${actName}: ${res.error}`);
    }
  }

  // The person's own click on hub-archive on Home still restores the archived board.
  await page.locator('[data-action="hub-filter"][data-filter="archived"]').click();
  const card = page.locator(`[data-project-id="${id}"]`);
  await card.locator('.folio-more summary').click();
  await card.locator('[data-action="hub-archive"]').click();
  await page.waitForTimeout(300);
  assert.equal((await runAgent('find', {query: 'Archive Guard Board'})).matches.length, 1, 'person click on hub-archive still restores');
});

test('an unallowed caller on Home learns nothing about hidden boards via state, contract, guide or library list (E)', async () => {
  const {page} = rig;
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  const c0 = await runAgent('contract');
  const secretId = c0.project.project_id as string;
  const ren = await runAgent('rename', {name: 'Secret Board Alpha', reason: 'Name for leak test.', base_revision: c0.revision});
  assert.equal(ren.ok, true, JSON.stringify(ren));
  await page.evaluate(id => (window as any).scene.storeLock(id, true), secretId);

  // Move to Home with door closed.
  await page.evaluate('scene.resetDoor([], true)');

  // 1. GET /agent/state blanks hidden board fields (pageCount, viewOnly, project, page, undo, redo).
  const state = await runAgent('state');
  assert.equal(state.ok, true);
  assert.equal(state.state.screen, 'home');
  assert.equal(state.state.pageCount, '', `pageCount must be blank on Home, got ${state.state.pageCount}`);
  assert.equal(state.state.viewOnly, '', `viewOnly must be blank on Home, got ${state.state.viewOnly}`);
  assert.equal(state.state.project, '');
  assert.equal(state.state.undo, '');
  assert.equal(state.state.redo, '');
  assert.doesNotMatch(JSON.stringify(state), /Secret Board Alpha/);
  assert.ok(!JSON.stringify(state).includes(secretId));

  // 2. GET /agent/contract omits last_project when not allowed; includes it when allowed.
  const closedContract = await runAgent('contract');
  assert.equal(closedContract.screen, 'home');
  assert.equal(closedContract.visible, false);
  assert.equal(closedContract.last_project, undefined, `unallowed Home contract must omit last_project: ${JSON.stringify(closedContract)}`);
  assert.doesNotMatch(JSON.stringify(closedContract), /Secret Board Alpha/);
  assert.ok(!JSON.stringify(closedContract).includes(secretId));

  // 3. GET /agent/guide reveals only Home, connection state, and how to ask — never the board name.
  const closedGuide = await runAgent('guide');
  assert.equal(closedGuide.ok, true);
  assert.match(closedGuide.guide, /on Home/);
  assert.match(closedGuide.guide, /Mode: design/);
  assert.match(closedGuide.guide, /aphrodite_request_connection/);
  assert.doesNotMatch(closedGuide.guide, /Secret Board Alpha/);
  assert.ok(!closedGuide.guide.includes(secretId));

  // 4. Allowed caller on Home receives last_project in contract and board name in guide, while state still blanks off-screen fields.
  await page.evaluate("scene.resetDoor(['claude-code'], true)");
  const allowedContract = await runAgent('contract');
  assert.equal(allowedContract.last_project?.project_id, secretId);
  assert.equal(allowedContract.last_project?.name, 'Secret Board Alpha');
  const allowedGuide = await runAgent('guide');
  assert.match(allowedGuide.guide, /Secret Board Alpha/);
  const allowedState = await runAgent('state');
  assert.equal(allowedState.state.pageCount, '');
  assert.equal(allowedState.state.viewOnly, '');

  // 5. Desktop POST /agent/library {action:'list'} on Home never loads project scope, filters out project images, and omits dir.
  const {keyboardBrowser} = await import('./support/keyboard-browser');
  const desk = await keyboardBrowser();
  try {
    await desk.page.addInitScript(`(() => {
      const calls = [];
      window.__libCalls = calls;
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: (cmd, args) => {
          calls.push({cmd, args});
          if (cmd === 'image_library_list') {
            return Promise.resolve({
              dir: '/Users/secret/Library/Application Support/studio.aphrodite.mela/images',
              images: [
                {id: '0123456789abcdef', scope: 'secret-board-id', name: 'secret-hero.png', width: 800, height: 600, bytes: 1024, mime: 'image/png', modified: 1},
                {id: 'fedcba9876543210', scope: 'global', name: 'shared-logo.png', width: 200, height: 200, bytes: 512, mime: 'image/png', modified: 1},
              ],
            });
          }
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
    await desk.page.waitForFunction(() => Boolean((window as any).aphroditeAgent));
    await desk.page.evaluate('scene.resetDoor([], true)');
    const listed = await desk.page.evaluate(() => (window as any).aphroditeAgent.run('library', {action: 'list'}, 'claude-code', 'loopback'));
    assert.equal(listed.ok, true, JSON.stringify(listed));
    assert.equal(listed.dir, '', `Home library list must not expose folder path, got ${listed.dir}`);
    assert.ok(!listed.images.some((i: any) => i.scope !== 'global' && i.scope !== 'sample'), 'Home library list must not include project-scoped images');
    const allCalls = await desk.page.evaluate(() => (window as any).__libCalls);
    assert.ok(listed.images.some((i: any) => i.id === 'fedcba9876543210' && i.scope === 'global'), `Home library list keeps global images: ${JSON.stringify({listed: {dir: listed.dir, nonSample: listed.images.filter((i: any) => i.scope !== 'sample')}, allCalls})}`);
    assert.ok(listed.images.some((i: any) => i.scope === 'sample'), 'Home library list keeps bundled sample images');
    const calls = await desk.page.evaluate(() => (window as any).__libCalls.filter((c: any) => c.cmd === 'image_library_list'));
    assert.ok(calls.length >= 1);
    assert.equal(calls.at(-1).args?.project, undefined, `Home library list must not query hidden project id: ${JSON.stringify(calls.at(-1))}`);
  } finally {
    await desk.browser.close();
  }
});

test('a disconnected caller sending a lone surrogate gets 423 before 400; once allowed it gets 400 (F)', async () => {
  const {page} = rig;
  await page.evaluate('scene.resetDoor([], false)');
  const bad = 'bad\ud800text';
  for (const [kind, payload] of [
    ['edit', {blockId: 'b1', field: 'title', text: bad, reason: 'x', base_revision: 'r2:1'}],
    ['apply', {reason: bad, base_revision: 'r2:1', ops: []}],
    ['rename', {name: bad, reason: 'x', base_revision: 'r2:1'}],
    ['board', {name: bad}],
    ['find', {query: bad}],
  ] as const) {
    const closed = await runAgent(kind, payload);
    assert.equal(closed.status, 423, `closed ${kind} with lone surrogate must be 423, got ${JSON.stringify(closed)}`);
  }
  await page.evaluate("scene.resetDoor(['claude-code'], false)");
  for (const [kind, payload] of [
    ['edit', {blockId: 'b1', field: 'title', text: bad, reason: 'x', base_revision: 'r2:1'}],
    ['apply', {reason: bad, base_revision: 'r2:1', ops: []}],
    ['rename', {name: bad, reason: 'x', base_revision: 'r2:1'}],
    ['board', {name: bad}],
    ['find', {query: bad}],
  ] as const) {
    const open = await runAgent(kind, payload);
    assert.equal(open.status, 400, `allowed ${kind} with lone surrogate must be 400, got ${JSON.stringify(open)}`);
    assert.match(String(open.error ?? ''), /surrogate/i);
  }
});

test('the allow dialog uses a unique heading id and keeps data-modal on top when a late dialog opens underneath (F)', async () => {
  const {page} = rig;
  await page.evaluate('scene.resetDoor([], false)');
  const asked = await runAgent('connect', {}, 'loopback');
  assert.equal(asked.status, 'asked', JSON.stringify(asked));
  await page.locator('#modal-root .ask-modal').waitFor();

  // Trigger a late non-trusted dialog (font-picker / storage-info) while the allow dialog is open.
  await page.evaluate(`(() => {
    const b = document.createElement('button');
    b.dataset.action = 'storage-info';
    document.querySelector('#app').append(b);
    b.click();
    b.remove();
  })()`);
  await page.waitForTimeout(150);

  const info = await page.evaluate(`(() => {
    const ask = document.querySelector('#modal-root .ask-modal');
    const labelledBy = ask?.getAttribute('aria-labelledby') ?? '';
    const allIds = [...document.querySelectorAll('#modal-root [id]')].map(el => el.id);
    const dupIds = allIds.filter((id, i) => allIds.indexOf(id) !== i);
    const askTitle = labelledBy ? document.getElementById(labelledBy)?.textContent?.trim() ?? '' : '';
    const dataModal = document.querySelector('#app')?.getAttribute('data-modal') ?? '';
    const count = document.querySelectorAll('#modal-root .modal').length;
    return {labelledBy, dupIds, askTitle, dataModal, count};
  })()`) as {labelledBy: string; dupIds: string[]; askTitle: string; dataModal: string; count: number};

  assert.equal(info.count, 2, 'late non-trusted modal sits underneath the allow dialog');
  assert.equal(info.labelledBy, 'ask-modal-title', 'allow dialog uses its own heading id');
  assert.deepEqual(info.dupIds, [], `no duplicate ids in #modal-root: ${JSON.stringify(info.dupIds)}`);
  assert.match(info.askTitle, /Claude Code/);
  assert.equal(info.dataModal, info.askTitle, `data-modal must name the top-most allow dialog, got "${info.dataModal}"`);

  // Clean up modal state.
  await page.locator('#modal-root [data-action="ask-decline"]').click();
  await page.waitForTimeout(150);
  await page.keyboard.press('Escape');
});
