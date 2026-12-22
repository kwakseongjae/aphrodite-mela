import {playbook, toolList} from '../../src/agent/playbook.mjs';

const notRunning = 'Aphrodite is not running. Ask the person to open the app, then try again.';
const messageBytes = 24*1024*1024;
export const protocol = {
  limits: {frameBytes:messageBytes, responseBytes:messageBytes, endpointBytes:64*1024, inFlight:32, queued:64, depth:96, structure:messageBytes/96, responseTree:messageBytes/64},
  busy: 'The Aphrodite call queue is full. Try again when a call finishes.',
  tooLarge: 'The Aphrodite response exceeds 24 MiB.',
  versions: ['2025-06-18', '2025-03-26', '2024-11-05'],
  instructions: [
    'Aphrodite is a local design workbench. Read the design contract before changing anything, and send a whole change as one aphrodite_apply_edits call so the person can undo it in one press.',
    'Choosing a page, and what a board is kept as, are the person\'s decision and no tool here can do it: ask them to choose.',
    'Editing needs the person to have opened the door; if a call comes back saying so, tell them rather than retrying.',
  ].join(' '),
  notRunning,
  offlineGuide: [playbook, toolList, '## Right now\n' + notRunning].join('\n\n'),
  timeout: 'Aphrodite did not answer in time. It may be busy or mid-dialog — ask the person to check the app.',
};
