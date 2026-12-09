import {after,before,beforeEach,test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{
  const {page}=rig;
  if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());
  await page.setViewportSize({width:1440,height:900});
  await page.goto('http://localhost/');
});

async function openSampleDuringDelay(t:TestContext){
  const isolated=await rig.openPage();
  t.after(()=>isolated.close());
  const {page}=isolated;
  await page.setViewportSize({width:1440,height:900});
  await page.goto('http://localhost/');
  await page.clock.pauseAt(new Date('2026-01-01T00:00:00Z'));
  await page.locator('[data-action="welcome-sample"]').click();
  await page.locator('.space-frame.active').waitFor();
  assert.equal(await page.locator('.tour-card').count(),0);
  return page;
}

async function assertFirstTourVisible(page=rig.page){
  assert.equal(await page.locator('#app').getAttribute('data-onboarding'),'tour-pending');
  assert.ok(await page.locator('.tour-card').isVisible());
}

test('the agent tour step follows the visible connection control on a sample board',async()=>{
  const {page}=rig;
  await page.locator('[data-action="welcome-sample"]').click();
  const card=page.locator('.tour-card');
  await card.waitFor();
  const next=card.locator('[data-action="tour-next"]');
  while(await next.count())await next.click();
  assert.equal(await page.locator('#app').getAttribute('data-tour'),'agent');
  const anchor=page.locator('.tour-target');
  assert.equal(await anchor.evaluate(el=>el.matches('.ui-bar [data-action="agent-connect"]')),true,'the request bar carries the connection control');
  await anchor.click();
  await page.locator('#modal-root [data-action="agent-connect-toggle"]').click();
  await page.keyboard.press('Escape');
  const mark=page.locator('.connect-mark > button.tour-target');
  await mark.click();
  await page.locator('.ui-pop[data-pop-menu="connection"] [data-action="agent-disconnect"]').click();
  assert.equal(await anchor.evaluate(el=>el.matches('.ui-bar [data-action="agent-connect"]')),true);
});

test('the last tour card clears the request bar panel with the standard gap in both languages, themes, and a 1024×640 window',async()=>{
  const {page}=rig;
  for(const [lang,theme,vp] of [
    ['ko','light',{width:1440,height:900}],
    ['ko','dark',{width:1440,height:900}],
    ['en','light',{width:1440,height:900}],
    ['en','dark',{width:1440,height:900}],
    ['ko','light',{width:1024,height:640}],
    ['en','dark',{width:1024,height:640}],
  ] as const){
    await page.setViewportSize(vp);
    await page.evaluate(([l,t])=>{
      localStorage.clear();
      localStorage.setItem('aphrodite-ui-language',l);
      localStorage.setItem('aphrodite-theme',t);
    },[lang,theme]);
    await page.goto('http://localhost/');
    await page.locator('[data-action="welcome-sample"]').click();
    const card=page.locator('.tour-card');
    await card.waitFor();
    const next=card.locator('[data-action="tour-next"]');
    while(await next.count())await next.click();
    assert.equal(await page.locator('#app').getAttribute('data-tour'),'agent');
    await card.evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished));});
    const geom=await page.evaluate(([w,h])=>{
      const c=document.querySelector<HTMLElement>('.tour-card')!.getBoundingClientRect();
      const bar=document.querySelector<HTMLElement>('.ui-bar')!.getBoundingClientRect();
      const target=document.querySelector<HTMLElement>('.tour-target')!;
      const intersects=c.left<bar.right&&c.right>bar.left&&c.top<bar.bottom&&c.bottom>bar.top;
      return {
        marksButton:target.matches('.ui-bar [data-action="agent-connect"]'),
        intersects,
        gap:Math.round(bar.top-c.bottom),
        inWindow:c.left>=0&&c.top>=0&&c.right<=w+0.5&&c.bottom<=h+0.5,
      };
    },[vp.width,vp.height]);
    const label=`${lang}/${theme}/${vp.width}×${vp.height}`;
    assert.equal(geom.marksButton,true,`${label}: pointer still marks the connect button`);
    assert.equal(geom.intersects,false,`${label}: card must not intersect the request bar panel (gap=${geom.gap})`);
    assert.ok(geom.gap>=13&&geom.gap<=15,`${label}: gap above request bar panel should be 14px (got ${geom.gap})`);
    assert.equal(geom.inWindow,true,`${label}: card stays inside the window`);
  }
});

test('Escape during the first tour delay leaves it pending and one Escape on the visible card ends it',async t=>{
  const page=await openSampleDuringDelay(t);
  await page.keyboard.press('Escape');
  await page.clock.fastForward(400);
  await assertFirstTourVisible(page);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.tour-card').isVisible(),false);
  assert.equal(await page.locator('#app').getAttribute('data-onboarding'),'done');
});

test('the automatic tour fit bubbles a canvas scroll and closes the open inspector list',async t=>{
  const page=await openSampleDuringDelay(t);
  await page.locator('.space-frame.active [data-block-id][data-kind=hero]').first().click();
  const menu=page.locator('.inspector details.menu-select').first();
  // While the card is sliding, focusing a fixed-position list can scroll the inspector and
  // close the list. Finish the CSS transition while the first-tour timer is still paused.
  await page.locator('.inspector').evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished));});
  await menu.locator('summary').press('Enter');
  assert.equal(await menu.evaluate(el=>el.hasAttribute('open')),true);
  await menu.evaluate(list=>{
    window.addEventListener('scroll',e=>{
      if(e.target===document.getElementById('canvas-scroll')&&e.bubbles)
        document.body.dataset.tourScroll=list.hasAttribute('open')?'open at dispatch':'closed before dispatch';
    },true);
  });
  await page.clock.fastForward(400);
  await assertFirstTourVisible(page);
  assert.equal(await page.locator('body').getAttribute('data-tour-scroll'),'open at dispatch');
  assert.equal(await menu.evaluate(el=>el.hasAttribute('open')),false);
});

test('a second Escape 100 ms after closing the Board dialog still lets the first tour appear',async t=>{
  const page=await openSampleDuringDelay(t);
  await page.locator('.ui-cluster-name').click();await page.locator('.ui-pop [data-action="project"]').click();
  assert.ok(await page.locator('#rename-form').isVisible());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#rename-form').count(),0);
  await page.clock.fastForward(100);
  await page.keyboard.press('Escape');
  await page.clock.fastForward(300);
  await assertFirstTourVisible(page);
});

test('a connected agent pressing Escape during the delay still lets the first tour appear',async t=>{
  const page=await openSampleDuringDelay(t);
  await page.evaluate('scene.mark()');
  // Dispatch while paused, then run both the agent reply timer and the tour timer.
  const reply=await page.evaluateHandle<{result:Promise<{error?:string}>}>("({result: window.aphroditeAgent.run('key',{key:'Escape'})})");
  await page.clock.runFor(400);
  assert.match((await reply.evaluate(r=>r.result)).error??'',/no longer exists/);
  await assertFirstTourVisible(page);
});

test('a dialog opened during the first tour delay gets Escape before the tour starts',async t=>{
  const page=await openSampleDuringDelay(t);
  await page.locator('.ui-cluster-name').click();await page.locator('.ui-pop [data-action="project"]').click();
  await page.clock.fastForward(1000);
  const card=page.locator('.tour-card');
  assert.equal(await card.count(),0);
  await page.keyboard.down('Escape');
  assert.equal(await page.locator('#rename-form').count(),0);
  await page.keyboard.down('Escape'); // A held dismissal still belongs to the dialog.
  await page.keyboard.up('Escape');
  await page.clock.fastForward(400);
  assert.ok(await card.isVisible());
  await page.evaluate('scene.search()');
  await page.locator('#component-search').focus();
  await page.keyboard.press('Escape');
  assert.equal(await card.isVisible(),false);
  assert.equal(await page.locator('#app').getAttribute('data-onboarding'),'done');
});

test('the first tour leaves the directions dialog and its proposal button exposed',async()=>{
  const {page}=rig;
  await page.locator('[data-action="welcome-sample"]').click();
  const card=page.locator('.tour-card');
  await card.waitFor();
  await page.route('**/assets/demo-reference.jpg',route=>route.fulfill({path:'public/assets/demo-reference.jpg'}));
  await page.keyboard.press('r');
  await page.locator('[data-action="demo-reference"]').click();
  await page.locator('[data-action="analyze-reference"]').click();
  await page.locator('[data-action="compare-directions"]').click();
  await page.locator('[data-action="choose-direction"]').first().click();
  await page.keyboard.press('r');
  await page.locator('[data-action="analyze-reference"]').click();
  await page.locator('[data-action="compare-directions"]').click();
  const propose=page.locator('#modal-root [data-action="propose-directions"]');
  await propose.scrollIntoViewIfNeeded();
  const hit=await propose.evaluate(el=>{
    const r=el.getBoundingClientRect(),node=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return el.contains(node)?'button':node?.closest('.tour-card')?'tour card':node?.tagName;
  });
  assert.equal(hit,'button');
  await propose.click();
  assert.ok(await page.locator('[data-action="proposal-keep"]').count()>0);
  assert.ok(await card.isVisible());
  await page.keyboard.press('Escape');
  assert.equal(await card.isVisible(),false);
});

for(const focus of ['component search','tour Skip']){
  test('only the person’s Escape ends a visible tour with focus on '+focus,async()=>{
    const {page}=rig;
    await page.locator('[data-action="welcome-sample"]').click();
    await page.evaluate('scene.mark()');
    const card=page.locator('.tour-card');
    await card.waitFor();
    if(focus!=='tour Skip')await page.evaluate('scene.search()');
    const control=focus==='tour Skip'?card.locator('[data-action="tour-skip"]'):page.locator('#component-search');
    await control.focus();
    assert.ok(await control.evaluate(el=>el===document.activeElement));
    const reply=await page.evaluate<{error?:string}>("window.aphroditeAgent.run('key',{key:'Escape'})");
    assert.match(reply.error??'',/no longer exists/);
    await assertFirstTourVisible();
    await page.keyboard.press('Escape');
    assert.equal(await card.count(),0);
    assert.equal(await page.locator('#app').getAttribute('data-onboarding'),'done');
  });
}

test('Space on the focused tour Skip button finishes the tour',async()=>{
  const {page}=rig;
  await page.locator('[data-action="welcome-sample"]').click();
  const skip=page.locator('.tour-card [data-action="tour-skip"]');
  await skip.waitFor();
  await skip.focus();
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#app').getAttribute('data-onboarding'),'done');
});

test('Escape goes to the dialog, the exposed tour, and then the open help menu',async()=>{
  const {page}=rig;
  await page.locator('[data-action="welcome-sample"]').click();
  const card=page.locator('.tour-card'),help=page.locator('.ui-pop[data-pop-menu="help"]');
  await card.waitFor();
  await page.evaluate('scene.search()');
  await page.locator('.help-fab > [data-pop]').click();
  await page.locator('#component-search').focus();
  await page.keyboard.press('Control+k');
  await page.locator('#command-search').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#command-search').count(),0);
  assert.ok(await card.isVisible());
  assert.equal(await help.count(),0,'opening the palette closed help');
  await page.keyboard.press('Escape');
  assert.equal(await card.count(),0);
  await page.locator('.help-fab > [data-pop]').click();assert.ok(await help.isVisible());
  await page.keyboard.press('Escape');
  assert.equal(await help.count(),0);
});
