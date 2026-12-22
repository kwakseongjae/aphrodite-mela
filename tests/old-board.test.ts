import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {strFromU8,unzipSync} from 'fflate';
import {parseProject,type Project} from '../src/model';
import {exportBodyHtml} from '../src/editor/export-view';
import {LIBRARY_KEY,readLibrary} from '../src/workspace/library';
import {choiceStatus} from '../src/choice/choice';
import {keyboardBrowser} from './support/keyboard-browser';

/* A board as 0.2.5 saved it, made with that version's own code: a reference picture, a description, a page made from the reference, one still offered as a proposal, and an approval. */
const raw=readFileSync(new URL('./support/board-0.2.5.json',import.meta.url),'utf8');
const old=():Project=>JSON.parse(raw);

test('a board 0.2.5 saved opens as it was, what its reference analysis left on its pages included',()=>{
  const read=parseProject(raw),{approvedFingerprint:_was,...design}=old() as Project&{approvedFingerprint?:string};
  assert.deepEqual(JSON.parse(JSON.stringify(read)),design);
  // Its approval is a fact about the past, read from this Mac's own library alone, and no choice of a page.
  const {project}=readLibrary({getItem:key=>key===LIBRARY_KEY?JSON.stringify({version:1,entries:[{project:old(),updatedAt:'2026-09-23T09:00:00.000Z',createdAt:'2026-09-23T09:00:00.000Z',pinned:false,archived:false}]}):null,setItem(){}}).entries[0];
  assert.deepEqual([read.approvedBefore,project.approvedBefore,choiceStatus(project)],[undefined,true,'none']);
  assert.deepEqual(read.pages.map(p=>p.referenceEvidence?.direction),[undefined,'split','image-left']);
});

test('what a reference analysis left is still read strictly: one wrong value refuses the board',()=>{
  for(const engine of ['Apple Vision + pixels','Pixels only']){const p=old();p.pages[1].referenceEvidence!.engine=engine as never;assert.doesNotThrow(()=>parseProject(JSON.stringify(p)),engine);}
  for(const wrong of [{engine:'Another engine'},{sourceFingerprint:'a'.repeat(101)},{textLines:-1},{textLines:201},{textLines:1.5},{elapsedMs:-1},{elapsedMs:null},{direction:'sideways'},{mediaUsed:'yes'},{palette:['red;position:fixed']},{palette:Array(9).fill('#ffffff')},{palette:'#ffffff'}]){
    const p=old();Object.assign(p.pages[1].referenceEvidence!,wrong);
    assert.throws(()=>parseProject(JSON.stringify(p)),/레퍼런스 분석 기록이 올바르지 않습니다/,JSON.stringify(wrong));
  }
});

let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
const board=async()=>JSON.parse(await rig.page.evaluate('scene.boardJson()') as string) as Project;
/** Home with that board in the library, as 0.2.5 kept it, and the board opened from its card. */
async function open(language='ko',stored=raw){
  const {page}=rig,at='2026-09-23T09:00:00.000Z';
  await page.goto('http://localhost/');
  await page.evaluate(([key,project,language,at])=>{localStorage.clear();localStorage.setItem('aphrodite-ui-language',language);localStorage.setItem('aphrodite-onboarding-v1',JSON.stringify({welcomed:true,toured:true}));localStorage.setItem(key,JSON.stringify({version:1,entries:[{project:JSON.parse(project),updatedAt:at,createdAt:at,pinned:false,archived:false}]}));},[LIBRARY_KEY,stored,language,at]);
  await page.goto('http://localhost/');
  await page.locator(`[data-project-id="${JSON.parse(stored).id}"] [data-action="hub-open"]`).first().click();await page.locator('.ui-rail').waitFor();
}
beforeEach(async()=>{const {page}=rig;await page.setViewportSize({width:1440,height:900});await page.route('**/assets/*',route=>route.fulfill({body:Buffer.from('iVBORw0KGgo=','base64'),contentType:'image/png'}));});
test('what an agent changed on a board that was approved once is said with the reason it gave, and nothing of an approval',async()=>{
  await open();const {page}=rig;await page.evaluate("scene.resetDoor(['claude-code'],false)");
  const done=await page.evaluate(async()=>{const run=(window as any).aphroditeAgent.run,c=await run('contract',{},'claude-code','loopback');return run('edit',{blockId:'p1-block-2',field:'title',text:'밤에 읽는 사람',reason:'제목을 가게 말로 바꿔요.',base_revision:c.revision},'claude-code','loopback');}) as {ok?:boolean};
  assert.equal(done.ok,true,JSON.stringify(done));
  assert.equal((await board()).ledger!.changes.at(-1)!.reason,'제목을 가게 말로 바꿔요.');
  await page.evaluate("scene.view('chat')");
  assert.equal(await page.locator('.ui-frame-chat-list strong').first().innerText(),'제목을 가게 말로 바꿔요.');
  assert.doesNotMatch(await page.locator('.ui-frame-chat').innerText(),/pproval|승인/);
});

const picture='.ui-assets-reference',remove='[data-action="remove-reference"]';

test('the reference picture of an old board is shown in 자료 with one control, 빼기, and taking it out is one change the person can undo',async()=>{
  await open();const {page}=rig,was=await board();
  await page.evaluate("scene.view('assets')");
  assert.equal(await page.locator(picture).getAttribute('src'),was.reference);
  assert.equal(await page.locator(remove).count(),1);assert.equal(await page.locator(remove).innerText(),'빼기');
  await page.locator(remove).click();
  let now=await board();
  assert.equal('reference' in now,false);assert.equal(await page.locator(picture).count(),0);assert.equal(await page.locator(remove).count(),0);
  assert.deepEqual(now.ledger!.changes.map(c=>[c.author.kind,c.source,c.view]),[['person','editor:change',false]],'one change, the person\'s');
  assert.deepEqual([now.pages,now.brief,now.system],[was.pages,was.brief,was.system],'nothing else moved');
  await page.locator('#toast [data-action="undo"]').click();
  now=await board();assert.equal(now.reference,was.reference,'and the undo beside the notice brings it back');assert.equal(await page.locator(picture).count(),1);
});

test('only the person takes the picture out: an agent is refused on every surface, and so is anyone on a view-only board',async()=>{
  await open();const {page}=rig,was=await board();
  await page.evaluate("scene.resetDoor(['claude-code'],false)");
  for(const surface of ['loopback','mcp','inApp']){
    const reply=await page.evaluate(surface=>(window as any).aphroditeAgent.run('act',{action:'remove-reference',data:{},reason:'Tidy'},'claude-code',surface),surface) as {status?:number};
    assert.equal(reply.status,403,surface+': '+JSON.stringify(reply));
  }
  await page.evaluate("scene.view('assets')");await page.evaluate(id=>(window as any).scene.storeLock(id,true),was.id);
  await page.locator(remove).click();
  const now=await board();assert.equal(now.reference,was.reference);assert.equal(now.ledger?.changes.length??0,0);
});

test('the picture can be taken out of a board that has no page of sections left',async()=>{
  await open();const {page}=rig;await page.evaluate("scene.freePages(['One'])");await page.evaluate("scene.view('assets')");
  assert.equal(await page.locator(picture).count(),1);
  await page.locator(remove).click();assert.equal('reference' in await board(),false);
});

test('the export dialog says what can be saved: the page in view only where it is offered as a file',async()=>{
  await open();const {page}=rig,says=()=>page.locator('#modal-root .ui-modal-text').innerText();
  await openExport();assert.equal(await page.locator('[data-export-page]').count(),0);assert.equal(await says(),'이 보드를 파일로 저장해요.');
  await page.keyboard.press('Escape');await page.evaluate("scene.freePages(['One'])");
  await openExport();assert.equal(await page.locator('[data-export-page]').count(),1);assert.equal(await says(),'이 보드나 보고 있는 페이지를 파일로 저장해요.');
});

const sections=readFileSync(new URL('./fixtures/section-board.json',import.meta.url),'utf8');
for(const [name,stored,approved] of [['a board 0.2.5 approved',raw,true],['the board of sections the gates open',sections,undefined]] as const)test(name+' opens as it was, takes a choice, goes out with it, and ⌘Z and a reload leave the board as it was: nothing speaks of approving but the one fact told as past',async()=>{
  await open('ko',stored);const {page}=rig,was=await board(),{approvedFingerprint:_was,...design}=JSON.parse(stored);
  const of=({ledger:_l,choices:_c,kept:_k,approvedBefore:_a,space:_s,...rest}:Project)=>rest;
  assert.deepEqual([of(was),was.approvedBefore,was.choices,was.ledger?.changes.length??0],[of(design),approved,undefined,0]);
  await page.evaluate('scene.chooseControl()');await page.locator('#test-choose').press('Enter');
  assert.equal(await page.evaluate('scene.choice()'),'chosen');
  const told=await page.evaluate(async()=>{const run=(window as any).aphroditeAgent.run,said:Record<string,string>={};for(const kind of ['contract','state','changes','guide','export'])said[kind]=JSON.stringify(await run(kind,{},'claude-code','loopback'));return said;}) as Record<string,string>;
  for(const [kind,text] of Object.entries(told))assert.doesNotMatch(text.replace(/"approved_before":"This board was approved on this Mac before pages could be chosen\.[^"]*"/g,''),/approv|승인/i,kind);
  assert.equal(/approved_before/.test(told.contract),!!approved);
  await page.locator('#test-choose').evaluate(el=>el.remove());await openExport();
  assert.equal(await page.locator('#modal-root .export-also .ui-check').count(),3,'the description, the choice and the history: the pages are as they were chosen');
  await page.locator('#modal-root .ui-check:has([data-export-brief])').click();
  for(const action of ['download-board-file','download-bundle']){
    const files=await saved(action),sent=JSON.parse(files.find(([n])=>n===(action==='download-bundle'?'project.aphrodite.json':'board.json'))![1]) as Project;
    for(const [n,text] of files)assert.ok(!/approv|승인/i.test(text)&&!text.includes(was.brief),action+' '+n);
    assert.deepEqual([sent.brief,sent.ledger,sent.choices!.standing!.page.id,sent.choices!.standing!.over.every(p=>!p.left)],['',undefined,was.activePageId,true],action);
  }
  await page.keyboard.press('Escape');await page.keyboard.press('Meta+z');
  const back=await board();assert.deepEqual([of(back),back.approvedBefore,back.choices],[of(was),approved,undefined],'the person’s own undo takes the choice back, and nothing else moved');
  await page.goto('http://localhost/');
  const kept=await page.evaluate(key=>localStorage.getItem(key)!,LIBRARY_KEY),read=readLibrary({getItem:key=>key===LIBRARY_KEY?kept:null,setItem(){}}).entries[0].project;
  assert.deepEqual([of(read),read.approvedBefore,kept.includes('approvedFingerprint')],[of(was),approved,false]);
});

test('the sections of an old board are put in order by hand, in the layers and on the card, each one change of the person\'s',async()=>{
  await open();const {page}=rig,order=async()=>(await board()).pages[0].blocks.map(b=>b.id),was=await order();
  await page.locator('.ui-cluster [data-action="panels-all"]').click();await page.locator('[data-action="panel-view"][data-view="layers"]').click();
  const grip=async(id:string)=>{const g=page.locator(`[data-layer-id="${id}"] [data-layer-grip]`);await g.scrollIntoViewIfNeeded();return (await g.boundingBox())!;};
  const from=await grip(was[1]),to=await grip(was[2]);
  await page.mouse.move(from.x+from.width/2,from.y+from.height/2);await page.mouse.down();
  await page.mouse.move(to.x+to.width/2,to.y+to.height*.9,{steps:8});await page.mouse.up();
  assert.deepEqual(await order(),[was[0],was[2],was[1],...was.slice(3)],'the row went where it was let go');
  await page.locator(`[data-layer-id="${was[1]}"]`).click();
  await page.locator('.inspector [data-action="move-up"]').click();
  assert.deepEqual(await order(),was,'and the card puts it back');
  assert.deepEqual((await board()).ledger!.changes.filter(c=>!c.view).map(c=>[c.author.kind,c.source]),[['person','layer:move'],['person','editor:change']]);
});

test('a section\'s picture is not dragged off by the browser: a press that wobbles on it only selects, and a drag moves the section, with no copy of the picture put on the board',async()=>{
  const {page}=rig;
  await open();
  // A real picture: the browser starts no drag of one that does not load.
  await page.route('**/assets/interior.jpg',async route=>route.fulfill({body:await readFile('public/assets/interior.jpg'),contentType:'image/jpeg'}));
  await page.evaluate('scene.redraw()');
  const was=await board(),hero=was.pages[0].blocks[1].id,next=was.pages[0].blocks[2].id;
  const picture=page.locator(`.space-frame.active [data-block-id="${hero}"] img`).first();
  await page.waitForFunction(id=>{const i=document.querySelector(`.space-frame.active [data-block-id="${id}"] img`) as HTMLImageElement|null;return !!i?.complete&&i.naturalWidth>100;},hero);
  const box=(await picture.boundingBox())!,p={x:box.x+box.width/2,y:box.y+box.height/2};
  await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x,p.y+6,{steps:3});await page.mouse.up();await page.waitForTimeout(400);
  assert.equal((await board()).ledger?.changes.length??0,0,'a wobble changes nothing');
  assert.equal(await page.locator('#app').getAttribute('data-selected-id'),hero,'it is a press on the section');
  const at=(await picture.boundingBox())!,to=(await page.locator(`.space-frame.active [data-block-id="${was.pages[0].blocks[3].id}"]`).boundingBox())!;
  await page.mouse.move(at.x+at.width/2,at.y+at.height/2);await page.mouse.down();await page.mouse.move(to.x+to.width/2,to.y+20,{steps:12});await page.mouse.up();await page.waitForTimeout(400);
  const now=await board();
  assert.deepEqual(now.pages.map(q=>q.id),was.pages.map(q=>q.id),'no page was added');
  assert.deepEqual(now.pages[0].blocks.slice(1,3).map(b=>b.id),[next,hero],'the section moved below the one after it');
  assert.deepEqual(now.ledger!.changes.filter(c=>!c.view).map(c=>[c.author.kind,c.source]),[['person','pointer:move']]);
});

const choice='[data-export-brief]',words=/left for a cheaper shop/;
async function saved(action:string){const [file]=await Promise.all([rig.page.waitForEvent('download',{timeout:20_000}),rig.page.locator(`#modal-root [data-action="${action}"]`).click()]);const files=unzipSync(new Uint8Array(await readFile(await file.path())));return Object.entries(files).filter(([n])=>/json$|md$|html$/.test(n)).map(([n,b])=>[n,strFromU8(b)] as const);}
const openExport=async()=>{await rig.page.locator('.ui-cluster [data-action="export"]').click();await rig.page.locator('#modal-root [data-action="download-board-file"]').waitFor();};

test('the export dialog says an old board\'s description goes along, in its own words, and both files go without it once it is left out',async()=>{
  await open();const {page}=rig;await openExport();
  assert.equal(await page.locator(choice).count(),1);assert.equal(await page.locator(choice).isChecked(),true);
  assert.match(await page.locator('.ui-check:has([data-export-brief])').innerText(),/예전에 적은 설명도 함께 담아요\.\s*“For us only: win back/);
  for(const action of ['download-board-file','download-bundle'])assert.ok((await saved(action)).some(([,text])=>words.test(text)),action+': said, and so it is');
  await page.locator('#modal-root .ui-check:has([data-export-brief])').click();
  for(const action of ['download-board-file','download-bundle']){
    const files=await saved(action);assert.ok(files.length);
    for(const [name,text] of files)assert.doesNotMatch(text,words,action+' '+name);
    const kept=JSON.parse(files.find(([n])=>n===(action==='download-bundle'?'project.aphrodite.json':'board.json'))![1]);
    assert.equal(kept.brief,'');assert.equal('approvedFingerprint' in kept||'approvedBefore' in kept,false,'that it was approved once stays here');
  }
  assert.match((await board()).brief,words,'the board keeps it either way');
  await page.keyboard.press('Escape');await openExport();assert.equal(await page.locator(choice).isChecked(),true,'each time the dialog opens it is asked again');
});

test('a board with no description is asked nothing about one, and the words on it are shown as words',()=>{
  const base={sections:false,ko:true,pageCard:'',boardExtension:'aph'};
  assert.doesNotMatch(exportBodyHtml(base),/data-export-brief/);
  const html=exportBodyHtml({...base,brief:{text:'<b>Lamp</b> '+'가'.repeat(500),on:true}});
  assert.match(html,/&lt;b&gt;Lamp/);assert.ok(html.length<exportBodyHtml(base).length+1000,'the first words of a long one');
});
