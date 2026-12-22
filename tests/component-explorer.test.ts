import test from 'node:test';
import assert from 'node:assert/strict';
import {implementations,parseCatalogChoice,catalogGroup,catalogGroups} from '../src/design/component-explorer';
import {nativeLibraryDocument} from '../src/design/native-library';
test('catalog drag payload validates exact supported implementation and strips unrelated fields',()=>{
 const c={kind:'button',provider:'seed',variant:'outline'};
 assert.deepEqual(parseCatalogChoice(JSON.stringify({...c,parentId:'injected'})),c);
 for(const raw of ['null','{}','broken',JSON.stringify({...c,provider:'unknown'}),JSON.stringify({...c,kind:'hero'}),JSON.stringify({...c,variant:'bad'})])assert.equal(parseCatalogChoice(raw),null);
 assert.equal(catalogGroup('frame'),'Layout');assert.equal(catalogGroup('hero'),'Layout');assert.equal(catalogGroup('button'),'Input');
 assert.equal(catalogGroup('moasidebar'),'App recipes');assert.equal(catalogGroup('calendar'),'Content & data');
 assert.deepEqual([...catalogGroups],['Layout','Navigation','Input','Feedback','Content & data','App recipes']);
});
test('native runtime replaces only marked executable script, retaining props and CSS',()=>{
 const doc='<style>x</style><div data-props="{}"></div><script>/*RUNTIME_START*/run();/*RUNTIME_END*/</script>';
 assert.equal(nativeLibraryDocument(doc,'tauri://localhost/assets/library-runtime.js'),'<style>x</style><div data-props="{}"></div><script src="tauri://localhost/assets/library-runtime.js"></script>');
});
test('kind-first inventory exposes only actual provider support',()=>{
 assert.deepEqual(implementations('button').map(x=>x.provider),['own','mui','astryx','seed','shadcn']);
 assert.deepEqual(implementations('input').map(x=>x.provider),['own','mui','astryx','seed','shadcn']);
 assert.deepEqual(implementations('hero').map(x=>x.provider),['own']);
 assert.deepEqual(implementations('calendar').map(x=>x.provider),['own','astryx']);
 assert.equal(implementations('button').find(x=>x.provider==='seed')?.theme,'native');
});
