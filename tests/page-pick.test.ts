import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N5 (owner 12/02): a page is selected by its name, apart from being the open page; its size is the width menu; 이 페이지만 보기 lives in the card, its "…" and 빠른 실행. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{const {page}=rig;if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.board()');page.setDefaultTimeout(4000);});
const board=async()=>JSON.parse(await rig.page.evaluate('scene.boardJson()') as string);
const colour=(sel:string)=>rig.page.locator(sel).first().evaluate(el=>getComputedStyle(el).color);
const token=(name:string)=>rig.page.evaluate(name=>{const p=document.createElement('span');p.style.color=`var(${name})`;document.querySelector('.studio')!.append(p);const c=getComputedStyle(p).color;p.remove();return c;},name);
async function pickPage(){const {page}=rig;await page.locator('.space-frame.active .frame-name').click();await page.waitForFunction(()=>!!document.querySelector('#app')?.getAttribute('data-page-picked'));}

test('pressing the page\'s name selects the page itself; a block selected after it leaves the name in its ordinary colour',async()=>{
  const {page}=rig;const b=await board(),id=b.activePageId;
  assert.notEqual(await colour('.space-frame.active .ui-frame-name'),await token('--ui-select-text'),'an open page is not a selected one');
  await pickPage();
  assert.equal(await page.locator('#app').getAttribute('data-page-picked'),id);
  assert.equal(await page.locator('#app').getAttribute('data-selected-id'),'','no block is selected with it');
  assert.equal(await page.locator('.space-frame.active').evaluate(el=>el.classList.contains('is-picked')),true);
  assert.equal(await colour('.space-frame.active .ui-frame-name'),await token('--ui-select-text'),'its name turns the selection colour');
  assert.equal(await page.locator('.space-frame.active .block-wrap').first().evaluate(el=>getComputedStyle(el).outlineStyle),'dashed','its sections are dotted');
  const rows=page.locator('.ui-frame-card .ui-card-page');
  assert.equal(await rows.isVisible(),true,'the card starts with the page');
  assert.equal(await rows.locator('[data-pop="frame-width"]').count(),1,'its size');
  assert.equal(await rows.locator(`[data-action="page-view"][data-id="${id}"]`).count(),1,'and 이 페이지만 보기');
  await page.locator('.space-frame.active .block-wrap').nth(1).click();
  await page.waitForFunction(()=>!!document.querySelector('#app')?.getAttribute('data-selected-id'));
  assert.equal(await page.locator('#app').getAttribute('data-page-picked'),'');
  assert.notEqual(await colour('.space-frame.active .ui-frame-name'),await token('--ui-select-text'),'a block selected: the name is ordinary');
  assert.equal(await page.locator('.ui-frame-card .ui-card-page').count(),0);
});

test('the size beside the page name is the page width menu: the current width checked, a choice changes it',async()=>{
  const {page}=rig;const id=(await board()).activePageId;
  assert.equal(await page.locator('.space-frame.active .frame-open, .space-frame.active select.frame-preset, .space-frame.active details.menu-select').count(),0,'no eye and no list in the head');
  const size=page.locator('.space-frame.active .ui-frame-size[data-pop="frame-width"]');
  await size.click();
  const menu=page.locator('.ui-pop[data-pop-menu="frame-width"]');
  await menu.waitFor();
  assert.match(await menu.locator('.ui-menu-label').innerText(),/Page width|페이지 너비/);
  assert.equal(await menu.evaluate(m=>{const r=m.getBoundingClientRect();return m.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));}),true,'nothing covers it');
  const on=menu.locator('[role="menuitemradio"][aria-checked="true"]');
  assert.equal(await on.count(),1);assert.equal(await on.locator('.ui-check-mark').count(),1);
  await menu.locator('[role="menuitemradio"][data-preset="tablet"]').click();
  await page.waitForFunction(id=>JSON.parse((window as any).scene.boardJson()).space.frames[id].preset==='tablet',id);
  assert.equal(await menu.count(),0,'the menu closed');
  assert.match(await page.locator('.space-frame.active .ui-frame-size').innerText(),/^834 × /);
});

test('이 페이지만 보기 is in the card of a selected page, first in the card\'s "…", and in 빠른 실행',async()=>{
  const {page}=rig;const id=(await board()).activePageId;
  await pickPage();
  await page.locator(`.ui-card-page [data-action="page-view"][data-id="${id}"]`).click();
  await page.waitForFunction(id=>document.querySelector('#app')?.getAttribute('data-page-view')===id,id);
  await page.locator('[data-action="page-view-close"]').click();
  await page.waitForFunction(()=>document.querySelector('#app')?.getAttribute('data-page-view')==='');
  await page.locator('.space-frame.active .block-wrap').first().click();
  await page.locator('.ui-frame-card [data-pop="card-more"]').click();
  const first=page.locator('.ui-pop[data-pop-menu="card-more"] .ui-menu-item').first();
  assert.equal(await first.getAttribute('data-action'),'page-view');assert.equal(await first.getAttribute('data-id'),id);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();
  assert.equal(await page.locator(`#command-list [data-action="page-view"][data-id="${id}"]`).count(),1);
});
