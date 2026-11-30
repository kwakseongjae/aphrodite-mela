import {resolve} from 'node:path';
import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {commands} from '../src/agent/commands.mjs';
import {heldRow} from '../src/workspace/view-only';
import {words} from '../src/ui/words';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N4: 보기 전용 holds back the person's own edits, never an agent's, and is never an approval (plan §20.4 rule 3; lead 11/30). */
test('every edit row but going to another page is held back; nothing else is',()=>{
  for(const row of commands)assert.equal(heldRow(row),row.id==='outside.shelf'||row.grade==='edit'&&row.id!=='edit.page-switch',row.id);
  assert.ok(!commands.some(r=>r.grade==='human'&&heldRow(r)),'approving is not an edit it holds');
  assert.equal(commands.find(r=>r.id==='chrome.view-only')?.author,'person-only','only the person switches it');
});
test('it is kept per board and says whose edits it stops in one sentence',()=>{
  assert.match(words['lock.says'].ko,/내 손으로는.*에이전트의 편집은 연결 설정/);
  assert.match(words['lock.says'].en,/Your own hands.*agent's edits follow its connection setting/);
});

let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');await rig.page.evaluate(()=>{localStorage.clear();localStorage.setItem('aphrodite-ui-language','ko');});await rig.page.goto('http://localhost/');await rig.page.locator('[data-action="welcome-sample"]').click();await rig.page.locator('.space-frame.active').waitFor();await rig.page.evaluate('scene.board()');});
const quick=async(text:string)=>{const {page}=rig;await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();await page.keyboard.type(text);
  await page.waitForFunction(t=>document.querySelector('#command-list .is-active')?.textContent?.includes(t),text);await page.keyboard.press('Enter');};
const board=()=>rig.page.evaluate('scene.boardJson()') as Promise<string>;

test('switched on from Quick actions, it shows with its sentence, holds the person\'s edits, and lets them move between pages',async()=>{
  const {page}=rig;
  await quick('보기 전용');
  assert.equal(await page.locator('#app').getAttribute('data-view-only'),'true');
  const mark=page.locator('.view-only-mark');
  assert.ok(await mark.isVisible(),'it is shown while on');
  assert.match(await mark.getAttribute('data-tip')??'',/에이전트의 편집은 연결 설정을 따라요|agent's edits follow/);
  const was=await board();
  await quick('페이지를 한 줄로 정리');
  assert.equal(await board(),was,'tidying is held back');
  assert.match(await page.locator('#toast').innerText(),/보기 전용이라 고치지 않았어요|View only is on, so nothing was changed/);
  if(await page.locator('.studio').getAttribute('data-panel')==='folded')await page.locator('.ui-cluster-fold').click();
  await page.locator('#view-layers').click();
  await page.locator('.layer[data-action="select"]').first().click();
  const field=page.locator('.inspector textarea[data-field="title"]');
  assert.equal(await field.count(),1);{await field.fill('Changed by hand');await field.blur();await page.waitForTimeout(100);assert.equal(await board(),was,'typing is held back');}
  await page.locator('#view-layers').click();
  const other=await page.evaluate(()=>[...document.querySelectorAll<HTMLElement>('.page-row [data-action="page"]')].map(b=>b.dataset.id).find(id=>id!==document.querySelector('#app')!.getAttribute('data-frame')));
  await page.locator(`.page-row [data-action="page"][data-id="${other}"]`).click();
  assert.equal(await page.locator('#app').getAttribute('data-frame'),other,'going to another page still works');
  // The mark opens the board's menu, where the same row switches it off.
  await mark.click();await page.locator('.ui-pop [data-action="view-only"]').click();
  assert.equal(await page.locator('#app').getAttribute('data-view-only'),'false');
  const unlocked=await board();
  await quick('페이지 복제');
  assert.notEqual(await board(),unlocked,'with it off, the person edits again');
});

test('an agent allowed to edit still edits while it is on, and approving is untouched by it',async()=>{
  const {page}=rig;
  await quick('보기 전용');
  await page.evaluate('scene.mark()');
  const got=await page.evaluate('scene.titleEdit("Set by the agent")') as {ok?:boolean;error?:string};
  assert.ok(got.ok,JSON.stringify(got));
  assert.match(await board(),/Set by the agent/);
  await quick('승인 카드 보기');
  await page.locator('.review-card [data-action="approve"]').press('Enter');
  assert.equal(await page.evaluate('scene.approved()'),true);
});

test('every named route refuses the lock and a synthetic press leaves the stored choice alone',async()=>{
  const {page}=rig;
  await quick('보기 전용');
  await page.evaluate('scene.mark()');
  const saved=()=>page.evaluate(()=>JSON.stringify({...localStorage}));
  const before=await saved();
  for(const surface of ['loopback','mcp','inApp'])for(const [kind,payload] of [
    ['act',{action:'view-only'}],['command',{query:'보기 전용'}],
    ['ui',{action:'act',name:'view-only'}],['ui',{action:'command',query:'보기 전용'}],
  ] as const){
    const got=await page.evaluate(([kind,payload,surface])=>(window as any).aphroditeAgent.run(kind,payload,'astra',surface),[kind,payload,surface] as const);
    assert.equal(got.status,403,surface+' '+kind);
    assert.equal(await saved(),before);
    assert.equal(await page.locator('#app').getAttribute('data-view-only'),'true');
  }
  await page.locator('.view-only-mark').click();
  await page.locator('.ui-pop [data-action="view-only"]').evaluate(el=>(el as HTMLElement).click());
  await page.waitForTimeout(30);
  assert.equal(await saved(),before);
  assert.equal(await page.locator('#app').getAttribute('data-view-only'),'true');
});

test('the lock holds a real history step on keys, Quick actions and its Undo toast',async()=>{
  const {page}=rig;
  const lock=async()=>{await page.locator('.panel-project').click();await page.locator('.ui-pop [data-action="view-only"]').click();};
  await page.locator('[data-pop="rail-new"]').click();
  await page.locator('.ui-pop [data-preset="mobile"]').click();
  const edited=await board();
  await lock();
  await page.locator('.toast-undo').click();
  assert.equal(await board(),edited,'toast undo');
  await page.keyboard.press('Meta+z');
  assert.equal(await board(),edited,'key undo');
  await quick('되돌리기');
  assert.equal(await board(),edited,'palette undo');
  await lock();
  await page.keyboard.press('Meta+z');
  const undone=await board();assert.notEqual(undone,edited);
  await lock();
  await page.keyboard.press('Meta+Shift+z');
  assert.equal(await board(),undone,'key redo');
});

test('each person write path consults the board lock before its first persistent effect',()=>{
  const main=readFileSync(new URL('../src/main.ts',import.meta.url),'utf8');
  for(const [start,effect] of [
    ['function commit(','change();'],['function history(','stepForScreen('],
    ["case 'explorer-pin':",'pinShelf('],["case 'shelf-remove':",'project.shelf='],
    ['async function putMedia(','frameHost.put('],["case 'apply-local':",'carriedNow('],
    ["form.id==='hub-rename-form') {try",'changeAside('],["case 'pick-html':",'importHtml(source'],
    ["case 'local-delete-confirm':","invoke('image_library_delete'"],["case 'local-import':","invoke<{id:string}>('image_library_import'"],
  ]){
    const from=main.indexOf(start),to=main.indexOf(effect,from);
    assert.ok(from>=0&&to>from,start+' → '+effect);
    assert.match(main.slice(from,to),/heldBack\(/,start);
  }
  for(const source of ['drop','paste','pick'])assert.match(main,new RegExp("putMedia\\([^;]*'media:"+source+"'"),source);
});

test('a new lock leaves the oldest of 201 boards held after reload',async()=>{
  const {page}=rig,id=JSON.parse(await board()).id;
  await quick('보기 전용');
  await page.evaluate(()=>{for(let n=0;n<200;n++)(window as any).scene.storeLock('another-'+n,true);});
  await page.reload();await page.locator('[data-action="hub-open"][data-id="'+id+'"]').first().click();
  assert.equal(await page.locator('#app').getAttribute('data-view-only'),'true');
});

test('a second window follows both changes while a page is open on its own',async()=>{
  const {page}=rig,id=JSON.parse(await board()).id;
  const second=await page.context().newPage();
  try{
    await second.goto('http://localhost/');await second.locator('[data-action="hub-open"][data-id="'+id+'"]').first().click();
    await second.evaluate('scene.page()');
    await quick('보기 전용');
    const mark=second.locator('.page-view .view-only-mark');
    await mark.waitFor({timeout:2000});
    assert.ok(await mark.isVisible());
    await quick('보기 전용');
    await mark.waitFor({state:'detached',timeout:2000});
    assert.equal(await second.locator('#app').getAttribute('data-view-only'),'false');
  }finally{await second.close();}
});

for(const failure of ['write','read','invalid JSON','invalid shape']){
  test('a lock storage '+failure+' failure holds the board for the session and explains why',async()=>{
    const {page}=rig;
    await page.evaluate(mode=>{
      if(mode.startsWith('invalid'))localStorage.setItem('aphrodite-view-only-v1',mode==='invalid JSON'?'[':'{}');
      else{
        const method=mode==='write'?'setItem':'getItem',real=Storage.prototype[method] as Function;
        Object.defineProperty(Storage.prototype,method,{configurable:true,value:new Proxy(real,{
          apply(fn,owner,args){if(String(args[0]).startsWith('aphrodite-view-only'))throw new Error('unavailable');return Reflect.apply(fn,owner,args);}
        })});
      }
    },failure);
    if(failure==='write')await quick('보기 전용');else await page.evaluate('scene.redraw()');
    assert.equal(await page.locator('#app').getAttribute('data-view-only'),'true');
    const msg=await page.locator('#toast').innerText();
    assert.match(msg,/보기 전용 설정을 저장하거나 읽을 수 없어/);
    assert.doesNotMatch(msg,/보기 전용을 켰어요/);
    const was=await board();await quick('페이지 복제');assert.equal(await board(),was);
  });
}

test('locked drops and clipboard pastes refuse before storing any file bytes',async()=>{
  const {page}=rig;
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await page.evaluate('scene.watchFileWrites()');await quick('보기 전용');
  const before=await board();
  const cdp=await page.context().newCDPSession(page);
  try{
    const data={items:[],files:[resolve('public/brand/apple-mark.png')],dragOperationsMask:1};
    for(const type of ['dragEnter','dragOver','drop'] as const)await cdp.send('Input.dispatchDragEvent',{type,x:670,y:450,data});
    await page.waitForFunction(()=>document.querySelector('#toast')?.textContent?.includes('보기 전용이라'));
    assert.equal(await page.evaluate('scene.fileWrites()'),0);assert.equal(await board(),before);
    await page.evaluate(async()=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=2;
      const blob=await new Promise<Blob>(done=>canvas.toBlob(b=>done(b!)!,'image/png'));
      await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
      document.querySelector('#toast')!.replaceChildren();
      (document.activeElement as HTMLElement)?.blur();
    });
    await cdp.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'v',code:'KeyV',modifiers:4,windowsVirtualKeyCode:86,commands:['paste']});
    await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'v',code:'KeyV',modifiers:4});
    await page.waitForFunction(()=>document.querySelector('#toast')?.textContent?.includes('보기 전용이라'),undefined,{timeout:2500});
    assert.equal(await page.evaluate('scene.fileWrites()'),0);assert.equal(await board(),before);
  }finally{await cdp.detach();await page.context().clearPermissions();}
});

test('the shelf and Home rename check the stored lock on their target board',async()=>{
  const {page}=rig;
  page.setDefaultTimeout(3500);
  const catalog=async()=>{await page.locator('.ui-rail [data-pop="rail-block"]').click();await page.locator('.ui-pop [data-action="component-explorer"]').click();};
  await catalog();await page.locator('[data-action="explorer-pin"]:enabled').first().click();await page.keyboard.press('Escape');
  const pinned=JSON.parse(await board());
  assert.ok(pinned.shelf.length>0);await quick('보기 전용');
  await catalog();await page.locator('[data-action="explorer-pin"]:enabled').first().click();
  assert.equal(await board(),JSON.stringify(pinned,null,2));await page.keyboard.press('Escape');
  await page.evaluate('scene.shelf()');
  await page.locator('[data-action="shelf-remove"]').first().click();
  assert.equal(await board(),JSON.stringify(pinned,null,2));
  await page.keyboard.press('Escape');await page.locator('.ui-cluster [data-action="home"]').click();
  const card=page.locator('[data-project-id="'+pinned.id+'"]');
  await card.locator('.folio-more summary').click();await card.locator('[data-action="hub-rename"]').click();
  assert.equal(await page.locator('#hub-rename-form').count(),0);
  assert.match(await page.locator('#toast').innerText(),/보기 전용이라/);
  await page.keyboard.press('Escape');await card.locator('[data-action="hub-open"]').first().click();
  assert.equal(JSON.parse(await board()).name,pinned.name);
});
