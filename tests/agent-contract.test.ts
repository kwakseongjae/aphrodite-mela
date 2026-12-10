import {test} from 'node:test';
import assert from 'node:assert/strict';
import {designContract,designTokens,componentVocabulary,componentKinds,describeImage,MAX_BLOCKS,closedCanvas,closedRender} from '../src/agent/contract';
import {initialProject,makeBlock,type Project} from '../src/model';

function project():Project{
  const p=initialProject();
  p.name='빛공방';p.brief='따뜻하고 편집적인 조명 브랜드';
  p.pages[0].blocks=[makeBlock('hero',true),makeBlock('features',true)];
  p.pages[0].blocks[0].image='local:0123456789abcdef';
  return p;
}

test('the contract names pages, frames and components in design words',()=>{
  const p=project();
  const c=designContract(p,p.pages[0].blocks[1].id) as Record<string,any>;
  assert.equal(c.schema,'aphrodite.contract/1');
  assert.equal(c.project.name,'빛공방');
  assert.equal(c.project.page_count,1);
  assert.equal(c.system.id,p.system.id);
  assert.equal(c.active_page_id,p.activePageId,'contract names the open page id alongside selection');
  assert.deepEqual(c.selection,{block_id:p.pages[0].blocks[1].id,kind:'features',page_id:p.pages[0].id});
  const second={id:'other-page',name:'Other',blocks:[]};
  p.pages.push(second);
  const filtered=designContract(p,p.pages[0].blocks[1].id,{pageId:second.id}) as Record<string,any>;
  assert.equal(filtered.active_page_id,p.activePageId,'active_page_id stays present even when filtered to another page');
  assert.equal(filtered.selection.block_id,p.pages[0].blocks[1].id);
  const page=c.pages[0];
  assert.equal(page.page_id,p.pages[0].id);
  assert.equal(page.active,true);
  assert.equal(page.block_count,2);
  assert.equal(page.blocks[0].kind,'hero');
  assert.equal(page.blocks[0].image,'local:0123456789abcdef','a local reference passes through as-is');
  assert.ok(page.frame.preset,'the frame carries its preset and width');
});

test('nothing is selected is said plainly rather than guessed at',()=>{
  const p=project();
  assert.equal((designContract(p,'') as Record<string,any>).selection,null);
  assert.equal((designContract(p,'no-such-block') as Record<string,any>).selection,null);
});

test('concise leaves body text out and detailed puts it back',()=>{
  const p=project();
  p.pages[0].blocks[0].text='A long paragraph about light.';
  const concise=(designContract(p,'') as Record<string,any>).pages[0].blocks[0];
  assert.equal(concise.text,undefined);
  assert.equal(concise.text_length,29);
  const detailed=(designContract(p,'',{format:'detailed'}) as Record<string,any>).pages[0].blocks[0];
  assert.equal(detailed.text,'A long paragraph about light.');
});

test('an inline image is described, never carried',()=>{
  assert.equal(describeImage(''),'');
  assert.equal(describeImage('local:0123456789abcdef'),'local:0123456789abcdef');
  assert.equal(describeImage('/assets/lighting-hero.png'),'/assets/lighting-hero.png');
  const inline=describeImage(`data:image/png;base64,${'A'.repeat(4000)}`);
  assert.match(inline,/^inline:image\/png:\d+$/);
  const p=project();
  p.pages[0].blocks[0].image=`data:image/jpeg;base64,${'A'.repeat(200_000)}`;
  const c=JSON.stringify(designContract(p,''));
  assert.ok(c.length<4_000,`the contract stayed small (${c.length} chars)`);
  assert.match(c,/inline:image\/jpeg:/);
});

test('a big project comes back trimmed with a way to ask for less',()=>{
  const p=project();
  for(let i=0;i<12;i++)p.pages.push({id:`page-${i}`,name:`Page ${i}`,blocks:[makeBlock('cta')]});
  const c=designContract(p,'') as Record<string,any>;
  assert.equal(c.pages.length,8);
  assert.equal(c.truncated,true);
  assert.match(c.hint,/page_id/);
  const one=designContract(p,'',{pageId:'page-3'}) as Record<string,any>;
  assert.equal(one.pages.length,1);
  assert.equal(one.pages[0].page_id,'page-3');
  assert.equal(one.truncated,undefined);
});

test('too many components on one page are trimmed and flagged',()=>{
  const p=project();
  p.pages[0].blocks=Array.from({length:MAX_BLOCKS+5},()=>makeBlock('cta'));
  const c=designContract(p,'') as Record<string,any>;
  assert.equal(c.pages[0].blocks.length,MAX_BLOCKS);
  assert.equal(c.pages[0].block_count,MAX_BLOCKS+5);
  assert.equal(c.pages[0].blocks_truncated,true);
  assert.equal(c.truncated,true);
});

test('asking for a page that is not there says which ones are and answers 404',()=>{
  const p=project();
  const c=designContract(p,'',{pageId:'nope'}) as Record<string,any>;
  assert.equal(c.status,404,'missing page in contract returns 404');
  assert.match(c.error,/no page "nope"/);
  assert.match(c.error,new RegExp(p.pages[0].id));
});

test('tokens come back with the variable names the page is painted with',()=>{
  const p=project();
  const css='--brand:#344e41;--on-brand:#fff;--paper:#faf8f3;--ink:#292d27;--radius:2px;--heading:Georgia,serif;--body:system-ui';
  const t=designTokens(p,css) as Record<string,any>;
  assert.equal(t.schema,'aphrodite.tokens/1');
  assert.equal(t.tokens['--brand'],'#344e41');
  assert.equal(t.tokens['--radius'],'2px');
  assert.equal(t.css,css);
  assert.match(t.usage,/var\(--brand\)/,'it says to use the names, not the values');
  assert.ok(t.fonts.heading.length>0);
});

test('the component vocabulary lists every kind with its variants and providers',()=>{
  const v=componentVocabulary() as Record<string,any>;
  assert.equal(v.schema,'aphrodite.components/1');
  const hero=v.components.find((c:any)=>c.component_kind==='hero');
  assert.ok(hero,'hero is in the catalogue');
  assert.ok(hero.variants.includes('stacked'));
  assert.ok(hero.name&&hero.description&&hero.group);
  assert.deepEqual(componentKinds().slice(0,3),['frame','navigation','hero']);
  assert.ok(componentKinds().length>10);
});

test('home does not hand over the project that happens to be in memory',()=>{
  const p=project();
  const closed=closedCanvas(p);
  assert.equal(closed.screen,'home');
  assert.equal(closed.visible,false);
  assert.equal((closed as {last_project?:unknown}).last_project,undefined,'unallowed caller on Home gets no last_project');
  assert.equal((closed as {pages?:unknown}).pages,undefined);
  const allowed=closedCanvas(p,true);
  assert.equal(allowed.last_project?.name,'빛공방');
  const picture=closedRender();
  assert.equal(picture.visible,false);
  assert.equal((picture as {png?:unknown}).png,undefined);
  assert.match(picture.error,/Home/);
});

test('designContract reports the page on screen for Page View and hidden starter boards',async()=>{
  const {newBoard}=await import('../src/editor/starter');
  const p=project();
  const second={id:'page-2',name:'Second',blocks:[makeBlock('cta',true)]};
  p.pages.push(second);
  const bgBlock=p.pages[0].blocks[0].id;

  // Viewing page-2 on its own reports page-2 as active_page_id, marks only page-2 active, and clears selection.
  const viewed=designContract(p,bgBlock,{pageViewId:second.id} as Record<string,unknown>) as Record<string,any>;
  assert.equal(viewed.active_page_id,second.id);
  assert.equal(viewed.selection,null,'nothing is selectable while viewing a page on its own');
  assert.equal(viewed.pages.find((x:any)=>x.page_id===p.pages[0].id).active,false);
  assert.equal(viewed.pages.find((x:any)=>x.page_id===second.id).active,true);

  // Hidden starter board: activePageId still points at hidden starter while an HTML page is shown on screen.
  const fresh=newBoard('Fresh');
  const starterId=fresh.activePageId;
  const htmlPage={id:'html-1',name:'Briefing',blocks:[],kind:'html' as const,html:'<p>Hello</p>'};
  fresh.pages.push(htmlPage);
  const shown=designContract(fresh,'') as Record<string,any>;
  assert.equal(shown.active_page_id,htmlPage.id,'hidden starter defers active_page_id to shownPage');
  assert.equal(shown.pages.find((x:any)=>x.page_id===starterId).active,false);
  assert.equal(shown.pages.find((x:any)=>x.page_id===htmlPage.id).active,true);
  assert.equal(shown.selection,null);

  // Opening the hidden starter itself in Page View reports the starter as active_page_id.
  const starterViewed=designContract(fresh,'',{pageViewId:starterId} as Record<string,unknown>) as Record<string,any>;
  assert.equal(starterViewed.active_page_id,starterId);
  assert.equal(starterViewed.selection,null);
});
