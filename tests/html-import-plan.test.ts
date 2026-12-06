import test from 'node:test';
import assert from 'node:assert/strict';
import {agentDispatch, personAt, sourceFor} from '../src/agent/dispatch';
import {begin, end, newHistory, step} from '../src/ledger/session';
import {agentRevision, type Project} from '../src/model';
import {newBoard} from '../src/editor/starter';
import {upsertProject, type Library} from '../src/workspace/library';
import {describeHtmlDrop, planHtmlImport, applyHtmlPlan, type PlanTarget, type ProjectFolder} from '../src/import/plan';
import {commandById} from '../src/agent/commands.mjs';

const person = personAt({isTrusted: true})!;
function fixture(name: string, files: Record<string, string>): ProjectFolder {
  return {
    name, names: Object.keys(files), issues: [], overflow: 0,
    read: async file => new TextEncoder().encode(files[file]),
    inspect: async () => ({sha: 'a'.repeat(64), bytes: 8, mime: 'image/png'}),
    publish: async () => {}, check: async () => {}
  };
}
function setup() {
  const current = newBoard('Open');
  let library: Library = upsertProject({version: 1, entries: []}, current);
  const history = newHistory(current);
  const target: PlanTarget = {
    current: () => current, storage: () => ({library, limit: {limit: 40_000_000, unit: 'bytes'}, workspaceId: 'w'}),
    defaultName: n => 'Page ' + n,
    commit: (change, d, row) => {const before = begin(current, history); change(); end(current, before, {author: d.author, source: sourceFor(row)}, history);},
    saveNew: update => {library = update(library);},
  };
  return {current, history, target, boards: () => library.entries.map(e => e.project)};
}
test('a preview describes its pages, distinct siblings, remote dependencies and refusals without writing', async () => {
  const {target, boards} = setup();
  const folder = fixture(' Open ', {'b.html': '<p><img src="one.png">', 'a.htm': '<title>A</title><script src="https://offline.invalid/s"></script><link rel="stylesheet" href="//offline.invalid/c"><style>@font-face{src:url(https://offline.invalid/f)}</style><img src="one.png">', 'ui.tsx': '<main/>'});
  let published = 0;
  folder.publish = async () => {published++;};
  const plan = await planHtmlImport({folders: [folder], issues: []}, 'new', target);
  const board = plan.boards[0];
  assert.equal(board.name, 'Open (2)');
  assert.deepEqual(board.pages.map(p => p.name), ['A', 'b.html']);
  assert.equal(board.pages[0].bytes, Buffer.byteLength((await folder.read('a.htm', 'document', 999)).buffer as ArrayBuffer));
  assert.equal(board.pages[0].remote, 3);
  assert.deepEqual(board.files, {count: 1, bytes: 8, names: ['one.png']});
  assert.ok(plan.issues.some(i => i.name === 'ui.tsx' && i.code === 'not_html'));
  assert.equal(boards().length, 1); assert.equal(published, 0);
  const events: string[] = [];
  const result = await applyHtmlPlan(plan, person, target, {onProgress: e => events.push(e.kind)});
  assert.deepEqual(events, ['board', 'page', 'page', 'finished']);
  assert.deepEqual(result.boards.map(b => b.code), ['made']);
  const made = boards()[0];
  assert.equal(made.name, board.name);
  assert.equal(made.pages.length, 2);
  assert.deepEqual(made.ledger?.changes.at(-1)?.author, person.author);
  assert.ok(made.ledger?.changes.at(-1)?.baseRevision);
  assert.equal(published, 1);
});

test('the first thirty named pages and the remainder require an explicit choice', async () => {
  const make = async () => {
    const env = setup();
    const docs = Object.fromEntries(Array.from({length: 31}, (_, i) => [String(i).padStart(2, '0') + '.htm', '<p>']));
    const plan = await planHtmlImport({folders: [fixture('A', docs)], issues: []}, 'new', env.target);
    return {...env, plan};
  };
  const a = await make();
  assert.deepEqual(a.plan.boards.map(b => b.pages.length), [30, 1]);
  assert.equal(a.plan.splits[0].remaining, 1);
  assert.equal(a.plan.boards[0].pages.at(-1)?.file, '29.htm');
  assert.deepEqual((await applyHtmlPlan(a.plan, person, a.target)).boards.map(b => b.code), ['split_required', 'split_required']);
  const stop = new AbortController();
  const result = await applyHtmlPlan(a.plan, person, a.target, {acceptSplit: true, signal: stop.signal, onProgress: e => {if (e.kind === 'page') stop.abort();}});
  assert.deepEqual(result.boards.map(b => b.code), ['made', 'cancelled']);
  assert.deepEqual(a.boards().map(p => p.pages.length), [30, 1]);
});

test('a changed revision, failed publication or expired grant leaves the whole destination alone', async () => {
  for (const failure of ['revision', 'publish', 'expiry']) {
    const {current, target, boards} = setup();
    const folder = fixture('Demo', {'one.htm': '<p><img src="one.png">', 'two.htm': '<p>'});
    const plan = await planHtmlImport({folders: [folder], issues: []}, failure === 'revision' ? 'current' : 'new', target);
    if (failure === 'revision') current.brief = 'typed while looking';
    if (failure === 'publish') folder.publish = async () => {throw 'io';};
    if (failure === 'expiry') folder.check = async () => {throw 'expired_grant';};
    const result = await applyHtmlPlan(plan, person, target);
    assert.deepEqual(result.boards.map(b => b.code), [failure === 'revision' ? 'stale_revision' : failure === 'expiry' ? 'expired_grant' : 'io']);
    assert.equal(current.pages.length, 1); assert.equal(boards().length, 1);
  }
});

test('a current board receives multiple selected files in one undo with its base revision', async () => {
  const {current, target, history} = setup();
  const revision = agentRevision(current);
  const plan = await planHtmlImport({folders: [fixture('A', {'one.htm': '<p>'}), fixture('B', {'two.htm': '<p>'})], issues: []}, 'current', target);
  assert.equal(plan.boards.length, 1);
  assert.equal(plan.boards[0].base_revision, revision);
  await assert.rejects(applyHtmlPlan(plan, agentDispatch('test', 'mcp'), target), e => e === 'person_only');
  await applyHtmlPlan(plan, person, target);
  assert.equal(current.pages.length, 3);
  assert.equal(current.ledger?.changes.at(-1)?.baseRevision, revision);
  assert.equal(step(current, 'undo', history, person.author)?.project.pages.length, 1);
  assert.equal(commandById['read.import-plan']?.grade, 'read');
});

test('the pathless panel and OS handover adapters carry only the native capability', async () => {
  const {pickProjectHtml, describeHtmlChoice, takeGrantedHtml} = await import('../src/import/native');
  const calls: {cmd: string; args: Record<string, unknown>;}[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const choice = {grant: 'opaque', names: ['first.html'], overflow: 0};
  const native = {folders: [{...choice, name: 'Folder', issues: []}], issues: []};
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: {
      __APHRODITE_IMPORT__: 'shell', __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args: Record<string, unknown>) => {calls.push({cmd, args}); return cmd === 'html_import_take' ? [choice] : native;}
      }
    }
  });
  try {
    await assert.rejects(pickProjectHtml('tree', agentDispatch('agent', 'mcp')), e => e === 'person_only');
    assert.equal(calls.length, 0);
    assert.equal((await pickProjectHtml('tree', person))?.folders[0].name, 'Folder');
    const [fromOS] = await takeGrantedHtml();
    assert.equal((await describeHtmlChoice(fromOS, true)).folders[0].names[0], 'first.html');
    assert.deepEqual(calls.map(c => c.cmd), ['html_project_pick', 'html_import_take', 'html_project_describe']);
    assert.deepEqual(calls[0].args, {shell: 'shell', folder: true, tree: true});
    assert.deepEqual(calls[2].args, {shell: 'shell', grant: 'opaque', tree: true});
  } finally {if (original) Object.defineProperty(globalThis, 'window', original); else Reflect.deleteProperty(globalThis, 'window');}
});

test('a full current board previews the remaining pages as new boards before anything lands', async () => {
  const {target, current, boards} = setup();
  const files = Object.fromEntries(Array.from({length: 30}, (_, i) => [String(i).padStart(2, '0') + '.html', '<p>']));
  const plan = await planHtmlImport({folders: [fixture('Drop', files)], issues: []}, 'current', target);
  assert.deepEqual(plan.boards.map(b => [b.destination, b.pages.length]), [['current', 29], ['new', 1]]);
  assert.equal(plan.splits[0].remaining, 1);
  assert.equal((await applyHtmlPlan(plan, person, target)).boards[0].code, 'split_required');
  assert.deepEqual((await applyHtmlPlan(plan, person, target, {acceptSplit: true})).boards.map(b => b.code), ['made', 'made']);
  assert.equal(current.pages.length, 30);
  assert.equal(boards()[0].pages[0].name, '29.html');
});

test('an empty folder and a selected source document have explicit outcomes', async () => {
  const {target} = setup();
  const plan = await planHtmlImport({folders: [fixture('Empty', {}), fixture('Sources', {'page.jsx': '<x/>'})], issues: []}, 'new', target);
  assert.ok(plan.issues.some(i => i.name === 'Empty' && i.code === 'no_html'));
  assert.ok(plan.issues.some(i => i.name === 'page.jsx' && i.code === 'not_html'));
  assert.deepEqual((await applyHtmlPlan(plan, person, target)).issues, plan.issues);
});

test('a page reports remote scripts, imported styles, and font sources separately', async () => {
  const {target} = setup();
  const folder = fixture('Net', {'index.html': '<base href="https://offline.invalid/"><script src="app.js"></script><style>@import "//offline.invalid/s"; @font-face{src:url(f)}</style><link rel="preload" as="font" href="https://offline.invalid/f">'});
  const plan = await planHtmlImport({folders: [folder], issues: []}, 'new', target);
  assert.deepEqual(plan.boards[0].pages[0].network, {style: 1, script: 1, font: 2, other: 1});
});

test('undo work stays local to its board when an occupied name changes after preview', async () => {
  const {target, boards} = setup();
  const plan = await planHtmlImport({folders: [fixture('A', {'one.html': '<p>'}), fixture('B', {'two.html': '<p>'})], issues: []}, 'new', target);
  const result = await applyHtmlPlan(plan, person, target, {
    onProgress: event => {
      if (event.kind === 'finished') target.saveNew(latest => upsertProject(latest, newBoard('B')), person, 'outside.project-new');
    }
  });
  assert.deepEqual(result.boards.map(b => b.code), ['made', 'name_changed']);
  assert.deepEqual(boards().map(p => p.name), ['B', 'A', 'Open']);
});

test('page progress follows successful file publication and a failed board has no library entry', async () => {
  const {target, boards} = setup();
  const folder = fixture('A', {'a.html': '<img src="a.png">', 'b.html': '<img src="b.png">'});
  const log: string[] = [];
  folder.inspect = async name => ({sha: name[0].repeat(64), mime: 'image/png', bytes: 8});
  folder.publish = async hashes => {log.push(hashes.map(s => s[0]).join('')); if (hashes.some(s => s[0] === 'b')) throw 'missing';};
  const plan = await planHtmlImport({folders: [folder], issues: []}, 'new', target);
  const result = await applyHtmlPlan(plan, person, target, {onProgress: e => log.push(e.kind === 'page' ? e.page : e.kind)});
  assert.deepEqual(log, ['board', 'a', 'a.html', 'b']);
  assert.equal(result.boards[0].code, 'missing');
  assert.equal(boards().length, 1);
});

test('a split decision, an exhausted library and document diagnostic overflow are visible before apply', async () => {
  const {target, boards} = setup();
  const folder = fixture('Big', Object.fromEntries(Array.from({length: 130}, (_, i) => [String(i).padStart(3, '0') + '.html', '<p>'])));
  const storage = target.storage;
  target.storage = () => ({...storage(), limit: {unit: 'chars', limit: 100}});
  const plan = await planHtmlImport({folders: [folder], issues: []}, 'new', target);
  assert.equal(plan.omittedByCode.document_limit, 2);
  assert.equal(plan.splits[0].remaining, 100);
  assert.ok(plan.limits.includes('library_limit'));
  assert.equal(plan.boards[0].code, 'library_limit');
  assert.equal((await applyHtmlPlan(plan, person, target, {acceptSplit: true})).boards[0].code, 'library_limit');
  assert.equal(boards().length, 1);
});

test('a pending edit saved by the current-board commit invalidates the preview', async () => {
  const {target, current} = setup();
  const folder = fixture('A', {'a.html': '<p>'});
  const plan = await planHtmlImport({folders: [folder], issues: []}, 'current', target);
  const commit = target.commit;
  target.commit = (change, d, row) => {current.name = 'changed during flush'; commit(change, d, row);};
  assert.equal((await applyHtmlPlan(plan, person, target)).boards[0].code, 'stale_revision');
  assert.equal(current.pages.length, 1);
  await assert.rejects(applyHtmlPlan(plan, person, target), e => e === 'invalid_plan');
});

test('a rejected asynchronous library write stops before the next board', async () => {
  const {target, boards} = setup();
  const plan = await planHtmlImport({folders: [fixture('One', {'a.html': '<p>'}), fixture('Two', {'b.html': '<p>'})], issues: []}, 'new', target);
  target.saveNew = async () => {await Promise.resolve(); throw 'denied';};
  assert.deepEqual((await applyHtmlPlan(plan, person, target)).boards.map(b => b.code), ['denied', 'not_started']);
  assert.equal(boards().length, 1);
});

test('a file or several loose HTML files can be previewed directly without access to siblings', async () => {
  const {target} = setup();
  const files = [new File(['<img src="a.png">'], 'a.html'), new File(['<div/>'], 'a.tsx')];
  for (const input of [files[0], files]) {
    const plan = await planHtmlImport(input, 'current', target);
    assert.deepEqual(plan.boards[0].pages.map(p => p.file), ['a.html']);
    assert.ok(plan.issues.some(i => i.code === 'no_folder'));
    if (Array.isArray(input)) assert.ok(plan.issues.some(i => i.code === 'not_html'));
  }
});

test('a screen can cancel on the next event-loop turn even when every page is in memory', async () => {
  const {target} = setup();
  const plan = await planHtmlImport([new File(['<p>'], 'one.html'), new File(['<p>'], 'two.html')], 'new', target);
  const stop = new AbortController();
  const result = await applyHtmlPlan(plan, person, target, {
    signal: stop.signal, onProgress: e => {
      if (e.kind === 'finished') setTimeout(() => stop.abort(), 0);
    }
  });
  assert.deepEqual(result.boards.map(b => b.code), ['made', 'cancelled']);
});

test('a font too large for a frame is carried and named with its display limit', async () => {
  const {target} = setup();
  const folder = fixture('Fonts', {'a.html': '<style>@font-face{src:url(big.woff)}</style>'});
  folder.inspect = async () => ({sha: 'a'.repeat(64), mime: 'font/woff', bytes: 8 * 1024 * 1024 + 1});
  const plan = await planHtmlImport({folders: [folder], issues: []}, 'new', target);
  assert.equal(plan.boards[0].files.count, 1);
  assert.ok(plan.issues.some(i => i.name === 'big.woff' && i.code === 'font_frame_limit'));
  assert.ok(plan.limits.includes('font_frame_limit'));
});

test('the library receives creation under the ordinary outside row and the result names unmade pages', async () => {
  const {target} = setup();
  const stop = new AbortController();
  const plan = await planHtmlImport({folders: [fixture('One', {'a.html': '<p>'}), fixture('Two', {'b.html': '<p>'})], issues: []}, 'new', target);
  const save = target.saveNew;
  target.saveNew = (library, d, row) => {
    assert.equal(d, person);
    assert.equal(row, 'outside.project-new');
    assert.equal(commandById[row].grade, 'outside');
    return save(library, d, row);
  };
  const result = await applyHtmlPlan(plan, person, target, {signal: stop.signal, onProgress: e => {if (e.kind === 'finished') stop.abort();}});
  assert.deepEqual(result.boards[0].unmade, []);
  assert.deepEqual(result.boards[1].unmade, [{file: 'b.html', name: 'b.html', folder: 'Two'}]);
});

test('two plans installing after a wait use the latest library in each transaction', async () => {
  const {target,boards}=setup();
  const plans=await Promise.all(['One','Two'].map(name=>planHtmlImport({folders:[fixture(name,{'a.html':'<p>'})],issues:[]},'new',target)));
  const save=target.saveNew;
  target.saveNew=async (...args)=>{await new Promise<void>(resolve=>setTimeout(resolve,0));return save(...args);};
  const results=await Promise.all(plans.map(plan=>applyHtmlPlan(plan,person,target)));
  assert.deepEqual(results.map(r=>r.boards[0].code),['made','made']);
  assert.deepEqual(boards().map(p=>p.name).sort(),['One','Open','Two']);
});

test('each page identifies every inspected network reference and the distinct bytes it brings', async () => {
  const {target} = setup();
  const contents = {
    'one.html': '<script defer src="//cdn.invalid/a"></script><link rel=stylesheet href="local.css"><img src="p.png"><img src="p.png">',
    'two.htm': '<base href="https://other.invalid/"><link rel=preload as=font href="font.woff"><a href="guide">guide</a><img src="//cdn.invalid/a">',
    'local.css': '@import "//cdn.invalid/sheet"; @font-face{src:url(https://cdn.invalid/font)} a{background:url(//cdn.invalid/a)}',
  };
  const source = fixture('Group', contents);
  source.names = ['one.html', 'two.htm'];
  const {boards: [board]} = await planHtmlImport({folders: [source], issues: []}, 'new', target);
  assert.deepEqual(board.pages.map(p => [p.file, p.networkReferences]), [
    ['one.html', [
      {url: '//cdn.invalid/a', kind: 'script'}, {url: '//cdn.invalid/sheet', kind: 'stylesheet'},
      {url: 'https://cdn.invalid/font', kind: 'font'}, {url: '//cdn.invalid/a', kind: 'other'},
    ]],
    ['two.htm', [
      {url: 'https://other.invalid/', kind: 'other'}, {url: 'font.woff', kind: 'font'},
      {url: 'guide', kind: 'other'}, {url: '//cdn.invalid/a', kind: 'other'},
    ]],
  ]);
  assert.deepEqual(board.pages.map(p => p.remote), [4, 4]);
  assert.deepEqual(board.pages.map(p => p.files), [
    {count: 2, bytes: Buffer.byteLength(contents['local.css']) + 8, names: ['local.css', 'p.png']},
    {count: 0, bytes: 0, names: []},
  ]);
});

test('selection refusals, unused top-level files and loose files carry displayable kind codes', async () => {
  const {target} = setup();
  const source = fixture('Site', {'index.htm': '<img src="used.png">'});
  source.issues = [
    {name: 'Doc.PDF', code: 'not_html'}, {name: 'notes', code: 'not_html'},
    {name: 'used.png', code: 'unreferenced'}, {name: 'unused.WOFF2', code: 'unreferenced'},
  ];
  const plan = await planHtmlImport({folders: [source], issues: [{name: 'component.JSX', code: 'not_html'}]}, 'current', target);
  assert.deepEqual(plan.issues.map(i => [i.name, i.code, i.fileKind]), [
    ['component.JSX', 'not_html', 'jsx'], ['Doc.PDF', 'not_html', 'pdf'],
    ['notes', 'not_html', 'other'], ['unused.WOFF2', 'unreferenced', 'woff2'],
  ]);
  const loose = await planHtmlImport(new File([''], 'component.TSX'), 'new', target);
  assert.equal(loose.issues.find(i => i.code === 'not_html')?.fileKind, 'tsx');
});

test('a project drop requires a fresh pick as one selection and never asks for bytes or a path', async () => {
  const {target, boards} = setup();
  let reads = 0;
  function transfer(entries: (() => unknown)[], types = ['Files']) {
    return {types, get files() { reads++; throw Error('flattened selection'); }, items: entries.map(getEntry => ({
      kind: 'file', webkitGetAsEntry: getEntry, getAsFile() { reads++; throw Error('read file'); },
    }))} as unknown as DataTransfer;
  }
  const directory = {name: 'pages.html', isDirectory: true, get fullPath() { reads++; throw Error('path'); }};
  const file = {name: 'one.htm', isDirectory: false};
  assert.equal(describeHtmlDrop(transfer([], ['text/plain'])), null);
  for (const [entries, expected] of [
    [[() => file, () => directory], 'folder_picker_required'],
    [[() => null], 'project_picker_required'], [[() => file], 'project_picker_required'],
    [[() => {throw Error('protected');}], 'project_picker_required'], [[], 'project_picker_required'],
  ] as const) {
    const input = describeHtmlDrop(transfer([...entries]))!;
    const plan = await planHtmlImport(input, 'new', target);
    assert.deepEqual(plan.issues.map(i => i.code), [expected]);
    assert.deepEqual(plan.boards, []);
    assert.deepEqual((await applyHtmlPlan(plan, person, target)).boards, []);
  }
  assert.equal(reads, 0);
  assert.equal(boards().length, 1);
});

test('current, new and retried plans keep the same 60 MiB of pictures', async () => {
  const {target} = setup();
  const folder = fixture('Album', {'index.html': '<img src="photo.png">'});
  folder.inspect = async () => ({sha: 'a'.repeat(64), bytes: 60 * 2 ** 20, mime: 'image/png'});
  const selection = {folders: [folder], issues: []};
  const current = await planHtmlImport(selection, 'current', target);
  const fresh = await planHtmlImport(selection, 'new', target);
  folder.publish = async () => { throw 'io'; };
  assert.equal((await applyHtmlPlan(fresh, person, target)).boards[0].code, 'io');
  const retry = await planHtmlImport(selection, 'new', target);
  for (const plan of [current, fresh, retry]) {
    assert.deepEqual(plan.boards[0].files, {names: ['photo.png'], count: 1, bytes: 60 * 2 ** 20});
    assert.deepEqual(plan.issues, []);
  }
});

test('four 30 MiB sub-projects each plan and publish their picture', async () => {
  const {target} = setup();
  const published: string[] = [];
  const folders = ['A', 'B', 'C', 'D'].map(name => ({
    ...fixture(name, {'index.html': '<img src="photo.png">'}), directory: name,
    inspect: async () => ({sha: name.toLowerCase().repeat(64), bytes: 30 * 2 ** 20, mime: 'image/png'}),
    publish: async () => {published.push(name);}
  }));
  const plan = await planHtmlImport({folders, issues: []}, 'new', target);
  assert.deepEqual(plan.boards.map(b => b.files.bytes), Array(4).fill(30 * 2 ** 20));
  assert.deepEqual(plan.issues, []);
  assert.deepEqual((await applyHtmlPlan(plan, person, target)).boards.map(b => b.code), Array(4).fill('made'));
  assert.deepEqual(published, ['A', 'B', 'C', 'D']);
});

test('a project_limit selection previews and applies zero boards', async () => {
  const {target, boards} = setup();
  const plan = await planHtmlImport({folders: [], issues: [{name: 'Collection', code: 'project_limit'}]}, 'new', target);
  assert.deepEqual(plan.limits, ['project_limit']);
  assert.deepEqual(plan.boards, []);
  assert.deepEqual((await applyHtmlPlan(plan, person, target)).boards, []);
  assert.equal(boards().length, 1);
});

test('each tree board brings the stylesheet and picture it uses from the shared directory', async () => {
  const {target, boards} = setup();
  const pictureBytes = 70 * 2 ** 20;
  const css = 'body{background-image:url(photo.png)}';
  const html = '<link rel="stylesheet" href="../shared/site.css"><img src="../../else.png">';
  const published: string[] = [];
  const folders = ['Alpha', 'Beta'].map(name => ({
    ...fixture(name, {'index.html': html}), directory: name,
    read: async (file: string) => {
      if (file === 'index.html') return new TextEncoder().encode(html);
      assert.equal(file, '../shared/site.css');
      return new TextEncoder().encode(css);
    },
    inspect: async (file: string) => {
      assert.equal(file, '../shared/photo.png');
      return {sha: 'a'.repeat(64), bytes: pictureBytes, mime: 'image/png'};
    },
    publish: async (hashes: string[]) => {assert.deepEqual(hashes, ['a'.repeat(64)]); published.push(name);}
  }));
  const shared = {...fixture('shared', {}), directory: 'shared',
    issues: ['site.css', 'photo.png'].map(name => ({name, code: 'unreferenced'}))};
  const plan = await planHtmlImport({folders: [...folders, shared], issues: []}, 'new', target);
  assert.deepEqual(plan.boards.map(b => b.files), Array(2).fill({
    count: 2, bytes: pictureBytes + css.length, names: ['../shared/photo.png', '../shared/site.css']
  }));
  assert.deepEqual(plan.issues.filter(i => i.code === 'outside').map(i => i.name), ['../../else.png', '../../else.png']);
  assert.ok(!plan.issues.some(i => i.code === 'unreferenced'));
  assert.deepEqual((await applyHtmlPlan(plan, person, target)).boards.map(b => b.code), ['made', 'made']);
  assert.deepEqual(published, ['Alpha', 'Beta']);
  for (const board of boards().filter(b => published.includes(b.name))) assert.match(board.pages[0].html!, /media:a{64}/);
});
