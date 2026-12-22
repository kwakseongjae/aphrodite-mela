import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import type {Dialog,Locator} from 'playwright-core';
import {keyboardBrowser} from './support/keyboard-browser';
import {BLANKET_READ} from './support/blanket-read';
import {agentCommandRefusal,commands,defaultAgentControlRefusal} from '../src/agent/commands.mjs';

let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
const scene=(command:string,page=rig.page)=>page.evaluate('scene.'+command+'()');
const focused=()=>rig.page.evaluate(()=> (document.activeElement as HTMLElement)?.dataset.action);
const focusedAskModal=()=>rig.page.evaluate(()=>Boolean(document.activeElement?.classList.contains('ask-modal')));
async function boundedWait<T>(task:Promise<T>,ms:number,label:string):Promise<T>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([
      task,
      new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error(label)),ms);}),
    ]);
  }finally{clearTimeout(timer);}
}
/** 0.3-N4: renaming the board is the first row of the menu on its name. */
const boardDialog=async()=>{await rig.page.locator('.ui-cluster-name').click();await rig.page.locator('.ui-pop [data-action="project"]').click();};
beforeEach(async()=>{
  if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());
  await rig.page.goto('http://localhost/');
  await scene('board');
});
test('reloading after reading an unreadable store only warns if this window has unsaved changes',async()=>{
  const {page}=rig;
  const key='aphrodite-project-library-v1';
  await scene('edit');
  const saved=await page.evaluate(key=>localStorage.getItem(key)!,key);
  assert.ok(saved);
  await page.evaluate(key=>localStorage.setItem(key,'{unreadable'),key);
  await page.reload();
  await page.locator('#modal-root [data-action="close-modal"].ui-btn-md').click();
  await page.locator('.notice-mark-trouble').click();
  await page.locator('#modal-root [data-action="close-modal"].ui-btn-md').click();
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),'{unreadable');

  await page.evaluate(([key,value])=>localStorage.setItem(key,value),[key,saved]);
  const prompts:string[]=[];
  const accept=async(dialog:Dialog)=>{prompts.push(dialog.type());await dialog.accept();};
  page.on('dialog',accept);
  try{await page.reload();}finally{page.off('dialog',accept);}
  assert.deepEqual(prompts,[]);
  assert.equal(await page.locator('.notice-mark-trouble').count(),0);
  await scene('board');await scene('refuse');
  assert.equal(await page.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),false,
    'a refused edit still needs a warning');
});
test('Space held before the request, including its native button click on release, never allows',async()=>{
  const {page}=rig;
  await page.keyboard.down('Space');await scene('request');await page.waitForTimeout(10);
  assert.equal(await focusedAskModal(),true);
  await page.keyboard.up('Space');
  assert.equal(await page.locator('.ask-modal').count(),1,'releasing Space on the dialog container answers nothing');
  // Even after tabbing to Not now, a held Space release does not answer; a fresh down+up does.
  await page.keyboard.press('Tab');assert.equal(await focused(),'ask-decline');
  await page.keyboard.down('Space');await page.keyboard.down('Space');await page.keyboard.up('Space');
  assert.equal(await page.locator('.ask-modal').count(),1);
  await page.keyboard.down('Space');assert.equal(await page.locator('.ask-modal').count(),1);
  await page.keyboard.up('Space');assert.equal(await page.locator('.ask-modal').count(),0);
});
test('allow dialog focuses the container, ignores stray Enter/Space, tabs Not now then Allow, recovers to the container on both fallback paths, and refuses agent-connect (M6, O8)',async()=>{
  const {page}=rig;
  await scene('request');await page.waitForTimeout(10);
  assert.equal(await focusedAskModal(),true,'first focus lands on the dialog container itself');
  assert.equal(await focused(),undefined,'no button has initial focus');
  // Stray Enter and stray Space answer nothing and start no cooldown.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  assert.equal(await page.locator('.ask-modal').count(),1,'stray Enter/Space keep the dialog open');
  assert.equal((await scene('request') as {status:string}).status,'waiting','stray keys do not decline or start cooldown');
  // Tab reaches Not now first, then Allow; Esc declines as before.
  await page.keyboard.press('Tab');assert.equal(await focused(),'ask-decline','first Tab reaches Not now');
  await page.keyboard.press('Tab');assert.equal(await focused(),'ask-allow','second Tab reaches Allow');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.ask-modal').count(),0);
  assert.equal((await scene('request') as {status:string}).status,'declined','Escape declines and starts cooldown');

  // M6 fallback path 1: focus lost before any control or the dialog itself had focus (empty lastFocus for this root).
  await page.evaluate(()=>{
    const modalRoot=document.querySelector('#modal-root')!;
    modalRoot.innerHTML='<div class="modal-backdrop ui-scrim"><section class="modal ui-modal ask-modal" role="dialog" tabindex="-1"><header class="modal-heading"><button type="button" data-action="close-modal">x</button></header><div class="ask-dialog"><button type="button" data-action="ask-decline">Not now</button><button type="button" data-action="ask-allow">Allow</button></div></section></div>';
    const probe=document.createElement('button');probe.id='focus-probe-1';document.body.append(probe);
    probe.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));probe.remove();
  });
  assert.equal(await focusedAskModal(),true,'fallback with empty lastFocus lands on the dialog container, never a button');
  assert.equal(await focused(),undefined);
  await page.evaluate(()=>{document.querySelector('#modal-root')!.innerHTML='';});

  // M6 fallback path 2: focus lost after the previously focused button was replaced by a redraw (disconnected lastFocus).
  await page.evaluate(()=>(window as any).aphroditeAgent.run('connect',{},'codex'));
  await page.locator('.ask-modal').waitFor();
  assert.equal(await focusedAskModal(),true);
  await page.keyboard.press('Tab');
  assert.equal(await focused(),'ask-decline');
  await page.evaluate(()=>{
    const btn=document.querySelector<HTMLElement>('.ask-modal [data-action="ask-decline"]')!;
    btn.replaceWith(btn.cloneNode(true));
    const probe=document.createElement('button');probe.id='focus-probe-2';document.body.append(probe);
    probe.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));probe.remove();
  });
  assert.equal(await focusedAskModal(),true,'fallback after focused node replacement lands on the dialog container, never a button');
  assert.equal(await focused(),undefined);
  await page.keyboard.press('Escape');

  // Even an allowed agent is refused Agent connection on every surface and transport shape.
  await scene('mark');
  for(const surface of ['loopback','mcp','inApp']){
    for(const [kind,payload] of [
      ['act',{action:'agent-connect'}],
      ['command',{query:'에이전트 연결'}],
      ['ui',{action:'act',name:'agent-connect'}],
      ['ui',{action:'command',query:'에이전트 연결'}],
    ] as const){
      const got=await page.evaluate(([k,p,s])=>(window as any).aphroditeAgent.run(k,p,'claude-code',s),[kind,payload,surface] as const);
      assert.equal(got.status,403,`${surface} ${kind}: ${JSON.stringify(got)}`);
    }
  }
  assert.equal(await page.locator('.connect-switch').count(),0);
});
test('Enter on Draw again never redoes a choice on the palette exposed by redraw',async()=>{
  const {page}=rig;
  // The choice and its Undo are ordinary trusted presses, leaving a real Redo on the palette.
  await scene('chooseControl');await page.locator('#test-choose').focus();await page.keyboard.press('Enter');
  assert.equal(await scene('chosen'),true);await page.keyboard.press('Control+z');assert.equal(await scene('chosen'),false);
  await scene('palette');const redo=page.locator('[data-palette][data-action="redo"]');await redo.focus();
  await redo.evaluate(el=>el.classList.add('is-active'));await scene('sheet');
  await page.keyboard.down('Enter');await page.keyboard.up('Enter');
  assert.equal(await page.locator('.fatal-scrim').count(),0);assert.equal(await scene('chosen'),false);
  assert.equal(await page.locator('#command-list').count(),1);
});
test('palette navigation leaves a focused toast alone',async()=>{
  const {page}=rig;await scene('palette');await scene('toast');const toast=page.locator('#toast button').last();await toast.focus();
  await page.keyboard.press('ArrowDown');assert.ok(await toast.evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Enter');assert.equal(await page.locator('#command-list').count(),1);
});
test('Help and the keyboard shortcuts sheet title share one name, and the assembly console is gone',async()=>{
  const {page}=rig;
  for(const [lang,name] of [['en','Keyboard shortcuts'],['ko','키보드 단축키']]){
    await scene('welcome');
    await page.locator(`#modal-root [data-action="set-language"][data-lang="${lang}"]`).click();
    await page.keyboard.press('Escape');
    await page.locator('.help-fab [data-pop="help"]').click();
    assert.equal(await page.locator('.ui-pop [data-action="agent"]').count(),0,'assembly console left the help menu');
    const helpRow=page.locator('.ui-pop [data-action="shortcuts"]');
    assert.equal(await helpRow.count(),1);
    const help=await helpRow.locator('span').first().textContent();
    await helpRow.click();
    const title=await page.locator('#modal-title').textContent();
    assert.deepEqual({help,title},{help:name,title:name},lang);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    assert.equal(await page.locator('[data-palette][data-action="agent"]').count(),0,'assembly console left quick actions');
    await page.keyboard.press('Escape');
  }
});
test('an edit request waits behind the sheet and Tab skips Copy inside its collapsed details',async()=>{
  const {page}=rig;await scene('sheet');await scene('request');await page.waitForTimeout(20);
  assert.equal(await page.locator('.ask-modal').count(),0);assert.equal(await focused(),'fatal-redraw');
  await page.locator('.fatal-scrim summary').focus();await page.keyboard.press('Tab');assert.equal(await focused(),'fatal-close');
  await page.keyboard.press('Escape');await page.waitForTimeout(10);assert.equal(await focusedAskModal(),true);
});
test('forward Tab from the collapsed sheet summary skips the hidden Copy button',async()=>{
  const {page}=rig;await scene('sheet');await page.locator('.fatal-scrim summary').focus();await page.keyboard.press('Tab');
  assert.equal(await focused(),'fatal-close');
});
test('the deferred request focus cannot steal the keys from a later sheet',async()=>{
  const {page}=rig;await page.evaluate('scene.request();scene.sheet()');await page.waitForTimeout(20);
  assert.equal(await focused(),'fatal-redraw');await page.keyboard.press('Escape');assert.equal(await focusedAskModal(),true);
});
test('a late font dialog keeps the edit request focused until the person answers',async()=>{
  const {page}=rig;await scene('request');
  assert.equal(await focusedAskModal(),true);
  await page.locator('#app [data-action="font-picker"]').evaluate(el=>(el as HTMLElement).click());
  const search=page.locator('#font-search');
  await search.waitFor({state:'attached'});
  assert.equal(await focusedAskModal(),true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.ask-dialog').count(),0);
  assert.ok(await search.evaluate(el=>el===document.activeElement));
});
test('Escape released on a sheet leaves the next request a fresh Escape',async()=>{
  const {page}=rig;await scene('sheet');await page.keyboard.down('Escape');
  assert.equal(await page.locator('.fatal-scrim').count(),0);
  await page.keyboard.up('Escape');await scene('request');await page.waitForTimeout(10);
  assert.equal(await focusedAskModal(),true);await page.keyboard.press('Escape');assert.equal(await page.locator('.ask-modal').count(),0);
});
test('Escape closes the open connection popover and returns to its summary',async()=>{
  const {page}=rig;await scene('mark');const summary=page.locator('.connect-mark button').first();await summary.focus();await page.keyboard.press('Enter');
  assert.equal(await page.locator('.ui-pop[data-pop-menu="connection"]').count(),1);
  await page.locator('.ui-pop[data-pop-menu="connection"] button').focus();await page.keyboard.press('Escape');
  assert.equal(await page.locator('.ui-pop[data-pop-menu="connection"]').count(),0);assert.ok(await summary.evaluate(el=>el===document.activeElement));
});

for(const focusInside of [false,true]){
  test('only the person can dismiss the connection mark with '+(focusInside?'focus inside':'focus outside'),async()=>{
    const {page}=rig;
    await scene('mark');await scene('search');
    await page.locator('.connect-mark > button').click();
    const open=page.locator('.ui-pop[data-pop-menu="connection"]');
    const focus=focusInside?open.locator('button'):page.locator('#component-search');
    await focus.focus();
    assert.ok(await focus.evaluate(el=>el===document.activeElement));
    assert.ok(await open.isVisible());
    const reply=await page.evaluate<{error?:string}>("window.aphroditeAgent.run('key',{key:'Escape'})");
    assert.match(reply.error??'',/no longer exists/);
    assert.ok(await open.isVisible());
    assert.ok(await focus.evaluate(el=>el===document.activeElement));
    await page.keyboard.press('Escape');
    assert.equal(await open.count(),0);
  });
}

for(const menu of ['connected mark','rail menu','editor help','folio-ws','folio-lang','folio-theme','folio-help','folio-more']){
  test('opening a dialog dismisses the unfocused '+menu+' and Escape restores the outside focus',async()=>{
    const {page}=rig,home=menu.startsWith('folio-');
    if(home){await scene('edit');await scene('home');}
    if(menu==='connected mark')await scene('mark');
    if(!home)await scene('search');
    const details=home?'.'+menu:menu==='connected mark'?'.connect-mark':'.help-fab';
    const rail=menu==='rail menu',help=menu==='editor help';
    const trigger=page.locator(rail?'.ui-rail [data-pop="rail-new"]':help?'.help-fab > [data-pop]':home?details+' > summary':'.connect-mark > button').first();
    const open=page.locator(!home?'.ui-pop':details+'[open]').first();
    await trigger.click();
    const outside=page.locator(home?'#project-search':'#component-search');
    await outside.focus();
    assert.ok(await outside.evaluate(el=>el===document.activeElement));
    assert.ok(await open.isVisible());

    await scene('welcome');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#modal-root .modal').count(),0);
    assert.equal(await open.count(),0,'the dialog dismissed the popover');
    assert.ok(await outside.evaluate(el=>el===document.activeElement));
    await trigger.click();assert.ok(await open.isVisible());
    await page.keyboard.press('Escape');
    assert.equal(await open.count(),0);
  });
}

test('dialog Tab wraps in both directions and Escape restores its opener',async()=>{
  const {page}=rig;
  // 0.3-N4: the rename sits in the board's menu; the dialog gives focus back to the menu's trigger.
  const opener=page.locator('.ui-cluster-name');await opener.focus();await page.keyboard.press('Enter');await page.locator('.ui-pop [data-action="project"]').press('Enter');
  const buttons=page.locator('#modal-root button:visible');
  await buttons.last().focus();await page.keyboard.press('Tab');assert.ok(await buttons.first().evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Shift+Tab');assert.ok(await buttons.last().evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');assert.ok(await opener.evaluate(el=>el===document.activeElement));
  assert.equal(await page.locator('#app').evaluate(el=>(el as HTMLElement).inert),false);
});
test('untrusted key events cannot answer a request, and changing focus cancels a trusted press',async()=>{
  const {page}=rig;await scene('request');await page.waitForTimeout(10);
  const allow=page.locator('[data-action="ask-allow"]');
  await allow.focus();
  await allow.evaluate(el=>{for(const type of ['keydown','keyup'])el.dispatchEvent(new KeyboardEvent(type,{key:'Enter',code:'Enter',bubbles:true,cancelable:true}));});
  assert.equal(await allow.count(),1);await page.keyboard.down('Enter');
  await page.locator('[data-action="ask-decline"]').focus();await allow.focus();await page.keyboard.up('Enter');
  assert.equal(await allow.count(),1);await page.keyboard.press('Enter');assert.equal(await allow.count(),0);
});
test('Not now answers only when the person presses the button on the request',async()=>{
  const {page}=rig;await scene('request');
  const decline=page.locator('.ask-modal [data-action="ask-decline"]');
  await decline.evaluate(el=>(el as HTMLElement).click());
  assert.equal(await decline.count(),1,'a page-made click on the real button left the request open');
  await page.evaluate(()=>{
    const other=document.createElement('button');
    other.dataset.action='ask-allow';other.id='outside-request';
    Object.assign(other.style,{position:'fixed',top:'0',left:'0',zIndex:'2147483647'});
    other.textContent='Allow';document.body.append(other);
  });
  await page.locator('#outside-request').click();
  assert.equal(await decline.count(),1,'a trusted click outside the request left it open');
  await decline.focus();await page.keyboard.press('Enter');
  assert.equal(await decline.count(),0);
  assert.equal((await scene('request') as {status:string}).status,'declined');
});
test('the sheet replaces failure feedback and Copy contains only the diagnostics',async()=>{
  const {page}=rig;await scene('sheet');await page.locator('.fatal-scrim summary').click();
  await page.evaluate(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('clipboard refused')}}});
    window.__TAURI_INTERNALS__={invoke:async(cmd)=>{if(cmd==='plugin:dialog|save')return '/backup';throw Error('disk refused')}};
  `);
  const copy=page.locator('[data-action="fatal-copy"]'),status=page.locator('[data-fatal-status]');
  await copy.click();await copy.click();assert.equal(await status.count(),1);
  assert.match((await status.textContent())!,/Could not copy\. Select the text and copy it\.|복사하지 못했어요\. 글을 선택해서 복사해 주세요\./);
  await page.locator('[data-action="fatal-backup"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-fatal-detail]')?.textContent?.includes('disk refused'));
  assert.match((await status.textContent())!,/The file could not be saved\.|파일로 저장하지 못했어요\./);
  await page.evaluate(`navigator.clipboard.writeText=async text=>window.copied=text`);await copy.click();
  const copied=await page.evaluate<string>('window.copied');
  assert.match(copied,/test diagnostic/);assert.match(copied,/disk refused/);
  assert.doesNotMatch(copied,/Could not copy|복사하지 못했어요|could not be saved|저장하지 못했어요/);
});
test('the standalone page and editor show the allowed scope after an agent writes',async()=>{
  const {page}=rig;await scene('mark');
  const editor=page.locator('#app [data-connect-who]').first();const allowed=await editor.textContent();
  await scene('wrote');await scene('page');
  assert.equal(await page.locator('.page-view [data-connect-who]').textContent(),allowed);
  assert.equal(await editor.textContent(),allowed);
  await scene('wrote');
  assert.deepEqual(await page.locator('[data-connect-who]').allTextContents(),[allowed,allowed]);
});
test('a repeated key on Allow stays inert until a new press',async()=>{
  const {page}=rig;await scene('request');await page.waitForTimeout(10);assert.equal(await focusedAskModal(),true);
  await page.locator('[data-action="ask-allow"]').focus();
  await page.keyboard.down('Enter');await page.keyboard.down('Enter');await page.keyboard.up('Enter');
  assert.equal(await page.locator('.ask-modal').count(),1);
  await page.keyboard.press('Enter');assert.equal(await page.locator('.ask-modal').count(),0);
});

test('the real badge agrees on first paint, receipt and redraw after an empty read or refusal',async()=>{
  const {page}=rig;
  const badge=()=>page.locator('[data-save-badge]').getAttribute('data-save-badge');
  assert.equal(await badge(),'saved');
  await scene('disk');await scene('reloadDisk');assert.equal(await badge(),'unsaved');
  await scene('redraw');assert.equal(await badge(),'unsaved');
  await scene('edit');assert.equal(await badge(),'saving');
  await scene('refuse');assert.equal(await badge(),'unsaved');
  await page.evaluate('finishWrite(1)');await scene('redraw');assert.equal(await badge(),'unsaved');
});

test('a focused toast returns focus to the palette when it expires',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;
    await page.goto('http://localhost/');
    await scene('board',page);
    await page.clock.install();await scene('palette',page);
    const search=page.locator('#command-search');await search.focus();await scene('toast',page);
    await page.locator('#toast button').last().focus();await page.clock.fastForward(11_000);
    assert.equal(await page.locator('#toast button').count(),0);
    assert.ok(await search.evaluate(el=>el===document.activeElement));
  }finally{await isolated.close();}
});

test('focus sent below a dialog, palette or request returns to its last focused control',async()=>{
  const {page}=rig;
  for(const open of ['dialog','palette','request']){
    if(open==='dialog')await boardDialog();
    else await scene(open);
    const onTop=page.locator('#modal-root button:visible').last();
    await onTop.focus();
    await page.evaluate(()=>{
      const lower=document.createElement('button');document.body.append(lower);
      lower.focus();lower.remove();
    });
    assert.ok(await onTop.evaluate(el=>el===document.activeElement),open);
    await page.keyboard.press('Escape');
  }
});

for(const surface of ['board dialog','palette']){
  test('a composing Enter and its release leave the '+surface+' text field alone',async()=>{
    const {page}=rig;
    if(surface==='palette')await scene('palette');
    else await boardDialog();
    const field=page.locator(surface==='palette'?'#command-search':'#rename-form input');
    await field.fill('한글');
    if(surface==='palette'){
      // Select a real command without moving focus out of the search field.
      await field.fill('');
      await page.locator('[data-palette]:visible').first().evaluate(el=>el.classList.add('is-active'));
    }
    // Keep the actual event and inspect it after every capture listener has run.
    await page.evaluate(()=>window.addEventListener('keydown',e=>Object.assign(window,{composingDown:e}),{capture:true,once:true}));
    const session=await page.context().newCDPSession(page);
    try{
      await session.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Process',code:'Enter',windowsVirtualKeyCode:229});
      await session.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      assert.equal(await page.evaluate('window.composingDown.defaultPrevented'),false);
      assert.equal(await field.count(),1);
      assert.ok(await field.evaluate(el=>el===document.activeElement));
    }finally{await session.detach();}
  });
}

test('an open connection mark leaves Space, Tab and Enter at the focus outside it',async()=>{
  const {page}=rig;await scene('mark');await scene('search');
  const search=page.locator('#component-search'),summary=page.locator('.connect-mark button').first();
  await search.focus();await page.keyboard.press('Tab');
  const next=await page.evaluateHandle(()=>document.activeElement);
  await summary.click();
  assert.equal(await page.locator('.ui-pop[data-pop-menu="connection"]').count(),1);
  await search.evaluate(el=>(el as HTMLElement).focus({preventScroll:true}));await page.keyboard.press('Tab');
  assert.ok(await next.evaluate(el=>el===document.activeElement));
  await search.focus();await page.keyboard.type('a b');
  assert.equal(await search.inputValue(),'a b');
  assert.equal(await page.locator('.ui-pop[data-pop-menu="connection"]').count(),1);
  await page.locator('.ui-cluster-name').evaluate(el=>(el as HTMLElement).focus({preventScroll:true}));
  await page.keyboard.press('Enter');
  const rename=page.locator('.ui-pop [data-action="project"]');
  assert.ok(await rename.evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#rename-form').count(),1);
});

test('a rail menu opened by keyboard takes focus to its first row, and Escape closes it and gives focus back',async()=>{
  const {page}=rig,group=page.locator('.ui-rail [data-pop="rail-new"]');
  await group.focus();await page.keyboard.press('Enter');
  assert.equal(await page.locator('.ui-pop').count(),1);
  assert.ok(await page.locator('.ui-pop .ui-menu-item').first().evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.ui-pop').count(),0);
  assert.ok(await group.evaluate(el=>el===document.activeElement));
});

test('Space pans over a focused editor button and never presses it',async()=>{
  const {page}=rig;await scene('chooseControl');await page.locator('#test-choose').focus();
  await page.keyboard.down('Space');
  assert.equal(await page.locator('#canvas-scroll.pan-ready').count(),1);
  await page.keyboard.up('Space');
  assert.equal(await page.locator('#canvas-scroll.pan-ready').count(),0);
  assert.equal(await scene('chosen'),false);
});

test('Space dismisses the focused toast without panning',async()=>{
  const {page}=rig;await scene('toast');
  const dismiss=page.locator('#toast button').last();await dismiss.focus();
  await page.keyboard.down('Space');
  assert.equal(await page.locator('#canvas-scroll.pan-ready').count(),0);
  await page.keyboard.up('Space');
  assert.equal(await page.locator('#toast button').count(),0);
});

// Shorter than the toast's 4.2 s real-time life: the real-clock pointer press test below requires pressing before expiry.
const TOAST_PRESS_BOUND=3_500;
async function waitToastReady(toast:Locator,timeoutMs=TOAST_PRESS_BOUND){
  try{
    await toast.waitFor({timeout:timeoutMs});
    await toast.evaluate(async el=>{
      el.getBoundingClientRect();
      await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})));
    },undefined,{timeout:timeoutMs});
  }catch(error){
    if(await toast.count()===0){
      throw new Error(`toast expired before its entry animation settled (4.2 s life, ${timeoutMs} ms bound)`,{cause:error});
    }
    throw error;
  }
}
async function pressToastDismiss(toast:Locator,timeoutMs=TOAST_PRESS_BOUND,afterStart?:()=>Promise<void>){
  if(await toast.count()===0){
    throw new Error(`toast expired before the pointer press started (4.2 s life, ${timeoutMs} ms bound)`);
  }
  try{
    const pressing=toast.locator('.toast-dismiss').click({timeout:timeoutMs});
    if(afterStart){
      pressing.catch(()=>{});
      await afterStart();
    }
    await pressing;
  }catch(error){
    if(await toast.count()===0){
      throw new Error(`toast expired before the pointer press landed (4.2 s life, ${timeoutMs} ms bound)`,{cause:error});
    }
    throw error;
  }
}

test('a real pointer press dismisses a toast after its entry animation and restores focus',async()=>{
  const {page}=rig;
  await scene('palette');
  const search=page.locator('#command-search');
  await search.focus();
  assert.ok(await search.evaluate(el=>el===document.activeElement));
  await scene('toast');
  const toast=page.locator('#toast [data-toast]').last();
  await waitToastReady(toast);
  await page.evaluate(()=>{
    const w=window as unknown as {toastFocuses?:number;toastFocusAbort?:AbortController};
    w.toastFocuses=0;
    w.toastFocusAbort?.abort();
    const ac=new AbortController();
    w.toastFocusAbort=ac;
    document.addEventListener('focusin',e=>{
      if((e.target as HTMLElement)?.closest('.toast-dismiss'))w.toastFocuses=(w.toastFocuses??0)+1;
    },{capture:true,signal:ac.signal});
  });
  try{
    await pressToastDismiss(toast);
    assert.equal(await page.locator('#toast [data-toast]').count(),0);
    assert.ok((await page.evaluate<number>('window.toastFocuses'))>=1,'pointer press focused the toast dismiss button');
    assert.ok(await search.evaluate(el=>el===document.activeElement),'focus returned to the palette search field');
  }finally{
    await page.evaluate(()=>(window as unknown as {toastFocusAbort?:AbortController}).toastFocusAbort?.abort()).catch(()=>{});
  }
});

test('the toast pointer press fails within its short bound and says the toast expired',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;
    await page.clock.pauseAt(new Date('2026-01-01T00:00:00Z'));
    await page.goto('http://localhost/');
    await scene('board',page);
    await scene('toast',page);
    const toast=page.locator('#toast [data-toast]').last();
    await toast.waitFor();
    await page.clock.fastForward(4_500);
    assert.equal(await page.locator('#toast [data-toast]').count(),0);
    const expired=pressToastDismiss(toast,400);
    expired.catch(()=>{});
    // Stays below Playwright's 30 s default so a dropped click({timeout}) still fails while busy-machine CDP round-trips do not flake.
    const result=await boundedWait(
      expired.then(()=>'clicked',error=>error),
      15_000,
      'toast pointer press waited past its short bound',
    );
    assert.ok(result instanceof Error,`expected expiry error, got ${String(result)}`);
    assert.match(result.message,/toast expired before the pointer press started \(4\.2 s life, 400 ms bound\)/i);
    assert.equal(result.cause,undefined,'pre-click expiry should fail before starting locator.click');
    // Also cover a toast expiring mid-click while Playwright is waiting to press it: disable the button
    // so the click can never race ahead, then expire the toast through the page clock once the click starts.
    await scene('toast',page);
    const moving=page.locator('#toast [data-toast]').last();
    await moving.waitFor();
    await moving.locator('.toast-dismiss').evaluate(el=>{(el as HTMLButtonElement).disabled=true;});
    const midClick=pressToastDismiss(moving,500,()=>page.clock.fastForward(4_500));
    midClick.catch(()=>{});
    const midResult=await boundedWait(
      midClick.then(()=>'clicked',error=>error),
      15_000,
      'mid-click toast expiry waited past its short bound',
    );
    assert.ok(midResult instanceof Error,`expected mid-click expiry error, got ${String(midResult)}`);
    assert.match(midResult.message,/toast expired before the pointer press landed \(4\.2 s life, 500 ms bound\)/i);
    assert.ok(midResult.cause instanceof Error,`expected Playwright timeout cause, got ${String(midResult.cause)}`);
    assert.match(midResult.cause.message,/Timeout 500ms exceeded/);
  }finally{await isolated.close();}
});

test('page-made Space events cannot start pan mode or release the person’s Space',async()=>{
  const {page}=rig;
  const send=(type:string)=>page.evaluate(type=>document.body.dispatchEvent(
    new KeyboardEvent(type,{key:' ',code:'Space',bubbles:true,cancelable:true})),type);
  const pan=page.locator('#canvas-scroll.pan-ready');
  await send('keydown');await send('keyup');assert.equal(await pan.count(),0);
  await page.keyboard.down('Space');await send('keyup');assert.equal(await pan.count(),1);
  await page.keyboard.up('Space');assert.equal(await pan.count(),0);
});

test('home storage shows the same pending, saved and failed state on first paint, receipt and redraw',async()=>{
  const {page}=rig,meta=page.locator('[data-storage-state]'),warning=page.locator('.ui-home-storage .ui-dot-warn');
  await scene('disk');await scene('edit');await scene('home');
  const states=[
    {text:/Saving to disk…|디스크에 저장 중…/,warn:0},
    {text:/Saved to disk|디스크에 저장됨/,warn:0},
    {text:/Unsaved · export a backup|저장되지 않음 · 백업을 내보내세요/,warn:1},
  ];
  for(const [index,state] of states.entries()){
    if(index===1)await page.evaluate('finishWrite(7)');
    if(index===2){await scene('saveHome');await page.evaluate("failWrite(new Error('disk full'))");}
    for(const redraw of [false,true]){
      if(redraw)await scene('redraw');
      assert.match((await meta.textContent())!,state.text);
      assert.equal(await warning.count(),state.warn);
    }
  }
});

test('a failed browser storage write shows an unsaved badge through redraw',async()=>{
  const {page}=rig;
  await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError');};});
  await scene('edit');
  const badge=page.locator('[data-save-badge]');
  assert.equal(await badge.getAttribute('data-save-badge'),'unsaved');
  await scene('redraw');assert.equal(await badge.getAttribute('data-save-badge'),'unsaved');
});

for(const lost of ['blur','Meta release']){
  test('a fresh Enter on the request still works after a lost keyup and '+lost,async()=>{
    const {page}=rig;await scene('request');
    await page.locator('.ask-modal [data-action="ask-decline"]').focus();
    const session=await page.context().newCDPSession(page);
    const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
    try{
      if(lost==='Meta release')await page.keyboard.down('Meta');
      await session.send('Input.dispatchKeyEvent',{type:'rawKeyDown',...enter,modifiers:lost==='blur'?0:4});
      if(lost==='blur'){
        await page.evaluate(()=>{
          const frame=document.createElement('iframe');document.body.append(frame);
          frame.contentWindow!.focus();frame.remove();
        });
        await page.locator('.ask-modal [data-action="ask-allow"]').focus();
      }else await page.keyboard.up('Meta');
      assert.equal(await page.locator('.ask-modal').count(),1);
      // macOS never sent the old Enter release. The next physical down is not a repeat.
      await session.send('Input.dispatchKeyEvent',{type:'rawKeyDown',...enter});
      await session.send('Input.dispatchKeyEvent',{type:'keyUp',...enter});
      assert.equal(await page.locator('.ask-modal').count(),0);
    }finally{await session.detach();}
  });
}

test('the sheet permits native copy of its selected details and blocks a plain key aimed underneath',async()=>{
  const {page}=rig;await scene('sheet');
  const summary=page.locator('.fatal-scrim summary');
  await summary.click();
  const detail=page.locator('[data-fatal-detail]');
  await detail.waitFor({state:'visible'});
  const session=await page.context().newCDPSession(page);
  try{
    await session.send('Emulation.setFocusEmulationEnabled',{enabled:true});
    // Ensure focus is inside the sheet and the copy listener is registered before dispatching over the separate CDP session.
    const selection=await detail.evaluate(el=>{
      const sheet=document.querySelector<HTMLElement>('.fatal-scrim')!;
      if(!sheet.contains(document.activeElement))sheet.querySelector<HTMLElement>('summary')?.focus();
      const range=document.createRange();range.selectNodeContents(el);
      const s=window.getSelection()!;s.removeAllRanges();s.addRange(range);
      const picked=s.toString();
      const w=window as unknown as {__sheetCopyState?:{done:boolean;value:string|null;resolve?:(value:string)=>void};copyAbort?:AbortController};
      w.copyAbort?.abort();
      const ac=new AbortController();
      w.copyAbort=ac;
      const state:{done:boolean;value:string|null;resolve?:(value:string)=>void}={done:false,value:null};
      w.__sheetCopyState=state;
      document.addEventListener('copy',e=>{
        // Observe the native copy without replacing the developer's system clipboard.
        e.preventDefault();
        state.done=true;
        state.value=e.isTrusted?window.getSelection()!.toString():'';
        state.resolve?.(state.value);
      },{once:true,signal:ac.signal});
      return picked;
    });
    assert.match(selection,/test diagnostic/);
    await session.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:4,commands:['copy']});
    await session.send('Input.dispatchKeyEvent',{type:'keyUp',key:'c',code:'KeyC',modifiers:4});
    const copied=await page.evaluate(()=>new Promise<string>((resolve,reject)=>{
      const state=(window as any).__sheetCopyState as {done:boolean;value:string|null;resolve?:(v:string)=>void};
      if(state.done){resolve(state.value??'');return;}
      const timer=window.setTimeout(()=>{
        const sheet=document.querySelector('.fatal-scrim');
        const active=document.activeElement;
        reject(new Error(`native copy event did not fire within 5000ms (hasFocus=${document.hasFocus()}, inside=${Boolean(sheet?.contains(active))}, active=${active?.tagName ?? 'none'}, sel=${window.getSelection()?.toString().length ?? 0})`));
      },5000);
      state.resolve=(v:string)=>{window.clearTimeout(timer);resolve(v);};
    }));
    assert.equal(copied,selection);
  }finally{
    await page.evaluate(()=>(window as unknown as {copyAbort?:AbortController}).copyAbort?.abort()).catch(()=>{});
    await session.send('Emulation.setFocusEmulationEnabled',{enabled:false}).catch(()=>{});
    await session.detach().catch(()=>{});
  }
  const passed=await page.locator('#app').evaluate(el=>el.dispatchEvent(
    new KeyboardEvent('keydown',{key:'a',code:'KeyA',bubbles:true,cancelable:true})));
  assert.equal(passed,false);
});

test('a connected writer leaves composing keys with the person',async()=>{
  const {page}=rig;
  await page.addInitScript(()=>{
    window.addEventListener('keydown',e=>{
      if(e.keyCode===229)Object.assign(window,{composingDown:e});
    },true);
  });
  await page.reload();await scene('board');await scene('mark');
  const session=await page.context().newCDPSession(page);
  try{
    await session.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Process',code:'Enter',windowsVirtualKeyCode:229});
    await session.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    assert.equal(await page.evaluate('window.composingDown.defaultPrevented'),false);
  }finally{await session.detach();}
});

const connectedMark=(page=rig.page)=>page.locator('#app .connect-mark').evaluate(el=>({
  allowed:el.querySelector('[data-connect-who]')?.textContent,
  count:el.querySelector('[data-connect-writes]')?.textContent,
  logo:el.querySelector('[data-connect-mark] img')?.getAttribute('src')??null,
}));
test('forgetting the agent who wrote clears its logo beside the other allowed agent',async()=>{
  const {page}=rig;
  for(const caller of ['claude-code','codex']){
    await page.evaluate(`window.aphroditeAgent.run('connect',{},${JSON.stringify(caller)})`);
    await page.locator('[data-action="ask-allow"]').click();
  }
  const edit=await page.evaluate<{ok:boolean}>("scene.titleEdit('New title')");
  assert.equal(edit.ok,true);
  assert.deepEqual(await connectedMark(),{allowed:'Claude Code, Codex',count:'1',logo:'/brand/agents/claude-spark-clay.svg'});
  await scene('connections');
  await page.locator('[data-action="agent-forget"][data-name="claude-code"]').click();
  assert.deepEqual(await connectedMark(),{allowed:'Codex',count:'1',logo:null});
});

test('setting the current title leaves the connected mark at zero with no writer',async()=>{
  await scene('mark');
  const reply=await rig.page.evaluate<{ok:boolean;seq:number}>('scene.titleEdit()');
  assert.equal(reply.ok,true);
  assert.equal(reply.seq,0);
  assert.deepEqual(await connectedMark(),{allowed:'any agent',count:'0',logo:null});
});

test('batches, system changes and undo count once per recorded change',async()=>{
  const {page}=rig;
  await scene('mark');
  const run=async(kind:string,payload:object,count:number)=>{
    const rev=await page.evaluate<string>("window.aphroditeAgent.run('state').then(r=>r.revision)");
    const reply=await page.evaluate<{error?:string}>(`window.aphroditeAgent.run(${JSON.stringify(kind)},${JSON.stringify({...payload,base_revision:rev})},'claude-code')`);
    assert.equal(reply.error,undefined);
    assert.equal(await page.evaluate("window.aphroditeAgent.run('state').then(r=>r.seq)"),count);
    assert.equal((await connectedMark()).count,String(count));
  };
  const pageId=await page.evaluate<string>("window.aphroditeAgent.run('contract').then(r=>r.active_page_id)");
  const heroId=await page.evaluate<string>("window.aphroditeAgent.run('contract').then(r=>r.pages.find(p=>p.active).blocks.find(b=>b.kind==='hero').block_id)");
  const refused=await page.evaluate<{status:number;error:string}>(`window.aphroditeAgent.run('apply',{
    reason:'Rename the hero block',page_id:${JSON.stringify(pageId)},ops:[{op:'update',block_id:${JSON.stringify(heroId)},fields:{title:'New title'}}]
  },'claude-code')`);
  assert.equal(refused.status,400);
  assert.match(refused.error,/base_revision/);
  assert.deepEqual(await connectedMark(),{allowed:'any agent',count:'0',logo:null});
  const batch={page_id:pageId,ops:[{op:'add',component_kind:'cta'}],reason:'Add a call to action'};
  await run('apply',batch,1);
  await run('system',{id:'mono',reason:'Use the mono system'},2);
  await run('system',{id:'mono',reason:'Keep the mono system'},2);
  await run('act',{action:'undo',data:{seq:'2'},reason:'Take back the system change'},3);
  await run('act',{action:'redo',data:{seq:'2'},reason:'Restore the system change'},4);
});

async function reconnect(page=rig.page){
  await scene('connections',page);
  const toggle=page.locator('.connect-switch [data-action="agent-connect-toggle"]');
  await toggle.click({force:true});
  await toggle.click({force:true});
}
test('a new connection stays at zero when a recorded edit finishes replying',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;
    await page.goto('http://localhost/');
    await scene('board',page);
    await scene('mark',page);
    await page.clock.install({time:new Date('2030-01-01T00:00:00Z')});
    await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
    await page.evaluate("window.oldEdit=scene.titleEdit('Landed before disconnect');void 0");
    assert.equal(await page.evaluate("window.aphroditeAgent.run('state').then(r=>r.seq)"),1);
    assert.equal((await connectedMark(page)).count,'1');
    await reconnect(page);
    await page.clock.runFor(100);
    assert.equal(await boundedWait(page.evaluate('window.oldEdit.then(r=>r.ok)'),5000,'oldEdit did not settle'),true);
    assert.deepEqual(await connectedMark(page),{allowed:'any agent',count:'0',logo:null});
  }finally{await isolated.close();}
});

test('a command waiting for a picture credits only the connection it started under',async()=>{
  const desk=await keyboardBrowser();
  const sample='**/assets/demo-reference.jpg';
  let release!:()=>void;
  const held=new Promise<void>(yes=>{release=yes;});
  try{
    await desk.page.addInitScript(`(() => {
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        convertFileSrc: (p) => p,
        invoke: (cmd) => {
          if (cmd === 'board_media_import') return Promise.resolve({sha: 'a'.repeat(64), mime: 'image/jpeg', bytes: 1024});
          if (cmd === 'board_media_path') return Promise.resolve('/assets/demo-reference.jpg');
          if (cmd === 'board_media_release') return Promise.resolve(null);
          if (cmd === 'workspace_read') return Promise.resolve({revision: 0, path: '/tmp/test', data: null});
          if (cmd === 'workspace_write') return Promise.resolve({revision: 1});
          if (cmd === 'agent_bridge_start') return Promise.resolve({port: 0, token: 't', file: '/tmp/e'});
          if (cmd === 'opened_take') return Promise.resolve({links: [], files: []});
          if (cmd === 'plugin:event|listen') return Promise.resolve(1);
          return Promise.resolve({});
        },
      };
    })();`);
    await desk.page.route(sample,async route=>{
      await held;
      await route.fulfill({path:'public/assets/demo-reference.jpg',contentType:'image/jpeg'});
    },{times:1});
    await desk.page.goto('http://localhost/');
    await desk.page.waitForFunction(()=>Boolean((window as any).aphroditeAgent));
    await desk.page.evaluate('scene.board();scene.mark()');
    const requested=desk.page.waitForRequest(sample,{timeout:10_000});
    const rev=await desk.page.evaluate<string>("window.aphroditeAgent.run('state').then(r=>r.revision)");
    const edit=desk.page.evaluate<{ok:boolean;seq:number;error?:string}>(`window.aphroditeAgent.run('apply',{ops:[{op:'media_add',path:'/tmp/demo.jpg'}],reason:'Place the sample picture',base_revision:${JSON.stringify(rev)}},'claude-code')`);
    edit.catch(()=>{});
    await requested;
    await desk.page.evaluate('scene.connections()');
    const toggle=desk.page.locator('.connect-switch [data-action="agent-connect-toggle"]');
    await toggle.click({force:true});
    await toggle.click({force:true});
    // Wait for the person's 5 s click hold to clear so the in-flight batch is not refused 409 on human lease.
    await desk.page.waitForTimeout(5_200);
    release();
    const reply=await boundedWait(edit,10_000,'media_add edit did not reply');
    assert.equal(reply.ok,true,JSON.stringify(reply));
    assert.equal(reply.seq,1);
    const mark=await desk.page.locator('#app .connect-mark').evaluate(el=>({
      allowed:el.querySelector('[data-connect-who]')?.textContent,
      count:el.querySelector('[data-connect-writes]')?.textContent,
      logo:el.querySelector('[data-connect-mark] img')?.getAttribute('src')??null,
    }));
    assert.deepEqual(mark,{allowed:'any agent',count:'0',logo:null});
  }finally{release();await desk.page.unroute(sample).catch(()=>{});await desk.close();}
});

test('the connection keeps its count and writer across board changes and disk reloads',async()=>{
  const {page}=rig;
  await scene('mark');
  assert.equal(await page.evaluate("scene.titleEdit('First board change').then(r=>r.ok)"),true);
  const mark={allowed:'any agent',count:'1',logo:'/brand/agents/claude-spark-clay.svg'};
  await page.evaluate("scene.disk(localStorage.getItem('aphrodite-project-library-v1'))");
  await page.evaluate("scene.board('Second board')");
  assert.equal(await page.locator('#app').getAttribute('data-project'),'Second board');
  assert.deepEqual(await connectedMark(),mark);
  // Only the first board was saved. Reading that library from disk returns the editor to Home.
  await scene('reloadDisk');
  assert.equal(await page.locator('#app').getAttribute('data-screen'),'home');
  assert.deepEqual(await connectedMark(),mark);
});

type NamedReply = {
  ok?: boolean; status?: number; error?: string; revision: string; seq: number;
  changes: {author: {name: string; kind: string}; reason?: string; source: string; ops: unknown[]}[];
  pages: {page_id: string; active: boolean; blocks: {kind: string; block_id: string; eyebrow?: string; title?: string}[]}[];
  active_page_id: string;
  selection: {block_id: string; page_id: string};
};
function agentCall(kind:string,payload:object={},surface='loopback'){
  return rig.page.evaluate<NamedReply>(`window.aphroditeAgent.run(${JSON.stringify(kind)},${JSON.stringify(payload)},'claude-code',${JSON.stringify(surface)})`);
}

test('retired commands leave the board and ledger alone through each agent door',async()=>{
  await scene('mark');
  const before=await agentCall('contract');
  for(const verb of ['click','type','key','end']){
    for(const [kind,payload,surface] of [[verb,{selector:'#app',key:'1',text:'x'},'loopback'],['ui',{action:verb},'mcp'],[verb,{},'inApp']] as const){
      const reply=await agentCall(kind,payload,surface);
      assert.match(reply.error??'',/no longer exists.*use act/i);
      assert.doesNotMatch(reply.error??'',/command or act/i);
      assert.deepEqual(await agentCall('contract'),before);
    }
  }
  // Retired control names under act / ui act follow the one order (403 non-pressable when open, 423 when door shut, never 410).
  for(const [kind,payload,surface] of [
    ['act',{action:'delegation-return'},'loopback'],
    ['act',{action:'editor-mode',data:{mode:'agent'}},'loopback'],
    ['ui',{action:'act',name:'delegation-return'},'mcp'],
    ['ui',{action:'act',name:'editor-mode',data:{mode:'agent'}},'mcp'],
    ['act',{action:'editor-mode',data:{mode:'agent'}},'inApp'],
  ] as const){
    const reply=await agentCall(kind,payload,surface);
    assert.equal(reply.status,403,`${kind} ${JSON.stringify(payload)} [${surface}] must answer 403 in the one order: ${JSON.stringify(reply)}`);
    assert.equal((reply as {code?:string}).code,undefined);
    assert.equal(reply.error,defaultAgentControlRefusal);
    assert.doesNotMatch(reply.error??'',/no longer exists/i);
    assert.deepEqual(await agentCall('contract'),before);
  }
  // A retired query sent to command / ui command answers in the one order (403 refusal when open, never 410).
  for(const [kind,payload] of [['command',{query:'mode-agent'}],['ui',{action:'command',query:'mode-agent'}]] as const){
    const reply=await agentCall(kind,payload,'loopback');
    assert.equal(reply.status,403,`${kind} mode-agent must answer 403 in the one order: ${JSON.stringify(reply)}`);
    assert.doesNotMatch(reply.error??'',/no longer exists/i);
    assert.deepEqual(await agentCall('contract'),before);
  }
  // With the door shut, retired control names under act / ui act return 423 before non-pressable refusal.
  await rig.page.evaluate('scene.resetDoor([], false)');
  for(const [kind,payload,surface] of [
    ['act',{action:'delegation-return'},'loopback'],
    ['act',{action:'editor-mode',data:{mode:'agent'}},'loopback'],
    ['ui',{action:'act',name:'delegation-return'},'mcp'],
    ['ui',{action:'act',name:'editor-mode',data:{mode:'agent'}},'mcp'],
  ] as const){
    const reply=await agentCall(kind,payload,surface);
    assert.equal(reply.status,423,`closed-door ${kind} ${JSON.stringify(payload)} must return 423: ${JSON.stringify(reply)}`);
    assert.deepEqual(await agentCall('contract'),before);
  }
});

test('named edits require reasons, check revisions and leave chrome free of edit preconditions',async()=>{
  await scene('mark');
  const start=await agentCall('contract');
  const pageId=start.active_page_id;
  const added=await agentCall('apply',{reason:'Add Second page for page switch test.',base_revision:start.revision,ops:[{op:'html_page',name:'Second',html:'<p>Second</p>'}]});
  assert.equal(added.ok,true,added.error);
  const secondId=((added as unknown as {created_pages?:Array<{page_id:string}>}).created_pages?.[0]?.page_id)!;
  for(const [kind,named] of [['act','action'],['ui','name']] as const){
    const verb=kind==='ui'?{action:'act'}:{},made=await agentCall('apply',{reason:'A name to take back.',base_revision:(await agentCall('state')).revision,ops:[{op:'page',page_id:secondId,name:'Named by '+kind}]});
    assert.equal(made.ok,true,made.error);
    const edit={...verb,[named]:'undo',data:{seq:String(made.seq)}};
    const before=await agentCall('state'), reason='Take the name back';
    assert.match((await agentCall(kind,edit)).error??'',/reason/);
    const noRev=await agentCall(kind,{...edit,reason});
    assert.equal(noRev.status,400,`${kind} without base_revision must be refused`);
    assert.match(noRev.error??'',/base_revision.*(?:aphrodite_get_contract|aphrodite_get_changes)/);
    const stale=await agentCall(kind,{...edit,reason,base_revision:'old'});
    assert.equal(stale.status,409);
    assert.equal(stale.revision,before.revision);
    for(const chrome of [{...verb,[named]:'zoom-fit'},{...verb,[named]:'page',data:{id:secondId}}])assert.equal((await agentCall(kind,{...chrome,base_revision:'old'})).ok,true,'looking takes no reason, and no revision is stale for it');
    assert.equal((await agentCall('state')).seq,before.seq);
    assert.equal((await agentCall(kind,{...edit,reason,base_revision:before.revision})).ok,true);
    const [change]=(await agentCall('changes',{since:before.seq,include_view:true})).changes;
    assert.deepEqual([change.author.name,change.reason],['claude-code',reason]);
    await agentCall('act',{action:'page',data:{id:pageId}});
  }
  for(const [kind,payload] of [
    ['command',{query:'Go to Second'}],
    ['ui',{action:'command',query:'Go to Second'}],
  ] as const){
    const refused=await agentCall(kind,payload);
    assert.equal(refused.status,403);
    assert.equal(refused.error,agentCommandRefusal);
    assert.doesNotMatch(refused.error??'',/\bpalette\b/i);
  }
  // O1: literal "selection" and omitted edit blockId are refused on every surface; reading contract and editing by id succeeds even if the person picks another block meanwhile.
  await agentCall('act',{action:'page',data:{id:pageId},reason:'Return to the initial page',base_revision:(await agentCall('state')).revision});
  const contract=await agentCall('contract');
  const activePage=contract.active_page_id;
  const hero=contract.pages.find(p=>p.page_id===activePage)!.blocks.find(b=>b.kind==='hero')!.block_id;
  const otherBlock=contract.pages.find(p=>p.page_id===activePage)!.blocks.find(b=>b.block_id!==hero)!.block_id;
  await agentCall('act',{action:'select',data:{id:hero}});
  const readBack=await agentCall('contract');
  assert.equal(readBack.active_page_id,activePage);
  assert.equal(readBack.selection.block_id,hero);
  for(const surface of ['loopback','mcp','inApp']){
    const before=await agentCall('state',{},surface);
    const refusedSel=await agentCall('apply',{reason:'Change selected hero',base_revision:before.revision,page_id:activePage,ops:[{op:'update',block_id:'selection',fields:{eyebrow:'NO SEL'}}]},surface);
    assert.equal(refusedSel.status,400,surface);
    assert.match(refusedSel.error??'',/aphrodite_get_contract/,surface);
    const refusedEdit=await agentCall('edit',{reason:'Change without blockId',base_revision:before.revision,field:'title',text:'NO ID'},surface);
    assert.equal(refusedEdit.status,400,surface);
    assert.match(refusedEdit.error??'',/aphrodite_get_contract/,surface);
    assert.equal((await agentCall('state',{},surface)).seq,before.seq);
    // Person selects another block before the named edit arrives; the named edit still lands on hero.
    await agentCall('act',{action:'select',data:{id:otherBlock}});
    const applied=await agentCall('apply',{reason:'Change named hero on '+surface,base_revision:before.revision,page_id:activePage,ops:[{op:'update',block_id:hero,fields:{eyebrow:'SET '+surface}}]},surface);
    assert.equal(applied.ok,true,surface+': '+(applied.error??''));
    const after=await agentCall('contract',{format:'detailed'});
    assert.equal(after.pages.find(p=>p.page_id===activePage)!.blocks.find(b=>b.block_id===hero)!.eyebrow,'SET '+surface);
  }
});

test('the demo performs its five documented actions and records its three apply edits',async()=>{
  const {readFileSync}=await import('node:fs');
  const demo=readFileSync(new URL('../docs/DEMO-ASTRA-5MIN.md',import.meta.url),'utf8');
  await scene('mark');
  const before=await agentCall('contract');
  const pageId=before.active_page_id;
  const hero=before.pages.find(p=>p.active)!.blocks.find(b=>b.kind==='hero')!.block_id;
  const lines=[...demo.matchAll(/^curl -s -X POST "\$BASE\/agent\/(\w+)".* -d '(.*)'$/gm)];
  assert.equal(lines.length,5);
  for(const [,kind,raw] of lines){
    const rev=(await agentCall('state')).revision;
    const payload=JSON.parse(raw.replace(`'"$PAGE"'`,pageId).replace(`'"$HERO"'`,hero).replace(`'"$REV"'`,rev));
    const reply=await agentCall(kind,payload);
    assert.equal(reply.ok,true,reply.error);
    if(payload.action==='select')assert.equal((await agentCall('contract')).selection.block_id,hero);
  }
  const edits=(await agentCall('changes',{since:before.seq})).changes;
  assert.deepEqual(edits.map(c=>c.source),['agent:apply','agent:apply','agent:apply']);
  for(const edit of edits){assert.equal(edit.author.name,'claude-code');assert.ok(edit.reason);}
});

test('a named edit preserves the person’s pending words and refuses the resulting stale revision',async()=>{
  await scene('mark');
  const contract=await agentCall('contract');
  const p1=contract.active_page_id;
  const hero=contract.pages.find(p=>p.active)!.blocks.find(b=>b.kind==='hero')!.block_id;
  const added=await agentCall('apply',{reason:'Add second page.',base_revision:contract.revision,ops:[{op:'html_page',name:'Other',html:'<p>Other</p>'}]});
  const p2=((added as unknown as {created_pages?:Array<{page_id:string}>}).created_pages?.[0]?.page_id)!;
  await agentCall('act',{action:'select',data:{id:hero}});
  const before=await agentCall('state');
  await rig.page.locator('.inspector [data-field="title"]').fill('Still writing this');
  await rig.page.waitForTimeout(5200);
  const move={action:'undo',data:{seq:String(before.seq)},reason:'Take the second page back',base_revision:before.revision};
  const stale=await agentCall('act',move);
  assert.equal(stale.status,409);
  const {changes}=await agentCall('changes',{since:before.seq});
  assert.deepEqual(changes.map(c=>[c.author.kind,c.source]),[['person','editor:change']]);
  assert.match(JSON.stringify(changes[0].ops),/Still writing this/);
  assert.equal((await agentCall('act',{...move,base_revision:stale.revision})).status,409,'the person\'s words are on top of it now');
  await rig.page.locator('.inspector [data-field="title"]').fill('And this');await scene('idle');
  assert.equal((await agentCall('act',{action:'page',data:{id:p2}})).ok,true);
  assert.match(JSON.stringify((await agentCall('contract')).pages),/And this/,'looking elsewhere saves the words first too');
  await agentCall('act',{action:'page',data:{id:p1}});
});

test('named project patches leave open forms untouched and record a single agent edit',async()=>{
  const {page}=rig;
  await scene('mark');
  for(const [action,field] of [['project','name'],['language-settings','contentLanguage']]){
    await page.evaluate(act=>{
      const b=document.createElement('button');
      b.id='press-open-form';
      b.dataset.action=act;
      Object.assign(b.style,{position:'fixed',left:'0',top:'0',width:'24px',height:'24px',zIndex:'2147483647'});
      document.body.append(b);
    },action);
    await page.locator('#press-open-form').click();
    await page.evaluate(()=>document.querySelector('#press-open-form')?.remove());
    await page.waitForTimeout(5_200);
    const input=rig.page.locator('#modal-root [name="'+field+'"]');
    const old=await input.inputValue(), next=field==='name'?'A renamed board':old==='en'?'ko':'en';
    const before=await agentCall('state');
    const reason='Use the agreed '+field;
    const reply=await agentCall('apply',{reason,base_revision:before.revision,patch:[{op:'set',on:'project',field,value:next}]});
    assert.equal(reply.ok,true,reply.error);
    assert.equal(await input.inputValue(),old);
    const changes=(await agentCall('changes',{since:before.seq})).changes;
    assert.deepEqual(changes.map(c=>[c.author.name,c.source,c.reason]),[['claude-code','agent:apply',reason]]);
    await page.keyboard.press('Escape');
  }
});

test('panning the board closes the open inspector list',async()=>{
  const {page}=rig;
  await page.locator('[data-block-id][data-kind=hero]').first().click();
  const menu=page.locator('.inspector details.menu-select').first();
  await page.waitForFunction(()=>document.querySelector('.studio')?.getAttribute('data-card-arriving')!=='true');
  await menu.locator('summary').click();
  assert.equal(await menu.evaluate(el=>el.hasAttribute('open')),true);
  const camera=await page.locator('#app').getAttribute('data-camera');
  await page.locator('#canvas-scroll').hover();
  await page.mouse.wheel(0,80);
  await page.waitForFunction(was=>document.querySelector<HTMLElement>('#app')!.dataset.camera!==was,camera);
  assert.equal(await menu.evaluate(el=>el.hasAttribute('open')),false);
});

test('an agent reaching a file picker gets 403 naming its command row',async()=>{
  await scene('mark');
  for(const row of commands)for(const control of row.controls){
    if(control.kind!=='action'||control.author!=='person-only')continue;
    const name=control.name;
    const result=await agentCall('ui',{action:'act',name,reason:'Choose a file'},'mcp');
    assert.equal(result.status,403,name);
    assert.ok(result.error?.includes(row.id)&&result.error.includes(name),name+' · '+result.error);
  }
  assert.equal(await rig.page.locator('input[data-upload]').count(),0);
});

test('a personal file import clicks its file input',async()=>{
  const {page}=rig;
  await scene('mark');
  await page.evaluate(()=>{
    const b=document.createElement('button');
    b.id='press-open-project';
    b.dataset.action='project';
    Object.assign(b.style,{position:'fixed',left:'0',top:'0',width:'24px',height:'24px',zIndex:'2147483647'});
    document.body.append(b);
  });
  await page.locator('#press-open-project').click();
  await page.evaluate(()=>document.querySelector('#press-open-project')?.remove());
  await page.evaluate(()=>{
    document.addEventListener('click',e=>{
      if(e.target instanceof HTMLInputElement&&e.target.type==='file')e.target.dataset.clicked='yes';
    },true);
  });
  await Promise.all([page.waitForEvent('filechooser'),page.locator('#modal-root [data-action="import-project"]').press('Enter')]);
  assert.equal(await page.locator('input[data-upload]').getAttribute('data-clicked'),'yes');
});

test('retrying Get Vibe validates and submits the redrawn form with replacement checked',async()=>{
  const {page}=rig;
  await page.keyboard.press('g');
  await page.locator('#vibe-form input[name="images"]').uncheck();
  await page.locator('#vibe-form [type="submit"]').click();
  const retry=page.locator('[data-action="vibe-retry-replace"]');
  if(!await retry.count()){
    await page.locator('[data-action="apply-vibe"]').click();
    await page.locator('[data-action="autofill"]').first().click();
    await page.locator('#vibe-form input[name="images"]').uncheck();
    await page.locator('#vibe-form [type="submit"]').click();
  }
  await page.evaluate(()=>{
    const validate=HTMLFormElement.prototype.reportValidity;
    HTMLFormElement.prototype.reportValidity=function(){this.dataset.validated='yes';return validate.call(this);};
    document.addEventListener('submit',e=>{
      const form=e.target as HTMLFormElement;
      document.body.dataset.retry=[form.id,form.dataset.validated,new FormData(form).get('replace')].join('/');
    },true);
  });
  await retry.click();
  assert.equal(await page.locator('body').getAttribute('data-retry'),'vibe-form/yes/on');
});

test('a browser save downloads the board for the person with its filename and bytes, while refusing agents',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {page}=rig;
  await page.evaluate("scene.board('Shared board');scene.mark()");
  assert.equal((await agentCall('act',{action:'save-project'})).status,403,'save-project is refused to agents');
  const expected=await scene('boardJson') as string;
  await page.evaluate(()=>{
    const b=document.createElement('button');
    b.id='press-save-project';
    b.dataset.action='save-project';
    Object.assign(b.style,{position:'fixed',left:'0',top:'0',width:'24px',height:'24px',zIndex:'2147483647'});
    document.body.append(b);
  });
  const [file]=await Promise.all([
    page.waitForEvent('download',{timeout:5000}),page.locator('#press-save-project').click(),
  ]);
  await page.evaluate(()=>document.querySelector('#press-save-project')?.remove());
  try{
    assert.equal(file.suggestedFilename(),'shared-board.aphrodite.json');
    assert.deepEqual(await readFile((await file.path())!),Buffer.from(expected));
  }finally{await file.delete();}
});

test('disconnecting refuses a stale named edit before comparing revisions',async()=>{
  const {page}=rig, viewport=page.viewportSize()!;
  try{
    await page.setViewportSize({width:780,height:493});
    assert.equal((await agentCall('connect')).status,'asked');
    await page.locator('.ask-dialog [data-action="ask-allow"]').press('Enter');
    const c0=await agentCall('contract');
    const added=await agentCall('apply',{reason:'Add second page.',base_revision:c0.revision,ops:[{op:'html_page',name:'Second',html:'<p>Second</p>'}]});
    assert.equal(added.ok,true);
    const before=await agentCall('contract');
    const edit={action:'undo',data:{seq:String(added.seq)},reason:'Undo the second page',base_revision:before.revision};
    assert.equal((await agentCall('act',edit)).ok,true);
    const after=await agentCall('state');
    assert.notEqual(after.revision,before.revision);
    await page.locator('.connect-mark > button').press('Enter');
    await page.locator('.ui-pop[data-pop-menu="connection"] [data-action="agent-disconnect"]').press('Enter');
    const denied=await agentCall('act',edit);
    assert.equal(denied.status,423,denied.error);
    assert.match(denied.error!,/writing is off/);
    assert.equal(Object.hasOwn(denied,'revision'),false);
    assert.equal((await agentCall('state')).seq,after.seq);
  }finally{await page.setViewportSize(viewport);}
});

test('the person edits beside an allowed agent and disconnects it from the same board',async()=>{
  const {page}=rig;
  assert.equal((await agentCall('connect')).status,'asked');
  await page.locator('.ask-dialog [data-action="ask-allow"]').click();
  const mark=page.locator('.connect-mark');
  assert.match(await mark.innerText(),/Claude Code/i);
  const before=await agentCall('contract');
  const add={page_id:before.active_page_id,ops:[{op:'add',component_kind:'cta'}],reason:'Offer a next step',base_revision:before.revision};
  assert.equal((await agentCall('apply',add)).ok,true);
  await page.keyboard.press('Control+z');
  const changes=(await agentCall('changes',{since:before.seq})).changes;
  assert.deepEqual(changes.map(c=>[c.author.kind,c.source]),[['agent','agent:apply'],['person','undo']]);
  assert.equal((await agentCall('apply',add)).status,409);
  await mark.locator('[data-pop]').click();
  await page.locator('.ui-pop [data-action="agent-disconnect"]').click();
  assert.equal((await agentCall('apply',add)).status,423);
  assert.equal(await mark.count(),0);
});

test('an unnamed batch is refused, and a named batch lands on its page though another page is picked before it answers',async()=>{
  await scene('mark');
  const rev0=(await agentCall('state')).revision;
  const made=await agentCall('apply',{ops:[{op:'page',name:'Second page'}],reason:'Give the board a second frame',base_revision:rev0});
  assert.equal(made.ok,true,made.error);
  const pages=(await agentCall('contract')).pages;
  const here=pages.find(p=>p.active)!, other=pages.find(p=>!p.active)!;
  assert.ok(other);
  const rev1=(await agentCall('state')).revision;
  const unnamed=await agentCall('apply',{ops:[{op:'add',component_kind:'cta'}],reason:'Unnamed page',base_revision:rev1});
  assert.equal(unnamed.status,400);
  assert.match(unnamed.error??'',/page_id/);
  // Person switches to the other page without changing revision; the named batch still lands on `here`.
  const picked=await agentCall('act',{action:'page',data:{id:other.page_id},reason:'Inspect the other page',base_revision:rev1});
  assert.equal(picked.ok,true,picked.error);
  const batch=await agentCall('apply',{page_id:here.page_id,ops:[{op:'add',component_kind:'cta'}],reason:'Add to the named page',base_revision:rev1});
  assert.equal(batch.ok,true,batch.error);
  const after=await agentCall('contract');
  assert.equal(after.pages.find(p=>p.page_id===here.page_id)!.blocks.length,here.blocks.length+1);
  assert.equal(after.active_page_id,other.page_id);
});

test('a named redo cannot restore the choice and the person can still redo their own',async()=>{
  const {page}=rig;await scene('mark');await scene('chooseControl');
  await page.locator('#test-choose').focus();await page.keyboard.press('Enter');
  assert.equal(await scene('chosen'),true);
  const chooseSeq=String((await agentCall('state')).seq);
  await page.keyboard.press('Control+z');assert.equal(await scene('chosen'),false);
  const rev=(await agentCall('state')).revision;
  for(const [kind,payload] of [
    ['act',{action:'redo',data:{seq:chooseSeq}}],['ui',{action:'act',name:'redo',data:{seq:chooseSeq}}],
  ] as const){
    assert.equal((await agentCall(kind,{...payload,reason:'Restore the recorded step',base_revision:rev})).status,403);
    assert.equal(await scene('chosen'),false);
  }
  for(const [kind,payload] of [
    ['command',{query:'Redo'}],['ui',{action:'command',query:'Redo'}],
  ] as const){
    assert.equal((await agentCall(kind,{...payload,reason:'Restore the recorded step',base_revision:rev})).status,403);
    assert.equal(await scene('chosen'),false);
  }
  await page.keyboard.press('Control+Shift+z');assert.equal(await scene('chosen'),true);
});

/* 0.3-N4: looking a kept link up makes the app fetch an address; an agent with the door open is told it is the person's press. */
test('a connected agent cannot look a kept link up, and is told so in one sentence',async()=>{
  const {page}=rig;
  await scene('mark');
  for(const [kind,payload] of [['act',{action:'reference-lookup',data:{id:'r1'}}],['ui',{action:'act',name:'reference-lookup',data:{id:'r1'}}]] as const){
    const got=await page.evaluate(([k,p])=>(window as unknown as {aphroditeAgent:{run:Function}}).aphroditeAgent.run(k,p,'claude-code'),[kind,payload] as const) as {status?:number;error?:string};
    assert.equal(got.status,403,kind);
    assert.match(got.error??'',/^Only the person at the screen can look a kept link up\./,kind);
  }
});

test('rendered connection and allow dialogs state open-board reading without blanket-read claims in both languages',async()=>{
  const {page}=rig;
  for(const [language,openBoardPattern] of [['en',/open board/i],['ko',/열린 보드/]] as const){
    await page.evaluate(l=>{localStorage.clear();localStorage.setItem('aphrodite-ui-language',l);},language);
    await page.goto('http://localhost/');
    await scene('board');

    await scene('connections');
    await page.locator('#modal-root .connect-lead').waitFor();
    const connectText=await page.locator('#modal-root .modal').innerText();
    assert.match(connectText,openBoardPattern,`connection dialog (${language}) must describe open-board reading: ${connectText}`);
    assert.doesNotMatch(connectText,BLANKET_READ,`connection dialog (${language}) must not claim blanket reading: ${connectText}`);
    await page.keyboard.press('Escape');
    await page.locator('#modal-root .connect-lead').waitFor({state:'detached'});

    await page.evaluate('scene.resetDoor([], false)');
    await scene('request');
    await page.locator('#modal-root .ask-modal').waitFor();
    const askText=await page.locator('#modal-root .ask-modal').innerText();
    assert.match(askText,openBoardPattern,`allow dialog (${language}) must describe open-board reading: ${askText}`);
    assert.doesNotMatch(askText,BLANKET_READ,`allow dialog (${language}) must not claim blanket reading: ${askText}`);
    await page.keyboard.press('Escape');
    await page.locator('#modal-root .ask-modal').waitFor({state:'detached'});
  }
});
