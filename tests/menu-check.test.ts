import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {frameMenus,popRowsHtml} from '../src/editor/frame';
import {themeRows} from '../src/editor/help-menu';
import {menuSelectHtml} from '../src/design/menu-select';
import {workspaceSwitcherHtml} from '../src/workspace/workspace-ui';
import {defaultBook} from '../src/workspace/workspaces';
import {commandTable,commandPaletteHtml} from '../src/editor/command-palette';

/** Each row that can mark a current choice, and whether it is the current one. */
const rows=(html:string,match:RegExp)=>[...html.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)].map(m=>m[0]).filter(r=>match.test(r));
/** 0.3-N5 (owner 12/02): a current choice is a green check at the row's right edge; every row of the group keeps that room, so its words never move. */
function checksAtTheEnd(html:string,match:RegExp,label:string,isOn=(r:string)=>/aria-checked="true"/.test(r)){
  const found=rows(html,match);assert.ok(found.length>=2,label+': the rows');
  for(const r of found){
    assert.match(r,/^<button[^>]*class="[^"]*\bui-checkable\b/,label+': every row keeps the room');
    const on=isOn(r);
    const marks=r.match(/ui-check-mark/g)?.length??0;
    if(on){assert.equal(marks,1,label+': the current row has one check');assert.match(r,/ui-check-mark[^>]*><\/i>(?:<span class="ui-keys"[\s\S]*?<\/span>)?<\/button>$/,label+': the check is the row\'s last mark');}
    else assert.equal(marks,0,label+': no check on the others');
  }
  assert.equal(found.filter(r=>/ui-check-mark/.test(r)).length,1,label+': one current choice');
}

test('every menu that marks a current choice puts one green check at the row\'s right edge',()=>{
  for(const language of ['en','ko'] as const){
    checksAtTheEnd(themeRows('dark',language),/data-action="hub-theme"/,'theme rows');
    checksAtTheEnd(menuSelectHtml([{value:'desktop',label:'Desktop',selected:true,disabled:false},{value:'tablet',label:'Tablet',selected:false,disabled:false}],{disabled:false,label:'Width'}),/menuitemradio/,'a list of choices');
    const book=defaultBook(language);
    checksAtTheEnd(workspaceSwitcherHtml({...book,workspaces:[...book.workspaces,{...book.workspaces[0],id:'second',name:'Second'}]},{},language),/data-action="ws-switch"/,'workspaces');
    const palette=(query:string)=>commandPaletteHtml(commandTable({hasSelection:false,canUndo:false,canRedo:false,viewport:'desktop',theme:'dark',tool:'select'}),query,language);
    checksAtTheEnd(palette('hub-theme'),/data-action="hub-theme"/,'quick actions theme',r=>/data-scheme="dark"/.test(r));
    checksAtTheEnd(palette('dock-'),/data-action="dock-(select|hand)"/,'quick actions tool',r=>/data-action="dock-select"/.test(r));
  }
});

test('the board menu\'s 보기 전용 keeps its lock in front and its check at the end',()=>{
  for(const viewOnly of [true,false]){
    const board=frameMenus({language:'ko',panelOpen:true,viewOnly,media:false,theme:'system'},'').board;
    const row=rows(board,/data-action="view-only"/)[0];
    assert.match(row,new RegExp(`role="menuitemcheckbox" aria-checked="${viewOnly}"`));
    assert.match(row,/^<button[^>]*class="[^"]*\bui-checkable\b[^>]*><i data-lucide="lock-keyhole"/,'the lock leads, like its neighbours\' icons');
    assert.equal((row.match(/ui-check-mark/g)??[]).length,viewOnly?1:0);
    assert.doesNotMatch(row,/ui-menu-check/,'no empty slot in front');
  }
  assert.doesNotMatch(popRowsHtml([{check:false,name:'lock.name'}],'en'),/ui-menu-check/);
});

test('the card menu says from the start why its page cannot be deleted, to a screen reader too',()=>{
  const row=(state:{onlyPage?:boolean;onlyPlainPage?:boolean})=>rows(frameMenus({language:'en',panelOpen:true,viewOnly:false,media:false,theme:'system',...state},'')['card-more'],/data-action="delete-page"/)[0];
  for(const [state,why] of [[{onlyPage:true},'This is the only page on the board.'],[{onlyPage:true,onlyPlainPage:true},'This is the only page on the board that is not a proposal.']] as const)
    assert.ok(row(state).includes(` aria-disabled="true" data-why="${why}" aria-description="${why}"`),why);
  assert.doesNotMatch(row({}),/aria-disabled|data-why|aria-description/);
});

test('one rule draws the check: 16px, the strong stroke, the success colour, with room kept at the right',()=>{
  const css=readFileSync('src/ui/components.css','utf8');
  const rule=(sel:string)=>css.match(new RegExp('(?:^|\\n)'+sel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+' \\{([^}]*)\\}'))?.[1]??'';
  assert.match(rule('.ui-checkable'),/position: relative;[\s\S]*padding-right: /);
  const mark=rule('.ui-checkable > .ui-check-mark');
  for(const want of ['position: absolute','width: var(--ui-icon-16)','height: var(--ui-icon-16)','color: var(--ui-ok-text)','stroke-width: var(--ui-icon-stroke-strong)'])assert.ok(mark.includes(want),want);
});
