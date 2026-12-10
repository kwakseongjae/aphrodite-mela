// The one place the shell reaches the site reader (src-tauri/src/site.rs) and the archive's site cards. Every call carries the
// shell credential, which only the app's own top frame holds; no agent route, tool or table row names any of these commands.
import {invoke} from '@tauri-apps/api/core';
import {refusal, type Dispatch} from '../agent/dispatch';
import type {StoredMedia} from '../free-page';
import {IMPORT_HTML} from '../import/html';
import {credential} from '../import/native';

export type Purpose = 'read' | 'bring';
export type Fetched = {address: string; finalAddress: string; mime: string; charset?: string | null; body: Uint8Array};
export type FetchedFile = StoredMedia & {address: string; finalAddress: string};
export type Staged = StoredMedia & {receipt?: string | null};
/** One reading: its page came with the opening, and every other address goes through the same session's budgets. */
export type SiteTransport = {
  style(address: string): Promise<Fetched>;
  file(address: string): Promise<FetchedFile>;
  media(sha: string): Promise<Uint8Array>;
  stage(shas: string[]): Promise<Staged[]>;
  finish(receipts: [string, boolean][]): Promise<void>;
  close(): Promise<void>;
};

/** Both rows the person's own reading of another site stands on; neither is an agent's. The native side checks the window and
 *  the credential, which an agent's command run inside this window would also pass, so the author is checked here, at every call. */
export const notPerson = (dispatch: Dispatch | undefined) => !dispatch || !!refusal(dispatch, IMPORT_HTML) || !!refusal(dispatch, 'outside.import');

type Wire = Omit<Fetched, 'body'> & {body: string};
const bytes = (base64: string) => Uint8Array.from(atob(base64), c => c.charCodeAt(0));
const fetched = ({body, ...rest}: Wire): Fetched => ({...rest, body: bytes(body)});

export async function openSite(address: string, purpose: Purpose, dispatch: Dispatch | undefined): Promise<{page: Fetched; transport: SiteTransport}> {
  if (notPerson(dispatch)) throw 'person_only';
  const shell = credential();
  const {session, ...page} = await invoke<Wire & {session: string}>('site_open', {shell, address, purpose});
  const transport: SiteTransport = Object.freeze({
    style: async (address: string) => fetched(await invoke<Wire>('site_style', {shell, session, address})),
    file: (address: string) => invoke<FetchedFile>('site_file', {shell, session, address}),
    media: async (sha: string) => new Uint8Array(await invoke<ArrayBuffer>('site_media', {shell, session, sha})),
    stage: (shas: string[]) => invoke<Staged[]>('site_stage', {shell, session, shas}),
    finish: (receipts: [string, boolean][]) => invoke<void>('site_finish', {shell, session, receipts}),
    close: () => invoke<void>('site_close', {shell, session}),
  });
  return {page: fetched(page), transport};
}

export async function keepCard(item: Record<string, unknown>, card: unknown, dispatch: Dispatch | undefined, project?: string) {
  if (notPerson(dispatch)) throw 'person_only';
  return invoke<Record<string, unknown>>('references_card_keep', {shell: credential(), item, card, project});
}

export async function readCard(id: string, dispatch: Dispatch | undefined, project?: string) {
  if (notPerson(dispatch)) throw 'person_only';
  return invoke<unknown>('references_card', {shell: credential(), id, project});
}
