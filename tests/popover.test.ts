import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N4: one popover for every menu (owner 11/30: "눌렀을 때 나오는 옵션 모달"): placement and closing rules, focus back to the trigger. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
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
  assert.ok(await menu().locator('[data-action="shortcuts"]').count(),'the rows are the help rows');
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
  // No menu holds a submenu today; a row is made one here, so the way they open stays held.
  const sub=page.locator('.ui-pop [data-action="settings"]');await sub.evaluate(el=>{delete (el as HTMLElement).dataset.action;(el as HTMLElement).dataset.sub='zoom';});
  const at=page.locator('.ui-pop [data-sub]');await at.focus();await page.keyboard.press('ArrowRight');assert.equal(await page.locator('[data-pop-menu="zoom"]').count(),1,'it opens while it can');await page.keyboard.press('ArrowLeft');
  await at.evaluate(el=>el.setAttribute('aria-disabled','true'));
  await at.focus();await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('[data-pop-menu="zoom"]').count(),0);
  await at.click({force:true});assert.equal(await page.locator('[data-pop-menu="zoom"]').count(),0);
});

for(const surface of ['quick','request','fatal'] as const)test(surface+' dismisses the menu before presenting its controls',async()=>{
  const {page}=rig;await trigger().press('Enter');assert.ok(await menu().isVisible());
  if(surface==='quick')await page.keyboard.press('Meta+k');
  else await page.evaluate(surface==='request'?'scene.request()':'scene.sheet()');
  await page.locator(surface==='quick'?'#command-search':surface==='request'?'.ask-modal':'.fatal-scrim').waitFor();
  assert.equal(await page.locator('.ui-pop').count(),0);
});
test('Tab and Shift Tab cycle menu rows, and dismissal restores the live trigger',async()=>{
  const {page}=rig;
  for(const cause of ['resize','scroll','redraw']){
    await trigger().press('Enter');
    const rows=menu().locator('.ui-menu-item');assert.ok(await rows.count()>1);
    await page.keyboard.press('Tab');assert.ok(await rows.nth(1).evaluate(el=>el===document.activeElement));
    await page.keyboard.press('Shift+Tab');assert.ok(await rows.first().evaluate(el=>el===document.activeElement));
    if(cause==='resize')await page.setViewportSize({width:1400,height:890});
    if(cause==='scroll'){
      await page.locator('.ui-frame-panel-body').dispatchEvent('scroll');
      assert.ok(await menu().isVisible(),'scrolling a separate panel keeps this trigger in place');
      await page.locator('#canvas-scroll').dispatchEvent('scroll');
    }
    if(cause==='redraw'){await page.evaluate('scene.redraw()');await page.keyboard.press('Escape');}
    await menu().waitFor({state:'detached'});
    assert.ok(await trigger().evaluate(el=>el===document.activeElement),cause);
  }
});

test('the connected mark opens the same keyboard menu as the rail',async()=>{
  const {page}=rig;
  await page.evaluate('scene.mark()');await page.evaluate('scene.home()');
  const trigger=page.locator('.connect-mark [data-pop="connection"]');
  assert.equal(await trigger.count(),1);await trigger.press('Enter');
  const box=page.locator('.ui-pop[data-pop-menu="connection"]');
  assert.ok(await box.isVisible());
  assert.ok(await box.locator('[data-action="agent-disconnect"]').evaluate(el=>document.activeElement===el));
  await page.keyboard.press('Escape');assert.ok(await trigger.evaluate(el=>document.activeElement===el));
});
