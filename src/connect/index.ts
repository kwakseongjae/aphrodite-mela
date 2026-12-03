import {invoke} from '@tauri-apps/api/core';
import {refusal, type Dispatch} from '../agent/dispatch';
import {connectWords} from '../ui/words';

export type ConnectTool = 'claude_code'|'codex'|'grok_build'|'antigravity'|'gemini_cli'|'claude_desktop';
type Language = 'ko'|'en';
export type ConnectCode = 'invalid_config'|'unsupported_layout'|'directory_missing'|'no_extended_attributes'|'ambiguous'
  |'outside_home'|'invalid_path'|'not_writable'|'io'|'changed'|'copy_only'|'confirmation_required'|'foreign_entry'
  |'no_entry'|'backup_exists'|'move_to_applications'|'sidecar_missing'|'unknown_location'|'worker_failed'|'window_destroyed'
  |'cli_not_found'|'cli_untrusted'|'cli_start_failed'|'cli_timeout'|'cli_output_limit'|'cli_get_failed'|'cli_unrecognized'
  |'cli_scope_unknown'|'registered'|'already_connected'|'removed'|'cli_add_failed'|'cli_remove_failed'|'repoint_restored'
  |'repoint_restore_failed'|'foreign_removed_add_failed'|'record_failed'|'registered_record_missing'|'cli_busy'
  |'backup_unavailable'|'tool_missing'|'person_only'|'config_too_large'|'unverified'|'staging_cleanup_failed';

export interface ConnectionCell {
  tool: ConnectTool; name: string; listed: boolean; extra: boolean; found: boolean; renamedFromCursor: boolean;
  reach: ('terminal'|'desktop'|'ide')[]; downloadUrl: string|null; version: string|null;
  entryExists: boolean|null; terminalViaCompatibility: boolean; connected: boolean|null; owned: boolean|null; pointsHere: boolean|null; notOurs: boolean|null; otherInstallation: boolean|null;
  recorded: boolean; connectionBasis: 'file'|'journal'|'lookup'; error: ConnectCode|null;
}
export interface Selection {tool: ConnectTool; confirmReplacement?: boolean; fingerprint?: string}
export interface ConnectionOutcome {
  tool: ConnectTool; state: 'connected'|'disconnected'|'failed'|'needs_confirmation';
  code: ConnectCode; diagnostics?: ConnectCode[]; needsRestart: boolean; fingerprint?: string;
}
export interface LimitRow {
  kind: string; scope: string|null; surface: string|null; percent: number; resetsAt: string|null; windowDurationMins: number|null;
}
export interface LimitReading {
  tool: ConnectTool; state: 'none'|'reading'|'rows'|'unreadable'; asOf: number|null; code: ConnectCode|null; rows: LimitRow[];
}

function credential(dispatch: Dispatch|undefined, row: string): string {
  if (refusal(dispatch, row)) throw 'person_only';
  const key = typeof window !== 'undefined' && (window as Window & {__APHRODITE_IMPORT__?: string}).__APHRODITE_IMPORT__;
  if (!key) throw 'person_only';
  return key;
}

export const connectionCells = () => invoke<ConnectionCell[]>('connect_cells');
export async function toolVersion(d: Dispatch|undefined, tool: ConnectTool, allowCli = false) {
  return invoke<string|null>('connect_version', {tool, allowCli, ...(allowCli && {shellKey:credential(d, 'human.tool-ask')})});
}
export async function readLimits(d: Dispatch|undefined, tool: ConnectTool, refresh = false) {
  return invoke<LimitReading>('connect_limits', {tool, refresh, ...(refresh && {shellKey:credential(d, 'human.tool-ask')})});
}
export async function inspectTool(d: Dispatch|undefined, tool: ConnectTool) {
  return invoke<ConnectionCell>('connect_inspect', {tool, shellKey:credential(d, 'human.tool-ask')});
}
export async function connectSelected(d: Dispatch|undefined, choices: Selection[]) {
  return invoke<ConnectionOutcome[]>('connect_selected', {choices, shellKey:credential(d, 'human.tool-connect')});
}
export async function reconnectTool(d: Dispatch|undefined, choice: Selection) {
  return invoke<ConnectionOutcome>('connect_reconnect', {choice, shellKey:credential(d, 'human.tool-repoint')});
}
export async function disconnectTool(d: Dispatch|undefined, tool: ConnectTool) {
  return invoke<ConnectionOutcome>('connect_disconnect', {tool, shellKey:credential(d, 'human.tool-remove')});
}

export function outcomeText(result: ConnectionOutcome, language: Language) {
  const message = result.state === 'failed' && (result.code === 'cli_timeout' || result.code === 'backup_unavailable')
    ? result.code : result.state;
  return connectWords[message][language] + (result.needsRestart ? ' ' + connectWords.restart[language] : '');
}

export async function otherToolPrompt(language: Language, getPath = () => invoke<string>('connect_prompt_path')) {
  const path = await getPath();
  const quoted = /^[A-Za-z0-9/_.-]+$/.test(path) ? path : "'" + path.replaceAll("'", "'\"'\"'") + "'";
  return connectWords.prompt[language].replace('{path}', () => quoted);
}
