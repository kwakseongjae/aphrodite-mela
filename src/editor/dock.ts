import {shortcutKeys} from './shortcuts';

export type DockItem={id:string;action:string;data?:Record<string,string>;icon:string;key:string};
export type DockTool=DockItem;
export type DockGroup={id:string;items:readonly DockItem[]};

/** The board's tools and their single keys (0.3-N4: the rail and its menus show them; the keys work from anywhere on the board). */
export const dockGroups:readonly DockGroup[]=[
  {id:'pointer',items:[
    {id:'select',action:'dock-select',icon:'mouse-pointer-2',key:shortcutKeys('tool-select')},
    {id:'hand',action:'dock-hand',icon:'hand',key:shortcutKeys('tool-hand')},
  ]},
  {id:'insert',items:[
    {id:'frame',action:'new-frame',icon:'frame',key:shortcutKeys('new-frame')},
  ]},
  {id:'view',items:[
    {id:'page-view',action:'page-view',icon:'eye',key:shortcutKeys('page-view')},
  ]},
];

/** Flat list of every dock item. Other modules and `dockShortcut` still read this. */
export const dockTools:readonly DockItem[]=dockGroups.flatMap(g=>g.items);

/** Why a page cannot be seen on its own on a board that shows none yet (0.3-L5 fix 1): it would open the hidden page every new board starts with. */
export function nothingToSee(ko:boolean){return ko?'아직 볼 수 있는 페이지가 없어요.':'There is no page to see yet.';}

/** Maps a bare key press (no modifiers, outside inputs) to a dock tool. Returns null when unmapped. */
export function dockShortcut(key:string):{tool?:DockTool}|null{
  const k=key.toUpperCase();
  const tool=dockTools.find(t=>t.key===k);if(tool)return {tool};
  return null;
}
