import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';
import {atRest} from './support/pace';

/* 0.3-TN2 fix 1: what only a drawn screen shows: the dialogs in one look, controls large enough to hit, the title beside the folded list, and what is left when the fills are taken away. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{const {page}=rig;await page.emulateMedia({forcedColors:'none'});if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.setViewportSize({width:1280,height:800});await page.goto('http://localhost/');await page.evaluate('scene.board()');await page.evaluate('scene.mark()');});
const press=(action:string)=>rig.page.evaluate(action=>{const b=document.createElement('button');b.dataset.action=action;document.querySelector('#app')!.append(b);b.click();b.remove();},action);

test('the board, page, new page and new board dialogs wear the system: fields 28 high with a line that is seen, one main button, nothing 32 or more',async()=>{
  const {page}=rig;
  for(const action of ['project','page-menu','new-frame','new-project']){
    await press(action);await page.locator('#modal-root .modal form').waitFor();
    const seen=await page.evaluate(()=>{const m=document.querySelector('#modal-root .modal')!;
      return {fields:[...m.querySelectorAll('input:not([type=hidden]),.menu-select summary')].filter(el=>el.getClientRects().length).map(el=>[el.getBoundingClientRect().height,getComputedStyle(el).borderTopWidth,getComputedStyle(el).borderTopColor!==getComputedStyle(el).backgroundColor]),
        buttons:[...m.querySelectorAll('button')].filter(el=>el.getClientRects().length).map(el=>el.getBoundingClientRect().height),main:m.querySelectorAll('.ui-btn-primary').length,old:m.querySelectorAll('.primary-button,.secondary-button,.form-label').length,label:getComputedStyle(m.querySelector('label')!).fontSize};});
    assert.ok(seen.fields.length&&seen.fields.every(f=>f[0]===28&&f[1]==='1px'&&f[2]===true),action+' '+JSON.stringify(seen));
    assert.ok(seen.buttons.every(h=>h===28),action+' '+seen.buttons);assert.equal(seen.main,1);assert.equal(seen.old,0);assert.equal(seen.label,'12px');
    if(action==='new-frame')assert.equal(await page.locator('.modal .menu-select summary svg').count(),1,'the choice of size shows its arrow');
    await page.keyboard.press('Escape');
  }
});
test('what a person presses is at least 24 by 24: on the board, in the layers, on Home, in the dialogs and on a notice',async()=>{
  const {page}=rig,small=()=>page.evaluate(()=>[...document.querySelectorAll('button,summary,[role=tab],a[href]')].filter(el=>!el.closest('.design-page,.space-world,[inert],.export-code')&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden').map(el=>{const r=el.getBoundingClientRect();return {what:el.getAttribute('aria-label')||el.textContent!.trim().slice(0,30),w:Math.round(r.width),h:Math.round(r.height)};}).filter(r=>r.w<24||r.h<24));
  await page.evaluate("scene.view('layers')");assert.deepEqual(await small(),[],'layers');
  await page.evaluate("scene.view('assets')");assert.deepEqual(await small(),[],'pictures and archive');
  await page.evaluate('scene.connections()');assert.deepEqual(await small(),[],'the connection dialog');await page.keyboard.press('Escape');
  await page.evaluate("scene.keepAs('oneoff')");assert.equal(await page.locator('.ui-toast').count(),1);assert.deepEqual(await small(),[],'a notice');
  await page.evaluate('scene.mark()');await page.evaluate("window.aphroditeAgent.run('connect',{},'gemini')");
  await page.evaluate("scene.home()");assert.deepEqual(await small(),[],'Home');
});
test('with the side list folded, its button stands beside the title, not on it',async()=>{
  const {page}=rig;await page.evaluate('scene.home()');await page.locator('.ui-home-side').hover();await page.locator('.folio-side-collapse').click();
  const at=await page.evaluate(()=>{const b=document.querySelector('.folio-side-tab')!.getBoundingClientRect(),t=document.createRange();t.selectNodeContents(document.querySelector('#folio-project-title')!);const r=t.getBoundingClientRect(),h=document.querySelector('.ui-heading')!.getBoundingClientRect();return {gap:r.left-b.right,off:Math.abs((b.top+b.bottom)/2-(h.top+h.bottom)/2)};});
  assert.ok(at.gap>=6,JSON.stringify(at));assert.ok(at.off<=1,JSON.stringify(at));
});
test('with the fills taken away (forced colours) the switch, a chosen segment and a chosen row still have an edge the others have not',async()=>{
  const {page}=rig;await page.emulateMedia({forcedColors:'active'});await page.evaluate('scene.home()');
  const edge=(sel:string)=>page.locator(sel).first().evaluate(el=>{const s=getComputedStyle(el);return s.outlineStyle==='solid'&&parseFloat(s.outlineWidth)>0;});
  assert.ok(await edge('.folio-toggle .ui-switch-track'));assert.ok(await edge('.ui-seg-item[aria-pressed="true"]'));assert.equal(await edge('.ui-seg-item[aria-pressed="false"]'),false);
  assert.ok(await edge('.folio-filter[aria-pressed="true"]'));assert.equal(await edge('.folio-filter[aria-pressed="false"]'),false);
});
test('a long reason folds after three lines and keeps the whole of it to hand, and a pinned card and the request name the same page',async()=>{
  const {page}=rig,why='A long reason that goes on and on, '.repeat(12).trim();
  const put=await page.evaluate(async why=>{const a=(window as any).aphroditeAgent,rev=(await a.run('state',{},'astra')).revision;return a.run('apply',{ops:[{op:'html_page',name:'Long',html:'<p>x</p>'}],reason:why,base_revision:rev},'astra');},why);
  assert.ok(put.ok,JSON.stringify(put));await page.evaluate("scene.view('chat')");const row=page.locator('.ui-frame-chat-list strong').first();
  assert.ok((await row.evaluate(el=>el.getBoundingClientRect().height))<=54);assert.equal(await row.getAttribute('data-tip'),why);assert.equal(await row.textContent(),why);
  await page.evaluate("scene.freePages(['One','Two'])");await page.locator('.space-frame[data-page-id="free-1"] .frame-name').click();await page.locator('.studio[data-card-arriving="false"][data-card="shown"]').waitFor();await page.locator('[data-action="card-pin"]').click();
  await page.mouse.click(640,780);await atRest(page);
  const card=await page.locator('.ui-frame-card .ui-props-name').innerText();await page.locator('.ui-cluster-ask').click();assert.ok((await page.locator('.ui-ask-page').innerText()).includes(card),card);
});
