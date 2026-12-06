import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-CI (fix 1 D): when a leaving starts the editor stops taking input, and whatever held the keys lets go of them in the same
   step, as a page seen on its own does (leavePage). A field that was focused without being typed into is not left holding them
   until the browser's own fix-up: a key sent in that moment lands in no field of the board. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{
  await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');
  await rig.page.evaluate(()=>{localStorage.clear();localStorage.setItem('aphrodite-ui-language','ko');});
  await rig.page.goto('http://localhost/');await rig.page.locator('[data-action="welcome-sample"]').click();
  await rig.page.locator('.space-frame.active').waitFor();await rig.page.evaluate('scene.board()');
});

test('a title focused without typing is not the active element in the step in which the editor becomes inert, and keys then land nowhere',async()=>{
  const {page}=rig;
  if(await page.locator('.studio').getAttribute('data-panel')==='folded')await page.locator('.ui-cluster-fold').click();
  await page.locator('#view-layers').click();
  await page.locator('.layer[data-action="select"]').first().click();
  const field=page.locator('.inspector textarea[data-field="title"]');
  assert.equal(await field.count(),1);
  await field.focus();
  assert.equal(await page.evaluate('document.activeElement?.dataset?.field'),'title','the title holds the keys before the leaving');
  const was=await field.inputValue();
  // The observer's callback runs as the step that set inert ends, before the browser has had any other turn.
  const seen=await page.evaluate(()=>new Promise<{inert:boolean;inApp:boolean;leaving:number}>(done=>{
    const app=document.querySelector('#app') as HTMLElement;
    new MutationObserver((_,observer)=>{if(!app.inert)return;observer.disconnect();done({inert:true,inApp:app.contains(document.activeElement),leaving:(window as unknown as {aphroditeLeaving():number}).aphroditeLeaving()});}).observe(app,{attributes:true,attributeFilter:['inert']});
    (window as unknown as {scene:{leaveHeld():void}}).scene.leaveHeld();
  }));
  assert.deepEqual(seen,{inert:true,inApp:false,leaving:1},'nothing inside the editor holds the keys once it is inert');
  await page.keyboard.type('KEYS');
  assert.equal(await page.evaluate('document.querySelector(\'.inspector textarea[data-field="title"]\').value'),was,'no field of the board took the keys');
  await page.evaluate('window.leaveEnd()');await page.evaluate('window.leaveDone');
});
