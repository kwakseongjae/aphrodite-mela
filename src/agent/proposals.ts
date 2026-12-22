import {esc} from '../html';
import {pagesLeftRefusal, proposalSource, type Page, type PageProposal, type Project} from '../model';
import {FRAME_GAP, frameWidth, type FrameLayout} from '../editor/space';
import {firstShown} from '../editor/starter';

export const PROPOSAL_ROW_OFFSET=1400;

function sourceLayout(project:Project,fromPageId:string):FrameLayout{
  return project.space?.frames[fromPageId]??{x:0,y:0,preset:'desktop'};
}

function dropPage(project:Project,id:string):void{
  project.pages=project.pages.filter(p=>p.id!==id);
  if(project.space)delete project.space.frames[id];
}

/** Appends cloned candidate pages as a row under the source frame. Mutates `project`. */
export function placeProposals(project:Project,fromPageId:string,candidates:{page:Page;label:string}[],kind:PageProposal['kind']):string[]{
  if(project.pages.length+candidates.length>30)throw new Error('Page limit');
  const src=sourceLayout(project,fromPageId);
  const step=frameWidth(src)+FRAME_GAP;
  if(!project.space)project.space={frames:{}};
  const ids:string[]=[];
  candidates.forEach((candidate,i)=>{
    const page=structuredClone(candidate.page);
    page.proposal={fromPageId,label:candidate.label,kind};
    project.pages.push(page);
    project.space!.frames[page.id]={
      x:src.x+i*step,
      y:src.y+PROPOSAL_ROW_OFFSET,
      preset:src.preset,
      ...(src.width!==undefined?{width:src.width}:{}),
    };
    ids.push(page.id);
  });
  return ids;
}

/** The proposals made from a page, never the page itself (0.3-N1c fix 3): what removes them leaves their source. */
export function proposalsOf(project:Project,fromPageId:string):Page[]{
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

export function discardProposals(project:Project,fromPageId:string):number{
  const ids=proposalsOf(project,fromPageId).map(p=>p.id);
  // A board keeps a page (src/model.ts pagesLeftRefusal): proposals that are all it has stay.
  if(pagesLeftRefusal(project.pages,project.pages.filter(p=>!ids.includes(p.id))))return 0;
  for(const id of ids)dropPage(project,id);
  if(!project.pages.some(p=>p.id===project.activePageId))project.activePageId=(project.pages.find(p=>p.id===fromPageId)??firstShown(project)).id;
  return ids.length;
}

export function proposalBadgeHtml(page:Page,language:'en'|'ko'):string{
  if(!page.proposal)return '';
  const text=language==='ko'?`제안 · ${page.proposal.label}`:`Proposal · ${page.proposal.label}`;
  return `<span class="frame-proposal" data-proposal-kind="${esc(page.proposal.kind)}">${esc(text)}</span>`;
}
