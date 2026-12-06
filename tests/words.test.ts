import ts from 'typescript';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {words,word} from '../src/ui/words';

/**
 * 0.3-N4: every sentence and name on the frame's new surfaces lives in one catalogue, in English and Korean.
 * A pair with a side missing fails; so does a Korean letter written into a surface module, which is how a
 * sentence that skipped the catalogue shows up (the English one has its Korean twin somewhere, or none).
 */
export const surfaces=['src/editor/command-palette.ts','src/ui/tooltip.ts','src/ui/keys.ts','src/ui/popover.ts','src/editor/frame.ts','src/editor/help-menu.ts','src/editor/shortcuts.ts','src/editor/state-line.ts','src/editor/save-badge.ts'];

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

test('a filled word keeps its blanks only where nothing was given',()=>{
  assert.equal(word('quick.none','ko',{q:'회전'}),'빠른 실행에서 “회전”에 맞는 것을 찾지 못했어요.');
  assert.equal(word('quick.none','en',{q:'spin'}),'Quick actions found nothing for “spin”.');
  assert.equal(word('qa.go','en'),'Go to page · {name}');
  for(const [key,w] of Object.entries(words))assert.deepEqual([...w.en.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort(),[...w.ko.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort(),key+': both sides take the same blanks');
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
