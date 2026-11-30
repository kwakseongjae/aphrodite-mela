// Build the application with an offline measurement page and a scope observer in a temporary copy.
// The production window configuration and locked native dependencies are used as-is.
import {execFileSync, spawn} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {tmpdir} from 'node:os';
import {basename, join, resolve} from 'node:path';
import assert from 'node:assert/strict';

assert.equal(process.platform, 'darwin', 'This probe needs the macOS WKWebView.');
const prepare = process.argv[2] === '--prepare';
let keepBundle = false;
const scratch = mkdtempSync(join(tmpdir(), 'aphrodite-web-drop-'));
try {
  const fixture = join(scratch, 'fixtures'), project = join(fixture, 'DropProbe');
  const page = join(scratch, 'dist'), native = join(scratch, 'src-tauri');
  const paths = ['.', 'DropProbe'];
  const file = (name, bytes) => {
    writeFileSync(join(fixture, name), bytes);
    paths.push(name);
  };
  for (const name of ['DropProbe/many', 'DropProbe/Child', 'DropProbe/Bundle.app/Contents', 'Neighbour']) {
    mkdirSync(join(fixture, name), {recursive: true});
    paths.push(name);
  }
  file('DropProbe/index.html', '<p>ROOT');
  file('DropProbe/second.htm', '<p>SECOND');
  file('DropProbe/Child/index.htm', '<p>CHILD');
  file('DropProbe/.hidden.html', '<p>HIDDEN');
  file('Neighbour/outside.html', '<p>OUTSIDE');
  file('DropProbe/Bundle.app/Contents/Info.plist', '<plist version="1.0"><dict><key>CFBundlePackageType</key><string>APPL</string></dict></plist>');
  paths.push('DropProbe/Bundle.app');
  for (const [name, target] of Object.entries({
    'inside-link.html': 'index.html', 'outside-link.html': '../Neighbour/outside.html',
    'outside-dir': '../Neighbour', 'broken-link.html': 'missing.html',
  })) {
    symlinkSync(target, join(project, name));
    paths.push('DropProbe/' + name);
  }
  for (let i = 0; i < 257; i++) file('DropProbe/many/' + i + '.txt', String(i));
  mkdirSync(join(project, 'RawLimit'));
  paths.push('DropProbe/RawLimit');
  file('DropProbe/RawLimit/visible.html', '<p>VISIBLE');
  for (let i = 0; i < 4096; i++) file('DropProbe/RawLimit/.hidden-' + i, '');
  file('DropProbe/large.bin', 'LARGE');
  truncateSync(join(project, 'large.bin'), 100 * 1024 * 1024 + 1);

  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html><meta charset="utf-8"><title>WKWebView drop measurement</title><pre id="report">Starting…</pre><script src="probe.js"></script>');
  cpSync('scripts/html-drop-probe/probe.js', join(page, 'probe.js'));
  cpSync('src-tauri', native, {recursive: true, filter: p => !['target', 'gen'].includes(basename(p))});
  const configPath = join(native, 'tauri.conf.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  assert.equal(config.app.windows[0].dragDropEnabled, false);
  config.identifier += '.drop-probe';
  writeFileSync(configPath, JSON.stringify(config));
  cpSync('scripts/html-drop-probe/scope.rs', join(native, 'src/drop_probe.rs'));
  cpSync('scripts/html-drop-probe/watch.rs', join(native, 'src/probe_watch.rs'));
  const main = join(native, 'src/main.rs');
  let source = readFileSync(main, 'utf8');
  for (const [anchor, replacement] of [
    ['mod agent;', 'mod drop_probe;\nmod agent;'],
    ['.setup(|app| {', '.setup(|app| {\n            drop_probe::observe(app);'],
    ['.run(|app, event| {', '.run(|app, event| {\n            if matches!(event, tauri::RunEvent::Exit) { drop_probe::finished(app); }'],
    ['look::window_look,', 'drop_probe::sample,\n            look::window_look,']
  ]) {
    assert.equal(source.split(anchor).length, 2, 'The probe hook needs updating: ' + anchor);
    source = source.replace(anchor, replacement);
  }
  writeFileSync(main, source);
  writeFileSync(join(scratch, 'paths.json'), JSON.stringify(paths));
  const target = process.env.CARGO_TARGET_DIR || join(scratch, 'target');
  execFileSync('cargo', ['build', '--locked', '--offline', '--features', 'tauri/custom-protocol',
    '--manifest-path', join(native, 'Cargo.toml'), '--target-dir', target], {stdio: 'inherit'});
  console.log('In Finder, use Go to Folder (⇧⌘G) to open', fixture);
  console.log('Drop index.html, then index.html + second.htm, then DropProbe, then outside-link.html separately. Close the probe when finished.');
  if (prepare) {
    const bundle = join(scratch, 'WK Drop Probe.app');
    const macos = join(bundle, 'Contents/MacOS');
    mkdirSync(macos, {recursive: true});
    cpSync(resolve(target, 'debug/aphrodite-mela'), join(macos, 'probe'));
    writeFileSync(join(bundle, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>probe</string>
<key>CFBundleName</key><string>WK Drop Probe</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIdentifier</key><string>${config.identifier}</string></dict></plist>`);
    for (const dir of [native, page, join(scratch, 'target')]) rmSync(dir, {recursive: true, force: true});
    console.log('Open', bundle, 'and remove the generated directory when finished:', scratch);
    keepBundle = true;
  } else {
    const child = spawn(resolve(target, 'debug/aphrodite-mela'), [], {
      stdio: ['ignore', 'pipe', 'inherit'], env: {...process.env, APHRODITE_PROBE_FIXTURE: fixture},
    });
    const startup = setTimeout(() => {
      console.error('No ready signal from the WKWebView document in 30 seconds.');
      child.kill('SIGKILL');
    }, 30_000);
    const stop = () => child.kill('SIGTERM');
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const lines = createInterface({input: child.stdout});
    lines.on('line', line => {
      console.log(line);
      if (line.startsWith('ready:')) clearTimeout(startup);
    });
    try {
      const status = await new Promise((ok, fail) => {
        child.once('error', fail);
        child.once('exit', (code, signal) => ok(code ?? signal));
      });
      assert.equal(status, 0, 'Drop probe exited before successful completion');
    } finally {
      clearTimeout(startup);
      lines.close();
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  }
} finally {
  if (!keepBundle) rmSync(scratch, {recursive: true, force: true});
}
