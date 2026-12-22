import {test} from 'node:test';
import assert from 'node:assert/strict';
import {states,reachable} from './support/surfaces';

/** What each surface drawn outside main.ts offers, state by state: a control cannot go missing or come back unnoticed. */
const offers:Record<string,string[]>={
  clusterLeft:["home","panels-all","pop:board"],
  clusterRight:["export","page-view","pop:help","pop:zoom"],
  rail:["commands","pop:rail-block","pop:rail-file","pop:rail-more","pop:rail-new"],
  panelHead:["panel-pin","panel-view[view=assets]","panel-view[view=chat]","panel-view[view=layers]"],
  cardTools:["card-pin","pop:card-more"],
  railNew:["new-frame","new-frame-preset[preset=desktop]","new-frame-preset[preset=mobile]","new-frame-preset[preset=tablet]"],
  railFile:["pick-html","pick-media"],
  railBlock:["autofill","component-explorer","reference"],
  railMore:["board-only","panels-all","tidy-frames"],
  boardMenu:["home","project","save-project","view-only"],
  zoomMenu:["zoom-100","zoom-fit","zoom-frame","zoom-in","zoom-out"],
  cardMore:["delete-page","download-page-html","duplicate-page","page-menu"],
  helpEn:["brand-kit","commands","language-settings","link:https://github.com/kwakseongjae/aphrodite-mela/issues","link:https://github.com/kwakseongjae/aphrodite-mela/releases","shortcuts"],
  helpKo:["brand-kit","commands","language-settings","link:https://github.com/kwakseongjae/aphrodite-mela/issues","link:https://github.com/kwakseongjae/aphrodite-mela/releases","shortcuts"],
  palette:["add[kind=accordion,palette]","add[kind=avatar,palette]","add[kind=badge,palette]","add[kind=breadcrumb,palette]","add[kind=button,palette]","add[kind=calendar,palette]","add[kind=cards,palette]","add[kind=checkbox,palette]","add[kind=chips,palette]","add[kind=cta,palette]","add[kind=features,palette]","add[kind=footer,palette]","add[kind=frame,palette]","add[kind=hero,palette]","add[kind=input,palette]","add[kind=navigation,palette]","add[kind=notice,palette]","add[kind=pagination,palette]","add[kind=products,palette]","add[kind=progress,palette]","add[kind=select,palette]","add[kind=skeleton,palette]","add[kind=slider,palette]","add[kind=stats,palette]","add[kind=stepper,palette]","add[kind=switch,palette]","add[kind=table,palette]","add[kind=tabs,palette]","add[kind=testimonial,palette]","add[kind=textarea,palette]","add[kind=toggle,palette]","agent-connect[palette]","autofill[palette]","board-only[palette]","brief[palette]","card-tab[palette,tab=code]","card-tab[palette,tab=props]","component-explorer[palette]","dock-hand[palette]","dock-select[palette]","download-page-html[palette]","duplicate-page[palette]","export[palette]","focus-component-search[palette]","home[palette]","hub-theme[palette,scheme=dark]","hub-theme[palette,scheme=light]","hub-theme[palette,scheme=system]","input#command-search","language-settings[palette]","move-down[palette]","move-up[palette]","new-frame[palette]","page-view[palette]","page[id=p2,nav=fit,palette]","panels-all[palette]","redo[palette]","reference[palette]","request-focus[palette]","save-project[palette]","shortcuts[palette]","systems[palette]","theme-review[palette]","tidy-frames[palette]","ul#command-list","undo[palette]","view-only[palette]","zoom-100[palette]","zoom-fit[palette]","zoom-frame[palette]","zoom-in[palette]","zoom-out[palette]"],
  paletteQuery:["add[kind=frame,palette]","input#command-search","new-frame[palette]","page[id=p2,nav=fit,palette]","tidy-frames[palette]","ul#command-list","zoom-fit[palette]","zoom-frame[palette]"],
  paletteTyped:["add[kind=testimonial,palette]","input#command-search","moa-recipe[palette]","pointer-lab[palette]","tab[palette,tab=archive]","theme-review[palette]","ul#command-list","zoom-frame[palette]"],
  paletteNone:["input#command-search","request-focus[palette,request=zzzzqqq]","ul#command-list"],
  toasts:["mark:data-toast","undo[undo-for=p:1]"],
  updateOffer:["details","update-dismiss","update-download","update-install","update-never","update-notes"],
  updateWorking:[],
  updateInstalling:[],
  updateRestart:["details","update-later","update-relaunch"],
  updateReady:["details","update-dismiss","update-download","update-never","update-notes","update-open"],
  updateFailed:["details","update-dismiss","update-download","update-install","update-never","update-notes"],
  welcomeEn:["set-language[lang=en]","set-language[lang=ko]","welcome-dismiss"],
  welcomeKo:["set-language[lang=en]","set-language[lang=ko]","welcome-dismiss"],
  vault:["vault-export[kind=document,name=notes.md]","vault-export[kind=image,name=hero.png]","vault-export[kind=snapshot,name=DESIGN.md]","vault-import","vault-note","vault-read[kind=document,name=notes.md]","vault-read[kind=image,name=hero.png]","vault-read[kind=snapshot,name=DESIGN.md]","vault-refresh"],
  vanished:["close-modal[first-focus]","disk-reload","disk-start-fresh"],
  languageEditor:["field:contentLanguage","field:uiLanguage","form#language-settings-form"],
  languageHome:["field:uiLanguage","form#language-settings-form"],
};
/** Taken out with the older idea of the app (pages assembled from sections, a direction to approve, a guided showroom): none is offered anywhere. */
const removed=new Set(["approve","approve-export","approval-show","export-tab","copy-prompt","design-md","preview","welcome-sample","welcome-blank","welcome-show","tour-start","tour-next","tour-skip","agent","taste"]);

test('each surface offers exactly this',()=>{
  assert.deepEqual(Object.fromEntries(Object.entries(states).map(([state,html])=>[state,reachable(html())])),offers);
});
test('a removed control is gone from every surface, not left behind in one',()=>{
  for(const [state,html] of Object.entries(states))for(const x of reachable(html()))assert.ok(!removed.has(x.replace(/\[.*/,'')),state+': '+x);
});
test('the check notices a control that goes missing',()=>{
  assert.deepEqual(reachable(states.zoomMenu().replace(/<button[^>]*data-action="zoom-fit"[^>]*>/,'<button>')),offers.zoomMenu.filter(x=>x!=='zoom-fit'));
});
