import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import type {Page} from 'playwright-core';
import {keyboardBrowser} from './support/keyboard-browser';
import {atRest} from './support/pace';

/* What the app says in passing never lies on a control of an open dialog or menu, and never takes a press meant for one; and a row of
   빠른 실행 is the one the words typed ask for from the moment they are typed, so a press on it is never lost to a list drawn late. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
const open=async(size:{width:number;height:number})=>{const {page}=rig;await page.setViewportSize(size);if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.goto('http://localhost/');await page.evaluate(()=>localStorage.setItem('aphrodite-ui-language','ko'));await page.goto('http://localhost/');
  await page.evaluate("scene.board('여름밤 영화제')");await page.evaluate("scene.freePages(['하나','둘','셋'])");await page.evaluate("scene.edit()");return page;};
const lines=['페이지를 내보냈어요','스크립트를 포함해 페이지를 내보냈습니다. '.repeat(6).trim(),'저장할 자리가 모자라 전에 고른 것에 남겨 둔 페이지를 비웠어요: '+'‘아주 긴 이름의 보드’ 12장, '.repeat(12)];
const say=(page:Page)=>page.evaluate(lines=>(window as any).scene.notices(lines),lines);
const act=(page:Page,action:string)=>page.evaluate(action=>{void (window as any).scene.act({action},false);},action);
/** Each control in `root` that can be seen, and what a press on its middle would reach when that is a notice. */
const taken=(page:Page,root:string)=>page.evaluate(root=>[...document.querySelectorAll<HTMLElement>(root)].flatMap(r=>[...r.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,summary,[role=menuitem]')]).filter(el=>el.checkVisibility({visibilityProperty:true})).flatMap(el=>{const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,within=el.closest(root)!.getBoundingClientRect();/* scrolled out of a list, it is not there to press */if(y>within.bottom)return [];const hit=document.elementFromPoint(x,y);return hit?.closest('#toast')?[el.dataset.action||el.textContent!.trim().slice(0,20)]:[];}),root);
const dialogs:Record<string,(page:Page)=>Promise<unknown>>={
  ...Object.fromEntries(Object.entries({confirm:'confirm',quick:'quick',keys:'keys',middle:false,wide:true}).map(([name,size])=>['a full dialog, '+name,(page:Page)=>page.evaluate(size=>(window as any).scene.dialog(size),size)])),
  ...Object.fromEntries(['commands','export','brand-kit','storage-info','project','page-menu','new-frame','new-project','agent-connect','settings','shortcuts','language-settings'].map(a=>[a,(page:Page)=>act(page,a)])),
  'first run':page=>page.evaluate('scene.welcome()'),
};
for(const size of [{width:900,height:620},{width:1440,height:900}])test(`no notice lies on an open dialog, however tall it is and however much is said, at ${size.width} by ${size.height}`,async()=>{
  const page=await open(size),wrong:string[]=[];
  for(const [name,go] of Object.entries(dialogs)){
    await go(page);await say(page);await atRest(page);
    const at=await page.evaluate(()=>{return {dialog:document.querySelector('#modal-root > :last-child .modal')!.getBoundingClientRect().toJSON() as DOMRect,notes:[...document.querySelectorAll('#toast .ui-toast')].filter(el=>el.checkVisibility()).map(el=>el.getBoundingClientRect().toJSON() as DOMRect),quick:!!document.querySelector('.ui-quick')};});
    if(!at.notes.length)wrong.push(name+': the notice is not seen');
    for(const n of at.notes)if(n.top<at.dialog.bottom&&n.left<at.dialog.right&&n.right>at.dialog.left)wrong.push(`${name}: a notice from ${Math.round(n.top)} over a dialog to ${Math.round(at.dialog.bottom)}`);else if(n.bottom>size.height||n.left<0||n.right>size.width)wrong.push(name+': the notice is cut by the window');
    // The room is only what a tall dialog gives up: any other stands in the middle as before.
    if(!at.quick&&at.dialog.top>33&&Math.abs(at.dialog.top+at.dialog.bottom-size.height)>1.5)wrong.push(`${name}: not in the middle, ${JSON.stringify(at.dialog)}`);
    wrong.push(...(await taken(page,'#modal-root .modal')).map(what=>name+': a press on '+what));
    await page.evaluate('scene.close()');
  }
  assert.deepEqual(wrong,[]);
});
test('no notice takes a press from an open menu, on the board, in a dialog or on Home',async()=>{
  const size={width:900,height:620},page=await open(size),wrong:string[]=[];await say(page);
  await page.locator('.space-frame[data-page-id="free-1"] .frame-name').click();await page.locator('.studio[data-card-arriving="false"][data-card="shown"]').waitFor();
  const ids=await page.evaluate(()=>[...new Set([...document.querySelectorAll<HTMLElement>('[data-pop]')].filter(el=>el.checkVisibility({visibilityProperty:true,opacityProperty:true})).map(el=>el.dataset.pop!))]);assert.ok(ids.length>6,ids.join());
  for(const id of ids){await page.locator(`[data-pop="${id}"]:visible`).first().click();await atRest(page);assert.equal(await page.locator('.ui-pop').count(),1,id);wrong.push(...(await taken(page,'.ui-pop')).map(what=>id+': '+what));await page.keyboard.press('Escape');}
  await act(page,'new-frame');await page.locator('.modal .menu-select summary').click();await atRest(page);wrong.push(...(await taken(page,'.menu-select-list')).map(what=>'size: '+what));await page.evaluate('scene.close()');
  await page.evaluate(()=>(window as any).scene.manyBoards(Array.from({length:12},(_,b)=>[{name:'Page '+b,html:'<h1>Board</h1>'}])));await say(page);
  // Every card's menu, with the card brought to the foot of the window, where the notices are.
  for(let i=0;i<12;i++){const card=page.locator('.folio-card').nth(i);await card.evaluate(el=>el.scrollIntoView({block:'end'}));await card.hover();await card.locator('.folio-more > summary').click();await atRest(page);wrong.push(...(await taken(page,'.folio-more[open] .folio-menu')).map(what=>'card '+i+': '+what));await page.keyboard.press('Escape');}
  assert.deepEqual(wrong,[]);
});
test('the rows of 빠른 실행 are those of the words from the moment they are typed: one pressed at any time after, or held, runs',async()=>{
  for(const [before,held] of [[0,0],[95,0],[0,95],[200,0]] as const){
    const page=await open({width:1440,height:900});await act(page,'commands');await page.waitForFunction(()=>document.activeElement?.id==='command-search');
    await page.keyboard.insertText('export');
    const rows=()=>page.evaluate(()=>[...document.querySelectorAll<HTMLElement>('#command-list [data-palette]')].map(el=>el.dataset.action+':'+Math.round(el.getBoundingClientRect().top)).join());
    const at=await page.evaluate(()=>{const r=document.querySelector('#command-list [data-action="export"]')!.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};}),was=await rows();
    await page.waitForTimeout(before);assert.equal(await rows(),was,'the list does not change under the pointer');
    await page.mouse.move(at.x,at.y);await page.mouse.down();await page.waitForTimeout(held);await page.mouse.up();
    await page.locator('[data-export-carried]').waitFor({state:'attached',timeout:5_000}).catch(()=>assert.fail(`pressed ${before} ms after typing, held ${held}: nothing opened`));
  }
});
