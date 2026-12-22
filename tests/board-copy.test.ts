import {before,after,afterEach,test} from 'node:test';
import assert from 'node:assert/strict';
import type {Page} from 'playwright-core';
import {initialProject} from '../src/model';
import {newBoard} from '../src/editor/starter';
import {upsertProject,libraryText,type Library} from '../src/workspace/library';
import {DEFAULT_WORKSPACE_ID,WORKSPACES_KEY} from '../src/workspace/workspaces';
import {ONBOARDING_KEY} from '../src/workspace/onboarding';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-SF: a board's own pictures are kept in a folder with its id (src-tauri/src/image_library.rs), so a duplicate, a board with a new id, is given its own: all of them and then the board, or nothing. */
const OWN='0123456789abcdef',SPARE='1123456789abcdef',SHARED='2123456789abcdef';
let rig:Awaited<ReturnType<typeof keyboardBrowser>>,page:Page;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
afterEach(async()=>{await page?.close();});

/**
 * The desktop's image library as Rust keeps it, in the page: a lookup and a delete ask the board's own folder first and the shared one after
 * it. `refuse` is a picture that cannot be written, `wait` a command held until it is let go, `never` one that answers only when told to.
 */
function desktop({data,own,ids}:{data:string;own:string;ids:Record<string,string>}){
  const w=window as any,folders:Record<string,Record<string,string>>={global:{[ids.SHARED]:'shared bytes'},[own]:{[ids.OWN]:'own bytes',[ids.SPARE]:'spare bytes'}};
  const lib=w.lib={folders,calls:[] as string[],refuse:'',wait:{} as Record<string,Promise<void>>,data,
    hold(cmd:string){let go=()=>{};lib.wait[cmd]=new Promise<void>(r=>{go=r;});lib.go=()=>{delete lib.wait[cmd];go();};},go:()=>{}};
  const find=(id:string,project?:string)=>[project??'','global'].find(f=>folders[f]?.[id]!==undefined);
  let revision=1;
  const answer=async(cmd:string,a:any)=>{
    if(cmd==='image_library_list')return {dir:'/pictures',images:[...new Set([a?.project??'global','global'])].flatMap(scope=>Object.keys(folders[scope]??{}).map(id=>({id,scope,name:`photo-${id}.png`,mime:'image/png',bytes:9,width:1,height:1,modified:1})))};
    if(cmd==='image_library_read'){const at=find(a.id,a.project);if(!at)throw `no image ${a.id} in the library`;return {id:a.id,mime:'image/png',base64:folders[at][a.id]};}
    if(cmd==='image_library_import'){const id=Object.values(folders).flatMap(f=>Object.entries(f)).find(([,bytes])=>bytes===a.base64)![0];if(id===lib.refuse)throw 'No space left on device (os error 28)';(folders[a.project??'global']??={})[id]=a.base64;return {id};}
    if(cmd==='image_library_delete'){const at=find(a.id,a.project);if(!at)throw `no image ${a.id} in the library`;delete folders[at][a.id];return {id:a.id};}
    if(cmd==='workspace_read')return {revision,path:'/tmp/test',data};
    if(cmd==='workspace_write'){lib.data=a.data;return {revision:++revision};}
    if(cmd==='agent_bridge_start')return {port:0,token:'t',file:'/tmp/e'};if(cmd==='opened_take')return {links:[],files:[]};if(cmd==='plugin:event|listen')return 1;
    return {};
  };
  w.isTauri=true;w.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},transformCallback:()=>1,invoke:async(cmd:string,args:any)=>{if(/^image_library/.test(cmd)&&(cmd!=='image_library_list'||args?.project))lib.calls.push(cmd);await lib.wait[cmd];return answer(cmd,args);}};
}
const shelf=(boards:number)=>{const first=initialProject();first.name='First';first.pages[0].blocks[1].image=`local:${OWN}`;first.reference=`local:${SHARED}`;
  let library:Library={version:1,entries:[]};for(let i=1;i<boards;i++)library=upsertProject(library,newBoard(`Board ${i}`),`2026-12-01T00:00:00.${String(i).padStart(3,'0')}Z`,DEFAULT_WORKSPACE_ID);
  return {first,library:upsertProject(library,first,'2026-12-02T00:00:00.000Z',DEFAULT_WORKSPACE_ID)};};
/** Home, on the desktop, with a board that has two pictures of its own and names a shared one. `unplaced`: the board says no workspace, as one from before there were any. */
async function home({boards=1,language='en',clock=false,unplaced=false}={}){
  const {first,library}=shelf(boards);if(unplaced)delete library.entries[0].workspaceId;page=await rig.page.context().newPage();await page.setViewportSize({width:1440,height:900});page.setDefaultTimeout(10_000);
  if(clock)await page.clock.install();
  const at='2026-12-01T00:00:00.000Z',avatar={kind:'color',value:'#3a4531'},book={version:1,workspaces:[{id:DEFAULT_WORKSPACE_ID,name:'Personal',avatar,createdAt:at},{id:'other',name:'Other',avatar,createdAt:at}],activeId:DEFAULT_WORKSPACE_ID};
  await page.addInitScript(kept=>{for(const [key,value] of Object.entries(kept))localStorage.setItem(key,value);},{'aphrodite-ui-language':language,[WORKSPACES_KEY]:JSON.stringify(book),[ONBOARDING_KEY]:JSON.stringify({welcomed:true,toured:true})});
  // The test runner wraps the functions inside this one with a helper of its own, which the page does not have.
  await page.addInitScript('window.__name=f=>f');await page.addInitScript(desktop,{data:libraryText(library),own:first.id,ids:{OWN,SPARE,SHARED}});
  await page.goto('http://localhost/');await page.waitForFunction(()=>Boolean((window as any).aphroditeAgent)&&!!document.querySelector('#project-grid'));
  await page.evaluate('lib.calls.length=0');assert.equal(await page.locator('#modal-root').innerText(),'','no dialog is over Home');
  const button=page.locator(`[data-project-id="${first.id}"] [data-action="hub-duplicate"]`);
  const menu=async()=>{if(!await button.isVisible())await page.locator(`[data-project-id="${first.id}"] .folio-more > summary`).click();};
  return {first,button,menu,press:async()=>{await menu();await button.click();},
    held:()=>page.evaluate('lib.folders') as Promise<Record<string,Record<string,string>>>,calls:()=>page.evaluate('lib.calls') as Promise<string[]>,
    boards:()=>page.evaluate('JSON.parse(lib.data).entries') as Promise<{project:ReturnType<typeof initialProject>;workspaceId?:string}[]>,cards:()=>page.locator('#project-grid [data-project-id]').count(),
    said:()=>page.locator('#toast').innerText()};
}
const until=(what:string)=>page.waitForFunction(what,undefined,{timeout:10_000});
/** Nothing of a duplicate is left: no board, no folder of its own with a picture in it, and the first board's and the shared pictures as they were. */
async function nothingMade(h:Awaited<ReturnType<typeof home>>,boards=1){
  assert.equal((await h.boards()).length,boards,'no board');
  assert.deepEqual(Object.fromEntries(Object.entries(await h.held()).filter(([,f])=>Object.keys(f).length)),{global:{[SHARED]:'shared bytes'},[h.first.id]:{[OWN]:'own bytes',[SPARE]:'spare bytes'}},'no picture left behind, and none taken from the board or the shared folder');
  assert.equal(await h.button.getAttribute('aria-disabled'),null,'and it can be pressed again');
}

test('a duplicated board keeps every picture of its own, and the shared ones stay shared',async()=>{
  const h=await home();await h.press();await until('JSON.parse(lib.data).entries.length===2');
  const all=await h.boards(),copy=all.find(e=>e.project.id!==h.first.id)!.project,held=await h.held();
  assert.equal(copy.pages[0].blocks[1].image,`local:${OWN}`);
  assert.deepEqual(held[copy.id],{[OWN]:'own bytes',[SPARE]:'spare bytes'},'the picture on its page and one kept with the board and not placed yet; a shared one is found where it is, not copied');
  assert.deepEqual(held[h.first.id],{[OWN]:'own bytes',[SPARE]:'spare bytes'},'the first board keeps its own');
  assert.match(await h.said(),/Duplicated as .First copy/);assert.doesNotMatch(await h.said(),/could not/);
});

test('while the pictures copy, Duplicate is busy and says so, a second press makes nothing, and the board comes once they are all there',async()=>{
  const h=await home();await page.evaluate("lib.hold('image_library_import')");await h.press();
  await until("lib.calls.includes('image_library_import')");
  assert.equal(await h.button.getAttribute('aria-disabled'),'true');assert.equal(await h.button.innerText(),'Duplicating');
  assert.equal((await h.boards()).length,1,'the board waits for its pictures');assert.equal(await h.cards(),1);
  await h.button.click({force:true});
  await page.locator('[data-action="hub-view"][data-view="list"]').click();await h.menu();
  assert.equal(await h.button.getAttribute('aria-disabled'),'true','Home drawn again meanwhile, it is busy still');await h.button.click({force:true});
  await page.waitForFunction(()=>/Copying the pictures/.test(document.querySelector('#toast')!.textContent!),undefined,{timeout:5_000});
  await page.evaluate('lib.go()');await until('JSON.parse(lib.data).entries.length>1');await page.waitForFunction(()=>document.querySelectorAll('#project-grid [data-project-id]').length>1);
  assert.equal((await h.boards()).length,2,'one press, one duplicate');assert.equal(await h.button.getAttribute('aria-disabled'),null);assert.equal(await h.button.textContent(),'Duplicate');
});

for(const [language,says] of [['en',/library is full.*200 boards/],['ko',/보관함이 가득 찼어요.*200개/]] as const)test(`a full library is said before anything is copied (${language})`,async()=>{
  const h=await home({boards:200,language});await h.press();await page.waitForFunction(()=>document.querySelector('#toast')!.textContent);
  assert.deepEqual(await h.calls(),[],'no picture was read or written');await nothingMade(h,200);
  assert.match(await h.said(),says);if(language==='en')assert.doesNotMatch(await h.said(),/[ㄱ-ㅎ가-힣]/);
});

test('a picture that cannot be copied leaves neither a board nor the pictures copied before it, and says why',async()=>{
  const h=await home();
  // The picture that fails is in the shared folder as well: taking the copy back must not reach that one.
  await page.evaluate(id=>{const {lib}=window as any;lib.refuse=id;lib.folders.global[id]='spare bytes';},SPARE);
  await h.press();await page.waitForFunction(()=>/could not be copied/.test(document.querySelector('#toast')!.textContent!),undefined,{timeout:10_000});
  assert.match(await h.said(),/No space left on device/);
  assert.ok((await h.calls()).includes('image_library_delete'),'one had been copied');
  assert.equal(await page.evaluate(id=>(window as any).lib.folders.global[id],SPARE),'spare bytes','the shared picture with the same bytes stays');
  await page.evaluate(id=>{delete (window as any).lib.folders.global[id];},SPARE);await nothingMade(h);
  await page.evaluate("lib.refuse=''");await h.press();await until('JSON.parse(lib.data).entries.length===2');
});

test('pictures that cannot be listed or read leave nothing either',async()=>{
  const h=await home();
  for(const cmd of ['image_library_list','image_library_read']){
    await page.evaluate(cmd=>{const t=(window as any).__TAURI_INTERNALS__,real=t.invoke;t.invoke=async(c:string,a:any)=>{if(c===cmd){t.invoke=real;throw 'the folder cannot be read';}return real(c,a);};document.querySelector('#toast')!.textContent='';},cmd);
    await h.press();await page.waitForFunction(()=>/the folder cannot be read/.test(document.querySelector('#toast')!.textContent!),undefined,{timeout:10_000});await nothingMade(h);
  }
});

test('a copy that does not end is given up, and a picture that lands after that is taken back',async()=>{
  const h=await home({clock:true});await page.evaluate("lib.hold('image_library_import')");await h.press();await until("lib.calls.includes('image_library_import')");
  await page.clock.fastForward(61_000);await page.waitForFunction(()=>/could not be copied/.test(document.querySelector('#toast')!.textContent!),undefined,{timeout:10_000});
  await page.evaluate('lib.go()');await until("lib.calls.includes('image_library_delete')");await nothingMade(h);
});

test('the last place in the library taken while the pictures copy: they are taken back, and it is said',async()=>{
  const h=await home({boards:199});await page.evaluate("lib.hold('image_library_import')");await h.press();await until("lib.calls.includes('image_library_import')");
  await page.evaluate("scene.mark()");const made=await page.evaluate("aphroditeAgent.run('board',{name:'In between'},'claude-code','loopback')") as {error?:string};assert.equal(made.error,undefined,JSON.stringify(made));
  await until('JSON.parse(lib.data).entries.length===200');await page.evaluate('lib.go()');
  await page.waitForFunction(()=>/library is full/.test(document.querySelector('#toast')!.textContent!),undefined,{timeout:10_000});await nothingMade(h,200);
});

test('a duplicate goes beside the board where that is by then, and a board opened meanwhile is not drawn again',async()=>{
  let h=await home();await page.evaluate("lib.hold('image_library_import')");await h.press();await until("lib.calls.includes('image_library_import')");
  await page.locator(`[data-project-id="${h.first.id}"] [data-action="hub-move"][data-workspace="other"]`).click();
  await page.evaluate('lib.go()');await until('JSON.parse(lib.data).entries.length===2');
  assert.deepEqual((await h.boards()).map(e=>e.workspaceId),['other','other']);
  await page.close();h=await home();await page.evaluate("lib.hold('image_library_import')");await h.press();await until("lib.calls.includes('image_library_import')");
  await page.evaluate("document.querySelector('.folio-more[open]').open=false");await page.locator(`[data-project-id="${h.first.id}"] a.folio-open`).click();await page.locator('.ui-rail').waitFor();
  await page.evaluate(()=>{(document.querySelector('.ui-rail') as HTMLElement).dataset.probe='1';});
  await page.evaluate('lib.go()');await until('JSON.parse(lib.data).entries.length===2');await page.waitForFunction(()=>/Duplicated as/.test(document.querySelector('#toast')!.textContent!));
  assert.equal(await page.locator('.ui-rail[data-probe="1"]').count(),1,'the editor is as it was');
});

test('a duplicate of a board that says no workspace stays where that board is seen, whichever workspace is open by then',async()=>{
  const h=await home({unplaced:true});assert.equal((await h.boards())[0].workspaceId,undefined);
  await page.evaluate("lib.hold('image_library_import')");await h.press();await until("lib.calls.includes('image_library_import')");
  await page.locator('details.folio-ws > summary').click();await page.locator('[data-action="ws-switch"][data-id="other"]').click();
  await page.waitForFunction(()=>!document.querySelector('#project-grid [data-project-id]'));
  await page.evaluate('lib.go()');await until('JSON.parse(lib.data).entries.length===2');
  const copy=(await h.boards()).find(e=>e.project.id!==h.first.id)!;assert.equal(copy.workspaceId??DEFAULT_WORKSPACE_ID,DEFAULT_WORKSPACE_ID,'beside the board, not in the workspace opened meanwhile');
  assert.equal(await h.cards(),0,'and it is not shown here');
});
