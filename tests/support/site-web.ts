// A web for the site reader's tests: the native commands (src-tauri/src/site.rs) answered from a table of addresses, with
// every call kept. The checks on each address are the Rust side's and are tested there; here an address either answers
// or is refused with the code the Rust side would give.
import {createHash} from 'node:crypto';

export type Resource = {final?: string; mime?: string; charset?: string; body?: Uint8Array | string; refuse?: string};
const bytes = (body: Uint8Array | string = '') => typeof body === 'string' ? new TextEncoder().encode(body) : body;
const base64 = (body: Uint8Array) => Buffer.from(body).toString('base64');

export function fakeWeb(resources: Record<string, Resource>) {
  const calls: [string, Record<string, unknown>][] = [];
  const requested: string[] = [];
  const held = new Map<string, Uint8Array>();
  let ended = false;
  const get = (address: string) => {
    requested.push(address);
    const found = resources[address];
    if (!found) throw 'not_found';
    if (found.refuse) throw found.refuse;
    return found;
  };
  const invoke = async (cmd: string, args: Record<string, unknown>) => {
    calls.push([cmd, args]);
    const address = args.address as string;
    switch (cmd) {
      case 'site_open': {
        const r = get(address);
        return {session: 'reading-1', address, finalAddress: r.final ?? address, mime: r.mime ?? 'text/html', charset: r.charset ?? null, body: base64(bytes(r.body))};
      }
      case 'site_style': {
        const r = get(address);
        return {address, finalAddress: r.final ?? address, mime: 'text/css', charset: r.charset ?? null, body: base64(bytes(r.body))};
      }
      case 'site_file': {
        const r = get(address), body = bytes(r.body);
        const sha = createHash('sha256').update(body).digest('hex');
        held.set(sha, body);
        return {address, finalAddress: r.final ?? address, sha, mime: r.mime ?? 'image/png', bytes: body.length};
      }
      case 'site_media': return held.get(args.sha as string)!.slice().buffer;
      case 'site_stage': if (ended) throw 'no_session'; return (args.shas as string[]).map(sha => ({sha, mime: 'image/png', bytes: held.get(sha)!.length, receipt: sha + '.png.' + 'a'.repeat(48)}));
      case 'site_finish': case 'site_close': ended = true; return null;
      case 'references_card_keep': return {id: 'kept', ...(args.item as object)};
    }
    throw 'unknown command ' + cmd;
  };
  return {
    calls, requested,
    install() { Object.defineProperty(globalThis, 'window', {value: {__APHRODITE_IMPORT__: 'shell-key', __TAURI_INTERNALS__: {invoke}}, configurable: true}); },
    remove() { Reflect.deleteProperty(globalThis, 'window'); },
  };
}

export const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
export const WOFF2 = Uint8Array.from([0x77, 0x4f, 0x46, 0x32, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
