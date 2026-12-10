import ts from 'typescript';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync,statSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {build} from 'esbuild';
import {words,word,type WordKey} from '../src/ui/words';
import {tourSteps} from '../src/workspace/onboarding';
import {connectionMenuHtml} from '../src/ui/notices';
import {commandTable,commandPaletteHtml} from '../src/editor/command-palette';
import {shortcutsBodyHtml,shortcutLabel,shortcutWord} from '../src/editor/shortcuts';
import {importReport} from '../src/import/report';

/**
 * 0.3-N4: every sentence and name on the frame's new surfaces lives in one catalogue, in English and Korean.
 * A pair with a side missing fails; so does a Korean letter written into a surface module, which is how a
 * sentence that skipped the catalogue shows up (the English one has its Korean twin somewhere, or none).
 */
export const surfaces=['src/editor/command-palette.ts','src/ui/tooltip.ts','src/ui/keys.ts','src/ui/popover.ts','src/editor/frame.ts','src/editor/help-menu.ts','src/editor/shortcuts.ts','src/editor/state-line.ts','src/editor/save-badge.ts','src/connect/index.ts'];

test('every catalogue entry has both languages, including the shared frame notation',()=>{
  const same=new Set(['frame.autoHeight','frame.blockLabel','item.width','item.height','item.x','item.y','qa.autofill']);
  for(const [key,w] of Object.entries(words)){
    assert.ok(w.en.trim(),key+' has English');assert.ok(w.ko.trim(),key+' has Korean');
    if(same.has(key))assert.equal(w.en,w.ko,key);
    else assert.match(w.ko,/[가-힣]|^[A-Z][\w .·{}%()-]*$/,key+': the Korean side reads as Korean');
    assert.doesNotMatch(w.en,/[가-힣]/,key+': the English side has no Korean');
    if(!same.has(key)&&!/[가-힣]/.test(w.ko))assert.notEqual(w.en,w.ko,key);
  }
});

test('word() throws on an unfilled placeholder in tests and fills every supplied blank',()=>{
  assert.equal(word('quick.none','ko',{q:'회전'}),'빠른 실행에서 “회전”에 맞는 것을 찾지 못했어요.');
  assert.equal(word('quick.none','en',{q:'spin'}),'Quick actions found nothing for “spin”.');
  assert.equal(word('qa.go','en',{name:'Home'}),'Go to page · Home');
  assert.throws(()=>word('qa.go','en'),/missing fill for \{name\}/);
  assert.throws(()=>word('msg.approveYours','ko'),/missing fill for \{commands\}/);
  assert.throws(()=>word('pageView.backKey','en'),/missing fill for \{key\}/);
  for(const [key,w] of Object.entries(words))assert.deepEqual([...w.en.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort(),[...w.ko.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort(),key+': both sides take the same blanks');
});

test('word() throws in a Vite development build without process and folds the throw away in a production build',async()=>{
  const bundle=async(dev:boolean)=>{
    const out=await build({
      stdin:{contents:"import {word} from './ui/words'; globalThis.__word = word;",resolveDir:resolve('src'),loader:'ts'},
      bundle:true,write:false,format:'iife',minifySyntax:true,
      define:{
        __APP_VERSION__:'"0.2.8"',
        'import.meta.env.DEV':dev?'true':'false',
        'import.meta.env.PROD':dev?'false':'true',
        'import.meta.env':JSON.stringify({DEV:dev,PROD:!dev}),
      },
    });
    return out.outputFiles[0].text;
  };
  const devCode=await bundle(true);
  const devCtx:Record<string,unknown>={};
  vm.runInNewContext(devCode,devCtx);
  const devWord=devCtx.__word as typeof word;
  assert.throws(()=>devWord('qa.go','en'),/missing fill for \{name\}/,'dev browser build without process throws on unfilled placeholder');

  const prodCode=await bundle(false);
  assert.ok(!prodCode.includes('missing fill for'),'production build folds the placeholder throw completely away');
  const prodCtx:Record<string,unknown>={};
  vm.runInNewContext(prodCode,prodCtx);
  const prodWord=prodCtx.__word as typeof word;
  assert.equal(prodWord('qa.go','en'),'Go to page · {name}','production build never throws on an unfilled placeholder');
});

test('every catalogue sentence with placeholders renders cleanly and every static word() call in src/ fills all of its blanks',()=>{
  const placeholderKeys=(Object.keys(words) as WordKey[]).filter(k=>/\{\w+\}/.test(words[k].en));
  const covered=new Set<WordKey>();
  const check=(out:string,label:string)=>assert.doesNotMatch(out,/\{\w+\}/,label+' left an unfilled placeholder: '+out);

  for(const lang of ['en','ko'] as const){
    for(const sections of [true,false]){
      for(const step of tourSteps(lang,sections))check(step.body,`tourSteps(${lang},${sections}).${step.id}`);
    }
    for(const k of ['tour.agentBody','tour.frameBody','tour.searchPages','tour.searchSections','tour.searchKey','tour.boardKeys','tour.sectionKeys'] as const)covered.add(k);

    check(connectionMenuHtml({writes:1,allowed:'Claude Code',channel:'127.0.0.1:4410'},lang==='ko'),`connectionMenuHtml(${lang})`);
    covered.add('connection.undoHelp');

    const cmds=commandTable({hasSelection:true,canUndo:true,canRedo:true,approved:false,viewport:'desktop',sections:true,pages:[{id:'p1',name:'Home',active:true},{id:'p2',name:'About',active:false}]});
    for(const c of cmds)check(lang==='ko'?c.ko:c.en,`commandTable(${lang}).${c.id}`);
    check(commandPaletteHtml(cmds,'zzyy-none',lang),`commandPaletteHtml(${lang})`);
    for(const k of ['qa.go','qa.theme','qa.add','quick.none'] as const)covered.add(k);

    check(shortcutsBodyHtml(lang),`shortcutsBodyHtml(${lang})`);
    covered.add('keys.noteHome');

    check(importReport({pages:[{id:'p1',name:'One'}],files:{count:0,bytes:0,names:[]},documents:[{name:'a.html',code:'too_large'}],skipped:[],remote:1,overflow:{documents:2,skipped:3},finishIssue:{code:'copy_limit'}},lang),`importReport(${lang})`);
    for(const k of ['import.done','import.remote','import.issue','import.overflow','import.finish'] as const)covered.add(k);
  }

  const fills:Partial<Record<WordKey,Record<string,string>>>={
    'pageView.backKey':{key:shortcutWord('close')},
    'frame.drawFailed':{error:'boom'},
    'frame.blockLabel':{title:'Hero',kind:'hero'},
    'connect.lead':{undo:shortcutLabel('undo')},
    'ask.undo':{undo:shortcutLabel('undo')},
    'frame.madeAdd':{add:shortcutLabel('add-component')},
    'bar.agent':{name:'Claude Code'},
    'bar.line':{request:'Tighten spacing',board:'Light Atelier',pick:''},
    'bar.linePick':{name:'Hero'},
    'bar.last':{name:'Claude Code',reason:'Tighten spacing'},
    'msg.approveYours':{commands:shortcutLabel('commands')},
    'layers.reorderTip':{up:shortcutLabel('layer-up'),down:shortcutLabel('layer-down')},
    'import.name':{n:'1'},
    'import.left':{n:'2'},
    'connect.prompt':{path:'/Applications/Aphrodite.app/Contents/MacOS/aphrodite-mcp'},
    'agent.alreadyArchived':{board:'Light Atelier'},
    'agent.notArchived':{board:'Light Atelier'},
    'agent.noticeCreated':{agent:'Claude Code',board:'Light Atelier'},
    'agent.noticeRenamed':{agent:'Claude Code',from:'Old Board',board:'Light Atelier'},
    'agent.noticeArchived':{agent:'Claude Code',board:'Light Atelier'},
    'agent.noticeRestored':{agent:'Claude Code',board:'Light Atelier'},
  };
  for(const [k,fill] of Object.entries(fills) as [WordKey,Record<string,string>][]){
    for(const lang of ['en','ko'] as const)check(word(k,lang,fill),`fill(${k},${lang})`);
    covered.add(k);
  }
  assert.deepEqual(placeholderKeys.filter(k=>!covered.has(k)),[],'every placeholder-bearing words key is rendered by a real call site or fill table');

  // Every static word('key', ...) call site in src/ must supply every placeholder that key expects.
  const srcRoot=fileURLToPath(new URL('../src/',import.meta.url));
  const files:string[]=[];
  const walkDir=(dir:string)=>{for(const name of readdirSync(dir)){const full=join(dir,name);if(statSync(full).isDirectory()){if(name!=='vendor'&&name!=='generated')walkDir(full);}else if(name.endsWith('.ts'))files.push(full);}};
  walkDir(srcRoot);
  const missingCalls:string[]=[];
  for(const file of files){
    const text=readFileSync(file,'utf8');
    const sf=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);
    const visit=(n:ts.Node)=>{
      if(ts.isCallExpression(n)&&ts.isIdentifier(n.expression)&&n.expression.text==='word'&&n.arguments.length>=2&&ts.isStringLiteral(n.arguments[0])){
        const key=n.arguments[0].text as WordKey;
        if(key in words){
          const needed=[...new Set([...words[key].en.matchAll(/\{(\w+)\}/g)].map(m=>m[1]))];
          if(needed.length){
            const arg=n.arguments[2];
            const line=sf.getLineAndCharacterOfPosition(n.getStart(sf)).line+1;
            const rel=file.slice(srcRoot.length);
            if(!arg){missingCalls.push(`src/${rel}:${line}: word('${key}', ...) missing fill for ${needed.join(', ')}`);}
            else if(ts.isObjectLiteralExpression(arg)&&!arg.properties.some(ts.isSpreadAssignment)){
              const keys=new Set(arg.properties.map(p=>p.name&&ts.isIdentifier(p.name)?p.name.text:p.name&&ts.isStringLiteral(p.name)?p.name.text:''));
              const absent=needed.filter(k=>!keys.has(k));
              if(absent.length)missingCalls.push(`src/${rel}:${line}: word('${key}', ...) missing ${absent.join(', ')}`);
            }
          }
        }
      }
      ts.forEachChild(n,visit);
    };
    visit(sf);
  }
  assert.deepEqual(missingCalls,[],'every static word() call site in src/ fills all placeholders of its key');
});

/**
 * The lines of a module's code (comments left out) that write words of their own: a Korean letter anywhere, or, in markup,
 * a letter between tags or in a label a person reads (aria-label, placeholder, data-tip, data-why) that is not filled in.
 */
function written(file:string,src:string){
  const parsed=ts.createSourceFile(file,src,ts.ScriptTarget.Latest,true);
  const lines=src.split('\n'),bad=new Set<number>();
  function visit(n:ts.Node){
    if(ts.isStringLiteralLike(n)||ts.isTemplateHead(n)||ts.isTemplateMiddle(n)||ts.isTemplateTail(n)){
      const s=n.text, assigned=ts.isVariableDeclaration(n.parent)&&n.parent.initializer===n;
      if(/[가-힣]/.test(s)||/>[^<>{}$]*[A-Za-z][^<>{}$]*</.test(s)||/(aria-label|placeholder|data-tip|data-why|aria-description)="[A-Za-z][^"]*"/.test(s)||assigned&&/^[A-Z][a-z]+(?: [a-zA-Z]+)*[.!?]?$/.test(s))
        bad.add(parsed.getLineAndCharacterOfPosition(n.getStart()).line);
    }
    ts.forEachChild(n,visit);
  }
  visit(parsed);
  return [...bad].map(i=>file+':'+(i+1)+': '+lines[i].trim().slice(0,80));
}
test('the surface modules write no sentence of their own: no Korean letter outside the catalogue',()=>{
  const sections:Record<string,string[]>={
    'src/main.ts':['render','panelBodyHtml','requestBarHtml','itemFactsHtml','connectMarkNow','pageLockHtml','openPageView','freePageItem','unframedHtml','mediaItem','pageKindTag','inspectorPanelHtml','reviewCardHtml'],
    'src/workspace/onboarding.ts':['welcomeHtml','tourSteps','tourCardHtml'],
    'src/ui/notices.ts':['connectMarkHtml','connectionMenuHtml','troubleMarkHtml'],
  };
  for(const [file,names] of Object.entries(sections)){
    const source=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
    const renderers=source.statements.filter(ts.isFunctionDeclaration).filter(f=>names.includes(f.name?.text??''));
    assert.equal(renderers.length,names.length,file);
    assert.deepEqual(renderers.flatMap(f=>written(file,f.getText(source))),[]);
  }
  assert.deepEqual(surfaces.flatMap(file=>written(file,readFileSync(file,'utf8'))),[]);
});

test('the check notices a sentence written into a surface, in either language, and lets a comment and a filled-in word be',()=>{
  assert.deepEqual(written('x.ts',"// 빠른 실행\n/* 새 */\nconst a=1;\nconst x=ko?'새 페이지':'New page';"),["x.ts:4: const x=ko?'새 페이지':'New page';"]);
  assert.deepEqual(written('x.ts','const a=`<b>${w}</b><span>Close</span>`;'),['x.ts:1: const a=`<b>${w}</b><span>Close</span>`;']);
  assert.deepEqual(written('x.ts','const a=`<button aria-label="Close">${i}</button>`;'),['x.ts:1: const a=`<button aria-label="Close">${i}</button>`;']);
  assert.deepEqual(written('x.ts','const a=`<button aria-label="${esc(w)}" data-tip="${t}">${icon(\'x\')}</button>`;'),[]);
});

test('an interpolated English label is scanned at its declaration',()=>{
  for(const label of ['Add page','Close'])assert.equal(written('x.ts',"const label='"+label+"';const html=`<b>${label}</b>`;").length,1,label);
});

/**
 * 0.3-N7c (owner 2026-12-09): a page is 페이지 / page and a block is 블록 / block everywhere, the words the rail and the
 * quick actions use; picking is 고르다 in Korean, as the Select tool (고르기 도구) is. A catalogue sentence may hold a
 * retired word only when it names a different thing, listed here with what that thing is. A blank such as {frame} is a
 * shortcut's name, not a word, and is not read. `find` keeps old names on
 * purpose and is not read. bring.* (another branch writes them), skill.* (choice of a skill) and agent.* (agent-facing) are
 * left out.
 */
const retired={en:[/\bframes?\b/i,/\bcomponents?\b/i,/shows everything/i],ko:[/프레임/,/컴포넌트/,/구성 요소/,/선택/,/지금 (?:페이지|프레임)/]};
const otherThing:Record<string,string>={
  'frame.cannotDraw':'the sandboxed frame a page is drawn in, not the page',
  'frame.firstComponent':'the library\'s components, which a block is made from',
  'msg.tooDeep':'the Frame block, a container block from the library',
  'msg.nesting':'the Frame block, a container block from the library',
  'msg.imageRule':'선택 is choosing a picture file',
  'msg.fillWhat':'선택 is choosing what to fill',
};
const hits=(key:string)=>(['en','ko'] as const).flatMap(l=>retired[l].filter(r=>r.test(words[key as WordKey][l].replace(/\{\w+\}/g,''))).map(r=>`${key}.${l} ${r}`));
test('one vocabulary: no catalogue sentence calls a page a frame, a block a component, or picking 선택 (0.3-N7c)',()=>{
  const keys=Object.keys(words).filter(k=>!/^(?:bring|skill|agent)\./.test(k));
  assert.deepEqual(keys.filter(k=>!(k in otherThing)).flatMap(hits),[]);
  for(const key of Object.keys(otherThing))assert.ok(hits(key).length,key+' still holds the word it keeps, so its entry here is still needed');
});

test('the vocabulary check fails on an old word for a page or a block, in either language',()=>{
  const sample=(s:string,l:'en'|'ko')=>retired[l].some(r=>r.test(s));
  for(const s of ['The frame was made.','Add components','Pages are frames on the board','⇧1 shows everything'])assert.ok(sample(s,'en'),s);
  for(const s of ['프레임을 만들었어요.','컴포넌트 추가','{select}로 선택하고','지금 프레임을','화면 순서대로 쌓이는 구성 요소입니다.'])assert.ok(sample(s,'ko'),s);
  for(const s of ['The page was made.','Add a block','Select tool'])assert.ok(!sample(s,'en'),s);
  for(const s of ['페이지를 만들었어요.','블록 넣기','고르기 도구','고른 페이지 맞춤'])assert.ok(!sample(s,'ko'),s);
});
