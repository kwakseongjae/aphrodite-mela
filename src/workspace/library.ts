import {parseProject,uid,MAX_PROJECT,MAX_LEFT_OUT,type Project} from '../model';
import {filesNamed} from '../free-page';
import {localRefsIn} from '../design/local-images';
import {halfPairIn,clip} from '../text';
import {designOf,fitSaved} from '../ledger/ledger';
import {LEDGER_RESERVE,readLedger} from '../ledger/types';
import {fitKept,giveWay,hold,keptSize,vouch,type Choices,type Kept} from '../choice/choice';
import {wasApproved} from '../choice/approved-before';
import {changedAt,kindOf,readKind,type KindFields} from './kinds';
import {DEFAULT_WORKSPACE_ID} from './workspaces';
export const LIBRARY_KEY='aphrodite-project-library-v1';
export const LEGACY_KEY='aphrodite-mela-project-v1';
const WORKSPACE_ID=/^[a-zA-Z0-9_-]{1,60}$/;
export type ProjectEntry={project:Project;updatedAt:string;createdAt:string;pinned:boolean;archived:boolean;openedAt?:string;workspaceId?:string}&KindFields;
export type Library={version:1;entries:ProjectEntry[]};
export type LocalStore=Pick<Storage,'getItem'|'setItem'>;
/** How many boards a library holds, archived ones too. */
export const LIBRARY_BOARDS=200;
function requireWorkspaceId(id:string){if(!WORKSPACE_ID.test(id))throw new Error('프로젝트 메타데이터가 올바르지 않습니다.');return id;}
/** Libraries whose read found something the store does not say yet: an old approval kept as the fact it is now, a chosen page that is not what was chosen. */
const tidied=new WeakSet<Library>();
/**
 * Whether reading this library changed a board from what is stored. The app writes such a library once, at once, so
 * the store holds what the screen shows (a Files sync compares the two and would otherwise call the board changed).
 */
export const readTidied=(library:Library):boolean=>tidied.has(library);
/** A board as this Mac stored it: read like any, with whether it was approved before a page could be chosen, which only this Mac's own store says. */
function storedProject(raw:unknown):Project{
  const project=parseProject(JSON.stringify(raw));
  if(wasApproved(raw,project))project.approvedBefore=true;
  return project;
}
export function readLibrary(storage:LocalStore):Library{
  const raw=storage.getItem(LIBRARY_KEY);
  if(raw!==null){
    if(raw.length>40_000_000)throw new Error('프로젝트 보관함이 너무 큽니다. 원본은 보존됩니다.');
    const value=JSON.parse(raw);
    if(value?.version!==1||!Array.isArray(value.entries)||value.entries.length>LIBRARY_BOARDS)throw new Error('프로젝트 보관함 형식을 읽지 못했습니다.');
    const seen=new Set<string>();let changed=false;
    const entries=value.entries.map((e:ProjectEntry)=>{
      if(!e||typeof e.pinned!=='boolean'||typeof e.archived!=='boolean'||typeof e.updatedAt!=='string'||typeof e.createdAt!=='string'||!Number.isFinite(Date.parse(e.updatedAt))||!Number.isFinite(Date.parse(e.createdAt)))throw new Error('프로젝트 메타데이터가 올바르지 않습니다.');
      if(e.openedAt!==undefined&&(typeof e.openedAt!=='string'||!Number.isFinite(Date.parse(e.openedAt))))throw new Error('프로젝트 메타데이터가 올바르지 않습니다.');
      if(e.workspaceId!==undefined&&(typeof e.workspaceId!=='string'||!WORKSPACE_ID.test(e.workspaceId)))throw new Error('프로젝트 메타데이터가 올바르지 않습니다.');
      let project=storedProject(e.project);
      // A chosen page that is not what was chosen says so before anything reads the board (src/choice/choice.ts).
      const chosen=project.choices;vouch(project,new Date().toISOString());if(project.choices!==chosen)changed=true;
      // What the read added is held to what a project holds before the library is written back (0.3-R fix 2 #19).
      if(JSON.stringify(project).length>MAX_PROJECT)project=parseProject(savedText(project));
      if(seen.has(project.id))throw new Error('중복 프로젝트 ID가 있습니다.');seen.add(project.id);
      if((e.project as {approvedFingerprint?:unknown})?.approvedFingerprint!==undefined)changed=true;
      return {...readKind(e),project};
    });const read:Library={version:1,entries};if(changed)tidied.add(read);return read;
  }
  const legacy=storage.getItem(LEGACY_KEY);
  // Read-only migration; preserve the legacy key verbatim as a recovery copy.
  if(legacy===null)return {version:1,entries:[]};
  return {version:1,entries:[entryFor(storedProject(JSON.parse(legacy)))]};
}
export function entryFor(project:Project,now=new Date().toISOString(),workspaceId?:string,raw=savedText(project)):ProjectEntry{
  const entry:ProjectEntry={project:parseProject(raw),createdAt:now,updatedAt:now,pinned:false,archived:false};
  if(workspaceId!==undefined)entry.workspaceId=requireWorkspaceId(workspaceId);
  return entry;
}
/** Whether two boards as a read gives them differ in anything but which page is open, which is where someone is looking and no part of the board (src/ledger/session.ts lookAt). */
const sameBoard=(a:Project,b:Project)=>(a.ledger?.seq??0)===(b.ledger?.seq??0)&&JSON.stringify({...a,activePageId:''})===JSON.stringify({...b,activePageId:''});
/**
 * The library with `project` saved into it. The project is serialized once; only when that is over what
 * a project holds does its history give way, in place (fitSaved), and it is serialized again — so what
 * stays in memory is what was saved, and the next save does not meet the same history. A board nothing changed is given back
 * as it was, its date with it, and a record always is (src/workspace/kinds.ts).
 */
export function upsertProject(library:Library,project:Project,now=new Date().toISOString(),workspaceId?:string):Library{
  const existing=library.entries.find(e=>e.project.id===project.id);
  if(!existing&&library.entries.length>=LIBRARY_BOARDS)throw new Error('최대 200개 프로젝트를 지원합니다.');
  if(workspaceId!==undefined)requireWorkspaceId(workspaceId);
  // The last guard of a record: a change that reached a save is not saved over it.
  if(existing&&kindOf(existing)==='record')return library;
  const raw=savedText(project),read=existing&&parseProject(raw);
  if(existing&&sameBoard(existing.project,read!))return workspaceId===undefined||workspaceId===entryWorkspace(existing)?library:{version:1,entries:library.entries.map(e=>e===existing?{...existing,workspaceId}:e)};
  const made=existing?{...existing,project:read!,updatedAt:now,...(workspaceId!==undefined?{workspaceId}:{})}:entryFor(project,now,workspaceId,raw);
  const next=changedAt(made,now);
  return {version:1,entries:existing?library.entries.map(e=>e===existing?next:e):[next,...library.entries]};
}
/**
 * The text a project is written as, held to what a project holds on that text (0.3-R fix 2 #19): after a reader has listed the files a board came without. The pages kept with its choices and then the history give way,
 * never that list. A design that leaves no room even for the newest change (0.3-R) is written without a history:
 * the history in memory keeps its number and the undo its steps, and a board opened again starts its history from nothing, as one
 * never edited does. Longer than a project holds only when the design alone is; the caller refuses it.
 */
const SAID_LEFT=20_000; // room for the choices to say what was left out
export function savedText(project:Project):string{
  let raw=JSON.stringify(project);
  // The pages kept with the choices give way first, the oldest choice's before a newer one's, each saying so in its choice.
  if(raw.length>MAX_PROJECT&&project.choices&&project.kept){const kept=project.kept,size=keptSize(kept),fit=fitKept(project.choices,print=>kept[print],Math.max(0,size-(raw.length-MAX_PROJECT)-SAID_LEFT));hold(project,fit.choices,fit.kept);raw=JSON.stringify(project);}
  if(raw.length>MAX_PROJECT&&project.ledger){fitSaved(project);raw=JSON.stringify(project);
    if(raw.length>MAX_PROJECT)raw=JSON.stringify({...project,ledger:undefined});}
  return raw;
}
/** What the app's own library file takes at most, in UTF-8 bytes: the number src-tauri/src/workspace.rs refuses to write past (tests/library-limit.test.ts holds the two together). */
export const LIBRARY_LIMIT_BYTES=40_000_000;
/**
 * A guess at what a browser keeps in local storage for one site, in characters. Browsers differ, and the
 * other keys this app keeps there count too, so this only turns away what would plainly not fit; the real
 * guard in the browser build is the toast the person sees when a save fails.
 */
export const BROWSER_LIBRARY_ESTIMATE=5_000_000;
/** How many bytes `text` takes as UTF-8, without encoding it. */
export function utf8Length(text:string):number{
  let n=0;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);if(c<0x80)n++;else if(c<0x800)n+=2;else if(c>=0xd800&&c<=0xdbff&&i+1<text.length&&(text.charCodeAt(i+1)&0xfc00)===0xdc00){n+=4;i++;}else n+=3;}
  return n;
}
export type LibraryLimit={limit:number;unit:'bytes'|'chars'};
/**
 * How long each library was, in characters, when it was handed to storage (main.ts saveLibrary). Kept
 * with the object rather than beside it: a library read again from disk, imported or swapped is another
 * object, so nothing is remembered for it and the next batch measures it.
 */
const savedChars=new WeakMap<Library,number>();
export function rememberSaved(library:Library,chars:number):void{savedChars.set(library,chars);}
/** What a library could come to once its history has grown as far as it may, in the unit its store counts. */
export const couldTake=(library:Library,unit:LibraryLimit['unit'])=>measureOf(unit)(JSON.stringify(library))+(unit==='bytes'?3:1)*LEDGER_RESERVE;
/**
 * Why saving the library with `after` (a design) in place of `before` would not fit where it is kept, or
 * undefined when it would — measured from above, without recording the change: the library with this
 * project's design and no history, plus the most a history can take (LEDGER_RESERVE characters, three
 * bytes each at worst). When this very library was saved (rememberSaved) and the caller gives the new
 * design's length, even the sum of the two leaving room answers without measuring the library again. A change that does not
 * grow the design is never refused for this: making something smaller is always taken.
 */
export function libraryRefusal(library:Library,before:Project|undefined,after:Project,{limit,unit}:LibraryLimit,designChars?:number,workspaceId?:string):string|undefined{
  const measure=measureOf(unit),most=unit==='bytes'?3:1,libraryChars=savedChars.get(library);
  if(libraryChars!==undefined&&designChars!==undefined&&most*(libraryChars+designChars+LEDGER_RESERVE)<=limit)return undefined;
  const design={...after,ledger:undefined};
  const next=upsertProject(library,design,undefined,workspaceId),size=couldTake(next,unit);
  if(size<=limit)return undefined;
  if(before&&measure(JSON.stringify(design))<=measure(JSON.stringify({...before,ledger:undefined})))return undefined;
  return tooBig(next,size,{limit,unit});
}
function tooBig(next:Library,size:number,{limit,unit}:LibraryLimit):string{
  const kept=keptTooMuch(next,{limit,unit},size);
  return `with this change the saved projects could come to ${size.toLocaleString('en')} ${unit==='bytes'?'bytes':'characters'}, past the ${limit.toLocaleString('en')} ${unit==='bytes'?'the app\'s library file':'this browser\'s storage is estimated to'} hold. ${kept?`Pages kept with ${kept.way==='forget'?'earlier choices':"the person's choices"} take ${kept.kept.toLocaleString('en')} of it, most on the board ${JSON.stringify(kept.board)}: ask them to ${kept.way==='forget'?'forget earlier choices there':'take a choice there back and then forget it'}, which makes room.`:'Make the page smaller or split it, or ask the person to export or remove a project.'}`;
}
const measureOf=(unit:LibraryLimit['unit'])=>unit==='bytes'?utf8Length:(s:string)=>s.length;
/** Boards whose kept pages may give way: not the one the person is in, and no record, which holds still. */
const yields=(library:Library,open:string|undefined)=>library.entries.filter(e=>e.project.id!==open&&kindOf(e)!=='record'&&e.project.kept&&e.project.choices);
/** The library as it would be with none of those boards keeping a page for an earlier choice: what a new choice's pages may count on, as they give way first. */
export function withoutEarlierPages(library:Library,open?:string):Library{
  const some=new Set(yields(library,open));
  return !some.size?library:{version:1,entries:library.entries.map(e=>{if(!some.has(e))return e;const project={...e.project},fit=giveWay(project.choices!,project.kept!,new Set(project.choices!.earlier.map(c=>c.id)));hold(project,fit.choices,fit.kept);return {...e,project};})};
}
/**
 * The library held to what the store takes: past it, the pages kept with choices give way before anything a person made does.
 * Those of earlier choices go first, the oldest first across the boards the person is not in, then those of standing
 * choices; each choice stays and says its pages were let go. The same library when it fits, or when nothing kept is left to go.
 */
export function makeRoom(library:Library,{limit,unit}:LibraryLimit,open?:string,text=JSON.stringify(library)):Library{
  const measure=measureOf(unit);
  if(text.length*(unit==='bytes'?3:1)<=limit)return library;
  let over=measure(text)-limit;
  if(over<=0)return library;
  const list=yields(library,open).flatMap(e=>[...e.project.choices!.earlier.map(c=>({e,c,last:0})),...(e.project.choices!.standing?[{e,c:e.project.choices!.standing,last:1}]:[])]).sort((a,b)=>a.last-b.last||Date.parse(a.c.at)-Date.parse(b.c.at));
  const gave=new Map<ProjectEntry,{project:Project;ids:Set<string>}>();
  for(const {e,c} of list){
    if(over<=0)break;
    const at=gave.get(e)??{project:e.project,ids:new Set<string>()};
    if(!at.project.kept)continue;
    at.ids.add(c.id);
    const fit=giveWay(at.project.choices!,at.project.kept,at.ids),project={...at.project};
    hold(project,fit.choices,fit.kept);
    // What each page frees is its text and name, less the word that it was let go.
    for(const [print,words] of Object.entries(fit.freed))over-=measure(JSON.stringify(words))+print.length+4;
    over+=(JSON.stringify(fit.choices).length-JSON.stringify(at.project.choices).length);
    gave.set(e,{project,ids:at.ids});
  }
  return !gave.size?library:{version:1,entries:library.entries.map(e=>gave.has(e)?{...e,project:gave.get(e)!.project}:e)};
}
/** What one board let go of to make room: how many kept pages, and whether the choice that stands was one of those that kept them. */
export type LetGo={id:string;name:string;pages:number;standing:boolean;texts:Kept};
export function letGo(was:Library,now:Library):LetGo[]{
  return now.entries.flatMap((e,i)=>{
    const old=was.entries[i];if(old===e||!old.project.kept)return [];
    const texts=Object.fromEntries(Object.entries(old.project.kept).filter(([print])=>e.project.kept?.[print]===undefined)),pages=Object.keys(texts).length,c=old.project.choices?.standing;
    return pages?[{id:e.project.id,name:e.project.name,pages,standing:!!c&&[c.page,...c.over].some(p=>!p.left&&p.print in texts),texts}]:[];
  });
}
/** The library with pages it let go of back in it, as many boards' as there is room for, the choice that stands before the earlier ones: `memory` is what each board let go of while the window was open. Never on the board someone is in (its own session keeps them) or a record. */
export function bringBack(library:Library,memory:ReadonlyMap<string,Kept>,{limit,unit}:LibraryLimit,open?:string):Library{
  const measure=measureOf(unit);
  let room=limit-measure(JSON.stringify(library)),next=library;
  for(const e of library.entries){
    const texts=memory.get(e.project.id),choices=e.project.choices;
    if(!texts||!choices||e.project.id===open||kindOf(e)==='record')continue;
    const find=(print:string)=>e.project.kept?.[print]??texts[print],size=measure(JSON.stringify(e.project));
    for(const ids of [undefined,choices.earlier.map(c=>c.id)]){
      let fit:{choices:Choices;kept?:Kept}=fitKept(choices,find);
      if(ids&&fit.kept)fit=giveWay(fit.choices,fit.kept,new Set(ids));
      const project={...e.project};hold(project,fit.choices,fit.kept);
      const takes=measure(JSON.stringify(project))-size;
      if(takes<=0||takes>room)continue;
      room-=takes;next={version:1,entries:next.entries.map(x=>x===e?{...e,project}:x)};
      break;
    }
  }
  return next;
}
/** A save nobody's own hand made that would not fit: the library stays as it was, and the kept pages with it. */
export class NoRoom extends Error {}
/**
 * Why `next`, about to be saved over `was` by anyone but the person, may not be: an agent's edit past what the store holds, by
 * whatever command (libraryRefusal), or a save that would only fit by letting kept pages go (makeRoom), which is the person's to cause.
 */
export function saveRefusal(was:Library,next:Library,text:string,where:LibraryLimit):string|undefined{
  const {limit,unit}=where,most=unit==='bytes'?3:1;
  if(most*(text.length+LEDGER_RESERVE)<=limit)return undefined;
  for(const e of next.entries){
    const old=was.entries.find(x=>x.project.id===e.project.id);
    if(old?.project===e.project)continue;
    const no=libraryRefusal(was,old?.project,e.project,where,undefined,e.workspaceId);if(no)return no;
  }
  const size=measureOf(unit)(text);
  return size>limit?tooBig(next,size,where):undefined;
}
/**
 * Why a library does not fit, when the pages kept with choices are why: how much they take, and what the person can really do
 * about it. Forgetting earlier choices, when that is enough; or else taking a choice back and forgetting it, on the board
 * that would free the most. A record holds still until it is reopened, so its pages are no one's to free here.
 */
export type KeptWhy={kept:number;way:'forget'|'withdraw';board:string};
export function keptTooMuch(library:Library,{limit,unit}:LibraryLimit,size=measureOf(unit)(JSON.stringify(library))):KeptWhy|undefined{
  if(size<=limit)return undefined;
  const measure=measureOf(unit),held=library.entries.flatMap(e=>{
    const {kept,choices}=e.project;if(!kept||!choices||kindOf(e)==='record')return [];
    const standing=choices.standing?[choices.standing.page,...choices.standing.over].map(p=>p.print):[],all=measure(JSON.stringify(kept));
    const earlier=all-measure(JSON.stringify(Object.fromEntries(Object.entries(kept).filter(([print])=>standing.includes(print)))));
    return [{board:e.project.name,all,earlier}];
  }),sum=(of:'all'|'earlier')=>held.reduce((n,b)=>n+b[of],0),most=(of:'all'|'earlier')=>held.reduce((a,b)=>b[of]>a[of]?b:a).board;
  if(size-sum('all')>limit)return undefined;
  const forget=size-sum('earlier')<=limit;
  return {kept:sum(forget?'earlier':'all'),way:forget?'forget':'withdraw',board:most(forget?'earlier':'all')};
}
/** JSON.stringify writes half a pair on its own as an escape, and a backslash typed as text as two: one with an odd run of backslashes before it is such an escape. */
const LONE_ESCAPE=/(^|[^\\])(\\\\)*\\ud[89a-f][0-9a-f]{2}/i;
/**
 * The library as it is saved, refused while it still holds half of a surrogate pair on its own (0.3-R): the desktop's save
 * would refuse it after it was queued, and a refused write holds up every write after it. Nothing is written, and the
 * not-saved warning says so; what makes one is mended where a change is recorded (src/ledger/session.ts).
 */
export function libraryText(library:Library):string{
  const raw=JSON.stringify(library);
  if(LONE_ESCAPE.test(raw))throw new Error(`${halfPairIn(library)??'the library'} holds half of a surrogate pair on its own, which this Mac cannot save.`);
  return raw;
}
export function writeLibrary(storage:LocalStore,library:Library):void{writeLibraryText(storage,libraryText(library));}
/** The library, already serialized, in one atomic localStorage write: quota errors cannot leave a half-written index. */
export function writeLibraryText(storage:LocalStore,raw:string):void{
  if(raw.length>40_000_000)throw new Error('프로젝트 보관함이 너무 큽니다. 프로젝트를 파일로 내보내주세요.');
  storage.setItem(LIBRARY_KEY,raw);
}
/**
 * A project file someone opened from disk, as it comes into this library: read like any saved project, a copy
 * when its id is one this library has, its history and any choice made elsewhere. No file can say it was approved here
 * (0.3-P3-fix1).
 */
export function importedProject(raw:string,library:Library):Project{
  // Half a surrogate pair on its own is looked for in the values: the desktop cannot save it (src/text.ts).
  let values:unknown;try{values=JSON.parse(raw);}catch{values=undefined;}
  const half=values&&typeof values==='object'?halfPairIn(values):undefined;
  if(half)throw new Error(`${half} holds half of a surrogate pair on its own, which this Mac cannot save.`);
  // Its history is the other copy's, whoever it says made it, as a board file's is (0.3-P3-fix2 O-5): no file brings in
  // a change by this Mac's person or agents. Marked before it is read, so each change is counted with its mark, and the
  // whole held to what a project holds the way a save holds it (fitSaved), as src/board-file.ts reads a board's.
  const {ledger:history,...design}=(values&&typeof values==='object'?values:{}) as {ledger?:{changes?:unknown}};
  if(history&&Array.isArray(history.changes))for(const c of history.changes as {author?:Record<string,unknown>}[])if(c&&typeof c==='object'&&c.author&&typeof c.author==='object')c.author.elsewhere=true;
  const loaded=parseProject(history?JSON.stringify(design):raw);
  const ledger=history?readLedger(history):undefined;
  // Nobody here chose what a file says was chosen: it comes in as the other copy's, held to the board it is on.
  vouch(loaded,new Date().toISOString(),'file');
  if(ledger){loaded.ledger=ledger;fitSaved(loaded);}
  const project=library.entries.some(e=>e.project.id===loaded.id)?cloneProject(loaded):loaded;
  delete project.approvedBefore;
  // A project file carries no files: every one it names came without it, and none is sent on with it (0.3-R ④).
  const named=[...filesNamed(project),...localRefsIn(project).map(id=>`local:${id}`)];
  // Never cut (0.3-R fix 2 #13): a file past the cut would go out with the board.
  const unique=[...new Set(named)];if(unique.length>MAX_LEFT_OUT)throw new Error(`This project file names ${unique.length.toLocaleString('en')} files it does not carry; a board can keep a list of at most ${MAX_LEFT_OUT.toLocaleString('en')}, so it is not imported.`);
  if(unique.length)project.leftOut=unique;else delete project.leftOut;
  const text=savedText(project);
  if(text.length>MAX_PROJECT)throw new Error(`With the files it names listed, this project would be ${text.length.toLocaleString('en')} characters; a project holds at most ${MAX_PROJECT.toLocaleString('en')}, so it is not imported.`);
  // What is given back is read from the very text that was checked, so what is saved and what opens agree (0.3-R fix 3 #12).
  return parseProject(text);
}
/**
 * The board to open by its id as the library has it now, in the workspace it is in now (0.3-P3-fix4): a received board
 * shown after a wait is the one the library holds, moved or renamed since, and none if it was taken out.
 */
export function boardToOpen(library:Library,id:string):{project:Project;workspaceId:string}|undefined{
  const entry=library.entries.find(e=>e.project.id===id);
  return entry&&{project:entry.project,workspaceId:entry.workspaceId??DEFAULT_WORKSPACE_ID};
}
export function cloneProject(project:Project):Project{
  const copy=parseProject(JSON.stringify(project));copy.id=uid();copy.name=clip(`${copy.name} copy`,100);delete copy.approvedBefore;return copy;
}
/** The copy a person makes of a board, or a new board started from one: the design as it is, a history of its own from here on, and no choice made on it yet. (A board imported beside itself keeps the history it came with.) */
export function duplicateProject(project:Project):Project{const copy=designOf(cloneProject(project));hold(copy,undefined,undefined);return copy;}
export type LibraryFilter='recent'|'pinned'|'archived';
/** Most recently opened first; entries never opened fall back to their last save. */
function lastOpened(e:ProjectEntry){return e.openedAt&&e.openedAt>e.updatedAt?e.openedAt:e.updatedAt;}
export function markOpened(library:Library,projectId:string,now=new Date().toISOString()):Library{return {version:1,entries:library.entries.map(e=>e.project.id===projectId?{...e,openedAt:now}:e)};}
function entryWorkspace(e:ProjectEntry){return e.workspaceId??DEFAULT_WORKSPACE_ID;}
export function visibleEntries(library:Library,filter:LibraryFilter,query:string,workspaceId?:string):ProjectEntry[]{
  const q=query.trim().toLocaleLowerCase();
  return library.entries.filter(e=>(workspaceId===undefined||entryWorkspace(e)===workspaceId)&&(filter==='archived'?e.archived:!e.archived)&&(filter!=='pinned'||e.pinned)&&(!q||`${e.project.name} ${e.project.brief} ${e.project.system.name}`.toLocaleLowerCase().includes(q))).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||lastOpened(b).localeCompare(lastOpened(a)));
}
export function moveEntries(library:Library,fromWorkspaceId:string,toWorkspaceId:string):Library{
  return {version:1,entries:library.entries.map(e=>entryWorkspace(e)===fromWorkspaceId?{...e,workspaceId:toWorkspaceId}:e)};
}
/**
 * One project to another workspace.
 *
 * `moveEntries` empties a whole workspace into a sibling, which is what deleting one needs. This is
 * the other shape — the person picked a single card and said where it belongs — and until now there
 * was no way to ask for it, so a project's workspace was fixed from the moment it was made unless
 * you deleted the workspace around it.
 *
 * Unknown ids leave the library untouched rather than throwing: the menu is built from the same
 * book that is being read here, so a mismatch means something went stale, and dropping a click is a
 * better answer than losing the entry.
 */
export function moveEntry(library:Library,projectId:string,toWorkspaceId:string):Library{
  return {version:1,entries:library.entries.map(e=>e.project.id===projectId?{...e,workspaceId:toWorkspaceId}:e)};
}
export function workspaceCounts(library:Library):Record<string,number>{
  const counts:Record<string,number>={};
  for(const e of library.entries){if(e.archived)continue;const id=entryWorkspace(e);counts[id]=(counts[id]??0)+1;}
  return counts;
}
