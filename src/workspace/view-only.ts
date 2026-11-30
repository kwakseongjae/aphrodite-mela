/**
 * 보기 전용 (View only, plan §20.4 rule 3): the one global state of the workspace. It stops the person's own edits on a
 * board, so a stray press changes nothing; it is not an approval and stops no agent (an agent's edits follow its connection
 * setting). Kept on this Mac per board, behind this module, so it can later be kept per person (plan §22, constraint 5).
 */
const KEY='aphrodite-view-only-v1';
type Store=Pick<Storage,'getItem'|'setItem'>;
function boards(storage:Store):string[]{try{const v=JSON.parse(storage.getItem(KEY)||'[]');return Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'):[];}catch{return [];}}
export function isViewOnly(storage:Store,board:string){return boards(storage).includes(board);}
export function setViewOnly(storage:Store,board:string,on:boolean){
  const next=boards(storage).filter(b=>b!==board);if(on)next.push(board);
  try{storage.setItem(KEY,JSON.stringify(next.slice(-200)));}catch{/* holds for this launch only */}
}
/** The rows View only holds back: every edit but going to another page, which changes nothing on the board. */
export function heldRow(row:{id:string;grade:string}|undefined){return !!row&&row.grade==='edit'&&row.id!=='edit.page-switch';}
