import {esc} from '../html';
import type {Language} from '../i18n';
import {word,type WordKey} from '../ui/words';
import {keyCaps} from '../ui/keys';

/**
 * The one shortcuts table (0.3-N7b): every keyboard shortcut the app actually handles, written once.
 * The shortcuts sheet (and later Settings › Shortcuts), the help menu, quick actions, tooltips, frame
 * menus and the dock's single-letter tools all read from here. tests/shortcuts.test.ts holds this table
 * against the real keydown handlers in both directions.
 */
export type ShortcutScope='editor'|'home'|'layers'|'drag'|'menu';
/** `opens: 'dialog'`: the key opens a dialog over whatever is on screen, so it does nothing while a bring-in runs (opensDialog). */
export type KeyBinding={scope:ShortcutScope;key:string;mod?:boolean;shift?:boolean;alt?:boolean;opens?:'dialog'};
export type ShortcutEntry<Id extends string=string>={id:Id;caps:readonly string[];after?:WordKey;binding:KeyBinding};

const KEY_CAP:Record<string,string>={Space:'Space',Escape:'esc',Enter:'↵',ArrowUp:'↑',ArrowDown:'↓',ArrowLeft:'←',ArrowRight:'→','-':'−',Alt:'⌥'};
function capsFor(binding:KeyBinding):readonly string[]{
  const out:string[]=[];
  if(binding.shift)out.push('⇧');
  if(binding.alt&&binding.key!=='Alt')out.push('⌥');
  if(binding.mod)out.push('⌘');
  out.push(KEY_CAP[binding.key]??binding.key);
  return out;
}
function define<const Id extends string>(id:Id,binding:KeyBinding,after?:WordKey):ShortcutEntry<Id>{
  return after?{id,caps:capsFor(binding),after,binding}:{id,caps:capsFor(binding),binding};
}

export const shortcuts=[
  define('pan',{scope:'editor',key:'Space'},'keys.drag'),
  define('tool-hand',{scope:'editor',key:'H'}),
  define('zoom-in',{scope:'editor',mod:true,key:'+'}),
  define('zoom-out',{scope:'editor',mod:true,key:'-'}),
  define('zoom-100',{scope:'editor',mod:true,key:'0'}),
  define('zoom-fit',{scope:'editor',shift:true,key:'1'}),
  define('zoom-frame',{scope:'editor',shift:true,key:'2'}),
  define('preview',{scope:'editor',key:'P'}),
  define('panels-all',{scope:'editor',mod:true,key:'\\'}),
  define('board-only',{scope:'editor',mod:true,shift:true,key:'\\'}),
  define('card-hide',{scope:'editor',key:'Escape'}),
  define('commands',{scope:'editor',mod:true,key:'K',opens:'dialog'}),
  define('request-focus',{scope:'editor',mod:true,key:'L'}),
  define('shortcuts',{scope:'editor',mod:true,key:'/',opens:'dialog'}),
  define('menu-up',{scope:'menu',key:'ArrowUp'}),
  define('menu-down',{scope:'menu',key:'ArrowDown'}),
  define('menu-run',{scope:'menu',key:'Enter'}),
  define('close',{scope:'menu',key:'Escape'}),
  define('tool-select',{scope:'editor',key:'V'}),
  define('undo',{scope:'editor',mod:true,key:'Z'}),
  define('redo',{scope:'editor',mod:true,shift:true,key:'Z'}),
  define('block-edit',{scope:'editor',key:'Enter'}),
  define('layer-up',{scope:'layers',alt:true,key:'ArrowUp'}),
  define('layer-down',{scope:'layers',alt:true,key:'ArrowDown'}),
  define('drag-unsnap',{scope:'drag',alt:true,key:'Alt'}),
  define('drag-cancel',{scope:'drag',key:'Escape'}),
  define('new-frame',{scope:'editor',key:'F'}),
  define('add-component',{scope:'editor',key:'A'}),
  define('reference',{scope:'editor',key:'R'}),
  define('vibe',{scope:'editor',key:'G'}),
  define('home-search',{scope:'home',key:'/'}),
] as const;

export type ShortcutId=(typeof shortcuts)[number]['id'];

const byId:Record<ShortcutId,(typeof shortcuts)[number]>=Object.fromEntries(shortcuts.map(s=>[s.id,s])) as Record<ShortcutId,(typeof shortcuts)[number]>;

/** Space-separated caps for keyCaps() and data-keys (e.g. "⇧ ⌘ \\", "⌘ /", "F"). */
export function shortcutKeys(id:ShortcutId):string{return byId[id].caps.join(' ');}
/** Two single-key caps joined into one cap group (e.g. "↑ ↓"). */
export function shortcutKeysPair(a:ShortcutId,b:ShortcutId):string{return [...byId[a].caps,...byId[b].caps].join(' ');}
/** Compact text for a menu row's right-aligned hint (e.g. "⌘K", "⌘/", "/"). */
export function shortcutLabel(id:ShortcutId):string{return byId[id].caps.join('');}
/** Prose name of a shortcut for sentences (e.g. "Esc", "Enter", "⌘Z", "Space"). */
export function shortcutWord(id:ShortcutId):string{const k=byId[id].binding.key;return k==='Escape'?'Esc':k==='Enter'?'Enter':shortcutLabel(id);}
/** The table's shortcut that opens a dialog, if this key is one: the one place that says which keys stay quiet while a bring-in runs. */
export function opensDialog(e:{key:string;code:string;metaKey:boolean;ctrlKey:boolean;altKey:boolean}):ShortcutId|undefined{
  return shortcuts.find(s=>{
    const b:KeyBinding=s.binding;
    if(b.opens!=='dialog'||!!b.mod!==(e.metaKey||e.ctrlKey)||(!b.alt&&e.altKey))return false;
    const k=b.key.toLowerCase();
    return e.key.toLowerCase()===k||e.code===(/^[a-z]$/.test(k)?`Key${b.key}`:k==='/'?'Slash':'');
  })?.id;
}
/** Primary modifier symbol derived from the table ("⌘"). */
export const shortcutMod:string=byId['zoom-in'].caps[0];

export type SheetRow={label:WordKey;items:readonly (readonly ShortcutId[])[];itemWords?:readonly (WordKey|undefined)[];section?:boolean;join?:'or'|'seq'};
export type SheetGroup={id:'move'|'view'|'window'|'edit';title:WordKey;column:0|1;rows:readonly SheetRow[]};

/** Four groups across two columns (mock k1/k3): the same frameless body fits the dialog now and Settings later. */
export const shortcutGroups:readonly SheetGroup[]=[
  {id:'move',title:'keys.group.move',column:0,rows:[
    {label:'keys.pan',items:[['pan']]},
    {label:'qa.tool-hand',items:[['tool-hand']]},
    {label:'keys.zoom',items:[['zoom-in'],['zoom-out']]},
    {label:'qa.zoom-100',items:[['zoom-100']]},
    {label:'qa.zoom-fit',items:[['zoom-fit']]},
    {label:'qa.zoom-frame',items:[['zoom-frame']]},
  ]},
  {id:'view',title:'keys.group.view',column:0,rows:[
    {label:'qa.preview',items:[['preview']]},
    {label:'qa.panels-all',items:[['panels-all']]},
    {label:'qa.board-only',items:[['board-only']]},
    {label:'keys.cardHide',items:[['card-hide']]},
  ]},
  {id:'window',title:'keys.group.window',column:0,rows:[
    {label:'help.quick',items:[['commands']]},
    {label:'qa.request',items:[['request-focus']]},
    {label:'help.shortcuts',items:[['shortcuts']]},
    {label:'keys.menuRun',items:[['menu-up','menu-down'],['menu-run']],itemWords:['quick.move','quick.run'],join:'seq'},
    {label:'keys.close',items:[['close']]},
  ]},
  {id:'edit',title:'keys.group.edit',column:1,rows:[
    {label:'qa.tool-select',items:[['tool-select']]},
    {label:'qa.undo',items:[['undo']]},
    {label:'qa.redo',items:[['redo']]},
    {label:'keys.blockEdit',items:[['block-edit']]},
    {label:'keys.layerMove',items:[['layer-up'],['layer-down']]},
    {label:'keys.dragUnsnap',items:[['drag-unsnap']]},
    {label:'keys.dragCancel',items:[['drag-cancel']]},
    {label:'qa.new-frame',items:[['new-frame']]},
    {label:'qa.explorer',items:[['add-component']],section:true},
    {label:'qa.reference',items:[['reference']],section:true},
    {label:'qa.autofill',items:[['vibe']],section:true},
  ]},
];

function altHtml(ids:readonly ShortcutId[],language:Language,wordAfter?:WordKey):string{
  const caps=ids.flatMap(id=>byId[id].caps).join(' ');
  const after=wordAfter??(ids.length===1?(byId[ids[0]] as ShortcutEntry).after:undefined);
  return `<span class="ui-keys-alt">${keyCaps(caps)}${after?`<span class="ui-keys-word">${esc(word(after,language))}</span>`:''}</span>`;
}

function rowHtml(row:SheetRow,language:Language):string{
  const sep=row.join==='seq'?'<span class="ui-keys-sep" aria-hidden="true">·</span>':`<span class="ui-keys-or">${esc(word('keys.or',language))}</span>`;
  const star=row.section?'<span class="ui-keys-star" aria-hidden="true">*</span>':'';
  return `<div class="ui-keys-row"><dt>${esc(word(row.label,language))}${star}</dt><dd${row.join==='seq'?' class="ui-keys-seq"':''}>${row.items.map((alt,i)=>altHtml(alt,language,row.itemWords?.[i])).join(sep)}</dd></div>`;
}

function groupHtml(group:SheetGroup,language:Language):string{
  return `<section class="ui-keys-group"><h3 class="ui-keys-h">${esc(word(group.title,language))}</h3><dl class="ui-keys-list">${group.rows.map(r=>rowHtml(r,language)).join('')}</dl></section>`;
}

/** Frameless body of the keyboard shortcuts sheet: ready for the dialog now and Settings › 단축키 later. */
export function shortcutsBodyHtml(language:Language):string{
  const left=shortcutGroups.filter(g=>g.column===0).map(g=>groupHtml(g,language)).join('');
  const right=shortcutGroups.filter(g=>g.column===1).map(g=>groupHtml(g,language)).join('');
  const homeNote=word('keys.noteHome',language,{key:'\0'}).split('\0').map(esc).join(keyCaps(shortcutKeys('home-search')));
  const notes=`<p class="ui-keys-note">${esc(word('keys.noteSection',language))}</p><p class="ui-keys-note">${homeNote}</p>`;
  return `<div class="ui-keys-sheet"><div class="ui-keys-col">${left}</div><div class="ui-keys-col">${right}${notes}</div></div>`;
}
