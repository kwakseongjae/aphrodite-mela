import ts from 'typescript';
import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {keyboardBrowser} from './support/keyboard-browser';

/*
 * 0.3-N4: one tooltip for every icon-only control, never the browser's title balloon.
 * Name and key caps, a first delay and none among neighbours, hidden on press, shown on keyboard focus, a reason on a
 * control that cannot be used, placed by its edge.
 */
function sources(dir:string):string[]{
  return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    const path=join(dir,entry.name);
    return entry.isDirectory()?sources(path):/\.(ts|mjs)$/.test(path)?[path]:[];
  });
}
test('no app module writes a native title, including in an unopened dialog',()=>{
  const files=sources('src');
  const program=ts.createProgram(files,{allowJs:true,target:ts.ScriptTarget.ESNext,skipLibCheck:true});
  const checker=program.getTypeChecker(),found:string[]=[];
  for(const file of files){
    const source=program.getSourceFile(file)!;
    const html=(s:string)=>/\stitle\s*=\s*[^>\s]/i.test(s.replace(/<iframe\b[^>]*?\stitle\s*=/gi,'<iframe aria-label='));
    function visit(n:ts.Node){
      let owner:ts.Expression|undefined;
      if(ts.isBinaryExpression(n)&&n.operatorToken.kind===ts.SyntaxKind.EqualsToken&&ts.isPropertyAccessExpression(n.left)&&n.left.name.text==='title')owner=n.left.expression;
      if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==='setAttribute'&&n.arguments[0]&&ts.isStringLiteralLike(n.arguments[0])&&n.arguments[0].text.toLowerCase()==='title')owner=n.expression.expression;
      const types=owner?checker.getTypeAtLocation(owner):undefined;
      const tooltip=types&&(types.isUnion()?types.types:[types]).some(t=>t.getProperty('getAttribute')&&!t.getProperty('contentWindow'));
      const markup=ts.isTemplateExpression(n)?n.head.text+n.templateSpans.map(s=>'{}'+s.literal.text).join(''):ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n)?n.text:'';
      if(tooltip||html(markup))found.push(file+':'+(source.getLineAndCharacterOfPosition(n.getStart()).line+1));
      ts.forEachChild(n,visit);
    }
    visit(source);
  }
  assert.deepEqual(found,[]);
});

let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
beforeEach(async()=>{if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());await rig.page.setViewportSize({width:1440,height:900});await rig.page.goto('http://localhost/');});

const tip=(page=rig.page)=>page.evaluate(()=>{const t=document.querySelector<HTMLElement>('#ui-tip');return t&&!t.hidden&&t.classList.contains('is-on')?{text:t.innerText.replace(/\s+/g,' ').trim(),side:t.dataset.side,box:t.getBoundingClientRect().toJSON()}:null;});

test('nothing on home, on a board or in Quick actions carries a title balloon',async()=>{
  const {page}=rig;
  const titled=()=>page.evaluate(()=>[...document.querySelectorAll('[title]')].filter(el=>el.tagName!=='IFRAME'&&(!el.closest('.design-page')||el.matches('[data-action],.block-wrap'))).map(el=>el.outerHTML.slice(0,100)));
  await page.locator('[data-action="welcome-dismiss"]').click();
  assert.deepEqual(await titled(),[],'home');
  await page.evaluate('scene.board()');
  assert.deepEqual(await titled(),[],'board');
  await page.keyboard.press('Meta+k');await page.locator('#command-search').waitFor();
  assert.deepEqual(await titled(),[],'Quick actions');
});

test('the first tooltip waits, a neighbour shows at once, and pressing hides it until the pointer leaves',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;
    await page.setViewportSize({width:1440,height:900});
    await page.goto('http://localhost/');
    await page.clock.install();
    await page.evaluate('scene.board()');
    const a=page.locator('.ui-rail [data-pop="rail-new"]'),b=page.locator('.ui-rail [data-pop="rail-file"]');
    // Installed, the clock still runs; stopped, only runFor moves it, however long a step takes here.
    await page.clock.pauseAt(await page.evaluate(()=>Date.now()+1000));
    await a.hover();
    await page.clock.runFor(300);
    assert.equal(await tip(page),null,'not yet');
    await page.clock.runFor(250);
    assert.match((await tip(page))?.text??'',/New page|새 페이지/);
    await b.hover();
    await page.clock.runFor(0);
    assert.match((await tip(page))?.text??'',/Add a file|파일 넣기/,'a neighbour at once');
    await page.evaluate(()=>{const p=document.createElement('button');p.id='probe';p.dataset.tip='Probe';p.style.cssText='position:fixed;left:600px;top:300px;width:30px;height:30px';document.body.append(p);});
    await page.locator('#probe').hover();await page.clock.runFor(600);
    assert.equal((await tip(page))?.text,'Probe');
    await page.mouse.down();
    assert.equal(await tip(page),null,'gone on press');
    await page.mouse.up();
    await page.clock.runFor(1000);
    assert.equal(await tip(page),null,'stays gone while the pointer is on what was pressed');
    await page.mouse.move(900,600);await page.locator('#probe').hover();await page.clock.runFor(600);
    assert.equal((await tip(page))?.text,'Probe','back again once the pointer has left');
  }finally{await isolated.close();}
});

test('a keyboard focus shows the name and its keys at once',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;
    await page.setViewportSize({width:1440,height:900});
    await page.goto('http://localhost/');
    await page.clock.install();
    await page.evaluate('scene.board()');
    await page.evaluate(()=>{const b=document.createElement('button');b.id='probe';b.dataset.tip='Probe';b.dataset.keys='⇧ ⌘ \\';b.style.cssText='position:fixed;left:200px;top:200px;width:30px;height:30px';document.body.append(b);});
    await page.keyboard.press('Shift');
    await page.evaluate(()=>document.querySelector<HTMLElement>('#probe')!.focus());
    await page.clock.runFor(10);
    const shown=await tip(page);
    assert.ok(shown,'shown on focus');
    assert.equal(await page.evaluate(()=>document.querySelectorAll('#ui-tip .ui-kbd').length),3,'one cap per key');
    assert.equal(shown!.side,'bottom');
    assert.ok(shown!.box.top>=230,'below the control');
  }finally{await isolated.close();}
});

test('a control that cannot be used says why in a sentence, and its side flips at the window edge',async()=>{
  const isolated=await rig.openPage();
  try{
    const {page}=isolated;
    await page.setViewportSize({width:1440,height:900});
    await page.goto('http://localhost/');
    await page.clock.install();
    await page.evaluate('scene.board()');
    await page.evaluate(()=>{const wrap=document.createElement('div');wrap.dataset.tipSide='right';wrap.innerHTML='<button id="why" data-action="commands" aria-disabled="true" data-tip="Share" data-why="Sharing comes in a later release." style="position:fixed;left:1400px;top:400px;width:30px;height:30px"></button>';document.body.append(wrap);});
    await page.locator('#why').hover();
    await page.clock.runFor(600);
    const shown=await tip(page);
    assert.equal(shown?.text,'Sharing comes in a later release.');
    assert.equal(shown?.side,'left','no room on the right');
    assert.ok(shown!.box.right<=1400);
    await page.locator('#why').click({force:true});
    assert.equal(await page.evaluate(()=>document.querySelector('#modal-root')!.children.length),0,'pressing it does nothing');
  }finally{await isolated.close();}
});

test('with reduced motion the tooltip appears without a fade',async()=>{
  const {page}=rig;
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate('scene.board()');
  const dur=await page.evaluate(()=>getComputedStyle(document.querySelector('#ui-tip')!).transitionDuration);
  assert.equal(dur,'0s');
  await page.emulateMedia({reducedMotion:null});
});

test('a control that cannot be used looks it: seeing one page on an empty board is dimmed like a disabled one',async()=>{
  const {page}=rig;
  await page.evaluate('scene.board("Empty")');
  const off=page.locator('[data-action="page-view"][aria-disabled="true"]').first();
  assert.ok(await off.count(),'it is off on an empty board');
  assert.equal(await off.evaluate(el=>getComputedStyle(el).opacity),'0.4');
});

for(const action of ['Enter','Space','remove']){
  test('a focused tooltip disappears on '+action,async()=>{
    const {page}=rig;
    await page.evaluate('scene.board()');
    const button=page.locator('.ui-rail [data-pop="rail-new"]');
    await page.keyboard.press('Shift');await button.focus();
    await page.locator('#ui-tip.is-on').waitFor();
    if(action==='remove')await button.evaluate(el=>el.remove());else await page.keyboard.down(action);
    try{assert.equal(await tip(),null);}finally{if(action!=='remove')await page.keyboard.up(action);}
  });
}

test('removing a hovered owner dismisses its tooltip without moving focus or the pointer',async()=>{
  const {page}=rig;await page.evaluate('scene.board()');
  const button=page.locator('.ui-rail [data-pop="rail-file"]');
  await button.hover();await page.locator('#ui-tip.is-on').waitFor();
  assert.equal(await button.evaluate(el=>el===document.activeElement),false);
  await button.evaluate(el=>el.remove());
  await page.locator('#ui-tip.is-on').waitFor({state:'detached'});
  assert.equal(await tip(),null);
});
