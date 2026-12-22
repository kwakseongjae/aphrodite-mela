import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {askText} from '../src/editor/ask';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-TN2: asking an AI about a page: one small button, the page it is about, the program, and one button that copies what to paste. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{const {page}=rig;if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.board()');await page.evaluate("scene.freePages(['One','Two','Three'])");
  await page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async t=>{window.copied=t;}}});window.copied=''");});
const pop=()=>rig.page.locator('.ui-pop[data-pop-menu="ask"]');

test('a program connected to the board is told which page to read; a chat is given the page itself',()=>{
  const at={language:'en' as const,board:'Festival',page:'Two',id:'p2',html:'<p>Two</p>'};
  for(const tool of ['claude-code','codex'] as const){const text=askText({...at,tool});assert.match(text,/Festival/);assert.match(text,/page_id: p2/);assert.doesNotMatch(text,/<p>/);}
  for(const tool of ['chatgpt','gemini'] as const){const text=askText({...at,tool});assert.ok(text.endsWith('<p>Two</p>'));assert.doesNotMatch(text,/page_id/);assert.doesNotMatch(askText({...at,tool,html:undefined}),/</,'a picture has no HTML');}
});
test('with no page the request is for a new one: the board for a connected program, a file from a chat',()=>{
  const at={language:'en' as const,board:'Festival'};
  assert.match(askText({...at,tool:'claude-code'}),/new page on the board “Festival”/);assert.match(askText({...at,tool:'gemini'}),/one HTML file/);
});
test('an empty board, and a board with nothing picked, ask for a new page: the button at the top and the empty board open the same thing',async()=>{
  const {page}=rig;
  await page.locator('.ui-cluster-ask').click();await pop().waitFor();assert.match(await pop().locator('.ui-ask-page').innerText(),/New page/,'nothing picked');await page.keyboard.press('Escape');
  await page.evaluate("scene.board('Empty')");
  const ways=page.locator('.board-empty button');assert.deepEqual(await ways.allInnerTexts(),['Ask an AI','Add a file']);
  for(const way of [page.locator('.ui-cluster-ask'),ways.first()]){
    assert.notEqual(await way.getAttribute('aria-disabled'),'true');await way.click();await pop().waitFor();
    assert.match(await pop().locator('.ui-ask-page').innerText(),/New page/);await page.keyboard.press('Escape');assert.equal(await pop().count(),0);
  }
  await ways.first().click();await pop().locator('[data-action="ask-copy"]').click();await page.waitForFunction(()=>(window as any).copied);
  assert.match(await page.evaluate(()=>(window as any).copied),/new page on the board “Empty”/);
});
test('the request is about the page that is picked, by its number and name, and a choice stays open and changes what is copied',async()=>{
  const {page}=rig;await page.locator('.space-frame[data-page-id="free-1"] .frame-name').click();
  await page.locator('.ui-cluster-ask').click();await pop().waitFor();
  assert.match(await pop().locator('.ui-ask-page').innerText(),/2\s*Two/);
  assert.deepEqual(await pop().locator('[data-action="ask-pick"] > span:nth-child(2)').allInnerTexts(),['Claude Code','Codex','ChatGPT','Gemini']);
  assert.equal(await pop().locator('.ui-btn-primary').count(),1);
  await pop().locator('[data-tool="chatgpt"]').click();
  assert.equal(await pop().locator('[data-tool="chatgpt"]').getAttribute('aria-checked'),'true');assert.equal(await pop().locator('[aria-checked="true"]').count(),1);
  await pop().locator('[data-action="ask-copy"]').click();
  await page.waitForFunction(()=>(window as any).copied);
  assert.ok((await page.evaluate(()=>(window as any).copied)).endsWith('<p>Two</p>'));assert.equal(await pop().count(),0,'copied, and closed');
});
test('copying asks nothing of the board: no edit, no connection, no approval',async()=>{
  const {page}=rig,was=await page.evaluate('scene.boardJson()');
  await page.locator('.ui-cluster-ask').click();await pop().locator('[data-action="ask-copy"]').click();await page.waitForFunction(()=>(window as any).copied);
  assert.equal(await page.evaluate('scene.boardJson()'),was);assert.equal(await page.evaluate('scene.approved()'),false);
  await page.locator('.ui-cluster-ask').click();assert.equal(await pop().getByText('Connected',{exact:true}).count(),0,'nobody was let in by it');
  assert.equal(await pop().locator('[data-action="agent-connect"]').count(),1,'and the way to connect is the one the app has');
});
test('pages carry their number where they are named, and a page alone has none',async()=>{
  const {page}=rig;const labels=()=>page.locator('.space-frame .ui-frame-no').allInnerTexts();
  assert.deepEqual(await labels(),['1','2','3']);
  await page.evaluate("scene.view('layers')");assert.deepEqual(await page.locator('.pages-list .ui-frame-no').allInnerTexts(),['1','2','3']);
  await page.evaluate("scene.freePages(['Only'])");assert.deepEqual(await labels(),[]);
});
test('Home draws a board\'s pages small and still: a frame that runs no script and takes no input',async()=>{
  const {page}=rig;
  await page.evaluate('scene.mark()');
  await page.evaluate("scene.board('Festival')");
  const added=await page.evaluate(async()=>{const a=(window as any).aphroditeAgent,rev=(await a.run('state')).revision;return a.run('apply',{ops:[{op:'html_page',name:'A',html:'<p>Hello</p><script>document.body.textContent="ran"<\/script>'}],reason:'Add a page',base_revision:rev},'astra');});
  assert.ok(added.ok,JSON.stringify(added));
  await page.evaluate('scene.home()');
  const frame=page.locator('.folio-card').filter({hasText:'Festival'}).locator('iframe');await frame.waitFor({state:'attached'});
  assert.equal(await frame.getAttribute('sandbox'),'');
  assert.equal(await frame.evaluate(el=>!!el.closest('[inert]')),true);
  assert.equal(await frame.contentFrame().locator('body').innerText(),'Hello');
});
test('a picked page the card would cover even in part is moved clear of it, and never under the panel',async()=>{
  const {page}=rig;const edge=(sel:string)=>page.locator(sel).evaluate(el=>{const r=el.getBoundingClientRect();return {l:r.left,r:r.right,w:r.width};});
  await page.evaluate("scene.freePages(['One','Two'])");
  // The card is as tall as what it holds, so the pages are brought up beside it.
  const top=await page.locator('.space-frame[data-page-id="free-1"]').evaluate(el=>el.getBoundingClientRect().top);await page.mouse.move(700,450);await page.mouse.wheel(0,top-110);await page.waitForTimeout(300);
  const was=await edge('.space-frame[data-page-id="free-1"]');
  await page.locator('.space-frame[data-page-id="free-1"] .frame-name').click();await page.waitForTimeout(900);
  const card=await edge('.ui-frame-card'),now=await edge('.space-frame[data-page-id="free-1"]');
  assert.ok(was.r>card.l&&was.l+was.w/2<card.l,'the card would cover its edge, not its middle');
  assert.ok(now.r<=card.l,JSON.stringify({now,card}));assert.equal(Math.round(now.w),Math.round(was.w),'at the same zoom');
});
test('Settings holds the look, the language and the storage place, and opens from Home, the more menu, Quick actions and ⌘,',async()=>{
  const {page}=rig,dialog=page.locator('#modal-root .ui-settings');
  const close=async()=>{await page.keyboard.press('Escape');assert.equal(await dialog.count(),0);};
  await page.keyboard.press('Meta+Comma');await dialog.waitFor();
  assert.deepEqual(await dialog.locator('.ui-settings-row > span').allInnerTexts(),['Theme','Language','Storage']);
  await dialog.locator('[data-scheme="dark"]').click();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark');assert.equal(await dialog.locator('[data-scheme="dark"]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>(document.activeElement as HTMLElement).dataset.scheme),'dark','the choice keeps the focus');
  await dialog.locator('[data-lang="ko"]').click();assert.equal(await page.locator('#modal-title').innerText(),'설정');await dialog.locator('[data-lang="en"]').click();
  await page.keyboard.press('Meta+Comma');assert.equal(await dialog.count(),0,'the same keys close it');
  await page.locator('[data-pop="rail-more"]').click();await page.locator('.ui-pop [data-action="settings"]').click();await dialog.waitFor();await close();
  await page.keyboard.press('Meta+k');await page.locator('#command-search').fill('settings');await page.keyboard.press('Enter');await dialog.waitFor();await close();
  await page.evaluate('scene.home()');await page.locator('.ui-home-foot [data-action="settings"]').click();await dialog.waitFor();
  await dialog.locator('[data-action="storage-info"]').click();assert.equal(await page.locator('#modal-title').innerText(),'Storage');await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+Comma');await dialog.waitFor();await close();
  assert.equal(await page.locator('.ui-home-foot > div').count(),2,'one row for agents, one for settings');
});
