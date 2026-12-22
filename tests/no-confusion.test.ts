import {resolve} from 'node:path';
import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/*
 * Plan §20.4, the six rules of "혼동 없음", rule 2 as reworded in §23.2, held in the running editor (0.3-N4).
 * 1. No mode switch and no word "mode" on the screen.
 * 2. The same thing is always in the same place: the panel's views (대화 · 레이어 · 자료) and the card's tabs (속성 · 코드) keep
 *    their number and order whatever is picked (변경 기록 and 메모 join them when they are built, plan §23.2).
 * 3. What a press does hangs on no unseen state: the one global state is 보기 전용, and while it is on it is always in sight.
 * 4. What cannot be done is not hidden: it says why, in one sentence.
 * 5. Folding the frame changes what is seen, never what can be done.
 * 6. An agent has one name and one place: the 대화 view and the request bar's line, under the name it is listed by.
 */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');});
const sample=async()=>{await rig.page.evaluate('scene.sample()');await rig.page.locator('.space-frame.active').waitFor();await rig.page.evaluate('scene.board()');};
/** What the app's own chrome says: its text and the names it gives its controls, without the person's design on the board. */
const chromeWords=()=>rig.page.evaluate(()=>{
  const out:string[]=[];
  for(const el of document.querySelectorAll<HTMLElement>('#app *, .ui-pop-layer *, #modal-root *')){
    if(el.closest('.space-world .design-page, iframe'))continue;
    for(const n of el.childNodes)if(n.nodeType===3&&n.textContent!.trim())out.push(n.textContent!.trim());
    for(const a of ['aria-label','data-tip','data-why','placeholder'])if(el.getAttribute(a))out.push(el.getAttribute(a)!);
  }
  return out;
});

test('rule 1: no mode switch and no word for a mode anywhere on the board, in either language',async()=>{
  const {page}=rig;
  for(const language of ['ko','en']){
    await page.evaluate(l=>{localStorage.clear();localStorage.setItem('aphrodite-ui-language',l);},language);
    await page.goto('http://localhost/');
    await sample();
    assert.equal(await page.locator('[data-action="editor-mode"],[data-mode]').count(),0,language);
    const said=(await chromeWords()).filter(t=>/모드|\bmodes?\b/i.test(t));
    assert.deepEqual(said,[],language);
    await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();
    const rows=await page.locator('#command-list [data-palette]').allTextContents();
    assert.deepEqual(rows.filter(t=>/모드|\bmode\b/i.test(t)),[],'Quick actions lists no mode');
    await page.keyboard.press('Escape');
  }
});

test('rule 1: keys 1 and 2 change nothing, and what the Dev mode showed is the card\'s 코드 tab',async()=>{
  const {page}=rig;
  await sample();
  await page.locator('.space-frame.active [data-block-id]').first().click();
  const before=await page.locator('.inspector').innerHTML();
  await page.keyboard.press('2');assert.equal(await page.locator('.inspector').innerHTML(),before,'2 alone');await page.keyboard.press('1');
  assert.equal(await page.locator('.inspector').innerHTML(),before);
  await page.locator('[data-action="card-tab"][data-tab="code"]').click();
  assert.ok(await page.locator('.inspector .ui-page-code pre').count(),'the code tab shows the page\'s html');
  assert.equal(await page.locator('.card-tabs').getAttribute('data-at'),'1','the thumb moved to 코드');
  assert.equal(await page.locator('#app').getAttribute('data-card-tab'),'code');
  await page.reload();await page.evaluate('scene.board()');
  assert.equal(await page.locator('#app').getAttribute('data-card-tab'),'code','the person\'s last tab is kept');
});

const views=()=>rig.page.locator('.ui-views [data-action="panel-view"]').evaluateAll(els=>els.map(e=>(e as HTMLElement).dataset.view));
const tabs=()=>rig.page.locator('.card-tabs [data-action="card-tab"]').evaluateAll(els=>els.map(e=>(e as HTMLElement).dataset.tab));
const quick=async(text:string)=>{const {page}=rig;await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();await page.keyboard.type(text);
  await page.waitForFunction(t=>document.querySelector('#command-list .is-active')?.textContent?.includes(t),text);await page.keyboard.press('Enter');};

test('rule 2: the panel\'s views and the card\'s tabs keep their number and order whatever is picked or shown',async()=>{
  const {page}=rig;
  await sample();
  const seen:string[]=[];
  const look=async(where:string)=>{seen.push(where);assert.deepEqual(await views(),['chat','layers','assets'],where);assert.deepEqual(await tabs(),['props','code'],where);};
  await look('nothing picked');
  for(const view of ['layers','assets','chat']){await page.locator(`[data-action="panel-view"][data-view="${view}"]`).click();await look('on '+view);}
  await page.locator('.space-frame.active [data-block-id]').first().click();await look('a block picked');
  await page.locator('[data-action="card-tab"][data-tab="code"]').click();await look('on 코드');
  await page.evaluate('scene.board("Empty")');await look('a board with no section page');
  await page.locator('.ui-rail [data-pop="rail-file"]').click();
  const [file]=await Promise.all([page.waitForEvent('filechooser'),page.locator('.ui-pop [data-action="pick-media"]').click()]);
  await file.setFiles(resolve('public/brand/apple-mark.png'));
  await page.locator('#view-layers').click();
  await page.locator('.page-row [data-action="page"]').filter({hasText:'apple-mark.png'}).click();
  await look('a picture selected from Layers');
  const code=page.locator('.card-tabs [data-tab="code"]');assert.equal(await code.getAttribute('aria-disabled'),'true');
  assert.ok((await code.getAttribute('data-why'))?.trim());
  assert.equal(seen.length,8);
});

test('rule 3: 보기 전용 is in sight whenever it is on: folded, picked, on every view, and with only the board left',async()=>{
  const {page}=rig;
  await page.evaluate(()=>localStorage.setItem('aphrodite-ui-language','ko'));await page.goto('http://localhost/');
  await sample();
  await quick('보기 전용');
  const inSight=async(where:string)=>assert.ok(await page.locator('.view-only-mark').evaluateAll(marks=>marks.some(mark=>{
    const r=mark.getBoundingClientRect();return r.width>0&&r.height>0&&mark.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  })),where);
  await inSight('on');
  // 0.3-N5: 이 페이지만 보기 is in the card of the page selected by its name.
  await page.locator('.space-frame.active .frame-name').click();await page.locator('.ui-card-page [data-action="page-view"]').press('Enter');await inSight('above the single page');
  assert.ok(await page.locator('.page-view .view-only-mark').isVisible());
  await page.locator('.page-view-back').click();await inSight('back on board');
  await page.keyboard.press('Meta+Backslash');await inSight('panel folded');
  await page.locator('.space-frame.active [data-block-id]').first().click();await inSight('a block picked');
  await page.keyboard.press('Meta+Shift+Backslash');assert.equal(await page.locator('.studio').getAttribute('data-panel'),'bare');await inSight('only the board');
  await page.keyboard.press('Meta+Shift+Backslash');await page.keyboard.press('Meta+Backslash');
  for(const view of ['layers','assets','chat']){await page.locator(`[data-action="panel-view"][data-view="${view}"]`).click();await inSight(view);}
  assert.equal(await page.locator('#app').getAttribute('data-view-only'),'true');
  // The hand tool is the other thing a press can hang on: while it is held, the board shows a grab hand and 빠른 실행 checks its row.
  await page.evaluate(()=>(document.activeElement as HTMLElement|null)?.blur());await page.keyboard.press('h');
  assert.equal(await page.locator('#canvas-scroll').getAttribute('data-tool'),'hand');
  assert.equal(await page.locator('#canvas-scroll').evaluate(el=>getComputedStyle(el).cursor),'grab');
  await page.keyboard.press('Meta+k');await page.locator('#command-search').fill('dock-hand');await page.locator('#command-list [data-action="dock-hand"]').waitFor();
  assert.equal(await page.locator('#command-list [data-action="dock-hand"] .ui-quick-check').count()+await page.locator('#command-list [data-action="dock-hand"][aria-checked="true"]').count()>0,true,'빠른 실행 shows which tool is held');
  await page.keyboard.press('Escape');await page.keyboard.press('v');
  // The other things a person sets (the folds, the pins, the view, the tab) change where things are, never what a press does: rule 5.
});

test('rule 4: on the frame nothing is switched off in silence: every control that is off says why in one sentence',async()=>{
  const {page}=rig;
  const offs=async()=>page.evaluate(()=>[...document.querySelectorAll<HTMLElement>('.ui-cluster *, .ui-rail *, .ui-frame-panel-head *, .card-head *, .ui-frame-bottom *, .ui-pop-layer *, #command-list *')]
    .filter(el=>el.matches('button,a,input,textarea')&&((el as HTMLButtonElement).disabled||el.getAttribute('aria-disabled')==='true'))
    .map(el=>({name:el.getAttribute('aria-label')||el.textContent!.trim(),native:(el as HTMLButtonElement).disabled,why:el.dataset.why??el.querySelector('.ui-quick-why')?.textContent??''})));
  await page.evaluate('scene.board("Empty")');
  const empty=await offs();
  assert.ok(empty.some(o=>/이 페이지만 보기|on its own/.test(o.name)),'seeing one page is off on an empty board, and is checked here');
  await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();
  const duplicate=page.locator('#command-list [data-action="duplicate-page"]'),state=await page.evaluate('scene.boardJson()');
  assert.equal(await duplicate.getAttribute('aria-disabled'),'true');
  await duplicate.press('Enter');assert.equal(await page.evaluate('scene.boardJson()'),state);
  const all=[...empty,...await offs()];
  await page.keyboard.press('Escape');
  for(const o of all){assert.equal(o.native,false,o.name+' is off without a word');assert.match(o.why.trim(),/^[^.]*[^.\s][.]$/,o.name+' says why in one sentence: '+o.why);}
});

test('rule 5: folding the panel or leaving only the board changes what is seen, never what can be done',async()=>{
  const {page}=rig;
  await sample();
  const rows=async()=>{await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();const got=await page.locator('#command-list [data-palette]').evaluateAll(els=>els.map(e=>JSON.stringify([Object.entries((e as HTMLElement).dataset).sort(),e.getAttribute('aria-disabled'),(e.textContent??'').trim()])).sort());await page.keyboard.press('Escape');return got;};
  const hand=async()=>{
    for(const [action,tool] of [['dock-hand','hand'],['dock-select','select']]){
      await page.keyboard.press('Meta+k');await page.locator('#command-search').fill(action);await page.locator('[data-palette][data-action="'+action+'"]').last().click();
      assert.equal(await page.locator('#canvas-scroll').getAttribute('data-tool'),tool);
    }
  };
  await hand();const open=await rows();
  await page.keyboard.press('Meta+Backslash');assert.equal(await page.locator('.studio').getAttribute('data-panel'),'folded');
  assert.deepEqual(await rows(),open,'folded');await hand();
  await page.keyboard.press('Meta+Shift+Backslash');assert.equal(await page.locator('.studio').getAttribute('data-panel'),'bare');
  assert.deepEqual(await rows(),open,'only the board');await hand();
  await page.keyboard.press('Meta+l');
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'request-text','⌘L reaches the request bar from only the board too');
});

test('rule 6: who is connected is said once on the board, in the 대화 view, with the way to disconnect beside it',async()=>{
  const {page}=rig;
  await sample();
  await page.locator('#view-chat').click();
  await page.evaluate(()=>(window as any).aphroditeAgent.run('connect',{},'claude-code'));
  await page.locator('[data-action="ask-allow"]').click();
  const named=async(sel:string)=>((await page.locator(sel).allInnerTexts()).join(' ').match(/Claude Code/g)??[]).length;
  assert.equal(await named('.ui-frame-chat-agent'),1);
  for(const sel of ['.ui-cluster','.ui-frame-bottom'])assert.equal(await named(sel),0,sel);
  assert.equal(await page.locator('.studio .connect-mark').count(),0,'no mark at the top right');
  const got=await page.evaluate('scene.titleEdit("Set by the agent")') as {ok?:boolean};
  assert.ok(got.ok);
  assert.equal(await named('.ui-frame-panel'),2,'one connection line and one change attribution');
  await page.locator('.ui-frame-chat-agent [data-action="agent-connect"]').click();await page.locator('.connect-allowed [data-action="agent-forget"]').click();await page.keyboard.press('Escape');
  assert.equal(await named('.ui-frame-chat-agent'),0,'let go of');assert.equal(await named('.ui-frame-chat-list'),1,'what it did stays');
  for(const view of ['layers','assets']){await page.locator(`[data-action="panel-view"][data-view="${view}"]`).click();assert.doesNotMatch(await page.locator('.ui-frame-panel').innerText(),/Claude Code|claude-code/,view);}
  assert.doesNotMatch(await page.locator('.ui-frame-panel, .ui-frame-bottom').allInnerTexts().then(t=>t.join(' ')),/claude-code/,'never by its raw id');
});
