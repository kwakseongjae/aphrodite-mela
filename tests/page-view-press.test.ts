import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Page} from 'playwright-core';
import {keyboardBrowser} from './support/keyboard-browser';
import {pointerReached,reportPointer} from './support/pointer-reached.mjs';

const openings=40;
const board='.space-frame.active .board-frame';
const view='.page-view iframe';
type Point={x:number;y:number};

const html=`<!doctype html><body style="margin:0">
<button id="press" style="position:fixed;left:20px;top:20px;width:240px;height:80px">0</button>
<script>
  const button=document.getElementById('press');
  button.onclick=e=>{ if(e.isTrusted) button.textContent=String(Number(button.textContent)+1); };
  window.events=[];
  for(const type of ['pointerdown','pointerup','click']) addEventListener(type,e=>{
    if(e.isTrusted) events.push(type+' '+e.target.nodeName+' ('+e.clientX+','+e.clientY+')');
  },true);
  ${reportPointer}
  parent.postMessage('button ready','*');
</script>`;

async function press(page:Page,p:Point){
  await page.mouse.move(p.x,p.y);
  await page.mouse.down();
  await page.mouse.up();
}

test('the first press reaches the page on entry, in its own frame and back on the board',async t=>{
  // Ask installed Chrome to use its own paint and input timing instead of Playwright's overrides.
  const {page,browser}=await keyboardBrowser({args:['--disable-features=','--disable-gpu'],ignoreDefaultArgs:['--allow-pre-commit-input']});
  t.after(()=>browser.close());
  await page.setViewportSize({width:1440,height:900});
  await page.goto('http://localhost/');
  await page.evaluate('scene.board()');
  await page.evaluate(`window.loads={board:0,view:0,empty:0};
    document.addEventListener('load',e=>{
      const f=e.target;
      if(f instanceof HTMLIFrameElement && f.matches('.page-view iframe') && !f.hasAttribute('srcdoc') && !f.hasAttribute('src'))loads.empty++;
    },true);
    window.pointerIns=0;
    addEventListener('message',e=>{
      if(e.data?.pointerIn){pointerIns++;return;}
      if(e.data!=='button ready')return;
      const frame=document.querySelector('.page-view iframe');
      if(frame && e.source===frame.contentWindow){
        loads.view++;
        const r=frame.getBoundingClientRect();
        viewReady({x:r.left+140,y:r.top+60});
      }else if(e.source===document.querySelector('.board-frame')?.contentWindow)loads.board++;
    });`);
  await page.evaluate(html=>(window as unknown as {scene:{item:(kind:string,html:string)=>void}}).scene.item('html',html),html);
  await page.keyboard.press('Shift+Digit2');
  await page.waitForFunction('loads.board===1');

  const lost={entered:0,view:0,returned:0};
  const boardFrame=page.locator(board);
  const boardButton=boardFrame.contentFrame().locator('#press');

  async function checkPress(label:keyof typeof lost,point:Point,before:number){
    // The person's pointer is over the page before they press it (tests/support/pointer-reached.mjs).
    await pointerReached((x:number,y:number)=>page.mouse.move(x,y),()=>page.evaluate<number>('pointerIns'),point);
    await press(page,point);
    // Read the button in the child after mouse-up. No message polling or second input.
    const button=label==='view'?page.locator(view).contentFrame().locator('#press'):boardButton;
    const count=Number(await button.textContent());
    if(count===before){
      lost[label]++;
      const events=await button.evaluate(()=> (window as unknown as {events:string[]}).events.slice(-4));
      t.diagnostic(`${label} missed at (${point.x},${point.y}), child events ${JSON.stringify(events)}`);
    }else assert.equal(count,before+1,'one press runs the button once');
  }

  async function enterBoard(label:'entered'|'returned'){
    const point=await boardFrame.evaluate(el=>{
      const r=el.getBoundingClientRect(),scale=r.width/el.clientWidth;
      return {x:r.left+140*scale,y:r.top+60*scale};
    });
    const before=Number(await boardButton.textContent());
    assert.equal(await boardFrame.getAttribute('inert'),'');
    await press(page,point);
    assert.equal(await boardFrame.getAttribute('inert'),'','one board press selects');
    await page.mouse.down({clickCount:2});
    await page.mouse.up({clickCount:2});
    assert.equal(await boardFrame.getAttribute('inert'),null,'the double press entered the page');
    assert.equal(Number(await boardButton.textContent()),before,'the shield kept the entry gesture out');
    await checkPress(label,point,before);
  }

  async function leaveBoard(){
    await page.keyboard.press('Escape');
    await page.waitForFunction('document.querySelector(".board-frame").inert');
  }

  for(let i=0;i<openings;i++){
    await enterBoard('entered');
    await leaveBoard();
    // 0.3-N5: 이 페이지만 보기 is in the card of the page selected by its name.
    await page.locator('.space-frame.active .frame-name').click();
    await page.waitForFunction('document.querySelector(".studio")?.dataset.cardArriving==="false"&&!!document.querySelector(".ui-card-page [data-action=page-view]")');
    const opener=await page.locator('.ui-card-page [data-action="page-view"]').evaluate(el=>{
      const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      if(!el.contains(document.elementFromPoint(x,y)))throw Error('Page view control is covered');
      return {x,y};
    });
    // Arm before opening. Only a boot message from the new page view resolves this promise.
    await page.evaluate(`window.nextBoot=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Page view did not boot')),15000);
      window.viewReady=p=>{clearTimeout(timer);resolve(p);};
    }); true`);
    await press(page,opener);
    await checkPress('view',await page.evaluate<Point>('nextBoot'),0);
    await page.locator('[data-action="page-view-close"]').click();
    await enterBoard('returned');
    await leaveBoard();
  }
  const loads=await page.evaluate<{view:number;board:number;empty:number}>('loads');
  t.diagnostic(`lost/total — page view ${lost.view}/${openings}, board entry ${lost.entered}/${openings}, after return ${lost.returned}/${openings}. Empty view loads ${loads.empty}.`);
  assert.deepEqual(lost,{entered:0,view:0,returned:0});
  assert.deepEqual(loads,{board:1,view:openings,empty:0},'each opening loads the requested document first');
});
