import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {keyboardBrowser} from './support/keyboard-browser';
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{
  const {page}=rig;await page.goto('http://localhost/');await page.evaluate(()=>localStorage.clear());
  await page.reload();await page.locator('[data-action="welcome-sample"]').click();
  await page.evaluate('scene.board()');page.setDefaultTimeout(4000);
});
const board=async()=>JSON.parse(await rig.page.evaluate('scene.boardJson()') as string);
async function quick(action:string){
  const {page}=rig;await page.keyboard.press('Meta+k');
  await page.locator('#command-list [data-action="'+action+'"]').first().click();
}
async function chooseHtml(){
  const {page}=rig;await page.locator('.ui-rail [data-pop="rail-file"]').click();
  const [file]=await Promise.all([page.waitForEvent('filechooser'),page.locator('.ui-pop [data-action="pick-html"]').click()]);
  return file;
}
test('the imported page shown over a hidden starter is the one duplicated from its card',async()=>{
  const {page}=rig;await page.evaluate('scene.board("Import destination")');
  const file=await chooseHtml();
  const dir=await mkdtemp(join(tmpdir(),'n4-import-'));
  try{
    const path=join(dir,'article.html');await writeFile(path,'<title>Article</title><p>A page</p>');
    await file.setFiles(path);
    await page.locator('[data-upload]').waitFor({state:'detached'});
  }finally{await rm(dir,{recursive:true,force:true});}
  await page.locator('[data-upload]').waitFor({state:'detached'});
  const before=await board(),imported=before.pages.find((p:{kind:string})=>p.kind==='html');
  assert.ok(imported,await page.locator('#toast').innerText());assert.notEqual(imported.id,before.activePageId);
  await quick('card-tab');
  assert.match(await page.locator('.card-body').innerText(),/Article/);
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
  const answer=await page.evaluate(id=>(window as any).aphroditeAgent.run('act',{action:'page',data:{id},reason:'Show the other page'},'astra'),id);
  assert.ok(answer.ok,JSON.stringify(answer));assert.equal((await board()).activePageId,id);
  assert.equal(await page.locator('[data-pop-menu="card-more"]').count(),0);
});
