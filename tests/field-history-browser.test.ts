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
 * under the next field of that name. #rename-form and #page-form both name their field "name", so a person who ran
 * the browser build in their own Chrome was offered the board's name under "Page name". keyboardBrowser's incognito
 * contexts keep no form history and the gates' Chrome starts with it off (#40), so this one opens the editor in a
 * profile of its own, under this test's temporary folder, with Chrome's form history on: the full build (Playwright's
 * Chromium when it is installed, the machine's Chrome otherwise, as on CI). The headless shell keeps none, so where
 * no full build is here the test is skipped and says why; on CI that is a failure by name instead.
 * What Chrome kept is read from the profile's Web Data after it has closed, the way the review measured it
 * (lab/review-board/evidence/reviews/2026-12-09-N1b-fix9g-neon-review.md, section 2).
 *
 * A form of the test's own, with a field no app field shares and no autocomplete attribute, is submitted first in the
 * same profile: its row is what shows Chrome kept form history at all, so an empty table cannot pass by itself.
 */
test('a board name submitted in Chrome with its form history on is never kept for the page form beside it',async t=>{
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
    const pid=context.browser()?await readBrowserPid(context.browser()!,15_000):undefined;
    let closed=false;
    try{
      await serveEditor(context,output);
      const page=context.pages()[0]??await context.newPage();
      await page.goto('http://localhost/');
      await page.waitForFunction(()=>Boolean((window as any).scene));
      await page.evaluate("scene.board('Field history board')");
      await page.evaluate(()=>{
        document.body.insertAdjacentHTML('beforeend','<form id="history-control" style="position:fixed;left:8px;bottom:8px;z-index:2147483647"><input name="history-control"><button type="submit">Keep</button></form>');
        const form=document.querySelector('#history-control')!;
        form.addEventListener('submit',e=>{e.preventDefault();e.stopPropagation();form.remove();});
      });
      await page.locator('#history-control input').click();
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
      await page.locator('[data-action="add-page"]').click();
      await page.locator('#page-form input[name="name"]').click();
      await page.waitForTimeout(500);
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
    const rows=db.prepare('SELECT name,value FROM autofill').all() as {name:string,value:string}[];
    db.close();
    assert.ok(rows.some(r=>r.name==='history-control'&&r.value==='Kept by the browser'),`this browser kept no form history, so the test shows nothing: ${JSON.stringify(rows)}`);
    assert.deepEqual(rows.filter(r=>r.name!=='history-control').map(r=>`${r.name}: ${r.value}`),[],'no field of the app is kept by the browser');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
