import {after,test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject} from '../src/model';
import {newBoard} from '../src/editor/starter';
import {pageCode,pageCodeHtml,SHOWN_CODE} from '../src/editor/page-code';
import {reachable} from './support/surfaces';
import {keyboardBrowser} from './support/keyboard-browser';

const free=(html:string)=>{const p=newBoard('Board');p.pages.push({id:'article',name:'Article',kind:'html',html,blocks:[]});p.activePageId='article';return p;};

test('the code tab of an html page is its own html and one copy button, and nothing about tokens, scenes or prompts',()=>{
  const html='<!doctype html><h1>한 잔</h1><script>alert(1)</script>',p=free(html);
  for(const language of ['en','ko'] as const){
    const shown=pageCodeHtml(p,language);
    assert.deepEqual(reachable(shown),['copy-page-html']);
    assert.ok(shown.includes('&lt;script&gt;alert(1)&lt;/script&gt;'),'shown as words');assert.doesNotMatch(shown,/<script>/);
    assert.doesNotMatch(shown,/token|SCENE|PROMPT|DESIGN|--brand/i);
  }
  assert.equal(pageCode(p,p.pages[1]),html,'copied exactly as it is stored');
});
test('a long page says it is cut, and the words to copy are all of it',()=>{
  const html='<p>'+'가'.repeat(SHOWN_CODE)+'</p>',p=free(html);
  assert.match(pageCodeHtml(p,'ko'),/앞부분만 보여요/);
  assert.equal(pageCode(p,p.pages[1]).length,html.length);
  assert.doesNotMatch(pageCodeHtml(free('<p>short</p>'),'ko'),/앞부분만/);
});
test('a section page shows its exported html, and an empty board says so',()=>{
  const p=initialProject(),shown=pageCodeHtml(p,'en');
  assert.deepEqual(reachable(shown),['copy-page-html']);assert.match(pageCode(p,p.pages[0]),/<main class="design-page/);
  assert.deepEqual(reachable(pageCodeHtml(newBoard('Empty'),'ko')),[]);
});

let rig:Awaited<ReturnType<typeof keyboardBrowser>>|undefined;
after(async()=>{await rig?.close();});
test('the copy button puts the whole of a long page on the clipboard, not the part shown',async()=>{
  rig=await keyboardBrowser();const {page}=rig;
  await page.goto('http://localhost/');await page.evaluate("scene.board('Board')");await page.evaluate("scene.resetDoor(['claude-code'],false)");
  const html='<h1>한 잔</h1><p>'+'가'.repeat(SHOWN_CODE)+'</p><p>the end</p>';
  const made=await page.evaluate(async html=>{const run=(window as any).aphroditeAgent.run,c=await run('contract',{},'claude-code','loopback');return run('apply',{reason:'A long page',base_revision:c.revision,ops:[{op:'html_page',name:'Long',html}]},'claude-code','loopback');},html) as {ok?:boolean};
  assert.equal(made.ok,true,JSON.stringify(made));
  await page.evaluate("window.copied=[];Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copied.push(text);}}});");
  await page.keyboard.press('Meta+k');await page.locator('#command-search').fill('card-tab');await page.locator('#command-list [data-tab="code"]').first().click();
  assert.ok(!(await page.locator('.inspector').innerText()).includes('the end'),'only the first part is shown');
  await page.locator('.inspector [data-action="copy-page-html"]').click();await page.waitForFunction(()=>(window as any).copied.length===1);
  assert.equal(await page.evaluate(()=>(window as any).copied[0]),html);
});
