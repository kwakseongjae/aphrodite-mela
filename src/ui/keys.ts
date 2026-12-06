import {esc} from '../html';

/** Key caps, one per key: the keys are written space-separated ("⇧ ⌘ Z"). */
export function keyCaps(keys:string){return `<span class="ui-keys">${keys.split(' ').filter(Boolean).map(k=>`<kbd class="ui-kbd">${esc(k)}</kbd>`).join('')}</span>`;}
