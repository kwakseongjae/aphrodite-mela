import test from 'node:test';
import assert from 'node:assert/strict';
import {initialProject,parseProject,fingerprint} from '../src/model';
import {validShelf} from '../src/design/shelf';

/* Nothing on screen sets a block aside any more: a board that has some keeps them, and one that is malformed is still refused. */
test('what an older board set aside is kept as it is, and is not design',()=>{
 const a=initialProject(),before=fingerprint(a),c={kind:'button' as const,provider:'mui',variant:'outline'};
 a.shelf=[c];assert.equal(fingerprint(a),before);
 assert.deepEqual(parseProject(JSON.stringify(a)).shelf,[c]);assert.equal(parseProject(JSON.stringify(initialProject())).shelf,undefined);
});
test('a malformed list, unknown fields, duplicates and more than twelve are refused',()=>{
 const c={kind:'button',provider:'mui',variant:'solid'},p=initialProject();
 for(const value of [null,{},[null],[{...c,provider:'bad'}],[{...c,theme:{mode:'custom'}}],[c,c],Array(13).fill(c)]){assert.equal(validShelf(value),false);assert.throws(()=>parseProject(JSON.stringify({...p,shelf:value})),/shelf/);}
});
