import test from 'node:test';
import assert from 'node:assert/strict';
import {applyEditorCommand} from '../src/editor/commands';
import {pointerLabPage} from './support/pointer-lab';
import {initialProject,parseProject} from '../src/model';
import {layoutStyle,validLayout} from '../src/layout';
import {sceneManifest} from '../src/components';
test('a size a section already has is kept through a move, which round-trips as one command',()=>{
 const p=initialProject(),page=pointerLabPage();p.pages=[page];p.activePageId=page.id;const card=page.blocks[3],a=page.blocks[1],b=page.blocks[2];
 const before=JSON.stringify(p);
 card.layout={...card.layout,widthPx:280,height:240};
 const resized=JSON.stringify(p);
 assert.equal(applyEditorCommand(page.blocks,{type:'move',id:card.id,parentId:b.id,x:8,y:40}),true);
 assert.equal(card.parentId,b.id);assert.equal(card.layout?.widthPx,280);
 assert.equal(parseProject(resized).pages[0].blocks[3].parentId,a.id);
 assert.equal(parseProject(before).pages[0].blocks[3].layout?.widthPx,220);
 const restored=parseProject(JSON.stringify(p));const node=sceneManifest(restored).pages[0].nodes.find(n=>n.instanceId===card.id)!;assert.equal(node.layout.widthPx,280);assert.equal(node.parentId,b.id);
 assert.match(layoutStyle(card,page.blocks),/width:280px/);
});
test('commands reject cyclic moves, unknown peers, and malformed dimensions without mutation',()=>{
 const page=pointerLabPage(),[root,a,b,card]=page.blocks;
 for(const command of [{type:'move',id:root.id,parentId:a.id},{type:'move',id:card.id,parentId:b.id,beforeId:a.id},{type:'move',id:card.id,parentId:b.id,x:Infinity}] as const){const before=JSON.stringify(page);assert.equal(applyEditorCommand(page.blocks,command),false);assert.equal(JSON.stringify(page),before);}
 for(const widthPx of [0,63,2001,2.5,'280px'])assert.equal(validLayout({widthPx}),false);
});
