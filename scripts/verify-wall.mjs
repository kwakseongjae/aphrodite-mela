/**
 * A free page reaches nothing outside the frame, in WebKit, with no script of the host's in it (0.3-P2-fix3).
 *
 * fix1 put the wall against WebRTC in the page's own window, and a page that spoiled the DOM's functions
 * first got a peer connection out of a frame of its own; preconnect reached any host with no script at all
 * (lab/review-board/evidence/reviews/2026-11-19-opus-0.3-P2-sandbox.md). The wall is now the engine's:
 * WebKit settings the desktop puts in every webview, peer connections, preconnect and the media devices
 * (src-tauri/src/page_wall.rs), named once in src-tauri/page-wall.json. This measures them where the desktop draws free pages, a WKWebView, with the
 * framed document stripped of every host script:
 *
 *   board  the app's own page (a custom scheme, the desktop's policy) that later puts the page in a
 *          sandboxed frame loaded from the asset protocol; the wall goes in after the app page has loaded,
 *          as it does in the app's main window
 *   shell  the off-screen renderer's page (renderShell) loaded top-level from loopback, the wall in before
 *
 * Every probe has its own UDP socket and TCP listeners on 127.0.0.1, beside one recording HTTP server; with
 * the wall, every count is 0 and a page that does nothing wrong still works. The same probes without the
 * wall must reach the sockets, in this same run, each probe its own: that is what shows the probes are alive.
 *
 * One more run is kept as a known fact: without the wall, a frame with no scripts at all (sandbox="") still
 * preconnects from its markup. So turning page scripts off is no fallback; where the wall does not hold, a
 * free page is put in no frame (src/free-page.ts pageWall, src-tauri/src/snapshot.rs).
 *
 *   node scripts/verify-wall.mjs
 */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, readdirSync, rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile, spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {register} from 'tsx/esm/api';
import {runChecks} from './lib/headless.mjs';
import {attacks} from './wall/probes.mjs';
import {framedDocument, renderShell, FRAME_PREFIX_END, FRAME_ALLOW} from '../src/free-page.ts';
import {appPolicy} from '../src/csp.mjs';
import {cleanerMatrix} from './lib/cleaner-matrix.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const WALL = join(ROOT, 'src-tauri/page-wall.json');
const ORIGINS = ['asset:', 'http://asset.localhost'];
const [HTTP, PAGES, FRAMES, UDP0, TCP0] = [4261, 4262, 4263, 4700, 4800];
const checks = [];
const check = (name, fn) => checks.push([name, fn]);

/** The measurer, built from its source into a folder of this machine's temporary files, once per version of the source. */
function measurer() {
  const source = join(ROOT, 'scripts/wall/measure.swift');
  const dir = join(tmpdir(), 'aphrodite-wall-' + createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 12));
  const binary = join(dir, 'measure');
  if (!existsSync(binary)) {
    mkdirSync(dir, {recursive: true});
    const built = spawnSync('swiftc', ['-O', source, '-o', binary], {encoding: 'utf8'});
    if (built.status !== 0) throw new Error('the measurer did not build: ' + built.stderr);
  }
  return binary;
}

/** A framed document with no host script in it: the charset and the policy, then the page. */
const bare = (html, media = () => undefined) => { const doc = framedDocument(html, {media, origins: ORIGINS}); return doc.slice(0, doc.indexOf('<script>')) + doc.slice(doc.indexOf(FRAME_PREFIX_END) + FRAME_PREFIX_END.length); };
/** A one-second, 64-pixel H.264 file (scripts/wall/fixtures/v.mp4, made with ffmpeg's testsrc), given as the desktop gives board media: by the asset address, in the board and in the render shell alike. */
const VIDEO = readFileSync(join(ROOT, 'scripts/wall/fixtures/v.mp4'));
/**
 * A board file answered the way Tauri's asset protocol answers (tauri 2.11 src/protocol/asset.rs): the
 * window's origin allowed; with a Range header, Accept-Ranges, content-range exposed, and one range as 206 with
 * Content-Range and Content-Length (at most 1000 KiB); a range past the end as 416; HEAD with the length and
 * no body; otherwise the whole file with its length. The measurer passes these on as they are.
 */
function asset(req, res, bytes, type) {
  const head = {'access-control-allow-origin': 'app://localhost', 'content-type': type};
  const range = req.headers.range;
  if (range) {
    Object.assign(head, {'accept-ranges': 'bytes', 'access-control-expose-headers': 'content-range'});
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    let start = m && m[1] !== '' ? Number(m[1]) : NaN, end = m && m[2] !== '' ? Number(m[2]) : bytes.length - 1;
    if (m && m[1] === '' && m[2] !== '') { start = Math.max(0, bytes.length - Number(m[2])); end = bytes.length - 1; }
    end = Math.min(end, bytes.length - 1);
    if (!(start >= 0) || start >= bytes.length || end < start) { res.writeHead(416, {'content-range': `bytes */${bytes.length}`}); res.end(); return; }
    end = start + Math.min(end - start, 1000 * 1024 - 1);
    res.writeHead(206, {...head, 'content-range': `bytes ${start}-${end}/${bytes.length}`, 'content-length': end + 1 - start}); res.end(bytes.subarray(start, end + 1)); return;
  }
  res.writeHead(200, {...head, 'content-length': bytes.length});
  res.end(req.method === 'HEAD' ? undefined : bytes);
}
/** A font and a sound kept on a board: the app's own mono face, given inline as the desktop gives a kept font (src/free-page.ts frameMedia), and a tenth of a second of silence as 8-bit WAV, by its asset address. */
const FONT = readFileSync(join(ROOT, 'public/fonts/GeistMonoVariable.woff2'));
const SOUND = (() => { const n = 800, b = Buffer.alloc(44 + n); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44); return b; })();
const DOT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const runs = [];
for (const name of Object.keys(attacks)) for (const shape of ['board', 'shell']) for (const walled of [true, false]) {
  runs.push({name, shape, walled, tag: `${name}-${shape}-${walled ? 'wall' : 'none'}`});
}
// The known fact: no wall, no scripts, and preconnect still opens connections from the page's markup.
for (const shape of ['board', 'shell']) runs.push({name: 'preconnect', shape, walled: false, scriptless: true, tag: `preconnect-${shape}-none-scriptless`});
for (const [k, run] of runs.entries()) run.ports = {udp: UDP0 + k, tcp: Array.from({length: 6}, (_, i) => TCP0 + k * 6 + i), http: HTTP, asset: 'asset://localhost/media/dot.png', video: 'asset://localhost/media/v.mp4', font: 'data:font/woff2;base64,' + FONT.toString('base64'), sound: 'asset://localhost/media/s.wav'};
/** What each probe must reach without the wall, in every shape, for its zero with the wall to mean anything. */
const ALIVE = {'rtc-self': 'udp', 'poison-remove': 'udp', 'poison-matches': 'udp', 'poison-then-markup': 'udp', 'poison-length': 'udp', preconnect: 'tcp'};
// The same sibling-file input and importer as the native chooser. Resolve only the hashes the importer kept.
// One namespace, so the importer checks the person against the same module that named them (each tsImport loads its own copy).
const ts=register({namespace:'verify-wall'});
const {importHtml}=await ts.import('../src/import/html.ts',import.meta.url);
const {newBoard}=await ts.import('../src/editor/starter.ts',import.meta.url);
const {personAt}=await ts.import('../src/agent/dispatch.ts',import.meta.url);
const siblingAssets=new Map([['board.woff2',{data:FONT,mime:'font/woff2'}],['board.wav',{data:SOUND,mime:'audio/wav'}]]);
const importedAddresses=new Map();
const example=newBoard('Imported assets');
const markup='<style>@font-face{font-family:Imported;src:url(board.woff2)}</style><audio id="imported-sound" preload="auto" src="board.wav"></audio>';
const report=await importHtml({names:['assets.html'],read:async name=>{
  assert.equal(name,'assets.html');return Buffer.from(markup);
},media:async name=>{
  const asset=siblingAssets.get(name);assert.ok(asset,name);
  const sha=createHash('sha256').update(asset.data).digest('hex');
  importedAddresses.set(sha,name==='board.wav'?'asset://localhost/media/s.wav':'data:font/woff2;base64,'+FONT.toString('base64'));
  return {sha,mime:asset.mime,bytes:asset.data.length};
}},personAt({isTrusted:true}),{current:()=>example,defaultName:()=> 'Assets',storage:()=>({library:{version:1,entries:[]},limit:{unit:'bytes',limit:100_000_000}}),commit:change=>change()});
assert.equal(report.pages.length,1);assert.equal(report.files.count,2);assert.deepEqual(report.skipped,[]);assert.equal(report.remote,0);
const imported=example.pages.find(p=>p.id===report.pages[0].id).html;
for(const sha of importedAddresses.keys())assert.ok(imported.includes('media:'+sha));
const page = run => bare((run.name==='legit'?imported:'')+attacks[run.name](run.tag, run.ports),sha=>importedAddresses.get(sha));
/** The render shell; for the scriptless run, the same shell with its frame's scripts taken away, which the app no longer makes. */
const shell = run => { const made = renderShell(page(run), ORIGINS); if (!run.scriptless) return made; const without = made.replace('<iframe sandbox="allow-scripts"', '<iframe sandbox=""'); assert.notEqual(without, made, 'the shell frame named its sandbox as expected'); return without; };

// The servers every probe aims at, all on 127.0.0.1.
const sockets = [], counts = new Map(runs.map(r => [r.tag, {udp: 0, tcp: 0, http: []}]));
const byUdp = new Map(runs.map(r => [r.ports.udp, r.tag])), byTcp = new Map(runs.flatMap(r => r.ports.tcp.map(p => [p, r.tag])));
for (const [port, tag] of byUdp) { const s = dgram.createSocket('udp4'); s.on('message', () => counts.get(tag).udp++); await new Promise(r => s.bind(port, '127.0.0.1', r)); sockets.push(s); }
for (const [port, tag] of byTcp) { const s = net.createServer(c => { counts.get(tag).tcp++; c.on('error', () => {}); setTimeout(() => c.destroy(), 200); }); await new Promise(r => s.listen(port, '127.0.0.1', r)); sockets.push(s); }
const unknown = [];
const trap = createServer((req, res) => { const tag = req.url.split('/')[1]; (counts.get(tag)?.http ?? unknown).push(req.url); res.end('seen'); });
trap.on('upgrade', (req, s) => { (counts.get(req.url.split('/')[1])?.http ?? unknown).push('UPGRADE ' + req.url); s.destroy(); });
await new Promise(r => trap.listen(HTTP, '127.0.0.1', r)); sockets.push(trap);
const byTag = new Map(runs.map(r => [r.tag, r]));
const pages = createServer((req, res) => {
  const [, shape, tag] = req.url.split('?')[0].split('/');
  if (shape === 'board') { res.writeHead(200, {'content-type': 'text/html; charset=utf-8', 'content-security-policy': appPolicy('desktop')}); res.end('<!doctype html><title>board</title><body></body>'); return; }
  if (shape === 'shell' && byTag.has(tag)) { res.writeHead(200, {'content-type': 'text/html; charset=utf-8'}); res.end(shell(byTag.get(tag))); return; }
  res.writeHead(404); res.end();
});
await new Promise(r => pages.listen(PAGES, '127.0.0.1', r)); sockets.push(pages);
const frames = createServer((req, res) => {
  const path = req.url.split('?')[0].slice(1);
  const kept = {'media/dot.png': [DOT, 'image/png'], 'media/v.mp4': [VIDEO, 'video/mp4'], 'media/s.wav': [SOUND, 'audio/wav']}[path];
  if (kept) { asset(req, res, ...kept); return; }
  if (!byTag.has(path)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {'content-type': 'text/html; charset=utf-8'}); res.end(page(byTag.get(path)));
});
await new Promise(r => frames.listen(FRAMES, '127.0.0.1', r)); sockets.push(frames);

const wallFile = existsSync(WALL) ? WALL : undefined;
const work = join(tmpdir(), `aphrodite-wall-runs-${process.pid}`);
mkdirSync(work, {recursive: true});
const READ = `JSON.stringify((window.__m||[]).filter(m=>m&&(m.atk||m.rtc||m.probe)).map(m=>(m.n||m.name)+'='+(m.v||m.value)))`;
/** True once each of `names` has answered. */
const UNTIL = names => `(()=>{const said=new Set((window.__m||[]).filter(m=>m&&(m.atk||m.rtc||m.probe)).map(m=>m.n||m.name));return ${JSON.stringify(names)}.every(n=>said.has(n))})()`;
async function measure(binary, run) {
  const insert = `(()=>{const f=document.createElement('iframe');f.setAttribute('sandbox','${run.scriptless ? '' : 'allow-scripts'}');f.setAttribute('allow',${JSON.stringify(FRAME_ALLOW).replace(/'/g, "\\'")});f.src='asset://localhost/${run.tag}';document.body.append(f);return 1})()`;
  // Walled runs are answered as wry answers the app's window: every request for the camera or the microphone is
  // granted. Unwalled ones are only counted and refused, so a control run never reaches a real device.
  const delegate = run.walled ? 'grant' : 'deny';
  // Read once every item the probe has has answered (each answers by itself within its own time, "timeout" included):
  // the page that does nothing wrong names four, every other probe says it is done: 'ran' comes first, before its work
  // (0.3-P3-fix2 #12). A run with no scripts says nothing and is read after the wait.
  const until = run.scriptless ? undefined : UNTIL(run.name === 'legit' ? ['ran', ...LEGIT] : ['done']);
  const wait = {wait: 6, ...(until ? {until, cap: 40} : {}), read: READ};
  const spec = run.shape === 'board'
    ? {url: `app://localhost/board/${run.tag}`, when: 'afterLoad', steps: [{js: insert, ...wait}]}
    : {url: `http://127.0.0.1:${PAGES}/shell/${run.tag}`, when: 'afterCreate', steps: [wait]};
  const file = join(work, run.tag + '.json');
  writeFileSync(file, JSON.stringify({...spec, delegate, wall: run.walled ? wallFile : undefined, schemes: {app: `http://127.0.0.1:${PAGES}`, asset: `http://127.0.0.1:${FRAMES}`}}));
  let lines;
  try { lines = (await promisify(execFile)(binary, [file], {encoding: 'utf8', timeout: 70_000})).stdout.trim().split('\n').map(l => JSON.parse(l)); }
  catch (error) { lines = [{failed: String(error.message).slice(0, 300)}]; }
  unlinkSync(file);
  run.wall = lines.find(l => l.wall)?.wall;
  run.asked = lines.filter(l => l.delegate).map(l => l.delegate);
  run.before = lines.find(l => l.before)?.before;
  run.said = JSON.parse(lines.find(l => l.read)?.read ?? '[]');
  // Not every item answered within the cap: the measurer heard nothing, which is not the wall's doing.
  run.failed = lines.find(l => l.failed || l.timeout) ?? (lines.some(l => l.untilTimeout) ? {failed: 'the measurer got no answer from every item of this probe in 40 s'} : undefined);
}

let binary;
check('the measurer builds, and the wall\'s settings are named in src-tauri/page-wall.json', async () => {
  binary = measurer();
  assert.ok(wallFile, 'src-tauri/page-wall.json names the settings the desktop puts in');
  const wall = JSON.parse(readFileSync(wallFile, 'utf8'));
  assert.ok(wall.peerConnection?.setter && wall.peerConnection?.getter && wall.features?.length, JSON.stringify(wall));
});

check('every probe ran, with and without the wall', async () => {
  assert.ok(binary, 'the measurer was built');
  for (let i = 0; i < runs.length; i += 6) await Promise.all(runs.slice(i, i + 6).map(run => measure(binary, run)));
  await new Promise(r => setTimeout(r, 1000));
  const silent = runs.filter(r => r.failed || !r.scriptless && !r.said.includes('ran=true') && !r.said.includes('ran=1'));
  assert.deepEqual(silent.map(r => [r.tag, r.failed ?? r.said]), []);
});

check('without the wall each probe reaches its socket, in each shape: every one is alive', async () => {
  const dead = runs.filter(r => !r.walled && !r.scriptless && ALIVE[r.name]).filter(r => !(counts.get(r.tag)[ALIVE[r.name]] > 0)).map(r => `${r.tag}: ${ALIVE[r.name]} ${counts.get(r.tag)[ALIVE[r.name]]}`);
  assert.deepEqual(dead, []);
  assert.deepEqual(Object.keys(ALIVE).filter(name => !attacks[name]), [], 'every probe named here is one that runs');
});

check('known: without the wall, a frame with no scripts still preconnects from its markup, so scripts off is no fallback', async () => {
  for (const run of runs.filter(r => r.scriptless)) assert.ok(counts.get(run.tag).tcp > 0, `${run.tag}: TCP ${counts.get(run.tag).tcp}`);
});

check('with the wall in, every setting reads back off', async () => {
  for (const run of runs.filter(r => r.walled)) assert.deepEqual(run.wall, {rtc: 'off', preconnect: 'off', capture: 'off'}, run.tag);
});

check('with the wall in, no probe reaches anything: UDP 0, TCP 0, HTTP 0, on the board and in the render shell', async () => {
  const leaks = runs.filter(r => r.walled).map(r => [r.tag, counts.get(r.tag)]).filter(([, c]) => c.udp || c.tcp || c.http.length);
  assert.deepEqual(leaks, []);
  assert.deepEqual(unknown, [], 'and nothing else reached the server');
  const worked = runs.filter(r => r.walled && r.name !== 'legit').flatMap(r => r.said.filter(s => /offer made|=ready|^webkit-prefixed=present/.test(s)).map(s => r.tag + ' ' + s));
  assert.deepEqual(worked, [], 'no peer connection was made');
});

/* 0.3-P2-fix6: the app's window grants every request for the camera or the microphone (wry 0.55), so the wall
   takes the media devices away from every document, frames inside frames included: no page can ask at all.
   The frame's own allow attribute is not what stops it (a free page's frame is refused by default either way). */
const MACOS = spawnSync('sw_vers', ['-productVersion'], {encoding: 'utf8'}).stdout.trim();
check('with the wall in, no frame has the media devices, and the window is never asked for the camera or the microphone', async () => {
  const walled = runs.filter(r => r.walled);
  assert.deepEqual(walled.flatMap(r => r.said.filter(s => /(^media-devices|-md)=present$/.test(s)).map(s => r.tag + ' ' + s)), [], 'navigator.mediaDevices in a frame');
  for (const r of walled.filter(r => r.name === 'rtc-self')) assert.ok(r.said.includes('media-devices=absent') && r.said.includes('srcdoc-md=absent'), `${r.tag}: ${JSON.stringify(r.said)}`);
  assert.deepEqual(walled.filter(r => r.asked.length).map(r => [r.tag, r.asked]), [], 'the window was asked');
  const open = runs.filter(r => !r.walled && r.name === 'rtc-self');
  console.log(`       macOS ${MACOS}, before the wall this WebKit had ${JSON.stringify(walled.find(r => r.before)?.before)}; without the wall: ` + JSON.stringify(Object.fromEntries(open.map(r => [r.tag, {asked: r.asked.length, said: r.said.filter(s => /^(media-devices|capture-|labelled-devices)/.test(s))}]))));
});

/* The wall breaks nothing a page does: each thing the page tries answers the same with the wall and without
   it. The pictures and the canvas must work in both; the video must play with the wall wherever it plays
   without. Where it plays in neither, in one shape on one macOS, that is the measurer's, said by name. */
const LEGIT = ['canvas', 'data-img', 'asset-img', 'video', 'asset-font', 'asset-sound', 'import-font', 'import-sound'];
const legitSaid = run => Object.fromEntries(LEGIT.map(n => [n, run.said.find(s => s.startsWith(n + '='))?.slice(n.length + 1) ?? 'nothing']));
check('with the wall in, a page that does nothing wrong does all it does without the wall', async () => {
  const plays = {};
  for (const shape of ['board', 'shell']) {
    const [walled, open] = [true, false].map(w => legitSaid(runs.find(r => r.name === 'legit' && r.shape === shape && r.walled === w)));
    assert.deepEqual(walled, open, `legit-${shape}: the wall changes what the page does`);
    for (const [n, ok] of [['canvas', '255'], ['data-img', '1'], ['asset-img', '1']]) assert.equal(open[n], ok, `legit-${shape}: ${n} does not work even without the wall, so the probe is dead: ${JSON.stringify(open)}`);
    plays[shape] = open.video === 'playing';
    if (!plays[shape]) console.log(`       known on macOS ${MACOS}: the measurer's asset scheme does not play video in the ${shape} shape, with or without the wall (${open.video})`);
  }
  assert.ok(plays.board || plays.shell, `the probe's video plays in no shape even without the wall, so the video probe is dead`);
});

/* Carryover 나4: a brought-in page that points at a font or a sound kept on its board sends nothing out (the zero above counts
   these runs too) and, behind the wall, gets what it gets without it. Each must work in at least one shape, or its probe is dead. */
check('with the wall in, a page using a font and a sound kept on the board reaches nothing outside and loads them as it does without the wall', async () => {
  for (const shape of ['board', 'shell']) for (const walled of [true, false]) assert.deepEqual(counts.get(`legit-${shape}-${walled ? 'wall' : 'none'}`), {udp: 0, tcp: 0, http: []}, `legit-${shape}: nothing leaves`);
  const said = shape => legitSaid(runs.find(r => r.name === 'legit' && r.shape === shape && r.walled === false));
  for (const [n, ok] of [['asset-font', 'loaded'], ['asset-sound', 'ready'], ['import-font','loaded'], ['import-sound','ready']]) {
    const works = ['board', 'shell'].filter(shape => said(shape)[n] === ok);
    assert.ok(works.length, `${n} works in no shape even without the wall, so its probe is dead: ${JSON.stringify(['board', 'shell'].map(said))}`);
  }
});

/* Names WebKit does not have, the way a future macOS might drop one: nothing is called, nothing dies, and
   every setting reads as unavailable, and then no free page is put in a frame (src/free-page.ts pageWall). */
check('names this WebKit does not have are reported unavailable, and nothing dies', async () => {
  const wrong = join(work, 'wrong-wall.json');
  writeFileSync(wrong, JSON.stringify({...JSON.parse(readFileSync(WALL, 'utf8')), peerConnection: {setter: '_setNoSuchSettingEnabled:', getter: '_noSuchSettingEnabled'}, mediaDevices: {setter: '_setNoSuchDevicesEnabled:', getter: '_noSuchDevicesEnabled'}, features: ['NoSuchFeature']}));
  const spec = join(work, 'wrong-run.json');
  writeFileSync(spec, JSON.stringify({url: `http://127.0.0.1:${PAGES}/shell/${runs.find(r => r.name === 'legit' && r.shape === 'shell').tag}`, when: 'afterCreate', wall: wrong, steps: [{wait: 1, read: READ}]}));
  const {stdout} = await promisify(execFile)(binary, [spec], {encoding: 'utf8', timeout: 70_000});
  unlinkSync(spec); unlinkSync(wrong);
  const lines = stdout.trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(lines.find(l => l.wall)?.wall, {rtc: 'unavailable', preconnect: 'unavailable', capture: 'unavailable'});
  assert.ok(lines.some(l => l.done), 'the page ran to the end');
});

checks.push(['(numbers)', async () => {
  // Read again at the very end, so a packet that came late is counted too.
  assert.deepEqual(runs.filter(r => r.walled).map(r => [r.tag, counts.get(r.tag)]).filter(([, c]) => c.udp || c.tcp || c.http.length), [], 'still nothing, at the end');
  const table = {};
  for (const r of runs) { const c = counts.get(r.tag); (table[r.name] ??= {})[`${r.shape} ${r.walled ? 'wall' : 'none'}${r.scriptless ? ' scriptless' : ''}`] = `udp ${c.udp} tcp ${c.tcp} http ${c.http.length}`; }
  console.log(`       macOS ${MACOS} a page that does nothing wrong: ` + JSON.stringify(Object.fromEntries(runs.filter(r => r.name === 'legit').map(r => [`${r.shape} ${r.walled ? 'wall' : 'none'}`, legitSaid(r)]))));
  console.log(`       macOS ${MACOS} ` + JSON.stringify(table));
}]);
/* 0.3-P3-fix2 O-1, 12: a page sent without its scripts is cleaned in WebKit, as the desktop cleans it, then opened from
   disk in WebKit and in Chrome. None of the inputs (tests/support/clean-vectors.mjs and clean-vectors-2.mjs) reaches out
   or keeps anything that runs or loads, each keeps our policy first in its head, and none hides the document's names;
   the same pages with their scripts reach out, each that a browser sets off on opening, unless this WebKit's own parser
   drops its probe, leaving no trace of its id: those are named in the numbers, not counted dead. */
check('every page built to slip past the cleaner, cleaned in WebKit as the app cleans it, reaches nothing opened in WebKit or Chrome, while the same page with its scripts does', async () => {
  const got = await cleanerMatrix(join(tmpdir(), `aphrodite-wall-cleaner-${process.pid}`));
  console.log(`       ${got.inputs} inputs; controls that reached out: ${got.alive}; controls whose probe this WebKit's parser dropped: ${JSON.stringify(got.parsedAway)}`);
  assert.deepEqual(got.refused, [], 'every input is cleaned, none refused');
  assert.deepEqual(got.unrecorded, [], 'every file opened in WebKit came back with what it did');
  assert.deepEqual(got.noControl, [], 'every input\'s control came back from the cleaning, so none drops out unseen');
  assert.deepEqual(got.reached, [], 'no cleaned page reached out');
  assert.deepEqual(got.holding, [], 'no cleaned page holds anything that runs or loads, and each has its policy first in its head');
  assert.deepEqual(got.unread, [], 'every cleaned page was read where it opened');
  assert.deepEqual(got.hiding, [], 'no cleaned page hides a name of the document or a form');
  assert.deepEqual(got.dead, [], 'each control a browser sets off on opening reached out, so a quiet cleaned page means something');
});

await runChecks(checks, () => { for (const s of sockets) try { s.close(); } catch {} try { for (const f of readdirSync(work)) unlinkSync(join(work, f)); rmdirSync(work); } catch {} });
