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
