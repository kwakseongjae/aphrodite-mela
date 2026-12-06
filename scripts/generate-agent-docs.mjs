#!/usr/bin/env node
/**
 * Regenerates the table-backed sections of mcp/aphrodite-mcp/README.md and docs/AGENT-CHANNEL.md
 * from src/agent/commands.mjs. Run with `--check` to verify without writing.
 */
import {readFileSync, writeFileSync} from 'node:fs';
import {syncAgentChannel, syncMcpReadme} from '../src/agent/docs.mjs';

const check = process.argv.includes('--check');
const files = [
  {url: new URL('../mcp/aphrodite-mcp/README.md', import.meta.url), sync: syncMcpReadme, label: 'mcp/aphrodite-mcp/README.md'},
  {url: new URL('../docs/AGENT-CHANNEL.md', import.meta.url), sync: syncAgentChannel, label: 'docs/AGENT-CHANNEL.md'},
];

let drifted = false;
for (const {url, sync, label} of files) {
  const before = readFileSync(url, 'utf8');
  const after = sync(before);
  if (after !== before) {
    if (check) {
      console.error(`${label} is out of date with src/agent/commands.mjs. Run: node scripts/generate-agent-docs.mjs`);
      drifted = true;
    } else {
      writeFileSync(url, after);
      console.log(`Updated ${label}`);
    }
  }
}
if (drifted) process.exit(1);
