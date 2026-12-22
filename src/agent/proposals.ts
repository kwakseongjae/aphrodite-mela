import {pagesLeftRefusal, proposalSource, type Page, type Project} from '../model';

/* Pages older boards hold as proposals for another page (a reference's three directions, say). Nothing makes them on screen now; a person still settles the ones there are. */
function dropPage(project:Project,id:string):void{
  project.pages=project.pages.filter(p=>p.id!==id);
  if(project.space)delete project.space.frames[id];
}

/** The proposals made from a page, never the page itself (0.3-N1c fix 3): what removes them leaves their source. */
function proposalsOf(project:Project,fromPageId:string):Page[]{
  return project.pages.filter(p=>p.id!==fromPageId&&p.proposal?.fromPageId===fromPageId);
}

/**
 * Settles one proposal and says what it did: replaced its source, kept as a page of its own, or, when its source page is
 * gone, made a page of its own whichever was asked (there is nothing left to replace); undefined when it is no proposal.
 * What pagesLeftRefusal refuses is answered with its reason, and nothing is changed.
 */
export function resolveProposal(project:Project,chosenPageId:string,mode:'replace'|'keep'):'replaced'|'kept'|'source-gone'|'no-page'|'no-plain-page'|undefined{
  const chosen=project.pages.find(p=>p.id===chosenPageId);
  const proposal=chosen?.proposal;
  if(!chosen||!proposal)return undefined;
  const source=proposalSource(project.pages,chosen);
  // What was not chosen stays as it was: without a source there is no set of directions left to choose among (0.3-N1c fix 1).
  if(!source){delete chosen.proposal;return 'source-gone';}
  const dropped=proposalsOf(project,source.id).filter(p=>mode==='replace'||p!==chosen);
  const refused=pagesLeftRefusal(project.pages,project.pages.filter(p=>!dropped.includes(p)));
  if(refused)return refused;
  if(mode==='replace'){
    source.blocks=structuredClone(chosen.blocks);
    // A page is sections or html (src/free-page.ts): the chosen page's content replaces the source's whole, whichever each is.
    for(const key of ['kind','html','media'] as const){if(chosen[key]===undefined)delete source[key];else (source as Record<string,unknown>)[key]=structuredClone(chosen[key]);}
    for(const page of dropped)dropPage(project,page.id);
    project.activePageId=source.id;
    return 'replaced';
  }
  const label=proposal.label;
  delete chosen.proposal;
  chosen.name=`${source.name} · ${label}`;
  for(const page of dropped)dropPage(project,page.id);
  if(!project.pages.some(p=>p.id===project.activePageId))project.activePageId=source.id;
  return 'kept';
}
