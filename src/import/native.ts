import {invoke} from '@tauri-apps/api/core';
import {refusal, type Dispatch} from '../agent/dispatch';
import type {StoredMedia} from '../free-page';
import type {GrantedFiles, Issue} from './html';
import type {ProjectSelection} from './plan';

type Chosen = {grant: string; names: string[]; overflow: number};
export function credential() {
  const shell = typeof window !== 'undefined' && (window as Window & {__APHRODITE_IMPORT__?: string}).__APHRODITE_IMPORT__;
  if (!shell) throw 'person_only';
  return shell;
}

const choices = new WeakMap<GrantedFiles,{grant:string; shell:string}>();
function files({grant, names, overflow}: Chosen, shell: string): GrantedFiles {
  const input = Object.freeze({overflow, names: Object.freeze(names),
    read: async (name: string, kind: 'document' | 'style' | 'script', limit: number) => new Uint8Array(await invoke<ArrayBuffer>('html_import_read', {shell, grant, name, kind, limit})),
    media: (name: string, limit: number) => invoke<StoredMedia & {receipt?: string}>('html_import_media', {shell, grant, name, limit}),
    finish: async (kept: string[], staged: (StoredMedia & {receipt?: string})[]) => {
      const accepted = new Set(kept);
      const receipts = staged.flatMap(f => f.receipt ? [[f.receipt, accepted.has(f.sha)]] : []);
      if (receipts.length) await invoke('html_import_finish', {shell, receipts});
    },
  });
  choices.set(input,{grant,shell});
  return input;
}

/** The native event is a wake-up only. The source and its authority arrive from Rust, never its payload. */
export async function takeGrantedHtml(): Promise<GrantedFiles[]> {
  const shell = credential();
  const chosen = await invoke<Chosen[]>('html_import_take', {shell});
  return chosen.map(item => files(item, shell));
}

type NativeSelection = {folders:(Chosen & {name:string; directory?:string; issues:Issue[]; unlisted?:Record<string,number>})[]; issues:Issue[]};
function selection(native: NativeSelection, shell: string): ProjectSelection {
  return {issues:native.issues, folders:native.folders.map(folder=>{
    const {grant} = folder;
    const {names,read} = files(folder,shell);
    return {name:folder.name, directory:folder.directory, names, read, overflow:folder.overflow, issues:folder.issues, unlisted:folder.unlisted,
      inspect:(name,limit)=>invoke<StoredMedia>('html_project_inspect',{shell,grant,name,limit}),
      check:()=>invoke<void>('html_project_check',{shell,grant}),
      publish:hashes=>invoke<void>('html_project_publish',{shell,grant,hashes}),
    };
  })};
}

/** A native multi-file or folder selection. Tree mode looks one folder further. */
export async function pickProjectHtml(mode: 'files'|'folder'|'tree', dispatch: Dispatch | undefined): Promise<ProjectSelection | null> {
  if (refusal(dispatch,'edit.import-html') || refusal(dispatch,'outside.import')) throw 'person_only';
  const shell = credential();
  const chosen = await invoke<NativeSelection | null>('html_project_pick',{shell,folder:mode!=='files',tree:mode==='tree'});
  return chosen && selection(chosen,shell);
}

/**
 * The one "폴더" row (0.3-L2a fix 2 #4): picked a folder deeper, it is a folder of projects when an inner folder holds pages;
 * otherwise the same grant is read again as one folder, so its inner folders are named as not looked through, as before.
 */
export async function pickFolderHtml(dispatch: Dispatch | undefined): Promise<ProjectSelection | null> {
  if (refusal(dispatch,'edit.import-html') || refusal(dispatch,'outside.import')) throw 'person_only';
  const shell = credential();
  const chosen = await invoke<NativeSelection | null>('html_project_pick',{shell,folder:true,tree:true});
  if (!chosen) return null;
  const [root, ...inner] = chosen.folders;
  if (!root || inner.some(folder => folder.names.length)) return selection(chosen,shell);
  return selection(await invoke<NativeSelection>('html_project_describe',{shell,grant:root.grant,tree:false}),shell);
}

/** Turn an existing pick or native OS handover into the same selection, on its original deadline. */
export async function describeHtmlChoice(input: GrantedFiles, tree = false): Promise<ProjectSelection> {
  const auth = choices.get(input);
  if (!auth) throw 'invalid_grant';
  return selection(await invoke<NativeSelection>('html_project_describe',{...auth,tree}),auth.shell);
}
