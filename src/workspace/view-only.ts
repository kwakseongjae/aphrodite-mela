/**
 * View only stops the person's own edits on a board. Each window keeps its choice when storage
 * fails, and follows changes to the saved setting from other windows.
 */
import {storageUnavailable} from '../storage';

const legacy='aphrodite-view-only-v1';
const prefix='aphrodite-view-only-v2:';
const key=(board:string)=>prefix+board;
type Store=Pick<Storage,'getItem'|'setItem'>;
const windowLocks=new WeakMap<Store,Map<string,boolean>>();

function choices(storage:Store){
  let boards=windowLocks.get(storage);
  if(!boards){boards=new Map();windowLocks.set(storage,boards);}
  return boards;
}

export function lockStorageChanged(changed:string|null,board:string){
  return changed===null||changed===legacy||changed===key(board);
}

function legacyBoards(value:string|null){
  try{
    const ids:unknown=value===null?[]:JSON.parse(value);
    if(Array.isArray(ids)&&ids.every(id=>typeof id==='string'))return new Set<string>(ids);
  }catch{/* an unreadable list has no known members */}
}

export function followStoredLock(storage:Store,event:StorageEvent){
  const boards=windowLocks.get(storage);
  if(!boards)return;
  if(event.key===null){boards.clear();return;}
  if(event.key===legacy){
    const before=legacyBoards(event.oldValue),after=legacyBoards(event.newValue);
    for(const board of boards.keys()){
      if(before?.has(board)===after?.has(board))continue;
      try{if(storage.getItem(key(board))===null)boards.delete(board);}catch{/* the per-board key still takes precedence */}
    }
    return;
  }
  if(!event.key.startsWith(prefix))return;
  const board=event.key.slice(prefix.length);
  if(!boards.has(board))return;
  // A later write may already have overtaken the event. If the key refuses reads, the event
  // still carries the value the other window actually saved.
  let value=event.newValue;
  try{value=storage.getItem(event.key);}catch{}
  if(value==='true'||value==='false')boards.set(board,value==='true');
  else boards.delete(board);
}

export function isViewOnly(storage:Store,board:string,onFailure?:()=>void){
  const chosen=windowLocks.get(storage)?.get(board);
  if(chosen!==undefined)return chosen;
  if(storageUnavailable(storage))return false;
  try{
    const saved=storage.getItem(key(board));
    if(saved==='true'||saved==='false')return saved==='true';
    if(saved!==null)throw new Error('invalid lock');
    const previous=storage.getItem(legacy);
    if(previous===null)return false;
    const boards=legacyBoards(previous);
    if(!boards)throw new Error('invalid board list');
    return boards.has(board);
  }catch{
    // Home can show the lock first. Give the notice once, when the board itself opens.
    if(onFailure){choices(storage).set(board,true);onFailure();}
    return true;
  }
}

export function setViewOnly(storage:Store,board:string,on:boolean){
  choices(storage).set(board,on);
  try{storage.setItem(key(board),String(on));return true;}
  catch{return false;}
}
/** The rows View only holds back: every edit but going to another page, which changes nothing on the board. */
export function heldRow(row:{id:string;grade:string}|undefined){return row?.id==='outside.shelf'||(row?.grade==='edit'&&row.id!=='edit.page-switch');}
