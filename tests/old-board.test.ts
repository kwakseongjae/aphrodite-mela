import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isApproved,parseProject,type Project} from '../src/model';

/* A board as 0.2.5 saved it, made with that version's own code: a reference picture, a description, a page made from the reference, one still offered as a proposal, and an approval. */
const raw=readFileSync(new URL('./support/board-0.2.5.json',import.meta.url),'utf8');
const old=():Project=>JSON.parse(raw);

test('a board 0.2.5 saved opens as it was, what its reference analysis left on its pages included',()=>{
  const read=parseProject(raw),{approvedFingerprint:_was,...design}=old(),{approvedFingerprint:_is,...now}=JSON.parse(JSON.stringify(read));
  assert.deepEqual(now,design);
  assert.equal(isApproved(read),true);
  assert.deepEqual(read.pages.map(p=>p.referenceEvidence?.direction),[undefined,'split','image-left']);
});

test('what a reference analysis left is still read strictly: one wrong value refuses the board',()=>{
  for(const engine of ['Apple Vision + pixels','Pixels only']){const p=old();p.pages[1].referenceEvidence!.engine=engine as never;assert.doesNotThrow(()=>parseProject(JSON.stringify(p)),engine);}
  for(const wrong of [{engine:'Another engine'},{sourceFingerprint:'a'.repeat(101)},{textLines:-1},{textLines:201},{textLines:1.5},{elapsedMs:-1},{elapsedMs:null},{direction:'sideways'},{mediaUsed:'yes'},{palette:['red;position:fixed']},{palette:Array(9).fill('#ffffff')},{palette:'#ffffff'}]){
    const p=old();Object.assign(p.pages[1].referenceEvidence!,wrong);
    assert.throws(()=>parseProject(JSON.stringify(p)),/레퍼런스 분석 기록이 올바르지 않습니다/,JSON.stringify(wrong));
  }
});
