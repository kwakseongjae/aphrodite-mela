import {resolve} from 'node:path';
import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import type {Page} from 'playwright-core';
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
  // Lead 12/01: the board's sentence says whose edits it stops; Home's archive and delete are said only on Home.
  for(const language of ['en','ko'] as const)assert.doesNotMatch(words['lock.says'][language],/archive|delete|보관|삭제/,language);
  for(const key of ['lock.homeSays','lock.heldHome'] as const){assert.match(words[key].en,/archive or delete it here/,key);assert.match(words[key].ko,/여기서 보관하거나 삭제/,key);}
});

let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');await rig.page.evaluate(()=>{localStorage.clear();localStorage.setItem('aphrodite-ui-language','ko');});await rig.page.goto('http://localhost/');await rig.page.locator('[data-action="welcome-sample"]').click();await rig.page.locator('.space-frame.active').waitFor();await rig.page.evaluate('scene.board()');});
const quick=async(text:string,page=rig.page)=>{await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();await page.keyboard.type(text);
  await page.waitForFunction(t=>document.querySelector('#command-list .is-active')?.textContent?.includes(t),text);await page.keyboard.press('Enter');};
const board=(page=rig.page)=>page.evaluate('scene.boardJson()') as Promise<string>;

test('switched on from Quick actions, it shows with its sentence, holds the person\'s edits, and lets them move between pages',async()=>{
  const {page}=rig;
  await quick('보기 전용');
  assert.equal(await page.locator('#app').getAttribute('data-view-only'),'true');
  const mark=page.locator('.view-only-mark');
  assert.ok(await mark.isVisible(),'it is shown while on');
  assert.match(await mark.getAttribute('data-tip')??'',/에이전트의 편집은 연결 설정을 따라요|agent's edits follow/);
  const was=await board();
  const heldNotices=await observeReceipts(page,()=>quick('페이지를 한 줄로 정리'));
  assert.equal(await board(),was,'tidying is held back');
  assert.ok(heldNotices.some(text=>/보기 전용이라 고치지 않았어요|View only is on, so nothing was changed/.test(text)),JSON.stringify(heldNotices));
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

const lockKey=(id:string)=>'aphrodite-view-only-v2:'+id;
const storedLock=(id:string)=>rig.page.evaluate(key=>localStorage.getItem(key),lockKey(id));
/** Another window's save reaches rig's window once the browser has passed it on, not by the time the saving window has answered. */
const savedLock=(id:string,value:string)=>rig.page.waitForFunction(({key,value})=>localStorage.getItem(key)===value,{key:lockKey(id),value},{timeout:15_000});
const shownLock=(page:Page)=>page.locator('#app').getAttribute('data-view-only');
const menuLock=async(page:Page)=>{
  await page.locator('.panel-project').click();
  await page.locator('.ui-pop [data-action="view-only"]').click();
};

async function assertPersonOnly(page:Page,on:boolean,query='보기 전용'){
  await page.evaluate('scene.mark()');
  const beforeBoard=await board(page),id=JSON.parse(beforeBoard).id,before=await storedLock(id);
  const unchanged=async()=>{
    assert.equal(await storedLock(id),before);
    assert.equal(await board(page),beforeBoard);
    assert.equal(await shownLock(page),String(on));
  };
  for(const surface of ['loopback','mcp','inApp'])for(const [kind,payload] of [
    ['act',{action:'view-only'}],['command',{query}],
    ['ui',{action:'act',name:'view-only'}],['ui',{action:'command',query}],
  ] as const){
    const got=await page.evaluate(([kind,payload,surface])=>(window as any).aphroditeAgent.run(kind,payload,'astra',surface),[kind,payload,surface] as const);
    assert.equal(got.status,403,surface+' '+kind);
    await unchanged();
  }
  await page.locator('.panel-project').click();
  await page.locator('.ui-pop [data-action="view-only"]').evaluate(el=>(el as HTMLElement).click());
  await unchanged();
  if(await page.locator('.ui-pop').isVisible())await page.keyboard.press('Escape');
}

test('every named route refuses the lock and a synthetic press leaves the stored choice alone',async()=>{
  const shown=await observeReceipts(rig.page,()=>quick('보기 전용'));
  assert.equal(await storedLock(JSON.parse(await board()).id),'true');
  assert.ok(shown.includes(words['lock.on'].ko),JSON.stringify(shown));
  await assertPersonOnly(rig.page,true);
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
  const source=ts.createSourceFile('main.ts',main,ts.ScriptTarget.Latest,true);
  const paths=new Map<string,string>();
  function collect(node:ts.Node){
    if(ts.isFunctionDeclaration(node)&&node.name&&node.body)paths.set(node.name.text,node.body.getText(source));
    if(ts.isCaseClause(node)&&ts.isStringLiteral(node.expression))paths.set('action '+node.expression.text,node.statements.map(s=>s.getText(source)).join('\n'));
    if(ts.isIfStatement(node)&&node.expression.getText(source).includes("form.id==='hub-rename-form'"))
      paths.set('Home rename form',node.thenStatement.getText(source));
    ts.forEachChild(node,collect);
  }
  collect(source);
  const effects:Record<string,string>={
    commit:'change();',history:'stepForScreen(',putMedia:'frameHost.put(',
    'action explorer-pin':'pinShelf(','action shelf-remove':'project.shelf=',
    'Home rename form':'changeAside(','action apply-local':'carriedNow(',
    'action pick-html':'importHtml(source','action pick-media':'putMedia(',
    'action local-delete-confirm':"invoke('image_library_delete'",'action local-import':"invoke<{id:string}>('image_library_import'",
  };
  for(const [path,effect] of Object.entries(effects)){
    const body=paths.get(path);assert.ok(body,path);
    const first=body.indexOf(effect);assert.ok(first>=0,path+' has '+effect);
    assert.match(body.slice(0,first),/heldBack\(/,path+' checks the lock before '+effect);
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
    await mark.waitFor({timeout:15_000});
    assert.ok(await mark.isVisible());
    await quick('보기 전용');
    await mark.waitFor({state:'detached',timeout:15_000});
    assert.equal(await second.locator('#app').getAttribute('data-view-only'),'false');
  }finally{await second.close();}
});

// Dismiss earlier receipts through the DOM so each press has to produce its own sentence without waiting for ui-toast-in to stop moving.
const clearReceipts=async(page:Page)=>{
  const left=await page.evaluate(()=>{
    const seen=new Set<string>();
    for(let limit=0;limit<20;limit++){
      const chip=document.querySelector<HTMLElement>('#toast [data-toast]');
      if(!chip)break;
      const id=chip.dataset.toast??'';
      if(seen.has(id))break;
      seen.add(id);
      chip.querySelector<HTMLButtonElement>('.toast-dismiss')?.click();
    }
    return [...document.querySelectorAll('#toast > *')].map(el=>el.textContent?.trim()??'');
  });
  assert.equal(left.length,0,`clearReceipts left ${left.length} toast(s): ${JSON.stringify(left)}`);
};
const receipts=(page:Page)=>page.locator('#toast .ui-toast-text').allTextContents();
type ObservedReceipt={id:string;text:string;count:number};
async function watchReceipts(page:Page){
  await page.evaluate(`(() => {
    window.__receiptObserver?.disconnect();
    const seen = new Map();
    const log = [];
    const record = () => {
      for (const el of document.querySelectorAll('#toast [data-toast]')) {
        const id = el.dataset.toast ?? '';
        const text = el.querySelector('.ui-toast-text')?.textContent?.trim() ?? '';
        const badge = el.querySelector('.ui-toast-count')?.textContent?.match(/\\d+/);
        const count = badge ? Number(badge[0]) : 1;
        const prev = seen.get(id) ?? 0;
        if (count > prev) {
          for (let n = prev + 1; n <= count; n++) log.push({id, text, count: n});
          seen.set(id, count);
        }
      }
    };
    record();
    log.length = 0;
    const root = document.querySelector('#toast');
    if (root) {
      const observer = new MutationObserver(record);
      observer.observe(root, {childList: true, subtree: true});
      window.__receiptObserver = observer;
    }
    window.__receiptRecord = record;
    window.__receiptLog = log;
  })()`);
}
async function stopReceipts(page:Page):Promise<string[]>{
  return page.evaluate(()=>{
    const w=window as unknown as {
      __receiptObserver?:MutationObserver;
      __receiptRecord?:()=>void;
      __receiptLog?:ObservedReceipt[];
    };
    if(w.__receiptObserver?.takeRecords().length)w.__receiptRecord?.();
    w.__receiptObserver?.disconnect();
    w.__receiptObserver=undefined;
    return (w.__receiptLog??[]).map(r=>r.text);
  });
}
async function observeReceipts(page:Page,action:()=>Promise<unknown>):Promise<string[]>{
  await watchReceipts(page);
  try{
    await action();
    return await stopReceipts(page);
  }catch(error){
    await stopReceipts(page).catch(()=>{});
    throw error;
  }
}
const assertOnlyReceipt=(messages:string[],expected:RegExp)=>{
  assert.equal(messages.length,1,JSON.stringify(messages));
  assert.match(messages[0],expected);
};
async function tryDuplicate(page:Page,held:boolean,query='페이지 복제'){
  const was=await board(page);
  await quick(query,page);
  if(held)assert.equal(await board(page),was);
  else assert.equal(JSON.parse(await board(page)).pages.length,JSON.parse(was).pages.length+1);
}

test('wholly refused storage opens editable and both personal switches work until the window closes',async()=>{
  const page=await rig.page.context().newPage();
  try{
    await page.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Refused','SecurityError');}}));
    await page.goto('http://localhost/');
    await page.locator('.ui-welcome [data-action="set-language"][data-lang="en"]').click();
    await page.locator('[data-action="welcome-sample"]').click();
    await page.evaluate('scene.board()');
    assert.equal(await shownLock(page),'false');
    assert.ok(!(await receipts(page)).some(text=>text.includes('View only')));
    await tryDuplicate(page,false,'Duplicate the selected page');
    await assertPersonOnly(page,false,'View only');
    await clearReceipts(page);
    const onMessages=await observeReceipts(page,()=>menuLock(page));
    assertOnlyReceipt(onMessages,/could not be saved.*View only is on until you close this window/i);
    await tryDuplicate(page,true,'Duplicate the selected page');
    await assertPersonOnly(page,true,'View only');
    await clearReceipts(page);
    const offMessages=await observeReceipts(page,()=>quick('View only',page));
    assertOnlyReceipt(offMessages,/could not be saved.*View only is off until you close this window/i);
    assert.equal(await shownLock(page),'false');
    await tryDuplicate(page,false,'Duplicate the selected page');
  }finally{await page.close();}
});

for(const failure of ['throwing read','invalid v2','invalid legacy JSON','invalid legacy shape']){
  test(failure+' opens held with one notice and a personal switch releases the board',async()=>{
    const id=JSON.parse(await board()).id,key=lockKey(id);
    await rig.page.evaluate(({key,failure})=>{
      if(failure==='throwing read')localStorage.setItem(key,'false');
      else if(failure==='invalid v2')localStorage.setItem(key,'broken');
      else localStorage.setItem('aphrodite-view-only-v1',failure==='invalid legacy JSON'?'[':'{}');
    },{key,failure});
    const page=await rig.page.context().newPage();
    try{
      if(failure==='throwing read')await page.addInitScript(key=>{
        const read=Storage.prototype.getItem;
        Storage.prototype.getItem=function(k){if(k===key)throw Error('unreadable');return read.call(this,k);};
      },key);
      await page.goto('http://localhost/');
      const readFailed=/저장된 설정을 읽을 수 없어 이 보드를 보기 전용으로 열었어요/;
      assert.equal((await receipts(page)).filter(text=>readFailed.test(text)).length,0,'opening Home must not use up the notice for this board');
      const openedMessages=await observeReceipts(page,async()=>{
        await page.locator('[data-action="hub-open"][data-id="'+id+'"]').first().click();
        assert.equal(await shownLock(page),'true');
        await page.evaluate('scene.redraw()');
      });
      const openedNotices=openedMessages.filter(text=>readFailed.test(text));
      assert.equal(openedNotices.length,1,'opening the board shows one notice and redrawing must not repeat it: '+JSON.stringify(openedMessages));
      await tryDuplicate(page,true);
      await assertPersonOnly(page,true);
      await clearReceipts(page);
      const releasedMessages=await observeReceipts(page,()=>
        failure==='throwing read'||failure==='invalid legacy JSON'?menuLock(page):quick('보기 전용',page)
      );
      assert.deepEqual(releasedMessages,[words['lock.off'].ko]);
      assert.equal(await shownLock(page),'false');
      await savedLock(id,'false');
      await tryDuplicate(page,false);
      if(failure==='throwing read'){
        for(const on of [true,false]){
          await menuLock(rig.page);
          await page.locator('#app[data-view-only="'+on+'"]').waitFor({timeout:15_000});
        }
      }
    }finally{await page.close();}
  });
}

test('a failed write switches this window in either direction and the other window only follows saved changes',async()=>{
  const {page}=rig,id=JSON.parse(await board()).id;
  const other=await page.context().newPage();
  try{
    await other.goto('http://localhost/');
    await other.locator('[data-action="hub-open"][data-id="'+id+'"]').first().click();
    await page.evaluate(key=>{
      const write=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){if(k===key)throw Error('cannot save');write.call(this,k,v);};
    },lockKey(id));
    await clearReceipts(page);
    const onMessages=await observeReceipts(page,()=>menuLock(page));
    assertOnlyReceipt(onMessages,/저장하지 못해서 이 창을 닫을 때까지만 보기 전용이 켜져 있어요/);
    // A legacy client saving a different board has not changed this board's setting.
    await other.evaluate(()=>localStorage.setItem('aphrodite-view-only-v1','["another-board"]'));
    await tryDuplicate(page,true);
    await assertPersonOnly(page,true);
    assert.equal(await storedLock(id),null);
    assert.equal(await shownLock(other),'false');

    await menuLock(other);
    await savedLock(id,'true');
    await clearReceipts(page);
    const offMessages=await observeReceipts(page,()=>quick('보기 전용'));
    assertOnlyReceipt(offMessages,/저장하지 못해서 이 창을 닫을 때까지만 보기 전용이 꺼져 있어요/);
    await assertPersonOnly(page,false);
    await tryDuplicate(page,false);
    assert.equal(await storedLock(id),'true');
    assert.equal(await shownLock(other),'true');

    await menuLock(other);
    await menuLock(other);
    await page.waitForFunction(()=>document.querySelector('#app')?.getAttribute('data-view-only')==='true',undefined,{timeout:15_000});
    await tryDuplicate(page,true);
  }finally{await other.close();}
});

test('locked drops and clipboard pastes refuse before storing any file bytes',async()=>{
  const {page}=rig;
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await page.evaluate('scene.watchFileWrites()');await quick('보기 전용');
  const before=await board();
  const cdp=await page.context().newCDPSession(page);
  try{
    await watchReceipts(page);
    const data={items:[],files:[resolve('public/brand/apple-mark.png')],dragOperationsMask:1};
    for(const type of ['dragEnter','dragOver','drop'] as const)await cdp.send('Input.dispatchDragEvent',{type,x:670,y:450,data});
    await page.waitForFunction(()=>((window as unknown as {__receiptLog?:ObservedReceipt[]}).__receiptLog??[]).some(r=>r.text.includes('보기 전용이라')));
    await stopReceipts(page);
    assert.equal(await page.evaluate('scene.fileWrites()'),0);assert.equal(await board(),before);
    await page.evaluate(async()=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=2;
      const blob=await new Promise<Blob>(done=>canvas.toBlob(b=>done(b!)!,'image/png'));
      await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
      document.querySelector('#toast')!.replaceChildren();
      (document.activeElement as HTMLElement)?.blur();
    });
    await watchReceipts(page);
    await cdp.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'v',code:'KeyV',modifiers:4,windowsVirtualKeyCode:86,commands:['paste']});
    await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'v',code:'KeyV',modifiers:4});
    await page.waitForFunction(()=>((window as unknown as {__receiptLog?:ObservedReceipt[]}).__receiptLog??[]).some(r=>r.text.includes('보기 전용이라')),undefined,{timeout:15_000});
    await stopReceipts(page);
    assert.equal(await page.evaluate('scene.fileWrites()'),0);assert.equal(await board(),before);
  }finally{await stopReceipts(page).catch(()=>{});await cdp.detach();await page.context().clearPermissions();}
});

test('the shelf and Home rename check the stored lock on their target board',async()=>{
  const {page}=rig;
  const catalog=async()=>{await page.locator('.ui-rail [data-pop="rail-block"]').click();await page.locator('.ui-pop [data-action="component-explorer"]').click();};
  await catalog();
  // Two layouts of the same built-in component exercise the lock without booting vendor frames on reopen.
  await page.locator('[data-action="explorer-kind-pick"][data-kind="hero"]').click();
  const pin=page.locator('[data-action="explorer-pin"][data-kind="hero"]');
  await pin.first().click();await page.keyboard.press('Escape');
  const pinned=JSON.parse(await board());
  assert.ok(pinned.shelf.length>0);await quick('보기 전용');
  await catalog();
  assert.ok(await pin.first().isDisabled(),'the original layout is already on the shelf');
  const pinMessages=await observeReceipts(page,()=>pin.nth(1).click());
  assert.ok(pinMessages.some(text=>/보기 전용이라/.test(text)),JSON.stringify(pinMessages));
  assert.equal(await board(),JSON.stringify(pinned,null,2));await page.keyboard.press('Escape');
  await page.evaluate('scene.shelf()');
  await page.locator('[data-action="shelf-remove"]').first().click();
  assert.equal(await board(),JSON.stringify(pinned,null,2));
  await page.keyboard.press('Escape');await page.locator('.ui-cluster [data-action="home"]').click();
  const card=page.locator('[data-project-id="'+pinned.id+'"]');
  await card.locator('.folio-more summary').click();
  const renameMessages=await observeReceipts(page,()=>card.locator('[data-action="hub-rename"]').click());
  assert.equal(await page.locator('#hub-rename-form').count(),0);
  assert.ok(renameMessages.some(text=>/보기 전용이라/.test(text)),JSON.stringify(renameMessages));
  await page.keyboard.press('Escape');await card.locator('[data-action="hub-open"]').first().click();
  assert.equal(JSON.parse(await board()).name,pinned.name);
});

test('Preview and the Home grid and list show the lock on the board they display',async()=>{
  const {page}=rig,id=JSON.parse(await board()).id;
  await quick('보기 전용');
  await page.locator('.ui-cluster [data-action="preview"]').click();
  assert.ok(await page.locator('#modal-root .view-only-mark').isVisible(),'Preview');
  await page.keyboard.press('Escape');await page.locator('.ui-cluster [data-action="home"]').click();
  const mark=page.locator('[data-project-id="'+id+'"] .view-only-mark');
  assert.ok(await mark.isVisible(),'grid');
  await page.locator('[data-action="hub-view"][data-view="list"]').click();
  assert.ok(await mark.isVisible(),'list');
  const other=await page.context().newPage();
  try{
    await other.goto('http://localhost/');await other.locator('[data-action="hub-open"][data-id="'+id+'"]').first().click();
    await other.locator('.view-only-mark').first().click();
    await other.locator('.ui-pop [data-action="view-only"]').click();
    await mark.waitFor({state:'detached',timeout:15_000});
  }finally{await other.close();}
});

test('clearReceipts rejects when a toast cannot be dismissed',async()=>{
  const {page}=rig;
  await page.evaluate(()=>{
    (window as any).scene.toast();
    const button=document.querySelector<HTMLButtonElement>('#toast .toast-dismiss')!;
    button.disabled=true;
  });
  await assert.rejects(()=>clearReceipts(page),/clearReceipts left 1 toast/);
});

test('clearReceipts clears a toast that never stops moving',async()=>{
  const {page}=rig;
  await page.evaluate(()=>{
    (window as any).scene.toast();
    const toast=document.querySelector<HTMLElement>('#toast [data-toast]')!;
    toast.animate([{transform:'translateY(0px)'},{transform:'translateY(24px)'}],{duration:120,iterations:Infinity});
  });
  assert.equal(await page.locator('#toast [data-toast]').count(),1);
  await clearReceipts(page);
  assert.equal(await page.locator('#toast [data-toast]').count(),0);
});
