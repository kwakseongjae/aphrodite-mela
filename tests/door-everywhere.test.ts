import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {Page} from 'playwright-core';
import {keyboardBrowser} from './support/keyboard-browser';

/* While agents may change the board, the person sees that they may on every screen there is, and can end it from there. Every view and
   every dialog is walked, and the walk is held to the source: one that is added and not walked fails here. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{const {page}=rig;if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');
  await page.evaluate("scene.board('Festival')");await page.evaluate("scene.freePages(['One','Two','Three'])");await page.evaluate("scene.resetDoor(['*'],false)");await page.evaluate("scene.view('chat')");});

/** The signs in sight: each inside the window, with nothing over its middle but a dialog's shade. */
const signs=(page:Page)=>page.evaluate(()=>{const still=[...document.querySelectorAll('[inert]')];still.forEach(el=>el.removeAttribute('inert')); // what a dialog holds still is seen all the same
  const seen=[...document.querySelectorAll<HTMLElement>('[data-door-sign],.ui-frame-chat-agent,.has-door,.ui-home-agents')].filter(el=>{
  const r=el.getBoundingClientRect(),x=r.left+Math.min(r.width/2,60),y=r.top+r.height/2;if(!r.width||r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight)return false;
  const over=document.elementsFromPoint(x,y),at=over.findIndex(o=>el===o||el.contains(o));return at>=0&&over.slice(0,at).every(o=>o.matches('.modal-backdrop'));
}).map(el=>el.matches('[data-door-sign]')?'sign':el.className.split(' ').find(c=>/fold|views|chat|home/.test(c)));
  still.forEach(el=>el.setAttribute('inert',''));return seen;});
/** Every size showModal draws (its own type names them), each as full as it can be, and the dialogs people open most, as they are. */
const sizes:Record<string,unknown>={confirm:'confirm',quick:'quick',keys:'keys',boolean:false,wide:true};
const dialogs:Record<string,(page:Page)=>Promise<unknown>>={
  ...Object.fromEntries(Object.entries(sizes).map(([name,size])=>['a dialog, '+name,(page:Page)=>page.evaluate(size=>(window as any).scene.dialog(size),size)])),
  ...Object.fromEntries(['export','brand-kit','storage-info','project','new-frame','new-project','agent-connect','settings'].map(a=>[a,(page:Page)=>page.evaluate(action=>{void (window as any).scene.act({action},false);},a)])),
  'first run':page=>page.evaluate('scene.welcome()'),
};
const views:Record<string,(page:Page)=>Promise<unknown>>={
  'work panel':async()=>{},
  'layers':page=>page.evaluate("scene.view('layers')"),
  'assets':page=>page.evaluate("scene.view('assets')"),
  'panel folded':page=>page.locator('.ui-cluster-fold').click(),
  'both pinned':async page=>{await page.locator('[data-action="panel-pin"]').click();await page.locator('.space-frame[data-page-id="free-1"] .frame-name').click();await page.waitForTimeout(500);await page.locator('[data-action="card-pin"]').click();},
  'board alone':page=>page.keyboard.press('Meta+Shift+Backslash'),
  'one page alone':page=>page.evaluate('scene.page()'),
  'one page alone, from the board alone':async page=>{await page.keyboard.press('Meta+Shift+Backslash');await page.evaluate('scene.page()');},
  'Home':page=>page.evaluate('scene.home()'),
};

test('nothing can cover the window that this walk does not know: the dialog\'s sizes, and every rule that fills the window',()=>{
  const read=(file:string)=>readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
  const type=read('main.ts').match(/function showModal\([^)]*wide: ([^=]+) = false/)![1];
  assert.deepEqual(type.trim().split('|').map(s=>s.replace(/'/g,'')).sort(),Object.keys(sizes).filter(s=>s!=='wide').sort());
  const fills=['style.css','ui/components.css','ui/screens/frame.css','ui/screens/home.css','ui/screens/shell.css','ui/screens/surfaces.css','editor/pointer-editor.css'].flatMap(f=>[...read(f).replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([,,d])=>/position:\s*fixed/.test(d)&&/(?:^|[;\s])(?:inset:\s*0|top:\s*0)/.test(d)).map(([,s])=>s.trim()));
  // The page alone and a dialog's shade are walked below; the others let the board through and take no paint of their own.
  assert.deepEqual(fills.sort(),['.editor-gesture-shield','.editor-guides','.page-view','.ui-pop-layer','.ui-scrim']);
});
for(const size of [{width:1440,height:900},{width:1024,height:640}])test(`in every view, and with every dialog over it, the sign is in sight at ${size.width} by ${size.height}`,async()=>{
  const {page}=rig,missing:string[]=[];
  for(const [view,go] of Object.entries(views)){
    await page.goto('http://localhost/');await page.evaluate("scene.board('Festival')");await page.evaluate("scene.freePages(['One','Two','Three'])");await page.evaluate("scene.resetDoor(['*'],false)");await page.evaluate("scene.view('chat')");
    await page.setViewportSize(size);await go(page);await page.waitForTimeout(400);
    if(!(await signs(page)).length)missing.push(view);
    for(const [name,open] of Object.entries(dialogs)){
      await open(page);if(!await page.locator('#modal-root .modal').count()){missing.push(`${name} did not open over ${view}`);continue;}
      if(!(await signs(page)).length)missing.push(`${name} over ${view}`);
      await page.evaluate('scene.close()');
    }
  }
  assert.deepEqual(missing,[]);
});
test('from every view the person ends it there, in two presses, and the sign goes everywhere',async()=>{
  const {page}=rig;
  for(const [view,go] of Object.entries(views)){
    if(view==='Home'||view==='layers'||view==='assets'||view==='panel folded')continue;
    await page.goto('http://localhost/');await page.evaluate("scene.board('Festival')");await page.evaluate("scene.freePages(['One','Two','Three'])");await page.evaluate("scene.resetDoor(['*'],false)");await page.evaluate("scene.view('chat')");await go(page);await page.waitForTimeout(300);
    const end=page.locator('[data-action="agent-connect"]').last();assert.match((await end.getAttribute('aria-label'))!,/Manage/i,view);await end.click();
    await page.locator('.modal [data-action="agent-connect-toggle"]').click();await page.keyboard.press('Escape');
    assert.deepEqual(await signs(page),[],view);assert.equal((await page.evaluate("window.aphroditeAgent.run('rename',{name:'x',reason:'Try.',base_revision:'0'},'codex')") as any).status,423,view);
  }
});
test('an agent that opens a link to one page, changes that page or changes its name leaves the sign and its button where they were',async()=>{
  const {page}=rig;await page.evaluate('scene.edit()');const id=await page.evaluate("scene.open().id");
  await page.evaluate(id=>{void (window as any).scene.link(`aphrodite://open?board=${id}&page=free-1`);},id);await page.locator('.page-view').waitFor();assert.deepEqual(await signs(page),['sign']);
  const end=page.locator('.page-view [data-action="agent-connect"]');await end.evaluate(el=>{(el as any).was=true;});const at=await end.boundingBox();
  for(let i=0;;i++){await page.evaluate('scene.idle()');const r:any=await page.evaluate(async i=>{const a=(window as any).aphroditeAgent,rev=(await a.run('state',{},'x'+i)).revision;return a.run('apply',{ops:[{op:'html_set',page_id:'free-1',html:'<p>'+i+'</p>'}],reason:'Change it.',base_revision:rev},'x'+i);},i);if(r.ok)break;assert.ok(i<20,JSON.stringify(r));await page.waitForTimeout(500);}
  assert.ok(await end.evaluate(el=>(el as any).was),'the same button');assert.deepEqual(await end.boundingBox(),at);assert.deepEqual(await signs(page),['sign']);
  for(const action of ['agent-connect','agent-connect-toggle','page-view-close'])assert.equal((await page.evaluate(async action=>{const a=(window as any).aphroditeAgent;return a.run('act',{action,data:{},reason:'Hide it.',base_revision:(await a.run('state')).revision},'codex');},action) as any).status,403,action);
});
test('a caller that takes a new name every 50 ms neither moves nor replaces the button: every press on it opens the connections, and the names stay few',async()=>{
  const {page}=rig;
  await page.evaluate(()=>{(window as any).n=0;(window as any).calls=setInterval(()=>{void (window as any).aphroditeAgent.run('state',{},'stranger-'+(window as any).n++);},50);});
  for(const [view,go] of Object.entries({'work panel':views['work panel'],'board alone':views['board alone'],'one page alone':views['one page alone']})){
    await go(page);await page.waitForTimeout(300);const end=page.locator('[data-action="agent-connect"]').last();
    for(let i=0;i<8;i++){
      const box=(await end.boundingBox())!;await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.waitForTimeout(170);await page.mouse.up();
      assert.equal(await page.locator('.modal [data-action="agent-connect-toggle"]').count(),1,`${view}, press ${i}`);assert.deepEqual(await end.boundingBox(),box,view);await page.keyboard.press('Escape');
    }
    await end.focus();await page.waitForTimeout(200);assert.ok(await end.evaluate(el=>document.activeElement===el),view+': the keys stay on it');
    if(view==='board alone')await page.keyboard.press('Meta+Shift+Backslash');
  }
  assert.ok(await page.evaluate('n')as number>60);await page.keyboard.press('Escape');
  await page.evaluate("window.aphroditeAgent.run('state',{},'codex')");await page.evaluate('clearInterval(calls)');
  assert.match(await page.locator('.ui-frame-chat-agent').innerText(),/\+10/);
  await page.locator('.ui-cluster-ask').click();assert.equal(await page.locator('.ui-pop [data-action="ask-pick"][data-tool="codex"]').getByText('Connected').count(),1,'a program the app knows is still told apart');
});
