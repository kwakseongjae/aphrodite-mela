import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {HOME_FRAMES} from '../src/workspace/home-pages';
import {HOME_WEIGHT,pageWeight} from '../src/workspace/page-glance';
import {readFileSync} from 'node:fs';
import {appPolicy} from '../src/csp.mjs';
import {framedDocument} from '../src/free-page';
import {contrastRatio} from '../src/design/contrast';
import {keyboardBrowser} from './support/keyboard-browser';
import {atRest,best,knownWork} from './support/pace';

/* 0.3-TN2 fix 1: Home shows real pages and stays quick: frames only near the view, taken away when far, never more than the ceiling, and none drawn again by typing. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{const {page}=rig;if(page.url()!=='about:blank')await page.evaluate(()=>localStorage.clear());await page.setViewportSize({width:1440,height:900});await page.goto('http://localhost/');await page.evaluate('scene.mark()');
  await page.evaluate(()=>document.addEventListener('load',e=>{if((e.target as Element).matches?.('iframe'))(e.target as any).drawn=true;},true));});
const frames=()=>rig.page.locator('.ui-home-frame').count();
/** Home has nothing left to draw, however long that takes here: every page in view shows itself, loaded, or its name; one near the view does too, unless the ceiling is reached; one far from it holds nothing. Then how many frames there are. */
const settled=async()=>{
  await rig.page.waitForFunction(ceiling=>{
    const list=document.querySelector('.ui-home-main')!.getBoundingClientRect(),places=[...document.querySelectorAll<HTMLElement>('[data-home-page]')].filter(el=>!el.closest('[hidden]')),full=document.querySelectorAll('.ui-home-frame').length>=ceiling;
    const done=places.length>0&&places.every(el=>{
      const r=el.getBoundingClientRect(),far=Math.max(0,list.top-r.bottom,r.top-list.bottom),frame=el.querySelector('iframe'),shows=frame?!!(frame as any).drawn:!!el.querySelector('.ui-home-name,img');
      return far>242?!el.firstChild:far>238||far>0&&full||shows;
    });
    // Held for a moment, since a card that has just come or gone is acted on a little later.
    const w=window as any,state=done?String(document.querySelectorAll('.ui-home-frame').length):'';if(state!==w.homeState){w.homeState=state;w.homeSince=performance.now();}
    return done&&performance.now()-w.homeSince>400;
  },HOME_FRAMES,{timeout:180_000,polling:50});
  await rig.page.evaluate(()=>{(window as any).homeState=undefined;});return frames();
};
/** Boards of four pages, made as the app keeps them, and Home opened on them. */
async function boards(n:number,html=(b:number,p:number)=>`<style>body{background:hsl(${b*7} 60% 80%)}</style><h1>Board ${b} page ${p} with some words on it</h1>`){
  const pages=Array.from({length:n},(_,b)=>Array.from({length:4},(_,p)=>({name:`Page ${b}-${p}`,html:html(b,p)})));
  await rig.page.evaluate(pages=>(window as any).scene.manyBoards(pages),pages);
  await rig.page.locator('.folio-card').nth(n-1).waitFor({state:'attached'});
}

test('only cards in view or near it hold a live page: a far one gives its frames back, and there are never more than the ceiling',async()=>{
  const {page}=rig;await boards(60);
  const top=await settled();assert.ok(top>0&&top<=HOME_FRAMES,String(top));
  assert.equal(await page.locator('.folio-card').last().locator('iframe').count(),0,'the last card waits');
  let most=0;const scroller=page.locator('.ui-home-main');
  for(let i=0;i<30;i++){await scroller.evaluate(el=>{el.scrollTop+=450;});await page.waitForTimeout(60);most=Math.max(most,await frames());}
  const end=await settled();most=Math.max(most,end);assert.ok(most<=HOME_FRAMES,'at most '+most);
  assert.ok(await page.locator('.folio-card').last().locator('iframe').count(),'the last card shows its pages');
  assert.equal(await page.locator('.folio-card').first().locator('iframe').count(),0,'the first gave them back');
  await scroller.evaluate(el=>{el.scrollTop=0;});await settled();assert.ok(await page.locator('.folio-card').first().locator('iframe').count(),'and takes them again');
});
test('past the ceiling a page is its name, not an empty sheet',async()=>{
  const {page}=rig;await page.setViewportSize({width:2560,height:1800});await boards(80);
  assert.equal(await settled(),HOME_FRAMES,'as many as there may be');assert.ok(await page.locator('.ui-home-name').count()>0,'and names past them');
});
test('typing in the search draws no page again: the cards it leaves keep the very frames they had, and so do the ones that come back',async()=>{
  const {page}=rig;await boards(12);await settled();
  await page.evaluate(()=>{(window as any).loads=0;for(const f of document.querySelectorAll('.ui-home-frame'))(f as any).was=true;document.addEventListener('load',e=>{if((e.target as Element).matches?.('iframe'))(window as any).loads++;},true);});
  const kept=()=>page.evaluate(()=>[...document.querySelectorAll<HTMLElement>('.folio-card:not([hidden]) .ui-home-frame')].every(f=>(f as any).was));
  for(const text of ['B','Bo','Board 1','Board 11','Board 1','']){await page.locator('#project-search').fill(text);await settled();assert.ok(await kept(),JSON.stringify(text));}
  assert.equal(await page.locator('.folio-card:not([hidden])').count(),12);assert.equal(await page.evaluate(()=>(window as any).loads),0);
  await page.locator('#project-search').fill('nothing like it');assert.equal(await page.locator('.folio-card:not([hidden])').count(),0);assert.ok(await page.locator('.folio-empty').isVisible());
  await page.locator('#project-search').fill('');assert.equal(await page.locator('.folio-empty').count(),0);
});
test('a card drawn again for another reason keeps the page it shows until that page changes',async()=>{
  const {page}=rig;await boards(3);await settled();
  const mark=()=>page.evaluate(()=>{const f=[...document.querySelectorAll('.ui-home-frame')];const was=f.filter(x=>(x as any).was).length;f.forEach(x=>{(x as any).was=true;});return [f.length,was];});
  await mark();await page.locator('.folio-card').first().hover();await page.locator('.folio-card').first().locator('[data-action="hub-pin"]').click();await settled();
  const [now,was]=await mark();assert.equal(now,12);assert.equal(was,12,'pinning a board loads nothing again');
});
test('a page its scripts draw, one that waits to be revealed, a page with nothing in it and a video show their names; a page that stands without its scripts shows itself',async()=>{
  const {page}=rig,pages=[
    ['Drawn by script','<div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript><script>root.textContent="x"</script>'],
    ['Revealed','<style>.r{opacity:0;transition:opacity 1s}.r.in{opacity:1}</style><section class="r"><h1>All of these words wait for a script to come</h1></section><script>1</script>'],
    ['Stands','<h1>These words are here from the start, scripts or not</h1><div class="r"></div><script>1</script>'],
    ['Animated','<style>@keyframes a{to{opacity:1}}.r{opacity:0;animation:a 1s forwards}</style><p class="r">Brought in by the style alone, no script needed</p><script>1</script>']];
  await page.evaluate(p=>(window as any).scene.manyBoards([p]),pages.map(([name,html])=>({name,html})));await settled();
  assert.deepEqual(await page.locator('.ui-home-name').allInnerTexts(),['Drawn by script','Revealed']);assert.equal(await frames(),2);
});
test('no page on Home runs a script, takes a file for itself or asks for the desktop\'s copy',async()=>{
  const {page}=rig;await boards(1);await settled();
  assert.deepEqual(await page.locator('.ui-home-frame').evaluateAll(all=>all.map(f=>[f.getAttribute('sandbox'),f.hasAttribute('srcdoc'),f.hasAttribute('src')])),Array(4).fill(['',true,false]));
});
test('a page too heavy to draw at once shows its name, and Home answers while it is there; one with a large picture in it is drawn',async()=>{
  const {page}=rig,rules=(n:number)=>'<style>'+Array.from({length:n},(_,i)=>`body div:not(.z${i}) p:nth-child(odd) span{opacity:1}`).join('')+'</style>',rows=(n:number)=>'<div><p><span>word</span></p></div>'.repeat(n);
  const pages=[['Many rules',rules(3000)+rows(2000)+'<script>1</script>'],['Many rules, no script',rules(3000)+rows(2000)],['Rules a script page is read by',rules(400)+rows(1000)+'<script>1</script>'],['Long',rows(12000)],['A picture inside','<h1>These words stand beside a large picture</h1><img src="data:image/png;base64,'+'A'.repeat(1_500_000)+'">']];
  for(const [name,html] of pages.slice(0,2))assert.ok(pageWeight(html).pairs>HOME_WEIGHT.draw,name);assert.ok(pageWeight(pages[3][1]).text>HOME_WEIGHT.text);assert.ok(pageWeight(pages[4][1]).text<200);
  const unit=await knownWork(page);
  // From the moment the boards are there: what Home does with their pages, not the making of the boards.
  await page.evaluate(p=>{const w=window as any;w.scene.manyBoards(p);w.worst=0;let last=performance.now();setInterval(()=>{const now=performance.now();w.worst=Math.max(w.worst,now-last);last=now;},10);},pages.map(([name,html])=>[{name,html}]));await settled();
  // It is about 15 times the known work, on a fast machine and a slow one; without the weights, 240 and more.
  const worst=await page.evaluate('worst')as number,known=Math.max(unit,await knownWork(page));
  assert.ok(worst<known*75,`the window did not answer for ${Math.round(worst)} ms, where the known work takes ${Math.round(known)}`);
  assert.deepEqual((await page.locator('.ui-home-name').allInnerTexts()).sort(),['Long','Many rules','Many rules, no script','Rules a script page is read by']);assert.equal(await frames(),1);
});
test('weighing a page takes one pass, whatever it leaves open: twice the page takes about twice the time, and the most Home reads takes a moment',()=>{
  const shapes:Record<string,string>={'a style never closed':'<style ','a style never closed, with rules':'<style>x{','styles that close':'<style>x{}</style>','a comment never closed':'<!--','tags never closed':'<b ','elements left open':'<b><i><p>','quotes left open':'<a title="','embedded files':'data:aaaa '};
  // Against ten plain walks over as many characters, on this machine: one pass is a few of those, and the square of the page is thousands.
  const whole='x'.repeat(HOME_WEIGHT.text);let seen=0;const walk=best(()=>{for(let n=0;n<10;n++)for(let i=0;i<whole.length;i++)seen+=whole.charCodeAt(i);});assert.ok(seen);
  for(const [name,piece] of Object.entries(shapes)){
    const most=piece.repeat(Math.floor(HOME_WEIGHT.text/piece.length)),took=best(()=>{pageWeight(most);});assert.ok(took<walk*40,`${name}: ${Math.round(took)} ms for ${most.length} characters, where ten walks take ${walk.toFixed(1)}`);
    const longest=piece.repeat(Math.floor(2_000_000/piece.length)),long=best(()=>{pageWeight(longest);});assert.ok(long<walk*40*5,`${name}, as long as a page may be: ${Math.round(long)} ms`);
  }
});
test('a page that costs an engine the square of its elements is named, and an ordinary page with the same things in it is drawn',async()=>{
  const {page}=rig,list=(n:number)=>'<ul>'+'<li><p>A line of words</p></li>'.repeat(n)+'</ul>';
  const heavy=[['Left open','<b><i>words'.repeat(4000)],['Nested','<div>'.repeat(4000)+'words'],['Looks along','<style>p:has(~ i){color:red}</style>'+'<p>word</p>'.repeat(12000)],['Many selectors in one rule','<style>'+Array.from({length:3000},(_,i)=>'.c'+i+' p').join()+'{color:red}</style>'+list(3000)]],plain=[['Ordinary','<style>'+Array.from({length:12},(_,i)=>'.c'+i+':has(p){color:red}').join('')+'li:nth-of-type(2n){color:red}</style>'+list(400)+'<svg><path d="M0 0"/><path d="M1 1"/></svg>']];
  await page.evaluate(p=>(window as any).scene.manyBoards(p),[...heavy,...plain].map(([name,html])=>[{name,html}]));await settled();
  assert.deepEqual((await page.locator('.ui-home-name').allInnerTexts()).sort(),heavy.map(([name])=>name).sort());assert.equal(await frames(),1);
});
test('a poster of a few large words is drawn though it has a script',async()=>{
  const {page}=rig;await page.evaluate(()=>(window as any).scene.manyBoards([[{name:'Poster',html:'<style>body{background:#f3c}</style><h1>봄 축제</h1><script>1</script>'},{name:'Loading',html:'<div id="root">Loading</div><script>1</script>'}]]));await settled();
  assert.equal(await frames(),1);assert.deepEqual(await page.locator('.ui-home-name').allInnerTexts(),['Loading']);
});
test('what a card\'s menu says when there is nowhere to move a board reads at 4.5 in both themes, in the colour it is drawn',async()=>{
  const {page}=rig,hex=(c:string)=>'#'+(c.match(/\d+/g)??[]).slice(0,3).map(n=>(+n).toString(16).padStart(2,'0')).join('');await boards(1);
  for(const theme of ['light','dark']){
    await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme);await page.locator('.folio-card').first().hover();await page.locator('.folio-card .folio-more').first().evaluate((el:HTMLDetailsElement)=>{el.open=true;});await atRest(page);
    const [fg,bg,seen]=await page.locator('.folio-menu-empty').first().evaluate(el=>{let seen=1,ground='';for(let at:Element|null=el;at;at=at.parentElement){const s=getComputedStyle(at);if(!ground&&!/rgba\(0, 0, 0, 0\)|transparent/.test(s.backgroundColor))ground=s.backgroundColor;if(!ground||at===el)seen*=+s.opacity;}return [getComputedStyle(el).color,ground,seen] as [string,string,number];}).then(([a,b,seen])=>[hex(a),hex(b),seen] as const);
    assert.equal(seen,1,theme+': nothing thins it');assert.ok(contrastRatio(fg,bg)>=4.5,`${theme}: ${fg} on ${bg} is ${contrastRatio(fg,bg).toFixed(2)}`);
  }
});
test('a font written into a page is its own on Home in the desktop app too: the app\'s rules hold a still page as well as its own do',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated,font=readFileSync(new URL('../public/fonts/GeistMonoVariable.woff2',import.meta.url)).toString('base64'),doc=framedDocument(`<style>@font-face{font-family:Mine;src:url(data:font/woff2;base64,${font})}h1{font:40px Mine}</style><h1>Words</h1>`,{media:()=>undefined,origins:[]});
    const refused:string[]=[];page.on('console',m=>{if(/font/i.test(m.text())&&/Content Security Policy|refused/i.test(m.text()))refused.push(m.text());});
    for(const [policy,lets] of [[appPolicy('desktop'),true],[appPolicy('desktop').replace(/font-src[^;]*; /,''),false]] as const){
      refused.length=0;await page.route('**/still',route=>route.fulfill({contentType:'text/html',headers:{'content-security-policy':policy},body:'<!doctype html><iframe sandbox="" style="width:600px;height:200px" srcdoc="'+doc.replace(/&/g,'&amp;').replace(/"/g,'&quot;')+'"></iframe>'}));
      await page.goto('http://localhost/still');
      const status=await page.frames()[1].evaluate(async()=>{await document.fonts.load('40px Mine').catch(()=>{});return [...document.fonts].map(f=>f.status);});
      assert.deepEqual(status,[lets?'loaded':'error']);assert.equal(refused.length===0,lets,refused.join());await page.unroute('**/still');
    }
  }finally{await isolated.close();}
});
