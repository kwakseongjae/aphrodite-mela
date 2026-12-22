import {icon} from '../design/icon';
import {esc} from '../html';
import {clip} from '../text';

/**
 * The export dialog's body (0.3-L4 ③): what can leave the app, one card each. The page in view as one HTML file, the board as
 * one file, and on a board with a section page the files a build works from, as one zip. The board file is the main answer.
 */
export type ExportView = {
  sections: boolean;
  ko: boolean;
  /** The open page's own card (main.ts pageExportHtml), or '' when the open page is a section page. */
  pageCard: string;
  boardExtension: string;
  /** Whether the board's change history goes into what is saved here; undefined when the board has none to choose about. */
  history?: boolean;
  /** How many pages the choices keep as they were before they were deleted or edited, whether they go into what is saved here, and whether that is settled: the history holds their words anyway. Left out when there are none. */
  old?: {n: number; on: boolean; settled: boolean};
  /** The description written on the board, which no screen shows, and whether it goes into what is saved here; undefined when there is none. */
  brief?: {text: string; on: boolean};
  /** Whether the page chosen goes, with the reason and what it was chosen over; undefined when none is. */
  choice?: {reason?: string; on: boolean};
};
/** How much of the description and of the reason the dialog shows: enough to know them by. */
const WORDS_SHOWN = 80;

export function exportBodyHtml(v: ExportView): string {
  const t = (en: string, ko: string) => v.ko ? ko : en;
  const carried = '<p class="ui-help export-carried" data-export-carried hidden></p>';
  // What else goes into both files: only what this board has, a sentence each with the same control, so a plain board shows none.
  const quote = (text: string | undefined) => { const words = text?.trim(); return words ? `<span class="ui-check-help">“${esc(clip(words, WORDS_SHOWN))}${words.length > WORDS_SHOWN ? '…' : ''}”</span>` : ''; };
  const line = (attribute: string, on: boolean, sentence: string, {settled = false, words}: {settled?: boolean; words?: string} = {}) => `<label class="ui-check"><input class="ui-check-input" type="checkbox" ${attribute} ${on ? 'checked' : ''} ${settled ? 'disabled' : ''}><span class="ui-check-box">${icon('check', 'ui-icon')}</span><span class="ui-check-label">${sentence}</span>${quote(words)}</label>`;
  const lines = [
    v.brief && line('data-export-brief', v.brief.on, t('Include the description written on this board earlier.', '이 보드에 예전에 적은 설명도 함께 담아요.'), {words: v.brief.text}),
    v.choice && line('data-export-choice', v.choice.on, v.choice.reason ? t('Include which page was chosen and why.', '고른 결과와 이유도 함께 담아요.') : t('Include which page was chosen.', '고른 결과도 함께 담아요.'), {words: v.choice.reason}),
    v.history !== undefined && line('data-export-history', v.history, t('Include the change history: who changed what, when and why, and what was deleted.', '누가 언제 무엇을 왜 고쳤는지와 지운 내용이 적힌 변경 기록도 함께 담아요.')),
    v.old && line('data-export-old', v.old.on, t(`Include how ${v.old.n} page${v.old.n > 1 ? 's' : ''} you deleted or edited looked before.`, `지우거나 고친 페이지 ${v.old.n}장의 예전 모습도 함께 담아요.`), {settled: v.old.settled}),
  ].filter(Boolean);
  const choices = lines.length ? `<div class="export-also">${lines.join('')}</div>` : '';
  // Where there are two files the choices are for both, so they stand below them.
  const card = (name: string, extension: string, why: string, rest = '') => `<div class="export-board ui-card"><span class="ui-option-icon">${icon('archive', 'ui-icon ui-icon-sm')}</span><div><p class="ui-option-name">${name} <span class="ui-option-ext">.${esc(extension)}</span></p><p class="ui-option-why">${why}</p>${rest}</div></div>`;
  const board = card(t('Board file', '보드 파일'), v.boardExtension, t('Every page, picture and video on this board, and where each one sits, in one file. Whoever receives it opens it in Aphrodite as it is.', '이 보드의 페이지·그림·영상과 놓인 자리를 파일 하나로 담아요. 받은 사람의 Aphrodite에서 그대로 열려요.'), v.sections ? '' : choices);
  const handoff = v.sections ? card(t('Files to build from', '코드로 옮길 때 쓸 파일'), 'zip', t('Each page as HTML with its pictures, and documents that say how the design is made. It opens offline.', '페이지마다 HTML과 그림을 담고, 디자인을 설명하는 문서를 함께 넣어요. 인터넷이 없어도 열려요.'), `<button class="ui-btn ui-btn-secondary export-handoff" data-action="download-bundle">${icon('download', 'ui-icon ui-icon-sm')}<span>${t('Save as .zip', '.zip으로 저장')}</span></button>`) : '';
  return `${carried}<div class="export-choices">${v.pageCard}${board}${handoff}</div>${v.sections ? choices : ''}<div class="export-actions ui-modal-foot ui-modal-foot-plain"><span class="ui-modal-foot-note">${icon('hard-drive', 'ui-icon ui-icon-sm')}${t('Saved on this Mac', '이 Mac에 저장해요')}</span><button class="ui-btn ui-btn-primary ui-btn-md" data-action="download-board-file">${icon('archive', 'ui-icon ui-icon-sm')}<span>${t(`Save the board as .${v.boardExtension}`, `보드를 .${v.boardExtension}로 저장`)}</span></button></div>`;
}
