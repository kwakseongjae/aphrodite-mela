import {esc} from '../html';
import type {Language} from '../i18n';
import {word} from '../ui/words';

/**
 * The workspace frame's parts (0.3-N4, layout 다), drawn from the words catalogue. main.ts places them; what each control
 * runs is its data-action, through the same dispatcher as every button.
 */
export type CardTab='props'|'code';
export function isCardTab(value:unknown):value is CardTab{return value==='props'||value==='code';}

/** 속성 · 코드: two tabs with one thumb that slides to the pressed one. Code is off, with its reason, for a picture or a video. */
export function cardTabsHtml(tab:CardTab,language:Language,codeOff=false){
  const at=codeOff?'props':tab;
  const one=(t:CardTab,key:'card.props'|'card.code')=>{
    const off=t==='code'&&codeOff;
    return `<button type="button" class="ui-slide-item" role="tab" id="card-tab-${t}" aria-selected="${at===t}" aria-controls="card-body" data-action="card-tab" data-tab="${t}"${off?` aria-disabled="true" data-why="${esc(word('card.codeOffMedia',language))}"`:''}>${esc(word(key,language))}</button>`;
  };
  return `<div class="ui-slide card-tabs" role="tablist" aria-label="${esc(word('card.tabs',language))}" data-at="${at==='code'?1:0}"><span class="ui-slide-thumb" aria-hidden="true"></span>${one('props','card.props')}${one('code','card.code')}</div>`;
}
