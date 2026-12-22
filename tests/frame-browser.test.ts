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
  assert.deepEqual(await page.locator('.ui-cluster-right .ui-btn:has(.ui-cluster-label)>svg').evaluateAll(all=>all.map(el=>el.getBoundingClientRect().width)),[16,16],'an icon stands for each hidden label');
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

test('the new-version card keeps the lower left corner, beside the panel when that is open',async()=>{
  const {page}=rig;
  await page.evaluate(()=>{const layer=document.querySelector<HTMLElement>('.ui-update-layer')!;layer.hidden=false;layer.innerHTML='<div class="ui-card" style="width:320px;height:120px"></div>';});
  const at=(sel:string)=>page.locator(sel).evaluate(el=>{const r=el.getBoundingClientRect();return {l:r.left,r:r.right,b:r.bottom};});
  await panelOpen();await page.waitForTimeout(250);
  assert.ok((await at('.ui-update-layer')).l>=(await at('.ui-frame-panel')).r,'clear of the panel');
  await page.keyboard.press('Meta+Backslash');await page.waitForTimeout(250);
  const card=await at('.ui-update-layer');assert.ok(card.l<=24&&card.b<=page.viewportSize()!.height,'in the corner');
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
    assert.equal(await page.evaluate('scene.chosen()'),false,'nothing was chosen');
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

test('the board fills the window and nothing spans it: two pieces at the top, the rail, the panel and the card each stand clear of the window and of one another',async()=>{
  const {page}=rig;await panelOpen();await page.evaluate('scene.pick()');await page.waitForTimeout(700);
  const box=(sel:string)=>page.locator(sel).evaluate(el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom};});
  const board=await box('.studio>.workbench');assert.deepEqual([board.left,board.top,board.right-(await page.evaluate(()=>innerWidth)),board.bottom-(await page.evaluate(()=>innerHeight))],[0,0,0,0],'the board reaches every edge');
  const pieces=Object.fromEntries(await Promise.all(['.ui-cluster-left','.ui-cluster-right','.ui-rail-pill','.ui-frame-panel','.ui-frame-card'].map(async s=>[s,await box(s)] as const)));
  for(const [name,r] of Object.entries(pieces)){
    assert.ok(r.left>=12&&r.top>=12&&board.right-r.right>=12&&board.bottom-r.bottom>=12,name+' stands clear of the window: '+JSON.stringify(r));
    for(const [other,o] of Object.entries(pieces))if(other!==name)assert.ok(Math.max(o.left-r.right,r.left-o.right,o.top-r.bottom,r.top-o.bottom)>=8,name+' stands clear of '+other);
  }
  const wide=await page.evaluate(()=>[...document.querySelectorAll('.studio>:not(.workbench)')].filter(el=>el.getBoundingClientRect().width>innerWidth/2).map(el=>el.className));
  assert.deepEqual(wide,[],'no bar lies across the top');
});

test('the pins are in sight without a pointer on them, and a pinned panel and card are docked to the window beside the board',async()=>{
  const {page}=rig;await panelOpen();await page.evaluate('scene.pick()');await page.mouse.move(700,860);await page.waitForTimeout(700);
  for(const pin of ['panel-pin','card-pin'])assert.equal(await page.locator('[data-action="'+pin+'"]').evaluate(el=>getComputedStyle(el).opacity),'1',pin);
  await page.locator('[data-action="panel-pin"]').click();await page.locator('[data-action="card-pin"]').click();await page.waitForTimeout(400);
  const at=await page.evaluate(()=>{const [p,c,b]=['.ui-frame-panel','.ui-frame-card','.studio>.workbench'].map(s=>document.querySelector(s)!.getBoundingClientRect());return {panel:[p.left,p.top,innerHeight-p.bottom],card:[innerWidth-c.right,c.top,innerHeight-c.bottom],clear:b.left>=p.right-1&&b.right<=c.left+1};});
  assert.deepEqual(at,{panel:[0,0,0],card:[0,0,0],clear:true});
  await page.locator('[data-action="panel-pin"]').click();await page.locator('[data-action="card-pin"]').click();
});

for(const language of ['ko','en'] as const)test('pinned, each top piece lies whole inside its own column, in '+language+', from 1024 to 1920, however long the board\'s name is',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');
    await page.evaluate(l=>{localStorage.setItem('aphrodite-ui-language',l);localStorage.setItem('aphrodite-pins-v1',JSON.stringify({panel:true,card:true}));},language);await page.reload();
    await page.evaluate("scene.board('A very long board name that would never fit beside the button and the mark')");await panelOpen(page);await page.keyboard.press('Meta+0');
    for(const held of [false,true])for(const width of [1024,1100,1101,1280,1440,1920]){
      // 보기 전용 and a save that did not land take room beside the name, and the name is still there to press.
      if(held&&width===1024){await page.evaluate("scene.act({action:'view-only'},false)");await page.evaluate(()=>{const s=document.querySelector<HTMLElement>('.ui-cluster-left [data-save-badge]')!;s.dataset.saveBadge='unsaved';s.lastElementChild!.textContent=document.documentElement.lang==='ko'?'저장 안 됨':'Unsaved';});}
      await page.setViewportSize({width,height:800});await page.waitForTimeout(300);
      if(held)assert.deepEqual(await page.evaluate(()=>['.ui-cluster-lock','[data-save-badge="unsaved"]','.ui-cluster-name'].map(s=>document.querySelector('.ui-cluster-left '+s)!.getBoundingClientRect().width>=(s==='.ui-cluster-name'?48:16))),[true,true,true],language+' at '+width);
      const at=await page.evaluate(()=>{const [l,r,p,c]=['.ui-cluster-left','.ui-cluster-right','.ui-frame-panel','.ui-frame-card'].map(s=>document.querySelector(s)!.getBoundingClientRect());
        return {left:[l.left-p.left,p.right-l.right],right:[r.left-c.left,c.right-r.right],out:[...document.querySelectorAll('.ui-cluster button,.ui-cluster a')].filter(el=>{const b=el.getBoundingClientRect(),box=el.closest('.ui-cluster-left')?p:c;return b.width>0&&(b.left<box.left||b.right>box.right);}).map(el=>el.getAttribute('aria-label'))};});
      assert.ok([...at.left,...at.right].every(gap=>gap>=8)&&!at.out.length,language+' at '+width+': '+JSON.stringify(at));
    }
  }finally{await isolated.close();}
});

test('with the panel and the card pinned, a picked page is moved out from under the card as they are pinned and as it is picked, and no further than the rail',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.board()');await page.evaluate("scene.freePages(['One','Two'])");await panelOpen(page);
    const at=(id:string)=>page.evaluate(id=>{const [f,c,r]=['.space-frame[data-page-id="'+id+'"]','.ui-frame-card','.ui-rail'].map(s=>document.querySelector(s)!.getBoundingClientRect());return {cut:Math.round(f.right-c.left),room:Math.round(f.left-r.right),width:Math.round(f.width)};},id);
    await page.locator('.space-frame[data-page-id="free-1"] .frame-name').click();await page.waitForTimeout(800);
    const was=await at('free-1');
    await page.locator('[data-action="panel-pin"]').click();await page.locator('[data-action="card-pin"]').click();await page.waitForTimeout(800);
    const now=await at('free-1');assert.ok(now.cut<=0&&now.room>=0,'pinned around it: '+JSON.stringify(now));assert.equal(now.width,was.width,'the zoom is kept');
    await page.mouse.click(700,840);assert.equal(await page.locator('.is-picked').count(),0);await page.keyboard.press('Shift+Digit1');await page.waitForTimeout(400);
    await page.mouse.move(700,700);await page.mouse.wheel(-260,0);await page.waitForTimeout(300);
    assert.ok((await at('free-1')).cut>0,'the second page is under the card');
    await page.locator('.space-frame[data-page-id="free-1"] .frame-name .ui-frame-no').click();await page.waitForTimeout(800);
    const then=await at('free-1');assert.ok(then.cut<=0&&then.room>=0,'picked beside the pinned card: '+JSON.stringify(then));
    await page.setViewportSize({width:1120,height:900});await page.waitForTimeout(600);
    const less=await at('free-1');assert.ok(less.cut<=0&&less.room>=0,'the window made narrower: '+JSON.stringify(less));
  }finally{await isolated.close();}
});

test('the board moves aside only as far as the card needs, and comes back when it needs less',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.board()');await page.evaluate("scene.freePages(['One','Two'])");await panelOpen(page);
    const at=()=>page.evaluate(()=>{const [f,c,r]=['.space-frame[data-page-id="free-1"]','.ui-frame-card','.ui-rail'].map(s=>document.querySelector(s)!.getBoundingClientRect());return {gap:Math.round(c.left-f.right),room:Math.round(f.left-r.right),x:Number(document.querySelector<HTMLElement>('#app')!.dataset.camera!.split(',')[0])};});
    await page.locator('[data-action="panel-pin"]').click();await page.locator('.space-frame[data-page-id="free-1"] .frame-name').click();await page.waitForTimeout(800);await page.locator('[data-action="card-pin"]').click();await page.waitForTimeout(700);
    const wide=await at();assert.equal(wide.gap,16,'just clear of the card: '+JSON.stringify(wide));
    await page.setViewportSize({width:1120,height:900});await page.waitForTimeout(700);const narrow=await at();assert.ok(narrow.x<wide.x);assert.ok(narrow.gap<=16&&narrow.room>=0,JSON.stringify(narrow));
    await page.setViewportSize({width:1440,height:900});await page.waitForTimeout(700);assert.deepEqual(await at(),wide,'the wider window gives it back');
    await page.mouse.move(700,800);await page.mouse.wheel(120,0);await page.waitForTimeout(300);const own=await at();await page.setViewportSize({width:1500,height:900});await page.waitForTimeout(700);
    assert.equal((await at()).x,own.x,'where the person moved the board, it stays');
  }finally{await isolated.close();}
});

test('whatever the person does with the board ends the board\'s own move at once: it goes where they send it and never jumps',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated,x=()=>page.evaluate(()=>Number(document.querySelector<HTMLElement>('#app')!.dataset.camera!.split(',')[0]));
    // The page's clock is the test's: the board's own move waits its half second, and each act comes inside it on any machine.
    await page.clock.install();
    const acts:Record<string,()=>Promise<unknown>>={
      'a wheel':()=>page.mouse.wheel(12,0),
      'a pinch':async()=>{await page.keyboard.down('Control');await page.mouse.wheel(0,-4);await page.keyboard.up('Control');},
      // A Mac's trackpad pinch comes as gestures, and no key or wheel with them.
      'a trackpad pinch that starts':()=>page.evaluate(()=>{document.querySelector('#canvas-scroll')!.dispatchEvent(new Event('gesturestart',{bubbles:true,cancelable:true}));}),
      'a trackpad pinch that goes on':()=>page.evaluate(()=>{document.querySelector('#canvas-scroll')!.dispatchEvent(Object.assign(new Event('gesturechange',{bubbles:true,cancelable:true}),{scale:1.05,clientX:600,clientY:500}));}),
      'a key':()=>page.keyboard.press('Shift'),
      'a press':async()=>{await page.mouse.down({button:'middle'});await page.mouse.up({button:'middle'});},
      'a press that is held':()=>page.mouse.down({button:'middle'}),
    };
    for(const [name,act] of [['nothing',async()=>{}],...Object.entries(acts)] as [string,()=>Promise<unknown>][]){
      await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.board()');await page.evaluate("scene.freePages(['One','Two'])");await panelOpen(page);
      await page.mouse.move(700,800);await page.mouse.wheel(-250,250);await page.clock.pauseAt(await page.evaluate(()=>Date.now()+1000));await page.locator('.space-frame[data-page-id="free-1"] .frame-name .ui-frame-no').click();await page.mouse.move(700,800);await page.clock.runFor(80);
      await act();const mine=await x();await page.clock.runFor(900);
      if(name==='nothing')assert.ok(await x()<mine,'left alone, the board moves aside');else assert.equal(await x(),mine,name);
      await page.mouse.up({button:'middle'});await page.clock.resume();
    }
  }finally{await isolated.close();}
});

test('the open panel reaches the foot of the board, pinned or not',async()=>{
  const {page}=rig;await panelOpen();await page.waitForTimeout(250);
  const foot=()=>page.locator('.ui-frame-panel').evaluate(el=>innerHeight-el.getBoundingClientRect().bottom);
  assert.equal(await foot(),12);
  await page.locator('[data-action="panel-pin"]').click();await page.waitForTimeout(250);
  assert.equal(await foot(),0);
  await page.locator('[data-action="panel-pin"]').click();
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
