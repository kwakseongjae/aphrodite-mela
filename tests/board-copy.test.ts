import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject} from '../src/model';
import {upsertProject,duplicateProject,type Library} from '../src/workspace/library';
import {homeCopy} from '../src/workspace/home-copy';
import {bringIn} from '../src/workspace/bring-in';
import {personAt} from '../src/agent/dispatch';
import {editorActions,editorCalls,noop} from './support/editor-calls';

/* 0.3-SF: a board's own pictures are kept in a folder with its id (src-tauri/src/image_library.rs), so a duplicate, a board with a new id, is given its own. */
const OWN='0123456789abcdef',SPARE='1123456789abcdef',SHARED='2123456789abcdef';
/** The image library as Rust keeps it: a lookup asks the board's own folder, then the shared one. */
function library(own:string,{refuse}:{refuse?:string}={}){
  const folders=new Map<string,Map<string,string>>([['global',new Map([[SHARED,'shared bytes']])],[own,new Map([[OWN,'own bytes'],[SPARE,'spare bytes']])]]);
  const find=(id:string,project?:string)=>[project??'','global'].map(f=>folders.get(f)?.get(id)).find(b=>b!==undefined);
  const invoke=async(cmd:string,a:{id:string;project?:string;name:string;base64:string})=>{
    if(cmd==='image_library_list')return {dir:'/pictures',images:[...new Set([a.project!,'global'])].flatMap(scope=>[...folders.get(scope)??[]].map(([id])=>({id,scope,name:`photo-${id}.png`,mime:'image/png'})))};
    if(cmd==='image_library_read'){const base64=find(a.id,a.project);if(base64===undefined)throw `no image ${a.id} in the library`;return {id:a.id,mime:'image/png',base64};}
    if(cmd==='image_library_import'){const id=[OWN,SPARE,SHARED].find(i=>find(i,own)===a.base64)!;if(id===refuse)throw 'the disk is full';folders.set(a.project!,(folders.get(a.project!)??new Map()).set(id,a.base64));return {id};}
    throw Error(cmd);
  };
  return {folders,find,invoke};
}
async function duplicate(options:{refuse?:string}={}){
  const first=initialProject();first.pages[0].blocks[1].image=`local:${OWN}`;first.reference=`local:${SHARED}`;
  const pictures=library(first.id,options),said:string[]=[];
  const screen={...editorActions(first),screen:'home',uiLanguage:'en',ui:(en:string)=>en,nativeDesktop:true,invoke:pictures.invoke,bringIn,SAVE_LIMIT:5_000,homeCopy,upsertProject,duplicateProject,
    library:upsertProject({version:1,entries:[]},first) as Library,workspaces:{activeId:'default'},saveLibrary:(next:Library|(()=>Library))=>{screen.library=typeof next==='function'?next():next;},
    bounded:(p:Promise<unknown>)=>p,hubRefresh:noop,document:{querySelector:()=>null},CSS:{escape:(s:string)=>s},toast:(m:string)=>said.push(m),notice:(m:string)=>said.push(m)};
  editorCalls(['async function action(','async function copyOwnPictures('],screen);
  await (screen as typeof screen&{action:Function}).action({dataset:{action:'hub-duplicate',id:first.id},matches:()=>false},personAt({isTrusted:true}),true);
  const copy=screen.library.entries.find(e=>e.project.id!==first.id)!.project;
  return {first,copy,pictures,said};
}

test('a duplicated board keeps every picture of its own, and the shared ones stay shared',async()=>{
  const {first,copy,pictures,said}=await duplicate();
  assert.equal(copy.pages[0].blocks[1].image,`local:${OWN}`);
  assert.equal(pictures.find(OWN,copy.id),'own bytes','the picture on its page');
  assert.equal(pictures.find(SPARE,copy.id),'spare bytes','and one kept with the board and not placed yet');
  assert.deepEqual([...pictures.folders.get(copy.id)!.keys()].sort(),[OWN,SPARE],'a shared picture is found where it is, not copied');
  assert.equal(pictures.find(OWN,first.id),'own bytes','the first board keeps its own');
  assert.equal(said.length,1);assert.doesNotMatch(said[0],/could not/);
});

test('a picture that could not be copied is said',async()=>{
  const {copy,pictures,said}=await duplicate({refuse:OWN});
  assert.equal(pictures.find(OWN,copy.id),undefined);assert.equal(pictures.find(SPARE,copy.id),'spare bytes');
  assert.match(said.join(),/1 picture\(s\) of its own could not be copied/);
});
