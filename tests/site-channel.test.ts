import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {commands} from '../src/agent/commands.mjs';

/**
 * 0.3-H4: reading another site is the person's. No agent transport (loopback, MCP, in-app, a quick action over a table
 * control) has a path to a site command or a site card: no row, route, tool or control names one, and nothing an agent's
 * command reaches imports the site module. Handing cards to agents is designed with the agent tool in the next chunk.
 */
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');
function files(dir: string, ext: RegExp): string[] {
  return readdirSync(join(root, dir)).flatMap(name => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === 'vendor') return [];
    return statSync(join(root, path)).isDirectory() ? files(path, ext) : ext.test(name) ? [path] : [];
  });
}
const SITE = /\b(?:site_(?:open|style|file|media|stage|finish|close)|references_card(?:_keep)?)\b/;
const SITE_MODULE = /from\s+['"](?:\.{1,2}\/)+(?:src\/)?site\/|import\(\s*['"](?:\.{1,2}\/)+(?:src\/)?site\//;

test('no row, route, tool or control of the command table reaches a site command', () => {
  for (const row of commands) {
    const text = JSON.stringify(row);
    assert.doesNotMatch(text, SITE, row.id);
    assert.doesNotMatch(row.id, /(?:^|\.)(?:site|read-site|bring-site)(?:$|-)/, row.id);
  }
});

test('the agent transports and the modules they reach name no site command and import no site module', () => {
  const agentSide = ['src/main.ts', ...files('src/agent', /\.(?:ts|mjs)$/), 'src-tauri/src/channel.rs', 'src-tauri/src/agent.rs',
    ...files('mcp', /\.(?:mjs|js|json|ts)$/), ...files('src/connect', /\.ts$/)];
  for (const path of agentSide) {
    const text = read(path);
    assert.doesNotMatch(text, SITE, path);
    assert.doesNotMatch(text, SITE_MODULE, path);
  }
  // Only the site module itself imports the site module, until the screens chunk gives it a person's control.
  const importers = files('src', /\.ts$/).filter(path => !path.startsWith('src/site/') && SITE_MODULE.test(read(path)));
  assert.deepEqual(importers, []);
});

test('what an agent reads of the reference archive is the same fields, with no card', () => {
  const main = read('src/main.ts');
  const route = main.slice(main.indexOf("case 'references':{"), main.indexOf("case 'taste':{"));
  assert.ok(route.length > 100, 'the references route is where it was');
  assert.match(route, /\.map\(r=>\(\{id:r\.id,kind:r\.kind,scope:r\.scope,url:r\.url,title:r\.title,note:r\.note,tags:r\.tags,addedAt:r\.addedAt,addedBy:r\.addedBy,alive:r\.alive\}\)\)/);
  assert.doesNotMatch(route, /card/i);
});
