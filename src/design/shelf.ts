import {parseCatalogChoice,type CatalogChoice} from './component-explorer';
/** Blocks a person once set aside on a board. Nothing on screen reads them now; a board that has them keeps them. */
export type ShelfChoice=CatalogChoice;
const key=(c:ShelfChoice)=>`${c.kind}:${c.provider}:${c.variant}`;
export function validShelf(value:unknown):value is ShelfChoice[]{
 return Array.isArray(value)&&value.length<=12&&value.every(c=>c&&typeof c==='object'&&Object.keys(c).every(k=>['kind','provider','variant'].includes(k))&&parseCatalogChoice(JSON.stringify(c))!==null)&&new Set(value.map(key)).size===value.length;
}
