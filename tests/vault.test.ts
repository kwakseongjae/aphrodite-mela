import {test} from 'node:test';
import assert from 'node:assert/strict';
import {vaultHtml,type Vault} from '../src/workspace/vault';
test('vault treats document names and source paths as data',()=>{const v:Vault={path:'/local/<script>',snapshot:'snapshot-abc',files:[{name:'<img>.md',kind:'document',bytes:20}],externalReferences:[{}]};const html=vaultHtml(v);assert.doesNotMatch(html,/<script>|<img>/);assert.match(html,/&lt;img&gt;.md/);assert.match(html,/1 picture the app carries or a site holds was not copied/);assert.match(html,/data-action="vault-read"/);assert.match(html,/none is written over by another of the same name/);});
test('the files dialog speaks one language at a time',()=>{
  const v:Vault={path:'/local',snapshot:'s',files:[{name:'a.md',kind:'snapshot',bytes:20},{name:'b.png',kind:'image',bytes:20}],externalReferences:[1,2]};
  assert.doesNotMatch(vaultHtml(v,'en'),/[가-힣]/);
  assert.deepEqual(vaultHtml(v,'ko').replace(/<[^>]*>/g,' ').match(/[A-Za-z][A-Za-z.]+/g)?.filter(w=>!['local','a.md','b.png','KB','manifest.json'].includes(w)),[]);
});
