import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {transformSync} from 'esbuild';
import ts from 'typescript';
import {commandById,personRefusal} from '../../src/agent/commands.mjs';
import {heldRow,isViewOnly} from '../../src/workspace/view-only';
import {word} from '../../src/ui/words';
import {begin,end,newHistory} from '../../src/ledger/session';
import {placeNewFrames,revealStarter} from '../../src/editor/starter';
import {ensureSpace} from '../../src/editor/space';
import {refusal,sourceFor} from '../../src/agent/dispatch';
import {currentPage,type Project} from '../../src/model';
import {humanOnlyBlocked,isDoorAction} from '../../src/agent/authority';
import {sectionOnly} from '../../src/editor/command-palette';
import {hasSectionPage} from '../../src/editor/starter';

const main=ts.createSourceFile('main.ts',readFileSync(new URL('../../src/main.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
export const noop=()=>{};

/** Run the editor's actual functions and event registrations with just the screen surfaces the test exercises. */
export function editorCalls(starts:string[],screen:Record<string,unknown>){
  // No bring-in holds the screen unless a test says one does (src/main.ts bringInHolds).
  if(!('bringInHolds' in screen))screen.bringInHolds=()=>false;
  const code=starts.map(start=>{
    const found=main.statements.filter(s=>s.getText(main).startsWith(start));
    if(found.length!==1)throw new Error(`Expected one editor statement starting with ${start}, found ${found.length}`);
    return found[0].getText(main);
  }).join('\n');
  runInNewContext(transformSync(code,{loader:'ts'}).code,screen);
}

export function editorBoard(project:Project){
  const policy={screen:'editor',project,commandById,heldRow,isViewOnly,store:{getItem:()=>null},word,uiLanguage:'en',toast:noop};
  editorCalls(['function boardLocked(','function heldBack(','function viewOnlyNow('],policy);
  ensureSpace(project);
  return {edits:newHistory(project),begin,end,placeNewFrames,ensureSpace,revealStarter,refusal,sourceFor,
    persist:noop,countConnectedChange:noop,...policy as typeof policy & {heldBack:Function;viewOnlyNow:Function},changeReceipt:noop,saveTyping:noop,render:noop,app:{},rerenderPreservingScroll:noop,saves:{saved:true}};
}

/** Dependencies shared by the editor action dispatcher before it reaches the chosen control. */
export function editorActions(project:Project){
  return {...editorBoard(project),currentPage,personRefusal,humanOnlyBlocked,isDoorAction,sectionOnly,hasSectionPage,
    selected:'',leaving:0,closePops:noop,dismissMenus:noop,sameBoard:()=>()=>true,updates:{handle:noop},archive:{handle:noop},pickFile:noop};
}
