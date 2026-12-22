/**
 * 0.3-L4 ③: the export dialog on a board with a section page hands off; on a board without one its two ways out lead.
 * The same controls either way, read off the markup the way tests/surface-actions.test.ts reads every moved surface.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exportBodyHtml, type ExportView} from '../src/editor/export-view.ts';
import {initialProject,isApproved} from '../src/model';
import {shownPage} from '../src/editor/starter';
import {parseBatch} from '../src/agent/ops';
import {runBatch} from '../src/agent/apply';
import {personAt,agentDispatch} from '../src/agent/dispatch';
import {exportPage,pageSource} from '../src/page-export';
import {buildPrompt,fileName} from '../src/export';
import {esc} from '../src/html';
import {reachable} from './support/surfaces.ts';

const CARD = '<div class="export-page ui-card" data-export-page><input type="checkbox" data-export-scripts><button data-action="download-page-html">Download this page</button></div>';
const base: ExportView = {sections: true, ko: true, pageCard: '', boardExtension: 'aph'};

test('a board with a section page offers the board file and the files to build from, with no file read out in the dialog', () => {
  const html = exportBodyHtml(base);
  assert.deepEqual(reachable(html), ['download-board-file', 'download-bundle']);
  assert.match(html, /data-export-carried hidden/, 'what goes out, and what the board came without, is said there');
  assert.match(html, /class="ui-btn ui-btn-primary ui-btn-md" data-action="download-board-file"/, 'saving the board is the main answer there too');
  for (const gone of ['PROMPT.md', 'DESIGN.md', 'index.html', '<pre', '승인', '초안']) assert.ok(!html.includes(gone), gone);
});

test('a board without one offers the board file first and the open page as one HTML file, and none of the handoff', () => {
  const html = exportBodyHtml({...base, sections: false, pageCard: CARD});
  assert.deepEqual(reachable(html), ['download-board-file', 'download-page-html']);
  assert.match(html, /data-export-carried hidden/, 'the note on what the board came without stays');
  assert.match(html, /data-export-scripts/, 'the page keeps its scripts choice');
  assert.match(html, /class="ui-btn ui-btn-primary ui-btn-md" data-action="download-board-file"/, 'saving the board is the main answer');
  for (const gone of ['download-bundle', 'PROMPT.md', '승인']) assert.ok(!html.includes(gone), gone);
});

test('the export dialog is in one language: no Korean on the English screen, whole Korean sentences on the Korean one', () => {
  for (const sections of [true, false]) assert.doesNotMatch(exportBodyHtml({...base, ko: false, sections}), /[ㄱ-ㅎ가-힣]/);
  const ko = exportBodyHtml(base);
  assert.match(ko, /인터넷이 없어도 열려요\./);
  assert.doesNotMatch(exportBodyHtml(base) + exportBodyHtml({...base, sections: false}), /니다[.<]/, 'one tone in one dialog');
});

test('with no page of its own in view, a board without a section page still offers its board file', () => {
  assert.deepEqual(reachable(exportBodyHtml({...base, sections: false})), ['download-board-file']);
});

test('everything the export dialog shows of a page is the page it means: the one the board shows, not a hidden open page', async () => {
  const {readFileSync} = await import('node:fs');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const dialog = main.slice(main.indexOf('function exportModal('), main.indexOf("modalRoot.addEventListener('change'"));
  assert.match(dialog, /page = shownPage\(project\)/);
  assert.doesNotMatch(dialog, /currentPage\(|project\.pages\[0\]|project\.activePageId/);
});

