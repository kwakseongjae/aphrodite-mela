// Runs as the local main document inside the instrumented application. Retain capabilities
// synchronously while the trusted drop's data store is readable. No URL or disk path is used.
const output = document.querySelector('#report');
const sample = (phase, data) => window.__TAURI_INTERNALS__.invoke('sample', {phase, report: JSON.stringify(data)});
const entryFile = entry => new Promise((ok, fail) => entry.file(ok, fail));
const readBatch = reader => new Promise((ok, fail) => reader.readEntries(ok, fail));
const errorCode = error => error?.name || 'Error';
const capture = fn => {
  try { return {value: fn()}; } catch (error) { return {error: errorCode(error)}; }
};
const api = {
  webkitGetAsEntry: typeof DataTransferItem.prototype.webkitGetAsEntry,
  getAsFileSystemHandle: typeof DataTransferItem.prototype.getAsFileSystemHandle,
};
output.textContent = 'Drop the generated fixture here.\n' + JSON.stringify(api);
sample('ready', {api, engine: navigator.userAgent}).catch(error => { output.textContent = String(error); });

const known = new Set(['DropProbe', 'index.html', 'second.htm', 'index.htm', 'RawLimit', 'visible.html', 'Child', 'large.bin', 'many', '.hidden.html',
  'inside-link.html', 'outside-link.html', 'outside-dir', 'outside.html', 'broken-link.html', 'Bundle.app', 'Contents', 'Info.plist']);

async function measureFile(file) {
  const result = {name: file.name, size: file.size};
  if (!known.has(file.name) || file.size > 100 * 1024 * 1024 + 1) return result;
  try {
    await sample('during', {opening: file.name, size: file.size});
    const bytes = new Uint8Array(await file.arrayBuffer());
    result.bytes = bytes.length;
    result.prefix = new TextDecoder().decode(bytes.subarray(0, 12));
  } catch (error) { result.error = errorCode(error); }
  return result;
}

async function walk(node, handle, path, rows) {
  const kind = handle ? node.kind : node.isFile ? 'file' : node.isDirectory ? 'directory' : 'unknown';
  const row = {path, kind};
  rows.push(row);
  if (!known.has(node.name) || path.split('/').length > 6) return;
  try {
    if (kind === 'file') {
      const file = handle ? await node.getFile() : await entryFile(node);
      row.file = await measureFile(file);
      return;
    }
    if (kind !== 'directory') return;
    let total = 0;
    const visit = async child => {
      if (++total > 4096) throw new DOMException('fixture bound', 'QuotaExceededError');
      if (node.name !== 'many' && !(node.name === 'RawLimit' && child.name.startsWith('.'))) {
        await walk(child, handle, path + '/' + child.name, rows);
      }
    };
    if (handle) {
      for await (const child of node.values()) await visit(child);
    } else {
      const reader = node.createReader();
      row.batches = [];
      for (;;) {
        const batch = await readBatch(reader);
        row.batches.push(batch.length);
        if (!batch.length) break;
        for (const child of batch) await visit(child);
      }
    }
    row.entries = total;
  } catch (error) { row.error = errorCode(error); }
}

window.addEventListener('dragover', event => event.preventDefault());
window.addEventListener('drop', async event => {
  event.preventDefault();
  if (!event.isTrusted || !event.dataTransfer?.types.includes('Files')) return;
  const loose = Array.from(event.dataTransfer.files, f => ({name: f.name, size: f.size}));
  const items = Array.from(event.dataTransfer.items).filter(i => i.kind === 'file').map(item => ({
    entry: capture(() => item.webkitGetAsEntry?.()),
    handle: capture(() => item.getAsFileSystemHandle?.()?.then(value => ({value}), error => ({error: errorCode(error)}))),
    file: capture(() => item.getAsFile()),
  }));
  const data = {api, loose, items: []};
  try {
    await sample('drop', {files: loose, items: items.length});
    for (const {entry, handle, file} of items) {
      const resolved = await handle.value;
      const row = {entry: entry.value?.name ?? entry.error ?? null,
        handle: resolved?.value?.kind ?? resolved?.error ?? handle.error ?? null,
        loose: file.value ? await measureFile(file.value) : file.error ?? null, entries: [], handles: []};
      data.items.push(row);
      if (entry.value) await walk(entry.value, false, entry.value.name, row.entries);
      await sample('during', {entry: row.entry, walked: row.entries.length});
      if (resolved?.value) await walk(resolved.value, true, resolved.value.name, row.handles);
    }
    await sample('after', data);
    output.textContent = JSON.stringify(data, null, 2);
  } catch (error) { output.textContent = 'Measurement failed: ' + error; }
});
