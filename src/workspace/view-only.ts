/**
 * 보기 전용 (View only, plan §20.4 rule 3): the one global state of the workspace. It stops the person's own edits on a
 * board, so a stray press changes nothing; it is not an approval and stops no agent (an agent's edits follow its connection
 * setting). Kept on this Mac per board, behind this module, so it can later be kept per person (plan §22, constraint 5).
 */
import {storageUnavailable} from '../storage';

const legacy='aphrodite-view-only-v1';
const key=(board:string)=>'aphrodite-view-only-v2:'+board;
type Store=Pick<Storage,'getItem'|'setItem'>;
const failed=new WeakMap<Store,Set<string>>();

export function lockStorageChanged(changed:string|null,board:string){
  return changed===null||changed===legacy||changed===key(board);
}

function hold(storage:Store,board:string){
  const boards=failed.get(storage)??new Set<string>();
  boards.add(board);
  failed.set(storage,boards);
}

export function isViewOnly(storage:Store,board:string,onFailure?:()=>void){
  if(failed.get(storage)?.has(board))return true;
  try{
    if(storageUnavailable(storage))throw new Error('unavailable');
    const saved=storage.getItem(key(board));
    if(saved==='true'||saved==='false')return saved==='true';
    if(saved!==null)throw new Error('invalid lock');
    const previous=storage.getItem(legacy);
    if(previous===null)return false;
    const boards:unknown=JSON.parse(previous);
    if(!Array.isArray(boards)||!boards.every(id=>typeof id==='string'))throw new Error('invalid board list');
    return boards.includes(board);
  }catch{hold(storage,board);onFailure?.();return true;}
}

export function setViewOnly(storage:Store,board:string,on:boolean){
  isViewOnly(storage,board);
  if(failed.get(storage)?.has(board))return false;
  try{storage.setItem(key(board),String(on));return true;}
  catch{hold(storage,board);return false;}
}
/** The rows View only holds back: every edit but going to another page, which changes nothing on the board. */
export function heldRow(row:{id:string;grade:string}|undefined){return row?.id==='outside.shelf'||(row?.grade==='edit'&&row.id!=='edit.page-switch');}
