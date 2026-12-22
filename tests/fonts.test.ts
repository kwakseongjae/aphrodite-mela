import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fallbackStacks,sanitizeFamily,fontStack,hangulFaces} from '../src/design/fonts';

test('sanitizeFamily keeps real family names and strips hostile input',()=>{
  for(const keep of ['Noto Sans KR','IBM Plex Sans','Source Serif 4','나눔명조','Gowun Dodum']){
    assert.equal(sanitizeFamily(keep),keep,keep);
  }
  assert.equal(sanitizeFamily('  IBM   Plex Sans  '),'IBM Plex Sans');
  const hostile=["Arial'; background:url(x)",'a"}</style><script>','Family;color:red','Fam(ily)','back\\slash','a'.repeat(200),'Arial\u0007'];
  for(const value of hostile)assert.equal(sanitizeFamily(value),'',value);
  for(const value of [{},1,null,undefined])assert.equal(sanitizeFamily(value),'');
});

test('fontStack quotes a family and always ends with the category fallback',()=>{
  assert.equal(fontStack({category:'serif'}),fallbackStacks.serif);
  assert.equal(fontStack({category:'sans'}),fallbackStacks.sans);
  assert.equal(fontStack({category:'mono'}),fallbackStacks.mono);
  assert.equal(fontStack({family:'Noto Sans KR',category:'serif'}),`'Noto Sans KR', ${fallbackStacks.serif}`);
  assert.ok(fontStack({family:'Inter',category:'mono'}).endsWith(fallbackStacks.mono));
  assert.equal(fontStack({family:"Arial'; background:url(x)",category:'sans'}),fallbackStacks.sans);
});

test('every fallback stack can actually render Korean',()=>{
  for(const [category,stack] of Object.entries(fallbackStacks)){
    const covered=hangulFaces.some(face=>stack.includes(face));
    assert.ok(covered,`the ${category} stack has no Hangul face, so Korean text falls through to whatever the device picks`);
  }
  assert.match(fallbackStacks.serif,/Georgia.*Nanum Myeongjo/,'Latin first, then a Korean face of the same character');
  assert.match(fallbackStacks.sans,/Arial.*Pretendard/);
  assert.notEqual(fallbackStacks.serif.replace(/Georgia|Times New Roman/g,''),fallbackStacks.sans.replace(/Arial|Helvetica/g,''),'a serif heading stays distinct from a sans body in Korean too');
});

test('a chosen family still leads, with the Korean fallbacks behind it',()=>{
  const stack=fontStack({family:'Gowun Dodum',category:'sans'});
  assert.match(stack,/^'Gowun Dodum', Arial/);
  assert.ok(hangulFaces.some(face=>stack.includes(face)));
});
