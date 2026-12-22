import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {boardWords} from '../src/workspace/board-words';

/* 0.3-SF: a screen is in one language. A Korean sentence in the editor's own code has its English beside it, or is one that is thrown in Korean and said in English where a person sees it (src/workspace/board-words.ts). */
const KOREAN=/[ㄱ-ㅎㅏ-ㅣ가-힣]/;
/** What still has Korean only, by the function or the control it is in: the reference dialog, which is going, and the parts whose lines are being rewritten elsewhere. */
const left=new Set(['decorateInspector','systemModal','briefModal','referenceModal','analysisModal','demo-reference','analyze-reference']);
function alone(file:string):{where:string;text:string}[]{
  const source=ts.createSourceFile(file,readFileSync(new URL('../'+file,import.meta.url),'utf8'),ts.ScriptTarget.Latest,true),found:{where:string;text:string}[]=[];
  const paired=(n:ts.Node)=>{for(let child=n,at=n.parent;at;child=at,at=at.parent){
    if(ts.isCallExpression(at)&&/^(ui|t|pair)$/.test(at.expression.getText(source))&&at.arguments.indexOf(child as ts.Expression)===1)return true;
    if(ts.isConditionalExpression(at)&&child!==at.condition&&/ko|Korean|who\.known/.test(at.condition.getText(source)))return true;
    if(ts.isPropertyAssignment(at)&&at.name.getText(source)==='ko')return true;
    if(ts.isArrayLiteralExpression(at)){const before=at.elements[at.elements.indexOf(child as ts.Expression)-1];if(before&&ts.isStringLiteral(before)&&!KOREAN.test(before.text))return true;}
  }return false;};
  const where=(n:ts.Node)=>{let name='';for(let at=n.parent;at;at=at.parent){if(!name&&ts.isCaseClause(at)&&ts.isStringLiteral(at.expression))name=at.expression.text;if(ts.isFunctionDeclaration(at)&&at.name&&at.name.text!=='action')return at.name.text;}return name;};
  const visit=(n:ts.Node):void=>{
    if((ts.isStringLiteralLike(n)||ts.isTemplateHead(n)||ts.isTemplateMiddle(n)||ts.isTemplateTail(n))&&KOREAN.test(n.text)&&!paired(n))found.push({where:where(n),text:n.text.trim()});
    ts.forEachChild(n,visit);
  };
  visit(source);return found;
}

test('no Korean sentence of the editor, the library or a board\'s reader is left alone on an English screen',()=>{
  const seen=new Set<string>(),bare:string[]=[];
  for(const file of ['src/main.ts','src/design/studio.ts','src/editor/pointer-editor.ts','src/workspace/library.ts','src/model.ts'])for(const {where,text} of alone(file)){
    if(left.has(where)){seen.add(where);continue;}
    if(KOREAN.test(boardWords(text,'en')))bare.push(`${file} ${where}: ${text.slice(0,90)}`);
  }
  // Their lines are being rewritten elsewhere too: a block's checks as a board is read, and a block that cannot be moved.
  assert.deepEqual(bare.filter(b=>!/(컴포넌트|블록) (형식|변형)이 올바르지|이동할 수 없습니다 · 기존 위치 유지/.test(b)),[]);
  assert.deepEqual([...left].filter(name=>!seen.has(name)),[],'and nothing is excused that has none left');
});

test('a sentence thrown in Korean reaches a person in the language of the screen, and an agent as it was thrown',()=>{
  const thrown='프로젝트는 20MB 이하여야 합니다.';
  assert.equal(boardWords(thrown,'ko'),'보드는 20MB 이하여야 합니다.');
  assert.match(boardWords(thrown,'en'),/board can be at most 20 MB/);
  const main=readFileSync(new URL('../src/main.ts',import.meta.url),'utf8');
  for(const said of ['pushToast(expireToasts(toasts,Date.now()),boardWords(message,uiLanguage)','detail:boardWords(saves.error,uiLanguage)','detail:boardWords(saves.unread,uiLanguage)'])assert.ok(main.includes(said),said);
  assert.doesNotMatch(main,/boardWords\(message\)/);
});
