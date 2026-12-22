/**
 * A Mac behind the editor, in the page: what src-tauri keeps (the library, the image library, the references, the
 * documents of the board library) held in this browser's storage, so a reload finds it, and every call to it counted.
 * It does what the native side does when asked and refuses nothing, so what stops a write is the editor alone.
 */
import type {Page} from 'playwright-core';
import type {keyboardBrowser} from './keyboard-browser';

export const PICTURE = {project: 'aaaaaaaaaaaaaaaa', everywhere: 'bbbbbbbbbbbbbbbb'};
/** The calls that write something a board owns or shows. */
export const WRITES = ['image_library_import', 'image_library_delete', 'references_add', 'references_delete', 'vault_document', 'board_media_import'];

export async function fakeDesktop(page: Page) {
  await page.addInitScript('globalThis.__name = f => f;'); // what the test runner's compiler wraps functions in
  await page.addInitScript(({project, everywhere}) => {
    const w = window as any, KEY = 'fake-disk', load = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {revision: 0, data: null, images: [{id: project, scope: 'project'}, {id: everywhere, scope: 'global'}], references: [], documents: []};
    const keep = (disk: unknown) => localStorage.setItem(KEY, JSON.stringify(disk));
    w.isTauri = true; w.nativeCalls = [];
    w.disk = load;
    w.changeDisk = (change: (disk: any) => void) => { const disk = load(); change(disk); keep(disk); };
    const vault = (disk: any) => ({path: '/tmp/board', snapshot: 'snap', files: disk.documents.map((d: any) => ({name: d.name, kind: 'document', bytes: 1})), externalReferences: []});
    const commands: Record<string, (args: any, disk: any) => unknown> = {
      workspace_read: (_, disk) => ({revision: disk.revision, data: disk.data, path: '/tmp/aphrodite'}),
      workspace_write: (args, disk) => { if (args.expected !== disk.revision) throw 'Another window changed this workspace.'; disk.data = args.data; return ++disk.revision; },
      image_library_list: (args, disk) => ({dir: '/tmp/images', images: disk.images.filter((i: any) => i.scope === 'global' || args.project).map((i: any) => ({...i, scope: i.scope === 'global' ? 'global' : args.project, name: i.id + '.png', width: 10, height: 10, bytes: 10, mime: 'image/png', modified: 1}))}),
      image_library_read: () => ({mime: 'image/png', base64: 'iVBORw0KGgo='}),
      image_library_delete: (args, disk) => { const at = disk.images.findIndex((i: any) => i.id === args.id && (i.scope === 'global' || args.project)); if (at < 0) throw 'no image ' + args.id; disk.images.splice(at, 1); return {id: args.id}; },
      image_library_import: (args, disk) => { const id = 'cccccccccccccccc'; disk.images.push({id, scope: args.project ? 'project' : 'global'}); return {id}; },
      references_list: (_, disk) => ({entries: disk.references}),
      references_add: (args, disk) => { const item = {id: 'd'.repeat(15) + disk.references.length, addedAt: '2026-12-22T00:00:00Z', tags: [], alive: true, ...args.item, scope: args.project ? 'project' : 'global'}; disk.references.push(item); return item; },
      references_delete: (args, disk) => { disk.references = disk.references.filter((r: any) => r.id !== args.id); return {}; },
      references_fetch: args => ({url: args.url, title: 'Fetched', poster: ''}),
      vault_sync: (_, disk) => vault(disk),
      vault_document: (args, disk) => { disk.documents.push({name: args.name}); return vault(disk); },
      board_media_import: () => ({sha: 'c'.repeat(64), mime: 'image/png', bytes: 10}),
      board_media_stat: () => null,
      agent_bridge_start: () => ({port: 0, token: 't', file: '/tmp/e'}),
      opened_take: () => ({links: [], files: []}),
      'plugin:event|listen': () => 1,
    };
    w.__TAURI_INTERNALS__ = {transformCallback: () => 1, metadata: {currentWindow: {label: 'main'}, currentWebview: {label: 'main'}}, invoke: async (cmd: string, args: any = {}) => {
      w.nativeCalls.push(cmd);
      const disk = load(), answer = commands[cmd]?.(args, disk) ?? null;
      keep(disk);
      return answer;
    }};
  }, PICTURE);
}

/** The editor open on such a Mac, on a board of four pages an agent may change, with one reference of its own. */
export async function desk(rig: Awaited<ReturnType<typeof keyboardBrowser>>) {
  const {page, close} = await rig.openPage();
  page.setDefaultTimeout(10_000);
  await fakeDesktop(page);
  await page.goto('http://localhost/');
  await page.evaluate(() => { localStorage.setItem('aphrodite-ui-language', 'ko'); });
  await page.goto('http://localhost/');
  const scene = <T = unknown>(code: string) => page.evaluate(`scene.${code}`) as Promise<T>;
  const agent = (kind: string, payload: unknown = {}, surface = 'loopback') => page.evaluate(([k, p, s]) => ((window as any).scene.idle(), window as any).aphroditeAgent.run(k, p, 'claude-code', s), [kind, payload, surface] as const) as Promise<Record<string, any>>;
  const press = async (data: Record<string, string>) => { await page.evaluate(d => (window as any).scene.control(d), data); await page.mouse.click(20, 20); await page.evaluate(() => { document.querySelector('#test-control')?.remove(); return new Promise(r => setTimeout(r, 40)); }); };
  const entry = () => scene<any>('entry()'), id = async () => (await entry()).project.id as string;
  const calls = () => page.evaluate(w => ((window as any).nativeCalls as string[]).filter(c => w.includes(c)), WRITES);
  const clear = () => page.evaluate(() => { (window as any).nativeCalls = []; (window as any).scene.idle(); });
  /** What is on the Mac of this board, and of what it owns. */
  const held = () => page.evaluate(() => { const disk = (window as any).disk(), lib = JSON.parse(disk.data ?? '{"entries":[]}'); return JSON.stringify([lib.entries.map((e: any) => [e.project, e.updatedAt]), disk.images, disk.references, disk.documents]); });
  await scene("board('기록할 보드')"); await scene("freePages(['가','나','다'])"); await scene('edit()'); await scene('mark()');
  await agent('keep', {url: 'https://example.com/a', title: 'A'});
  await agent('apply', {reason: 'A page.', base_revision: (await agent('state')).revision, ops: [{op: 'html_page', name: '라', html: '<p>라</p>'}]});
  return {page, close, scene, agent, press, entry, id, calls, clear, held};
}
export type Desk = Awaited<ReturnType<typeof desk>>;
