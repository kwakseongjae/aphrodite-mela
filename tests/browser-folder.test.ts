/**
 * 0.3-L2a fix 1 (B7): a folder chosen in the browser (<input webkitdirectory>) is looked at without
 * keeping a byte. Planning reads and hashes; only the person's press publishes, and only what is used.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {personAt} from '../src/agent/dispatch';
import {newBoard} from '../src/editor/starter';
import {upsertProject, type Library} from '../src/workspace/library';
import {applyHtmlPlan, folderOrProjects, planHtmlImport, type PlanTarget} from '../src/import/plan';
import {folderSelection, selectionFromBrowserDirectory} from '../src/import/browser-folder';

const person = personAt({isTrusted: true})!;
const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const at = (path: string, body: string | Uint8Array<ArrayBuffer>, type = '') => {
  const file = new File([body], path.split('/').at(-1)!, {type});
  Object.defineProperty(file, 'webkitRelativePath', {value: path});
  return file;
};

function env() {
  let library: Library = upsertProject({version: 1, entries: []}, newBoard('빛공방 가을 주문'));
  const target: PlanTarget = {
    current: () => library.entries[0].project,
    storage: () => ({library, limit: {limit: 40_000_000, unit: 'bytes'}, workspaceId: 'personal'}),
    defaultName: n => `Page ${n}`,
    commit: () => { throw 'commit_refused'; },
    saveNew: update => { library = update(library); },
  };
  return {target, library: () => library};
}

test('planning a browser folder publishes nothing; the press publishes the picture a page uses, once, and not the one no page uses', async () => {
  const published: number[] = [];
  const files = [
    at('봄/index.html', '<title>Spring</title><img src="hero.png"><img src="hero.png">', 'text/html'),
    at('봄/event.html', '<title>Event</title><img src="hero.png">', 'text/html'),
    at('봄/hero.png', PNG, 'image/png'),
    at('봄/spare.png', new Uint8Array([...PNG, 0]), 'image/png'),
    at('봄/.secret.html', '<p>hidden</p>', 'text/html'),
    at('봄/notes.txt', 'notes'),
  ];
  const selection = selectionFromBrowserDirectory(files, false, async blob => { published.push(blob.size); return {sha: 'x'.repeat(64), bytes: blob.size, mime: 'image/png'}; });
  assert.deepEqual(selection.folders.map(f => f.name), ['봄']);
  assert.deepEqual(selection.folders[0].names, ['event.html', 'index.html']);
  assert.ok(selection.folders[0].issues.some(i => i.name === '.secret.html' && i.code === 'hidden'));
  assert.ok(selection.folders[0].issues.some(i => i.name === 'notes.txt' && i.code === 'not_html'));
  const {target, library} = env();
  const plan = await planHtmlImport(selection, 'new', target, {via: 'pick'});
  assert.equal(plan.boards.length, 1);
  assert.equal(plan.boards[0].pages.length, 2);
  assert.ok(plan.issues.some(i => i.name === 'spare.png' && i.code === 'unreferenced'), 'the picture no page uses stays out');
  assert.deepEqual(published, [], 'looking publishes nothing');
  assert.equal(library().entries.length, 1, 'and makes no board');
  const result = await applyHtmlPlan(plan, person, target, {});
  assert.equal(result.boards[0].code, 'made');
  assert.equal(published.length, 1, 'the press publishes the one picture the pages use, once');
  assert.equal(library().entries.length, 2);
});

test('a folder of projects: each child folder is its own folder, deeper folders are named and not read', () => {
  const files = [
    at('묶음/top.html', '<p>top</p>', 'text/html'),
    at('묶음/가/a.html', '<p>a</p>', 'text/html'),
    at('묶음/나/b.html', '<p>b</p>', 'text/html'),
    at('묶음/나/old/c.html', '<p>c</p>', 'text/html'),
  ];
  const selection = selectionFromBrowserDirectory(files, true, async () => { throw new Error('nothing is published while looking'); });
  assert.deepEqual(selection.folders.map(f => [f.name, f.directory, f.names]), [['묶음', undefined, ['top.html']], ['가', '가', ['a.html']], ['나', '나', ['b.html']]]);
  assert.deepEqual(selection.folders[2].issues, [{name: 'old', code: 'depth_limit'}]);
  const flat = selectionFromBrowserDirectory(files, false, async () => { throw new Error('unused'); });
  assert.deepEqual(flat.folders.map(f => f.names), [['top.html']], 'one folder looks no further than its own pages');
});

test('the one 폴더 row: a folder whose inner folders hold pages is a folder of projects, and one board otherwise', () => {
  const site = selectionFromBrowserDirectory([at('사이트/index.html', '<p>i</p>', 'text/html'), at('사이트/img/a.png', 'x', 'image/png')], true, async () => { throw new Error('unused'); });
  assert.deepEqual(folderOrProjects(site).folders.map(f => f.name), ['사이트'], 'no inner folder holds pages: one board');
  const both = selectionFromBrowserDirectory([at('모음/top.html', '<p>t</p>', 'text/html'), at('모음/가/a.html', '<p>a</p>', 'text/html')], true, async () => { throw new Error('unused'); });
  assert.equal(folderOrProjects(both), both, 'an inner folder holds pages: a folder of projects, its own pages a board of their own');
  const projects = selectionFromBrowserDirectory([at('묶음/가/a.html', '<p>a</p>', 'text/html'), at('묶음/나/b.html', '<p>b</p>', 'text/html')], true, async () => { throw new Error('unused'); });
  assert.equal(folderOrProjects(projects), projects, 'only inner folders hold pages: a board per folder');
  assert.deepEqual(projects.folders.map(f => f.name), ['묶음', '가', '나']);
});

test('the one 폴더 row, boundary by boundary (fix 2 #4)', async () => {
  const put = async () => { throw new Error('nothing is published while looking'); };
  const pick = (paths: string[]) => folderSelection(paths.map(p => at(p, p.endsWith('.html') ? '<p>x</p>' : PNG, p.endsWith('.html') ? 'text/html' : 'image/png')), put);
  const shape = (s: ReturnType<typeof pick>) => ({folders: s.folders.map(f => [f.name, f.directory ?? null, f.names.length]), issues: s.issues.map(i => i.code)});
  // An empty folder (pictures only): one folder, no pages.
  assert.deepEqual(shape(pick(['빈/a.png'])), {folders: [['빈', null, 0]], issues: []});
  // Only inner folders, none with pages: one folder, no pages.
  assert.deepEqual(shape(pick(['겉/안/a.png', '겉/안2/b.png'])), {folders: [['겉', null, 0]], issues: []});
  // Pages at both levels: a folder of projects, its own pages a board of their own.
  assert.deepEqual(shape(pick(['모음/top.html', '모음/가/a.html'])), {folders: [['모음', null, 1], ['가', '가', 1]], issues: []});
  // 200 projects come in; 201 are refused as a whole, with the reason.
  const projects = (n: number) => Array.from({length: n}, (_, i) => `큰/p${i}/index.html`);
  assert.equal(pick(projects(200)).folders.length, 201);
  assert.deepEqual(shape(pick(projects(201))), {folders: [], issues: ['project_limit']});
  // 201 inner folders that hold no pages do not count as projects: the folder is one board, as at 5c28bac.
  const quiet = pick(['사이트/index.html', ...Array.from({length: 201}, (_, i) => `사이트/img${i}/a.png`)]);
  assert.deepEqual(quiet.folders.map(f => [f.name, f.directory ?? null, f.names]), [['사이트', null, ['index.html']]]);
  // Hidden files and folders: a hidden page is named as hidden, a hidden inner folder is not a project.
  const hidden = pick(['숨김/.draft.html', '숨김/index.html', '숨김/.github/x.html']);
  assert.deepEqual(hidden.folders.map(f => f.name), ['숨김']);
  assert.ok(hidden.folders[0].issues.some(i => i.name === '.draft.html' && i.code === 'hidden'));
  // What the plan makes of them: no page -> no board; one board; a folder of projects -> a board per folder.
  const plan = async (paths: string[]) => (await planHtmlImport(pick(paths), 'new', env().target)).boards.map(b => b.name);
  assert.deepEqual(await plan(['겉/안/a.png']), []);
  assert.equal((await plan(['사이트/index.html', ...Array.from({length: 201}, (_, i) => `사이트/img${i}/a.png`)])).length, 1);
  assert.deepEqual((await plan(['모음/top.html', '모음/가/a.html'])).length, 2);
});
