import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {newBoard} from '../src/editor/starter';
import {personAt} from '../src/agent/dispatch';
import {boardWords} from '../src/workspace/board-words';
import {editorActions,editorCalls} from './support/editor-calls';

const read=(f:string)=>readFileSync(new URL('../'+f,import.meta.url),'utf8');

/*
 * 0.3-L5 fix 2 (#16): what an action throws reaches an agent word for word through actViaButton, so it says what main (6dfad55)
 * said; a person reads it through the notice, which says board. Each row: the sentence as main throws it, and as a person reads it.
 */
const thrown:[string,string,string][]=[
  ['src/main.ts','프로젝트를 찾지 못했습니다.','보드를 찾지 못했습니다.'],
  ['src/main.ts','There is work that could not be saved. Save the project to a file first.','There is work that could not be saved. Keep it with Save a backup file first.'],
  ['src/main.ts','저장하지 못한 작업이 있습니다. 먼저 Save project로 내보내주세요.','저장하지 못한 작업이 있습니다. 먼저 "백업 파일로 저장"으로 보드를 파일로 남겨 주세요.'],
  ['src/main.ts','Projects kept arriving in this workspace while it was being deleted, so it stays. Try again.','Boards kept arriving in this workspace while it was being deleted, so it stays. Try again.'],
  ['src/main.ts','지우는 동안 이 작업 공간에 프로젝트가 계속 들어와 그대로 둡니다. 다시 해 주세요.','지우는 동안 이 작업 공간에 보드가 계속 들어와 그대로 둡니다. 다시 해 주세요.'],
  ['src/main.ts','프로젝트는 20MB 이하여야 합니다.','보드는 20MB 이하여야 합니다.'],
  ['src/main.ts',"'프로젝트 저장 실패'","'보드 저장 실패'"],
];

test('what an action throws says what main said, and a person reads it as board',()=>{
  for(const [file,shared,person] of thrown){
    assert.ok(read(file).includes(shared),file+' says as main did: '+shared);
    assert.equal(boardWords(shared),person);
  }
  // Interpolated: the phrase around the error and the workspace name.
  const main=read('src/main.ts');
  assert.ok(main.includes(' Its projects could not be put back; they are in ')&&main.includes(' 프로젝트를 되돌리지 못했습니다. '));
  assert.equal(boardWords('Disk full. Its projects could not be put back; they are in Studio.'),'Disk full. Its boards could not be put back; they are in Studio.');
});

test('the lookup handler checks the press before passing a saved URL to the archive',async()=>{
  const handled:string[]=[];
  const s={...editorActions(newBoard('References')),archive:{handle:(act:string)=>{handled.push(act);return true;}},toast:()=>{},uiLanguage:'en'};
  editorCalls(['async function action('],s);
  const action=(s as typeof s & {action:Function}).action,button={dataset:{action:'reference-lookup',id:'saved'}};
  const person=personAt({isTrusted:true});
  await action(button,person,false);assert.deepEqual(handled,[]);
  await action(button,person,true);assert.deepEqual(handled,['reference-lookup']);
});
