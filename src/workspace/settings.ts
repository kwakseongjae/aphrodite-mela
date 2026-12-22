import {esc} from '../html';
import type {Language} from '../i18n';
import {themeChoices,type ThemeChoice} from '../theme';
import {themeLabel} from '../editor/help-menu';
import {word} from '../ui/words';

/** Settings (0.3-TN2): the app's look, its language and where the work is kept, in one dialog reached from Home, the board's more menu, 빠른 실행 and ⌘,. */
export function settingsHtml(language:Language,theme:ThemeChoice):string{
  const t=(key:Parameters<typeof word>[0])=>esc(word(key,language));
  const row=(name:string,control:string)=>`<div class="ui-settings-row"><span>${name}</span>${control}</div>`;
  const one=(on:boolean,data:string,text:string)=>`<button type="button" class="ui-seg-item" ${data} aria-pressed="${on}">${esc(text)}</button>`;
  return `<div class="ui-settings">${row(t('pop.theme'),`<div class="ui-seg" role="group" aria-label="${t('pop.theme')}">${themeChoices.map(c=>one(theme===c,`data-action="hub-theme" data-scheme="${c}"`,themeLabel[c][language])).join('')}</div>`)}${row(t('settings.language'),`<div class="ui-seg" role="group" aria-label="${t('settings.language')}">${(['en','ko'] as const).map(l=>one(language===l,`data-action="set-language" data-lang="${l}"`,word('language.nativeName',l))).join('')}</div>`)}${row(t('settings.storage'),`<button type="button" class="ui-btn ui-btn-secondary" data-action="storage-info" aria-label="${t('settings.storage')}">${t('settings.storageOpen')}</button>`)}</div>`;
}
