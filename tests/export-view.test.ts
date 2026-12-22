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
    assert.match(exportBodyHtml({...base, sections, history: false}), /누가 언제 무엇을 왜 고쳤는지와 지운 내용이/);
    assert.match(exportBodyHtml({...base, ko: false, sections, history: false}), /who changed what, when and why.*deleted/);
  }
});

test('the history choice stands below both files where there are two, since both follow it, and in the board file\'s card where that is the only one', () => {
  const two = exportBodyHtml({...base, history: false}), one = exportBodyHtml({...base, sections: false, history: false});
  assert.match(two, /data-action="download-bundle"[\s\S]*<\/div><\/div><\/div><div class="export-also">[\s\S]*class="export-actions/, 'below the cards, above the answer');
  assert.match(one, /class="ui-option-why">[^<]*<\/p><div class="export-also">/, 'in the board file\'s card');
  for (const html of [two, one]) assert.equal(html.split('data-export-history').length, 2, 'one choice');
});

test('what else goes into the files is one list: a line for each thing the board has, one sentence each with the same control, and nothing on a plain board', () => {
  const lines = (html: string) => [...html.matchAll(/<label class="ui-check">([\s\S]*?)<\/label>/g)].map(m => ({attribute: m[1].match(/data-export-[a-z]+/)![0], words: m[1].replace(/<span class="ui-check-help">[^<]*<\/span>/g, '').replace(/<[^>]*>/g, '').trim(), rest: m[1].replace(/data-export-[a-z]+|checked|disabled|<span class="ui-check-(?:label|help)">[^<]*<\/span>/g, '').replace(/\s+/g, ' ')}));
  const all = {brief: {text: 'Lamps', on: true}, choice: {reason: 'Clear', on: true}, history: false, old: {n: 3, on: false, settled: false}};
  for (const sections of [true, false]) for (const ko of [true, false]) {
    const plain = exportBodyHtml({...base, sections, ko}), full = exportBodyHtml({...base, sections, ko, ...all}), got = lines(full);
    assert.deepEqual(lines(plain), [], 'a plain board is asked nothing'); assert.doesNotMatch(plain, /export-also/);
    assert.deepEqual(got.map(l => l.attribute), ['data-export-brief', 'data-export-choice', 'data-export-history', 'data-export-old']);
    assert.equal(new Set(got.map(l => l.rest)).size, 1, 'the same control');
    for (const l of got) assert.equal((l.words.match(/[.?!](?=\s|$)/g) ?? []).length, 1, `one sentence: ${l.words}`);
    assert.equal((full.match(/ui-help/g) ?? []).length, (plain.match(/ui-help/g) ?? []).length, 'and no second line under any');
    for (const one of ['brief', 'choice', 'history', 'old'] as const) assert.equal(lines(exportBodyHtml({...base, sections, ko, [one]: all[one]})).length, 1, one);
  }
  assert.match(exportBodyHtml({...base, ...all}), /지우거나 고친 페이지 3장의 예전 모습도 함께 담아요\./);
  const chosen = exportBodyHtml({...base, choice: {reason: '<b>' + '가'.repeat(200), on: true}});
  assert.match(chosen, /data-export-choice checked[\s\S]*고른 결과와 이유도 함께 담아요\.<\/span><span class="ui-check-help">“&lt;b&gt;가+…”<\/span>/, 'its first words, as words');
  assert.ok(chosen.length < exportBodyHtml(base).length + 900);
  assert.match(exportBodyHtml({...base, choice: {on: false}}), /data-export-choice  >[\s\S]*고른 결과도 함께 담아요\.<\/span><\/label>/, 'with no reason it speaks of none');
  const settled = exportBodyHtml({...base, history: true, old: {n: 1, on: true, settled: true}});
  assert.match(settled, /data-export-old checked disabled/, 'the history holds those words anyway, so with it they go');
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
