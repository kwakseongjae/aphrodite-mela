import {test} from 'node:test';
import assert from 'node:assert/strict';
import {commandTable,filterCommands,commandPaletteHtml,stateLine,normalizeQuery,scoreCommand,quickKey} from '../src/editor/command-palette';
import {controlText} from '../src/i18n';
import {word,words} from '../src/ui/words';

const ctx={hasSelection:true,canUndo:true,canRedo:false,viewport:'desktop' as const};

test('the palette lists board, view, export and help rows, makes nothing from sections, and never approves',()=>{
  const cmds=commandTable(ctx);
  for(const a of ['new-frame','export','page-view','undo','redo','move-up','move-down'])assert.ok(cmds.some(c=>c.action===a),a);
  for(const gone of ['add','autofill','systems','theme-review','component-explorer','brief','agent','approve'])assert.ok(!cmds.some(c=>c.action===gone),gone);
  const noSel=commandTable({...ctx,hasSelection:false});
  assert.ok(!noSel.some(c=>c.action==='move-up'));
});

test('filtering matches English, Korean and action ids',()=>{
  const cmds=commandTable(ctx);
  assert.ok(filterCommands(cmds,'shortcuts','en').some(c=>c.action==='shortcuts'));
  assert.ok(filterCommands(cmds,'내보내기','ko').some(c=>c.action==='export'));
  assert.ok(filterCommands(cmds,'zoom-fit','en').some(c=>c.action==='zoom-fit'));
  assert.equal(filterCommands(cmds,'zzzz-none','en').length,0);
});

test('palette html carries real data-action hooks, grouped, escaped, with shortcuts',()=>{
  const html=commandPaletteHtml(commandTable(ctx),'','ko');
  assert.match(html,/id="command-search"/);assert.match(html,/role="listbox"/);
  assert.match(html,/data-palette data-action="new-frame"/);
  assert.match(html,/<span class="ui-keys"><kbd class="ui-kbd">⌘<\/kbd><kbd class="ui-kbd">Z<\/kbd><\/span>/,'one cap per key');assert.match(html,/data-action="export"[^>]*>(?:(?!<\/button>)[\s\S])*?<span class="ui-quick-name">내보내기<\/span>/);
  const empty=commandPaletteHtml(commandTable(ctx),'<script>','en');
  assert.doesNotMatch(empty,/<script>/);assert.match(empty,/Quick actions found nothing for “&lt;script&gt;”/);
});

test('state line summarises page, selection, system, viewport and save state',()=>{
  const en=stateLine({page:'Home',blocks:7,selectedKind:'hero',selectedName:'Editorial hero',system:'Atelier',viewport:'mobile',saved:true,language:'en'});
  assert.match(en,/Page Home/);assert.match(en,/7 blocks/);assert.match(en,/Selected Editorial hero/);assert.doesNotMatch(en,/Draft|Approved/);assert.match(en,/Mobile 390px/);assert.match(en,/Saved/);
  const ko=stateLine({page:'홈',blocks:0,system:'Toss inspired',viewport:'desktop',saved:false,language:'ko'});
  assert.match(ko,/0 블록/);assert.match(ko,/고른 것 없음/);assert.doesNotMatch(ko,/승인|초안/);assert.match(ko,/저장 안 됨/);
  // 0.3-N7c fix 1: a page picked by its name tag is what is selected, in both languages.
  const pageKo=stateLine({page:'홈',blocks:3,selectedPage:'홈',system:'x',viewport:'desktop',saved:true,language:'ko'});
  assert.match(pageKo,/고른 페이지 홈/);assert.doesNotMatch(pageKo,/고른 것 없음/);
  assert.match(stateLine({page:'Home',blocks:3,selectedPage:'Home',system:'x',viewport:'desktop',saved:true,language:'en'}),/Selected page Home/);
  assert.doesNotMatch(stateLine({page:'<b>',blocks:1,system:'x',viewport:'desktop',saved:true,language:'en'}),/<b>/);
});

test('groups come in the decided order',()=>{
  const html=commandPaletteHtml(commandTable(ctx),'','en');
  const idx=(label:string)=>html.indexOf(`<p class="ui-quick-label" aria-hidden="true">${label}</p>`);
  const order=['Board and pages','View','Activity and agents','Export and share','Settings and help'].map(idx);
  assert.ok(order.every(i=>i>=0),'every group is shown');
  assert.deepEqual([...order].sort((a,b)=>a-b),order);
});

test('ranked search normalises spaces, ranks starts-with first, and lists only what it found',()=>{
  const cmds=commandTable(ctx);
  assert.equal(normalizeQuery('전체 보기'),'전체보기');
  assert.equal(normalizeQuery('Zoom to-fit'),'zoomtofit');
  assert.equal(filterCommands(cmds,'전체보기','ko')[0].action,'zoom-fit');
  const page=filterCommands(cmds,'페이지','ko');
  assert.equal(scoreCommand(page[0],'페이지','ko')>=4,true,'a row named or found by exactly the word comes first');
  assert.ok(page.every(c=>scoreCommand(c,'페이지','ko')>0),'nothing unrelated is appended');
  assert.ok(!filterCommands(cmds,'xo','en').some(c=>c.action==='export'));
  assert.equal(scoreCommand(cmds.find(c=>c.action==='export')!,'xo','en'),0);
  assert.deepEqual(filterCommands(cmds,'','en'),cmds);
  assert.deepEqual(filterCommands(cmds,'  ','ko'),cmds);
  const html=commandPaletteHtml(cmds,'페이지','ko');
  assert.doesNotMatch(html,/ui-quick-label/,'typing shows ranked rows without group heads');
});

test('the palette lists other frames as navigate entries and skips the active one',()=>{
  const list=commandTable({hasSelection:false,canUndo:false,canRedo:false,viewport:'desktop',pages:[{id:'a',name:'Home',active:true},{id:'b',name:'Checkout',active:false}]});
  const frames=list.filter(c=>c.id.startsWith('frame-'));
  assert.equal(frames.length,1);
  assert.deepEqual(frames[0].data,{id:'b',nav:'fit'});
  assert.match(frames[0].ko,/Checkout/);
  assert.ok(list.some(c=>c.action==='panels-all'));
});

/* 0.3-L5 fix 1 #8: a theme is found by its own words, and the names Home had before it was called a board still find it (an agent's palette command used them). */
test('each theme is found first by its own words, and Home by its old names too',()=>{
  const table=commandTable({hasSelection:false,canUndo:false,canRedo:false,viewport:'desktop'});
  for(const [query,scheme] of [['dark','dark'],['light','light'],['match the system','system'],['어둡게','dark'],['밝게','light'],['다크','dark'],['라이트','light'],['시스템 설정','system']] as const)
    for(const language of ['en','ko'] as const)assert.equal(filterCommands(table,query,language)[0]?.data?.scheme,scheme,query+' in '+language);
  for(const [query,language] of [['All projects (home)','en'],['All projects','en'],['프로젝트 목록(홈)','ko'],['프로젝트 목록','ko']] as const)
    assert.equal(filterCommands(table,query,language)[0]?.action,'home',query);
});

/* 0.3-L5 fix 2 (#8, #19): a theme's own word runs that theme on Enter, even beside a frame whose name holds the same word; the list keeps the rank it was found in. */
test('"dark" and "light" run their themes first even beside a frame named with the word',()=>{
  const table=commandTable({hasSelection:false,canUndo:false,canRedo:false,viewport:'desktop',pages:[{id:'d',name:'Dark mockup',active:false},{id:'l',name:'Light study',active:false}]});
  for(const [query,scheme] of [['dark','dark'],['light','light'],['어둡게','dark'],['밝게','light']] as const)for(const language of ['en','ko'] as const){
    assert.equal(filterCommands(table,query,language)[0]?.data?.scheme,scheme,query+' in '+language);
    const first=/<button[^>]*data-palette[^>]*>/.exec(commandPaletteHtml(table,query,language))![0];
    assert.match(first,new RegExp('data-action="hub-theme" data-scheme="'+scheme+'"'),'Enter runs the first row: '+query+' in '+language);
  }
  assert.ok(filterCommands(table,'dark','en').some(c=>c.id.startsWith('frame-')),'the frame is still found');
  assert.match(/<button[^>]*data-palette[^>]*>/.exec(commandPaletteHtml(table,'','en'))![0],/data-action="new-frame"/,'with nothing typed and nothing recent, the groups keep their order');
});

/* 0.3-N4: 빠른 실행 replaces the 명령 dialog (owner 11/30: "명령이 뭐지 싶어"; name decided 15:30). */
const both=['en','ko'] as const;
test('the window is named 빠른 실행 and nowhere says 명령 or Commands; the field is its header',()=>{
  for(const language of both)for(const query of ['','frame','zzzz']){
    const html=commandPaletteHtml(commandTable({...ctx,pages:[{id:'a',name:'Home',active:true}]}),query,language);
    const read=html.replace(/<[^>]*>/g,' ')+' '+[...html.matchAll(/(?:aria-label|placeholder)="([^"]*)"/g)].map(m=>m[1]).join(' ');
    assert.doesNotMatch(read,/명령|[Cc]ommands?\b/,language+' '+query);
    assert.match(html,/^<div class="ui-quick-head">/,'the field comes first');
    assert.match(html,language==='ko'?/aria-label="빠른 실행"/:/aria-label="Quick actions"/);
    assert.match(html,language==='ko'?/placeholder="무엇을 실행할까요\? 기능이나 페이지 이름을 적어 보세요\."/:/placeholder="What do you want to do\? Type an action or a page name\."/);
  }
});
test('each row has its icon, its name and one cap per key',()=>{
  const html=commandPaletteHtml(commandTable({...ctx,canRedo:true}),'redo','en');
  const first=/<button[^>]*data-palette[^>]*>[\s\S]*?<\/button>/.exec(html)![0];
  assert.match(first,/data-lucide="redo-2"/);assert.match(first,/<span class="ui-quick-name">Redo<\/span>/);
  assert.match(first,/<kbd class="ui-kbd">⇧<\/kbd><kbd class="ui-kbd">⌘<\/kbd><kbd class="ui-kbd">Z<\/kbd>/);
  for(const c of commandTable(ctx))assert.ok(c.icon,c.id+' has an icon');
});
test('recent rows come first on an empty window, newest first, at most three, and not while typing',()=>{
  const table=commandTable(ctx);
  const recent=[quickKey('export'),quickKey('hub-theme',{scheme:'dark'}),quickKey('zoom-fit'),quickKey('page-view')];
  const html=commandPaletteHtml(table,'','ko',recent);
  assert.ok(html.indexOf('>최근<')>=0&&html.indexOf('>최근<')<html.indexOf('>보드와 페이지<'));
  const head=html.slice(html.indexOf('>최근<'),html.indexOf('>보드와 페이지<'));
  assert.deepEqual([...head.matchAll(/data-action="([\w-]+)"/g)].map(m=>m[1]),['export','hub-theme','zoom-fit']);
  assert.doesNotMatch(commandPaletteHtml(table,'',  'ko',[]),/>최근</,'no recent heading with nothing recent');
  assert.doesNotMatch(commandPaletteHtml(table,'exp','ko',recent),/>최근</);
  assert.equal(quickKey('hub-theme',{action:'hub-theme',palette:'',scheme:'dark'}),quickKey('hub-theme',{scheme:'dark'}),'a press carries the same key as its row');
});
test('the current theme carries a check, and only it',()=>{
  const html=commandPaletteHtml(commandTable({...ctx,theme:'dark'}),'theme','en');
  const rows=[...html.matchAll(/<button[^>]*data-scheme="(\w+)"[^>]*>[\s\S]*?<\/button>/g)].map(m=>m[1]+':'+/ui-quick-check/.test(m[0]));
  assert.deepEqual(rows.sort(),['dark:true','light:false','system:false']);
});
test('a row that cannot run now is greyed with its reason, never lit, and comes after the ones that can',()=>{
  const table=commandTable({...ctx,canUndo:false,canRedo:false,pages:[]});
  const html=commandPaletteHtml(table,'','en');
  const undo=/<button[^>]*data-action="undo"[^>]*>[\s\S]*?<\/button>/.exec(html)![0];
  assert.match(undo,/aria-disabled="true"/);assert.match(undo,/There is nothing to undo yet\./);assert.doesNotMatch(undo,/is-active/);
  for(const action of ['duplicate-page','page-view'])assert.match(buttonFor(html,action),/aria-disabled="true"/,action);
  for(const action of ['download-page-html','zoom-frame'])assert.match(buttonFor(commandPaletteHtml(table,action,'en'),action),/aria-disabled="true"/,action);
  assert.equal((html.match(/is-active/g)??[]).length,1,'one row is lit');
  assert.match(/<button[^>]*is-active[^>]*>/.exec(html)![0],/data-action="new-frame"/);
  const found=filterCommands(table,'re','en');
  assert.ok(found.some(c=>!!c.off)&&found.some(c=>!c.off));
  assert.ok(found.findIndex(c=>c.off)>found.findIndex(c=>!c.off));
  assert.ok(found.slice(found.findIndex(c=>!!c.off)).every(c=>!!c.off),'greyed rows last');
});
test('nothing found says so in a sentence, in both languages',()=>{
  assert.match(commandPaletteHtml(commandTable(ctx),'회전','ko'),/빠른 실행에서 “회전”에 맞는 것을 찾지 못했어요\./);
  assert.match(commandPaletteHtml(commandTable(ctx),'quokka','en'),/Quick actions found nothing for “quokka”\./);
});

test('each row has one short name; an explanation is a quiet second line, never brackets in the name',()=>{
  for(const language of both){
    const table=commandTable({...ctx,canUndo:true,canRedo:true,pages:[{id:'a',name:'Home',active:true}]});
    for(const c of table)if(!c.id.startsWith('frame-'))assert.doesNotMatch(language==='ko'?c.ko:c.en,/[()]/,c.id+' in '+language);
    assert.match(buttonFor(commandPaletteHtml(table,'hand','en'),'dock-hand'),/<span class="ui-quick-sub">/);
  }
});
test('the header holds the icon, the field and the esc cap, and nothing between the field and esc',()=>{
  const head=/<div class="ui-quick-head">([\s\S]*?)<\/div>/.exec(commandPaletteHtml(commandTable(ctx),'','ko'))![1];
  assert.match(head,/^<i data-lucide="search"[^>]*><\/i><input [^>]*id="command-search"[^>]*><span class="ui-keys"><kbd class="ui-kbd">esc<\/kbd><\/span>$/);
});

test('the Archive is found first by typing and waits out of the first view',()=>{
  const row='data-action="tab" data-tab="archive"',table=commandTable(ctx);
  for(const language of both){
    assert.ok(!commandPaletteHtml(table,'',language).includes(row),'the Archive is not in the first view');
    for(const query of ['Archive','아카이브'])assert.match(commandPaletteHtml(table,query,language),new RegExp(`^(?:(?!data-palette).)*data-palette ${row}`,'s'),`${query} finds it first in ${language}`);
  }
  assert.ok(commandPaletteHtml(table,'','ko',['tab tab=archive']).includes('data-tab="archive"'),'one just run is among the recent ones');
});
test('the Archive has one name in Korean, 아카이브, on its tab, its row and everywhere else',()=>{
  assert.equal(controlText('Archive','ko'),'아카이브');assert.equal(controlText('Archive','en'),'Archive');
  assert.equal(word('qa.archive','ko'),'아카이브 열기');
  for(const [key,w] of Object.entries(words))assert.doesNotMatch(w.ko,/Archive/,key);
});

function buttonFor(html:string,action:string){
  const row=html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g)?.find(b=>b.includes('data-action="'+action+'"'));
  assert.ok(row,action+' is rendered');return row;
}

test('빠른 실행 opens on at most twelve rows on any board, the recent ones among them and none said twice, and typing finds the rest',()=>{
  const pages=Array.from({length:30},(_,i)=>({id:'p'+i,name:'Page '+i,active:i===0}));
  const contexts=[{},{pages:[]},{pages},{pages,section:true,hasSelection:true},{pages,viewOnly:true,media:true}];
  const recents=[[],[quickKey('export')],[quickKey('hub-theme',{scheme:'dark'}),quickKey('zoom-100'),quickKey('page',{id:'p3',nav:'fit'})]];
  for(const extra of contexts)for(const recent of recents){
    const table=commandTable({...ctx,...extra}),html=commandPaletteHtml(table,'','ko',recent);
    const rows=[...html.matchAll(/<button[^>]*data-palette data-action="([^"]+)"([^>]*)>/g)].map(m=>m[1]+m[2].replace(/.*?( data-[\w-]+="[^"]*")?$/,'$1'));
    assert.ok(rows.length<=12&&rows.length>=10,rows.length+' rows');
    assert.equal(new Set(rows).size,rows.length,'none twice: '+rows);
  }
  const table=commandTable({...ctx,pages});
  for(const [query,action] of [['Page 17','page'],['확대','zoom-in'],['어둡게','hub-theme'],['보기 전용','view-only'],['백업','save-project'],['코드','card-tab'],['언어','language-settings']])
    assert.ok(filterCommands(table,query,'ko').some(c=>c.action===action),query+' finds '+action);
});
