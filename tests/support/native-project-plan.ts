// Run by the Rust integration test with a temporary tree and an in-process grant registry.
import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';
import {personAt} from '../../src/agent/dispatch';
import {newBoard} from '../../src/editor/starter';
import {pickProjectHtml} from '../../src/import/native';
import {applyHtmlPlan, planHtmlImport, type PlanTarget} from '../../src/import/plan';
import {upsertProject} from '../../src/workspace/library';

const replies = createInterface({input: process.stdin})[Symbol.asyncIterator]();
const native = JSON.parse(process.argv[2]);
async function invoke(cmd: string, args: Record<string, unknown>) {
  if (cmd === 'html_project_pick') return native;
  process.stdout.write(JSON.stringify({cmd, ...args}) + '\n');
  const reply = await replies.next();
  assert.equal(reply.done, false, 'the native grant must answer each request');
  const {value, error} = JSON.parse(reply.value!);
  if (error) throw error;
  return value;
}
Object.defineProperty(globalThis, 'window', {value: {__APHRODITE_IMPORT__: 'test', __TAURI_INTERNALS__: {invoke}}});
const person = personAt({isTrusted: true})!;
const selection = (await pickProjectHtml('tree', person))!;
const current = newBoard('Open');
let library = upsertProject({version: 1, entries: []}, current);
let refuse = true;
const target: PlanTarget = {
  current: () => current, defaultName: i => String(i),
  storage: () => ({library, workspaceId: 'w', limit: {limit: 40_000_000, unit: 'bytes'}}),
  commit: () => assert.fail('only new boards are applied'),
  saveNew: update => {if (refuse) throw 'io'; library = update(library);}
};

try {
  const onCurrent = await planHtmlImport(selection, 'current', target);
  const fresh = await planHtmlImport(selection, 'new', target);
  assert.deepEqual(onCurrent.boards[0].pages.map(p => p.files), fresh.boards.map(b => b.files));
  assert.deepEqual(fresh.boards.map(b => b.files.bytes), [60 * 2 ** 20, 60 * 2 ** 20]);
  assert.equal((await applyHtmlPlan(fresh, person, target)).boards[0].code, 'io');
  refuse = false;
  const retry = await planHtmlImport(selection, 'new', target);
  assert.deepEqual(retry.boards.map(b => b.files), fresh.boards.map(b => b.files));
  assert.deepEqual((await applyHtmlPlan(retry, person, target)).boards.map(b => b.code), ['made', 'made']);
} finally {
  process.stdin.destroy();
}
