// MockRuntime has no OS event injector. Give a temporary copy of the locked Tauri crate one
// test entry point to its actual window-event handler. The fixture uses the application's grants.
import {execFileSync} from 'node:child_process';
import {appendFileSync,cpSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import assert from 'node:assert/strict';

const manifest = ['--manifest-path','src-tauri/Cargo.toml'];
const host = execFileSync('rustc',['-vV'],{encoding:'utf8'}).match(/^host: (.+)$/m)[1];
const {packages} = JSON.parse(execFileSync('cargo',['metadata','--locked','--offline','--format-version=1','--filter-platform',host,...manifest],{maxBuffer:32*1024*1024}));
const crate = name => dirname(packages.find(p=>p.name===name).manifest_path);
const wry = readFileSync(join(crate('tauri-runtime-wry'),'src/lib.rs'),'utf8');
assert.match(wry,/if kind == WebviewKind::WindowContent\s*\{\s*WebviewMessage::SynthesizedWindowEvent\(SynthesizedWindowEvent::DragDrop\(event\)\)/);

const scratch = mkdtempSync(join(tmpdir(),'aphrodite-scope-'));
try {
  cpSync(crate('tauri'),join(scratch,'tauri'),{recursive:true});
  appendFileSync(join(scratch,'tauri/src/manager/window.rs'),`
impl<R: Runtime> Window<R> {
  pub fn measure_native_drop(&self, path: PathBuf) -> crate::Result<()> {
    on_window_event(self, &WindowEvent::DragDrop(DragDropEvent::Drop {
      paths: vec![path], position: PhysicalPosition::new(0., 0.)
    }))
  }
}`);
  cpSync('src-tauri',join(scratch,'src-tauri'),{recursive:true,filter:p=>!['gen','target'].includes(basename(p))});
  for (const name of ['scripts','src','docs','tests']) symlinkSync(resolve(name),join(scratch,name));
  const project = join(scratch,'src-tauri/Cargo.toml');
  appendFileSync(project,'\n[patch.crates-io]\ntauri = { path = "../tauri" }\n');
  const fixture = join(scratch,'src-tauri/src/import/drop_scope.rs');
  const source = readFileSync(fixture,'utf8');
  const call = `let web = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        web.as_ref().window().measure_native_drop(path.clone()).unwrap();`;
  const measured = source.replace(/let scopes = app.state::<tauri::scope::Scopes>\(\);[\s\S]*?\/\/ END TAURI DROP/,call);
  assert.notEqual(measured,source);
  writeFileSync(fixture,measured);
  execFileSync('cargo',['test','--offline','--manifest-path',project,'--target-dir',resolve('src-tauri/target'),'measure_native_drop_scope','--','--nocapture'],{stdio:'inherit'});
} finally {
  rmSync(scratch,{recursive:true,force:true});
}
