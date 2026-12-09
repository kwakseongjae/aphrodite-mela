import {shortcutKeys} from './shortcuts';

export type DockItem={id:string;action:string;data?:Record<string,string>;icon:string;en:string;ko:string;key:string};
export type DockTool=DockItem;
export type DockGroup={id:string;items:readonly DockItem[]};

/** The board's tools and their single keys (0.3-N4: the rail and its menus show them; the keys work from anywhere on the board). */
export const dockGroups:readonly DockGroup[]=[
  {id:'pointer',items:[
    {id:'select',action:'dock-select',icon:'mouse-pointer-2',en:'Select',ko:'선택',key:shortcutKeys('tool-select')},
    {id:'hand',action:'dock-hand',icon:'hand',en:'Hand',ko:'손',key:shortcutKeys('tool-hand')},
  ]},
  {id:'insert',items:[
    {id:'add',action:'component-explorer',icon:'plus',en:'Add component',ko:'컴포넌트 추가',key:shortcutKeys('add-component')},
    {id:'frame',action:'new-frame',icon:'frame',en:'New frame · a page on the space',ko:'새 프레임 · 공간 위의 페이지',key:shortcutKeys('new-frame')},
  ]},
  {id:'media',items:[
    {id:'reference',action:'reference',icon:'image-plus',en:'Reference · 3 directions',ko:'레퍼런스 · 3안',key:shortcutKeys('reference')},
    {id:'vibe',action:'autofill',icon:'sparkles',en:'Get Vibe',ko:'Get Vibe',key:shortcutKeys('vibe')},
  ]},
  {id:'run',items:[
    {id:'preview',action:'preview',icon:'play',en:'Preview',ko:'미리보기',key:shortcutKeys('preview')},
  ]},
];

/** The tools that work on sections (0.3-L4b): without a section page on the board they are not on the rail, and their keys do nothing. */
export const sectionTools:ReadonlySet<string>=new Set(['add','reference','vibe']);
/** Flat list of every dock item. Other modules and `dockShortcut` still read this. */
export const dockTools:readonly DockItem[]=dockGroups.flatMap(g=>g.items);

/** Why Preview is off on a board that shows no page yet (0.3-L5 fix 1): it would open the hidden page every new board starts with. */
export function nothingToPreview(ko:boolean){return ko?'보드에 보이는 페이지가 아직 없어 미리 볼 것이 없습니다.':'There is nothing to preview yet: the board shows no page.';}

/** Maps a bare key press (no modifiers, outside inputs) to a dock tool. Returns null when unmapped. */
export function dockShortcut(key:string,sections=true):{tool?:DockTool}|null{
  const k=key.toUpperCase();
  const tool=dockTools.find(t=>t.key===k&&(sections||!sectionTools.has(t.id)));if(tool)return {tool};
  return null;
}
