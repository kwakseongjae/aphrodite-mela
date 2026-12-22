import {test} from 'node:test';
import assert from 'node:assert/strict';
import {states,reachable} from './support/surfaces';

/** What each surface drawn outside main.ts offers, state by state: a control cannot go missing or come back unnoticed. */
const offers:Record<string,string[]>={
  clusterLeft:["home","panels-all","pop:board"],
  clusterRight:["export","page-view","pop:ask","pop:help","pop:zoom"],
  rail:["commands","pop:rail-file","pop:rail-more","pop:rail-new"],
  panelHead:["panel-pin","panel-view[view=assets]","panel-view[view=chat]","panel-view[view=layers]"],
  cardTools:["card-pin","pop:card-more"],
  railNew:["new-frame","new-frame-preset[preset=desktop]","new-frame-preset[preset=mobile]","new-frame-preset[preset=tablet]"],
  railFile:["pick-html","pick-media"],
  railMore:["agent-connect","board-only","panels-all","settings","tidy-frames"],
  boardMenu:["home","project","save-project","view-only"],
  zoomMenu:["zoom-100","zoom-fit","zoom-frame","zoom-in","zoom-out"],
  cardMore:["delete-page","download-page-html","duplicate-page","page-menu"],
  helpEn:["brand-kit","commands","language-settings","link:https://github.com/kwakseongjae/aphrodite-mela/issues","link:https://github.com/kwakseongjae/aphrodite-mela/releases","shortcuts"],
  helpKo:["brand-kit","commands","language-settings","link:https://github.com/kwakseongjae/aphrodite-mela/issues","link:https://github.com/kwakseongjae/aphrodite-mela/releases","shortcuts"],
  palette:["agent-connect[palette]","board-only[palette]","duplicate-page[palette]","export[palette]","home[palette]","input#command-search","new-frame[palette]","page-view[palette]","shortcuts[palette]","tidy-frames[palette]","ul#command-list","undo[palette]","zoom-fit[palette]"],
  paletteQuery:["input#command-search","new-frame[palette]","page[id=p2,nav=fit,palette]","tidy-frames[palette]","ul#command-list","zoom-fit[palette]","zoom-frame[palette]"],
  paletteTyped:["card-tab[palette,tab=code]","dock-hand[palette]","export[palette]","input#command-search","tab[palette,tab=archive]","ul#command-list"],
  paletteNone:["input#command-search","ul#command-list"],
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
const removed=new Set(["request-copy","request-focus","approve","approve-export","approval-show","export-tab","copy-prompt","design-md","preview","welcome-sample","welcome-blank","welcome-show","tour-start","tour-next","tour-skip","agent","taste","reference","autofill","component-explorer","systems","choose-system","theme-review","brief","moa-recipe","pointer-lab","add","add-section","add-page","focus-component-search","analyze-reference","reference-promote","font-picker","dev-copy"]);

test('each surface offers exactly this',()=>{
  assert.deepEqual(Object.fromEntries(Object.entries(states).map(([state,html])=>[state,reachable(html())])),offers);
});
test('a removed control is gone from every surface, not left behind in one',()=>{
  for(const [state,html] of Object.entries(states))for(const x of reachable(html()))assert.ok(!removed.has(x.replace(/\[.*/,'')),state+': '+x);
});
test('the check notices a control that goes missing',()=>{
  assert.deepEqual(reachable(states.zoomMenu().replace(/<button[^>]*data-action="zoom-fit"[^>]*>/,'<button>')),offers.zoomMenu.filter(x=>x!=='zoom-fit'));
});
