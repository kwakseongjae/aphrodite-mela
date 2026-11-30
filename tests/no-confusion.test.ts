import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/*
 * Plan §20.4, the six rules of "혼동 없음", rule 2 as reworded in §23.2, held in the running editor (0.3-N4).
 * 1. No mode switch and no word "mode" on the screen.
 */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');});
const sample=async()=>{await rig.page.locator('[data-action="welcome-sample"]').click();await rig.page.locator('.space-frame.active').waitFor();await rig.page.evaluate('scene.board()');};
/** What the app's own chrome says: its text and the names it gives its controls, without the person's design on the board. */
const chromeWords=()=>rig.page.evaluate(()=>{
  const out:string[]=[];
  for(const el of document.querySelectorAll<HTMLElement>('#app *, .ui-pop-layer *, #modal-root *')){
    if(el.closest('.space-world .design-page, iframe'))continue;
    for(const n of el.childNodes)if(n.nodeType===3&&n.textContent!.trim())out.push(n.textContent!.trim());
    for(const a of ['aria-label','data-tip','data-why','placeholder'])if(el.getAttribute(a))out.push(el.getAttribute(a)!);
  }
  return out;
});

test('rule 1: no mode switch and no word for a mode anywhere on the board, in either language',async()=>{
  const {page}=rig;
  for(const language of ['ko','en']){
    await page.evaluate(l=>{localStorage.clear();localStorage.setItem('aphrodite-ui-language',l);},language);
    await page.goto('http://localhost/');
    await sample();
    assert.equal(await page.locator('[data-action="editor-mode"],[data-mode]').count(),0,language);
    const said=(await chromeWords()).filter(t=>/모드|\bmodes?\b/i.test(t));
    assert.deepEqual(said,[],language);
    await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();
    const rows=await page.locator('#command-list [data-palette]').allTextContents();
    assert.deepEqual(rows.filter(t=>/모드|\bmode\b/i.test(t)),[],'Quick actions lists no mode');
    await page.keyboard.press('Escape');
  }
});

test('rule 1: keys 1 and 2 change nothing, and what the Dev mode showed is the card\'s 코드 tab',async()=>{
  const {page}=rig;
  await sample();
  await page.locator('.space-frame.active [data-block-id]').first().click();
  const before=await page.locator('.inspector').innerHTML();
  await page.keyboard.press('2');await page.keyboard.press('1');
  assert.equal(await page.locator('.inspector').innerHTML(),before);
  await page.locator('[data-action="card-tab"][data-tab="code"]').click();
  assert.ok(await page.locator('.inspector .dev-panel').count(),'the code tab shows the handoff view');
  assert.equal(await page.locator('.card-tabs').getAttribute('data-at'),'1','the thumb moved to 코드');
  assert.equal(await page.locator('#app').getAttribute('data-card-tab'),'code');
  await page.reload();await page.evaluate('scene.board()');
  assert.equal(await page.locator('#app').getAttribute('data-card-tab'),'code','the person\'s last tab is kept');
});
