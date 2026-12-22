import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dockGroups,dockShortcut,dockTools} from '../src/editor/dock';
import {railHtml,frameMenus,clusterRightHtml,type FrameState} from '../src/editor/frame';

const base:FrameState={language:'en' as const,panelOpen:true,boardName:'Board',saveBadge:'',viewOnly:false,marks:'',zoom:100,sections:true,empty:false,emptyWhy:'',view:'chat' as const,panelPin:false,cardPin:false};
const menuState={language:'en' as const,panelOpen:true,viewOnly:false,media:false,theme:'system'};

test('the rail holds the tools that add, each opening its menu, then 빠른 실행, and a separate "…"; no mode switch (0.3-N4: the Dev view is the card\'s 코드 tab)',()=>{
  for(const language of ['en','ko'] as const){
    const html=railHtml({...base,language});
    assert.deepEqual([...html.matchAll(/data-pop="([^"]+)"/g)].map(m=>m[1]),['rail-new','rail-file','rail-block','rail-more']);
    assert.match(html,/class="ui-rail-pill"[\s\S]*data-action="commands"[\s\S]*<\/div><button[^>]*class="ui-rail-btn ui-rail-more"/,'"…" sits outside the pill');
    assert.doesNotMatch(html,/개발|모드|[Mm]ode\b|data-action="editor-mode"/);
    for(const m of html.matchAll(/<button[^>]*>/g))assert.match(m[0],/aria-label="[^"]+" data-tip="[^"]+"/,'an icon-only control says its name');
    // 0.3-N5: icons only; the tooltip names the tool and the round background shows the open menu.
    assert.equal([...html.matchAll(/<button[^>]*class="ui-rail-btn[^"]*"[^>]*>([\s\S]*?)<\/button>/g)].every(m=>(m[1].match(/data-lucide=/g)??[]).length===1),true,'one icon in each rail button');
    assert.doesNotMatch(html,/ui-rail-opt|arrow-down-right/,'no corner arrow');
  }
});

test('every rail menu runs the tools the dock ran, with their single keys, and the zoom menu every zoom with its keys',()=>{
  const menus=frameMenus(menuState,'');
  assert.match(menus['rail-new'],/data-action="new-frame"[\s\S]*>F</);
  for(const preset of ['desktop','tablet','mobile'])assert.match(menus['rail-new'],new RegExp(`data-action="new-frame-preset" data-preset="${preset}"`));
  for(const [action,key] of [['component-explorer','A'],['reference','R'],['autofill','G']])assert.match(menus['rail-block'],new RegExp(`data-action="${action}"[^>]*>[\\s\\S]*?${key}<`),action);
  assert.match(menus['rail-more'],/data-action="preview"/);
  assert.match(menus['rail-more'],/data-sub="theme"/);
  for(const action of ['zoom-in','zoom-out','zoom-100','zoom-fit','zoom-frame'])assert.match(menus.zoom,new RegExp(`data-action="${action}"`));
  assert.match(clusterRightHtml(base),/data-pop="zoom"[^>]*>100%</);
});

test('single-letter shortcuts map to tools; digits and unknown keys map to null',()=>{
  assert.equal(dockShortcut('v')?.tool?.id,'select');assert.equal(dockShortcut('H')?.tool?.id,'hand');
  assert.equal(dockShortcut('A')?.tool?.id,'add');assert.equal(dockShortcut('f')?.tool?.id,'frame');
  assert.equal(dockShortcut('r')?.tool?.id,'reference');assert.equal(dockShortcut('g')?.tool?.id,'vibe');
  assert.equal(dockShortcut('p')?.tool?.id,'preview');
  for(const key of ['1','2','3'])assert.equal(dockShortcut(key),null,'keys 1 and 2 no longer switch a mode');
  assert.equal(dockShortcut('z'),null);
  assert.deepEqual(dockTools.map(t=>t.id),dockGroups.flatMap(g=>g.items.map(i=>i.id)));
  assert.deepEqual(dockTools.map(t=>t.id),['select','hand','add','frame','reference','vibe','preview']);
});

test('the dock\'s tools carry no words of their own: nothing draws them (0.3-N7c fix 1)',async()=>{
  const {dockTools}=await import('../src/editor/dock');
  for(const tool of dockTools)assert.ok(!('en' in tool)&&!('ko' in tool),tool.id);
});
