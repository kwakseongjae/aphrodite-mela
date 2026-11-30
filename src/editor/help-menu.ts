import {esc} from '../html';
import {icon} from '../design/icon';
import type {Language} from '../i18n';
import {themeChoices,type ThemeChoice} from '../theme';
import {words} from '../ui/words';

export type HelpItem={id:string;action?:string;href?:string;en:string;ko:string;keys?:string};

export const helpItems:readonly (HelpItem|'separator')[]=[
  {id:'commands',action:'commands',...words['help.quick'],keys:'⌘K /'},
  {id:'tour-start',action:'tour-start',...words['help.editorTour']},
  {id:'agent',action:'agent',...words['qa.agent']},
  {id:'agent-connect',action:'agent-connect',...words['help.agentConnection']},
  {id:'taste',action:'taste',...words['help.whatAphroditeRemembersAboutYourTaste']},
  'separator',
  {id:'brand-kit',action:'brand-kit',...words['help.aphroditeBrandKit']},
  {id:'release-notes',href:'https://github.com/kwakseongjae/aphrodite-mela/releases',...words['help.releaseNotes']},
  {id:'report-issue',href:'https://github.com/kwakseongjae/aphrodite-mela/issues',...words['help.reportAnIssue']},
  'separator',
  {id:'language-settings',action:'language-settings',...words['qa.language']},
];

/**
 * What the home screen's menu leaves out, and why. The command palette and the editor tour need a
 * canvas. The assembly console describes the page you are editing, which on home is whichever project
 * happens to be in memory — worse than useless. The agent connection and the interface language each
 * have their own control in the top row already, and an entry that duplicates a visible control is
 * one more thing to read. What is left are the three that work the same from either screen.
 */
export const homeOnly=['commands','tour-start','agent-connect','agent','language-settings'];
export const homeHelpItems:readonly (HelpItem|'separator')[]=
  helpItems.filter(item=>item==='separator'||!homeOnly.includes(item.id));

function helpRow(item:HelpItem,ko:boolean):string{
  const label=esc(ko?item.ko:item.en);
  const kbd=item.keys?`<span class="ui-menu-key">${esc(item.keys)}</span>`:'';
  if(item.href)return `<a role="menuitem" class="ui-menu-item" href="${esc(item.href)}" target="_blank" rel="noopener"><span>${label}</span>${icon('arrow-up-right','ui-icon ui-icon-sm')}${kbd}</a>`;
  return `<button type="button" role="menuitem" class="ui-menu-item"${item.action?` data-action="${esc(item.action)}"`:''}><span>${label}</span>${kbd}</button>`;
}

/** The three looks, named the same wherever they are offered: home's theme menu, this menu and the command palette. */
export const themeLabel:Record<ThemeChoice,{en:string;ko:string}>={system:words['find.theme-system'],light:words['find.theme-light'],dark:words['find.theme-dark']};
/** One press sets the whole app's look (main.ts setTheme); the rows sit in a group main.ts redraws in place when the choice changes. */
export function themeRows(choice:ThemeChoice,language:Language):string{
  return themeChoices.map(c=>`<button type="button" class="ui-menu-item" role="menuitemradio" aria-checked="${choice===c}" data-action="hub-theme" data-scheme="${c}"><span>${esc(themeLabel[c][language])}</span>${choice===c?icon('check','ui-icon ui-icon-sm'):''}</button>`).join('');
}

/**
 * `className` lets the home screen render the same list inside its own dropdown chrome. The editor's
 * menu hangs upward from a corner button; home's hangs down from the top row, and reusing the
 * chrome that already works there is safer than a second set of positioning rules.
 */
export function helpMenuHtml(language:Language,items:readonly (HelpItem|'separator')[]=helpItems,className='help-menu',theme?:ThemeChoice):string{
  return `<div class="${className} ui-menu" role="menu">${helpMenuItems(language,items,theme)}</div>`;
}
/** The rows alone, for the editor's help popover (src/ui/popover.ts), which draws its own box. */
export function helpMenuItems(language:Language,items:readonly (HelpItem|'separator')[]=helpItems,theme?:ThemeChoice):string{
  const ko=language==='ko';
  const looks=theme?`<div class="help-sep ui-menu-sep"></div><div role="group" aria-labelledby="help-theme-label" data-theme-menu data-pop-stay><p class="ui-menu-label" id="help-theme-label">${words['pop.theme'][language]}</p>${themeRows(theme,language)}</div>`:'';
  return `${items.map(item=>item==='separator'?'<div class="help-sep ui-menu-sep"></div>':helpRow(item,ko)).join('')}${looks}`;
}
