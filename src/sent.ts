/**
 * What of a board goes into a file made for someone else: a board file, or the files to build from. The person says so in the
 * export dialog and an agent in its call; both files ask here, so neither can leave something out that the other carries.
 */
import {tellPresentNames, withoutChoices, withoutHistory, withoutOldPages} from './choice/choice';
import {sizeOf, type Change} from './ledger/types';
import type {Project} from './model';
import {word} from './ui/words';

/**
 * `history`: who changed what and why, the words of deleted pages, the earlier choices and every page kept with one. `old`: how
 * pages looked before they were deleted or edited, kept with the choice that stands, and what they were called; the history
 * holds those words anyway. Both stay here unless asked for. `brief`, the description written on the board, and `choice`, the
 * page chosen, why and over what, go along unless false. What is left out is left out of the history that goes too: the entry
 * stays, saying that the description changed or that something was chosen. `language` names a page that is no longer there.
 */
export type Sent = {history?: boolean; old?: boolean; brief?: boolean; choice?: boolean; language?: 'ko' | 'en'};
export function asSent(board: Project, sent: Sent = {}): Project {
  let told = sent.history ? board : withoutHistory(board);
  if (sent.choice === false) told = inHistory(withoutChoices(told), unchosen);
  else if (!sent.history && !sent.old) told = tellPresentNames(withoutOldPages(told), word('choice.deletedPage', sent.language ?? 'ko'));
  return sent.brief === false ? inHistory({...told, brief: ''}, undescribed) : told;
}
function inHistory(board: Project, less: (change: Change) => Change): Project {
  return board.ledger ? {...board, ledger: {...board.ledger, changes: board.ledger.changes.map(c => { const next = less(c); return next === c ? c : {...next, size: sizeOf(next)}; })}} : board;
}
const unchosen = (change: Change): Change => { if (!change.choice) return change; const {choice: _choice, ...rest} = change; return rest; };
const describes = (op: Change['ops'][number]) => op.op === 'set' && op.on === 'project' && op.field === 'brief';
const undescribed = (change: Change): Change => change.ops.some(describes) ? {...change, ops: change.ops.map(op => describes(op) ? {op: 'set', on: 'project', field: 'brief', value: {$omitted: 'description'}} : op)} : change;
