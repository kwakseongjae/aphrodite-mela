import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/* 0.3-N4: 빠른 실행 as drawn: the lit row keeps one width whether the list scrolls or not, and nothing draws a line between the field and esc. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');await rig.page.evaluate('scene.board()');});

/* The test browser floats its scrollbar over the list, so the width cannot differ here; on a Mac set to always show
   scrollbars the bar takes room, and the list keeps that room in both states so the lit row never changes width. */
test('the list keeps the scrollbar\'s room whether it scrolls or not, so the lit row keeps one width',async()=>{
  const {page}=rig;
  await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();
  // Found and measured in one trip: a query replaces the whole list, and a row found in the old one measures 0.
  const seen=()=>page.evaluate(()=>{const list=document.querySelector('#command-list')!;return {scrolls:list.scrollHeight>list.clientHeight,lit:Math.round(list.querySelector('.ui-quick-row.is-active')!.getBoundingClientRect().width)};});
  assert.equal(await page.locator('#command-list').evaluate(el=>getComputedStyle(el).scrollbarGutter),'stable');
  const whole=await seen();
  assert.equal(whole.scrolls,true);assert.ok(whole.lit>0);
  await page.locator('#command-search').fill('전체 보기');
  await page.waitForFunction(()=>{const list=document.querySelector('#command-list')!;return list.scrollHeight<=list.clientHeight;});
  assert.deepEqual(await seen(),{scrolls:false,lit:whole.lit});
});

test('between the field and esc there is nothing drawn: no border, no element, and the caret is the field\'s own',async()=>{
  const {page}=rig;
  await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();
  const seen=await page.evaluate(()=>{
    const field=document.querySelector<HTMLElement>('#command-search')!,keys=field.nextElementSibling as HTMLElement,fs=getComputedStyle(field),ks=getComputedStyle(keys);
    return {next:keys.className,between:keys.getBoundingClientRect().left-field.getBoundingClientRect().right,
      borders:[fs.borderRightWidth,ks.borderLeftWidth,fs.outlineStyle,ks.boxShadow],caret:fs.caretColor!=='transparent',focused:document.activeElement===field};
  });
  assert.equal(seen.next,'ui-keys');
  assert.ok(seen.between>=0);
  assert.deepEqual(seen.borders,['0px','0px','none','none']);
  assert.ok(seen.caret&&seen.focused);
});

test('Enter resolves the edited query immediately and reopening cancels the previous search',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;
    await page.setViewportSize({width:1440,height:900});
    await page.goto('http://localhost/');
    await page.evaluate('scene.board()');
    await page.clock.install();
    await page.keyboard.press('Meta+k');
    await page.locator('#command-search').fill('View only');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#app').getAttribute('data-view-only'),'true');
    await page.keyboard.press('Meta+k');await page.locator('#command-search').fill('zzyyxwx');
    await page.keyboard.press('Escape');await page.keyboard.press('Meta+k');await page.clock.runFor(150);
    assert.equal(await page.locator('#command-search').inputValue(),'');
    assert.ok(await page.locator('#command-list [data-action="new-frame"]').count()>0);
  }finally{await isolated.close();}
});
test('unmatched words go to the request bar, and its shortcut works inside Quick actions',async()=>{
  const {page}=rig;
  for(const key of ['Enter','Meta+l']){
    await page.keyboard.press('Meta+k');
    const text='zzyy <wave> '+key;
    await page.locator('#command-search').fill(text);
    await page.locator('.ui-quick-none').waitFor();await page.keyboard.press(key);
    assert.equal(await page.locator('#command-search').count(),0);
    const field=page.locator('#request-text');
    assert.ok(await field.evaluate(el=>el===document.activeElement));assert.equal(await field.inputValue(),text);
  }
});
