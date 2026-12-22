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

/** What the page is, as far as asking about it goes: a chat is given an html page's source, and a picture or a video has none. */
export type AskKind='page'|'picture'|'video';
export type AskState={language:Language;page?:string;number?:number;kind?:AskKind;lost?:boolean;held?:string;tool:AskTool;connected:readonly AskTool[];mark:(tool:AskTool)=>string;note?:string;text?:string};
/** How the request is used, in one or two sentences: where to paste it, and what the other side is not given. */
function howText(s:AskState):string{
  const l=s.language,tool={tool:askNames[s.tool]};
  if(s.page===undefined)return word(reaches(s.tool)?'ask.howNew':'ask.howNewPaste',l,tool);
  if(reaches(s.tool))return word('ask.howConnected',l,tool);
  if(s.kind==='picture'||s.kind==='video')return word(s.kind==='video'?'ask.howVideo':'ask.howPicture',l,tool);
  return word('ask.howPaste',l,tool)+(s.lost?' '+word('ask.howLost',l,tool):'');
}
/** `held` says why nothing can be asked for (the board is a record): it stands alone, since any request would be refused. `note` says what happened since it opened (the page changed, the copy failed); `text` is the request itself, to select by hand when it could not be copied. */
export function askMenuHtml(s:AskState):string{
  const l=s.language,t=(key:Parameters<typeof word>[0],fill?:Record<string,string>)=>esc(word(key,l,fill));
  const state=(tool:AskTool)=>s.connected.includes(tool)?`<span class="ui-menu-key">${t('ask.connected')}</span>`:'';
  const about=`<p class="ui-ask-page" id="ask-page"><span>${t('ask.about')}</span> <strong>${s.page===undefined?t('rail.newPage'):`${s.number?`<b class="ui-frame-no">${s.number}</b>`:''}${esc(s.page)}`}</strong></p>`;
  if(s.held)return `<div class="ui-ask" data-ask>${about}<div class="ui-menu-sep" role="separator"></div><p class="ui-help ui-ask-note" id="ask-note" role="menuitem" aria-disabled="true" tabindex="-1">${esc(s.held)}</p></div>`;
  return `<div class="ui-ask" data-ask>${about}${s.note?`<p class="ui-help ui-ask-note" id="ask-note" role="status">${esc(s.note)}</p>`:''}${s.text===undefined?'':`<textarea class="ui-textarea ui-ask-text" id="ask-text" readonly autocomplete="off" rows="6" aria-label="${t('ask.text')}">${esc(s.text)}</textarea>`}<div class="ui-menu-sep" role="separator"></div><div role="group" aria-label="${t('ask.with')}" data-pop-stay>${askTools.map(tool=>`<button type="button" class="ui-menu-item ui-checkable" role="menuitemradio" aria-checked="${tool===s.tool}" aria-describedby="ask-page" data-action="ask-pick" data-tool="${tool}">${s.mark(tool)}<span>${askNames[tool]}</span>${state(tool)}${tool===s.tool?checkMark():''}</button>`).join('')}</div><div class="ui-menu-sep" role="separator"></div><div class="ui-ask-foot"><div data-pop-stay><button type="button" role="menuitem" class="ui-btn ui-btn-primary ui-btn-block" data-action="ask-copy" aria-describedby="ask-page${s.note?' ask-note':''} ask-how">${t('ask.copy')}</button></div><p class="ui-help" id="ask-how">${esc(howText(s))}</p>${reaches(s.tool)&&!s.connected.includes(s.tool)?`<button type="button" role="menuitem" class="ui-btn ui-btn-quiet ui-btn-block" data-action="agent-connect">${icon('unplug','ui-icon')}<span>${t('chat.connect')}</span></button>`:''}</div></div>`;
}

/** The longest a board's or a page's name stands in a request. */
export const ASKED_NAME=60;
/**
 * A name as a name: agents and board files can write one, and the person pastes it into a terminal's agent. No control or
 * direction mark, nothing that takes no room, no line break, no quote or bracket that could end the quotes it stands in, and no longer than a name is.
 */
export function askedName(name:string):string{
  const plain=name.replace(/\p{Default_Ignorable_Code_Point}/gu,'').replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').replace(/["'`\u00ab\u00bb\u2018-\u201f\u2039\u203a\u3008-\u3011\uff02\uff07\uff40<>]/g,'').replace(/\s+/g,' ').trim(),marks=[...plain];
  return marks.length>ASKED_NAME?marks.slice(0,ASKED_NAME-1).join('').trimEnd()+'…':plain;
}
/** Two lines that hold the page's source between them, named by a word that is nowhere in it. */
export function askMarks(html:string,random:()=>string=()=>crypto.randomUUID().replace(/-/g,'').slice(0,12)):[string,string]{
  let key=random();while(html.includes(key))key=random()+key.length;
  return [`<<<PAGE ${key}`,`PAGE ${key}>>>`];
}
/** Whether a page's source names a picture or a file that only this board can open: `media:`, or a file beside the page. */
export function losesFiles(html:string):boolean{return /media:[0-9a-f]{64}/.test(html)||/<[a-z][^<>]*\s(?:src|poster)\s*=\s*["']?(?!data:|https?:|\/\/|["'\s>])/i.test(html);}
/**
 * What is put on the clipboard. The names and the page's source come from agents and files, so each stands where it can be
 * read only as what it is; what to change comes last, where the person goes on writing.
 */
export function askText(s:{language:Language;tool:AskTool;board:string;page?:string;id?:string;kind?:AskKind;html?:string}):string{
  const w=(key:Parameters<typeof word>[0],fill?:Record<string,string>)=>word(key,s.language,fill),line=(key:'ask.lineBoard'|'ask.linePage',name:string)=>w(key,{name:askedName(name)});
  if(s.page===undefined||s.id===undefined)return reaches(s.tool)?[w('ask.textNew'),line('ask.lineBoard',s.board),w('ask.make')].join('\n'):[w('ask.textNewPaste'),w('ask.make')].join('\n');
  if(reaches(s.tool))return [w('ask.textConnected'),`page_id: ${s.id}`,line('ask.linePage',s.page),line('ask.lineBoard',s.board),w('ask.change')].join('\n');
  if(!s.html)return [w(s.kind==='video'?'ask.textVideo':'ask.textPicture'),line('ask.linePage',s.page),w('ask.change')].join('\n');
  const [open,close]=askMarks(s.html);
  return [w('ask.textPaste'),line('ask.linePage',s.page),w('ask.between'),...(losesFiles(s.html)?[w('ask.lost')]:[]),'',open,s.html,close,'',w('ask.change')].join('\n');
}
