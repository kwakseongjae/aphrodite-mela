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
  /** The description written on the board, which no screen shows, and whether it goes into what is saved here; undefined when there is none. */
  brief?: {text: string; on: boolean};
};
/** How much of the description the dialog shows: enough to know it by. */
const BRIEF_SHOWN = 80;

export function exportBodyHtml(v: ExportView): string {
  const t = (en: string, ko: string) => v.ko ? ko : en;
  const carried = '<p class="ui-help export-carried" data-export-carried hidden></p>';
  const history = v.history === undefined ? '' : `<div class="export-history"><label class="ui-check"><input class="ui-check-input" type="checkbox" data-export-history aria-describedby="export-history-why" ${v.history ? 'checked' : ''}><span class="ui-check-box">${icon('check', 'ui-icon')}</span><span class="ui-check-label">${t('Include the change history', '변경 기록도 함께 담기')}</span></label><p class="ui-help" id="export-history-why">${t('It says who changed what, when and why, and holds what was deleted. If you leave it out, whoever receives the file cannot see it.', '누가 언제 무엇을 왜 고쳤는지 적혀 있고, 지운 내용도 들어 있어요. 담지 않으면 받은 사람은 볼 수 없어요.')}</p></div>`;
  const brief = v.brief === undefined ? '' : `<div class="export-brief"><label class="ui-check"><input class="ui-check-input" type="checkbox" data-export-brief aria-describedby="export-brief-words" ${v.brief.on ? 'checked' : ''}><span class="ui-check-box">${icon('check', 'ui-icon')}</span><span class="ui-check-label">${t('Include the description written on this board earlier', '이 보드에 예전에 적은 설명도 함께 담기')}</span></label><p class="ui-help" id="export-brief-words">“${esc(clip(v.brief.text.trim(), BRIEF_SHOWN))}${v.brief.text.trim().length > BRIEF_SHOWN ? '…' : ''}”</p></div>`;
  const choices = brief + history;
  // Where there are two files the choices are for both, so they stand below them.
  const card = (name: string, extension: string, why: string, rest = '') => `<div class="export-board ui-card"><span class="ui-option-icon">${icon('archive', 'ui-icon ui-icon-sm')}</span><div><p class="ui-option-name">${name} <span class="ui-option-ext">.${esc(extension)}</span></p><p class="ui-option-why">${why}</p>${rest}</div></div>`;
  const board = card(t('Board file', '보드 파일'), v.boardExtension, t('Every page, picture and video on this board, and where each one sits, in one file. Whoever receives it opens it in Aphrodite as it is.', '이 보드의 페이지·그림·영상과 놓인 자리를 파일 하나로 담아요. 받은 사람의 Aphrodite에서 그대로 열려요.'), v.sections ? '' : choices);
  const handoff = v.sections ? card(t('Files to build from', '코드로 옮길 때 쓸 파일'), 'zip', t('Each page as HTML with its pictures, and documents that say how the design is made. It opens offline.', '페이지마다 HTML과 그림을 담고, 디자인을 설명하는 문서를 함께 넣어요. 인터넷이 없어도 열려요.'), `<button class="ui-btn ui-btn-secondary export-handoff" data-action="download-bundle">${icon('download', 'ui-icon ui-icon-sm')}<span>${t('Save as .zip', '.zip으로 저장')}</span></button>`) : '';
  return `${carried}<div class="export-choices">${v.pageCard}${board}${handoff}</div>${v.sections ? choices : ''}<div class="export-actions ui-modal-foot ui-modal-foot-plain"><span class="ui-modal-foot-note">${icon('hard-drive', 'ui-icon ui-icon-sm')}${t('Saved on this Mac', '이 Mac에 저장해요')}</span><button class="ui-btn ui-btn-primary ui-btn-md" data-action="download-board-file">${icon('archive', 'ui-icon ui-icon-sm')}<span>${t(`Save the board as .${v.boardExtension}`, `보드를 .${v.boardExtension}로 저장`)}</span></button></div>`;
}
