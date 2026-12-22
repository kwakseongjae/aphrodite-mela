import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright-core';
import {editorBundle,serveEditor,readBrowserPid,killBrowserProcess} from './support/keyboard-browser';

/**
 * 0.3-N7d: Chrome keeps what a person submits in a field under the field's name, and offers it back in a dropdown
 * under the next field of that name. #rename-form and #frame-form both name their field "name", so a person who ran
 * the browser build in their own Chrome was offered the board's name under "Page name". keyboardBrowser's incognito
 * contexts keep no form history and the gates' Chrome starts with it off (#40), so this one opens the editor in a
 * profile of its own, under this test's temporary folder, with Chrome's form history on: the full build (Playwright's
 * Chromium when it is installed, the machine's Chrome otherwise, as on CI). The headless shell keeps none, so where
 * no full build is here the test is skipped and says why; on CI that is a failure by name instead.
 *
 * Both sides are measured. Keeping: what Chrome kept is read from the profile's Web Data after it has closed, the way
 * the review measured it (lab/review-board/evidence/reviews/2026-12-09-N1b-fix9g-neon-review.md, section 2).
 * Offering: a trace of the press on the page form's field, where Chrome asks its form history for earlier values of a
 * field it may offer them to (GetFormValuesForElementName) and asks nothing for a field that says autocomplete="off".
 * Headless Chrome never shows the dropdown itself, so the ask is what can be seen.
 *
 * Two forms of the test's own, with fields no app field shares and no autocomplete attribute, are the controls: the
 * first is pressed while tracing until the ask shows (so an empty trace cannot pass by itself) and submitted before
 * the app's forms, the second is submitted after them; both rows must be in Web Data, so a table that never received
 * the later writes cannot pass by itself either. Neither control is pressed once it holds a value, so no dropdown opens.
 */
const ask='GetFormValuesForElementName';
const categories=['toplevel','toplevel.flow','browser','mojom','ui','views','input','blink'];

test('a board name submitted in Chrome with its form history on is never kept, and the page form never asks for one',async t=>{
  const none=(why:string)=>{if(process.env.CI)assert.fail(`${why}; on CI this test must run`);t.skip(why);};
  const executablePath=process.env.CHROME_BIN;
  if(executablePath?.includes('headless-shell'))return none('CHROME_BIN names the headless shell, which keeps no form history, and no full Chrome is asked for');
  const channel=executablePath?undefined:existsSync(chromium.executablePath())?'chromium':'chrome';
  const dir=mkdtempSync(join(tmpdir(),'aphrodite-field-history-'));
  try{
    const output=await editorBundle();
    let context;
    try{context=await chromium.launchPersistentContext(join(dir,'profile'),{executablePath,channel,headless:true,viewport:{width:1440,height:900}});}
    catch(error){if(channel==='chrome'&&/Chromium distribution 'chrome' is not found/.test(String(error)))return none('no full Chrome here: neither Playwright\'s Chromium nor Google Chrome is installed, and the headless shell keeps no form history');throw error;}
    const browser=context.browser();
    assert.ok(browser,'the persistent context gives no browser to trace');
    const pid=await readBrowserPid(browser,15_000);
    const traced=async(press:()=>Promise<unknown>,ms:number)=>{await browser.startTracing(undefined,{categories});await press();await new Promise(r=>setTimeout(r,ms));return (await browser.stopTracing()).toString().split(ask).length-1;};
    let closed=false;
    try{
      await serveEditor(context,output);
      const page=context.pages()[0]??await context.newPage();
      await page.goto('http://localhost/');
      await page.waitForFunction(()=>Boolean((window as any).scene));
      await page.evaluate("scene.board('Field history board')");
      await page.evaluate(()=>{
        for(const [id,bottom] of [['history-control',8],['history-late',48]] as const){
          document.body.insertAdjacentHTML('beforeend',`<form id="${id}" style="position:fixed;left:8px;bottom:${bottom}px;z-index:2147483647"><input name="${id}"><button type="submit">Keep</button></form>`);
          const form=document.querySelector('#'+id)!;
          form.addEventListener('submit',e=>{e.preventDefault();e.stopPropagation();form.remove();});
        }
      });
      let asked=0;
      for(let i=0;i<8&&!asked;i++)asked=await traced(()=>page.locator('#history-control input').click(),1_000);
      assert.ok(asked>0,`this browser's trace never showed ${ask}, even for a field that allows it, so the test cannot see the page form asking`);
      await page.keyboard.type('Kept by the browser');
      await page.keyboard.press('Enter');
      await page.locator('#history-control').waitFor({state:'detached'});

      await page.locator('.ui-cluster-name').click();await page.locator('.ui-pop [data-action="project"]').click();
      await page.locator('#rename-form input[name="name"]').click();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type('Atelier of the week');
      await page.keyboard.press('Enter');
      await page.locator('#rename-form').waitFor({state:'detached'});
      assert.equal(JSON.parse(await page.evaluate('scene.boardJson()')).name,'Atelier of the week','the rename went through the form');

      await page.evaluate("scene.view('layers')");
      await page.locator('.ui-frame-panel [data-action="new-frame"]').click();
      assert.equal(await traced(()=>page.locator('#frame-form input[name="name"]').click(),3_000),0,'the page form\'s name field asked the browser for earlier values to offer');

      await page.keyboard.press('Escape');
      await page.locator('#frame-form').waitFor({state:'detached'});
      await page.locator('#history-late input').click();
      await page.keyboard.type('Written last');
      await page.keyboard.press('Enter');
      await page.locator('#history-late').waitFor({state:'detached'});
    }finally{
      let timer:ReturnType<typeof setTimeout>|undefined;
      closed=await Promise.race([context.close().then(()=>true),new Promise<boolean>(r=>{timer=setTimeout(()=>r(false),60_000);})]);
      clearTimeout(timer);
      if(!closed)killBrowserProcess(pid);
    }
    assert.ok(closed,'Chrome did not close within a minute, so what it kept was never written out');
    const webData=join(dir,'profile','Default','Web Data');
    assert.ok(existsSync(webData),'this browser kept no form history (its profile has no Web Data), so the test shows nothing');
    const db=new DatabaseSync(webData,{readOnly:true});
    const rows=(db.prepare('SELECT name,value FROM autofill').all() as {name:string,value:string}[]).map(r=>`${r.name}: ${r.value}`);
    db.close();
    const controls=['history-control: Kept by the browser','history-late: Written last'];
    assert.deepEqual(controls.filter(c=>!rows.includes(c)),[],`this browser did not keep the controls, so the test shows nothing: ${JSON.stringify(rows)}`);
    assert.deepEqual(rows.filter(r=>!controls.includes(r)),[],'no field of the app is kept by the browser');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
