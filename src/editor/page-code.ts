import type {Page, Project} from '../model';
import type {Language} from '../i18n';
import {isStarterPage, shownPage} from './starter';
import {pageSource} from '../page-export';
import {pageHtml} from '../render';
import {esc} from '../html';
import {word} from '../ui/words';
import {icon} from '../design/icon';

/** How much of a page's HTML the card shows; copying always takes all of it. */
export const SHOWN_CODE = 6000;

/** The page's own HTML: a free page's as it is stored, a section page's as it is exported. */
export function pageCode(project: Project, page: Page): string {
  return page.kind ? pageSource(page) : pageHtml(project, page).replaceAll('src="/assets/', 'src="assets/');
}

/** The 코드 tab: the HTML of the page the card is about, and the button that copies it. */
export function pageCodeHtml(project: Project, language: Language): string {
  const page = shownPage(project);
  if (isStarterPage(project, page)) return `<p class="ui-help ui-page-code">${esc(word('frame.emptyTitle', language))}</p>`;
  const code = pageCode(project, page), cut = code.length > SHOWN_CODE;
  return `<div class="ui-page-code"><button type="button" class="ui-btn ui-btn-secondary ui-btn-md" data-action="copy-page-html">${icon('copy', 'ui-icon ui-icon-sm')}<span>${esc(word('code.copy', language))}</span></button><pre class="ui-mono" tabindex="0" aria-label="${esc(word('code.label', language))}"><code>${esc(cut ? code.slice(0, SHOWN_CODE) + '…' : code)}</code></pre>${cut ? `<p class="ui-help">${esc(word('code.cut', language))}</p>` : ''}</div>`;
}
