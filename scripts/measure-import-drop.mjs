// Run against the resolved, offline Cargo sources. Fail closed if Tauri changes either the
// selected event route or its scope update. The fixture runs that update on real Tauri Scopes.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import assert from 'node:assert/strict';
const manifest = ['--manifest-path','src-tauri/Cargo.toml','--locked','--offline'];
const {packages} = JSON.parse(execFileSync('cargo',['metadata','--format-version=1','--filter-platform','aarch64-apple-darwin',...manifest],{maxBuffer:32*1024*1024}));
function source(crate, file) {
  return readFileSync(join(dirname(packages.find(p=>p.name===crate).manifest_path),file),'utf8');
}
assert.match(source('tauri-runtime-wry','src/lib.rs'),/if kind == WebviewKind::WindowContent\s*\{\s*WebviewMessage::SynthesizedWindowEvent\(SynthesizedWindowEvent::DragDrop\(event\)\)/);
const handler = source('tauri','src/manager/window.rs').split('DragDropEvent::Drop { paths, position } => {')[1].split('let payload')[0];
const fixture = readFileSync('src-tauri/src/import/drop_scope.rs','utf8').split('// BEGIN TAURI DROP')[1].split('// END TAURI DROP')[0];
const compact = s => s.replace(/\s+/g,'');
assert.equal(compact(handler),compact('let scopes = window.state::<Scopes>(); for path in paths {'+fixture+'}'));
execFileSync('cargo',['test',...manifest,'measure_native_drop_scope','--','--nocapture'],{stdio:'inherit'});
