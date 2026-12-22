import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {currentPage,type Project} from '../src/model';
import {printOf} from '../src/choice/choice';
import {keyboardBrowser} from './support/keyboard-browser';

let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
const choose='#test-choose';
const title='[data-field="title"]';
before(async()=>{rig=await keyboardBrowser();rig.page.setDefaultTimeout(15_000);});
after(async()=>{await rig?.close();});
beforeEach(async()=>{
  const {page}=rig;
  await page.goto('http://localhost/');
  await page.evaluate(()=>localStorage.clear());
  await page.reload();
  await page.locator('[data-action="welcome-sample"]').click();
  await page.evaluate('scene.board()');
  if(await page.locator('.studio').getAttribute('data-panel')==='folded')await page.locator('[data-action="panels-all"]').click();
  await page.locator('#view-layers').click();
  await page.locator('[data-layer-id]').first().click();
  await page.locator('.card-tabs [data-tab="props"]').click();
});

async function editTitle(){
  const {page}=rig,field=page.locator(title);
  await field.evaluate(el=>{
    const input=el as HTMLTextAreaElement;
    input.focus();input.setSelectionRange(input.value.length,input.value.length);
  });
  await page.keyboard.insertText(' edited');
  return field.inputValue();
}
async function downOn(selector:string,focused=title,bottomEdge=false){
  const {page}=rig;
  const point=await page.locator(selector).evaluate((el,edge)=>{
    el.closest('button')!.scrollIntoView({block:'nearest',inline:'nearest'});
    const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=edge?r.bottom-1:r.top+r.height/2;
    if(!el.closest('button')!.contains(document.elementFromPoint(x,y)))throw Error('Press target is covered');
    return {x,y};
  },bottomEdge);
  await page.mouse.move(point.x,point.y);
  assert.equal(await page.locator(focused).evaluate(el=>document.activeElement===el),true);
  await page.mouse.down();
  await page.waitForTimeout(100);
  return point;
}
const board=async():Promise<Project>=>JSON.parse(await rig.page.evaluate<string>('scene.boardJson()'));
const chosen=()=>rig.page.evaluate<boolean>('scene.chosen()');

for(const by of ['mouse','keys'])test('one press chooses while a title is being typed, by the '+by+': the words are saved first, as their own change, and the page is chosen with them',async()=>{
  const {page}=rig;
  await page.evaluate('scene.chooseControl()');
  const was=(await board()).ledger?.changes.length??0,edited=await editTitle();
  if(by==='mouse')await page.locator(choose).click();else{await page.locator(choose).focus();await page.keyboard.press('Enter');}
  assert.equal(await chosen(),true);
  const after=await board(),changes=after.ledger!.changes.slice(was);
  assert.equal(currentPage(after).blocks[0].title,edited);
  assert.equal(after.choices!.standing!.page.print,printOf(after,currentPage(after)));
  assert.deepEqual(changes.map(c=>[c.author.kind,c.source]),[['person','editor:change'],['person','choice:make']]);
});

test('words typed on a page an agent changed since it was shown do not make it the page that was shown',async()=>{
  const {page}=rig;
  await page.evaluate('scene.mark()');
  await page.evaluate('scene.chooseControl()');
  const made=await page.evaluate<{ok:boolean}>(`(async()=>{const c=await window.aphroditeAgent.run('contract');return window.aphroditeAgent.run('system',{id:'mui',reason:'Another look',base_revision:c.revision},'astra');})()`);
  assert.equal((made as {error?:string}).error,undefined,JSON.stringify(made));
  await editTitle();
  await page.locator(choose).click();
  assert.equal(await chosen(),false);
});

test('an agent edit after a control to choose was drawn requires a fresh one',async()=>{
  const {page}=rig;
  await page.evaluate('scene.mark()');
  await page.evaluate('scene.chooseControl()');
  const result=await page.evaluate<{ok:boolean}>('scene.titleEdit("The agent edited this title")');
  assert.ok(result.ok,JSON.stringify(result));
  const changed=await board();
  await page.locator(choose).click();
  assert.equal(await chosen(),false);
  assert.deepEqual((await board()).ledger,changed.ledger);
});

test('the hero media label is committed by the first press on Code',async()=>{
  const {page}=rig,field='[data-kit-option="placeholder"]';
  const hero=currentPage(await board()).blocks.find(b=>b.kind==='hero')!;
  await page.locator(`[data-layer-id="${hero.id}"]`).click();
  await page.locator(field).fill('Product photograph');
  await downOn('.card-tabs [data-tab="code"]',field);
  assert.equal(currentPage(await board()).blocks.find(b=>b.id===hero.id)!.options?.placeholder,'Product photograph');
  await page.mouse.up();
  assert.equal(await page.locator('.card-tabs [data-tab="code"]').getAttribute('aria-selected'),'true');
});

test('a typed custom colour updates the swatch before the first press opens More',async()=>{
  const {page}=rig;
  await page.evaluate('scene.mark()');
  const added=await page.evaluate<{ok:boolean}>(`(async()=>{const c=await window.aphroditeAgent.run('contract');const r=await window.aphroditeAgent.run('apply',{page_id:c.active_page_id,ops:[{op:'add',component_kind:'button'}],reason:'Add a button to style',base_revision:c.revision},'astra');if(r.ok){const c2=await window.aphroditeAgent.run('contract');const btn=c2.pages.find(p=>p.page_id===c.active_page_id).blocks.find(b=>b.kind==='button');if(btn)await window.aphroditeAgent.run('act',{action:'select',data:{id:btn.block_id}},'astra');}return r;})()`);
  assert.ok(added.ok,JSON.stringify(added));
  await page.locator('summary[aria-label="Block color policy"]').click();
  await page.locator('.menu-select[open] [data-value="custom"]').click();
  await page.locator('#component-theme-hex').fill('#2255cc');
  await downOn('[data-pop="card-more"]','#component-theme-hex');
  assert.equal(await page.locator('#component-theme-accent').inputValue(),'#2255cc');
  assert.equal(currentPage(await board()).blocks.find(b=>b.kind==='button')!.theme?.accent,'#2255cc');
  await page.mouse.up();
  assert.ok(await page.locator('[data-pop-menu="card-more"]').isVisible());
});

for(const [name,button,result] of [
  ['Properties tab','.card-tabs [data-tab="props"]','.card-tabs [data-tab="props"][aria-selected="true"]'],
  ['Code tab','.card-tabs [data-tab="code"]','.card-tabs [data-tab="code"][aria-selected="true"]'],
  ['card pin','[data-action="card-pin"]','.studio[data-card-pin="true"]'],
  ['card More','[data-pop="card-more"]','[data-pop-menu="card-more"]'],
  ['heading font','[data-action="font-picker"]','#font-search'],
  ['rail New page','.ui-rail [data-pop="rail-new"]','[data-pop-menu="rail-new"]'],
  ['rail File','.ui-rail [data-pop="rail-file"]','[data-pop-menu="rail-file"]'],
  ['rail Components','.ui-rail [data-pop="rail-block"]','[data-pop-menu="rail-block"]'],
  ['rail Quick actions','.ui-rail [data-action="commands"]','#command-search'],
  ['rail More','.ui-rail [data-pop="rail-more"]','[data-pop-menu="rail-more"]'],
]){
  test('one press on '+name+' while the title is focused',async()=>{
    const {page}=rig;
    const edited=await editTitle();
    // The Properties tab is already selected. Count the native click as well as checking its result.
    await page.locator(button).evaluate(el=>el.addEventListener('click',e=>{
      if(e.isTrusted)document.body.dataset.controlPresses=String(Number(document.body.dataset.controlPresses??0)+1);
    }));
    await downOn(button);
    const draft=await board();
    assert.equal(currentPage(draft).blocks[0].title,edited);
    await page.mouse.up();
    assert.equal(await page.locator('body').getAttribute('data-control-presses'),'1');
    await page.locator(result).waitFor({state:'visible'});
  });
}
