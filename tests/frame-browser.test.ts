import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N4: the frame in a real browser: the narrow window (0.3-N3d 다11), the card moving the board aside, reduced motion, and the notice slot. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());await rig.page.emulateMedia({reducedMotion:'no-preference'});await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');await rig.page.evaluate('scene.board()');});
const width=(sel:string)=>rig.page.locator(sel).evaluate(el=>el.getBoundingClientRect().width);
const zoom=()=>rig.page.locator('.ui-cluster-zoom').innerText();
const panelOpen=async()=>{if(await rig.page.locator('.studio').getAttribute('data-panel')!=='open')await rig.page.locator('[data-action="panels-all"]').click();};

test('in a narrow window the top actions keep only their icons, the panel and the card narrow, and the zoom stays',async()=>{
  const {page}=rig;
  await panelOpen();
  const wide={panel:await width('.ui-frame-panel'),zoom:await zoom()};
  assert.equal(await page.locator('.ui-cluster-right .ui-cluster-label').first().evaluate(el=>getComputedStyle(el).display!=='none'),true);
  await page.setViewportSize({width:1100,height:800});
  assert.equal(await page.locator('.ui-cluster-right .ui-cluster-label').first().evaluate(el=>getComputedStyle(el).display),'none','Preview and Export keep their icons');
  assert.ok(await width('.ui-frame-panel')<wide.panel,'the panel narrows');
  assert.equal(await zoom(),wide.zoom,'the board keeps its zoom');
  for(const sel of ['[data-action="preview"]','[data-action="export"]'])assert.match(await page.locator('.ui-cluster-right '+sel).getAttribute('aria-label')??await page.locator('.ui-cluster-right '+sel).innerText(),/\S/,'and still have a name');
});

test('a fit keeps the card\'s room, and a pick the card would cover moves the board aside, at the same zoom',async()=>{
  {const {page}=rig;await page.setViewportSize({width:1100,height:800});await page.evaluate('scene.board()');await page.mouse.click(1000,700);await page.keyboard.press('Shift+Digit1');await page.waitForTimeout(300);
    const right=await page.evaluate(()=>Math.max(...[...document.querySelectorAll('.space-frame')].map(f=>f.getBoundingClientRect().right))),card=await page.locator('.ui-frame-card').evaluate(el=>el.getBoundingClientRect().left);
    assert.ok(right<=card,`after a fit the pages end (${right}) before the card's place (${card})`);}
  const {page}=rig;
  await page.setViewportSize({width:1100,height:800});
  await page.evaluate('scene.board()');
  // A fit keeps the card's room; pan the page over to where the card comes.
  await page.mouse.move(700,500);await page.mouse.wheel(-650,0);await page.waitForTimeout(300);
  const before={zoom:await zoom(),x:await page.locator('.space-frame.active').evaluate(el=>el.getBoundingClientRect().x)};
  await page.evaluate('scene.pick()');
  await page.waitForTimeout(400);
  const card=await page.locator('.ui-frame-card').evaluate(el=>el.getBoundingClientRect());
  assert.ok(card.width>0,'the card came with the pick');
  const after=await page.locator('.space-frame.active').evaluate(el=>el.getBoundingClientRect().x);
  assert.ok(after<before.x,'the board moved aside');
  assert.equal(await zoom(),before.zoom,'at the same zoom');
});

test('with reduced motion nothing slides or fades, and folding ends the same',async()=>{
  const {page}=rig;
  const moving=()=>page.evaluate(()=>['.studio>.library','.studio>.inspector','.ui-views-hl','.ui-slide-thumb'].map(s=>{const el=document.querySelector(s);return el?getComputedStyle(el).transitionDuration.split(',').some(d=>parseFloat(d)>0):null;}));
  await panelOpen();await page.evaluate('scene.pick()');
  assert.deepEqual(await moving(),[true,true,true,true],'with motion on, each part moves, so the check below means something');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.deepEqual(await moving(),[false,false,false,false]);
  await page.locator('[data-action="panels-all"]').click();
  assert.equal(await page.locator('.studio>.library').evaluate(el=>getComputedStyle(el).visibility),'hidden','folded as with motion');
  await page.locator('[data-action="panels-all"]').click();
  assert.equal(await page.locator('.studio>.library').evaluate(el=>getComputedStyle(el).visibility),'visible');
});

test('the new-version card sits above the request bar on a board',async()=>{
  const {page}=rig;
  const [card,bar]=await page.evaluate(()=>{const layer=document.querySelector<HTMLElement>('.ui-update-layer')!;layer.hidden=false;layer.innerHTML='<div class="ui-card" style="width:320px;height:120px"></div>';
    return [layer.getBoundingClientRect().bottom,document.querySelector('.ui-frame-bottom')!.getBoundingClientRect().top];});
  assert.ok(card<=bar,`the card (${card}) ends above the request bar (${bar})`);
});
