import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {keyboardBrowser} from './support/keyboard-browser';
import {actionScreen} from '../src/editor/screens';
import {NOBODY,PERSON,agentDispatch,dispatchOf,personAt,refusal,send,sendAs,sourceFor,watchTyping,type Dispatch} from '../src/agent/dispatch';
import {commands,personOnlyRow} from '../src/agent/commands.mjs';

/**
 * 0.3-2b: who made a change is an argument, carried from the input that started it to `commit()`.
 * These hold the two rules that make that safe — the person is only ever on the screen, and only a
 * trusted event is the person — and hold main.ts to having no other way to say who is editing.
 */
const main=readFileSync(new URL('../src/main.ts',import.meta.url),'utf8');
const trusted={isTrusted:true} as Event;
/** An event as the browser fires it: node lets a test say what only the browser can. */
const fromBrowser=(type:string,init:Record<string,unknown>={})=>{const e=new Event(type);for(const [k,v] of Object.entries({isTrusted:true,...init}))Object.defineProperty(e,k,{value:v});return e;};
/** Sends `e` to a fresh target and returns who its listener was told sent it. */
function sentAs(e:Event,d:Dispatch|undefined){const t=new EventTarget();let seen:Dispatch|undefined;t.addEventListener(e.type,ev=>{seen=dispatchOf(ev);});send(t,e,d);return seen;}

test('the person is whoever the browser says pressed, and nothing else',()=>{
  const d=personAt(trusted);
  assert.deepEqual(d,{author:PERSON,surface:'ui'});
  assert.equal(refusal(d),undefined,'their own input is recorded as theirs');
  assert.equal(personAt(new Event('click')),undefined,'an event code made is nobody');
  assert.equal(dispatchOf(new Event('click')),undefined);
});

test('code cannot claim to be the person',()=>{
  const forged:Dispatch={author:{kind:'person',name:'you'},surface:'ui'};
  assert.match(refusal(forged)!,/person's own input/);
  // Passing it along on an event does not make it theirs either.
  assert.match(refusal(sentAs(new Event('change'),forged))!,/person's own input/);
  assert.match(refusal({...personAt(trusted)!})!,/person's own input/,'a copy is not the one their event made');
});

test('the person is only on the screen, and an agent never is',()=>{
  for(const surface of ['loopback','mcp','inApp'] as const)
    assert.match(refusal({author:PERSON,surface})!,/only ever on the screen/,surface);
  assert.match(refusal({author:{kind:'agent',name:'claude-code'},surface:'ui'})!,/only the person/);
  assert.throws(()=>agentDispatch('claude-code','ui' as never),/not on ui/);
  assert.match(refusal(undefined)!,/nobody is named/);
  assert.match(refusal({author:{kind:'unknown',name:'unknown'},surface:'loopback'})!,/names the agent/);
});

test('an agent is named on the transport it came by, with its reason and revision',()=>{
  const d=agentDispatch('claude-code','loopback',{reason:'Why',baseRevision:'1:a:b'});
  assert.deepEqual(d,{author:{kind:'agent',name:'claude-code'},surface:'loopback',reason:'Why',baseRevision:'1:a:b'});
  assert.equal(refusal(d),undefined);
  assert.equal(refusal(agentDispatch('panel','inApp')),undefined);
});

test('an agent cannot dispatch an event, and an event sent for nobody carries nobody',()=>{
  for(const surface of ['mcp','inApp','loopback'] as const)assert.throws(()=>sentAs(new Event('click'),agentDispatch('a',surface)),/cannot send a DOM event/);
  assert.equal(sentAs(new Event('click'),undefined),undefined);
  // The person's own Dispatch passed on — the palette's Enter, a menu's change — is still theirs.
  const theirs=personAt(trusted)!;
  assert.equal(refusal(sentAs(new Event('change'),theirs)),undefined);
});

test('an event carries its Dispatch for the one sending only',()=>{
  const t=new EventTarget(),theirs=personAt(trusted)!;let kept:Event|undefined,seen:Dispatch|undefined;
  t.addEventListener('change',e=>{kept=e;seen=dispatchOf(e);});
  send(t,new Event('change'),theirs);
  assert.equal(seen,theirs);
  // Captured as it passed and sent again: nobody is named, so nothing is recorded under the person.
  t.dispatchEvent(kept!);
  assert.equal(seen,undefined);
});

test('a nested browser event carries the original UI input',()=>{
  const d=personAt(trusted)!;
  // The submit a submit button's click makes the browser fire: trusted, and nobody carried it.
  const t=new EventTarget();let submitted:Dispatch|undefined;
  t.addEventListener('submit',e=>{submitted=dispatchOf(e);});
  t.addEventListener('click',()=>{t.dispatchEvent(fromBrowser('submit'));});
  send(t,new Event('click'),d);
  assert.equal(submitted,d);
  assert.equal(sendAs(d,()=>personAt(trusted)),undefined,'nobody is the person while code is sending');
  assert.equal(sendAs(undefined,()=>dispatchOf(fromBrowser('change'))),undefined,'sent for nobody, it is nobody\'s');
  assert.equal(refusal(dispatchOf(fromBrowser('click'))),undefined,'and once it has been sent, the person is the person again');
});

test('sendAs covers only what happens before it returns',()=>{
  const a=personAt(trusted)!,b=personAt(trusted)!;
  assert.equal(sendAs(a,()=>sendAs(b,()=>dispatchOf(fromBrowser('click')))),b,'the inner sender, inside');
  assert.equal(sendAs(a,()=>{sendAs(b,()=>0);return dispatchOf(fromBrowser('click'));}),a,'the outer one again after');
  assert.throws(()=>sendAs(a,()=>{throw new Error('boom');}),/boom/);
  assert.notEqual(dispatchOf(fromBrowser('click')),a,'a throw does not leave it set');
  assert.throws(()=>sendAs(a,()=>Promise.resolve()),/cannot wait/);
  assert.notEqual(dispatchOf(fromBrowser('click')),a,'nor does a promise');
  assert.equal(NOBODY.author.kind,'unknown');
});

test('the change that saves what the person typed is theirs, while the interface forwards another input',()=>{
  const field=new EventTarget(),other=new EventTarget(),d=personAt(trusted)!;
  // Each field is watched on itself here; in the app, the window watches every field's events as they pass.
  for(const t of [field,other])watchTyping(t);
  const at=(target:EventTarget,e:Event)=>{let seen:Dispatch|undefined;const take=(ev:Event)=>{seen=dispatchOf(ev);};target.addEventListener(e.type,take);target.dispatchEvent(e);target.removeEventListener(e.type,take);return seen;};
  const typing=()=>fromBrowser('input',{inputType:'insertText'});
  at(field,typing());
  const theirs=sendAs(d,()=>at(field,fromBrowser('change')));
  assert.deepEqual({author:theirs?.author,surface:theirs?.surface},{author:PERSON,surface:'ui'},'the person’s words');
  assert.equal(refusal(theirs),undefined,'and recorded as theirs');
  assert.equal(sendAs(d,()=>at(field,fromBrowser('change'))),d,'once saved, a second change is not theirs');
  assert.equal(sendAs(d,()=>at(other,fromBrowser('change'))),d);
  at(field,typing());
  sendAs(d,()=>at(field,new Event('input')));
  assert.equal(sendAs(d,()=>at(field,fromBrowser('change'))),d);
});

test('a source comes from the row the edit belongs to',()=>{
  assert.equal(sourceFor('edit.text'),'editor:change','the person’s field edit, not the agent’s route');
  assert.equal(sourceFor('edit.text','agent:edit'),'agent:edit');
  assert.equal(sourceFor('edit.system','agent:system'),'agent:system');
  assert.equal(sourceFor('edit.add','catalog:drop'),'catalog:drop');
  assert.throws(()=>sourceFor('edit.add','editor:change'),/does not write "editor:change"/);
  assert.throws(()=>sourceFor('read.contract'),/not a row that writes/);
  assert.throws(()=>sourceFor('edit.nope'),/not a row that writes/);
});

test('every agent source belongs to a row an agent reaches by name',()=>{
  for(const row of commands)for(const s of row.ledger?.sources??[])
    if(s.startsWith('agent:'))assert.ok(row.route&&(row.surfaces.loopback||row.surfaces.mcp||row.surfaces.inApp),`${row.id} writes ${s} but no agent reaches it by name`);
});

test('main.ts has no other way to say who is editing',()=>{
  assert.doesNotMatch(main,/\bcommandCaller\b/,'the global is gone');
  assert.match(main,/function commit\(change: \(\) => void, d: Dispatch, row: string/,'commit() takes who and which row');
  assert.doesNotMatch(main,/function author\(/,'no default author to fall back on');
  for(const m of main.matchAll(/\bcommit\(\(\)\s*=>/g)){
    // Every call names the Dispatch it records under: commit(() => …, d, 'edit.…'…)
    const call=main.slice(m.index,m.index+4000);
    let depth=0,end=0;
    for(let i=call.indexOf('(');i<call.length;i++){if(call[i]==='(')depth++;else if(call[i]===')'&&--depth===0){end=i;break;}}
    assert.match(call.slice(0,end),/,\s*(d|dispatch|agent|by)\b[^,]*,\s*'(edit|human)\.[a-z-]+'/,`a commit without a Dispatch and a row: ${call.slice(0,120)}`);
  }
});

test('all app DOM event senders and automatic camera scrolls have an identified origin',()=>{
  // press.ts forwards a fresh key release, menu-select.ts forwards a person's choice, and
  // the Vibe retry submits the person's validated form. All three use send, guarded by sendAs.
  // Pointer editing restores the viewport after pointerup. Selection, camera movement and
  // scroll continuity notify listeners for the UI. The file picker clicks its connected
  // input only for the UI. saveFile clicks a detached download anchor, which reaches no app
  // listener and creates no Dispatch, including when a named action starts the save.
  const allowed=[
    'agent/dispatch.ts send target.dispatchEvent',
    'agent/dispatch.ts send sendAs',
    'ui/press.ts route send click',
    'design/menu-select.ts enhanceSelect send input',
    'design/menu-select.ts enhanceSelect send change',
    'main.ts action vibe-retry-replace send submit',
    'editor/pointer-editor.ts commitKeepingViewport replacement.dispatchEvent',
    'editor/scroll-continuity.ts rerenderPreservingScroll el.dispatchEvent',
    'export.ts saveFile link.click',
    'main.ts action scroll.dispatchEvent',
    'main.ts applyCamera space.dispatchEvent',
    'main.ts pickFile input.click',
    // A board mount restores its camera and may fit its first visible frames. Both inherit
    // the render's origin, which is undefined on an automatic render and named on an agent render.
    'main.ts render mountSpace(d)',
    'main.ts mountSpace applyCamera(d)',
    'main.ts mountSpace fitAll(d)',
    'main.ts nudgeForCard applyCamera()',
    // The first tour starts on its timer. The free page asks for another frame by message.
    'main.ts syncTour startTour()',
    'main.ts (module) fitFrame(m.id)',
  ];
  const cameraDispatch=new Map([['mountSpace',0],['applyCamera',0],['fitAll',0],['fitFrame',1],['zoomCenter',1],['startTour',0]]);
  const root=new URL('../src/',import.meta.url);
  const found:string[]=[];
  const files=readdirSync(root,{recursive:true,encoding:'utf8'}).filter(file=>/\.[cm]?[jt]sx?$/.test(file)&&!file.startsWith('generated/'));
  const path=(file:string)=>fileURLToPath(new URL(file,root));
  const program=ts.createProgram(files.map(path),{allowJs:true,target:ts.ScriptTarget.Latest,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,types:[]});
  const checker=program.getTypeChecker();
  const dispatchModule=program.getSourceFile(path('agent/dispatch.ts'))!;
  for(const file of files){
    const source=program.getSourceFile(path(file))!;
    function visit(node:ts.Node,owner:string,branch:string){
      if(ts.isFunctionDeclaration(node)&&node.name)owner=node.name.text;
      if(ts.isCaseClause(node)&&ts.isStringLiteral(node.expression))branch=node.expression.text+' ';
      if(ts.isCallExpression(node)){
        const callee=node.expression;
        const method=ts.isPropertyAccessExpression(callee)?callee.name.text:
          ts.isElementAccessExpression(callee)&&ts.isStringLiteral(callee.argumentExpression)?callee.argumentExpression.text:undefined;
        if(method&&['click','dispatchEvent','requestSubmit'].includes(method))
          found.push(file+' '+owner+' '+callee.getText(source));
        if(file==='main.ts'&&ts.isIdentifier(callee)&&cameraDispatch.has(callee.text)){
          const origin=node.arguments[cameraDispatch.get(callee.text)!]?.getText(source);
          if(!origin||origin==='undefined'||callee.text==='mountSpace'||(owner==='mountSpace'&&origin==='d'))
            found.push(file+' '+owner+' '+node.getText(source));
        }
        // Resolve the called function so an import alias or namespace still counts.
        const fn=checker.getResolvedSignature(node)?.declaration;
        if(fn?.getSourceFile()===dispatchModule&&ts.isFunctionDeclaration(fn)){
          const name=fn.name?.text;
          if(name==='sendAs')found.push(file+' '+owner+' '+branch+name);
          if(name==='send'){
            const event=node.arguments[1];
            const type=event&&ts.isNewExpression(event)?event.arguments?.[0]:event;
            const label=type&&ts.isStringLiteral(type)?type.text:type?.getText(source);
            found.push(file+' '+owner+' '+branch+name+' '+label);
          }
        }
      }
      ts.forEachChild(node,child=>visit(child,owner,branch));
    }
    visit(source,'(module)','');
  }
  assert.deepEqual(found.sort(),allowed.sort());
});

async function observeDispatch(page:Awaited<ReturnType<typeof keyboardBrowser>>['page']){
  await page.evaluate(()=>{
    const calls:string[]=[];
    const dispatch=EventTarget.prototype.dispatchEvent,click=HTMLElement.prototype.click;
    EventTarget.prototype.dispatchEvent=function(e){calls.push(e.type);return dispatch.call(this,e);};
    HTMLElement.prototype.click=function(){
      if(!(this instanceof HTMLAnchorElement&&this.download&&!this.isConnected))calls.push('click() on '+this.tagName);
      return click.call(this);
    };
    Object.assign(window,{sentEvents:calls});
    (window as any).observeCommand=async(kind:string,payload:object)=>{
      calls.length=0;
      const result=await (window as any).aphroditeAgent.run(kind,payload,'astra','inApp');
      await (window as any).scene.waitForCardNudge();
      return {result,calls:[...calls]};
    };
  });
}

test('dispatch observation separates a held setup frame from a held command frame',async()=>{
  const {page,browser}=await keyboardBrowser();
  try{
    await page.goto('http://localhost/');
    await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
    await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
    await observeDispatch(page);
    await page.evaluate(`void Promise.resolve(scene.dispatchBoard(false)).then(()=>window.boardReady=true);
      const picked=document.querySelector('.space-frame.active [data-block-id]');
      picked.getBoundingClientRect=()=>document.querySelector('.ui-frame-card').getBoundingClientRect();
      window.sentEvents.length=0;`);
    await page.clock.fastForward(450); // The card timer has run. Its layout frame is still held.
    assert.equal(await page.evaluate('!!window.boardReady'),false,'setup waits for its layout frame');
    await page.clock.runFor(32);
    assert.equal(await page.evaluate('window.boardReady'),true);
    assert.deepEqual(await page.evaluate('window.sentEvents'),['scroll'],'the covered setup pick moved');

    // Inject a scroll into the real command's delayed measurement of the second block.
    await page.evaluate(`const run=window.aphroditeAgent.run;
      window.aphroditeAgent.run=async(...args)=>{const reply=await run(...args);window.replied=true;return reply;};
      const next=document.querySelectorAll('.space-frame.active [data-block-id]')[1];
      void window.observeCommand('act',{action:'select',data:{id:next.dataset.blockId},reason:'Pick the second block'}).then(r=>window.observed=r);`);
    await page.clock.runFor(100);
    assert.equal(await page.evaluate('window.replied'),true,'the selection command has returned');
    await page.evaluate(`const selected=document.querySelector('.space-frame.active .block-wrap.selected');
      const measure=selected.getBoundingClientRect.bind(selected);
      selected.getBoundingClientRect=()=>{
        selected.getBoundingClientRect=measure;
        document.querySelector('#canvas-scroll').dispatchEvent(new Event('scroll'));
        return measure();
      };`);
    await page.clock.fastForward(350);
    assert.equal(await page.evaluate('!!window.observed'),false,'the command reply still has a layout frame');
    await page.clock.runFor(32);
    assert.equal(await page.evaluate('window.observed.result.ok'),true);
    assert.deepEqual(await page.evaluate('window.observed.calls'),['scroll'],'a command scroll fails the empty-event assertion');
  }finally{await browser.close();}
});

test('agent routes and named controls dispatch no DOM events and click no control in the document',async()=>{
  const {page,browser}=await keyboardBrowser();
  try{
    await page.goto('http://localhost/');
    await observeDispatch(page);
    async function run(label:string,kind:string,payload:object,home=false,allowedKeys?:readonly string[]){
      const ids=await page.evaluate<{blockId:string;pageId:string;revision:string}>('scene.dispatchBoard('+home+')');
      if(kind==='act'&&'action' in payload){
        const raw='data' in payload?payload.data as Record<string,string>:{};
        const candidate:Record<string,string>={id:payload.action==='page'||payload.action==='page-view'||payload.action==='frame-preset'?ids.pageId:ids.blockId,nav:'fit',...raw};
        const data=allowedKeys?Object.fromEntries(Object.entries(candidate).filter(([k])=>allowedKeys.includes(k))):raw;
        payload={...payload,data};
      }
      if(kind==='edit')payload={...payload,blockId:ids.blockId};
      if(kind==='html'||kind==='text')payload={...payload,page_id:ids.pageId};
      if('base_revision' in payload)payload={...payload,base_revision:ids.revision};
      const {result,calls}=await page.evaluate<{result:{error?:string;ok?:boolean};calls:string[]}>(`window.observeCommand(${JSON.stringify(kind)},${JSON.stringify(payload)})`);
      assert.deepEqual(calls,[],label);
      assert.doesNotMatch(result.error??'',/cannot send a DOM event|writing is off|person is using the screen/,label);
      if(['edit.page-sample / moa-recipe','chrome.select / select','chrome.zoom / zoom-fit','outside.save-file / save-project'].includes(label))
        assert.equal(result.ok,true,label+' '+(result.error??''));
    }
    // Both transport adapters and the window API enter runAgentCommand (approval-human-only).
    // Exercise each route sample, then the names reachable via act, including chrome and Home.
    // Form-, field- and gesture-only controls have no action name an agent can send.
    for(const row of commands){
      if(row.route)await run(row.id,row.route.path.slice('/agent/'.length),{...row.example,reason:'Exercise the named route',...(row.grade==='edit'?{base_revision:'live'}:{})},false);
      const allowedKeys=Object.keys((row.input as {properties?:Record<string,unknown>}|undefined)?.properties??{});
      for(const c of row.controls){
        if(c.kind!=='action'||personOnlyRow(c.name))continue;
        const data={kind:'cta',tab:'layers',...c.data};
        await run(row.id+' / '+c.name,'act',{action:c.name,data,reason:'Exercise the named control',...(row.grade==='edit'?{base_revision:'live'}:{})},actionScreen(c.name)==='home',allowedKeys);
      }
    }
    await page.evaluate('scene.dispatchBoard(false)');
    await page.evaluate('scene.request()');
    await page.locator('.ask-dialog [data-action="ask-allow"]').press('Enter');
    assert.ok((await page.evaluate<string[]>('window.sentEvents')).includes('click'),'a fresh personal press reaches the same instrumentation');
  }finally{await browser.close();}
});
