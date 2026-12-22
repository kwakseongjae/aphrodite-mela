import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject} from '../src/model';
import {newBoard} from '../src/editor/starter';
import {entryFor} from '../src/workspace/library';
import {workspaceHome,projectCards} from '../src/workspace/home';
const page=(id:string,html='<p>'+id+'</p>')=>({id,name:id,kind:'html' as const,html,blocks:[]});
/* A card shows the board's own pages (main.ts draws each into its place), whatever the theme. */
test('a card holds a place for each of the first four pages the board shows, and nothing of the app\'s own in the picture',()=>{
 const p=newBoard('Festival');for(const id of ['a','b','c','d','e'])p.pages.push(page(id));
 const library={version:1 as const,entries:[entryFor(p)]},before=JSON.stringify(library);
 for(const theme of ['system','light','dark'] as const){const html=workspaceHome(library,'recent','','',theme);assert.deepEqual([...html.matchAll(/data-home-page="[^"]+" data-page-id="([^"]+)"/g)].map(m=>m[1]),['a','b','c','d'],'the hidden starter page takes no place');assert.doesNotMatch(html,/data-theme=/);}
 assert.equal(JSON.stringify(library),before);
 for(const view of ['grid','list'] as const)assert.match(projectCards(library,'recent','','en',view),/class="ui-home-pages" data-n="4" aria-hidden="true"/);
 const cards=projectCards(library,'recent','');assert.match(cards,/5 pages · /);assert.match(cards,/<a href="#" class="folio-open ui-board-card-thumb"/);assert.doesNotMatch(cards,/<button class="folio-open/);
});
test('a page\'s place changes its key only when the page itself changes, so a card drawn again keeps the picture it has',()=>{
 const p=initialProject();p.pages=[page('a')];p.activePageId='a';const key=()=>projectCards({version:1,entries:[entryFor(p)]},'recent','').match(/data-home-page="([^"]+)"/)![1];
 const first=key();p.name='Renamed';assert.equal(key(),first);p.pages[0].html='<p>new</p>';assert.notEqual(key(),first);
});
