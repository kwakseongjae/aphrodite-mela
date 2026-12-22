/**
 * The guide an agent reads before touching anything.
 *
 * It lives in the app rather than in the client so there is one copy of it, and so it can say what is
 * true right now — which project is open, whether the door is open, who is holding the screen. An
 * agent that starts here should not have to guess at any of the rest.
 */
export type GuideStatus = {
  mode: 'design' | 'connected';
  holder: string | null;
  projectName: string;
  pageCount: number;
  /** Whether the person has chosen a page (src/choice/choice.ts), and what they keep the board as (src/workspace/kinds.ts). */
  choice: ChoiceStatus;
  /** The choice is one only a file says (src/choice/choice.ts Choice.elsewhere). */
  elsewhere?: boolean;
  kind?: BoardKind;
  canWrite: boolean;
  askedRecently: boolean;
  /** Omitted means the editor is open. Home is said explicitly. */
  screen?: 'home' | 'editor';
};

import type {ChoiceStatus} from '../choice/choice';
import type {BoardKind} from '../workspace/kinds';
import {playbook, toolList} from './playbook.mjs';
export {playbook, toolList};

const CHOICE_SAYS: Record<ChoiceStatus, string> = {none: ' · no page chosen now', chosen: ' · the person has chosen a page', needs_look: ' · the chosen page changed and needs the person\'s look', chosen_elsewhere: ' · a page was chosen in another copy, not here'};
const choiceSays = (s: GuideStatus) => s.elsewhere && s.choice === 'needs_look' ? `${CHOICE_SAYS.chosen_elsewhere}, and changed since` : CHOICE_SAYS[s.choice];

/** The guide plus what is true at this moment. */
export function guideFor(status: GuideStatus): string {
  const home = status.screen === 'home';
  const holder = home && !status.canWrite ? null : status.holder;
  const lines = [
    playbook,
    '',
    toolList,
    '',
    '## Right now',
    ...(home
      ? [`- The window is on Home, the list of projects. No page is open.${status.canWrite && status.projectName ? ` Last project: ${status.projectName}.` : ''}`]
      : [`- Project: ${status.projectName} · ${status.pageCount} page${status.pageCount === 1 ? '' : 's'}${choiceSays(status)}${status.kind === 'record' ? ' · a record: nobody changes it until the person reopens it' : status.kind === 'oneoff' ? ' · a one-off' : ''}`]),
    `- Mode: ${status.mode}${holder ? ` · the write lease is held by ${holder}` : ''}`,
  ];
  if (status.canWrite) {
    lines.push('- You may change the design. Send a whole change in one call.');
  } else if (status.askedRecently) {
    lines.push('- Editing is closed and a request is already on their screen. Tell the person what you want to do; do not ask again.');
  } else {
    lines.push('- Editing is closed. Call `aphrodite_request_connection` once, then tell the person what you would like to change.');
  }
  return lines.join('\n');
}

/** How long a refusal keeps the refused agent from asking again. A request still waiting has no clock. */
export const ASK_COOLDOWN_MS = 5 * 60 * 1000;

/** `id` names one request, so an answer given to the dialog on screen can only ever land on that request. */
export type AskState = {by: string; at: number; answered: 'pending' | 'allowed' | 'declined'; id?: string} | null;
export type AskOutcome =
  | {status: 'already-open'; message: string}
  | {status: 'asked'; message: string}
  | {status: 'waiting'; message: string}
  | {status: 'declined'; message: string};

/**
 * What to do with a request to connect. Pure, so the rule about how often an agent may ask is
 * testable and cannot drift: one prompt at a time, and a refusal holds for a while. `mode` is the
 * door as this caller meets it: connected only if the person has let this name (or anyone) in.
 */
export function considerAsk(caller: string, mode: GuideStatus['mode'], state: AskState, now: number): AskOutcome {
  if (mode !== 'design') {
    return {status: 'already-open', message: 'Connected mode is already on. You may change the design.'};
  }
  // An answered "yes" is spent: if the person later closed the door, asking again is fair. Only a
  // request still waiting, or one just refused, holds an agent back. A waiting one holds until the
  // person answers it, however long that takes: replacing it would put another name under their Allow.
  if (state?.answered === 'pending') {
    return {status: 'waiting', message: 'A request is already on their screen. Tell the person what you want to do rather than asking again.'};
  }
  if (state && now - state.at < ASK_COOLDOWN_MS && state.answered === 'declined' && state.by === caller) {
    return {status: 'declined', message: 'The person declined a moment ago. Do not ask again — tell them what you would like to change and let them decide.'};
  }
  return {status: 'asked', message: `Asked. The person now sees a request from "${caller}" and can allow it with one click. Tell them what you would like to change while they decide.`};
}

/**
 * Who the person has let in, remembered by name. It used to be one switch that lapsed after twelve
 * hours, so a person who had already said yes was asked again every morning. Now an agent they allow
 * is remembered — across restarts, with no clock — until they disconnect it, and only they can (see
 * `doorActions` in authority.ts). The connected mark stays up the whole time and ⌘Z undoes any edit.
 */
export const ALLOWED_KEY = 'aphrodite-allowed-agents';
/** Where the twelve-hour switch kept its deadline. Read nowhere now; cleared on launch. */
export const LEGACY_CONNECT_KEY = 'aphrodite-connect-until';
