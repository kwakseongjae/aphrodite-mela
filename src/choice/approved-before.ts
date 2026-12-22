/**
 * Boards approved before a page could be chosen (0.3-CH). Until then a whole board was approved, kept as a print of its
 * design. That fact and nothing more is kept, as `Project.approvedBefore`: which page was meant nobody said, so it never
 * becomes a choice. It is read only from this Mac's own library (src/workspace/library.ts), never from a file or an agent,
 * and nothing writes an approval any more.
 */
import {designHash, fingerprint, type Project} from '../model';

/** The two forms an approval was kept in: the design's JSON as its keys fell, and since 0.3-R read so that key order does not count. */
const holds = (board: Project, held: string) => held === fingerprint(board) || held === designHash(board);
/**
 * Whether a saved board had been approved, and still was: `raw` as it was stored and `read` as this version reads
 * it, since an older reader tidied a design before it judged. One changed after its approval had none left to keep.
 */
export function wasApproved(raw: unknown, read: Project): boolean {
  const p = raw as (Project & {approvedFingerprint?: unknown}) | undefined, held = p?.approvedFingerprint;
  return p?.approvedBefore === true || (typeof held === 'string' && (holds(p!, held) || holds(read, held)));
}
