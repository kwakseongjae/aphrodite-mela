import type {Block} from '../model';
export function nodePath(blocks:Block[],id?:string):string{
 const parts:string[]=[],seen=new Set<string>();let b=blocks.find(b=>b.id===id);
 while(b&&!seen.has(b.id)){seen.add(b.id);parts.unshift(b.title||b.kind);b=blocks.find(x=>x.id===b!.parentId);}
 return ['Page root',...parts].join(' / ');
}
