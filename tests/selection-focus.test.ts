import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';
import {atRest} from './support/pace';

/* 0.3-N5: a selection is a plain focus, as in Figma and pen: an outline and the size under it, nothing above. 0.3-LG: nothing on it resizes a section. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{const {page}=rig;if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.board()');});
type Box={x:number;y:number;width:number;height:number};
const box=(sel:string)=>rig.page.locator(sel).first().evaluate(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};}) as Promise<Box>;
const board=async()=>JSON.parse(await rig.page.evaluate('scene.boardJson()') as string);
const order=async()=>{const b=await board();return b.pages.find((p:{id:string})=>p.id===b.activePageId).blocks.map((x:{id:string})=>x.id) as string[];};
/** The board has made room for the card and stands still. */
const still=async()=>{await rig.page.evaluate('scene.waitForCardNudge()');await atRest(rig.page);};
async function pickBlock(i:number){
  const {page}=rig;const id=(await order())[i];
  await page.locator('.space-frame.active .block-wrap[data-block-id="'+id+'"]').scrollIntoViewIfNeeded();
  await page.evaluate(id=>document.querySelector<HTMLElement>('.space-frame.active .block-wrap[data-block-id="'+id+'"]')!.click(),id);
  await page.waitForFunction(id=>document.querySelector('#app')?.getAttribute('data-selected-id')===id&&!document.querySelector<HTMLElement>('.editor-selection')!.hidden,id);
  await still();
  return id;
}
const centre=(b:Box)=>({x:b.x+b.width/2,y:b.y+Math.min(b.height/2,60)});
async function drag(from:{x:number;y:number},to:{x:number;y:number}){const {page}=rig;await page.mouse.move(from.x,from.y);await page.mouse.down();for(let i=1;i<=12;i++)await page.mouse.move(from.x+(to.x-from.x)*i/12,from.y+(to.y-from.y)*i/12);await page.waitForTimeout(80);await page.mouse.up();await page.waitForTimeout(300);}

test('a selected block shows its outline and its size under it, with nothing to resize it by and nothing above it',async()=>{
  const {page}=rig;await pickBlock(1);
  assert.equal(await page.locator('.editor-selection button').count(),1,'only the name it is moved by, which takes no press');
  const before=await board(),b=await box('.editor-selection');
  await drag({x:b.x+b.width-1,y:b.y+b.height/2},{x:b.x+b.width-120,y:b.y+b.height/2});
  assert.deepEqual((await board()).pages.map((p:{blocks:{layout?:unknown}[]})=>p.blocks.map(x=>x.layout)),before.pages.map((p:{blocks:{layout?:unknown}[]})=>p.blocks.map(x=>x.layout)),'a drag on its edge changes no size');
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
  // A drag from inside the block moves it before the first section.
  const to=centre(await box('.space-frame.active .block-wrap[data-block-id="'+ids[0]+'"]'));
  await drag({x:inside.x-40,y:inside.y},to);
  const now=await order();
  assert.ok(now.indexOf(ids[2])<now.indexOf(ids[1]),'the section moved up: '+JSON.stringify(now));
  // A press without a drag on another section selects that one.
  const other=centre(await box('.space-frame.active .block-wrap[data-block-id="'+ids[1]+'"]'));
  await page.mouse.click(other.x,other.y);
  await page.waitForFunction(id=>document.querySelector('#app')?.getAttribute('data-selected-id')===id,ids[1]);
});

test('in 보기 전용 a selected block has its outline and size, and a drag moves nothing',async()=>{
  const {page}=rig;
  const id=(await board()).id;await page.evaluate(id=>{(window as any).scene.storeLock(id,true);(window as any).scene.redraw();},id);
  assert.equal(await page.locator('#app').getAttribute('data-view-only'),'true');
  const ids=await order();await pickBlock(2);
  assert.equal(await page.locator('.ui-sel-size').isVisible(),true,'the size stays');
  const from=centre(await box('.space-frame.active .block-wrap[data-block-id="'+ids[2]+'"]'));
  await drag({x:from.x-40,y:from.y},centre(await box('.space-frame.active .block-wrap[data-block-id="'+ids[0]+'"]')));
  assert.deepEqual(await order(),ids,'nothing moved');
});

test('a block the pointer is over gets a fine outline with no label; the selected one does not',async()=>{
  const {page}=rig;const ids=await order();await pickBlock(1);
  const other=await box('.space-frame.active .block-wrap[data-block-id="'+ids[2]+'"]');
  await page.mouse.move(other.x+other.width/2,other.y+Math.min(other.height/2,40));
  const hover=page.locator('.ui-sel-hover');
  await hover.waitFor({state:'visible'});
  const h=await box('.ui-sel-hover'),item=await page.locator('.space-frame.active .block-wrap[data-block-id="'+ids[2]+'"]').evaluate(el=>{const r=el.parentElement!.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};});
  for(const k of ['x','y','width','height'] as const)assert.ok(Math.abs(h[k]-item[k])<1.5,k);
  assert.equal(((await hover.textContent())??'').trim(),'','no label');
  const sel=await box('.editor-selection');
  await page.mouse.move(sel.x+sel.width/2,sel.y+Math.min(sel.height/2,40));
  await hover.waitFor({state:'hidden'});
});

test('the outline follows what is under a resting pointer once the board has made its own move, for the person or an agent',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;await page.setViewportSize({width:1440,height:900});
    // The page's clock is the test's: the pointer comes to rest before the board moves on any machine.
    await page.clock.install();await page.goto('http://localhost/');await page.evaluate('scene.board()');const ids=await page.evaluate("scene.open().pages[0].blocks.map(b=>b.id)") as string[];
    const shown=()=>page.evaluate(()=>{const h=document.querySelector<HTMLElement>('.ui-sel-hover')!,r=h.getBoundingClientRect();return h.hidden?undefined:[r.x,r.y,r.width,r.height].map(Math.round);});
    const at=(x:number,y:number)=>page.evaluate(([x,y])=>{const w=document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-block-id]'),r=w?.parentElement!.getBoundingClientRect();return r?{id:w!.dataset.blockId,box:[r.x,r.y,r.width,r.height].map(Math.round)}:undefined;},[x,y] as const);
    const camera=()=>page.locator('#app').getAttribute('data-camera');
    // Larger than its fit, so the card stands over the page and the board makes room.
    await page.mouse.move(700,450);await page.mouse.wheel(-200,0);await page.clock.runFor(200);await page.clock.pauseAt(await page.evaluate(()=>Date.now()+1000));
    await page.evaluate(id=>document.querySelector<HTMLElement>('.space-frame.active .block-wrap[data-block-id="'+id+'"]')!.click(),ids[0]);
    const other=(await page.evaluate(id=>{const r=document.querySelector('.space-frame.active .block-wrap[data-block-id="'+id+'"]')!.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+Math.min(r.height/2,40)};},ids[2]));
    await page.mouse.move(other.x,other.y);await page.clock.runFor(50);assert.ok(await shown(),'over the block before the board moves');
    const was=await camera();await page.clock.runFor(600);assert.notEqual(await camera(),was,'the board made its own move');await page.clock.runFor(200);
    const under=await at(other.x,other.y);assert.equal(under?.id,ids[2]);assert.deepEqual(await shown(),under!.box,'the outline is where the block is now');
    // An agent's fit moves the board too.
    const then=await camera();const fit=await page.evaluate("scene.idle(),scene.act({action:'zoom-fit'},true)");void fit;await page.clock.runFor(200);assert.notEqual(await camera(),then,'the fit moved the board');
    const now=await at(other.x,other.y);assert.deepEqual(await shown(),now&&now.id!==ids[0]?now.box:undefined,'and the outline is of what is there now, or of nothing');
  }finally{await isolated.close();}
});
