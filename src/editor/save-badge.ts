import {word} from '../ui/words';
import {icon} from '../design/icon';
import {esc} from '../html';

/**
 * The left panel's line on where the board is saved (0.3-L4 ③). render() draws it, and the desktop's write queue redraws
 * it when it answers (main.ts attachDiskQueue), finding it by `data-save-badge`: a write still on its way is "saving", one
 * refused, or a browser save that did not land, is "unsaved".
 */
export type SaveState = 'saved' | 'saving' | 'unsaved';

/** `title` is the control label main.ts writes through control(), so an agent's description of it matches. */
export function saveBadgeHtml(state: SaveState, o: {native: boolean; ko: boolean; title: string}): string {
  const language=o.ko?'ko':'en';
  const text = state === 'saved' ? (o.native ? word('save.local',language) : word('save.browser',language)) : state === 'saving' ? word('save.saving',language) : word('save.unsaved',language);
  return `<span class="panel-save ui-side-sub${state === 'unsaved' ? ' warning' : ''}" data-save-badge="${state}" data-tip="${esc(o.title)}">${icon(state === 'saved' ? 'check' : state === 'saving' ? 'circle-dashed' : 'circle-alert', 'ui-icon ui-icon-xs')}<span>${text}</span></span>`;
}
