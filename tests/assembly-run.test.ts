import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import * as runMod from '../src/agent/run';
import * as context from '../src/agent/context';
import {initialProject, makeBlock} from '../src/model';

const srcRoot = fileURLToPath(new URL('../src/', import.meta.url));
function readSourceTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (here: string) => {
    for (const name of readdirSync(here)) {
      const full = join(here, name);
      if (statSync(full).isDirectory()) {
        if (name !== 'vendor' && name !== 'generated') walk(full);
      } else if (/\.(?:ts|mjs)$/.test(name)) {
        out[full.slice(srcRoot.length)] = readFileSync(full, 'utf8');
      }
    }
  };
  walk(dir);
  return out;
}

function filesReadingAssemblyStorage(tree: Record<string, string>): string[] {
  return Object.entries(tree)
    .filter(([, text]) => /aphrodite-assembly-/.test(text))
    .map(([file]) => file)
    .sort();
}

test('changeReceipt reports editor deltas without copy or image payloads', () => {
  const p = initialProject(), before = structuredClone(p);
  p.pages[0].blocks[0].text = 'PRIVATE COPY';
  p.pages[0].blocks[0].layout = {widthPx: 240};
  const d = runMod.changeReceipt(before, p);
  assert.ok(!JSON.stringify(d).includes('PRIVATE COPY'));
  assert.ok(d.changedNodes[0].fields.includes('text'));
  assert.equal(d.projectId, p.id);
});

test('nodePath describes nested blocks while assemblyBrief and the dead run record are removed', () => {
  const p = initialProject(), a = makeBlock('frame'), b = makeBlock('moacard');
  b.parentId = a.id;
  p.pages[0].blocks = [a, b];
  assert.equal(context.nodePath(p.pages[0].blocks, b.id), `Page root / ${a.title} / ${b.title}`);
  assert.equal('assemblyBrief' in context, false, 'assemblyBrief went with the assembly console');
  assert.equal('newRun' in runMod, false, 'newRun is removed');
  assert.equal('appendEvent' in runMod, false, 'appendEvent is removed');
  assert.equal('readRun' in runMod, false, 'readRun is removed');
});

test('a receipt names the html pages a change made or rewrote, without their html', () => {
  const before = initialProject();
  const after = JSON.parse(JSON.stringify(before));
  after.pages.push({id: 'free-1', name: 'Briefing', blocks: [], kind: 'html', html: '<p>PRIVATE PAGE</p>'});
  const made = runMod.changeReceipt(before, after);
  assert.deepEqual(made.changedPages, [{pageId: 'free-1', html: 'added'}]);
  assert.ok(!JSON.stringify(made).includes('PRIVATE PAGE'));
  const later = JSON.parse(JSON.stringify(after));
  later.pages[1].html = '<p>Rewritten</p>';
  assert.deepEqual(runMod.changeReceipt(after, later).changedPages, [{pageId: 'free-1', html: 'changed'}]);
  assert.equal(runMod.changeReceipt(before, before).changedPages, undefined, 'a receipt with no html page says nothing about them');
});

test('nothing in src reads stored assembly runs, dead run helpers are gone, and agentState keeps receipts empty', () => {
  const tree = readSourceTree(srcRoot);
  assert.deepEqual(filesReadingAssemblyStorage(tree), [], 'no source file reads aphrodite-assembly-latest or aphrodite-assembly-run:*');
  // Self-check: re-introducing a localStorage run scan (including a prefix scan) in workspace/archive.ts goes red immediately.
  const readded = {...tree, 'workspace/archive.ts': `${tree['workspace/archive.ts']}\nfor (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith('aphrodite-assembly-')) break;`};
  assert.deepEqual(filesReadingAssemblyStorage(readded), ['workspace/archive.ts']);

  const main = tree['main.ts'];
  assert.doesNotMatch(main, /\b(?:assemblyRun|recordRun|exportRun|storeRun)\b/, 'dead run record functions and state are removed from main.ts');
  assert.doesNotMatch(main, /assembly bar/, 'stale assembly bar comment is removed from main.ts');
  assert.match(main, /function agentState\([^)]*\)\{return \{[^\n]*receipts:\[\]/, 'agentState keeps receipts as an empty list');
  assert.doesNotMatch(tree['workspace/archive.ts'], /\brun\s*:\s*\(\)/, 'ArchiveHost no longer carries run()');
});
