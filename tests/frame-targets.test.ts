import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {keyboardBrowser} from './support/keyboard-browser';
import {agentCommandRefusal} from '../src/agent/commands.mjs';
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{
  const {page}=rig;await page.goto('http://localhost/');await page.evaluate(()=>localStorage.clear());
  await page.reload();await page.evaluate('scene.sample()');
  await page.evaluate('scene.board()');
});
const board=async()=>JSON.parse(await rig.page.evaluate('scene.boardJson()') as string);
async function quick(action:string){
  const {page}=rig;await page.keyboard.press('Meta+k');await page.locator('#command-search').fill(action);
  await page.locator('#command-list [data-action="'+action+'"]').first().click();
}
async function openFilePicker(kind='pick-html'){
  const {page}=rig;await page.locator('.ui-rail [data-pop="rail-file"]').click();
  const [file]=await Promise.all([page.waitForEvent('filechooser'),page.locator('.ui-pop [data-action="'+kind+'"]').click()]);
  return file;
}
async function finishChoice(file:Awaited<ReturnType<typeof openFilePicker>>,html:string){
  const dir=await mkdtemp(join(tmpdir(),'n4-import-'));
  try{
    const path=join(dir,'article.html');await writeFile(path,html);
    await file.setFiles(path);
    await rig.page.locator('[data-upload]').waitFor({state:'detached'});
  }finally{await rm(dir,{recursive:true,force:true});}
}
test('the imported page shown over a hidden starter is the one duplicated from its card',async()=>{
  const {page}=rig;await page.evaluate('scene.board("Import destination")');
  const file=await openFilePicker();
  await finishChoice(file,'<title>Article</title><p>A page</p>');
  const before=await board(),imported=before.pages.find((p:{kind:string})=>p.kind==='html');
  assert.ok(imported,await page.locator('#toast').innerText());assert.notEqual(imported.id,before.activePageId);
  await quick('card-tab');
  assert.match(await page.locator('.card-body').innerText(),/Article/);
  await page.waitForFunction(()=>document.querySelector('.studio')?.getAttribute('data-card-arriving')==='false');
  await page.locator('[data-pop="card-more"]').click();
  await page.locator('.ui-pop [data-action="duplicate-page"]').click();
  const after=await board();assert.equal(after.pages.length,before.pages.length+1);
  assert.equal(after.pages.at(-1).html,imported.html);
  assert.equal(after.pages.at(-1).name,imported.name+' copy');
});

test('the card menu closes when a connected writer selects a different page',async()=>{
  const {page}=rig;await page.evaluate('scene.mark()');
  await quick('card-tab');
  await page.waitForFunction(()=>document.querySelector('.studio')?.getAttribute('data-card-arriving')==='false');
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await page.locator('[data-pop="card-more"]').click();
  assert.ok(await page.locator('[data-pop-menu="card-more"]').isVisible());
  const a=await board(),id=a.pages.find((p:{id:string})=>p.id!==a.activePageId).id;
  const answer=await page.evaluate(async id=>{const rev=(await (window as any).aphroditeAgent.run('state')).revision;return (window as any).aphroditeAgent.run('act',{action:'page',data:{id},reason:'Show the other page',base_revision:rev},'astra');},id);
  assert.ok(answer.ok,JSON.stringify(answer));assert.equal((await board()).activePageId,id);
  assert.equal(await page.locator('[data-pop-menu="card-more"]').count(),0);
});

test('a disabled palette row stays disabled for the person while agent command is refused 403 and act undo reports nothing to undo',async()=>{
  const {page}=rig;await page.evaluate('scene.board("Empty")');await page.evaluate('scene.mark()');
  const was=await board();
  await page.keyboard.press('Meta+k');
  const row=page.locator('[data-palette][data-action="undo"]');
  assert.equal(await row.getAttribute('aria-disabled'),'true');
  const why=await row.locator('.ui-quick-why').innerText();
  assert.match(why,/nothing to undo/i);
  await page.keyboard.press('Escape');
  const got=await page.evaluate(()=>(window as any).aphroditeAgent.run('command',{query:'Undo',reason:'Undo nothing'},'astra'));
  assert.equal(got.status,403);assert.equal(got.error,agentCommandRefusal);assert.doesNotMatch(String(got.error??''),/\bpalette\b/i);assert.deepEqual(await board(),was);
  const rev=await page.evaluate(async()=>(await (window as any).aphroditeAgent.run('state')).revision);
  const actUndo=await page.evaluate((r)=>(window as any).aphroditeAgent.run('act',{action:'undo',data:{seq:'1'},reason:'Undo nothing',base_revision:r},'astra'),rev);
  assert.equal(actUndo.status,409);assert.match(String(actUndo.error??''),/nothing to undo/i);assert.deepEqual(await board(),was);
});

test('allow and disconnect repaint the conversation panel immediately',async()=>{
  const {page}=rig;await page.locator('#view-chat').click();
  assert.ok(await page.locator('.ui-frame-chat-none').isVisible());
  await page.evaluate('scene.request()');await page.locator('[data-action="ask-allow"]').click();
  assert.ok(await page.locator('.ui-frame-chat').isVisible());
  await page.locator('.ui-frame-chat [data-action="agent-connect"]').click();
  await page.locator('.modal [data-action="agent-connect-toggle"]').click();await page.keyboard.press('Escape');
  assert.ok(await page.locator('.ui-frame-chat-none [data-action="agent-connect"]').isVisible());
});
test('the board has no request box, and an agent is connected from the conversation panel, the more menu or 빠른 실행',async()=>{
  const {page}=rig,connect=page.locator('.modal [data-action="agent-connect-toggle"]');
  assert.equal(await page.locator('#request-text, .ui-bar, .ui-frame-bottom, [data-action="request-copy"], [data-action="request-focus"]').count(),0);
  await page.keyboard.press('Meta+l');
  assert.equal(await page.evaluate(()=>document.activeElement?.matches('input,textarea')??false),false,'⌘L goes nowhere');
  await page.keyboard.press('Meta+k');await page.locator('#command-search').fill('zzqqxx');await page.locator('.ui-quick-none').waitFor();
  assert.equal(await page.locator('#command-list button').count(),0,'words nothing answers to offer no row');
  await page.keyboard.press('Enter');await page.keyboard.press('Escape');
  await page.locator('#view-chat').click();
  const ways:[string,()=>Promise<unknown>][]=[
    ['the conversation panel',()=>page.locator('.ui-frame-chat-none [data-action="agent-connect"]').click()],
    ['the more menu',async()=>{await page.locator('.ui-rail [data-pop="rail-more"]').click();await page.locator('.ui-pop [data-action="agent-connect"]').click();}],
    ['빠른 실행',()=>quick('agent-connect')],
  ];
  for(const [way,go] of ways){await go();assert.ok(await connect.isVisible(),way);await page.keyboard.press('Escape');assert.equal(await connect.count(),0);}
  await page.keyboard.press('Meta+Shift+Backslash');await page.waitForTimeout(250);
  await quick('agent-connect');assert.ok(await connect.isVisible(),'board alone');
});
test('the HTML picker reports the actual omissions and the board page limit',async()=>{
  const {page}=rig;
  await finishChoice(await openFilePicker(),'<img src="https://example.invalid/image.png"><img src="missing.png">');
  let message=await page.locator('#toast').innerText();
  assert.match(message,/1 remote reference/);assert.match(message,/missing.png/);
  await page.evaluate('scene.fillPages()');const before=await board();
  await finishChoice(await openFilePicker(),'<p>Full board</p>');
  message=await page.locator('#toast').innerText();
  assert.match(message,/article.html/);assert.match(message,/page limit/);assert.deepEqual(await board(),before);
});
test('a file chosen after switching boards lands on neither board',async()=>{
  const file=await openFilePicker();
  await rig.page.evaluate('scene.board("Another")');const before=await board();
  await finishChoice(file,'<p>Late page</p>');assert.deepEqual(await board(),before);
  assert.match(await rig.page.locator('#toast').innerText(),/board changed/i);
});

test('section export and deleting the only page each have a reason',async()=>{
  const {page}=rig;await page.evaluate('scene.onePage()');
  await quick('card-tab');await page.locator('[data-pop="card-more"]').press('Enter');
  for(const name of ['download-page-html','delete-page']){
    const row=page.locator('.ui-pop [data-action="'+name+'"]');
    assert.equal(await row.getAttribute('aria-disabled'),'true',name);
    assert.match(await row.getAttribute('data-why')??'',/\S/);
  }
});
test('Properties opens from the bare board and a picture has no enabled Code row',async()=>{
  const {page}=rig;await page.evaluate('scene.item("media")');
  await page.keyboard.press('Meta+Shift+Backslash');await quick('card-tab');
  assert.equal(await page.locator('.studio').getAttribute('data-card'),'shown');
  await page.keyboard.press('Meta+k');await page.locator('#command-search').fill('card-tab');const code=page.locator('[data-palette][data-tab="code"]');
  assert.equal(await code.getAttribute('aria-disabled'),'true');
  assert.match(await code.locator('.ui-quick-why').innerText(),/picture|video/i);
});
test('a free frame shows its height and both zero coordinates',async()=>{
  const {page}=rig;await page.evaluate('scene.item("html")');await quick('card-tab');
  const facts=await page.locator('.ui-props-row').allInnerTexts();
  for(const fact of [/^X\s*0$/,/^Y\s*0$/,/^H\s*456$/])assert.ok(facts.some(f=>fact.test(f)),fact+' in '+JSON.stringify(facts));
});

test('a block removed by a writer leaves usable page controls for the page still shown',async()=>{
  const {page}=rig;await page.evaluate('scene.pick()');
  const id=await page.locator('#app').getAttribute('data-selected-id');assert.ok(id);
  await page.evaluate('scene.item("media")');
  await page.locator('[data-pop="card-more"]').press('Enter');
  await page.locator('.ui-pop [data-action="page-menu"]').press('Enter');
  assert.ok(await page.locator('#page-rename-form').isVisible());
});

test('a picture picker keeps the board of the original press before storing any file',async()=>{
  const {page}=rig;
  await page.evaluate('scene.watchFileWrites()');
  const file=await openFilePicker('pick-media');
  await page.evaluate('scene.board("Another")');const before=await board();
  await file.setFiles('public/brand/apple-mark.png');
  await page.locator('[data-upload]').waitFor({state:'detached'});
  await page.getByText(/board changed while/i).first().waitFor();
  assert.deepEqual(await board(),before);
  assert.equal(await page.evaluate('scene.fileWrites()'),0);
});
