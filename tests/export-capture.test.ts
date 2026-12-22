import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {unzipSync} from 'fflate';
import {initialProject} from '../src/model';
import {writeBoardFile} from '../src/board-file';

const builtExport = await build({
  entryPoints: ['src/export.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  plugins: [{
    name: 'raw-assets',
    setup(b) {
      b.onResolve({filter: /\?raw$/}, a => ({path: resolve(a.resolveDir, a.path.slice(0, -4)), namespace: 'raw'}));
      b.onLoad({filter: /.*/, namespace: 'raw'}, async a => ({contents: await readFile(a.path, 'utf8'), loader: 'text'}));
    },
  }],
});
const {exportBundle} = await import('data:text/javascript;base64,' + Buffer.from(builtExport.outputFiles[0].contents).toString('base64'));

/* 0.3-P3-fix2 #11: an export waits for files to be read and for the person to choose where it goes. Whatever board is
   open by then, the file is the board that was open when Save was pressed: its name, and its pictures' library. And
   the answer to "does this page have videos" goes only into the dialog that asked. Read from the source, as the
   command-effects test reads it: nothing after an export's first wait names the open board. */
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const action = (name: string) => { const at = main.indexOf(`case '${name}':`); assert.ok(at >= 0, name); return main.slice(at, main.indexOf('break;', main.indexOf('finally', at))); };

test('an export names, reads and saves the board open when Save was pressed, never the one open after a wait', () => {
  for (const name of ['download-page-html', 'download-board-file', 'download-bundle']) {
    const body = action(name), after = body.slice(body.indexOf('await '));
    assert.doesNotMatch(after, /\bproject\b|currentPage\(/, `${name}: after its first wait it names only what it held`);
    assert.match(body, /const board=project[,;]/, `${name}: it holds the board Save was pressed on`);
    if (name !== 'download-page-html') assert.match(body.slice(0, body.indexOf('await ')), /[ ,]history=exportHistory[,;]/, `${name}: and whether the history goes with it, as it was chosen then`);
    assert.doesNotMatch(body, /\b(?:exportRun|recordRun|receipt)\(/, `${name}: carries no run receipts`);
    assert.doesNotMatch(after, /local:resolveLocalBytes|,resolveLocalBytes,/, `${name}: its pictures come from that board's library`);
    if (name !== 'download-page-html') assert.match(body, /resolveLocalBytes\(id,board\.id\)/, `${name}: the library of the board held, by its id`);
  }
  // An agent's export of the files goes the same way.
  const agentExport = main.slice(main.indexOf("if(c.format==='files'){"), main.indexOf('approved:isApproved(', main.indexOf("if(c.format==='files'){")) + 40);
  assert.doesNotMatch(agentExport.slice(agentExport.indexOf('await ')), /\bproject\b/, 'an agent\'s export of the files too');
  assert.doesNotMatch(agentExport, /\b(?:exportRun|recordRun|receipt)\(/, 'an agent\'s export carries no run receipts');
  assert.match(agentExport, /resolveLocalBytes\(id,board\.id\)/);
  assert.doesNotMatch(main, /exportBundle\(project,resolveLocalBytes/, 'no export reads the library of whatever board is open later');
  assert.match(main, /async function resolveLocalBytes\(id:string,projectId=project\.id\)/);
  assert.match(main, /'image_library_read',\{id,project:projectId\}/);
});

test('whether a page has videos is answered only into the dialog that asked', () => {
  const at = main.indexOf("const videos = modalRoot.querySelector<HTMLElement>('[data-export-videos]');");
  assert.ok(at >= 0, 'the dialog is held before the files are looked at');
  const then = main.slice(at, main.indexOf('\n', main.indexOf('.then(', at)));
  assert.match(then, /videos\.isConnected/, 'and the answer goes in only while it is still on screen');
  assert.doesNotMatch(then.slice(then.indexOf('.then(')), /modalRoot\.querySelector/, 'never into whatever dialog is open by then');
});

test('exports carry no run receipts and keep their exact format without exportRun', async () => {
  assert.doesNotMatch(main, /\bfunction exportRun\b|\bfunction recordRun\b|\bfunction storeRun\b/, 'dead run helpers are removed from main.ts');
  const verifyPages = readFileSync(new URL('../scripts/verify-pages.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(verifyPages, /exportRun/, 'verify-pages.mjs has no stale exportRun comment');

  const board = initialProject();
  for (const page of board.pages) for (const b of page.blocks) { b.image = ''; delete b.itemImages; }
  const bundleBytes = await exportBundle(board);
  const bundleFiles = Object.keys(unzipSync(bundleBytes)).sort();
  assert.ok(bundleFiles.includes('DESIGN.md') && bundleFiles.includes('PROMPT.md') && bundleFiles.includes('SCENE.json'), 'handoff bundle keeps its standard entries');
  assert.ok(!bundleFiles.some(f => /run|receipt/i.test(f)), 'handoff bundle contains no run receipt files');

  const boardFile = await writeBoardFile(board, {stat: async () => undefined, read: async () => undefined});
  const boardEntries = unzipSync(boardFile.bytes);
  const boardJson = new TextDecoder().decode(boardEntries['board.json']);
  assert.doesNotMatch(boardJson, /assemblyRun|aphrodite\.assembly-run/, 'board file carries no assembly run record');
});
