import ts from 'typescript';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scanAll,scanSource,kept,isKept,wordsIn} from './support/vocabulary';
import {controlText} from '../src/i18n';

/** 0.3-N7c fix 1: the vocabulary guard reads every string a person can read in src/, in whatever form it is written. */
test('no string a person reads calls a page a frame or a screen, a block a component, section or element, or selecting pick or 선택, unless it names a different thing',()=>{
  const left=scanAll().filter(h=>!isKept(h)).map(h=>`${h.file}:${h.line} ${h.words.join(' ')} ${h.text.slice(0,80)}`);
  assert.deepEqual(left,[]);
});

test('every kept sentence is still read somewhere, so the list cannot hide a sentence that is gone',()=>{
  const seen=new Set(scanAll().flatMap(h=>[h.text,`${h.file}::${h.text}`]));
  assert.deepEqual(Object.keys(kept).filter(k=>!seen.has(k)),[]);
  for(const [text,why] of Object.entries(kept))assert.ok(why.length>20,text+' says what other thing it names');
});

test('the guard goes red for each way a retired word came back in the review (M3, M5, R9, escaped quotes, spaced ko ? a : b, markup)',()=>{
  const red=(name:string,source:string)=>assert.ok(scanSource('x.ts',source).length>0,name);
  red('M3: a notice written in Korean only',"o.announce(o.ko?'컴포넌트를 이동할 수 없습니다 · 기존 위치 유지':'x',done);say('컴포넌트를 옮겼어요');");
  red('M5: an icon-button label',"iconButton('duplicate-block','copy','Copy component')");
  red('M5: a controls pair',"const controls={'Copy component':'컴포넌트 복사'};");
  red('R9: a tab name in the controls',"const controls={'Blocks':'컴포넌트'};");
  red('an escaped quote',"ui('The board\\'s frame was moved.','보드의 프레임을 옮겼어요.')");
  red('ko ? a : b written with spaces',"const s=ko ? '프레임을 만들었어요.' : 'The frame was made.';");
  red('a section for a block',"ui('Add a section','섹션 추가')");
  red('a screen for a page',"ui('Check the screens and settle the design direction.','화면을 확인하고 디자인 방향을 확정하세요.')");
  red('an element for a block',"ui('Stacked in order.','화면 순서대로 쌓이는 구성 요소입니다.')");
  red('picking in English',"ui('What you picked','고른 것')");
  red('markup text and an aria-label','const h=`<button aria-label="Component heading">Add a component</button>`;');
  for(const fine of ["ui('Add a block','블록 넣기')","ui('Section page','섹션 페이지')","const c='component-explorer';","fail('No visible frames to fit.',409)","const s='.space-frame';"])
    assert.deepEqual(scanSource('x.ts',fine),[],fine);
  assert.deepEqual(wordsIn('{frame}를 눌러요'),[],'a blank is a key name, not a word');
});

test('every control label in main.ts has its Korean, so a Korean screen never shows an English tab or tool name (R10)',()=>{
  const src=readFileSync(new URL('../src/main.ts',import.meta.url),'utf8'),sf=ts.createSourceFile('main.ts',src,ts.ScriptTarget.Latest,true),labels=new Set<string>();
  const literal=(n?:ts.Node)=>{if(!n)return;if(ts.isStringLiteralLike(n))labels.add(n.text);else if(ts.isConditionalExpression(n)){literal(n.whenTrue);literal(n.whenFalse);}};
  const visit=(n:ts.Node)=>{if(ts.isCallExpression(n)&&ts.isIdentifier(n.expression)){if(n.expression.text==='control')literal(n.arguments[0]);if(n.expression.text==='iconButton')literal(n.arguments[2]);}ts.forEachChild(n,visit);};
  visit(sf);
  assert.ok(labels.has('Blocks'),'the library tab is read');
  assert.deepEqual([...labels].filter(l=>controlText(l,'ko')===l),[]);
});
