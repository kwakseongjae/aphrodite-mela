// Exercise the recorder with DOM-shaped fixtures. A trusted Finder drop is a separate machine measurement.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('the drop probe retains both APIs during dispatch and drains directory batches through the empty read', async () => {
  const listeners = new Map<string, (event: unknown) => Promise<void>>();
  const output = {textContent: ''};
  const phases: string[] = [];
  const window = {
    addEventListener: (name: string, fn: (event: unknown) => Promise<void>) => listeners.set(name, fn),
    __TAURI_INTERNALS__: {invoke: async (command: string, args: {phase: string}) => {
      assert.equal(command, 'sample');
      phases.push(args.phase);
    }},
  };
  const script = readFileSync(new URL('../scripts/html-drop-probe/probe.js', import.meta.url), 'utf8');
  runInNewContext(script, {window, document: {querySelector: () => output}, DataTransferItem: class {},
    TextDecoder, navigator: {userAgent: 'in-memory fixture'}});
  const file = new File(['<p>ROOT'], 'index.html');
  const batches = [[{name: file.name, isFile: true, file: (ok: (value: File) => void) => ok(file)}],
    [{name: 'broken-link.html', isFile: true, file: (_ok: unknown, fail: (error: Error) => void) => fail(new DOMException('', 'NotFoundError'))}], []];
  let dispatching = true;
  const item = {
    kind: 'file', webkitGetAsEntry: () => {
      assert.ok(dispatching);
      return {name: 'DropProbe', isDirectory: true, createReader: () => ({
        readEntries: (ok: (batch: unknown) => void) => ok(batches.shift()),
      })};
    },
    getAsFileSystemHandle: async () => {
      assert.ok(dispatching);
      return {name: 'DropProbe', kind: 'directory', async *values() {
        yield {name: file.name, kind: 'file', getFile: async () => file};
      }};
    },
    getAsFile: () => {assert.ok(dispatching); return null;},
  };
  const event = {isTrusted: false, preventDefault() {}, dataTransfer: {types: ['Files'], files: [], items: [item]}};
  const drop = listeners.get('drop')!;
  await drop(event);
  assert.deepEqual(phases, ['ready']);
  const reading = drop({...event, isTrusted: true});
  dispatching = false;
  await reading;
  const [row] = JSON.parse(output.textContent).items;
  assert.deepEqual(row.entries[0].batches, [1, 1, 0]);
  assert.equal(row.entries[0].entries, 2);
  assert.equal(row.entries[1].file.prefix, '<p>ROOT');
  assert.equal(row.entries[2].error, 'NotFoundError');
  assert.equal(row.handles[0].entries, 1);
  assert.equal(row.handles[1].file.bytes, file.size);
  assert.equal(phases[1], 'drop');
  assert.ok(phases.includes('during'));
  assert.equal(phases.at(-1), 'after');
});
