/**
 * 0.3-L4 ③: the export dialog on a board with a section page hands off; on a board without one its two ways out lead.
 * The same controls either way, read off the markup the way tests/surface-actions.test.ts reads every moved surface.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exportBodyHtml, type ExportView} from '../src/editor/export-view.ts';
import {editorCalls} from './support/editor-calls';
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

test('the history choice says what is in it, the deleted words too, on every board', () => {
  for (const sections of [true, false]) {
    assert.match(exportBodyHtml({...base, sections, history: false}), /누가 언제 무엇을 왜 고쳤는지.*지운 내용도/);
    assert.match(exportBodyHtml({...base, ko: false, sections, history: false}), /who changed what, when and why.*deleted/);
  }
});

test('the history choice stands below both files where there are two, since both follow it, and in the board file\'s card where that is the only one', () => {
  const two = exportBodyHtml({...base, history: false}), one = exportBodyHtml({...base, sections: false, history: false});
  assert.match(two, /data-action="download-bundle"[\s\S]*<\/div><\/div><\/div><div class="export-history">[\s\S]*class="export-actions/, 'below the cards, above the answer');
  assert.match(one, /class="ui-option-why">[^<]*<\/p><div class="export-history">/, 'in the board file\'s card');
  for (const html of [two, one]) assert.equal(html.split('data-export-history').length, 2, 'one choice');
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

test('the export dialog counts only what it offers, by the names on its cards', async () => {
  for (const sections of [true, false]) for (const ko of [true, false]) {
    const screen = {frameHost: {}, outgoing: () => ({}), resolveLocalBytes: () => undefined, uiLanguage: ko ? 'ko' : 'en', ui: (en: string, korean: string) => ko ? korean : en, hasSectionPage: () => sections,
      outgoingCount: async () => ({count: 3, bytes: 2_097_152, locals: 1, held: 0, all: false, pictures: 2})} as Record<string, any>;
    editorCalls(['async function carriedSummary('], screen);
    const said = await screen.carriedSummary({id: 'b'});
    assert.equal(said, ko ? `보드 파일에 그림·영상 4개, 2MB${sections ? ' · 코드로 옮길 때 쓸 파일에 그림 3개' : ''}` : `In the board file: 4 picture(s) and video(s), 2 MB${sections ? ' · In the files to build from: 3 picture(s)' : ''}`);
  }
});

test('what an export says it saved names the file as the dialog does, with no direction to approve', async () => {
  const {readFileSync} = await import('node:fs');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(main, /핸드오프|Handoff exported|Your direction/);
});
