import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {strFromU8,unzipSync} from 'fflate';
import {keyboardBrowser} from './support/keyboard-browser';
import {LIBRARY_KEY} from '../src/workspace/library';

/* 0.3-SF: a file is mostly made to be handed to someone else, so what the export dialog saves goes without the board's history until the person says so; a duplicate starts with none. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{const {page}=rig;if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.board()');});
const board=async()=>JSON.parse(await rig.page.evaluate('scene.boardJson()') as string);
const choice='[data-export-history]';
/** An agent changes a title, so the board has a history that names it and why. */
async function changed(){await rig.page.evaluate('scene.mark()');const done=await rig.page.evaluate("scene.titleEdit('Changed by an agent')") as {ok?:boolean};assert.equal(done.ok,true,JSON.stringify(done));assert.equal((await board()).ledger.changes.length,1);}
async function saved(action:string){const [file]=await Promise.all([rig.page.waitForEvent('download',{timeout:20_000}),rig.page.locator(`#modal-root [data-action="${action}"]`).click()]);const files=unzipSync(new Uint8Array(await readFile(await file.path())));return {names:Object.keys(files),text:(name:string)=>strFromU8(files[name])};}
const openExport=async()=>{await rig.page.evaluate(()=>{(document.querySelector('[data-action="close-modal"]') as HTMLElement|null)?.click();});await rig.page.locator('.ui-cluster [data-action="export"]').click();await rig.page.locator('#modal-root [data-action="download-board-file"]').waitFor();};

test('the board file and the handoff leave the history out, and carry it once the person includes it',async()=>{
  const {page}=rig;await page.route('**/assets/*',route=>route.fulfill({body:Buffer.from('iVBORw0KGgo=','base64'),contentType:'image/png'}));await changed();await openExport();
  assert.equal(await page.locator(choice).count(),1,'one choice');assert.equal(await page.locator(choice).isChecked(),false,'left out to begin with');
  let file=await saved('download-board-file');
  assert.deepEqual(file.names.filter(n=>n.startsWith('ledger/')),[]);assert.doesNotMatch(file.names.filter(n=>/json|html/.test(n)).map(file.text).join(),/Set the block title/);
  let handoff=await saved('download-bundle');assert.equal(JSON.parse(handoff.text('project.aphrodite.json')).ledger,undefined,'the handoff follows the same choice');
  await page.locator('#modal-root .ui-check:has([data-export-history])').click();assert.equal(await page.locator(choice).isChecked(),true);
  file=await saved('download-board-file');assert.match(file.text('ledger/changes.json'),/Set the block title/);
  handoff=await saved('download-bundle');assert.equal(JSON.parse(handoff.text('project.aphrodite.json')).ledger.changes.length,1);
  assert.equal((await board()).ledger.changes.length,1,'the board keeps its own either way');
  await openExport();assert.equal(await page.locator(choice).isChecked(),false,'each time the dialog opens it is left out again');
});

/** The desktop's own side, stood in for: the save dialog answers with a path, and the file written there is kept. */
const desktop=`(()=>{window.__saved=[];window.isTauri=true;window.__TAURI_INTERNALS__={transformCallback:()=>1,invoke:async(cmd,args)=>{
  if(cmd==='plugin:dialog|save'){await window.__picking;return '/tmp/'+args.options.defaultPath;}
  if(cmd==='plugin:fs|write_file'){window.__saved.push([...args]);return null;}
  if(cmd==='workspace_read')return {revision:0,path:'/tmp/test',data:null};if(cmd==='workspace_write')return {revision:1};
  if(cmd==='agent_bridge_start')return {port:0,token:'t',file:'/tmp/e'};if(cmd==='opened_take')return {links:[],files:[]};if(cmd==='plugin:event|listen')return 1;
  if(cmd==='image_library_list')return {dir:'',images:[]};return {};}};})();`;
/* An agent's own export is handed to someone too, and has no box to tick. */
test('an agent\'s handoff leaves the history out, and carries it only when the agent asks by name: the answer and a line on screen then say so',async()=>{
  const desk=await keyboardBrowser();
  try{
    const {page}=desk;await page.addInitScript(desktop);await page.goto('http://localhost/');await page.waitForFunction(()=>Boolean((window as any).aphroditeAgent));
    await page.route('**/assets/*',route=>route.fulfill({body:Buffer.from('iVBORw0KGgo=','base64'),contentType:'image/png'}));
    await page.evaluate('scene.board()');await page.evaluate('scene.mark()');
    const export_=(more={})=>page.evaluate(more=>(window as any).aphroditeAgent.run('export',{format:'files',...more},'claude-code','loopback'),more) as Promise<Record<string,unknown>>;
    const last=async()=>JSON.parse(strFromU8(unzipSync(new Uint8Array(await page.evaluate(()=>(window as any).__saved.at(-1))))['project.aphrodite.json']));
    const toasts=()=>page.locator('#toast').innerText();
    const before=await export_({include_history:true});
    assert.match(String(before.saved),/\.zip$/,JSON.stringify(before));assert.equal('history' in before,false,'a board nothing has changed on has none to speak of');
    const done=await page.evaluate("scene.titleEdit('Changed by an agent')") as {ok?:boolean};assert.equal(done.ok,true,JSON.stringify(done));
    const plain=await export_();
    assert.match(String(plain.saved),/\.zip$/,JSON.stringify(plain));assert.equal('history' in plain,false);
    let sent=await last();assert.equal(sent.pages[0].blocks[0].title,'Changed by an agent');assert.equal(sent.ledger,undefined,'left out unless it is asked for');
    assert.doesNotMatch(await toasts(),/history|기록/);
    const asked=await export_({include_history:true});
    sent=await last();assert.equal(sent.ledger.changes.length,1);assert.match(JSON.stringify(sent.ledger),/Set the block title/);
    for(const says of [/history/,/who changed/,/reason|why/,/deleted/])assert.match(String(asked.history),says,'the answer names what is inside');
    assert.match(await toasts(),/history|기록/,'and the person, whose save dialog shows only a file name, is told');
  }finally{await desk.close();}
});

test('an agent\'s handoff says which page the person chose and why, and never how a page looked before it was deleted or edited unless the history is asked for',async()=>{
  const desk=await keyboardBrowser();
  try{
    const {page}=desk;await page.addInitScript(desktop);await page.goto('http://localhost/');await page.waitForFunction(()=>Boolean((window as any).aphroditeAgent));
    await page.route('**/assets/*',route=>route.fulfill({body:Buffer.from('iVBORw0KGgo=','base64'),contentType:'image/png'}));
    await page.evaluate("scene.board('Notes')");await page.evaluate("scene.freePages(['One','SECRET-NAME','Three'])");await page.evaluate('scene.edit()');await page.evaluate('scene.mark()');
    const run=(kind:string,payload={})=>page.evaluate(([k,p])=>{(window as any).scene.idle();return (window as any).aphroditeAgent.run(k,p,'claude-code','loopback');},[kind,payload] as const) as Promise<Record<string,any>>;
    const apply=async(ops:unknown[])=>{const done=await run('apply',{reason:'x',base_revision:(await run('state')).revision,ops});assert.ok(done.ok,JSON.stringify(done));};
    await apply([{op:'html_set',page_id:'free-1',html:'<p>SECRET-WORDS</p>'},{op:'html_set',page_id:'free-2',html:'<p>SECRET-PRICE</p>'}]);
    await page.evaluate(async()=>{const s=(window as any).scene;s.control({action:'choice-make',board:s.open().id,page:'free-0',shown:s.shown(),reason:'Because it is clear'});});await page.mouse.click(20,20);
    assert.equal(await page.evaluate('scene.choice()'),'chosen');
    await apply([{op:'delete_page',page_id:'free-1'},{op:'html_set',page_id:'free-2',html:'<p>public</p>'}]);
    const words=async(more={})=>{const reply=await run('export',{format:'files',...more});assert.match(String(reply.saved),/\.zip$/,JSON.stringify(reply));const files=unzipSync(new Uint8Array(await page.evaluate(()=>(window as any).__saved.at(-1))));return Object.values(files).map(b=>strFromU8(b)).join('\n');};
    const plain=await words();
    assert.equal(/SECRET/.test(plain),false);assert.match(plain,/Their reason: "Because it is clear"/);
    assert.equal(/SECRET-WORDS/.test(await words({include_history:true})),true);
  }finally{await desk.close();}
});

test('the line that an agent\'s file carries the history is seen while another agent is asking to edit',async()=>{
  const desk=await keyboardBrowser();
  try{
    const {page}=desk;await page.addInitScript(desktop);await page.goto('http://localhost/');await page.waitForFunction(()=>Boolean((window as any).aphroditeAgent));
    await page.route('**/assets/*',route=>route.fulfill({body:Buffer.from('iVBORw0KGgo=','base64'),contentType:'image/png'}));
    await page.evaluate('scene.board()');await page.evaluate("scene.resetDoor(['claude-code'],false)");
    const done=await page.evaluate("scene.titleEdit('Changed by an agent')") as {ok?:boolean};assert.equal(done.ok,true,JSON.stringify(done));
    // The save dialog is up when the other one asks.
    await page.evaluate(()=>{const w=window as any;w.__picking=new Promise<void>(r=>{w.__picked=r;});w.__exported=w.aphroditeAgent.run('export',{format:'files',include_history:true},'claude-code','loopback');});
    await page.evaluate('scene.request()');await page.locator('.ask-dialog').waitFor();
    const reply=await page.evaluate(()=>{const w=window as any;w.__picked();return w.__exported;}) as Record<string,unknown>;
    assert.match(String(reply.history),/deleted/,JSON.stringify(reply));
    assert.equal(await page.locator('.ask-dialog').count(),1,'the request is still waiting');
    assert.match(await page.locator('#toast').innerText(),/change history|변경 기록/);
  }finally{await desk.close();}
});

test('a board nothing has changed on is asked nothing about a history',async()=>{
  await openExport();assert.equal(await rig.page.locator(choice).count(),0);
});

test('a duplicate starts with no history, undoes its own changes, and leaves the first board its own',async()=>{
  const {page}=rig;await changed();const id=(await board()).id,read=await page.evaluate("aphroditeAgent.run('contract',{},'claude-code','loopback')") as {revision:string};
  await page.evaluate('scene.home()');
  const entries=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)!).entries.map((e:any)=>e.project),LIBRARY_KEY);
  await page.locator(`[data-project-id="${id}"] .folio-more > summary`).click();
  await page.locator(`[data-project-id="${id}"] [data-action="hub-duplicate"]`).click();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)!).entries.length===2,LIBRARY_KEY);
  const all=await entries(),copy=all.find((p:any)=>p.id!==id),first=all.find((p:any)=>p.id===id);
  assert.equal(copy.ledger,undefined);assert.equal(copy.approvedFingerprint,undefined);assert.equal(first.ledger.changes.length,1);
  assert.equal(copy.pages[0].blocks[0].title,'Changed by an agent','the design is the one that was duplicated');
  await page.locator(`[data-project-id="${copy.id}"] [data-action="hub-open"]`).first().click();await page.locator('.ui-rail').waitFor();
  await page.evaluate("scene.resetDoor(['claude-code'],false)");
  const stale=await page.evaluate(revision=>(window as any).aphroditeAgent.run('apply',{reason:'Meant for the first board',base_revision:revision,patch:[{op:'set',on:'project',field:'brief',value:'Meant for the first board'}]},'claude-code','loopback'),read.revision) as {status?:number;error?:string;changes?:unknown[]};
  assert.equal(stale.status,409,JSON.stringify(stale));assert.match(stale.error!,/is not one of this board's/);assert.deepEqual(stale.changes,[],'a revision read on the first board is none of the duplicate\'s');
  const was=(await board()).pages.length,pages=(n:number)=>page.waitForFunction(n=>JSON.parse((window as any).scene.boardJson()).pages.length===n,n,{timeout:10_000});
  await page.keyboard.press('Meta+k');await page.locator('#command-search').fill('Duplicate');await page.keyboard.press('Enter');await pages(was+1);
  assert.equal((await board()).ledger.changes.length,1,'its history begins with its own first change');
  await page.keyboard.press('Meta+z');await pages(was);
});
