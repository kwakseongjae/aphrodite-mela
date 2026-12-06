/**
 * Who may write, and who holds the write lease.
 *
 * Every command — over the loopback HTTP bridge or through `window.aphroditeAgent` — passes this
 * judgement before it runs, so a client's own approval UI can never be the thing that gates a write:
 * the same request made with `curl` meets the same answer. Reading is always allowed; writing needs
 * the person to have opened the door (Connected mode).
 */
import {gradeOfKind, isPersonOnlyRow, kindsOfGrade, readNeedsAllowed, rowTarget, type Row} from './commands.mjs';
import {word} from '../ui/words';

export {isPersonOnlyRow, rowTarget};

export type Mode = 'design' | 'connected';
export type Holder = {label: string; since: number};
/**
 * `allowed` is who the person has let in: agent names they allowed when asked, or `*` for the switch
 * that opens the door to any agent. Left out, connected mode is open to any agent, as it was before
 * names were remembered.
 */
export type Authority = {mode: Mode; holder: Holder | null; now: number; allowed?: readonly string[]};
export type Verdict = {allow: true; hold: Holder | null} | {allow: false; status: 403 | 409 | 423; error: string};

/*
 * Which kind is a read and which a write is the command table's to say (commands.mjs): each row that
 * an agent can reach by name carries the kind this rule is asked about and a grade. The lists below
 * are projections of it, kept for the tests and anything else that wants to iterate them.
 */
export const readKinds: readonly string[] = kindsOfGrade('read');
/**
 * Commands that put a choice in front of the person. Asking is always allowed — an agent that cannot
 * even say "may I?" would be worse than one that can — but the app rate-limits the asking so a prompt
 * can never become a nag, and the answer is always a click.
 */
export const askKinds: readonly string[] = kindsOfGrade('choose');
/** Edits that land in the ledger and things that reach outside it: both need the door open. */
export const writeKinds: readonly string[] = kindsOfGrade('edit', 'outside');

/** The person's own hold expires quickly — one keystroke should not lock an agent out for a minute. */
export const HUMAN_IDLE_MS = 5_000;
/** An agent's hold expires slowly, but it does expire: a dead agent must not keep the screen forever. */
export const LEASE_IDLE_MS = 90_000;
export const HUMAN = 'human';

export function isRead(kind: string): boolean {
  return readKinds.includes(kind);
}

/**
 * Actions only the person may run. Approving a direction is their decision — the MCP server tells every
 * client that no tool can do it — and this is where the promise is kept, whatever door a command came
 * through. The list names the variants that exist; the prefix catches the next one (an "approve-and-…"
 * shortcut) before anyone remembers to add it here.
 */
export const humanOnlyActions = ['approve', 'approve-human-only', 'approve-export'] as const;
/** The gate's name for "this command would approve". It is not a command kind, so it can never be allowed. */
export const HUMAN_ONLY_KIND = 'approve';
export const HUMAN_ONLY_ERROR =
  "approving a direction is the person's decision, and no agent command can make it. Tell them the composition is ready and let them press Approve direction themselves.";

/**
 * Who may edit is also the person's to decide. Allowing an agent, turning the switch, disconnecting
 * and answering a request all change that list or answer for them, so no agent command may run one —
 * not even an agent that is already allowed, which could otherwise let a second one in.
 */
export const doorActions = ['ask-allow', 'ask-decline', 'agent-connect', 'agent-connect-toggle', 'agent-disconnect', 'agent-forget'] as const;
/** The gate's name for "this command would change who may edit". Like HUMAN_ONLY_KIND, never a command kind. */
export const DOOR_KIND = 'door';
export const DOOR_ERROR =
  "who may edit is the person's to decide, and no agent command can allow, disconnect or answer for them. Call aphrodite_request_connection once and let them answer.";
/** The name the switch stores: any agent may edit. normalizeCaller can never produce it. */
export const ANYONE = '*';

export function isDoorAction(action: unknown): boolean {
  return typeof action === 'string' && (doorActions as readonly string[]).includes(action.trim().toLowerCase());
}

/** Whether this caller is let in. Read only in connected mode. */
export function mayWrite(caller: string, allowed: readonly string[] | undefined): boolean {
  if (!allowed) return true;
  return allowed.includes(ANYONE) || allowed.includes(normalizeCaller(caller));
}

/**
 * The remembered list, read back from storage. Anything that is not a clean name (or the switch's
 * `*`) is dropped rather than trusted: the list decides who may write.
 */
export function readAllowed(stored: string | null): string[] {
  let raw: unknown;
  try { raw = JSON.parse(stored ?? '[]'); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  const names = raw.filter((n): n is string => typeof n === 'string' && (n === ANYONE || (normalizeCaller(n) === n && n !== 'unknown-agent')));
  return [...new Set(names)];
}
export function allowAgent(list: readonly string[], name: string): string[] {
  const who = name === ANYONE ? ANYONE : normalizeCaller(name);
  return list.includes(who) ? [...list] : [...list, who];
}
export function forgetAgent(list: readonly string[], name: string): string[] {
  return list.filter(n => n !== name);
}

export function isHumanOnlyAction(action: unknown): boolean {
  if (typeof action !== 'string') return false;
  const a = action.trim().toLowerCase();
  return (humanOnlyActions as readonly string[]).includes(a) || a.startsWith('approve');
}

/**
 * The interface's own last line, for anything that reaches a button without passing the gate: a
 * human-only action runs only from the person's own input (a trusted event — programmatic clicks,
 * `el.click()` and buttons built in code are not), as verified by the press router.
 */
export function humanOnlyBlocked(action: string | undefined, origin: {trusted: boolean}): boolean {
  if (!isHumanOnlyAction(action)) return false;
  return !origin.trusted;
}

/**
 * Some commands carry their own verb: `library` lists, imports or deletes. Listing is a read and must
 * not need the door opened, so the gate is asked about the narrower thing the command actually does.
 * `reaches` names the control resolved by act or a palette query. Both follow the same approval
 * and connection rules as a direct request for that action.
 */
export function gateFor(command: {kind: string; action?: string; format?: string}, reaches?: string): string {
  if (isHumanOnlyAction(reaches) || (command.kind === 'act' && isHumanOnlyAction(command.action))) return HUMAN_ONLY_KIND;
  if (isDoorAction(reaches) || (command.kind === 'act' && isDoorAction(command.action))) return DOOR_KIND;
  if (command.kind === 'library') return command.action === 'list' ? 'images' : 'library';
  if (command.kind === 'export') return command.format === 'files' ? 'export' : 'export-contract';
  return command.kind;
}
export function isWrite(kind: string): boolean {
  return writeKinds.includes(kind);
}
export function isAsk(kind: string): boolean {
  return askKinds.includes(kind);
}

/**
 * A caller's name for the receipts. Agents choose their own label, so it is cleaned up and may never
 * be `human` — an agent must not be able to pass its edits off as the person's.
 */
export function normalizeCaller(raw: string | undefined): string {
  const cleaned = (raw ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '').slice(0, 32);
  return !cleaned || cleaned === HUMAN ? 'unknown-agent' : cleaned;
}

/** The hold that is still live, or null once it has gone quiet for long enough. */
export function leaseHeld(a: Authority): Holder | null {
  if (!a.holder) return null;
  const idle = a.holder.label === HUMAN ? HUMAN_IDLE_MS : LEASE_IDLE_MS;
  return a.now - a.holder.since > idle ? null : a.holder;
}

/** The whole permission rule, in one place. `hold` is the holder to keep after the command runs. */
/**
 * What an agent needs to know about the door, in words that cannot be mistaken for something else.
 * The screen has two unrelated "modes": the editor's own tab (design · dev, a DOM attribute
 * computer-use scripts read) and this one, which decides whether writing is allowed at all. They
 * share the word `design`, so the permission gets its own two fields rather than a word both answer.
 * `writes` describes the door, not this caller's turn: it can be open and a single write still wait
 * on whoever holds the lease.
 */
export function connectionState(mode: Mode): {connection: Mode; writes: 'on' | 'off'} {
  return {connection: mode, writes: mode === 'design' ? 'off' : 'on'};
}

export function judge(kind: string, caller: string, a: Authority, language: 'en' | 'ko' = 'en'): Verdict {
  // A connected writer still cannot make the person’s decisions.
  if (kind === HUMAN_ONLY_KIND) return {allow: false, status: 403, error: HUMAN_ONLY_ERROR};
  if (kind === DOOR_KIND) return {allow: false, status: 403, error: DOOR_ERROR};
  const grade = gradeOfKind(kind);
  // A row graded human that is not one of the two above is refused the same way.
  if (grade === 'human') return {allow: false, status: 403, error: HUMAN_ONLY_ERROR};
  if (grade === 'read') {
    if (readNeedsAllowed(kind)) {
      const who = normalizeCaller(caller);
      if (a.mode === 'design' || !mayWrite(who, a.allowed)) {
        return {allow: false, status: 423, error: word('agent.readNeedsConnection', language)};
      }
    }
    return {allow: true, hold: a.holder};
  }
  if (grade === 'choose') return {allow: true, hold: a.holder};
  if (grade !== 'edit' && grade !== 'outside') return {allow: false, status: 403, error: `unknown command kind "${kind}".`};
  if (a.mode === 'design') {
    return {
      allow: false,
      status: 423,
      error: 'writing is off. Ask the person to turn on Connected mode — the switch in the home top row, or Help → Agent connection with a project open. Reading works without it.',
    };
  }
  const who = normalizeCaller(caller);
  if (!mayWrite(who, a.allowed)) {
    return {
      allow: false,
      status: 423,
      error: `writing is off for ${who}: the person has let other agents in, not this one. Call aphrodite_request_connection once and let them answer. Reading works without it.`,
    };
  }
  const held = leaseHeld(a);
  if (!held || held.label === who) return {allow: true, hold: {label: who, since: a.now}};
  if (held.label === HUMAN) {
    return {allow: false, status: 409, error: 'the person is using the screen right now. Wait a few seconds and try again.'};
  }
  return {allow: false, status: 409, error: `the write lease is held by ${held.label}. Wait for it to become available.`};
}

/**
 * Checks the named target required by a screen edit row (read from row.target in commands.mjs).
 * Missing target -> 400; target no longer matches the selected block or page on screen -> 409.
 */
export function checkTarget(
  row: Row | undefined,
  given: {blockId?: string; pageId?: string},
  current: {blockId: string; pageId: string},
): {ok: true} | {ok: false; status: 400 | 409; error: string} {
  const need = rowTarget(row);
  if (!need) return {ok: true};
  if (need === 'block') {
    if (!given.blockId) return {ok: false, status: 400, error: word('agent.targetBlockRequired', 'en')};
    if (given.blockId === 'selection') return {ok: false, status: 400, error: word('agent.selectionRefused', 'en')};
    if (!current.blockId || given.blockId !== current.blockId) return {ok: false, status: 409, error: word('agent.targetBlockChanged', 'en')};
    return {ok: true};
  }
  if (!given.pageId) return {ok: false, status: 400, error: word('agent.targetPageRequired', 'en')};
  if (given.pageId !== current.pageId) return {ok: false, status: 409, error: word('agent.targetPageChanged', 'en')};
  return {ok: true};
}
