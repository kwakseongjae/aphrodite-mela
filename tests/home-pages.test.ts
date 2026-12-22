import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {HOME_FRAMES} from '../src/workspace/home-pages';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-TN2 fix 1: Home shows real pages and stays quick: frames only near the view, taken away when far, never more than the ceiling, and none drawn again by typing. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{const {page}=rig;if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.mark()');});
const frames=()=>rig.page.locator('.ui-home-frame').count();
const settled=async()=>{let was=-1,same=0;for(let i=0;i<90&&same<5;i++){await rig.page.waitForTimeout(200);const now=await frames();same=now===was?same+1:0;was=now;}return was;};
/** Boards of four pages, made as the app keeps them, and Home opened on them. */
async function boards(n:number,html=(b:number,p:number)=>`<style>body{background:hsl(${b*7} 60% 80%)}</style><h1>Board ${b} page ${p} with some words on it</h1>`){
  const pages=Array.from({length:n},(_,b)=>Array.from({length:4},(_,p)=>({name:`Page ${b}-${p}`,html:html(b,p)})));
  await rig.page.evaluate(pages=>(window as any).scene.manyBoards(pages),pages);
  await rig.page.locator('.folio-card').nth(n-1).waitFor({state:'attached'});
}

test('only cards in view or near it hold a live page: a far one gives its frames back, and there are never more than the ceiling',async()=>{
  const {page}=rig;await boards(60);
  const top=await settled();assert.ok(top>0&&top<=HOME_FRAMES,String(top));
  assert.equal(await page.locator('.folio-card').last().locator('iframe').count(),0,'the last card waits');
  let most=0;const scroller=page.locator('.ui-home-main');
  for(let i=0;i<30;i++){await scroller.evaluate(el=>{el.scrollTop+=450;});await page.waitForTimeout(60);most=Math.max(most,await frames());}
  const end=await settled();most=Math.max(most,end);assert.ok(most<=HOME_FRAMES,'at most '+most);
  assert.ok(await page.locator('.folio-card').last().locator('iframe').count(),'the last card shows its pages');
  assert.equal(await page.locator('.folio-card').first().locator('iframe').count(),0,'the first gave them back');
  await scroller.evaluate(el=>{el.scrollTop=0;});await settled();assert.ok(await page.locator('.folio-card').first().locator('iframe').count(),'and takes them again');
});
test('past the ceiling a page is its name, not an empty sheet',async()=>{
  const {page}=rig;await page.setViewportSize({width:2560,height:1800});await boards(80);
  const n=await settled();assert.ok(n<=HOME_FRAMES);assert.ok(await page.locator('.ui-home-name').count()>0,n+' frames');
});
test('typing in the search draws no page again: the cards it leaves keep the very frames they had, and so do the ones that come back',async()=>{
  const {page}=rig;await boards(12);await settled();
  await page.evaluate(()=>{(window as any).loads=0;for(const f of document.querySelectorAll('.ui-home-frame'))(f as any).was=true;document.addEventListener('load',e=>{if((e.target as Element).matches?.('iframe'))(window as any).loads++;},true);});
  const kept=()=>page.evaluate(()=>[...document.querySelectorAll<HTMLElement>('.folio-card:not([hidden]) .ui-home-frame')].every(f=>(f as any).was));
  for(const text of ['B','Bo','Board 1','Board 11','Board 1','']){await page.locator('#project-search').fill(text);await page.waitForTimeout(150);assert.ok(await kept(),JSON.stringify(text));}
  assert.equal(await page.locator('.folio-card:not([hidden])').count(),12);assert.equal(await page.evaluate(()=>(window as any).loads),0);
  await page.locator('#project-search').fill('nothing like it');assert.equal(await page.locator('.folio-card:not([hidden])').count(),0);assert.ok(await page.locator('.folio-empty').isVisible());
  await page.locator('#project-search').fill('');assert.equal(await page.locator('.folio-empty').count(),0);
});
test('a card drawn again for another reason keeps the page it shows until that page changes',async()=>{
  const {page}=rig;await boards(3);await settled();
  const mark=()=>page.evaluate(()=>{const f=[...document.querySelectorAll('.ui-home-frame')];const was=f.filter(x=>(x as any).was).length;f.forEach(x=>{(x as any).was=true;});return [f.length,was];});
  await mark();await page.locator('.folio-card').first().hover();await page.locator('.folio-card').first().locator('[data-action="hub-pin"]').click();await settled();
  const [now,was]=await mark();assert.equal(now,12);assert.equal(was,12,'pinning a board loads nothing again');
});
test('a page its scripts draw, one that waits to be revealed, a page with nothing in it and a video show their names; a page that stands without its scripts shows itself',async()=>{
  const {page}=rig,pages=[
    ['Drawn by script','<div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript><script>root.textContent="x"</script>'],
    ['Revealed','<style>.r{opacity:0;transition:opacity 1s}.r.in{opacity:1}</style><section class="r"><h1>All of these words wait for a script to come</h1></section><script>1</script>'],
    ['Stands','<h1>These words are here from the start, scripts or not</h1><div class="r"></div><script>1</script>'],
    ['Animated','<style>@keyframes a{to{opacity:1}}.r{opacity:0;animation:a 1s forwards}</style><p class="r">Brought in by the style alone, no script needed</p><script>1</script>']];
  await page.evaluate(p=>(window as any).scene.manyBoards([p]),pages.map(([name,html])=>({name,html})));await settled();
  assert.deepEqual(await page.locator('.ui-home-name').allInnerTexts(),['Drawn by script','Revealed']);assert.equal(await frames(),2);
});
test('no page on Home runs a script, takes a file for itself or asks for the desktop\'s copy',async()=>{
  const {page}=rig;await boards(1);await settled();
  assert.deepEqual(await page.locator('.ui-home-frame').evaluateAll(all=>all.map(f=>[f.getAttribute('sandbox'),f.hasAttribute('srcdoc'),f.hasAttribute('src')])),Array(4).fill(['',true,false]));
});
