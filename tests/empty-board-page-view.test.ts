import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newBoard,visiblePages} from '../src/editor/starter';
import {nothingToSee} from '../src/editor/dock';
import {clusterRightHtml} from '../src/editor/frame';
import {personAt} from '../src/agent/dispatch';
import {editorActions,editorCalls} from './support/editor-calls';

// 0.3-L5 fix 1: a board that shows no page has nothing to see on its own; that view must not open the hidden page a new board starts with.
test('the button for one page is off on an empty board and says why in one sentence',()=>{
  for(const language of ['en','ko'] as const){
    const base={language,panelOpen:true,boardName:'Board',saveBadge:'',viewOnly:false,marks:'',zoom:100,sections:true,empty:false,emptyWhy:'',view:'chat' as const,panelPin:false,cardPin:false};
    const off=clusterRightHtml({...base,empty:true,emptyWhy:nothingToSee(language==='ko')}),on=clusterRightHtml(base);
    const button=(html:string)=>/<button[^>]*data-action="page-view"[^>]*>/.exec(html)![0];
    // 0.3-N4: the reason is the tooltip's, so the button stays where the pointer can reach it, and says it is off.
    assert.match(button(off),/ aria-disabled="true"/);
    assert.ok(button(off).includes(`data-why="${nothingToSee(language==='ko')}"`));
    assert.doesNotMatch(button(on),/disabled/);
    assert.match(nothingToSee(language==='ko'),/^[^.]+[.]$/,'one sentence');
  }
});

test('asking for one page on a board with no shown page tells the person why and opens nothing',async()=>{
  for(const uiLanguage of ['en','ko'] as const){
    const project=newBoard('Empty');assert.equal(visiblePages(project).length,0);
    const toasts:string[]=[],opened:string[]=[];
    const screen={...editorActions(project),uiLanguage,visiblePages,nothingToSee,toast:(m:string)=>toasts.push(m),openPageView:(id:string)=>opened.push(id)};
    editorCalls(['async function action('],screen);
    await (screen as typeof screen & {action:Function}).action({dataset:{action:'page-view'}},personAt({isTrusted:true}),true);
    assert.deepEqual(toasts,[nothingToSee(uiLanguage==='ko')]);
    assert.deepEqual(opened,[]);
  }
});

test('the board hands that button whether it shows a page, and the reason in the chosen language',async()=>{
  const {readFileSync}=await import('node:fs');
  const main=readFileSync(new URL('../src/main.ts',import.meta.url),'utf8');
  assert.ok(main.includes("empty:!shown.length,emptyWhy:nothingToSee(uiLanguage==='ko')"));
});
