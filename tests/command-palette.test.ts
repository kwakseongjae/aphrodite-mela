import {test} from 'node:test';
import assert from 'node:assert/strict';
import {commandTable,filterCommands,commandPaletteHtml,stateLine,normalizeQuery,scoreCommand} from '../src/editor/command-palette';

const ctx={hasSelection:true,canUndo:true,canRedo:false,approved:false,viewport:'desktop' as const};

test('the palette lists every addable kind plus navigation/design/review/file commands, never Approve',()=>{
  const cmds=commandTable(ctx);
  assert.ok(cmds.some(c=>c.action==='add'&&c.data?.kind==='hero'));
  assert.ok(cmds.some(c=>c.action==='add'&&c.data?.kind==='button'));
  assert.ok(!cmds.some(c=>c.action==='add'&&c.data?.kind?.startsWith('moa')));
  for(const a of ['autofill','systems','theme-review','component-explorer','export','preview','agent','undo','redo','move-up','move-down'])assert.ok(cmds.some(c=>c.action===a),a);
  assert.ok(!cmds.some(c=>c.action==='approve'));
  const noSel=commandTable({...ctx,hasSelection:false});
  assert.ok(!noSel.some(c=>c.action==='delete'));
});

test('filtering matches English, Korean and action ids',()=>{
  const cmds=commandTable(ctx);
  assert.ok(filterCommands(cmds,'hero','en').some(c=>c.action==='add'&&c.data?.kind==='hero'));
  assert.ok(filterCommands(cmds,'디자인 시스템','ko').some(c=>c.action==='systems'));
  assert.ok(filterCommands(cmds,'theme-review','en').some(c=>c.action==='theme-review'));
  assert.equal(filterCommands(cmds,'zzzz-none','en').length,0);
});

test('palette html carries real data-action hooks, grouped, escaped, with shortcuts',()=>{
  const html=commandPaletteHtml(commandTable(ctx),'','ko');
  assert.match(html,/id="command-search"/);assert.match(html,/role="listbox"/);
  assert.match(html,/data-palette data-action="add" data-kind="hero"/);
  assert.match(html,/<span class="ui-menu-key">⌘Z<\/span>/);assert.match(html,/컴포넌트 추가/);
  const empty=commandPaletteHtml(commandTable(ctx),'<script>','en');
  assert.doesNotMatch(empty,/<script>/);assert.match(empty,/No matching commands/);
});

test('state line summarises page, selection, system, approval, viewport and save state',()=>{
  const en=stateLine({page:'Home',blocks:7,selectedKind:'hero',selectedName:'Editorial hero',system:'Atelier',approved:false,viewport:'mobile',saved:true,language:'en'});
  assert.match(en,/Page Home/);assert.match(en,/7 components/);assert.match(en,/Selected Editorial hero/);assert.match(en,/Draft/);assert.match(en,/Mobile 390px/);assert.match(en,/Saved/);
  const ko=stateLine({page:'홈',blocks:0,system:'Toss inspired',approved:true,viewport:'desktop',saved:false,language:'ko'});
  assert.match(ko,/선택 없음/);assert.match(ko,/승인됨/);assert.match(ko,/저장 안 됨/);
  assert.doesNotMatch(stateLine({page:'<b>',blocks:1,system:'x',approved:false,viewport:'desktop',saved:true,language:'en'}),/<b>/);
});

test('groups are ordered so the long add-component list comes last',()=>{
  const html=commandPaletteHtml(commandTable(ctx),'','en');
  const idx=(label:string)=>html.indexOf(`<span class="ui-menu-label">${label}</span>`);
  assert.ok(idx('Navigate')<idx('Design'));assert.ok(idx('Design')<idx('Review'));assert.ok(idx('Review')<idx('Edit'));assert.ok(idx('File')<idx('Add component'));
});

test('ranked search normalises spaces, ranks starts-with first, and appends related',()=>{
  const cmds=commandTable(ctx);
  assert.equal(normalizeQuery('디자인 시스템'),'디자인시스템');
  assert.equal(normalizeQuery('Get Vibe'),'getvibe');
  assert.equal(filterCommands(cmds,'디자인시스템','ko')[0].action,'systems');
  const design=filterCommands(cmds,'디자인','ko');
  assert.equal(design[0].action,'systems');
  const explorer=design.findIndex(c=>c.action==='component-explorer');
  assert.ok(explorer>0);
  assert.ok(design.some(c=>c.related&&c.group==='design'));
  assert.ok(scoreCommand(design[0],'디자인','ko')>scoreCommand(cmds.find(c=>c.action==='component-explorer')!,'디자인','ko'));
  assert.equal(filterCommands(cmds,'getvibe','en')[0].action,'autofill');
  assert.ok(!filterCommands(cmds,'xo','en').some(c=>c.action==='export'));
  assert.equal(scoreCommand(cmds.find(c=>c.action==='export')!,'xo','en'),0);
  assert.deepEqual(filterCommands(cmds,'','en'),cmds);
  assert.deepEqual(filterCommands(cmds,'  ','ko'),cmds);
  const html=commandPaletteHtml(cmds,'디자인','ko');
  assert.equal((html.match(/class="palette-group palette-related"/g)??[]).length,1);
  assert.match(html,/<li class="palette-group palette-related"><span class="ui-menu-label">관련 항목<\/span><\/li>/);
  assert.match(html,/data-related="true"/);
  assert.ok(html.indexOf('data-action="systems"')<html.indexOf('palette-related'));
  assert.ok(html.indexOf('palette-related')<html.indexOf('data-related="true"'));
});

test('the palette lists other frames as navigate entries and skips the active one',()=>{
  const list=commandTable({hasSelection:false,canUndo:false,canRedo:false,approved:false,viewport:'desktop',pages:[{id:'a',name:'Home',active:true},{id:'b',name:'Checkout',active:false}]});
  const frames=list.filter(c=>c.id.startsWith('frame-'));
  assert.equal(frames.length,1);
  assert.deepEqual(frames[0].data,{id:'b',nav:'fit'});
  assert.match(frames[0].ko,/Checkout/);
  assert.ok(list.some(c=>c.action==='panels-all'));
});

/* 0.3-L5 fix 1 #8: a theme is found by its own words, and the names Home had before it was called a board still find it (an agent's palette command used them). */
test('each theme is found first by its own words, and Home by its old names too',()=>{
  const table=commandTable({hasSelection:false,canUndo:false,canRedo:false,approved:false,viewport:'desktop'});
  for(const [query,scheme] of [['dark','dark'],['light','light'],['match the system','system'],['어둡게','dark'],['밝게','light'],['다크','dark'],['라이트','light'],['시스템 설정','system']] as const)
    for(const language of ['en','ko'] as const)assert.equal(filterCommands(table,query,language)[0]?.data?.scheme,scheme,query+' in '+language);
  for(const [query,language] of [['All projects (home)','en'],['All projects','en'],['프로젝트 목록(홈)','ko'],['프로젝트 목록','ko']] as const)
    assert.equal(filterCommands(table,query,language)[0]?.action,'home',query);
});

/* 0.3-L5 fix 2 (#8, #19): a theme's own word runs that theme on Enter, even beside a frame whose name holds the same word; the list keeps the rank it was found in. */
test('"dark" and "light" run their themes first even beside a frame named with the word',()=>{
  const table=commandTable({hasSelection:false,canUndo:false,canRedo:false,approved:false,viewport:'desktop',pages:[{id:'d',name:'Dark mockup',active:false},{id:'l',name:'Light study',active:false}]});
  for(const [query,scheme] of [['dark','dark'],['light','light'],['어둡게','dark'],['밝게','light']] as const)for(const language of ['en','ko'] as const){
    assert.equal(filterCommands(table,query,language)[0]?.data?.scheme,scheme,query+' in '+language);
    const first=/<button[^>]*data-palette[^>]*>/.exec(commandPaletteHtml(table,query,language))![0];
    assert.match(first,new RegExp('data-action="hub-theme" data-scheme="'+scheme+'"'),'Enter runs the first row: '+query+' in '+language);
  }
  assert.ok(filterCommands(table,'dark','en').some(c=>c.id.startsWith('frame-')),'the frame is still found');
  assert.match(/<button[^>]*data-palette[^>]*>/.exec(commandPaletteHtml(table,'','en'))![0],/data-action="home"/,'with nothing typed the groups keep their order');
});
