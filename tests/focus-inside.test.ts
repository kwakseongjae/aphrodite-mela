import {readFileSync} from 'node:fs';
import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

/*
 * The person's design drawn inside a block (its links and buttons, in its own styles) is not the app's and is not measured;
 * the block's own wrapper is.
 *
 * One focus rule (0.3-N4, carryover from 0.3-N3e): a focus indicator is drawn inside the control's own border box and
 * never outside it, so no clipping parent can cut it; a field turns its own border; the Quick actions field draws none and the request field turns the border of its request bar. Every focusable element of every surface is focused from the keyboard and measured: what focus adds to its
 * outline and box-shadow must stay inside, and its box must sit inside every ancestor that clips.
 */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.browser.close();});
beforeEach(async()=>{if(rig.page.url()!=='about:blank')await rig.page.evaluate(()=>localStorage.clear());await rig.page.setViewportSize({width:1440,height:900});});

type Cut={el:string;why:string};
/** Runs in the page: plain JavaScript, so nothing the test compiler adds is needed there. */
const MEASURE=String.raw`(rootSel,every)=>{
    const cuts=[];
    const name=(el)=>el.tagName.toLowerCase()+(el.getAttribute('name')?'[name='+el.getAttribute('name')+']':'')+(el.parentElement?'<'+el.parentElement.tagName+'.'+el.parentElement.className+'<'+(el.parentElement.parentElement?.className??''):'')+'{'+(el.type||'')+'}'+(el.id?'#'+el.id:'')+[...el.classList].slice(0,3).map(c=>'.'+c).join('')+(el.dataset.action?'[data-action='+el.dataset.action+']':'');
    const shadows=(v)=>v==='none'?[]:v.split(/,(?![^(]*\))/).map(s=>s.trim());
    const outward=(s)=>{if(/\binset\b/.test(s))return false;if(/rgba\([^)]*,\s*0\)|transparent/.test(s))return false;const n=(s.replace(/rgba?\([^)]*\)|color\([^)]*\)|oklch\([^)]*\)/g,'').match(/-?[\d.]+px/g)??[]).map(parseFloat);return Math.max(Math.abs(n[0]??0),Math.abs(n[1]??0))+(n[2]??0)+(n[3]??0)>0;};
    const all=[...document.querySelector(rootSel).querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]')];
    const reach=all.filter(el=>!el.disabled&&(every||el.tabIndex>=0)&&!el.closest('[inert],[hidden]')&&!(el.closest('.design-page')&&!el.matches('.block-wrap,.canvas-add'))&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');
    let count=0;
    const look=(e)=>{if(!e)return '';const s=getComputedStyle(e);return [s.boxShadow,s.outlineStyle,s.outlineColor,s.outlineWidth,s.borderTopColor,s.borderBottomColor,s.backgroundColor].join('|');};
    for(const el of reach){
      document.activeElement?.blur?.();
      const rest=getComputedStyle(el),restShadow=shadows(rest.boxShadow),restOutline=rest.outlineStyle!=='none'&&parseFloat(rest.outlineWidth)>0?rest.outlineColor+rest.outlineWidth+rest.outlineOffset:'';
      const wrap=el.id==='request-text'?el.closest('.ui-bar'):null,before=[look(el),look(wrap)].join('#');
      el.focus();
      if(document.activeElement!==el)continue;
      count++;
      const cs=getComputedStyle(el);
      if(el.id!=='command-search'&&[look(el),look(wrap)].join('#')===before)cuts.push({el:name(el),why:'no focus indicator'});
      const added=shadows(cs.boxShadow).filter(s=>!restShadow.includes(s));
      if(added.some(outward))cuts.push({el:name(el),why:'outward box-shadow '+cs.boxShadow});
      const width=parseFloat(cs.outlineWidth);
      if(cs.outlineStyle!=='none'&&width>0&&!/rgba\([^)]*,\s*0\)|transparent/.test(cs.outlineColor)&&cs.outlineColor+cs.outlineWidth+cs.outlineOffset!==restOutline&&parseFloat(cs.outlineOffset)>-width)
        cuts.push({el:name(el),why:'outline outside the box ('+cs.outlineWidth+' offset '+cs.outlineOffset+')'});
      const box=el.getBoundingClientRect();
      for(let a=el.closest('.space-world')?null:el.parentElement;a&&a!==document.documentElement;a=a.parentElement){
        const s=getComputedStyle(a);
        if(s.overflowX==='visible'&&s.overflowY==='visible'&&s.overflow!=='clip')continue;
        const r=a.getBoundingClientRect(),l=r.left+a.clientLeft,t=r.top+a.clientTop,rr=l+a.clientWidth,bb=t+a.clientHeight;
        if(box.left<l-0.5||box.top<t-0.5||box.right>rr+0.5||box.bottom>bb+0.5){cuts.push({el:name(el),why:'box '+[box.left,box.top,box.right,box.bottom].map(Math.round).join(',')+' outside the clipping '+name(a)+' '+[l,t,rr,bb].map(Math.round).join(',')});break;}
      }
    }
    document.activeElement?.blur?.();
    return {count,cuts};
}`;
/** Focuses every keyboard-reachable element under root and reports each that draws outside itself or is clipped. */
async function measure(root='body',all=false):Promise<{count:number;cuts:Cut[]}>{
  const {page}=rig;
  await page.keyboard.press('Shift');
  return page.evaluate(`(${MEASURE})(${JSON.stringify(root)},${all})`);
}
const report=(cuts:Cut[])=>cuts.map(c=>c.el+': '+c.why).join('\n');

test('the first-run sheet and home draw every focus inside the control and nothing is cut',async()=>{
  const {page}=rig;
  await page.goto('http://localhost/');
  await page.locator('#modal-root .ui-welcome').waitFor();
  const sheet=await measure('#modal-root');
  assert.ok(sheet.count>=4,'the sheet has its language, sample, blank and later buttons');
  assert.deepEqual(sheet.cuts,[],report(sheet.cuts));
  await page.locator('[data-action="welcome-dismiss"]').click();
  const home=await measure('#app');
  assert.ok(home.count>=8,'home has its side list and board cards');
  assert.deepEqual(home.cuts,[],report(home.cuts));
});

test('the board, its panels and its lists draw every focus inside the control and nothing is cut',async()=>{
  const {page}=rig;
  await page.goto('http://localhost/');
  await page.locator('[data-action="welcome-sample"]').click();
  await page.locator('.space-frame.active').waitFor();
  await page.evaluate('scene.board()');
  const board=await measure('#app');
  assert.ok(board.count>=12,'the board has its frame controls, lists and tools');
  assert.deepEqual(board.cuts,[],report(board.cuts));
});

test('Quick actions draws no ring on its field, and every row is focused inside and uncut',async()=>{
  const {page}=rig;
  await page.goto('http://localhost/');
  await page.evaluate('scene.board()');
  await page.keyboard.press('Meta+k');
  const field=page.locator('#command-search');
  await field.waitFor();
  const look=await field.evaluate(el=>{const s=getComputedStyle(el),box=getComputedStyle(el.parentElement!);return {shadow:s.boxShadow,outline:s.outlineStyle==='none'?'none':s.outlineWidth,parentShadow:box.boxShadow,border:box.borderTopWidth};});
  assert.equal(look.shadow,'none');assert.equal(look.outline,'none');assert.equal(look.parentShadow,'none');assert.equal(parseFloat(look.border),0,'the field has no border to turn');
  const rows=await page.evaluate(()=>document.querySelectorAll('#command-list [data-palette]').length);
  assert.ok(rows>=20,'the list has its rows');
  const window=await measure('#command-list',true);
  assert.equal(window.count,rows,'every result actually took focus');
  assert.deepEqual(window.cuts,[],report(window.cuts));
});

test('the typeface list and the dialogs draw every focus inside the control',async()=>{
  // (the typeface list first; then every dialog the board opens, below)
  const {page}=rig;
  await page.goto('http://localhost/');
  await page.evaluate('scene.board()');
  await page.evaluate(()=>{const b=document.createElement('button');b.dataset.action='font-picker';b.id='open-fonts';b.style.cssText='position:fixed;left:0;top:0;width:20px;height:20px;z-index:2147483647';document.body.append(b);});
  await page.locator('#open-fonts').click();
  await page.locator('#modal-root .font-list').waitFor();
  await page.evaluate(()=>document.querySelector('#open-fonts')?.remove());
  const fonts=await measure('#modal-root');
  assert.ok(fonts.count>=3,'the font dialog has its field and rows');
  assert.deepEqual(fonts.cuts,[],report(fonts.cuts));
  await page.keyboard.press('Escape');
  await page.evaluate('scene.connections()');
  const connect=await measure('#modal-root');
  assert.deepEqual(connect.cuts,[],report(connect.cuts));
});

test('a menu draws the focus of each row inside the row',async()=>{
  const {page}=rig;
  await page.goto('http://localhost/');
  await page.evaluate('scene.board()');
  await page.locator('.help-fab > [data-pop="help"]').focus();
  await page.keyboard.press('Enter');
  await page.locator('.ui-pop').waitFor();
  const menu=await measure('.ui-pop',true);
  assert.ok(menu.count>=6,'the help rows');
  assert.deepEqual(menu.cuts,[],report(menu.cuts));
});

for(const action of ['project','language-settings','export','agent-connect','agent','new-frame','preview','taste']){
  test('the '+action+' dialog draws every focus inside the control',async()=>{
    const {page}=rig;
    await page.goto('http://localhost/');
    await page.locator('[data-action="welcome-sample"]').click();
    await page.locator('.space-frame.active').waitFor();
    await page.evaluate('scene.board()');
    await page.evaluate((a)=>{const b=document.createElement('button');b.dataset.action=a;b.id='open-it';b.style.cssText='position:fixed;left:0;top:0;width:20px;height:20px;z-index:2147483647';document.body.append(b);},action);
    await page.locator('#open-it').click();
    await page.evaluate(()=>document.querySelector('#open-it')?.remove());
    await page.locator('#modal-root .modal').waitFor();
    const dialog=await measure('#modal-root');
    assert.ok(dialog.count>=1,'the dialog has a control');
    assert.deepEqual(dialog.cuts,[],report(dialog.cuts));
  });
}

test('the gallery side body focuses each of its actual controls',async()=>{
  const gallery=readFileSync('ui-gallery.html','utf8');
  await rig.page.evaluate(html=>{
    const side=new DOMParser().parseFromString(html,'text/html').querySelector('.ui-side-body')!;
    document.body.replaceChildren(side);
  },gallery);
  const measured=await measure('.ui-side-body',true);
  assert.equal(measured.count,6);
  assert.deepEqual(measured.cuts,[],report(measured.cuts));
});

test('the request field turns its bar border when focused',async()=>{
  await rig.page.goto('http://localhost/');await rig.page.evaluate('scene.board()');
  const bar=rig.page.locator('.ui-bar'),shadow=()=>bar.evaluate(el=>getComputedStyle(el).boxShadow);
  const rest=await shadow();
  await rig.page.keyboard.press('Meta+l');assert.equal(await rig.page.evaluate(()=>document.activeElement?.id),'request-text');
  assert.notEqual(await shadow(),rest);assert.match(await shadow(),/inset/);
});
