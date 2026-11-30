import {test} from 'node:test';
import assert from 'node:assert/strict';
import {states,reachable} from './support/surfaces';

/**
 * 0.3-L4 ②: the surfaces drawn outside main.ts (dock (gone in 0.3-N4, see moved), help menu, command palette, toasts, update card, welcome
 * and tour, the files dialog, the agent panel, the missing-folder banner, the language dialog) move onto the
 * system. `before` is what each offered before the move, state by state (generated from that code and pasted
 * here). A surface may change how it looks, never what it lets a person reach.
 */
const before:Record<string,string[]>={
  helpEn:["agent","agent-connect","brand-kit","commands","language-settings","link:https://github.com/kwakseongjae/aphrodite-mela/issues","link:https://github.com/kwakseongjae/aphrodite-mela/releases","taste","tour-start"],
  helpKo:["agent","agent-connect","brand-kit","commands","language-settings","link:https://github.com/kwakseongjae/aphrodite-mela/issues","link:https://github.com/kwakseongjae/aphrodite-mela/releases","taste","tour-start"],
  palette:["add[kind=accordion,palette]","add[kind=avatar,palette]","add[kind=badge,palette]","add[kind=breadcrumb,palette]","add[kind=button,palette]","add[kind=calendar,palette]","add[kind=cards,palette]","add[kind=checkbox,palette]","add[kind=chips,palette]","add[kind=cta,palette]","add[kind=features,palette]","add[kind=footer,palette]","add[kind=frame,palette]","add[kind=hero,palette]","add[kind=input,palette]","add[kind=navigation,palette]","add[kind=notice,palette]","add[kind=pagination,palette]","add[kind=products,palette]","add[kind=progress,palette]","add[kind=select,palette]","add[kind=skeleton,palette]","add[kind=slider,palette]","add[kind=stats,palette]","add[kind=stepper,palette]","add[kind=switch,palette]","add[kind=table,palette]","add[kind=tabs,palette]","add[kind=testimonial,palette]","add[kind=textarea,palette]","add[kind=toggle,palette]","agent[palette]","autofill[palette]","brief[palette]","component-explorer[palette]","dock-hand[palette]","dock-select[palette]","editor-mode[mode=design,palette]","editor-mode[mode=dev,palette]","export[palette]","focus-component-search[palette]","home[palette]","input#command-search","language-settings[palette]","moa-recipe[palette]","move-down[palette]","move-up[palette]","new-frame[palette]","page[id=p2,nav=fit,palette]","panel-toggle[palette,side=left]","panel-toggle[palette,side=right]","panels-all[palette]","pointer-lab[palette]","preview[palette]","redo[palette]","reference[palette]","save-project[palette]","systems[palette]","theme-review[palette]","tidy-frames[palette]","tour-start[palette]","ul#command-list","undo[palette]","welcome-show[palette]","zoom-100[palette]","zoom-fit[palette]","zoom-frame[palette]","zoom-in[palette]","zoom-out[palette]"],
  paletteQuery:["add[kind=button,palette]","add[kind=calendar,palette]","add[kind=cards,palette]","add[kind=cta,palette]","add[kind=features,palette]","add[kind=footer,palette]","add[kind=frame,palette]","add[kind=hero,palette]","add[kind=input,palette]","add[kind=navigation,palette]","add[kind=products,palette]","add[kind=stats,palette]","add[kind=table,palette]","add[kind=tabs,palette]","add[kind=testimonial,palette]","autofill[palette]","brief[palette]","component-explorer[palette]","dock-hand[palette]","dock-select[palette]","focus-component-search[palette]","home[palette]","input#command-search","moa-recipe[palette]","new-frame[palette]","page[id=p2,nav=fit,palette]","panel-toggle[palette,side=left]","panel-toggle[palette,side=right]","panels-all[palette]","pointer-lab[palette]","reference[palette]","systems[palette]","theme-review[palette]","tidy-frames[palette]","tour-start[palette]","ul#command-list","welcome-show[palette]","zoom-100[palette]","zoom-fit[palette]","zoom-frame[palette]","zoom-in[palette]","zoom-out[palette]"],
  paletteNone:["input#command-search","ul#command-list"],
  toasts:["mark:data-toast"],
  updateOffer:["details","update-dismiss","update-download","update-install","update-never","update-notes"],
  updateWorking:[],
  updateInstalling:[],
  updateRestart:["details","update-later","update-relaunch"],
  updateReady:["details","update-dismiss","update-download","update-never","update-notes","update-open"],
  updateFailed:["details","update-dismiss","update-download","update-install","update-never","update-notes"],
  welcomeEn:["set-language[lang=en]","set-language[lang=ko]","welcome-blank","welcome-dismiss","welcome-sample"],
  welcomeKo:["set-language[lang=en]","set-language[lang=ko]","welcome-blank","welcome-dismiss","welcome-sample"],
  tourFirst:["tour-next","tour-skip"],
  tourLast:["tour-skip"],
  vault:["vault-export[kind=document,name=notes.md]","vault-export[kind=image,name=hero.png]","vault-export[kind=snapshot,name=DESIGN.md]","vault-import","vault-note","vault-read[kind=document,name=notes.md]","vault-read[kind=image,name=hero.png]","vault-read[kind=snapshot,name=DESIGN.md]","vault-refresh"],
  vanished:["disk-reload","disk-start-fresh"],
  languageEditor:["field:contentLanguage","field:uiLanguage","form#language-settings-form"],
  languageHome:["field:uiLanguage","form#language-settings-form"],
};

/**
 * 0.3-N4: the dock is gone (layout 다). What it offered, state by state, as `before` held it, and where each thing is now:
 * [state, what it offers there]. The pointer tools stay on their keys and in 빠른 실행; the group carets became the rail's menus.
 * 빠른 실행's two panel rows became one (⌘\\ folds the panel) and the card's 속성 row (the card comes with a selection).
 */
const dockBefore:Record<string,string[]>={
  dock:["component-explorer[tool=add]","dock-group[group=insert]","dock-group[group=media]","dock-group[group=pointer]","dock-group[group=zoom]","dock-select[tool=select]","editor-mode[mode=design]","editor-mode[mode=dev]","preview[tool=preview]","reference[tool=reference]","zoom-fit"],
  dockPointer:["component-explorer[tool=add]","dock-group[group=insert]","dock-group[group=media]","dock-group[group=pointer]","dock-group[group=zoom]","dock-hand[tool=hand]","dock-select[tool=select]","editor-mode[mode=design]","editor-mode[mode=dev]","preview[tool=preview]","reference[tool=reference]","zoom-fit"],
  dockInsert:["component-explorer[tool=add]","dock-group[group=insert]","dock-group[group=media]","dock-group[group=pointer]","dock-group[group=zoom]","dock-select[tool=select]","editor-mode[mode=design]","editor-mode[mode=dev]","new-frame[tool=frame]","preview[tool=preview]","reference[tool=reference]","zoom-fit"],
  dockMedia:["autofill[tool=vibe]","component-explorer[tool=add]","dock-group[group=insert]","dock-group[group=media]","dock-group[group=pointer]","dock-group[group=zoom]","dock-select[tool=select]","editor-mode[mode=design]","editor-mode[mode=dev]","preview[tool=preview]","reference[tool=reference]","zoom-fit"],
  dockZoom:["component-explorer[tool=add]","dock-group[group=insert]","dock-group[group=media]","dock-group[group=pointer]","dock-group[group=zoom]","dock-select[tool=select]","editor-mode[mode=design]","editor-mode[mode=dev]","preview[tool=preview]","reference[tool=reference]","zoom-100","zoom-fit","zoom-frame","zoom-in","zoom-out"],
};
const moved:Record<string,[string,string]>={
  'component-explorer[tool=add]':['railBlock','component-explorer'],'reference[tool=reference]':['railBlock','reference'],'autofill[tool=vibe]':['railBlock','autofill'],
  'new-frame[tool=frame]':['railNew','new-frame'],'preview[tool=preview]':['clusterRight','preview'],
  'dock-select[tool=select]':['palette','dock-select[palette]'],'dock-hand[tool=hand]':['palette','dock-hand[palette]'],
  'dock-group[group=pointer]':['palette','dock-hand[palette]'],'dock-group[group=insert]':['rail','pop:rail-new'],'dock-group[group=media]':['rail','pop:rail-block'],'dock-group[group=zoom]':['clusterRight','pop:zoom'],
  'panel-toggle[palette,side=left]':['palette','panels-all[palette]'],'panel-toggle[palette,side=right]':['palette','card-tab[palette,tab=props]'],
  'zoom-fit':['zoomMenu','zoom-fit'],'zoom-100':['zoomMenu','zoom-100'],'zoom-frame':['zoomMenu','zoom-frame'],'zoom-in':['zoomMenu','zoom-in'],'zoom-out':['zoomMenu','zoom-out'],
};
/** 0.3-N4: the frame's own parts, as they first offered things; from here on they may only gain. */
const frameBefore:Record<string,string[]>={"clusterLeft":["home","panels-all","pop:board"],"clusterRight":["export","pop:help","pop:zoom","preview"],"rail":["commands","pop:rail-block","pop:rail-file","pop:rail-more","pop:rail-new"],"panelHead":["panel-pin","panel-view[view=assets]","panel-view[view=chat]","panel-view[view=layers]"],"cardTools":["card-pin","pop:card-more"],"railNew":["new-frame","new-frame-preset[preset=desktop]","new-frame-preset[preset=mobile]","new-frame-preset[preset=tablet]"],"railFile":["pick-html","pick-media"],"railBlock":["autofill","component-explorer","reference"],"railMore":["board-only","panels-all","preview","tidy-frames","tour-start"],"boardMenu":["home","project","save-project","view-only"],"zoomMenu":["zoom-100","zoom-fit","zoom-frame","zoom-in","zoom-out"],"cardMore":["delete-page","download-page-html","duplicate-page","page-menu","preview"]};

/**
 * 0.3-N4: while typing, 빠른 실행 lists only what it found; the old palette appended a "Related" group of everything else in
 * the matched groups, which the owner's finishing (0.3-N3f) removed. A row a query no longer lists is still reached from the
 * empty window, so a query state counts a row as kept when the empty window offers it.
 */
const emptyWindowOf:Record<string,string>={paletteQuery:'palette'};
/** 0.3-N4: the mode cells are gone by decision (plan §20.4 rule 1); what the Dev mode showed is the card's 코드 tab (card-tab, main.ts). */
const removed=new Set(['editor-mode[mode=design]','editor-mode[mode=dev]','editor-mode[mode=design,palette]','editor-mode[mode=dev,palette]']);
export function dropped(){
  const gone=Object.entries(dockBefore).flatMap(([state,was])=>was.filter(x=>!removed.has(x)).filter(x=>{const to=moved[x];return !to||!reachable(states[to[0]]()).includes(to[1]);}).map(x=>state+': '+x));
  return [...gone,...Object.entries({...before,...frameBefore}).flatMap(([state,was])=>{const now=new Set([...reachable(states[state]()),...(emptyWindowOf[state]?reachable(states[emptyWindowOf[state]]()):[])]);return was.filter(x=>!now.has(x)&&!removed.has(x)&&!(moved[x]&&reachable(states[moved[x][0]]()).includes(moved[x][1]))).map(x=>state+': '+x);})];
}
test('a removed control is gone from every surface, not left behind in one',()=>{
  for(const [state,html] of Object.entries(states))for(const x of reachable(html()))assert.ok(!removed.has(x),state+': '+x);
});

test('every surface still offers everything it offered before it moved onto the system',()=>{
  assert.deepEqual(Object.keys(states).sort(),Object.keys({...before,...frameBefore}).sort());
  assert.deepEqual(dropped(),[]);
});

test('the check notices a control that goes missing',()=>{
  const was=states.zoomMenu;
  states.zoomMenu=()=>was().replace(/<button[^>]*data-action="zoom-fit"[^>]*>/,'<button>');
  try{assert.deepEqual(dropped(),['dock: zoom-fit','dockPointer: zoom-fit','dockInsert: zoom-fit','dockMedia: zoom-fit','dockZoom: zoom-fit','zoomMenu: zoom-fit']);}finally{states.zoomMenu=was;}
});
