import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBlock, initialProject, type Page, type Project} from '../src/model';
import {resolveProposal} from '../src/agent/proposals';

/** A row of proposals under a page, as an older app put them on a board. */
function placeProposals(project:Project,fromPageId:string,candidates:{page:Page;label:string}[],kind:'reference-direction'|'agent'|'vibe'):string[]{
  project.space??={frames:{}};
  return candidates.map(({page,label},i)=>{
    const made={...structuredClone(page),proposal:{fromPageId,label,kind}};
    project.pages.push(made);project.space!.frames[made.id]={x:i*1600,y:1400,preset:'desktop'};
    return made.id;
  });
}

function extraPage(id:string,name:string,title='Extra'):Page{
  const block=makeBlock('hero',true);
  block.title=title;
  return {id,name,blocks:[block]};
}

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
  assert.equal(project.pages.filter(p=>p.proposal?.fromPageId===sourceId).length,0);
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
