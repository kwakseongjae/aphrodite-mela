import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {commands} from '../src/agent/commands.mjs';

/**
 * 0.3-H4: reading another site, and its card, are the person's. No agent route, tool or transport reaches a site command or a
 * card: not loopback (src-tauri/src/agent.rs), not MCP (mcp/), not the in-app agent (src/connect, src/agent, the agent route in
 * src/main.ts), not a quick action over a table control. In Rust the fetch path is not even visible outside the archive module,
 * so no transport's code can call it: the compiler holds that, and the last test holds the visibility.
 */
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');
function files(dir: string, ext: RegExp): string[] {
  return readdirSync(join(root, dir)).flatMap(name => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === 'vendor' || name === 'target') return [];
    return statSync(join(root, path)).isDirectory() ? files(path, ext) : ext.test(name) ? [path] : [];
  });
}
const SITE = /\b(?:site_(?:open|style|file|media|stage|finish|close)|references_card(?:_keep)?|SiteState|take_web|fetch::Operation|references::site)\b/;
const SITE_MODULE = /from\s+['"](?:\.{1,2}\/)+(?:src\/)?site\/|import\(\s*['"](?:\.{1,2}\/)+(?:src\/)?site\//;
const SITE_CALLS = /\b(?:openSite|prepareSite|landSite|readSite|keepSiteCard|keepCard|readCard)\s*\(/;

test('the module check sees every way a file can take in the site reader', () => {
  for (const line of ["import {readSite} from '../site/read';", "import '../site/read';", "import'../site/native'", "const m = await import('../site/read');",
    "export {readSite} from '../site/read';", "import type {SiteCard} from '../../src/site/card';"]) assert.match(line, SITE_MODULE, line);
  assert.doesNotMatch("import {readFile} from '../import/files';", SITE_MODULE);
});

test('no row, route, tool or control of the command table reaches a site command', () => {
  for (const row of commands) {
    assert.doesNotMatch(JSON.stringify(row), SITE, row.id);
    assert.doesNotMatch(row.id, /(?:^|\.)(?:site|read-site|bring-site)(?:$|-)/, row.id);
  }
});

test('no agent transport names a site command, the site module or the fetch path', () => {
  const transports = ['src-tauri/src/agent.rs', ...files('src-tauri/src/connect', /\.rs$/), ...files('mcp', /\.(?:mjs|js|json|ts|rs)$/),
    ...files('src/agent', /\.(?:ts|mjs)$/), ...files('src/connect', /\.ts$/)];
  assert.ok(transports.length > 10, 'the transports are where they were');
  for (const path of transports) {
    const text = read(path);
    assert.doesNotMatch(text, SITE, path);
    assert.doesNotMatch(text, SITE_MODULE, path);
    assert.doesNotMatch(text, SITE_CALLS, path);
  }
  const main = read('src/main.ts'), start = main.indexOf('async function runAgentCommand('), end = main.indexOf('(window as unknown as {aphroditeAgent');
  assert.ok(start > 0 && end > start, 'the agent route is where it was');
  const route = main.slice(start, end);
  assert.doesNotMatch(route, SITE);
  assert.doesNotMatch(route, SITE_CALLS);
});

test('in Rust the fetch path is visible only inside the archive module', () => {
  const references = read('src-tauri/src/references.rs'), fetch = read('src-tauri/src/references/fetch.rs');
  assert.match(references, /^mod fetch;$/m, 'the fetch module is private to the archive');
  assert.match(references, /^pub\(crate\) mod site;$/m, 'the site commands live inside the archive module');
  for (const item of ['enum Refusal', 'enum Want', 'struct Got', 'struct Operation']) {
    assert.match(fetch, new RegExp('^pub\\(super\\) ' + item, 'm'), item + ' is visible to the archive module and no further');
  }
  // A command's argument type has to be visible where the commands are registered; it is a word, not a way to fetch.
  assert.match(fetch, /^pub\(crate\) enum Purpose \{\n    Read,\n    Bring,\n\}/m);
  assert.doesNotMatch(fetch, /^pub(?:\(crate\))? (?:async )?fn|^\s+pub(?:\(crate\))? (?:async )?fn/m, 'nothing in the fetch path is public to the crate');
});

test('what an agent reads of the reference archive is the same fields, with no card', () => {
  const main = read('src/main.ts');
  const route = main.slice(main.indexOf("case 'references':{"), main.indexOf("case 'taste':{"));
  assert.ok(route.length > 100, 'the references route is where it was');
  assert.match(route, /\.map\(r=>\(\{id:r\.id,kind:r\.kind,scope:r\.scope,url:r\.url,title:r\.title,note:r\.note,tags:r\.tags,addedAt:r\.addedAt,addedBy:r\.addedBy,alive:r\.alive\}\)\)/);
  assert.doesNotMatch(route, /card/i);
});

test('only the person\'s own delete carries the shell credential, so only it takes a card with the entry', () => {
  const archive = read('src/workspace/archive.ts'), main = read('src/main.ts');
  const own = archive.slice(archive.indexOf("case 'reference-delete'"), archive.indexOf("default: return false;"));
  assert.match(own, /invoke\('references_delete',\{id,project:scope,shell\}\)/, 'the person\'s delete in the archive panel');
  const agent = main.slice(main.indexOf("case 'unkeep':{"), main.indexOf("case 'unkeep':{") + 800);
  assert.match(agent, /invoke\('references_delete',\{id:c\.id,project:scope\}\)/, 'the agent\'s unkeep sends no credential');
});
