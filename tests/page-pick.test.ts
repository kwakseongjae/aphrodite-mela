import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N5 (owner 12/02): a page is selected by its name, apart from being the open page; its size is the width menu; 이 페이지만 보기 lives in the card, its "…" and 빠른 실행. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{const {page}=rig;if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.board()');});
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

/* 0.3-SF: whichever way the card was opened, the page it shows wears the ring and the blue name, and no other page does. */
const rings=()=>rig.page.locator('.space-frame.is-picked').evaluateAll(all=>all.map(el=>(el as HTMLElement).dataset.pageId));
const picked=(id:string)=>rig.page.waitForFunction(id=>document.querySelector('#app')?.getAttribute('data-page-picked')===id,id,{timeout:5_000});
const press=async(selector:string,options={})=>{await rig.page.evaluate('scene.settle()');await rig.page.locator(selector).first().click(options);};
const shield=(id:string)=>press(`.space-frame[data-page-id="${id}"] .board-shield`,{position:{x:40,y:40}});
async function marked(id:string,why:string,rows=0){
  await picked(id).catch(()=>assert.fail(`${why}: no page is marked`));
  assert.deepEqual(await rings(),[id],`${why}: that page and only that page`);
  assert.equal(await rig.page.locator(`.space-frame[data-page-id="${id}"]`).evaluate(el=>getComputedStyle(el).outlineStyle),'solid',`${why}: the ring is drawn`);
  const seen=await rig.page.locator(`.space-frame[data-page-id="${id}"]`).evaluate(el=>parseFloat(getComputedStyle(el).outlineWidth)*Number(document.querySelector<HTMLElement>('#app')!.dataset.camera!.split(',')[2]));
  assert.ok(seen>=1.5&&seen<=2.5,`${why}: the ring is ${seen}px on screen, whatever the zoom`);
  assert.equal(await colour(`.space-frame[data-page-id="${id}"] .ui-frame-name`),await token('--ui-select-text'),`${why}: its name is blue`);
  assert.equal(await rig.page.locator('.studio').getAttribute('data-card'),'shown',`${why}: the card is open`);
  assert.equal(await rig.page.locator('.ui-frame-card .ui-card-page').count(),rows,`${why}: the page's own rows come with its name alone`);
}
async function unmarked(why:string){await picked('').catch(()=>assert.fail(`${why}: a page is still marked`));assert.deepEqual(await rings(),[],why);}

test('the page whose card is open is marked, by its body, its name or the icon beside it, and the mark follows the next one picked',async()=>{
  const {page}=rig;await page.evaluate("scene.freePages(['One','Two','Three'])");
  assert.deepEqual(await rings(),[],'nothing is picked as the board opens');
  await shield('free-0');await marked('free-0','the open page, by its body');
  await shield('free-1');await marked('free-1','another page, by its body');
  await press('.space-frame[data-page-id="free-2"] .frame-name svg, .space-frame[data-page-id="free-2"] .frame-name i');await marked('free-2','another page, by its icon',1);
  await press('.space-frame[data-page-id="free-0"] .ui-frame-name');await marked('free-0','another page, by its name',1);
  await page.keyboard.press('Escape');await unmarked('the card closed');await shield('free-0');await marked('free-0','the same page, by its body');
});

test('the mark goes when the card closes, and comes with the card opened from the layers or from Quick actions',async()=>{
  const {page}=rig;await page.evaluate("scene.freePages(['One','Two'])");
  await shield('free-1');await marked('free-1','by its body');
  await page.keyboard.press('Escape');await unmarked('Escape closes the card');
  await shield('free-1');await marked('free-1','picked again');
  await page.locator('#canvas-scroll').click({position:{x:720,y:860}});await unmarked('a press on the empty board');
  await page.evaluate("scene.view('layers')");
  await page.locator('.pages-list [data-action="page"][data-id="free-0"]').click();await marked('free-0','from the layers');
  await page.keyboard.press('Escape');await unmarked('closed again');
  await page.keyboard.press('Meta+k');await page.locator('#command-search').fill('Show properties');await page.keyboard.press('Enter');
  await marked('free-0','from Quick actions');
});

test('a pinned card stays when nothing is picked, and marks no page then',async()=>{
  const {page}=rig;await page.evaluate("scene.freePages(['One','Two'])");
  await shield('free-0');await marked('free-0','by its body');
  await page.locator('.ui-frame-card [data-action="card-pin"]').click();await marked('free-0','pinned');
  await page.locator('#canvas-scroll').click({position:{x:720,y:860}});await unmarked('a press on the empty board');
  assert.equal(await page.locator('.studio').getAttribute('data-card'),'shown','the pinned card stays');
  await shield('free-1');await marked('free-1','picked under a pinned card');
});

test('a board opened again, or its duplicate, shows no page as picked, a pinned card included',async()=>{
  const {page}=rig;await page.evaluate("scene.freePages(['One','Two'])");await page.evaluate('scene.saveHome()');const id=(await board()).id;
  const byName=async()=>{await press('.space-frame[data-page-id="free-1"] .ui-frame-name');await marked('free-1','by its name',1);};
  const home=async()=>{await page.locator('.ui-cluster [data-action="home"]').click();await page.locator('#project-grid').waitFor();};
  const open=async(id:string,why:string,card='hidden')=>{
    await page.locator(`[data-project-id="${id}"] [data-action="hub-open"]`).first().click();await page.locator('.ui-rail').waitFor();
    await unmarked(why);assert.equal(await page.locator('.ui-card-page').count(),0,`${why}: no rows of a page nobody pressed`);assert.equal(await page.locator('.studio').getAttribute('data-card'),card,why);
  };
  await byName();await home();await open(id,'the same board opened again');
  await byName();await home();
  await page.locator(`[data-project-id="${id}"] .folio-more > summary`).click();await page.locator(`[data-project-id="${id}"] [data-action="hub-duplicate"]`).click();
  const copy=await page.locator(`#project-grid [data-project-id]:not([data-project-id="${id}"])`).first().getAttribute('data-project-id');
  await open(copy!,'its duplicate, whose pages have the same ids');
  await byName();await press('.ui-frame-card [data-action="card-pin"]');await home();await open(copy!,'with the card pinned','shown');
});

test('the mark is off while the board is shown alone and while the card is on its way out',async()=>{
  const {page}=rig;await page.evaluate("scene.freePages(['One','Two'])");
  await shield('free-0');await marked('free-0','by its body');
  await page.keyboard.press('Meta+Shift+Backslash');await page.locator('.studio[data-panel="bare"]').waitFor();await unmarked('the board alone, with no card beside it');
  await page.keyboard.press('Meta+Shift+Backslash');await marked('free-0','and back with its card');
  const leaving=page.waitForFunction(()=>document.querySelector<HTMLElement>('.studio')!.dataset.card==='leaving'&&!document.querySelector('.space-frame.is-picked'),undefined,{timeout:3_000});
  await page.locator('#canvas-scroll').click({position:{x:720,y:860}});await leaving.catch(()=>assert.fail('the ring stayed on while the card was leaving'));
});
