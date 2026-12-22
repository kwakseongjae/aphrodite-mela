import {catalog,type BlockKind} from '../model';
import {icon,checkMark} from '../design/icon';
import {esc} from '../html';
import type {Language} from '../i18n';
import {themeChoices,type ThemeChoice} from '../theme';
import {themeLabel} from './help-menu';
import {word,words,findWords,type WordKey} from '../ui/words';
import {keyCaps} from '../ui/keys';
import {shortcutKeys,shortcutKeysPair} from './shortcuts';

/**
 * One row of 빠른 실행 (Quick actions), the window ⌘K opens. `action`/`data` map 1:1 to the existing data-action dispatcher,
 * and the agent's `command` route runs the best match of this same table, so the person's window and the agent reach the same rows.
 * `keys` are one key per cap, space-separated. `off` says why the row cannot run now (shown greyed with the reason); `check`
 * marks the current one of a choice; `typed` keeps a row out of the first view, found by typing (0.3-SF).
 */
export type QuickGroup='board'|'view'|'agent'|'out'|'help'|'sections';
export type Command={id:string;action:string;data?:Record<string,string>;en:string;ko:string;group:QuickGroup;icon:string;keys?:string;keywords?:string[];off?:{en:string;ko:string};sub?:{en:string;ko:string};check?:boolean;typed?:true};

export type PaletteContext={media?:boolean;section?:boolean;tool?:'select'|'hand';hasSelection:boolean;canUndo:boolean;canRedo:boolean;approved:boolean;viewport:'desktop'|'mobile';kinds?:readonly {kind:BlockKind;name:string}[];pages?:readonly {id:string;name:string;active:boolean}[];sections?:boolean;theme?:ThemeChoice;recent?:readonly string[];viewOnly?:boolean};

/** The rows that work on sections (0.3-L4b): left out while the board has no section page, like their tools. */
const sectionCommands:ReadonlySet<string>=new Set(['search','autofill','systems','theme','explorer','reference']);

/**
 * Whether an action works on sections: a row above that a board without a section page leaves out, adding a component,
 * or the Archive's Analyse this (src/design/references.ts). Asked again when one runs (main.ts action), since a window
 * or a panel drawn before the board lost its last section page can still be pressed.
 */
export function sectionOnly(action:string):boolean{
  return action==='add'||action==='reference-promote'||commandTable({hasSelection:false,canUndo:false,canRedo:false,approved:false,viewport:'desktop',kinds:[]}).some(c=>sectionCommands.has(c.id)&&c.action===action);
}

/** The words that find each theme, so "dark" runs Dark and not the first theme row. */
const themeWords:Record<ThemeChoice,WordKey>={system:'find.theme-system',light:'find.theme-light',dark:'find.theme-dark'};
const themeIcon:Record<ThemeChoice,string>={system:'monitor',light:'sun',dark:'moon'};

/** A row named from the catalogue: its shown name in both languages, and everything it is found by. */
function row(id:string,key:WordKey,group:QuickGroup,rest:Pick<Command,'icon'|'action'>&Partial<Command>,fill:Record<string,string>={}):Command{
  return {id,group,en:word(key,'en',fill),ko:word(key,'ko',fill),keywords:findWords(key),...rest};
}
const why=(key:WordKey)=>({en:word(key,'en'),ko:word(key,'ko')});

export function commandTable(ctx:PaletteContext):Command[]{
  const sections=ctx.sections??true;
  const kinds=ctx.kinds??catalog;
  const page=(ctx.pages??[]).length>0||ctx.pages===undefined;
  const add:Command[]=kinds.filter(c=>!c.kind.startsWith('moa')).map(c=>({id:`add-${c.kind}`,action:'add',data:{kind:c.kind},en:word('qa.add','en',{name:c.name}),ko:word('qa.add','ko',{name:c.name}),group:'sections' as const,icon:'blocks'}));
  const base:Command[]=[
    row('new-frame','qa.new-frame','board',{icon:'frame',action:'new-frame',keys:shortcutKeys('new-frame')}),
    ...(ctx.pages??[]).filter(p=>!p.active).map(p=>({...row(`frame-${p.id}`,'qa.go','board',{icon:'file-text',action:'page',data:{id:p.id,nav:'fit'}},{name:p.name})})),
    row('duplicate-page','qa.duplicate-page','board',{icon:'copy',action:'duplicate-page',...(page?{}:{off:why('why.page')})}),
    row('tidy-frames','qa.tidy-frames','board',{icon:'columns-3',action:'tidy-frames'}),
    row('undo','qa.undo','board',{icon:'undo-2',action:'undo',keys:shortcutKeys('undo'),...(ctx.canUndo?{}:{off:why('why.undo')})}),
    row('redo','qa.redo','board',{icon:'redo-2',action:'redo',keys:shortcutKeys('redo'),...(ctx.canRedo?{}:{off:why('why.redo')})}),
    row('brief','qa.brief','board',{icon:'file-text',action:'brief',sub:why('sub.brief')}),
    row('moa','qa.moa','board',{icon:'layout-grid',action:'moa-recipe',sub:why('sub.moa'),typed:true}),
    row('pointer-lab','qa.pointer-lab','board',{icon:'mouse-pointer-2',action:'pointer-lab',sub:why('sub.pointer-lab'),typed:true}),
    row('zoom-fit','qa.zoom-fit','view',{icon:'scan',action:'zoom-fit',keys:shortcutKeys('zoom-fit')}),
    row('zoom-frame','qa.zoom-frame','view',{icon:'frame',action:'zoom-frame',keys:shortcutKeys('zoom-frame'),...(page?{}:{off:why('why.page')})}),
    ...(ctx.pages??[]).filter(p=>p.active).map(p=>row('page-view','qa.page-view','view',{icon:'eye',action:'page-view',data:{id:p.id}})),
    row('zoom-100','qa.zoom-100','view',{icon:'search',action:'zoom-100',keys:shortcutKeys('zoom-100')}),
    row('zoom-in','qa.zoom-in','view',{icon:'zoom-in',action:'zoom-in',keys:shortcutKeys('zoom-in')}),
    row('zoom-out','qa.zoom-out','view',{icon:'zoom-out',action:'zoom-out',keys:shortcutKeys('zoom-out')}),
    row('tool-select','qa.tool-select','view',{icon:'mouse-pointer-2',action:'dock-select',keys:shortcutKeys('tool-select'),check:ctx.tool!=='hand'}),
    row('tool-hand','qa.tool-hand','view',{icon:'hand',action:'dock-hand',keys:shortcutKeys('tool-hand'),check:ctx.tool==='hand',sub:why('sub.tool-hand')}),
    row('panels-all','qa.panels-all','view',{icon:'panel-left',action:'panels-all',keys:shortcutKeys('panels-all')}),
    row('board-only','qa.board-only','view',{icon:'maximize',action:'board-only',keys:shortcutKeys('board-only')}),
    row('card-props','qa.card-props','view',{icon:'sliders-horizontal',action:'card-tab',data:{tab:'props'}}),
    row('card-code','qa.card-code','view',{icon:'file-code-2',action:'card-tab',data:{tab:'code'},...(ctx.media?{off:why('card.codeOffMedia')}:{})}),
    // A direction waiting for the person: the way to its approval card, which approves nothing itself.
    ...(ctx.approved?[]:[row('approval-show','qa.approval-show','view',{icon:'scan-eye',action:'approval-show',sub:why('qa.approval-show-sub')})]),
    ...themeChoices.map(c=>({...row(`look-${c}`,'qa.theme','view',{icon:themeIcon[c],action:'hub-theme',data:{scheme:c},check:ctx.theme===c},{name:themeLabel[c].en}),ko:word('qa.theme','ko',{name:themeLabel[c].ko}),keywords:[...findWords('qa.theme'),...(words[themeWords[c]].find??[])]})),
    row('view-only','qa.view-only','view',{icon:'lock-keyhole',action:'view-only',check:!!ctx.viewOnly,sub:why('lock.says')}),
    row('preview','qa.preview','view',{icon:'play',action:'preview',keys:shortcutKeys('preview'),...(page?{}:{off:why('why.page')})}),
    row('request','qa.request','agent',{icon:'message-square',action:'request-focus',keys:shortcutKeys('request-focus')}),
    row('agent-connect','qa.agent-connect','agent',{icon:'unplug',action:'agent-connect'}),
    row('export','qa.export','out',{icon:'arrow-up-right',action:'export'}),
    row('page-html','qa.download-page-html','out',{icon:'file-code-2',action:'download-page-html',...(!page?{off:why('why.page')}:ctx.section?{off:why('why.sectionHtml')}:{})}),
    row('save','qa.save','out',{icon:'download',action:'save-project'}),
    row('language','qa.language','help',{icon:'languages',action:'language-settings'}),
    row('content-language','qa.content-language','help',{icon:'type',action:'language-settings'}),
    row('shortcuts','help.shortcuts','help',{icon:'keyboard',action:'shortcuts',keys:shortcutKeys('shortcuts')}),
    row('tour','qa.tour','help',{icon:'compass',action:'tour-start'}),
    row('welcome','qa.welcome','help',{icon:'sparkles',action:'welcome-show'}),
    row('home','qa.home','help',{icon:'house',action:'home'}),
    row('search','qa.search','sections',{icon:'search',action:'focus-component-search'}),
    row('autofill','qa.autofill','sections',{icon:'sparkles',action:'autofill',keys:shortcutKeys('vibe'),sub:why('sub.autofill')}),
    row('systems','qa.systems','sections',{icon:'palette',action:'systems'}),
    row('explorer','qa.explorer','sections',{icon:'blocks',action:'component-explorer',keys:shortcutKeys('add-component')}),
    row('theme','qa.theme-review','sections',{icon:'swatch-book',action:'theme-review'}),
    row('reference','qa.reference','sections',{icon:'image-plus',action:'reference',keys:shortcutKeys('reference')}),
    row('archive','qa.archive','board',{icon:'archive',action:'tab',data:{tab:'archive'},typed:true}),
  ];
  if(ctx.hasSelection)base.push(
    row('move-up','qa.move-up','board',{icon:'arrow-up',action:'move-up'}),
    row('move-down','qa.move-down','board',{icon:'arrow-down',action:'move-down'}),
  );
  return sections?[...base,...add]:base.filter(c=>!sectionCommands.has(c.id));
}

export function normalizeQuery(s:string){return s.normalize('NFC').toLowerCase().replace(/[\s·\-_]/g,'');}
function isSubsequence(q:string,s:string){let i=0;for(const ch of s){if(ch===q[i])i++;if(i===q.length)return true;}return false;}
export function scoreCommand(c:Command,query:string,language:Language){
  const q=normalizeQuery(query);if(!q)return 0;
  const label=normalizeQuery(language==='ko'?c.ko:c.en);
  const keywords=normalizeQuery((c.keywords??[]).join(' '));
  if((c.keywords??[]).some(k=>normalizeQuery(k)===q))return 5;
  if(label.startsWith(q))return 4;
  if(label.includes(q)||keywords.includes(q))return 3;
  const tokens=query.trim().split(/\s+/).map(normalizeQuery).filter(Boolean);
  const haystack=label+keywords+normalizeQuery(c.action)+normalizeQuery(c.data?.kind??'');
  if(tokens.length&&tokens.every(t=>haystack.includes(t)))return 2;
  if(q.length>=3&&isSubsequence(q,label))return 1;
  return 0;
}
/** The rows a query finds, best first; the table as it is for an empty query. A row that cannot run now is still found, after the ones that can. */
export function filterCommands(commands:Command[],query:string,language:Language){
  if(!query.trim())return commands;
  const ranked=commands.map((c,i)=>({c,i,score:scoreCommand(c,query,language)})).filter(r=>r.score>0);
  ranked.sort((a,b)=>Number(!!a.c.off)-Number(!!b.c.off)||b.score-a.score||a.i-b.i);
  return ranked.map(r=>r.c).slice(0,40);
}
/** What a run row is remembered by among the recent ones: its action and arguments, as the press carries them. */
export function quickKey(action:string,data:Record<string,string|undefined>={}){return [action,...Object.keys(data).filter(k=>k!=='action'&&k!=='palette'&&data[k]!==undefined).sort().map(k=>k+'='+data[k])].join(' ');}

const groupOrder:QuickGroup[]=['board','view','agent','out','help','sections'];
const groupWord:Record<QuickGroup,WordKey>={board:'group.board',view:'group.view',agent:'group.agent',out:'group.out',help:'group.help',sections:'group.sections'};

/**
 * 빠른 실행: no title and no description; the field is the header. Recent rows first on an empty query, then the groups;
 * ranked rows while typing. The highlighted row is the one Enter runs; the field keeps the focus. Never lists Approve
 * direction: approval stays a deliberate, human click.
 */
export function commandPaletteHtml(commands:Command[],query:string,language:Language,recent:readonly string[]=[]){
  const empty=!query.trim();
  let n=0,active=-1;
  const button=(c:Command)=>{
    const k=n++;if(active<0&&!c.off)active=k;
    const name=esc(language==='ko'?c.ko:c.en),off=c.off?esc(c.off[language]):'',sub=!c.off&&c.sub?esc(c.sub[language]):'';
    return `<li role="presentation"><button type="button" class="ui-quick-row${c.check!==undefined?' ui-checkable':''}${k===active?' is-active':''}" role="option" id="quick-row-${k}" tabindex="-1" aria-selected="${k===active}"${c.off?' aria-disabled="true"':''} data-palette data-action="${esc(c.action)}"${Object.entries(c.data??{}).map(([key,v])=>` data-${key}="${esc(v)}"`).join('')}>${icon(c.icon,'ui-icon ui-icon-sm')}<span class="ui-quick-text"><span class="ui-quick-name">${name}</span>${off?`<span class="ui-quick-why">${off}</span>`:sub?`<span class="ui-quick-sub">${sub}</span>`:''}</span>${c.check?checkMark('ui-quick-check'):''}${c.keys?keyCaps(c.keys):''}</button></li>`;
  };
  const section=(label:string,rows:Command[])=>rows.length?`<li class="ui-quick-group" role="presentation"><p class="ui-quick-label" aria-hidden="true">${esc(label)}</p><ul role="group" aria-label="${esc(label)}">${rows.map(button).join('')}</ul></li>`:'';
  let items='';
  if(empty){
    const recentRows=recent.map(key=>commands.find(c=>quickKey(c.action,c.data)===key)).filter((c):c is Command=>!!c).slice(0,3);
    items=section(word('quick.recent',language),recentRows)+groupOrder.map(g=>section(word(groupWord[g],language),commands.filter(c=>c.group===g&&!c.typed))).join('');
  }else items=filterCommands(commands,query,language).map(button).join('');
  const none=`<li class="ui-quick-none" role="status">${icon('search-x','ui-icon')}<b>${esc(word('quick.none',language,{q:query.trim()}))}</b><span>${esc(word('quick.noneSub',language))}</span></li>`;
  if(!items)items=none+button(row('request-query','quick.ask','agent',{icon:'message-square',action:'request-focus',data:{request:query}}));
  return `<div class="ui-quick-head">${icon('search','ui-icon')}<input id="command-search" class="ui-quick-field" type="search" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="command-list" aria-autocomplete="list"${active>=0?` aria-activedescendant="quick-row-${active}"`:''} aria-label="${esc(word('quick.name',language))}" placeholder="${esc(word('quick.field',language))}" value="${esc(query)}">${keyCaps(shortcutKeys('close'))}</div><ul class="ui-quick-list" role="listbox" aria-label="${esc(word('quick.list',language))}" id="command-list">${items||none}</ul><div class="ui-quick-foot" aria-hidden="true"><span>${keyCaps(shortcutKeysPair('menu-up','menu-down'))}${esc(word('quick.move',language))}</span><span>${keyCaps(shortcutKeys('menu-run'))}${esc(word('quick.run',language))}</span><span>${keyCaps(shortcutKeys('close'))}${esc(word('quick.close',language))}</span></div>`;
}

export {stateLine} from './state-line';
