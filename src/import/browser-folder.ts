import {sniffBoardFile, type StoredMedia} from '../free-page';
import {MAX_TEXT_BYTES} from './document';
import type {Issue} from './html';
import {folderOrProjects, type ProjectFolder, type ProjectSelection} from './plan';
import {treePath} from './references';

const MAX_ENTRIES = 4096;
const MAX_PROJECTS = 200;
const ASSET_EXT = /\.(?:css|js|mjs|cjs|png|jpe?g|gif|webp|mp4|webm|ogg|wav|mp3|woff2?|ttf|otf)$/i;

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Build a ProjectSelection from a browser <input webkitdirectory> FileList so folder and tree flows work outside Tauri too. */
export function selectionFromBrowserDirectory(
  files: readonly File[],
  tree: boolean,
  publishFile: (blob: Blob) => Promise<StoredMedia>,
): ProjectSelection {
  if (!files.length) return {folders: [], issues: []};
  const firstRel = files[0].webkitRelativePath || files[0].name;
  const rootName = firstRel.split('/')[0] || 'Folder';
  const map = new Map<string, File>();
  const topNames: string[] = [];
  const topIssues: Issue[] = [];
  const childDirs = new Map<string, {names: string[]; issues: Issue[]; deeper: Set<string>; entries: number}>();
  const rootDeeper = new Set<string>();
  let rootEntries = 0;

  for (const file of files) {
    const rawRel = file.webkitRelativePath || `${rootName}/${file.name}`;
    const parts = rawRel.split('/').filter(Boolean);
    const relParts = parts[0] === rootName ? parts.slice(1) : parts;
    if (!relParts.length) continue;
    if (relParts.some(p => p.startsWith('.'))) {
      if (relParts.length === 1) topIssues.push({name: relParts[0], code: 'hidden'});
      continue;
    }
    const relPath = relParts.join('/');
    map.set(relPath, file);

    if (relParts.length === 1) {
      if (++rootEntries > MAX_ENTRIES) return {folders: [], issues: [{name: rootName, code: 'folder_limit'}]};
      if (/\.html?$/i.test(relParts[0])) topNames.push(relParts[0]);
      else topIssues.push({name: relParts[0], code: ASSET_EXT.test(relParts[0]) ? 'unreferenced' : 'not_html'});
      continue;
    }

    const sub = relParts[0];
    if (!tree) {
      if (!rootDeeper.has(sub)) {
        rootDeeper.add(sub);
        if (++rootEntries > MAX_ENTRIES) return {folders: [], issues: [{name: rootName, code: 'folder_limit'}]};
      }
      continue;
    }

    if (!childDirs.has(sub)) {
      if (++rootEntries > MAX_ENTRIES) return {folders: [], issues: [{name: rootName, code: 'folder_limit'}]};
      childDirs.set(sub, {names: [], issues: [], deeper: new Set(), entries: 0});
    }
    const bucket = childDirs.get(sub)!;
    if (relParts.length === 2) {
      if (++bucket.entries > MAX_ENTRIES) continue;
      if (/\.html?$/i.test(relParts[1])) bucket.names.push(relParts[1]);
      else bucket.issues.push({name: relParts[1], code: ASSET_EXT.test(relParts[1]) ? 'unreferenced' : 'not_html'});
    } else if (!bucket.deeper.has(relParts[1])) {
      bucket.deeper.add(relParts[1]);
      bucket.issues.push({name: relParts[1], code: 'depth_limit'});
    }
  }

  const makeFolder = (name: string, names: string[], issues: Issue[], directory?: string): ProjectFolder => {
    const staged = new Map<string, File>();
    const resolveKey = (rel: string) => (directory !== undefined ? treePath(directory, rel) : rel);
    return {
      name,
      ...(directory !== undefined ? {directory} : {}),
      names: [...names].sort(),
      issues,
      overflow: 0,
      async read(file, _kind, limit) {
        const hit = map.get(resolveKey(file));
        if (!hit) throw 'missing';
        if (hit.size > MAX_TEXT_BYTES) throw 'too_large';
        if (hit.size > limit) throw 'read_limit';
        return new Uint8Array(await hit.arrayBuffer());
      },
      async inspect(file, limit) {
        const hit = map.get(resolveKey(file));
        if (!hit) throw 'missing';
        if (hit.size > limit) throw 'copy_limit';
        const bytes = new Uint8Array(await hit.arrayBuffer());
        if (!bytes.length) throw 'empty';
        const mime = sniffBoardFile(bytes);
        if (!mime) throw 'unsupported';
        const sha = await sha256Hex(bytes);
        staged.set(sha, hit);
        return {sha, bytes: bytes.length, mime};
      },
      async publish(hashes) {
        for (const sha of hashes) {
          const hit = staged.get(sha);
          if (hit) await publishFile(hit);
        }
      },
      async check() {},
    };
  };

  // Only inner folders that hold pages are projects, as the native scan counts them (0.3-L2a fix 2 #4).
  if (tree && [...childDirs.values()].filter(bucket => bucket.names.length).length > MAX_PROJECTS) return {folders: [], issues: [{name: rootName, code: 'project_limit'}]};
  const folders: ProjectFolder[] = [makeFolder(rootName, topNames, topIssues)];
  const selectionIssues: Issue[] = [];
  if (tree) {
    for (const dirName of [...childDirs.keys()].sort()) {
      const bucket = childDirs.get(dirName)!;
      if (bucket.entries > MAX_ENTRIES) {
        selectionIssues.push({name: dirName, code: 'folder_limit'});
        continue;
      }
      folders.push(makeFolder(dirName, bucket.names, bucket.issues, dirName));
    }
  }
  return {folders, issues: selectionIssues};
}

/** The one "폴더" row in the browser: a folder of projects when an inner folder holds pages, otherwise the folder alone as one board. */
export function folderSelection(files: readonly File[], publishFile: (blob: Blob) => Promise<StoredMedia>): ProjectSelection {
  const deeper = selectionFromBrowserDirectory(files, true, publishFile);
  return folderOrProjects(deeper) === deeper ? deeper : selectionFromBrowserDirectory(files, false, publishFile);
}
