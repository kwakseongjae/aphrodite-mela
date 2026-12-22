import {icon} from '../design/icon';
import {esc} from '../html';

/**
 * The export dialog's body (0.3-L4 ③). A board with a section page hands off: PROMPT.md, DESIGN.md and the
 * handoff zip. A board without one (0.3-L4b: pictures, videos, pages an agent made) has nothing to hand off, so its two ways
 * out lead: the board as one file, and the page in view as one HTML file. The same controls either way; one set is not drawn.
 */
export type ExportView = {
  sections: boolean;
  ko: boolean;
  view: string;
  code: string;
  /** The open page's own card (main.ts pageExportHtml), or '' when the open page is a section page. */
  pageCard: string;
  pages: number;
  boardExtension: string;
  /** Whether the board's change history goes into what is saved here; undefined when the board has none to choose about. */
  history?: boolean;
  /** How many pages the choices keep as they were before they were deleted or edited, whether they go into what is saved here, and whether that is settled: the history holds their words anyway. Left out when there are none. */
  old?: {n: number; on: boolean; settled: boolean};
  /** Labels main.ts writes through control(), so an agent's description of them matches. */
  labels: {copyPrompt: string; bundle: string};
};

export function exportBodyHtml(v: ExportView): string {
  const t = (en: string, ko: string) => v.ko ? ko : en;
  const carried = '<p class="ui-help export-carried" data-export-carried hidden></p>';
  const boardWhy = t('The whole board as it is, scripts running, for another Aphrodite to open', '보드 전체를 그대로, 스크립트가 도는 채로, 다른 Aphrodite에서 열 수 있게');
  const boardButton = (primary: boolean) => `<button class="ui-btn ${primary ? 'ui-btn-primary' : 'ui-btn-secondary'} ui-btn-md" data-action="download-board-file" data-tip="${esc(boardWhy)}">${icon('archive', 'ui-icon ui-icon-sm')}<span>${t(`Save the board as .${v.boardExtension}`, `보드를 .${v.boardExtension}로 저장`)}</span></button>`;
  const history = v.history === undefined ? '' : `<div class="export-history"><label class="ui-check"><input class="ui-check-input" type="checkbox" data-export-history aria-describedby="export-history-why" ${v.history ? 'checked' : ''}><span class="ui-check-box">${icon('check', 'ui-icon')}</span><span class="ui-check-label">${t('Include the change history', '변경 기록도 함께 담기')}</span></label><p class="ui-help" id="export-history-why">${t('It says who changed what, when and why. If you leave it out, whoever receives the file cannot see it.', '누가 언제 무엇을 왜 고쳤는지 적힌 기록이에요. 담지 않으면 받은 사람은 볼 수 없어요.')}</p></div>`;
  const old = !v.old ? '' : `<div class="export-history"><label class="ui-check"><input class="ui-check-input" type="checkbox" data-export-old aria-describedby="export-old-why" ${v.old.on ? 'checked' : ''} ${v.old.settled ? 'disabled' : ''}><span class="ui-check-box">${icon('check', 'ui-icon')}</span><span class="ui-check-label">${t('Include how deleted or edited pages looked', '지우거나 고친 페이지의 예전 모습도 담기')}</span></label><p class="ui-help" id="export-old-why">${v.old.on ? t(`${v.old.n} page(s) you deleted or edited go out as they looked before.`, `지우거나 고친 페이지 ${v.old.n}장의 예전 모습이 함께 나가요.`) : t(`${v.old.n} page(s) you deleted or edited stay here as they looked before. The choice and its reason still go.`, `지우거나 고친 페이지 ${v.old.n}장의 예전 모습은 담지 않아요. 고른 것과 이유는 그대로 나가요.`)}</p></div>`;
  if (!v.sections) {
    const board = `<div class="export-board ui-card"><span class="ui-option-icon">${icon('archive', 'ui-icon ui-icon-sm')}</span><div><p class="ui-option-name">${t('Board file', '보드 파일')} <span class="ui-option-ext">.${esc(v.boardExtension)}</span></p><p class="ui-option-why">${t(`Every page, picture and video on this board, and where each one sits, in one file. Whoever receives it opens it in Aphrodite as it is.`, `이 보드의 페이지·그림·영상과 놓인 자리를 파일 하나로 담아요. 받은 사람의 Aphrodite에서 그대로 열려요.`)}</p>${history}${old}</div></div>`;
    return `${carried}<div class="export-choices">${v.pageCard}${board}</div><div class="export-actions ui-modal-foot ui-modal-foot-plain"><span class="ui-modal-foot-note">${icon('hard-drive', 'ui-icon ui-icon-sm')}${t('Saved on this Mac', '이 Mac에 저장해요')}</span>${boardButton(true)}</div>`;
  }
  const tabs = `<div class="export-tabs ui-tabs" role="tablist">${['prompt', 'design', 'html'].map(tab => `<button class="ui-tab ${v.view === tab ? 'active' : ''}" role="tab" aria-selected="${v.view === tab}" data-action="export-tab" data-view="${tab}">${tab === 'prompt' ? 'PROMPT.md' : tab === 'design' ? 'DESIGN.md' : 'index.html'}</button>`).join('')}</div>`;
  const contents = `<div class="export-contents ui-help"><span>${icon('file-code-2', 'ui-icon ui-icon-sm')} ${v.pages} HTML ${t(v.pages > 1 ? 'pages' : 'page', '페이지')}</span><span>${icon('palette', 'ui-icon ui-icon-sm')} ${t('Design tokens', '디자인 토큰')}</span><span>${icon('image', 'ui-icon ui-icon-sm')} ${t('Local assets', '로컬 에셋')}</span><span>${icon('folder', 'ui-icon ui-icon-sm')} ${t('Editable board', '편집 가능한 보드')}</span></div>`;
  return `${carried}${tabs}<pre class="export-code ui-mono">${esc(v.code)}</pre>${v.pageCard}${contents}<p class="ui-help export-fine">${t('The HTML is drawn the same way as the preview. Every picture is packed with it, so it also opens offline.', 'HTML은 미리보기와 똑같이 그려요. 그림을 모두 함께 담아서 인터넷이 없어도 열려요.')}</p>${history}${old}<div class="export-actions ui-modal-foot ui-modal-foot-plain">${boardButton(false)}<button class="ui-btn ui-btn-secondary ui-btn-md" data-action="copy-prompt">${icon('copy', 'ui-icon ui-icon-sm')}<span>${esc(v.labels.copyPrompt)}</span></button><button class="ui-btn ui-btn-primary ui-btn-md" data-action="download-bundle">${icon('download', 'ui-icon ui-icon-sm')}<span>${esc(v.labels.bundle)}</span></button></div>`;
}
