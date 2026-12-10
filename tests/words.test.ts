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

/**
 * 0.3-N4: every sentence and name on the frame's new surfaces lives in one catalogue, in English and Korean.
 * A pair with a side missing fails; so does a Korean letter written into a surface module, which is how a
 * sentence that skipped the catalogue shows up (the English one has its Korean twin somewhere, or none).
 */
export const surfaces=['src/editor/command-palette.ts','src/ui/tooltip.ts','src/ui/keys.ts','src/ui/popover.ts','src/editor/frame.ts','src/editor/help-menu.ts','src/editor/shortcuts.ts','src/editor/state-line.ts','src/editor/save-badge.ts','src/connect/index.ts','src/import/view.ts'];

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
    'connect.prompt':{path:'/Applications/Aphrodite.app/Contents/MacOS/aphrodite-mcp'},
    'agent.alreadyArchived':{board:'Light Atelier'},
    'agent.notArchived':{board:'Light Atelier'},
    'agent.noticeCreated':{agent:'Claude Code',board:'Light Atelier'},
    'agent.noticeRenamed':{agent:'Claude Code',from:'Old Board',board:'Light Atelier'},
    'agent.noticeArchived':{agent:'Claude Code',board:'Light Atelier'},
    'agent.noticeRestored':{agent:'Claude Code',board:'Light Atelier'},
    'bring.lookSumWithFiles':{pages:'6',files:'5'},
    'bring.lookSumOneWithFiles':{files:'3'},
    'bring.lookSumPagesOnly':{pages:'4'},
    'bring.morePages':{n:'12'},
    'bring.filesTotal':{parts:'Pictures 4 · font 1',size:'2.9 MB'},
    'bring.filesJustSize':{n:'3',size:'1.2 MB'},
    'bring.kindPictures':{n:'4'},
    'bring.kindFonts':{n:'2'},
    'bring.kindStyles':{n:'3'},
    'bring.kindScripts':{n:'2'},
    'bring.kindMedia':{n:'1'},
    'bring.kindOtherFiles':{n:'1'},
    'bring.usedBy':{name:'Landing'},
    'bring.goNewMany':{n:'2'},
    'bring.goTree':{n:'5'},
    'bring.undoNote':{undo:shortcutLabel('undo')},
    'bring.undoNoteLanded':{undo:shortcutLabel('undo')},
    'media.tooBig':{name:'a.mp4',size:'501',limit:'500'},
    'media.tooBigBrowser':{name:'a.mp4',size:'101',limit:'100',desktop:'500'},
    'media.empty':{name:'a.png'},
    'media.notMedia':{name:'a.txt'},
    'media.batch':{names:'a.png'},
    'bring.hereTooMany':{total:'41'},
    'bring.hereRoom':{room:'5',total:'12'},
    'bring.splitInto':{boards:'2',breakdown:'29 in "A 1" and 12 in "A 2"'},
    'bring.landedMany':{n:'3'},
    'bring.nameTaken':{name:'Spring'},
    'bring.originDay':{month:'11',day:'30'},
    'pop.boardFile':{ext:'aph'},
    'bring.splitNew':{total:'41',boards:'2',breakdown:'30 in "A", 11 in "A (2)"'},
    'bring.splitPart':{count:'30',name:'A'},
    'bring.treeTopNote':{n:'2',name:'Artifacts'},
    'bring.treeTopNoteOne':{name:'Artifacts'},
    'bring.treePages':{n:'6'},
    'bring.treeSplit':{boards:'2',counts:'30 + 11'},
    'bring.busyPages':{index:'2',total:'6'},
    'bring.busyBoards':{index:'1',total:'5',board:'Spring'},
    'bring.busyOne':{board:'Spring'},
    'bring.partialTitle':{made:'2'},
    'bring.toastPages':{n:'6'},
    'bring.toastBoardOne':{name:'Spring'},
    'bring.toastBoards':{n:'5'},
    'bring.r.folder_picker_named':{name:'Spring'},
    'bring.r.depth_limit':{name:'old'},
    'bring.r.document_limit':{n:'4'},
    'bring.r.diagnostic_limit':{n:'7'},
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

test('bring-in sentences write the singular and the plural, and no particle is left for the reader to pick (0.3-L2a fix 1 B9)', () => {
  const keys = (Object.keys(words) as WordKey[]).filter(k => k.startsWith('bring.'));
  assert.ok(keys.length > 100);
  for (const k of keys) {
    for (const lang of ['en', 'ko'] as const) {
      const text = words[k][lang];
      assert.doesNotMatch(text, /\(s\)|\(es\)/, `${k} (${lang}) writes "(s)": ${text}`);
      assert.doesNotMatch(text, /을\(를\)|를\(을\)|은\(는\)|는\(은\)|이\(가\)|가\(이\)|\(으\)로|와\(과\)|과\(와\)/, `${k} (${lang}) leaves a particle to pick: ${text}`);
      // A particle never follows a filled-in name directly: the sentence puts a fixed noun after it ("{name}" 보드를).
      if (lang === 'ko') assert.doesNotMatch(text, /\}"?(을|를|은|는|이|가|과|와|으로|로)(\s|$)/, `${k} hangs a particle on a filled-in name: ${text}`);
    }
  }
  for (const k of ['bring.r.stale_revision', 'bring.r.invalid_plan'] as const) assert.doesNotMatch(words[k].en + words[k].ko, /preview|계획/, `${k} speaks the engine's words`);
  assert.match(words['bring.busyOne'].ko, /있어요$/, 'busyOne is a sentence');
  assert.equal(words['bring.originViaOpen'].ko, '파일을 열어서 넣음');
});

test('no bring-in control or menu row ends in "…" (owner 2026-12-10), in either language', () => {
  const keys = [...(Object.keys(words) as WordKey[]).filter(k => k.startsWith('bring.')), 'rail.file', 'pop.html', 'pop.folder', 'pop.media', 'pop.boardFile'] as WordKey[];
  for (const k of keys) for (const lang of ['en', 'ko'] as const) assert.doesNotMatch(words[k][lang], /(…|\.\.\.)$/, `${k} (${lang}) ends in "…": ${words[k][lang]}`);
  for (const k of ['pop.html', 'pop.folder', 'pop.boardFile'] as const) for (const lang of ['en', 'ko'] as const) assert.doesNotMatch(words[k][lang], /…/);
});

test('no sentence invites dropping a folder: a dropped folder cannot be read, so a sentence that mentions dropping names only what a drop takes (owner 2026-12-10 D3, A2)', () => {
  for (const k of Object.keys(words) as WordKey[]) {
    const {en, ko} = words[k];
    if (/\bdrop\b/i.test(en)) assert.doesNotMatch(en, /\bfiles? (or|and) (a )?folders?\b|\bdrop (a |the )?folders?\b/i, `${k} (en) invites dropping a folder: ${en}`);
    if (/끌어다|놓으면|놓아/.test(ko)) assert.doesNotMatch(ko, /파일이나 폴더|파일과 폴더|폴더를 (여기에 )?(끌어다|놓)/, `${k} (ko) invites dropping a folder: ${ko}`);
  }
});

test('bring-in words use page, block and 고르다: no frame, component or 선택 for those things, and a folder of folders is "폴더 묶음" (round 2)', () => {
  const keys = (Object.keys(words) as WordKey[]).filter(k => k.startsWith('bring.'));
  for (const k of keys) {
    assert.doesNotMatch(words[k].en, /\bframes?\b|\bcomponents?\b|\bselection\b|\bselect(ed)?\b/i, `${k} (en): ${words[k].en}`);
    assert.doesNotMatch(words[k].ko, /프레임|컴포넌트|선택|프로젝트 폴더/, `${k} (ko): ${words[k].ko}`);
  }
  assert.equal(words['bring.kindTree'].ko, '폴더 묶음');
});

test('one thing, one name: nothing in src calls the board file row under 넣기 "보드 가져오기" or "Import board" any more', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => { const p = join(dir, name); return statSync(p).isDirectory() ? walk(p) : /\.(ts|mjs)$/.test(name) ? [p] : []; });
  const src = resolve(fileURLToPath(new URL('../src', import.meta.url)));
  const hits = walk(src).flatMap(p => readFileSync(p, 'utf8').split('\n').map((line, i) => [p.slice(src.length + 1), i + 1, line] as const)).filter(([, , line]) => /보드 가져오기|Import board/.test(line)).map(([p, n]) => `${p}:${n}`);
  assert.deepEqual(hits, []);
});

test('"…" has one reading: no control label, menu row or status line ends in "…" or "...", anywhere in the app; placeholders inside text fields and cut-off text are not controls (fix 2 #9)', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => { const p = join(dir, name); return statSync(p).isDirectory() ? (['vendor', 'generated'].includes(name) ? [] : walk(p)) : /\.(ts|mjs)$/.test(name) ? [p] : []; });
  const src = resolve(fileURLToPath(new URL('../src', import.meta.url)));
  const found: string[] = [];
  for (const path of walk(src)) {
    // A design's own loading state is the person's design, not the app's chrome.
    if (/pattern-render\.ts$/.test(path)) continue;
    readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      for (const m of line.matchAll(/(['"`])((?:(?!\1)[^\n]){0,160}?)(…|\.\.\.)\1/g)) {
        const before = line.slice(Math.max(0, m.index! - 90), m.index);
        // Cut-off text (an example's base64, a shortened name) is not a label either.
        if (/placeholder/i.test(before) || /^(…|\.\.\.)$/.test(m[2] + m[3]) || /\.slice\(|clip\(|base64/.test(line)) continue;
        found.push(`${path.slice(src.length + 1)}:${i + 1}: ${m[0]}`);
      }
    });
  }
  assert.deepEqual(found, []);
});
