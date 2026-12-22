import {test} from 'node:test';
import assert from 'node:assert/strict';
import {esc} from '../src/html';
import {helpItems,homeHelpItems,helpMenuHtml,type HelpItem} from '../src/editor/help-menu';

const entries=helpItems.filter((item):item is HelpItem=>item!=='separator');

test('help items keep the slimmed order with two separators and nine rows with theme',()=>{
  assert.deepEqual(helpItems.map(item=>item==='separator'?'separator':item.id),[
    'commands','shortcuts','separator','brand-kit','release-notes','report-issue','separator','language-settings',
  ]);
  assert.equal(entries.length,6);
  assert.equal(helpItems.filter(item=>item==='separator').length,2);
  const withTheme=helpMenuHtml('ko',helpItems,'help-menu','system');
  assert.equal((withTheme.match(/class="ui-menu-item/g)??[]).length,9);
});

test('helpMenuHtml renders separators, action buttons, blank-target links, ⌘K once, and ⌘/ once',()=>{
  const html=helpMenuHtml('en');
  assert.match(html,/<div class="help-menu ui-menu" role="menu">/);
  assert.equal((html.match(/class="help-sep ui-menu-sep"/g)??[]).length,2);
  for(const item of entries){
    if(item.action)assert.match(html,new RegExp(`<button type="button" role="menuitem" class="ui-menu-item" data-action="${item.action}"`));
    if(item.href){
      assert.match(html,new RegExp(`<a role="menuitem" class="ui-menu-item" href="${item.href.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}" target="_blank" rel="noopener"`));
      assert.match(html,/target="_blank"/);
      assert.match(html,/rel="noopener"/);
    }
    assert.ok(html.includes(esc(item.en)));
  }
  assert.equal((html.match(/⌘K/g)??[]).length,1);
  assert.equal((html.match(/⌘\//g)??[]).length,1);
  assert.match(html,/<span class="ui-menu-key">⌘K<\/span>/);
  assert.match(html,/<span class="ui-menu-key">⌘\/<\/span>/);
  assert.doesNotMatch(html,/⌘K \//);
});

test('Korean labels differ from English',()=>{
  const en=helpMenuHtml('en');
  const ko=helpMenuHtml('ko');
  assert.notEqual(en,ko);
  for(const item of entries){
    assert.notEqual(item.en,item.ko);
    assert.ok(en.includes(esc(item.en)));
    assert.ok(ko.includes(esc(item.ko)));
    assert.ok(!ko.includes(esc(item.en)));
  }
});

test('an injected quote or angle bracket in a label cannot break out',()=>{
  const hostile:HelpItem={id:'x',action:'y',en:'Click "here" <img src=x onerror=alert(1)>',ko:'<b>깨짐</b>',keys:'<"&'};
  const html=helpMenuHtml('en',[hostile]);
  assert.doesNotMatch(html,/<img\b/);
  assert.doesNotMatch(html,/<b>/);
  assert.ok(html.includes(esc(hostile.en)));
  assert.ok(html.includes(esc(hostile.keys!)));
  const ko=helpMenuHtml('ko',[hostile,'separator',{id:'z',href:'https://example.test/"onclick=1',en:'a',ko:'b'}]);
  assert.doesNotMatch(ko,/<b>/);
  assert.ok(ko.includes(esc(hostile.ko)));
  assert.doesNotMatch(ko,/href="[^"]*"onclick=/);
  assert.match(ko,/href="https:\/\/example\.test\/&quot;onclick=1"/);
});

test('the home menu has only the three rows that work from home and no shortcuts or taste row',()=>{
  const ids=homeHelpItems.map(item=>item==='separator'?'separator':item.id);
  assert.deepEqual(ids,['brand-kit','release-notes','report-issue'],'three rows and no dangling separators');
  const html=helpMenuHtml('ko',homeHelpItems,'folio-menu');
  assert.match(html,/<div class="folio-menu ui-menu"/,'a caller can name its own menu, and it is still the system menu');
  assert.doesNotMatch(html,/data-action="commands"/);
  assert.doesNotMatch(html,/data-action="shortcuts"/);
  assert.doesNotMatch(html,/data-action="taste"/);
});

test('the editor menu carries commands and shortcuts and omits removed or moved rows',()=>{
  const ids=helpItems.map(item=>item==='separator'?'separator':item.id);
  assert.ok(ids.includes('commands'));
  assert.ok(ids.includes('shortcuts'));
  for(const gone of ['tour-start','agent','agent-connect','taste'])assert.ok(!ids.includes(gone),`${gone} is out of the help menu`);
  assert.match(helpMenuHtml('en'),/<div class="help-menu ui-menu"/,'and keeps its own chrome by default');
});
