/**
 * Who may write, and who holds the write lease.
 *
 * Every command — over the loopback HTTP bridge or through `window.aphroditeAgent` — passes this
 * judgement before it runs, so a client's own permission prompt can never be the thing that gates a write:
 * the same request made with `curl` meets the same answer. Reading the open board is always allowed; writing needs
 * the person to have opened the door (Connected mode).
 */
import {agentCommandRefusal, agentControlRefusal, agentMayPress, defaultAgentControlRefusal, gradeOfKind, isPersonOnlyRow, kindsOfGrade, personOnlyRow, personRefusal, personalSkillRow, readNeedsAllowed} from './commands.mjs';
import {word} from '../ui/words';
import {CHOICE_ERROR} from '../choice/choice';
import {KIND_ERROR} from '../workspace/kinds';

export {isPersonOnlyRow};

export type Mode = 'design' | 'connected';
export type Holder = {label: string; since: number};
/**
 * `allowed` is who the person has let in: agent names they allowed when asked, or `*` for the switch
 * that opens the door to any agent. Left out, connected mode is open to any agent, as it was before
 * names were remembered.
 */
export type Authority = {mode: Mode; holder: Holder | null; now: number; allowed?: readonly string[]};
export type Verdict = {allow: true; hold: Holder | null} | {allow: false; status: 403 | 409 | 423; error: string; code?: string};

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
 * Actions only the person may run: choosing a page, its reason, taking it back and forgetting an earlier one; what a board is kept as and
 * reopening a record; and approving, which is gone and which older clients still name. The MCP server tells every client that no tool
 * can do them, and this is where the promise is kept, whatever door a command came through. The list names the
 * variants that exist; the prefixes catch the next one before anyone remembers to add it here.
 */
export const humanOnlyActions = ['choice-make', 'choice-reason', 'choice-withdraw', 'choice-forget', 'choice-forget-all', 'kind-set', 'kind-reopen', 'approve', 'approve-human-only', 'approve-export'] as const;
const humanOnlyNames = /^(?:human\.)?(?:choice|kind|approve)(?:$|[^a-z])/;
/** The gate's names for "this command would choose" and "this command would say what a board is kept as". They are no command kinds, so they can never be allowed. */
export const HUMAN_ONLY_KIND = 'choice';
export const BOARD_KIND = 'kind';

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
  return (humanOnlyActions as readonly string[]).includes(a) || a.startsWith('approve') || humanOnlyNames.test(a);
}
const humanOnlyKind = (action: unknown): string => typeof action === 'string' && /^(?:human\.)?kind/.test(action.trim().toLowerCase()) ? BOARD_KIND : HUMAN_ONLY_KIND;
/** What an agent that reaches for one of them is told. */
export function humanOnlyError(action: unknown): string {
  return humanOnlyKind(action) === BOARD_KIND ? KIND_ERROR : CHOICE_ERROR;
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
 * `reaches` names the control resolved by act or a palette query. Both follow the same person-only
 * and connection rules as a direct request for that action.
 */
export function gateFor(command: {kind: string; action?: string; format?: string; query?: string}, reaches?: string): string {
  const skill = personalSkillRow(reaches) ?? personalSkillRow(command.kind === 'command' ? command.query : command.action);
  if (skill) return skill;
  if (isHumanOnlyAction(reaches)) return humanOnlyKind(reaches);
  if (command.kind === 'act' && isHumanOnlyAction(command.action)) return humanOnlyKind(command.action);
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

export function personalSkillRefusal(row:string) {
  return {code:'person_only' as const, status:403 as const, error:`${row} is the person's to do, from their own screen. Tell them what you would like and let them press it.`};
}
export function personOnlyReply(actionName: string, rowId: string) {
  const name = `${actionName} on ${rowId}`, own = personRefusal(actionName);
  return {
    code: 'person_only' as const,
    status: 403 as const,
    error: own ? `${own.en} (${name}) Tell them what you would like and let them press it.` : `${name} is the person's to do, from their own screen. Tell them what you would like and let them press it.`,
  };
}

export type ScreenVerb = 'act' | 'command' | 'ui-act' | 'ui-command';
export type ScreenGateOutcome =
  | {allow: true; hold: Holder | null; action?: string}
  | {allow: false; status: 400 | 403 | 409 | 410 | 423; error: string; code?: string};

/** Picks the screen verb and its raw control/query input from an agent call, or undefined for non-screen kinds. */
export function screenVerbCall(kind: unknown, payload: unknown): {verb: ScreenVerb; input: string} | undefined {
  const raw = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  if (kind === 'act') return {verb: 'act', input: typeof raw.action === 'string' ? raw.action : ''};
  if (kind === 'command') return {verb: 'command', input: typeof raw.query === 'string' ? raw.query : ''};
  if (kind === 'ui' && raw.action === 'act') return {verb: 'ui-act', input: typeof raw.name === 'string' ? raw.name : ''};
  if (kind === 'ui' && raw.action === 'command') return {verb: 'ui-command', input: typeof raw.query === 'string' ? raw.query : ''};
  return undefined;
}

function personOnlyControlDecision(name: string): {allow: false; status: 403; code: 'person_only'; error: string} | undefined {
  const skill = personalSkillRow(name);
  if (skill) return {allow: false, ...personalSkillRefusal(skill)};
  if (isHumanOnlyAction(name)) return {allow: false, status: 403, code: 'person_only', error: humanOnlyError(name)};
  if (isDoorAction(name)) return {allow: false, status: 403, code: 'person_only', error: DOOR_ERROR};
  const theirs = personOnlyRow(name);
  if (theirs) return {allow: false, ...personOnlyReply(name, theirs)};
  return undefined;
}

/**
 * One order for the three screen verbs (`act`, `command`, and `ui` carrying `act` or `command`):
 * 1. A person-only decision named statically -> 403 with `code: 'person_only'`, whatever the door state.
 * 2. The door -> 423 for a caller that may not write, before input parsing or board state is read.
 * 3. `command` / `ui command` -> 403 with `agentCommandRefusal` (no palette is ever resolved for an agent);
 *    an `act` control without explicit `agentPress: true` -> 403 with its refusal sentence.
 * 4. Everything else (lease 409 or allow) as today.
 */
export function judgeScreenVerb(
  verb: ScreenVerb,
  input: string,
  caller: string,
  authority: Authority,
  beforeResolve?: () => {error: string; status: 400 | 410; code?: string} | undefined,
): ScreenGateOutcome {
  const trimmed = typeof input === 'string' ? input.trim().toLowerCase() : '';
  // Step 1: statically named person-only decision -> 403 person_only regardless of door state.
  if (trimmed) {
    const staticPerson = personOnlyControlDecision(trimmed);
    if (staticPerson) return staticPerson;
  }

  // Step 2: the door -> 423 before parsing or board state.
  const verbKind = verb === 'act' || verb === 'ui-act' ? 'act' : 'command';
  const door = judge(verbKind, caller, authority);
  if (!door.allow && door.status === 423) return door;

  // Optional input validation (surrogates, kebab-case, data keys, retired commands) after the door is open.
  const bad = beforeResolve?.();
  if (bad) return {allow: false, ...bad};

  // Step 3: agents never run palette commands, and default-refuse every act control not marked `agentPress: true`.
  if (verbKind === 'command') {
    return {allow: false, status: 403, error: agentCommandRefusal};
  }
  if (trimmed && !agentMayPress(trimmed)) {
    return {allow: false, status: 403, error: agentControlRefusal(trimmed) ?? defaultAgentControlRefusal};
  }

  // Step 4: lease check (409) or allow.
  if (!door.allow) return door;
  return {allow: true, hold: door.hold, ...(trimmed ? {action: trimmed} : {})};
}
export function judge(kind: string, caller: string, a: Authority): Verdict {
  // A connected writer still cannot make the person’s decisions.
  if (kind === HUMAN_ONLY_KIND || kind === BOARD_KIND) return {allow: false, status: 403, error: humanOnlyError(kind)};
  if (kind === DOOR_KIND) return {allow: false, status: 403, error: DOOR_ERROR};
  const personal = personalSkillRow(kind);
  if (personal) return {allow: false, ...personalSkillRefusal(personal)};
  const grade = gradeOfKind(kind);
  // A row graded human that is not one of those above is refused the same way.
  if (grade === 'human') return {allow: false, status: 403, error: humanOnlyError(kind)};
  if (grade === 'read') {
    if (readNeedsAllowed(kind)) {
      const who = normalizeCaller(caller);
      if (a.mode === 'design' || !mayWrite(who, a.allowed)) {
        return {allow: false, status: 423, error: word('agent.readNeedsConnection', 'en')};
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
      error: 'writing is off. Ask the person to turn on Connected mode — the switch in the home top row, or Connect an agent in the conversation panel with a project open. Reading the open board works without it.',
    };
  }
  const who = normalizeCaller(caller);
  if (!mayWrite(who, a.allowed)) {
    return {
      allow: false,
      status: 423,
      error: `writing is off for ${who}: the person has let other agents in, not this one. Call aphrodite_request_connection once and let them answer. Reading the open board works without it.`,
    };
  }
  const held = leaseHeld(a);
  if (!held || held.label === who) return {allow: true, hold: {label: who, since: a.now}};
  if (held.label === HUMAN) {
    return {allow: false, status: 409, error: 'the person is using the screen right now. Wait a few seconds and try again.'};
  }
  return {allow: false, status: 409, error: `the write lease is held by ${held.label}. Wait for it to become available.`};
}
