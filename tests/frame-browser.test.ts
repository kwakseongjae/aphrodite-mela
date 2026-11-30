import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N4: the frame in a real browser: the narrow window (0.3-N3d 다11), the card moving the board aside, reduced motion, and the notice slot. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());await rig.page.emulateMedia({reducedMotion:'no-preference'});await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');await rig.page.evaluate('scene.board()');});
const width=(sel:string)=>rig.page.locator(sel).evaluate(el=>el.getBoundingClientRect().width);
const zoom=()=>rig.page.locator('.ui-cluster-zoom').innerText();
const panelOpen=async()=>{if(await rig.page.locator('.studio').getAttribute('data-panel')!=='open')await rig.page.locator('[data-action="panels-all"]').click();};

test('in a narrow window the top actions keep only their icons, the panel and the card narrow, and the zoom stays',async()=>{
  const {page}=rig;
  await panelOpen();
  const wide={panel:await width('.ui-frame-panel'),zoom:await zoom()};
  assert.equal(await page.locator('.ui-cluster-right .ui-cluster-label').first().evaluate(el=>getComputedStyle(el).display!=='none'),true);
  await page.setViewportSize({width:1100,height:800});
  assert.equal(await page.locator('.ui-cluster-right .ui-cluster-label').first().evaluate(el=>getComputedStyle(el).display),'none','Preview and Export keep their icons');
  assert.ok(await width('.ui-frame-panel')<wide.panel,'the panel narrows');
  assert.equal(await zoom(),wide.zoom,'the board keeps its zoom');
  for(const sel of ['[data-action="preview"]','[data-action="export"]'])assert.match(await page.locator('.ui-cluster-right '+sel).getAttribute('aria-label')??await page.locator('.ui-cluster-right '+sel).innerText(),/\S/,'and still have a name');
});

test('a fit keeps the card\'s room, and a pick the card would cover moves the board aside, at the same zoom',async()=>{
  {const {page}=rig;await page.setViewportSize({width:1100,height:800});await page.evaluate('scene.board()');await page.mouse.click(1000,700);await page.keyboard.press('Shift+Digit1');await page.waitForTimeout(300);
    const right=await page.evaluate(()=>Math.max(...[...document.querySelectorAll('.space-frame')].map(f=>f.getBoundingClientRect().right))),card=await page.locator('.ui-frame-card').evaluate(el=>el.getBoundingClientRect().left);
    assert.ok(right<=card,`after a fit the pages end (${right}) before the card's place (${card})`);}
  const {page}=rig;
  await page.setViewportSize({width:1100,height:800});
  await page.evaluate('scene.board()');
  // A fit keeps the card's room; pan the page over to where the card comes.
  await page.mouse.move(700,500);await page.mouse.wheel(-650,0);await page.waitForTimeout(300);
  const before={zoom:await zoom(),x:await page.locator('.space-frame.active').evaluate(el=>el.getBoundingClientRect().x)};
  await page.evaluate('scene.pick()');
  await page.waitForTimeout(900); // the board holds still while a double press could be under way
  const card=await page.locator('.ui-frame-card').evaluate(el=>el.getBoundingClientRect());
  assert.ok(card.width>0,'the card came with the pick');
  const after=await page.locator('.space-frame.active').evaluate(el=>el.getBoundingClientRect().x);
  assert.ok(after<before.x,'the board moved aside');
  assert.equal(await zoom(),before.zoom,'at the same zoom');
});

test('with reduced motion nothing slides or fades, and folding ends the same',async()=>{
  const {page}=rig;
  const moving=()=>page.evaluate(()=>['.studio>.library','.studio>.inspector','.ui-views-hl','.ui-slide-thumb'].map(s=>{const el=document.querySelector(s);return el?getComputedStyle(el).transitionDuration.split(',').some(d=>parseFloat(d)>0):null;}));
  await panelOpen();await page.evaluate('scene.pick()');
  assert.deepEqual(await moving(),[true,true,true,true],'with motion on, each part moves, so the check below means something');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.deepEqual(await moving(),[false,false,false,false]);
  await page.locator('[data-action="panels-all"]').click();
  assert.equal(await page.locator('.studio').getAttribute('data-panel'),'folded');
  assert.equal(await page.locator('.studio>.library').evaluate(el=>getComputedStyle(el).visibility),'hidden','folded as with motion');
  await page.locator('[data-action="panels-all"]').click();
  assert.equal(await page.locator('.studio>.library').evaluate(el=>getComputedStyle(el).visibility),'visible');
});

test('the new-version card sits above the request bar on a board',async()=>{
  const {page}=rig;
  const [card,bar]=await page.evaluate(()=>{const layer=document.querySelector<HTMLElement>('.ui-update-layer')!;layer.hidden=false;layer.innerHTML='<div class="ui-card" style="width:320px;height:120px"></div>';
    return [layer.getBoundingClientRect().bottom,document.querySelector('.ui-frame-bottom')!.getBoundingClientRect().top];});
  assert.ok(card<=bar,`the card (${card}) ends above the request bar (${bar})`);
});

test('a double press where the card comes goes to the board: the card takes no pointer as it arrives, and nothing on it is pressed',async()=>{
  const {page}=rig;
  await page.setViewportSize({width:1100,height:800});
  await page.evaluate('scene.board()');
  await page.mouse.move(700,500);await page.mouse.wheel(-300,0);await page.waitForTimeout(300);
  const card=await page.locator('.ui-frame-card').evaluate(el=>{const r=el.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height};});
  // A point on a block of the page that sits where the card's foot (its approval) will be.
  const target=await page.evaluate(c=>{for(let y=Math.min(c.y+c.h,760)-20;y>c.y+60;y-=20)for(let x=c.x+20;x<c.x+c.w-10;x+=20){const b=document.elementFromPoint(x,y)?.closest<HTMLElement>('.space-frame.active [data-block-id]');if(b)return {x,y,id:b.dataset.blockId};}return null;},card);
  assert.ok(target,'a block of the page lies where the card comes: '+JSON.stringify({card,frame:await page.locator('.space-frame.active').evaluate(el=>el.getBoundingClientRect().toJSON())}));
  const before=await page.evaluate('scene.boardJson()');
  await page.evaluate(()=>{(window as unknown as {presses:boolean[]}).presses=[];document.addEventListener('pointerdown',e=>(window as unknown as {presses:boolean[]}).presses.push(!!(e.target as HTMLElement).closest?.('.ui-frame-card')),true);});
  // A person's double press: the second press comes a moment after the first has brought the card in.
  await page.mouse.click(target!.x,target!.y);await page.waitForTimeout(250);await page.mouse.click(target!.x,target!.y,{clickCount:2});
  await page.waitForTimeout(600);
  const presses=await page.evaluate(()=>(window as unknown as {presses:boolean[]}).presses);
  assert.ok(presses.length>=2&&presses.every(p=>!p),'every press went to the board, none to the card: '+JSON.stringify(presses));
  assert.equal(await page.evaluate('scene.approved()'),false,'the approval was not pressed');
  assert.equal(await page.locator('#modal-root .modal').count(),0,'nothing on the card opened a dialog');
  assert.equal(await page.locator('.studio').getAttribute('data-card'),'shown','the card came with the pick');
  assert.equal(await page.locator('.studio').getAttribute('data-card-arriving'),'false','and takes the pointer once it is in');
  void before;
});

test('folded, the panel peeks while the pointer is on its icon and goes when it leaves',async()=>{
  const {page}=rig;
  await panelOpen();await page.keyboard.press('Meta+Backslash');
  assert.equal(await page.locator('.studio').getAttribute('data-panel'),'folded');
  await page.locator('.ui-cluster-fold').hover();
  assert.equal(await page.locator('.studio').evaluate(el=>el.classList.contains('is-peek')),true,'it peeks');
  assert.equal(await page.locator('.studio>.library').evaluate(el=>getComputedStyle(el).visibility),'visible');
  await page.mouse.move(900,700);await page.waitForTimeout(450);
  assert.equal(await page.locator('.studio').evaluate(el=>el.classList.contains('is-peek')),false,'and goes');
});

test('the card lingers a moment after the pick goes, Esc puts it away, and its pin and the panel\'s pin are kept',async()=>{
  const {page}=rig;
  await page.evaluate('scene.pick()');await page.waitForTimeout(500);
  assert.equal(await page.locator('.studio').getAttribute('data-card'),'shown');
  await page.evaluate(()=>(document.activeElement as HTMLElement|null)?.blur());await page.keyboard.press('Escape');
  assert.notEqual(await page.locator('.studio').getAttribute('data-card'),'shown','Esc on the board puts it away');
  await page.waitForFunction(()=>document.querySelector('.studio')?.getAttribute('data-card')==='hidden',undefined,{timeout:3000});
  await page.evaluate('scene.pick()');await page.waitForTimeout(500);
  const empty=await page.evaluate(()=>{const s=document.querySelector('#canvas-scroll')!.getBoundingClientRect();for(let y=s.top+80;y<s.bottom-160;y+=10)for(let x=s.left+420;x<s.right-340;x+=10){const h=document.elementFromPoint(x,y);if(h&&(h.id==='canvas-scroll'||h.id==='space-world'))return {x,y};}return null;});
  assert.ok(empty,'an empty spot on the board');
  await page.mouse.click(empty!.x,empty!.y);
  assert.equal(await page.locator('.studio').getAttribute('data-card'),'leaving','a press on empty board lets it linger: '+JSON.stringify(empty)+' '+await page.evaluate(p=>document.elementFromPoint(p.x,p.y)?.id,empty!));
  await page.waitForTimeout(900);
  assert.equal(await page.locator('.studio').getAttribute('data-card'),'leaving','still lingering just before its second is up');
  await page.waitForFunction(()=>document.querySelector('.studio')?.getAttribute('data-card')==='hidden',undefined,{timeout:3000});
  await page.evaluate('scene.pick()');await page.waitForTimeout(500);
  await page.locator('[data-action="card-pin"]').click();await panelOpen();await page.locator('[data-action="panel-pin"]').click();
  await page.reload();await page.evaluate('scene.board()');
  assert.equal(await page.locator('.studio').getAttribute('data-card-pin'),'true','the card\'s pin is kept');
  assert.equal(await page.locator('.studio').getAttribute('data-card'),'shown','and a pinned card stays with nothing picked');
  assert.equal(await page.locator('.studio').getAttribute('data-panel-pin'),'true','the panel\'s pin is kept');
});

test('the request bar sits between the panel and the card, never under either, at any width',async()=>{
  const {page}=rig;
  await panelOpen();await page.evaluate('scene.pick()');await page.waitForTimeout(500);
  for(const width of [1440,1280,1100]){
    await page.setViewportSize({width,height:800});await page.waitForTimeout(200);
    const [bar,panel,card]=await page.evaluate(()=>['.ui-frame-bottom','.ui-frame-panel','.ui-frame-card'].map(s=>{const r=document.querySelector(s)!.getBoundingClientRect();return {l:r.left,r:r.right};}));
    assert.ok(bar.l>=panel.r,`at ${width} the bar (${bar.l}) starts after the panel (${panel.r})`);
    assert.ok(bar.r<=card.l,`at ${width} the bar (${bar.r}) ends before the card (${card.l})`);
  }
});
