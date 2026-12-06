import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N5 (owner 12/02): a selection is a plain focus, as in Figma and pen: an outline, four corners and the size under it, nothing above. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{const {page}=rig;if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.board()');page.setDefaultTimeout(4000);});
type Box={x:number;y:number;width:number;height:number};
const box=(sel:string)=>rig.page.locator(sel).first().evaluate(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};}) as Promise<Box>;
const board=async()=>JSON.parse(await rig.page.evaluate('scene.boardJson()') as string);
const order=async()=>{const b=await board();return b.pages.find((p:{id:string})=>p.id===b.activePageId).blocks.map((x:{id:string})=>x.id) as string[];};
async function pickBlock(i:number){
  const {page}=rig;const id=(await order())[i];
  await page.locator('.space-frame.active .block-wrap[data-block-id="'+id+'"]').scrollIntoViewIfNeeded();
  await page.evaluate(id=>document.querySelector<HTMLElement>('.space-frame.active .block-wrap[data-block-id="'+id+'"]')!.click(),id);
  await page.waitForFunction(id=>document.querySelector('#app')?.getAttribute('data-selected-id')===id&&!document.querySelector<HTMLElement>('.editor-selection')!.hidden,id);
  await page.waitForTimeout(500);
  return id;
}
const centre=(b:Box)=>({x:b.x+b.width/2,y:b.y+Math.min(b.height/2,60)});
async function drag(from:{x:number;y:number},to:{x:number;y:number}){const {page}=rig;await page.mouse.move(from.x,from.y);await page.mouse.down();for(let i=1;i<=12;i++)await page.mouse.move(from.x+(to.x-from.x)*i/12,from.y+(to.y-from.y)*i/12);await page.waitForTimeout(80);await page.mouse.up();await page.waitForTimeout(300);}

test('a selected block shows its outline, four corners and its size under it, and nothing above it',async()=>{
  const {page}=rig;await pickBlock(1);
  const shown=await page.evaluate(()=>[...document.querySelectorAll<HTMLElement>('.editor-selection .editor-handle')].filter(h=>getComputedStyle(h,'::after').visibility!=='hidden'&&getComputedStyle(h).display!=='none').map(h=>h.dataset.handle).sort());
  assert.deepEqual(shown,['ne','nw','se','sw'],'four corners are drawn');
  assert.equal(await page.locator('.editor-selection [data-handle="s"]').count(),1,'the edges still resize');
  const move=page.locator('.editor-selection .editor-move');
  assert.equal(await move.textContent(),'','the move handle shows no words');
  assert.match(await move.getAttribute('aria-label')??'',/^Move /,'its name stays for a screen reader');
  const outline=await box('.editor-selection'),mv=await box('.editor-selection .editor-move');
  assert.ok(mv.y>=outline.y-0.5,'nothing sits above the block');
  assert.equal(await page.locator('.space-frame.active .block-wrap.selected .block-selection-label').evaluate(el=>getComputedStyle(el).display),'none','no tag on the block either');
  const size=page.locator('.ui-sel-size');
  assert.equal(await size.isVisible(),true,'the size is under the block');
  assert.match(await size.textContent()??'',/^\d+ × \d+$/);
  const s=await box('.ui-sel-size');
  assert.ok(s.y>=outline.y+outline.height-0.5,'below the bottom edge');
  assert.ok(Math.abs(s.x+s.width/2-(outline.x+outline.width/2))<1.5,'centred on it');
});

test('dragging anywhere inside the selected block moves it, and a press without a drag selects what is under it',async()=>{
  const {page}=rig;
  const ids=await order();assert.ok(ids.length>=3,'the sample has sections to move');
  await pickBlock(2);
  // A press without a drag keeps the block selected and changes nothing.
  const inside=centre(await box('.space-frame.active .block-wrap[data-block-id="'+ids[2]+'"]'));
  await page.mouse.click(inside.x,inside.y);await page.waitForTimeout(300);
  assert.equal(await page.locator('#app').getAttribute('data-selected-id'),ids[2]);
  assert.deepEqual(await order(),ids,'a press moved nothing');
  // A drag from inside the block (well away from any handle) moves it before the first section.
  const to=centre(await box('.space-frame.active .block-wrap[data-block-id="'+ids[0]+'"]'));
  await drag({x:inside.x-40,y:inside.y},to);
  const now=await order();
  assert.ok(now.indexOf(ids[2])<now.indexOf(ids[1]),'the section moved up: '+JSON.stringify(now));
  // A press without a drag on another section selects that one.
  const other=centre(await box('.space-frame.active .block-wrap[data-block-id="'+ids[1]+'"]'));
  await page.mouse.click(other.x,other.y);
  await page.waitForFunction(id=>document.querySelector('#app')?.getAttribute('data-selected-id')===id,ids[1]);
});

test('in 보기 전용 a selected block has its outline and size, no handles, and a drag moves nothing',async()=>{
  const {page}=rig;
  const id=(await board()).id;await page.evaluate(id=>{(window as any).scene.storeLock(id,true);(window as any).scene.redraw();},id);
  assert.equal(await page.locator('#app').getAttribute('data-view-only'),'true');
  const ids=await order();await pickBlock(2);
  assert.equal(await page.evaluate(()=>[...document.querySelectorAll<HTMLElement>('.editor-selection .editor-handle')].filter(h=>h.getClientRects().length&&getComputedStyle(h).visibility!=='hidden').length),0,'no handles');
  assert.equal(await page.locator('.ui-sel-size').isVisible(),true,'the size stays');
  const from=centre(await box('.space-frame.active .block-wrap[data-block-id="'+ids[2]+'"]'));
  await drag({x:from.x-40,y:from.y},centre(await box('.space-frame.active .block-wrap[data-block-id="'+ids[0]+'"]')));
  assert.deepEqual(await order(),ids,'nothing moved');
});

test('a block the pointer is over gets a fine outline with no label; the selected one does not',async()=>{
  const {page}=rig;const ids=await order();await pickBlock(1);
  const other=await box('.space-frame.active .block-wrap[data-block-id="'+ids[2]+'"]');
  await page.mouse.move(other.x+other.width/2,other.y+Math.min(other.height/2,40));await page.waitForTimeout(100);
  const hover=page.locator('.ui-sel-hover');
  await hover.waitFor({state:'visible'});
  const h=await box('.ui-sel-hover'),item=await page.locator('.space-frame.active .block-wrap[data-block-id="'+ids[2]+'"]').evaluate(el=>{const r=el.parentElement!.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};});
  for(const k of ['x','y','width','height'] as const)assert.ok(Math.abs(h[k]-item[k])<1.5,k);
  assert.equal(((await hover.textContent())??'').trim(),'','no label');
  const sel=await box('.editor-selection');
  await page.mouse.move(sel.x+sel.width/2,sel.y+Math.min(sel.height/2,40));await page.waitForTimeout(100);
  await hover.waitFor({state:'hidden'});
});
