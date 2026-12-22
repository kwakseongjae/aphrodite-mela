import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N4: the frame in a real browser: the narrow window (0.3-N3d 다11), the card moving the board aside, reduced motion, and the notice slot. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());await rig.page.emulateMedia({reducedMotion:'no-preference'});await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');await rig.page.evaluate('scene.board()');});
const width=(sel:string)=>rig.page.locator(sel).evaluate(el=>el.getBoundingClientRect().width);
const zoom=()=>rig.page.locator('.ui-cluster-zoom').innerText();
const panelOpen=async(page=rig.page)=>{if(await page.locator('.studio').getAttribute('data-panel')!=='open')await page.locator('[data-action="panels-all"]').click();};

test('in a narrow window the top actions keep only their icons, the panel and the card narrow, and the zoom stays',async()=>{
  const {page}=rig;
  await panelOpen();
  const wide={panel:await width('.ui-frame-panel'),zoom:await zoom()};
  assert.equal(await page.locator('.ui-cluster-right .ui-cluster-label').first().evaluate(el=>getComputedStyle(el).display!=='none'),true);
  await page.setViewportSize({width:1100,height:800});
  assert.equal(await page.locator('.ui-cluster-right .ui-cluster-label').first().evaluate(el=>getComputedStyle(el).display),'none','Preview and Export keep their icons');
  assert.ok(await width('.ui-frame-panel')<wide.panel,'the panel narrows');
  assert.equal(await zoom(),wide.zoom,'the board keeps its zoom');
  for(const sel of ['[data-action="page-view"]','[data-action="export"]'])assert.match(await page.locator('.ui-cluster-right '+sel).getAttribute('aria-label')??await page.locator('.ui-cluster-right '+sel).innerText(),/\S/,'and still have a name');
});

test('a fit fills the window, and a pick the card would cover is moved out from under it, at the same zoom',async()=>{
  {const {page}=rig;await page.setViewportSize({width:1440,height:900});await page.evaluate('scene.board()');await page.evaluate(()=>(document.activeElement as HTMLElement|null)?.blur());await page.keyboard.press('Shift+Digit1');await page.waitForTimeout(300);
    // Lead 12/01: no room is kept for a card that is not there; the pages reach toward the window's right edge.
    const right=await page.evaluate(()=>Math.max(...[...document.querySelectorAll('.space-frame')].map(f=>f.getBoundingClientRect().right))),card=await page.locator('.ui-frame-card').evaluate(el=>el.getBoundingClientRect().left);
    assert.ok(right>card,`after a fit the pages (${right}) use the room where a card would come (${card})`);}
  const {page}=rig;
  await page.setViewportSize({width:1100,height:800});
  await page.evaluate('scene.board()');
  await page.mouse.move(700,500);await page.mouse.wheel(-650,0);await page.waitForTimeout(300);
  const before={zoom:await zoom(),x:await page.locator('.space-frame.active').evaluate(el=>el.getBoundingClientRect().x)};
  await page.evaluate('scene.pick()');
  await page.waitForTimeout(900); // the board holds still while a double press could be under way
  const card=await page.locator('.ui-frame-card').evaluate(el=>el.getBoundingClientRect());
  assert.ok(card.width>0,'the card came with the pick');
  const after=await page.locator('.space-frame.active').evaluate(el=>el.getBoundingClientRect().x);
  assert.ok(after<before.x,'the board moved aside');
  const picked=await page.locator('.space-frame.active [data-block-id]').first().evaluate(el=>el.getBoundingClientRect());
  assert.ok(picked.left+picked.width/2<card.left,'what was picked is no longer under the card');
  assert.equal(await zoom(),before.zoom,'at the same zoom');
});
test('with reduced motion nothing slides or fades, and folding ends the same',async()=>{
  const {page}=rig;
  const moving=()=>page.evaluate(()=>['.studio>.library','.studio>.inspector','.ui-views-hl','.ui-slide-thumb'].map(s=>{const el=document.querySelector(s);return el?getComputedStyle(el).transitionDuration.split(',').some(d=>parseFloat(d)>0):null;}));
  await panelOpen();await page.evaluate('scene.pick()');
  assert.deepEqual(await moving(),[true,true,true,true],'with motion on, each part moves, so the check below means something');
  await page.mouse.move(900,700);
  await page.waitForFunction(()=>!document.querySelector('.studio')!.classList.contains('is-peek'));
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.deepEqual(await moving(),[false,false,false,false]);
  await page.keyboard.press('Meta+Backslash');
  assert.equal(await page.locator('.studio').getAttribute('data-panel'),'folded');
  assert.equal(await page.locator('.studio>.library').evaluate(el=>getComputedStyle(el).visibility),'hidden','folded as with motion');
  await page.locator('[data-action="panels-all"]').click();
  assert.equal(await page.locator('.studio>.library').evaluate(el=>getComputedStyle(el).visibility),'visible');
  assert.equal(await page.locator('#app').getAttribute('data-panel-visible'),'true');
});

test('the new-version card sits above the request bar on a board',async()=>{
  const {page}=rig;
  const [card,bar]=await page.evaluate(()=>{const layer=document.querySelector<HTMLElement>('.ui-update-layer')!;layer.hidden=false;layer.innerHTML='<div class="ui-card" style="width:320px;height:120px"></div>';
    return [layer.getBoundingClientRect().bottom,document.querySelector('.ui-frame-bottom')!.getBoundingClientRect().top];});
  assert.ok(card<=bar,`the card (${card}) ends above the request bar (${bar})`);
});

test('a double press where the card comes goes to the board: the card takes no pointer as it arrives, and nothing on it is pressed',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;
    await page.clock.pauseAt(new Date('2026-01-01T00:00:00Z'));
    await page.setViewportSize({width:1100,height:800});
    await page.goto('http://localhost/');
    await page.evaluate('scene.board()');
    await page.evaluate('scene.mark()');
    const added=await page.evaluate(async()=>{const rev=(await (window as any).aphroditeAgent.run('state')).revision;return (window as any).aphroditeAgent.run('apply',{ops:[{op:'html_page',name:'Article',html:'<p>Hello</p>'}],reason:'Add a page to open',base_revision:rev},'astra');});
    assert.ok(added.ok,JSON.stringify(added));
    const shield=page.locator('[data-board-shield]').last();
    const id=await shield.getAttribute('data-id');assert.ok(id);
    assert.notEqual(await page.locator('#app').getAttribute('data-frame'),id);
    const target=await page.evaluate(id=>(window as any).scene.placeUnderCard(id),id);
    assert.equal(await page.evaluate(p=>(document.elementFromPoint(p.x,p.y) as HTMLElement).dataset.boardShield,target),id);
    await page.evaluate(()=>{(window as unknown as {presses:boolean[]}).presses=[];document.addEventListener('pointerdown',e=>(window as unknown as {presses:boolean[]}).presses.push(!!(e.target as HTMLElement).closest?.('.ui-frame-card')),true);});
    // A slow double press: the second press comes just before the card takes the pointer, so a shorter guard fails here. The page's
    // clock counts that moment, so a slow machine cannot turn it into a press after the double press was over.
    await page.mouse.click(target.x,target.y);
    assert.equal(await page.locator('#app').getAttribute('data-frame'),id,'the first press switched pages and rendered');
    assert.equal(await page.locator('.studio').getAttribute('data-card-arriving'),'true');
    const before=await page.evaluate('scene.boardJson()');
    await page.clock.runFor(400);
    // The slide-in keeps the browser's own time: the second press waits until the card is over the spot, or there would be nothing to miss.
    await page.waitForFunction(p=>{const card=document.querySelector('.ui-frame-card')!,r=card.getBoundingClientRect();return !card.getAnimations().length&&getComputedStyle(card).visibility==='visible'&&p.x>r.left&&p.x<r.right&&p.y>r.top&&p.y<r.bottom;},target);
    await page.mouse.click(target!.x,target!.y,{clickCount:2});
    await page.clock.runFor(600);
    const presses=await page.evaluate(()=>(window as unknown as {presses:boolean[]}).presses);
    assert.ok(presses.length>=2&&presses.every(p=>!p),'every press went to the board, none to the card: '+JSON.stringify(presses));
    assert.equal(await page.evaluate('scene.approved()'),false,'the approval was not pressed');
    assert.equal(await page.locator('#modal-root .modal').count(),0,'nothing on the card opened a dialog');
    assert.equal(await page.locator('.studio').getAttribute('data-card'),'shown','the card came with the pick');
    assert.equal(await page.locator('.studio').getAttribute('data-card-arriving'),'false','and takes the pointer once it is in');
    assert.equal(await page.evaluate('scene.boardJson()'),before,'the second press changes no board content, layout, history or approval');
  }finally{await isolated.close();}
});

test('folded, the panel peeks while the pointer is on its icon and goes when it leaves',async()=>{
  const {page}=rig;
  await panelOpen();await page.keyboard.press('Meta+Backslash');
  assert.equal(await page.locator('.studio').getAttribute('data-panel'),'folded');
  await page.locator('.ui-cluster-fold').hover();
  assert.equal(await page.locator('.studio').evaluate(el=>el.classList.contains('is-peek')),true,'it peeks');
  const state=await page.evaluate(()=>(window as any).aphroditeAgent.run('state',{}));
  assert.equal(state.state.panelVisible,'true');assert.ok(state.state.panelView);
  assert.equal(state.state.panelLeft,'open');
  assert.equal(await page.locator('.studio>.library').evaluate(el=>getComputedStyle(el).visibility),'visible');
  await page.mouse.move(900,700);await page.waitForTimeout(450);
  assert.equal(await page.locator('.studio').evaluate(el=>el.classList.contains('is-peek')),false,'and goes');
  assert.equal(await page.locator('#app').getAttribute('data-panel-visible'),'false');
});

test('the card lingers a moment after the pick goes, Esc puts it away, and its pin and the panel\'s pin are kept',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;
    await page.clock.pauseAt(new Date('2026-01-01T00:00:00Z'));
    await page.setViewportSize({width:1440,height:900});
    await page.goto('http://localhost/');
    await page.evaluate('scene.board()');
    await page.evaluate('scene.pick()');await page.clock.runFor(500);
    assert.equal(await page.locator('.studio').getAttribute('data-card'),'shown');
    await page.evaluate(()=>(document.activeElement as HTMLElement|null)?.blur());await page.keyboard.press('Escape');
    assert.equal(await page.locator('.studio').getAttribute('data-card'),'hidden','Esc on the board puts it away');
    await page.evaluate('scene.pick()');await page.clock.runFor(500);
    const empty=await page.evaluate(()=>{const s=document.querySelector('#canvas-scroll')!.getBoundingClientRect();for(let y=s.top+80;y<s.bottom-160;y+=10)for(let x=s.left+420;x<s.right-340;x+=10){const h=document.elementFromPoint(x,y);if(h&&(h.id==='canvas-scroll'||h.id==='space-world'))return {x,y};}return null;});
    assert.ok(empty,'an empty spot on the board');
    await page.mouse.click(empty!.x,empty!.y);
    assert.equal(await page.locator('.studio').getAttribute('data-card'),'leaving','a press on empty board lets it linger: '+JSON.stringify(empty)+' '+await page.evaluate(p=>document.elementFromPoint(p.x,p.y)?.id,empty!));
    await page.clock.runFor(950);
    assert.equal(await page.locator('.studio').getAttribute('data-card'),'leaving','still lingering just before its second is up');
    await page.clock.runFor(50);
    assert.equal(await page.locator('.studio').getAttribute('data-card'),'hidden','gone once its second is up');
    await page.evaluate('scene.pick()');await page.clock.runFor(500);
    await page.locator('[data-action="card-pin"]').click();await panelOpen(page);await page.locator('[data-action="panel-pin"]').click();
    await page.reload();await page.evaluate('scene.board()');
    assert.equal(await page.locator('.studio').getAttribute('data-card-pin'),'true','the card\'s pin is kept');
    assert.equal(await page.locator('.studio').getAttribute('data-card'),'shown','and a pinned card stays with nothing picked');
    assert.equal(await page.locator('.studio').getAttribute('data-panel-pin'),'true','the panel\'s pin is kept');
  }finally{await isolated.close();}
});

test('with the panel open the request bar docks under it in its column; folded, it floats clear of the card, at any width',async()=>{
  const {page}=rig;
  await panelOpen();await page.evaluate('scene.pick()');await page.waitForTimeout(500);
  const rects=()=>page.evaluate(()=>['.ui-frame-bottom','.ui-frame-panel','.ui-frame-card','.ui-rail'].map(s=>{const r=document.querySelector(s)!.getBoundingClientRect();return {l:r.left,r:r.right,t:r.top,b:r.bottom};}));
  for(const width of [1440,1280,1100]){
    await page.setViewportSize({width,height:800});await page.waitForTimeout(250);
    const [bar,panel]=await rects();
    assert.ok(Math.abs(bar.l-panel.l)<=1&&Math.abs(bar.r-panel.r)<=1,`at ${width} the bar (${bar.l}–${bar.r}) is the panel's width (${panel.l}–${panel.r})`);
    assert.ok(bar.t>=panel.b,`at ${width} the bar (${bar.t}) is under the panel (${panel.b})`);
    assert.ok(bar.b<=800,'and inside the window');
  }
  await page.keyboard.press('Meta+Backslash');await page.waitForTimeout(250);
  for(const width of [1440,1280,1100]){
    await page.setViewportSize({width,height:800});await page.waitForTimeout(250);
    const [bar,,card,rail]=await rects();
    assert.ok(bar.l>=rail.r&&bar.r<=card.l,`folded at ${width}, the bar (${bar.l}–${bar.r}) floats between the rail (${rail.r}) and the card (${card.l})`);
  }
});

test('no screen asks for an approval: not the card, not 빠른 실행, not the export dialog',async()=>{
  const {page}=rig,asks=()=>page.locator('[data-action^="approv"],.review-card').count(),says=/승인|이 방향으로|approv/i;
  await page.evaluate('scene.pick()');await page.waitForTimeout(600);
  assert.equal(await page.locator('.studio').getAttribute('data-card'),'shown');
  assert.equal(await asks(),0,'the card');assert.doesNotMatch(await page.locator('.studio').innerText(),says);
  await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();
  assert.equal(await asks(),0,'빠른 실행');assert.doesNotMatch(await page.locator('.ui-quick').innerText(),says);
  await page.keyboard.press('Escape');
  await page.locator('.ui-cluster-right [data-action="export"]').click();
  assert.equal(await asks(),0,'export');assert.doesNotMatch(await page.locator('.ui-modal').innerText(),says);
  await page.keyboard.press('Escape');
});

test('a second page picked beside the open card is moved clear too',async()=>{
  const {page}=rig;await page.evaluate('scene.mark()');
  const ans=await page.evaluate(async()=>{const rev=(await (window as any).aphroditeAgent.run('state')).revision;return (window as any).aphroditeAgent.run('apply',{ops:[{op:'html_page',name:'Second',html:'<p>Second</p>'}],reason:'Show another page',base_revision:rev},'astra');});
  assert.ok(ans.ok,JSON.stringify(ans));await page.evaluate('scene.pick()');
  await page.waitForTimeout(500);
  const id=await page.locator('[data-board-shield]').last().getAttribute('data-id');
  const point=await page.evaluate(id=>(window as any).scene.placeUnderCard(id,true),id);
  const covered=()=>page.evaluate(id=>{
    const r=document.querySelector('[data-board-shield="'+id+'"]')!.getBoundingClientRect();
    return r.left+r.width/2>=document.querySelector('.ui-frame-card')!.getBoundingClientRect().left;
  },id);
  assert.ok(await covered());await page.mouse.click(point.x,point.y);
  assert.equal(await page.locator('#app').getAttribute('data-frame'),id);
  await page.waitForTimeout(650);assert.equal(await covered(),false);
});

test('Layers keeps its page rows at 650px and frame state follows each visible surface',async()=>{
  const {page}=rig;
  await page.evaluate('scene.board()');
  await page.setViewportSize({width:650,height:800});
  await page.locator('[data-view="layers"][data-action]').click();
  assert.ok(await page.locator('.pages-list .page-row').first().isVisible(),'the count has a visible row');
  await page.setViewportSize({width:1200,height:800});
  await page.keyboard.press('Meta+Shift+Backslash');
  const state=await page.evaluate(()=>(window as any).aphroditeAgent.run('state',{}));
  assert.equal(state.state.panel,'bare');assert.equal(state.state.card,'hidden');
});

test('an agent page switch moves the covered pick without sending a delayed scroll event',async()=>{
  const {page}=rig;await page.evaluate('scene.mark()');
  const result=await page.evaluate(async()=>{const rev=(await (window as any).aphroditeAgent.run('state')).revision;return (window as any).aphroditeAgent.run('apply',{ops:[{op:'html_page',name:'A',html:'<p>A</p>'}],reason:'Add a page',base_revision:rev},'astra');});
  assert.ok(result.ok,JSON.stringify(result));
  const id=result.created_pages[0].page_id;
  await page.evaluate(id=>(window as any).scene.placeUnderCard(id),id);
  const was=await page.locator('#app').getAttribute('data-camera');
  await page.evaluate(()=>{document.addEventListener('scroll',e=>{if(!e.isTrusted)document.body.dataset.synthetic='yes';},true);});
  const got=await page.evaluate(async id=>{const rev=(await (window as any).aphroditeAgent.run('state')).revision;return (window as any).aphroditeAgent.run('act',{action:'page',data:{id},reason:'Show page A',base_revision:rev},'astra');},id);
  assert.ok(got.ok,JSON.stringify(got));
  await page.waitForFunction(w=>document.querySelector('#app')?.getAttribute('data-camera')!==w,was);
  assert.equal(await page.locator('body').getAttribute('data-synthetic'),null);
});

test('the save trouble mark can be pressed on each board surface, and beside the connection mark on Home',async()=>{
  const {page}=rig;
  await page.evaluate('scene.mark()');await page.evaluate('scene.disk()');await page.evaluate('scene.edit()');
  await page.waitForFunction(()=>typeof (window as any).failWrite==='function');
  await page.evaluate("failWrite(new Error('disk full'))");
  await page.locator('#modal-root .modal').waitFor();await page.keyboard.press('Escape');
  async function reachable(scope:string,targets=['[data-action="notice-open"]']){
    for(const target of targets){
      const control=page.locator(scope+' '+target);
      assert.equal(await control.count(),1,scope+' '+target);
      assert.ok(await control.evaluate(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),scope+' '+target);
    }
  }
  await reachable('.studio');
  await page.keyboard.press('Meta+Backslash');await reachable('.studio');
  await page.evaluate('scene.page()');await reachable('.page-view');
  await page.locator('.page-view [data-action="page-view-close"]').click();
  await page.evaluate('scene.home()');await reachable('#app',['[data-action="notice-open"]','[data-pop="connection"]']);
});

test('P sees the page on its own whatever kind it is, a mobile page at its own width, and Esc goes back to the board',async()=>{
  const {page}=rig;
  await page.evaluate('scene.sample()');
  await page.keyboard.press('p');
  await page.locator('.page-view-frame').waitFor();
  assert.equal(Math.round(await width('.page-view-frame')),1440,'a desktop page fills the window');
  assert.equal(await page.locator('#modal-root .modal').count(),0,'no second kind of preview');
  await page.keyboard.press('Escape');assert.equal(await page.locator('.page-view').count(),0);
  await page.locator('.space-frame:not(.active) .frame-name').click();
  await page.locator('.ui-cluster-right [data-action="page-view"]').click();
  assert.equal(Math.round(await width('.page-view-frame')),390,'a mobile page keeps its width');
  await page.keyboard.press('Escape');
  await page.evaluate("scene.item('html')");await page.evaluate(()=>(document.activeElement as HTMLElement|null)?.blur());
  await page.keyboard.press('p');await page.locator('iframe.page-view-frame').waitFor();
  await page.keyboard.press('Escape');
});

test('an empty conversation is folded until an agent connects or has worked here, the person can unfold it, and a folded panel stays folded',async()=>{
  const {page}=rig,panel=()=>page.locator('.studio').getAttribute('data-panel');
  await page.evaluate('scene.sample()');await page.evaluate('scene.home()');
  const open=async()=>{await page.locator('[data-action="hub-open"]').first().click();await page.locator('.studio').waitFor();};
  await open();
  assert.equal(await panel(),'folded','no agent has been here');
  assert.equal(await page.locator('#app').getAttribute('data-panel'),'folded');
  await page.locator('[data-action="panels-all"]').click();
  assert.equal(await panel(),'open','the person unfolds it');assert.ok(await page.locator('.ui-frame-chat-none').isVisible());
  await page.keyboard.press('Meta+Backslash');assert.equal(await panel(),'folded');
  await page.keyboard.press('Meta+Backslash');assert.equal(await panel(),'open');
  await page.evaluate('scene.home()');await open();
  assert.equal(await panel(),'folded','the next board starts folded again');
  await page.evaluate('scene.mark()');
  assert.equal(await panel(),'open','it unfolds as an agent is let in');
  assert.ok((await page.evaluate<{ok?:boolean}>('scene.titleEdit("Set by the agent")')).ok);
  await page.evaluate("scene.resetDoor([])");
  assert.equal(await panel(),'open');assert.match(await page.locator('.ui-frame-chat-list').innerText(),/Set the block title/,'and what the agent did stays readable');
  await page.locator('#view-layers').click();
  await page.evaluate('scene.home()');await open();
  assert.equal(await panel(),'open','another view the person keeps open stays open');
});

test('새 페이지 makes an empty html page of the chosen width that says an agent fills it, and the sentence goes once one has',async()=>{
  const {page}=rig,shown=async()=>JSON.parse(await page.evaluate<string>('scene.boardJson()'));
  await page.evaluate('scene.board("Empty")');await page.evaluate('scene.mark()');
  await page.locator('.ui-rail [data-pop="rail-new"]').click();await page.locator('.ui-pop [data-preset="mobile"]').click();
  let board=await shown();const made=board.pages.find((p:any)=>p.id===board.activePageId);
  assert.equal(made.kind,'html');assert.equal(made.html,'','the sentence is the board\'s, not the page\'s');assert.deepEqual(made.blocks,[]);
  assert.equal(await page.locator('.space-frame.active').evaluate(el=>(el as HTMLElement).style.width),'390px');
  assert.match(await page.locator('.space-frame.active .ui-board-blank').innerText(),/^[^.]+[.]$/,'one sentence');
  await page.keyboard.press('p');assert.ok(await page.locator('.page-view .ui-board-blank').isVisible());await page.keyboard.press('Escape');
  await page.locator('.ui-rail [data-pop="rail-new"]').click();await page.locator('.ui-pop [data-action="new-frame"]').click();
  assert.equal(await page.locator('#frame-form [name="width"]').isVisible(),false,'a width is asked only for a custom size');
  await page.locator('#frame-form [name="name"]').fill('Second');await page.keyboard.press('Enter');
  board=await shown();assert.equal(board.pages.find((p:any)=>p.name==='Second').kind,'html');
  const got=await page.evaluate(async id=>{const agent=(window as any).aphroditeAgent;return agent.run('apply',{ops:[{op:'html_set',page_id:id,html:'<h1>Hello</h1>'}],reason:'Fill the page',base_revision:(await agent.run('state')).revision},'claude-code');},made.id);
  assert.ok(got.ok,JSON.stringify(got));
  await page.locator(`iframe[data-frame-page="${made.id}"]`).waitFor({state:'attached'});
  assert.equal(await page.locator(`.space-frame[data-page-id="${made.id}"] .ui-board-blank`).count(),0);
});
