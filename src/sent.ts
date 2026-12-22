/**
 * What of a board goes into a file made for someone else: a board file, or the files to build from. The person says so in the
 * export dialog and an agent in its call; both files ask here, so neither can leave something out that the other carries.
 */
import {withoutHistory, withoutOldPages} from './choice/choice';
import {withoutBrief, type Project} from './model';

/**
 * `history`: who changed what and why, the words of deleted pages, the earlier choices and every page kept with one. `old`: how
 * pages looked before they were deleted or edited, kept with the choice that stands; the history holds those words anyway.
 * Both stay here unless asked for. `brief`: the description written on the board, which goes along unless it is false.
 */
export type Sent = {history?: boolean; old?: boolean; brief?: boolean};
export function asSent(board: Project, sent: Sent = {}): Project {
  const told = sent.history ? board : sent.old ? withoutHistory(board) : withoutOldPages(withoutHistory(board));
  return sent.brief === false ? withoutBrief(told) : told;
}
