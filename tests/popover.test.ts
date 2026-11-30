import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N4: one popover for every menu (owner 11/30: "눌렀을 때 나오는 옵션 모달"): placement and closing rules, focus back to the trigger. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');await rig.page.evaluate('scene.board()');});
const trigger=()=>rig.page.locator('.help-fab > [data-pop="help"]');
const menu=()=>rig.page.locator('.ui-pop[data-pop-menu="help"]');
const focused=()=>rig.page.evaluate(()=>{const el=document.activeElement as HTMLElement;return el?.dataset.pop??el?.dataset.action??el?.tagName;});

test('a press opens the menu by its trigger, inside the window, and a second press closes it',async()=>{
  const {page}=rig;
  await trigger().click();
  assert.equal(await menu().count(),1);
  assert.equal(await trigger().getAttribute('aria-expanded'),'true');
  assert.equal(await menu().getAttribute('role'),'menu');
  const [t,m]=await Promise.all([trigger().boundingBox(),menu().boundingBox()]);
  assert.ok(m!.y>=t!.y+t!.height,'it opens below a trigger at the top of the window');
  assert.ok(m!.x>=0&&m!.x+m!.width<=1440&&m!.y>=0,'and stays in the window');
  assert.ok(await menu().locator('[data-action="tour-start"]').count(),'the rows are the help rows');
  await trigger().click();
  assert.equal(await menu().count(),0);
  assert.equal(await trigger().getAttribute('aria-expanded'),'false');
});

test('opened from the keyboard, the first row takes the focus, the arrows move it, and Escape gives it back to the trigger',async()=>{
  const {page}=rig;
  await trigger().focus();await page.keyboard.press('Enter');
  assert.equal(await menu().count(),1);
  const rows=await menu().locator('.ui-menu-item').evaluateAll(els=>els.map(e=>(e as HTMLElement).dataset.action??e.textContent));
  assert.equal(await focused(),rows[0]);
  await page.keyboard.press('ArrowDown');assert.equal(await focused(),rows[1]);
  await page.keyboard.press('ArrowUp');await page.keyboard.press('ArrowUp');assert.equal(await focused(),rows[rows.length-1],'it wraps');
  await page.keyboard.press('Home');assert.equal(await focused(),rows[0]);
  await page.keyboard.press('Escape');
  assert.equal(await menu().count(),0);
  assert.equal(await focused(),'help');
});

test('a row runs its action through the dispatcher and the menu closes; a press outside closes it too',async()=>{
  const {page}=rig;
  await trigger().click();
  await menu().locator('[data-action="language-settings"]').click();
  assert.equal(await menu().count(),0);
  assert.ok(await page.locator('#language-settings-form').isVisible(),'the language dialog opened');
  await page.keyboard.press('Escape');
  await trigger().click();
  await page.mouse.click(700,450);
  assert.equal(await menu().count(),0);
});

test('a theme picked in the menu is marked in place, and the menu stays to show it',async()=>{
  const {page}=rig;
  await trigger().click();
  await menu().locator('[data-scheme="dark"]').click();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark');
  assert.equal(await menu().count(),1,'the menu stays open on the theme it shows');
  assert.equal(await menu().locator('[data-scheme="dark"]').getAttribute('aria-checked'),'true');
  assert.equal(await menu().locator('[data-scheme="light"]').getAttribute('aria-checked'),'false');
});

test('with reduced motion the menu appears without a fade',async()=>{
  const {page}=rig;
  await page.emulateMedia({reducedMotion:'reduce'});
  await trigger().click();
  assert.equal(await menu().evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
  await page.emulateMedia({reducedMotion:null});
});

test('from the keyboard, a theme row keeps the menu open and hands the focus to the new mark',async()=>{
  const {page}=rig;
  await trigger().focus();await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(()=>(document.activeElement as HTMLElement).dataset.scheme),'dark');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark');
  assert.equal(await menu().count(),1);
  assert.equal(await page.evaluate(()=>{const el=document.activeElement as HTMLElement;return el.dataset.scheme+':'+el.getAttribute('aria-checked')+':'+!!el.closest('.ui-pop');}),'dark:true:true');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(()=>(document.activeElement as HTMLElement).dataset.scheme),'light','the arrows still move');
});

test('a disabled trigger and a disabled submenu refuse pointer and keyboard presses',async()=>{
  const {page}=rig;
  await trigger().evaluate(el=>el.setAttribute('aria-disabled','true'));await trigger().click({force:true});
  assert.equal(await menu().count(),0);
  const more=page.locator('[data-pop="rail-more"]');await more.press('Enter');
  const sub=page.locator('.ui-pop [data-sub]');await sub.evaluate(el=>el.setAttribute('aria-disabled','true'));
  await sub.focus();await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('[data-pop-menu="theme"]').count(),0);
  await sub.click({force:true});assert.equal(await page.locator('[data-pop-menu="theme"]').count(),0);
});
