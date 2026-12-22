import test from 'node:test';
import assert from 'node:assert/strict';
import {FRAME_GAP, frameWidth} from '../src/editor/space';
import {makeBlock, initialProject, type Page, type Project} from '../src/model';
import {designContract} from '../src/agent/contract';
import {
  PROPOSAL_ROW_OFFSET,
  discardProposals,
  placeProposals,
  proposalBadgeHtml,
  proposalsOf,
  resolveProposal,
} from '../src/agent/proposals';

function extraPage(id:string,name:string,title='Extra'):Page{
  const block=makeBlock('hero',true);
  block.title=title;
  return {id,name,blocks:[block]};
}

test('placeProposals stacks a row below the source with the same preset and spacing',()=>{
  const project=initialProject();
  const sourceId=project.pages[0].id;
  project.space={frames:{
    [sourceId]:{x:80,y:40,preset:'tablet'},
    leftover:{x:9,y:9,preset:'desktop'},
  }};
  project.pages.push({id:'about-page',name:'About',blocks:[]});
  const a=extraPage('prop-a','A','Alpha');
  const b=extraPage('prop-b','B','Beta');
  const ids=placeProposals(project,sourceId,[{page:a,label:'Split'},{page:b,label:'Stacked'}],'reference-direction');
  assert.deepEqual(ids,['prop-a','prop-b']);
  assert.equal(project.pages.length,4);
  const src=project.space!.frames[sourceId];
  const step=frameWidth(src)+FRAME_GAP;
  assert.deepEqual(project.space!.frames['prop-a'],{x:80,y:40+PROPOSAL_ROW_OFFSET,preset:'tablet'});
  assert.deepEqual(project.space!.frames['prop-b'],{x:80+step,y:40+PROPOSAL_ROW_OFFSET,preset:'tablet'});
  assert.equal(PROPOSAL_ROW_OFFSET,1400);
  assert.deepEqual(project.space!.frames[sourceId],{x:80,y:40,preset:'tablet'});
  assert.deepEqual(project.space!.frames.leftover,{x:9,y:9,preset:'desktop'},'must not tidy or drop unrelated frames');
  assert.equal(project.space!.frames['about-page'],undefined,'must not invent frames for other pages');
  const open=proposalsOf(project,sourceId);
  assert.equal(open.length,2);
  assert.deepEqual(open[0].proposal,{fromPageId:sourceId,label:'Split',kind:'reference-direction'});
  assert.deepEqual(open[1].proposal,{fromPageId:sourceId,label:'Stacked',kind:'reference-direction'});
  a.name='mutated';
  assert.equal(project.pages.find(p=>p.id==='prop-a')!.name,'A');
});

test('placeProposals treats a missing source frame as desktop at the origin',()=>{
  const project=initialProject();
  const sourceId=project.pages[0].id;
  const ids=placeProposals(project,sourceId,[{page:extraPage('p1','One'),label:'Vibe A'}],'vibe');
  assert.deepEqual(ids,['p1']);
  assert.deepEqual(project.space!.frames.p1,{x:0,y:PROPOSAL_ROW_OFFSET,preset:'desktop'});
});

test('placeProposals copies custom width and throws at the 30-page cap',()=>{
  const project=initialProject();
  const sourceId=project.pages[0].id;
  project.space={frames:{[sourceId]:{x:10,y:20,preset:'custom',width:800}}};
  placeProposals(project,sourceId,[{page:extraPage('wide','Wide'),label:'Wide'}],'agent');
  assert.deepEqual(project.space!.frames.wide,{x:10,y:20+PROPOSAL_ROW_OFFSET,preset:'custom',width:800});

  const capped=initialProject();
  for(let i=0;i<29;i++)capped.pages.push({id:`fill-${i}`,name:`Fill ${i}`,blocks:[]});
  assert.equal(capped.pages.length,30);
  const before=capped.pages.length;
  assert.throws(()=>placeProposals(capped,capped.pages[0].id,[{page:extraPage('over','Over'),label:'Nope'}],'agent'),{message:'Page limit'});
  assert.equal(capped.pages.length,before);

  const almost=initialProject();
  for(let i=0;i<28;i++)almost.pages.push({id:`n-${i}`,name:`N ${i}`,blocks:[]});
  assert.equal(almost.pages.length,29);
  assert.throws(()=>placeProposals(almost,almost.pages[0].id,[{page:extraPage('a','A'),label:'A'},{page:extraPage('b','B'),label:'B'}],'agent'),{message:'Page limit'});
  placeProposals(almost,almost.pages[0].id,[{page:extraPage('ok','Ok'),label:'Ok'}],'agent');
  assert.equal(almost.pages.length,30);
});

test('resolveProposal replace copies blocks, drops siblings and their frames, and selects the source',()=>{
  const project=initialProject();
  const source=project.pages[0];
  const sourceId=source.id;
  const originalTitle=source.blocks[0].title;
  project.pages.push({id:'about-page',name:'About',blocks:[]});
  project.space={frames:{[sourceId]:{x:0,y:0,preset:'desktop'}}};
  placeProposals(project,sourceId,[
    {page:extraPage('pick','Pick','Chosen hero'),label:'Direction A'},
    {page:extraPage('skip','Skip','Other hero'),label:'Direction B'},
  ],'reference-direction');
  project.activePageId='skip';
  resolveProposal(project,'pick','replace');
  assert.equal(project.activePageId,sourceId);
  assert.equal(project.pages.find(p=>p.id===sourceId)!.blocks[0].title,'Chosen hero');
  assert.notEqual(originalTitle,'Chosen hero');
  assert.equal(project.pages.some(p=>p.id==='pick'||p.id==='skip'),false);
  assert.equal(project.space!.frames.pick,undefined);
  assert.equal(project.space!.frames.skip,undefined);
  assert.ok(project.space!.frames[sourceId]);
  assert.equal(project.pages.some(p=>p.id==='about-page'),true);
  assert.equal(proposalsOf(project,sourceId).length,0);
});

test('resolveProposal keep promotes the chosen page and repairs activePageId when a sibling was current',()=>{
  const project=initialProject();
  const sourceId=project.pages[0].id;
  const sourceName=project.pages[0].name;
  placeProposals(project,sourceId,[
    {page:extraPage('keep-me','Keep me','Keep'),label:'Quiet'},
    {page:extraPage('drop-me','Drop me','Drop'),label:'Loud'},
  ],'agent');
  project.activePageId='drop-me';
  resolveProposal(project,'keep-me','keep');
  const kept=project.pages.find(p=>p.id==='keep-me')!;
  assert.equal(kept.proposal,undefined);
  assert.equal(kept.name,`${sourceName} · Quiet`);
  assert.equal(project.pages.some(p=>p.id==='drop-me'),false);
  assert.equal(project.space!.frames['drop-me'],undefined);
  assert.ok(project.space!.frames['keep-me']);
  assert.equal(project.activePageId,sourceId);

  const again=initialProject();
  const from=again.pages[0].id;
  placeProposals(again,from,[{page:extraPage('stay','Stay','S'),label:'Mine'}],'vibe');
  again.activePageId='stay';
  resolveProposal(again,'stay','keep');
  assert.equal(again.activePageId,'stay');
  assert.equal(again.pages.find(p=>p.id==='stay')!.name,`${again.pages[0].name} · Mine`);
});

/* 0.3-N1c fix 1 (ruling 3): a proposal whose source page is gone cannot replace anything. Keep as page and Use this both make
   it a page of its own, and say so; what was not chosen stays as it was. */
test('resolveProposal says what it did, and a proposal whose source page is gone becomes a page of its own either way',()=>{
  const withSource=initialProject();
  const from=withSource.pages[0].id;
  placeProposals(withSource,from,[{page:extraPage('a1','A1','A'),label:'One'},{page:extraPage('a2','A2','B'),label:'Two'}],'agent');
  assert.equal(resolveProposal(structuredClone(withSource),'a1','replace'),'replaced');
  assert.equal(resolveProposal(structuredClone(withSource),'a1','keep'),'kept');
  assert.equal(resolveProposal(structuredClone(withSource),from,'keep'),undefined,'not a proposal: nothing done, and it says nothing was');
  for(const mode of ['replace','keep'] as const){
    const project=structuredClone(withSource);
    project.pages=project.pages.filter(p=>p.id!==from);
    project.activePageId='a2';
    const before=structuredClone(project);
    assert.equal(resolveProposal(project,'a1',mode),'source-gone',mode);
    const chosen=project.pages.find(p=>p.id==='a1')!;
    assert.equal(chosen.proposal,undefined,`${mode}: a page of its own`);
    assert.equal(chosen.name,'A1',`${mode}: its name stays`);
    assert.deepEqual(chosen.blocks,before.pages.find(p=>p.id==='a1')!.blocks);
    assert.deepEqual(project.pages.find(p=>p.id==='a2'),before.pages.find(p=>p.id==='a2'),`${mode}: the one not chosen stays as it was`);
    assert.equal(project.activePageId,'a2');
  }
});

/* 0.3-N1c fix 3: a page that is a proposal of itself (a received board can hold one) counts as one whose source is gone, and
   neither control takes the source out with the proposals made from it. */
function ownSource(...rest:('page'|'proposal')[]):Project{
  const project=initialProject(),s=project.pages[0];
  s.id='s';s.proposal={fromPageId:'s',label:'Own',kind:'agent'};project.activePageId='s';
  for(const kind of rest)project.pages.push(kind==='page'?extraPage('t','T'):{...extraPage('q','Q','From q'),proposal:{fromPageId:'s',label:'Option',kind:'agent'}});
  return project;
}
test('a proposal of itself is settled as one whose source is gone, and the source always stays',()=>{
  for(const mode of ['replace','keep'] as const){
    for(const rest of [[],['page'],['proposal']] as ('page'|'proposal')[][]){
      const project=ownSource(...rest),ids=project.pages.map(p=>p.id),at=`${mode} on S of [${ids}]`;
      assert.equal(resolveProposal(project,'s',mode),'source-gone',at);
      assert.deepEqual(project.pages.map(p=>p.id),ids,`${at}: every page stays`);
      assert.equal(project.pages[0].proposal,undefined,`${at}: a page of its own`);
      assert.equal(project.activePageId,'s',at);
    }
    const project=ownSource('proposal');
    assert.equal(resolveProposal(project,'q',mode),mode==='replace'?'replaced':'kept',`${mode} on q of [s,q]`);
    assert.deepEqual(project.pages.map(p=>p.id),mode==='replace'?['s']:['s','q'],`${mode} on q: the source stays`);
    assert.equal(project.activePageId,'s');
    if(mode==='replace')assert.equal(project.pages[0].blocks[0].title,'From q');
  }
});

test('the contract says the source of a proposal of itself is gone',()=>{
  const pages=(designContract(ownSource('proposal'),'') as {pages:{page_id:string;proposal?:unknown}[]}).pages;
  assert.deepEqual(pages.find(p=>p.page_id==='s')?.proposal,{label:'Own',kind:'agent',from_page_id:null,from_page_gone:true});
  assert.deepEqual(pages.find(p=>p.page_id==='q')?.proposal,{label:'Option',kind:'agent',from_page_id:'s'});
});

test('discardProposals keeps the source, and opens a page that is on the board',()=>{
  const own=ownSource('proposal');
  assert.equal(discardProposals(own,'s'),1);
  assert.deepEqual(own.pages.map(p=>p.id),['s'],'the source is not one of its own proposals');
  const gone=ownSource('page','proposal');
  gone.pages.shift();gone.activePageId='q';
  assert.equal(discardProposals(gone,'s'),1);
  assert.deepEqual([gone.pages.map(p=>p.id),gone.activePageId],[['t'],'t'],'the source is gone: a page that is there opens');
});

test('discardProposals never leaves a board without a page (0.3-N1c fix 2)',()=>{
  const project=initialProject();
  const from=project.pages[0].id;
  placeProposals(project,from,[{page:extraPage('o1','O1','A'),label:'One'}],'agent');
  project.pages=project.pages.filter(p=>p.id!==from);
  project.activePageId='o1';
  assert.equal(discardProposals(project,from),0);
  assert.deepEqual(project.pages.map(p=>p.id),['o1']);
});

test('discardProposals removes every proposal of a source and repairs activePageId',()=>{
  const project=initialProject();
  const sourceId=project.pages[0].id;
  project.pages.push({id:'about-page',name:'About',blocks:[]});
  placeProposals(project,sourceId,[
    {page:extraPage('d1','D1'),label:'One'},
    {page:extraPage('d2','D2'),label:'Two'},
  ],'agent');
  project.activePageId='d2';
  assert.equal(discardProposals(project,sourceId),2);
  assert.equal(project.pages.some(p=>p.proposal),false);
  assert.equal(project.space!.frames.d1,undefined);
  assert.equal(project.space!.frames.d2,undefined);
  assert.equal(project.activePageId,sourceId);
  assert.equal(project.pages.some(p=>p.id==='about-page'),true);
  assert.equal(discardProposals(project,sourceId),0);
});

test('proposalBadgeHtml is empty for normal pages and escapes proposal labels',()=>{
  const project=initialProject();
  assert.equal(proposalBadgeHtml(project.pages[0],'en'),'');
  assert.equal(proposalBadgeHtml(project.pages[0],'ko'),'');
  const page=extraPage('badge','Badge');
  page.proposal={fromPageId:project.pages[0].id,label:'<script>x</script> & "y"',kind:'agent'};
  const ko=proposalBadgeHtml(page,'ko');
  const en=proposalBadgeHtml(page,'en');
  assert.equal(ko,`<span class="frame-proposal" data-proposal-kind="agent">제안 · &lt;script&gt;x&lt;/script&gt; &amp; &quot;y&quot;</span>`);
  assert.equal(en,`<span class="frame-proposal" data-proposal-kind="agent">Proposal · &lt;script&gt;x&lt;/script&gt; &amp; &quot;y&quot;</span>`);
  assert.doesNotMatch(ko,/<script>/);
  assert.doesNotMatch(en,/<script>/);
});

/* 0.3-P1: a page is sections or html. Choosing a proposal to replace its source takes the proposal's
   content whole, so an html page replaced by a section proposal becomes a section page, and the other
   way round — never an html page that also has sections, which no saved project may hold. */
test('replacing a page with a proposal takes its content whole, html or sections',async()=>{
  const {parseProject}=await import('../src/model');
  const project=initialProject();
  project.pages.push({id:'free-1',name:'Briefing',blocks:[],kind:'html',html:'<p>Briefing</p>'});
  placeProposals(project,'free-1',[{page:extraPage('prop-a','A','Alpha'),label:'Sections'}],'reference-direction');
  resolveProposal(project,'prop-a','replace');
  const replaced=project.pages.find(p=>p.id==='free-1')!;
  assert.deepEqual([replaced.kind,replaced.html,replaced.blocks.length],[undefined,undefined,1]);
  assert.doesNotThrow(()=>parseProject(JSON.stringify(project)));
  const back=initialProject(),source=back.pages[0].id;
  placeProposals(back,source,[{page:{id:'prop-h',name:'H',blocks:[],kind:'html',html:'<p>Html</p>'},label:'Html'}],'agent');
  resolveProposal(back,'prop-h','replace');
  const page=back.pages.find(p=>p.id===source)!;
  assert.deepEqual([page.kind,page.html,page.blocks.length],['html','<p>Html</p>',0]);
  assert.doesNotThrow(()=>parseProject(JSON.stringify(back)));
});
