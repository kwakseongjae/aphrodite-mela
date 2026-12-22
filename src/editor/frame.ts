import {esc} from '../html';
import type {Language} from '../i18n';
import {word} from '../ui/words';
import {icon,checkMark} from '../design/icon';
import {keyCaps} from '../ui/keys';
import {shortcutKeys} from './shortcuts';
import {appMark} from '../design/logo';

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

type W=Parameters<typeof word>[0];
const t=(k:W,l:Language,fill?:Record<string,string>)=>esc(word(k,l,fill));
/** An icon-only control: its name is its tooltip and its accessible name. */
function tipButton(cls:string,ic:string,name:string,attrs:string){return `<button type="button" class="${cls}" aria-label="${name}" data-tip="${name}" ${attrs}>${icon(ic,'ui-icon')}</button>`;}

export type FrameState={language:Language;panelOpen:boolean;boardName:string;saveBadge:string;viewOnly:boolean;marks:string;zoom:number;
  empty:boolean;emptyWhy:string;view:PanelView;panelPin:boolean;cardPin:boolean;door?:Door};
/** What agents let in may do, in the words every screen says it with: change this board, or, on one kept as a record, the others; on Home, the boards. */
export type Door='door.open'|'door.elsewhere'|'door.home';
export type PanelView='chat'|'layers'|'assets';
export const panelViews:readonly PanelView[]=['chat','layers','assets'];
export function isPanelView(value:unknown):value is PanelView{return panelViews.includes(value as PanelView);}

/** The panel icon's name; while the panel is folded and an agent may change the board, it says that too, and wears a small sign (main.ts paintDoor). */
export function foldName(l:Language,open:boolean,door?:Door){return word(open?'frame.panelClose':'frame.panelOpen',l)+(door&&!open?' · '+word(door,l):'');}
/** A view's name; 작업 내역 says the same while another view is shown over it. */
export function viewName(l:Language,v:PanelView,shown:boolean,door?:Door){return word(v==='chat'?'view.chat':v==='layers'?'view.layers':'view.assets',l)+(door&&v==='chat'&&!shown?' · '+word(door,l):'');}
/** Top left: the panel icon (pressed while the panel is open), the boards, the board's name with its menu, saving, and 보기 전용 when on. */
export function clusterLeftHtml(s:FrameState){
  const l=s.language,door=s.door,fold=esc(foldName(l,s.panelOpen,door));
  return `<div class="ui-cluster ui-cluster-left" data-tip-side="bottom">${tipButton('ui-icon-btn ui-cluster-fold'+(door&&!s.panelOpen?' has-door':''),'panel-left',fold,`data-action="panels-all" data-keys="${esc(shortcutKeys('panels-all'))}" aria-pressed="${s.panelOpen}"`)}<a class="ui-cluster-home" href="#" data-action="home" aria-label="${t('frame.home',l)}" data-tip="${t('frame.home',l)}">${appMark}</a><button type="button" class="ui-cluster-name panel-project" data-pop="board" aria-haspopup="menu" aria-expanded="false" aria-label="${t('frame.board',l)} · ${esc(s.boardName)}"><span>${esc(s.boardName)}</span>${icon('chevron-down','ui-icon ui-icon-xs')}</button>${s.saveBadge}${s.viewOnly?`<button type="button" class="ui-btn ui-btn-quiet ui-cluster-lock view-only-mark" data-pop="board" aria-haspopup="menu" aria-expanded="false" data-tip="${t('lock.says',l)}">${icon('lock-keyhole','ui-icon ui-icon-sm')}<span>${t('lock.name',l)}</span></button>`:''}</div>`;
}
/** Top right: who is connected and what stopped saving, the zoom and its menu, help, the page on its own, asking an AI, and the one main action. */
export function clusterRightHtml(s:FrameState){
  const l=s.language;
  return `<div class="ui-cluster ui-cluster-right" data-tip-side="bottom"><span class="ui-notice-marks" data-notice-marks>${s.marks}</span><button type="button" class="ui-btn ui-btn-quiet ui-cluster-zoom" data-pop="zoom" aria-haspopup="menu" aria-expanded="false" aria-label="${t('frame.zoom',l)}" data-tip="${t('frame.zoom',l)}">${s.zoom}%</button>${icon('chevron-down','ui-icon ui-icon-xs ui-cluster-caret')}<span class="help-fab">${tipButton('ui-icon-btn','circle-help',t('frame.help',l),'data-pop="help" aria-haspopup="menu" aria-expanded="false"')}</span><button type="button" class="ui-icon-btn" data-action="page-view" aria-label="${t('frame.seeThisPageOnItsOwn',l)}" data-tip="${t('frame.seeThisPageOnItsOwn',l)}"${s.empty?` aria-disabled="true" data-why="${esc(s.emptyWhy)}"`:''} data-keys="${esc(shortcutKeys('page-view'))}">${icon('eye','ui-icon')}</button><button type="button" class="ui-btn ui-btn-secondary ui-cluster-ask" data-pop="ask" aria-haspopup="menu" aria-expanded="false" aria-label="${t('ask.open',l)}">${icon('message-square','ui-icon ui-cluster-short')}<span class="ui-cluster-label">${t('ask.open',l)}</span></button><button type="button" class="ui-btn ui-btn-primary" data-action="export" aria-label="${t('frame.export',l)}">${icon('arrow-up-right','ui-icon ui-cluster-short')}<span class="ui-cluster-label">${t('frame.export',l)}</span></button></div>`;
}
/** The vertical rail: the tools that add (each opens its menu), 빠른 실행 and "…". */
export function railHtml(s:FrameState){
  const l=s.language;
  const pop=(id:string,ic:string,name:W,keys='')=>`<button type="button" class="ui-rail-btn" data-pop="${id}" data-pop-side="right" aria-haspopup="menu" aria-expanded="false" aria-label="${t(name,l)}" data-tip="${t(name,l)}"${keys?` data-keys="${esc(keys)}"`:''}>${icon(ic,'ui-icon')}</button>`;
  return `<nav class="ui-rail" role="toolbar" aria-orientation="vertical" aria-label="${t('rail.label',l)}" data-tip-side="right"><div class="ui-rail-pill">${pop('rail-new','frame','rail.newPage',shortcutKeys('new-frame'))}${pop('rail-file','file-plus','rail.file')}<span class="ui-rail-sep" aria-hidden="true"></span><button type="button" class="ui-rail-btn" data-action="commands" aria-label="${t('quick.name',l)}" data-tip="${t('quick.name',l)}" data-keys="${esc(shortcutKeys('commands'))}">${icon('search','ui-icon')}</button><button type="button" class="ui-rail-btn ui-rail-more" data-pop="rail-more" data-pop-side="right" aria-haspopup="menu" aria-expanded="false" aria-label="${t('rail.more',l)}" data-tip="${t('rail.more',l)}">${icon('ellipsis','ui-icon')}</button></div></nav>`;
}
/** The left panel's head: its views, always the same in number and order, with one highlight that slides; and its pin. */
export function panelHeadHtml(s:FrameState){
  const l=s.language,at=panelViews.indexOf(s.view);
  const short:Record<PanelView,W>={chat:'view.chat',layers:'view.layers',assets:'view.assets'},name=(v:PanelView)=>esc(viewName(l,v,v===s.view,s.door));
  const viewIcon=(v:PanelView)=>v==='chat'?icon('history','ui-icon ui-icon-sm'):v==='layers'?icon('layers','ui-icon ui-icon-sm'):icon('image','ui-icon ui-icon-sm');
  const pin=t(s.panelPin?'panel.unpin':'panel.pin',l);
  return `<div class="ui-views" role="tablist" aria-label="${t('view.label',l)}" data-at="${at}" style="--at:${at}"><span class="ui-views-hl" aria-hidden="true"></span>${panelViews.map(v=>`<button type="button" class="ui-views-item${s.door&&v==='chat'&&v!==s.view?' has-door':''}" role="tab" id="view-${v}" aria-selected="${v===s.view}" aria-controls="panel-body" data-action="panel-view" data-view="${v}" aria-label="${name(v)}"${v===s.view?'':` data-tip="${name(v)}"`}>${viewIcon(v)}<span class="ui-views-label">${t(short[v],l)}</span></button>`).join('')}</div>${tipButton('ui-icon-btn ui-panel-pin','pin',pin,`data-action="panel-pin" aria-pressed="${s.panelPin}"`)}`;
}
/** The card's pin and its menu, beside 속성 · 코드. */
export function cardToolsHtml(language:Language,pinned:boolean,more:boolean){
  const pin=t(pinned?'card.unpin':'card.pin',language);
  return `${tipButton('ui-icon-btn ui-card-pin','pin',pin,`data-action="card-pin" aria-pressed="${pinned}"`)}${more?tipButton('ui-icon-btn ui-card-more','ellipsis',t('card.more',language),'data-pop="card-more" aria-haspopup="menu" aria-expanded="false"'):''}`;
}
/** Agents may change this board, and the way to end it: in the small controls of any view that takes the panel's place (one page alone, the board alone). */
export function doorSignHtml(l:Language,door:Door){return `<span class="ui-door" data-door-sign><span class="status-dot" aria-hidden="true"></span><span class="ui-door-words">${t(door,l)}</span>${tipButton('ui-icon-btn','unplug',t('chat.manage',l),'data-action="agent-connect"')}</span>`;}
/** Board only: the one line that says how to come back, and 보기 전용 when it is on, which is never out of sight (plan §20.4 rule 3). */
export function bareHintHtml(language:Language,viewOnly=false,door?:Door){return `<div class="ui-bare-hint" role="status">${door?`${doorSignHtml(language,door)}<span class="ui-cluster-sep" aria-hidden="true"></span>`:''}${viewOnly?`<span class="ui-bare-lock view-only-mark" data-tip="${t('lock.says',language)}">${icon('lock-keyhole','ui-icon ui-icon-sm')}${t('lock.name',language)}</span><span class="ui-cluster-sep" aria-hidden="true"></span>`:''}<span>${t('bare.hint',language)}</span>${keyCaps(shortcutKeys('board-only'))}</div>`;}

/** A row of a menu: icon, name (and optional quiet second line), keys; a check for the current one of a choice; danger in red after a line. */
export type PopRow={action?:string;data?:Record<string,string>;icon?:string;name:W;desc?:W;keys?:string;check?:boolean;danger?:boolean;sub?:string;why?:W;off?:W}|'sep'|{label:W}|{note:W};
export function popRowsHtml(rows:readonly PopRow[],language:Language){
  return rows.map(r=>{
    if(r==='sep')return '<div class="ui-menu-sep" role="separator"></div>';
    if('label' in r)return `<p class="ui-menu-label">${t(r.label,language)}</p>`;
    if('note' in r)return `<p class="ui-menu-note">${t(r.note,language)}</p>`;
    const data=Object.entries(r.data??{}).map(([k,v])=>` data-${k}="${esc(v)}"`).join('');
    const role=r.check!==undefined?`menuitemcheckbox" aria-checked="${r.check}`:'menuitem';
    const lead=r.icon?icon(r.icon,'ui-icon ui-icon-sm'):'',checkable=r.check!==undefined;
    const text=r.desc?`<span class="ui-menu-text"><span class="ui-menu-name">${t(r.name,language)}</span><span class="ui-menu-sub">${t(r.desc,language)}</span></span>`:`<span>${t(r.name,language)}</span>`;
    return `<button type="button" class="ui-menu-item${checkable?' ui-checkable':''}${r.danger?' is-danger':''}" role="${role}"${r.action?` data-action="${esc(r.action)}"`:''}${r.sub?` data-sub="${esc(r.sub)}" aria-haspopup="menu"`:''}${data}${r.off?` aria-disabled="true" data-why="${t(r.off,language)}" aria-description="${t(r.off,language)}"`:''}>${lead}${text}${r.keys?keyCaps(r.keys):''}${r.sub?icon('chevron-right','ui-icon ui-icon-sm'):''}${r.check?checkMark():''}</button>${r.why?`<p class="ui-menu-note">${t(r.why,language)}</p>`:''}`;
  }).join('');
}

/** Every menu of the frame, by the id its trigger names (data-pop); each row runs what a button with its data-action runs. */
export type MenuState={language:Language;panelOpen:boolean;viewOnly:boolean;media:boolean;onlyPage?:boolean;onlyPlainPage?:boolean;section?:boolean;pageId?:string};
export function frameMenus(s:MenuState):Record<string,string>{
  const rows=(list:PopRow[])=>popRowsHtml(list,s.language);
  return {
    'rail-new':rows([{label:'pop.newWidth'},{icon:'monitor',name:'pop.desktop',action:'new-frame-preset',data:{preset:'desktop'}},{icon:'tablet',name:'pop.tablet',action:'new-frame-preset',data:{preset:'tablet'}},{icon:'smartphone',name:'pop.mobile',action:'new-frame-preset',data:{preset:'mobile'}},'sep',{icon:'pencil',name:'pop.named',action:'new-frame',keys:shortcutKeys('new-frame')}]),
    'rail-file':rows([{icon:'image',name:'pop.media',action:'pick-media'},{icon:'file-code-2',name:'pop.html',action:'pick-html'},'sep',{note:'pop.dropNote'}]),
    'rail-more':rows([{icon:'columns-3',name:'qa.tidy-frames',action:'tidy-frames'},{icon:'unplug',name:'qa.agent-connect',action:'agent-connect'},'sep',{icon:'panel-left',name:s.panelOpen?'frame.panelClose':'frame.panelOpen',action:'panels-all',keys:shortcutKeys('panels-all')},{icon:'maximize',name:'pop.boardOnly',action:'board-only',keys:shortcutKeys('board-only')},{icon:'settings',name:'settings.name',action:'settings',keys:shortcutKeys('settings')}]),
    board:rows([{icon:'pencil',name:'pop.rename',action:'project'},{check:s.viewOnly,icon:'lock-keyhole',name:'lock.name',action:'view-only',why:'lock.says'},'sep',{icon:'download',name:'qa.save',action:'save-project'},{icon:'house',name:'qa.home',action:'home'}]),
    zoom:rows([{icon:'zoom-in',name:'qa.zoom-in',action:'zoom-in',keys:shortcutKeys('zoom-in')},{icon:'zoom-out',name:'qa.zoom-out',action:'zoom-out',keys:shortcutKeys('zoom-out')},{icon:'scan',name:'qa.zoom-fit',action:'zoom-fit',keys:shortcutKeys('zoom-fit')},{icon:'frame',name:'qa.zoom-frame',action:'zoom-frame',keys:shortcutKeys('zoom-frame')},{icon:'search',name:'qa.zoom-100',action:'zoom-100',keys:shortcutKeys('zoom-100')}]),
    'card-more':rows([...(s.pageId?[{icon:'eye',name:'frame.seeThisPageOnItsOwn',action:'page-view',data:{id:s.pageId},keys:shortcutKeys('page-view')} as PopRow,'sep' as const]:[]),{icon:'pencil',name:'pop.pageMenu',action:'page-menu'},{icon:'copy',name:'pop.duplicate',action:'duplicate-page'},...(s.media?[]:[{icon:'file-code-2',name:'pop.pageHtml',action:'download-page-html',off:s.section?'why.sectionHtml':undefined} as PopRow]),'sep',{icon:'trash-2',name:'pop.deletePage',action:'delete-page',danger:true,off:s.onlyPage?(s.onlyPlainPage?'why.onlyPlainPage':'why.onlyPage'):undefined}]),
  };
}
