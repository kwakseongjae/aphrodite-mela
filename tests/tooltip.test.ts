import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {keyboardBrowser} from './support/keyboard-browser';

/*
 * 0.3-N4: one tooltip for every icon-only control, never the browser's title balloon (owner 11/30: "호버했을때 커스텀 툴팁").
 * Name and key caps, a first delay and none among neighbours, hidden on press, shown on keyboard focus, a reason on a
 * control that cannot be used, placed by its edge.
 */
/** Modules that draw a person's design (a page's own HTML), not the app around it, keep whatever titles the design has. */
const designContent=new Set(['src/render.ts','src/moa.ts','src/library-render.ts','src/pattern-render.ts','src/moa-render.ts','src/editor/pointer-lab.ts']);
function sources(dir:string,acc:string[]=[]):string[]{
  for(const name of readdirSync(dir,{withFileTypes:true})){
    const path=join(dir,name.name);
    if(name.isDirectory()){if(!['vendor','generated'].includes(name.name))sources(path,acc);}
    else if(/\.(ts|mjs)$/.test(name.name)&&!designContent.has(path))acc.push(path);
  }
  return acc;
}
test('no part of the app writes a native title, but an iframe its accessible name',()=>{
  const found=sources('src').flatMap(file=>readFileSync(file,'utf8').split('\n').flatMap((line,i)=>{
    const attrs=[...line.matchAll(/(<\w+)?[^<]{0,0}\btitle="/g)].length?[...line.matchAll(/<(\w+)\b[^<>]*?\stitle="/g)].filter(m=>m[1]!=='iframe').map(()=>file+':'+(i+1)+' title attribute'):[];
    const loose=[...line.matchAll(/[\s'"`]title="/g)].length-[...line.matchAll(/<\w+\b[^<>]*?\stitle="/g)].length;
    const props=[...line.matchAll(/(\w+)\.title\s*=(?!=)/g)].filter(m=>!['frame','made'].includes(m[1])&&!/^(b|p|c|a|out|card|root|sample|block|page|entry)$/.test(m[1])).map(m=>file+':'+(i+1)+' '+m[1]+'.title=');
    return [...attrs,...(loose>0?[file+':'+(i+1)+' title="']:[]),...props];
  }));
  assert.deepEqual(found,[]);
});

let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');});

const tip=()=>rig.page.evaluate(()=>{const t=document.querySelector<HTMLElement>('#ui-tip');return t&&!t.hidden&&t.classList.contains('is-on')?{text:t.innerText.replace(/\s+/g,' ').trim(),side:t.dataset.side,box:t.getBoundingClientRect().toJSON()}:null;});

test('nothing on home, on a board or in Quick actions carries a title balloon',async()=>{
  const {page}=rig;
  const titled=()=>page.evaluate(()=>[...document.querySelectorAll('[title]')].filter(el=>el.tagName!=='IFRAME'&&!el.closest('.space-world')).map(el=>el.outerHTML.slice(0,100)));
  await page.locator('[data-action="welcome-dismiss"]').click();
  assert.deepEqual(await titled(),[],'home');
  await page.evaluate('scene.board()');
  assert.deepEqual(await titled(),[],'board');
  await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();
  assert.deepEqual(await titled(),[],'Quick actions');
});

test('the first tooltip waits, a neighbour shows at once, and pressing hides it until the pointer leaves',async()=>{
  const {page}=rig;
  await page.clock.install();
  await page.evaluate('scene.board()');
  const a=page.locator('.ui-rail [data-pop="rail-new"]'),b=page.locator('.ui-rail [data-pop="rail-file"]');
  await a.hover();
  await page.clock.runFor(300);
  assert.equal(await tip(),null,'not yet');
  await page.clock.runFor(250);
  assert.match((await tip())?.text??'',/New page|새 페이지/);
  await b.hover();
  await page.clock.runFor(0);
  assert.match((await tip())?.text??'',/Add a file|파일 넣기/,'a neighbour at once');
  await page.evaluate(()=>{const p=document.createElement('button');p.id='probe';p.dataset.tip='Probe';p.style.cssText='position:fixed;left:600px;top:300px;width:30px;height:30px';document.body.append(p);});
  await page.locator('#probe').hover();await page.clock.runFor(600);
  assert.equal((await tip())?.text,'Probe');
  await page.mouse.down();
  assert.equal(await tip(),null,'gone on press');
  await page.mouse.up();
  await page.clock.runFor(1000);
  assert.equal(await tip(),null,'stays gone while the pointer is on what was pressed');
  await page.mouse.move(900,600);await page.locator('#probe').hover();await page.clock.runFor(600);
  assert.equal((await tip())?.text,'Probe','back again once the pointer has left');
});

test('a keyboard focus shows the name and its keys at once',async()=>{
  const {page}=rig;
  await page.clock.install();
  await page.evaluate('scene.board()');
  await page.evaluate(()=>{const b=document.createElement('button');b.id='probe';b.dataset.tip='Probe';b.dataset.keys='⇧ ⌘ \\';b.style.cssText='position:fixed;left:200px;top:200px;width:30px;height:30px';document.body.append(b);});
  await page.keyboard.press('Shift');
  await page.evaluate(()=>document.querySelector<HTMLElement>('#probe')!.focus());
  await page.clock.runFor(10);
  const shown=await tip();
  assert.ok(shown,'shown on focus');
  assert.equal(await page.evaluate(()=>document.querySelectorAll('#ui-tip .ui-kbd').length),3,'one cap per key');
  assert.equal(shown!.side,'bottom');
  assert.ok(shown!.box.top>=230,'below the control');
});

test('a control that cannot be used says why in a sentence, and its side flips at the window edge',async()=>{
  const {page}=rig;
  await page.clock.install();
  await page.evaluate('scene.board()');
  await page.evaluate(()=>{const wrap=document.createElement('div');wrap.dataset.tipSide='right';wrap.innerHTML='<button id="why" data-action="commands" aria-disabled="true" data-tip="Share" data-why="Sharing comes in a later release." style="position:fixed;left:1400px;top:400px;width:30px;height:30px"></button>';document.body.append(wrap);});
  await page.locator('#why').hover();
  await page.clock.runFor(600);
  const shown=await tip();
  assert.equal(shown?.text,'Sharing comes in a later release.');
  assert.equal(shown?.side,'left','no room on the right');
  assert.ok(shown!.box.right<=1400);
  await page.locator('#why').click({force:true});
  assert.equal(await page.evaluate(()=>document.querySelector('#modal-root')!.children.length),0,'pressing it does nothing');
});

test('with reduced motion the tooltip appears without a fade',async()=>{
  const {page}=rig;
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate('scene.board()');
  const dur=await page.evaluate(()=>getComputedStyle(document.querySelector('#ui-tip')!).transitionDuration);
  assert.equal(dur,'0s');
  await page.emulateMedia({reducedMotion:null});
});

test('a control that cannot be used looks it: Preview on an empty board is dimmed like a disabled one',async()=>{
  const {page}=rig;
  await page.evaluate('scene.board("Empty")');
  const off=page.locator('[data-action="preview"][aria-disabled="true"]').first();
  assert.ok(await off.count(),'Preview is off on an empty board');
  assert.equal(await off.evaluate(el=>getComputedStyle(el).opacity),'0.4');
});
