import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createArchive, lookupMessages} from '../src/workspace/archive';
import {initialProject} from '../src/model';
import {inReferenceScope,sourceLabel,addedLabel,referencesPanelHtml,posterRef,type Reference} from '../src/design/references';

const entry=(over:Partial<Reference>={}):Reference=>({id:'a1',kind:'link',scope:'shared',url:'https://www.example.com/a',title:'A lamp',addedAt:'2026-09-16T09:00:00Z',addedBy:'claude-code',...over});

test('every Rust lookup code has an English and Korean sentence, and every screen code comes from Rust',()=>{
  const rust=readFileSync(new URL('../src-tauri/src/references/fetch.rs',import.meta.url),'utf8');
  const body=rust.match(/enum LookupError\s*\{([^}]+)\}/)?.[1];
  assert.ok(body,'expected the error type returned by references_fetch');
  const codes=body.split(',').map(variant=>variant.trim()).filter(Boolean).map(variant=>{
    const match=variant.match(/^#\[serde\(rename\s*=\s*"([^"]+)"\)\]\s*\w+$/);
    assert.ok(match,`expected a wire code for ${variant}`);
    return match[1];
  });
  assert.deepEqual(codes.sort(),Object.keys(lookupMessages).sort());
  for(const [code,[en,ko]] of Object.entries(lookupMessages)){
    assert.match(en,/[a-z].*\.$/i,code);
    assert.match(ko,/[가-힣].*\.$/,code);
  }
});

test('a lookup explains each outcome in the chosen language and only marks an unanswered card',async t=>{
  const project=initialProject();
  const saved=entry({poster:'saved-picture',alive:true});
  let error:unknown;
  const writes:Reference[]=[];
  const invoke=async(command:string,args?:{item:Reference})=>{
    if(command==='references_list')return {entries:[saved]};
    if(command==='references_fetch')throw error;
    if(command==='references_add' && args){writes.push(args.item);return;}
    throw Error(command);
  };
  const original=Object.getOwnPropertyDescriptor(globalThis,'window');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{__TAURI_INTERNALS__:{invoke}}});
  t.after(()=>{if(original)Object.defineProperty(globalThis,'window',original);else Reflect.deleteProperty(globalThis,'window');});
  for(const korean of [false,true]){
    const messages:string[]=[];
    const archive=createArchive({held:()=>false,desktop:true,project:()=>project,
      ui:(en,ko)=>korean?ko:en,toast:text=>messages.push(text),showModal:()=>{},
      refreshPanel:()=>{},onArchiveTab:()=>true});
    await archive.load();
    for(const [reason,english,koreanText,marked] of [
      ['https_only',/Only HTTPS addresses/,/HTTPS로 시작하는 주소만/,false],
      ['not_public',/it was not looked up\. The card is kept as it was\./,/조회하지 않고 카드는 그대로/,false],
      ['unavailable',/did not answer/,/주소가 답하지 않습니다/,true],
      [new Error('bridge unavailable'),/did not answer/,/주소가 답하지 않습니다/,true],
    ] as const){
      error=reason;
      writes.length=0;
      await archive.handle('reference-lookup',{dataset:{id:saved.id}} as unknown as HTMLElement,()=>{},()=>{});
      assert.match(messages.at(-1)??'',korean?koreanText:english);
      if(marked){
        assert.deepEqual(writes.map(item=>[item.url,item.alive]),[[saved.url,false]]);
      }else{
        assert.deepEqual(writes,[]);
        assert.deepEqual(archive.entries(),[saved]);
      }
    }
  }
});

test('a record keeps and gives up nothing of its own archive, also when it became one while a picture or a page was on its way',async t=>{
  const project=initialProject(),saved=[entry({id:'own',scope:'project'}),entry({id:'all',scope:'shared'})],writes:string[]=[];
  let record=false,arrives=()=>{};
  const invoke=async(command:string)=>{
    if(command==='references_list')return {entries:saved};
    if(command==='references_fetch'){arrives();return {url:'https://example.com',title:'T',poster:''};}
    writes.push(command);
  };
  const original=Object.getOwnPropertyDescriptor(globalThis,'window');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{__TAURI_INTERNALS__:{invoke}}});
  t.after(()=>{if(original)Object.defineProperty(globalThis,'window',original);else Reflect.deleteProperty(globalThis,'window');});
  const archive=createArchive({held:(_row,board)=>record&&board===project.id,desktop:true,project:()=>project,ui:en=>en,toast:()=>{},showModal:()=>{},refreshPanel:()=>{},onArchiveTab:()=>true});
  await archive.load();
  let picked=0;
  const act=(action:string,dataset:Record<string,string>)=>archive.handle(action,{dataset} as unknown as HTMLElement,()=>{picked++;},()=>{});
  arrives=()=>{record=true;};
  await act('reference-lookup',{id:'own'});
  assert.deepEqual(writes,[],'it became a record while the page was fetched');
  await act('reference-delete',{id:'own'});await act('reference-lookup',{id:'own'});await act('reference-add-image',{scope:'project'});
  assert.deepEqual([writes,picked],[[],0]);
  await act('reference-delete',{id:'all'});await act('reference-add-image',{scope:'global'});
  assert.deepEqual([writes,picked],[['references_delete'],1],'what every board shares is not the record\'s');
});

test('a chip shows its own scope, and All shows both',()=>{
  const entries=[entry({id:'a',scope:'shared'}),entry({id:'b',scope:'project'}),entry({id:'c',scope:'project'})];
  assert.equal(inReferenceScope(entries,'all').length,3);
  assert.equal(inReferenceScope(entries,'project').length,2);
  assert.equal(inReferenceScope(entries,'shared').length,1);
});

test('the source badge is a host, and a malformed address does not throw',()=>{
  assert.equal(sourceLabel(entry()),'example.com','www is dropped');
  assert.equal(sourceLabel(entry({url:'not a url'})),'');
  assert.equal(sourceLabel(entry({url:undefined})),'');
});

test('the meta line names who kept it and when',()=>{
  assert.equal(addedLabel(entry(),false),'claude-code · 2026-09-16');
  assert.equal(addedLabel(entry({addedBy:''}),false),'2026-09-16','no name, just the day');
});

/**
 * Titles and notes can come off someone else's page or from an agent. They are text to look at, not
 * markup to run, and certainly not instructions.
 */
test('what an entry says cannot become markup',()=>{
  const html=referencesPanelHtml([entry({title:'<img src=x onerror=alert(1)>',note:'"><script>alert(2)</script>'})],'all',false,true);
  // Escaping the angle brackets is the whole job: `onerror=` as plain text opens nothing.
  assert.doesNotMatch(html,/<script>/);
  assert.doesNotMatch(html,/<img src=x/);
  assert.doesNotMatch(html,/"><script/,'a quote cannot close an attribute and open a tag');
  assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html,/&lt;script&gt;/);
});

test('an empty archive says what to do, not nothing',()=>{
  const html=referencesPanelHtml([],'all',true,true);
  assert.match(html,/아직 아무것도 없습니다/);
  assert.doesNotMatch(html,/reference-card/);
});

test('the browser build says where the archive lives instead of showing an empty one',()=>{
  const html=referencesPanelHtml([entry()],'all',false,false);
  assert.match(html,/desktop app only/);
  assert.doesNotMatch(html,/reference-card/);
});

test('a card offers promotion, and only a link offers its source',()=>{
  const linked=referencesPanelHtml([entry()],'all',false,true);
  assert.match(linked,/data-action="reference-promote"/);
  assert.match(linked,/data-action="reference-open"/);
  const noted=referencesPanelHtml([entry({kind:'note',url:undefined,title:'warm and editorial'})],'all',false,true);
  assert.doesNotMatch(noted,/data-action="reference-open"/,'there is nothing to open');
});

test('a dead link keeps its card and says so',()=>{
  const html=referencesPanelHtml([entry({alive:false})],'all',false,true);
  assert.match(html,/reference-gone/);
  assert.match(html,/original gone/);
});

test('a poster is requested through the app, never as a file path',()=>{
  const html=referencesPanelHtml([entry({poster:'ab12cd34ef567890'})],'all',false,true);
  assert.match(html,new RegExp(`src="${posterRef('ab12cd34ef567890')}"`));
  assert.doesNotMatch(html,/file:|\.\.\//);
});

import {parseAgentCommand} from '../src/agent/bridge';
import {isRead,isWrite,gateFor} from '../src/agent/authority';

/**
 * Reading the archive is a read — an agent must be able to see what was kept without the door being
 * opened. Putting something *into* it is a write, because the archive is the person's.
 */
test('looking is a read, keeping is a write',()=>{
  assert.equal(isRead('references'),true);
  assert.equal(isWrite('references'),false);
  assert.equal(isWrite('keep'),true);
  assert.equal(isRead('keep'),false);
  assert.equal(gateFor({kind:'keep'}),'keep');
});

test('keep takes an address, a title or a note, and refuses nothing at all',()=>{
  const bad=parseAgentCommand('keep',{});
  assert.match('error' in bad?bad.error:'',/something to keep/);
  const ok=parseAgentCommand('keep',{url:'https://example.com',tags:['a','b']});
  assert.ok('command' in ok);
  const noted=parseAgentCommand('keep',{note:'the grid breathes'});
  assert.ok('command' in noted,'a note with no address is still worth keeping');
});

test('an address a browser would not open is refused',()=>{
  for(const url of ['javascript:alert(1)','file:///etc/passwd','ftp://x/y']){
    const out=parseAgentCommand('keep',{url});
    assert.ok('error' in out,`${url} should be refused`);
  }
});

test('keep defaults to this project, and tags are cleaned at the edge',()=>{
  const out=parseAgentCommand('keep',{url:'https://example.com',tags:['  a  ','','b','x'.repeat(90),...Array.from({length:30},(_,i)=>`t${i}`)]});
  assert.ok('command' in out);
  const command=out.command as {scope:string;tags:string[]};
  assert.equal(command.scope,'project','an agent keeps things with the project unless it says otherwise');
  assert.equal(command.tags.length,12);
  assert.equal(command.tags[0],'a');
  assert.equal(command.tags[2].length,40);
});

test('unkeep needs a real id, not a guess',()=>{
  assert.ok('error' in parseAgentCommand('unkeep',{}));
  assert.ok('error' in parseAgentCommand('unkeep',{id:'../../etc'}));
  assert.ok('error' in parseAgentCommand('unkeep',{id:'short'}));
  assert.ok('command' in parseAgentCommand('unkeep',{id:'3fc91b608b8b93c4'}));
});

test('taking something out of the archive is a write, like putting it in',()=>{
  assert.equal(isWrite('unkeep'),true);
  assert.equal(isRead('unkeep'),false);
});
