import {esc} from '../html';
import type {Language} from '../i18n';
import {icon,checkMark} from '../design/icon';
import {word} from '../ui/words';

/**
 * Asking an AI (0.3-TN2): which page is meant, the program the person uses, and one button that copies what to paste there.
 * With a page picked the request is about that page; with none, or on an empty board, it is for a new page. A program that
 * reaches the board through the connection is told the board and the page's id and works there itself; a chat that cannot is
 * given the page's HTML with the request, and asked for a file.
 */
export const askTools=['claude-code','codex','chatgpt','gemini'] as const;
export type AskTool=typeof askTools[number];
export function isAskTool(value:unknown):value is AskTool{return askTools.includes(value as AskTool);}
export const askNames:Record<AskTool,string>={'claude-code':'Claude Code',codex:'Codex',chatgpt:'ChatGPT',gemini:'Gemini'};
const reaches=(tool:AskTool)=>tool==='claude-code'||tool==='codex';

export type AskState={language:Language;page?:string;number?:number;tool:AskTool;connected:readonly AskTool[];mark:(tool:AskTool)=>string};
export function askMenuHtml(s:AskState):string{
  const l=s.language,t=(key:Parameters<typeof word>[0],fill?:Record<string,string>)=>esc(word(key,l,fill));
  const state=(tool:AskTool)=>s.connected.includes(tool)?`<span class="ui-menu-key">${t('ask.connected')}</span>`:'';
  return `<div class="ui-ask" data-ask><p class="ui-ask-page"><span>${t('ask.about')}</span><strong>${s.page===undefined?t('rail.newPage'):`${s.number?`<b class="ui-frame-no">${s.number}</b>`:''}${esc(s.page)}`}</strong></p><div class="ui-menu-sep" role="separator"></div><div role="group" aria-label="${t('ask.with')}" data-pop-stay>${askTools.map(tool=>`<button type="button" class="ui-menu-item ui-checkable" role="menuitemradio" aria-checked="${tool===s.tool}" data-action="ask-pick" data-tool="${tool}">${s.mark(tool)}<span>${askNames[tool]}</span>${state(tool)}${tool===s.tool?checkMark():''}</button>`).join('')}</div><div class="ui-menu-sep" role="separator"></div><div class="ui-ask-foot"><button type="button" role="menuitem" class="ui-btn ui-btn-primary ui-btn-block" data-action="ask-copy">${t('ask.copy')}</button><p class="ui-help">${t(s.page===undefined?reaches(s.tool)?'ask.howNew':'ask.howNewPaste':reaches(s.tool)?'ask.howConnected':'ask.howPaste',{tool:askNames[s.tool]})}</p>${reaches(s.tool)&&!s.connected.includes(s.tool)?`<button type="button" role="menuitem" class="ui-btn ui-btn-quiet ui-btn-block" data-action="agent-connect">${icon('unplug','ui-icon')}<span>${t('chat.connect')}</span></button>`:''}</div></div>`;
}
/** What is put on the clipboard. `html` is the page's own source, for a chat that cannot reach the board; a picture or a video has none. */
export function askText(s:{language:Language;tool:AskTool;board:string;page?:string;id?:string;html?:string}):string{
  if(s.page===undefined||s.id===undefined)return reaches(s.tool)?word('ask.textNew',s.language,{board:s.board}):word('ask.textNewPaste',s.language);
  if(reaches(s.tool))return word('ask.textConnected',s.language,{board:s.board,page:s.page,id:s.id});
  const text=word('ask.textPaste',s.language,{page:s.page});
  return s.html?`${text}\n\n${s.html}`:text;
}
