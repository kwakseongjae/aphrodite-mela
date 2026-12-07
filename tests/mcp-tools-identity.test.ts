import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tools,toolByName,PREFIX} from '../mcp/aphrodite-mcp/tools.mjs';
import {toolSnapshot} from './support/tool-snapshot.mjs';
import {playbook} from '../src/agent/guide';

/**
 * 0.3-2 moves the tool list into the command table and generates it from there. A client must not be
 * able to tell: same names in the same order, the same words, the same schema, and every call reaching
 * the same route with the same query or body. The fixture is the list as 0.3-1b shipped it, changed
 * since only on purpose: a change to it is a change every connected agent sees, so it is made in the
 * commit that means it (0.3-2: apply_edits takes up to 100 ops, not 40).
 */
const pinned=JSON.parse(readFileSync(new URL('./support/mcp-tools-pinned.json',import.meta.url),'utf8'));

test('the tool list a client sees is the pinned one, call for call',()=>{
  const live=JSON.parse(JSON.stringify(toolSnapshot(tools)));
  assert.deepEqual(live.map((t:{name:string})=>t.name),pinned.map((t:{name:string})=>t.name),'same tools, same order');
  for(const [i,tool] of live.entries())assert.deepEqual(tool,pinned[i],tool.name);
});

test('the exports the in-app panel branch imports keep their shape',()=>{
  assert.equal(PREFIX,'aphrodite_');
  assert.ok(Array.isArray(tools));
  for(const tool of tools)assert.equal(toolByName[tool.name],tool,`toolByName finds ${tool.name}`);
  assert.equal(Object.keys(toolByName).length,tools.length);
});

test('the interface tool sends a named command and its edit preconditions',()=>{
  const tool=toolByName.aphrodite_use_interface;
  for(const text of [tool.description,playbook])assert.match(text,/Only the person at the screen can choose a file\./);
  assert.doesNotMatch(tool.description,/palette/i,'aphrodite_use_interface description has no palette wording');
  assert.doesNotMatch(JSON.stringify(tool.inputSchema),/palette/i,'aphrodite_use_interface schema has no palette wording');
  const props=tool.inputSchema.properties as Record<string,{enum?:string[]}>;
  assert.deepEqual(props.action.enum,['act']);
  assert.deepEqual(Object.keys(props).sort(),['action','base_revision','data','name','reason']);
  const args={action:'act',name:'zoom-fit',data:{},reason:'Fit the board',base_revision:'r2:1'};
  assert.deepEqual(JSON.parse(JSON.stringify(tool.body!(args))),args);
});
