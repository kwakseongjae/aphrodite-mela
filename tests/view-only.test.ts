import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {commands} from '../src/agent/commands.mjs';
import {heldRow,isViewOnly,setViewOnly} from '../src/workspace/view-only';
import {words} from '../src/ui/words';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N4: 보기 전용 holds back the person's own edits, never an agent's, and is never an approval (plan §20.4 rule 3; lead 11/30). */
test('every edit row but going to another page is held back; nothing else is',()=>{
  for(const row of commands)assert.equal(heldRow(row),row.grade==='edit'&&row.id!=='edit.page-switch',row.id);
  assert.ok(!commands.some(r=>r.grade==='human'&&heldRow(r)),'approving is not an edit it holds');
  assert.equal(commands.find(r=>r.id==='chrome.view-only')?.author,'person-only','only the person switches it');
});
test('it is kept per board and says whose edits it stops in one sentence',()=>{
  const m=new Map<string,string>(),s={getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);}};
  setViewOnly(s,'a',true);assert.ok(isViewOnly(s,'a'));assert.ok(!isViewOnly(s,'b'));setViewOnly(s,'a',false);assert.ok(!isViewOnly(s,'a'));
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
  await page.locator('.space-frame.active [data-block-id]').first().click();
  const field=page.locator('.inspector textarea[data-field="title"]');
  if(await field.count()){await field.fill('Changed by hand');await field.blur();await page.waitForTimeout(100);assert.equal(await board(),was,'typing is held back');}
  await page.evaluate('scene.view("layers")');
  const other=await page.evaluate(()=>[...document.querySelectorAll<HTMLElement>('.page-row [data-action="page"]')].map(b=>b.dataset.id).find(id=>id!==document.querySelector('#app')!.getAttribute('data-frame')));
  await page.locator(`.page-row [data-action="page"][data-id="${other}"]`).click();
  assert.equal(await page.locator('#app').getAttribute('data-frame'),other,'going to another page still works');
  // The mark opens the board's menu, where the same row switches it off.
  await mark.click();await page.locator('.ui-pop [data-action="view-only"]').click();
  assert.equal(await page.locator('#app').getAttribute('data-view-only'),'false');
  await quick('페이지를 한 줄로 정리');
  assert.notEqual(await board(),was,'with it off, the person edits again');
});

test('an agent allowed to edit still edits while it is on, and approving is untouched by it',async()=>{
  const {page}=rig;
  await quick('보기 전용');
  await page.evaluate('scene.mark()');
  const got=await page.evaluate('scene.titleEdit("Set by the agent")') as {ok?:boolean;error?:string};
  assert.ok(got.ok,JSON.stringify(got));
  assert.match(await board(),/Set by the agent/);
  assert.equal(await page.locator('[data-action="approve"]').count()>0,true);
});
