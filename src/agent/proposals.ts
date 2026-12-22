import type {Project} from '../model';

/* Pages older boards hold as proposals for another page (a reference's three directions, say). Nothing makes them on screen now; a person still settles the ones there are. */
function dropPage(project:Project,id:string):void{
  project.pages=project.pages.filter(p=>p.id!==id);
  if(project.space)delete project.space.frames[id];
}

export function resolveProposal(project:Project,chosenPageId:string,mode:'replace'|'keep'):void{
  const chosen=project.pages.find(p=>p.id===chosenPageId);
  const proposal=chosen?.proposal;
  if(!chosen||!proposal)return;
  const source=project.pages.find(p=>p.id===proposal.fromPageId);
  if(!source)return;
  const siblings=project.pages.filter(p=>p.proposal?.fromPageId===proposal.fromPageId);
  if(mode==='replace'){
    source.blocks=structuredClone(chosen.blocks);
    // A page is sections or html (src/free-page.ts): the chosen page's content replaces the source's whole, whichever each is.
    for(const key of ['kind','html','media'] as const){if(chosen[key]===undefined)delete source[key];else (source as Record<string,unknown>)[key]=structuredClone(chosen[key]);}
    for(const page of siblings)dropPage(project,page.id);
    project.activePageId=source.id;
    return;
  }
  const label=proposal.label;
  delete chosen.proposal;
  chosen.name=`${source.name} · ${label}`;
  for(const page of siblings)if(page.id!==chosen.id)dropPage(project,page.id);
  if(!project.pages.some(p=>p.id===project.activePageId))project.activePageId=source.id;
}
