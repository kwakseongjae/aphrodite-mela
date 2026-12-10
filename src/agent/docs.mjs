/**
 * Generates the agent guide's tool/command reference, the MCP README's tool and command tables,
 * and docs/AGENT-CHANNEL.md's counts, routes, apply ops, and command table directly from
 * src/agent/commands.mjs so documentation and counts can never drift from the table.
 *
 * Pure JS with no dependencies so mcp/aphrodite-mcp/ can import playbook.mjs directly in Node.
 */
import {commands, commandById, isPersonOnlyRow, loopbackRoutes, mcpTools} from './commands.mjs';

const escCell = value => String(value).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

const firstSentence = text => {
  const para = String(text || '').split('\n\n')[0].replace(/\s+/g, ' ').trim();
  const m = para.match(/^.+?[.!?](?=\s|$)/);
  return m ? m[0] : para;
};

/** Formats one JSON Schema object as a compact, deterministic input signature. */
export function formatInput(schema) {
  const props = schema?.properties && typeof schema.properties === 'object' ? Object.entries(schema.properties) : [];
  if (!props.length) return '{}';
  const req = new Set(Array.isArray(schema.required) ? schema.required : []);
  const parts = props.map(([key, def]) => {
    const opt = req.has(key) ? '' : '?';
    if (Array.isArray(def?.enum) && def.enum.length > 0 && def.enum.length <= 5) {
      const vals = def.enum.map(v => typeof v === 'string' ? `"${v}"` : String(v)).join('|');
      return `${key}${opt}: ${vals}`;
    }
    return `${key}${opt}`;
  });
  return `{${parts.join(', ')}}`;
}

const surfacesOf = row => ['ui', 'loopback', 'mcp', 'inApp'].filter(s => row.surfaces[s]).join(', ');

const rowSummary = row => {
  if (row.mcp) {
    const lead = firstSentence(row.mcp.description);
    return lead && lead !== row.mcp.title ? `${row.mcp.title} — ${lead}` : row.mcp.title;
  }
  return row.label.en;
};

const rowAgentPress = row => [...new Set(row.controls.filter(c => c.kind === 'action' && c.agentPress === true).map(c => c.name))];

const rowNameLabel = row => {
  const parts = [];
  if (row.mcp) parts.push(`\`${row.mcp.name}\``);
  if (row.route) parts.push(`\`${row.route.method} ${row.route.path}\``);
  if (!parts.length) {
    const press = rowAgentPress(row);
    if (isPersonOnlyRow(row)) parts.push('screen (person-only)');
    else if (press.length) parts.push(`screen (agent press: ${press.map(n => `\`${n}\``).join(', ')})`);
    else parts.push('screen');
  }
  return parts.join(' · ');
};

/** Apply ops and their documented fields, read straight off edit.apply's schema in commands.mjs. */
export function applyOpSpecs() {
  const itemProps = commandById['edit.apply'].input.properties.ops.items.properties;
  const ops = itemProps.op.enum;
  return ops.map(op => {
    const fields = [];
    for (const [field, def] of Object.entries(itemProps)) {
      if (field === 'op') continue;
      const desc = String(def.description || '');
      const mentions = [...desc.matchAll(/(?:^|[.\s])([a-z_]+(?:\/[a-z_]+)*):/g)]
        .flatMap(m => m[1].split('/'));
      if (mentions.includes(op)) fields.push(field);
    }
    return {op, fields};
  });
}

/** Generated `toolList` for src/agent/playbook.mjs, listing every MCP tool and every other row with name, description and input. */
export function renderGuideTools() {
  const byMcp = new Map(commands.filter(r => r.mcp).map(r => [r.mcp.name, r]));
  const lines = ['## Tools'];
  for (const tool of mcpTools()) {
    const row = byMcp.get(tool.name);
    const input = formatInput(row.input);
    const where = `${row.route.method} ${row.route.path}, ${row.grade}${row.needsAllowed ? ', needs allowed connection' : ''}`;
    lines.push(`- \`${tool.name}\` — ${tool.title}`);
    lines.push(`  \`${row.id}\` (${where}) · Input: \`${input}\`. ${firstSentence(tool.description)}`);
  }
  lines.push('', '## Command table');
  for (const row of commands.filter(r => !r.mcp)) {
    const press = rowAgentPress(row);
    const where = row.route
      ? `${row.route.method} ${row.route.path}, ${row.grade}`
      : `${row.grade}${isPersonOnlyRow(row) ? ', person-only' : press.length ? `, agent press: ${press.join(', ')}` : ''}`;
    lines.push(`- \`${row.id}\` (${where}) — ${row.label.en}. Input: \`${formatInput(row.input)}\`.`);
  }
  return lines.join('\n');
}

/** Generated MCP tools table for mcp/aphrodite-mcp/README.md. */
export function renderMcpReadmeTools() {
  const byMcp = new Map(commands.filter(r => r.mcp).map(r => [r.mcp.name, r]));
  const tools = mcpTools();
  const lines = [
    `**${tools.length} MCP tools**, generated from \`src/agent/commands.mjs\`:`,
    '',
    '| Tool | Reads / writes | Input | For |',
    '|---|---|---|---|',
  ];
  for (const tool of tools) {
    const row = byMcp.get(tool.name);
    const access = row.grade === 'read' ? (row.needsAllowed ? 'read (needs allowed connection)' : 'read')
      : row.grade === 'choose' ? 'asks'
      : tool.annotations.destructiveHint ? 'write, destructive'
      : 'write';
    lines.push(`| \`${tool.name}\` | ${access} | \`${escCell(formatInput(row.input))}\` | ${escCell(rowSummary(row))} |`);
  }
  return lines.join('\n');
}

/** Generated full command table for both mcp/aphrodite-mcp/README.md and docs/AGENT-CHANNEL.md. */
export function renderCommandTableMarkdown() {
  const lines = [
    '| Row | Name / Route | Grade | Surfaces | Input | Description |',
    '|---|---|---|---|---|---|',
  ];
  for (const row of commands) {
    const grade = row.needsAllowed ? `${row.grade} (allowed)` : row.grade;
    lines.push(
      `| \`${row.id}\` | ${rowNameLabel(row)} | ${grade} | ${surfacesOf(row)} | \`${escCell(formatInput(row.input))}\` | ${escCell(rowSummary(row))} |`,
    );
  }
  return lines.join('\n');
}

/** Generated summary count line for docs/AGENT-CHANNEL.md. */
export function renderChannelSummary() {
  return `채널에는 **${loopbackRoutes().length} routes**, **${mcpTools().length} MCP tools**, **${applyOpSpecs().length} apply ops**가 있다. 표에 있는 경로는 인증 후 사용할 수 있다.`;
}

const routePermissionKo = rows => {
  const label = r => r.grade === 'read' ? (r.needsAllowed ? '읽기 (허용 필요)' : '읽기') : r.grade === 'choose' ? '물음' : '쓰기';
  return [...new Set(rows.map(label))].join(' / ');
};

const combinedRouteInput = (routeKey, rows) => {
  if (rows.length === 1) return formatInput(rows[0].input);
  const props = {};
  if (routeKey === 'POST /agent/library') props.action = {enum: ['list', 'delete', 'import']};
  if (routeKey === 'POST /agent/export') props.format = {enum: ['contract', 'files']};
  for (const row of rows) {
    for (const [k, def] of Object.entries(row.input?.properties ?? {})) {
      if (!(k in props)) props[k] = def;
    }
  }
  return formatInput({properties: props, required: []});
};

/** Generated loopback routes table for docs/AGENT-CHANNEL.md. */
export function renderChannelRoutes() {
  const grouped = new Map();
  for (const row of commands) {
    if (!row.route) continue;
    const key = `${row.route.method} ${row.route.path}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  const lines = [
    '| Route | Input | Does | 권한 |',
    '|---|---|---|---|',
  ];
  for (const key of loopbackRoutes()) {
    const rows = grouped.get(key) ?? [];
    const input = combinedRouteInput(key, rows);
    const desc = rows.map(rowSummary).join(' · ');
    lines.push(`| \`${key}\` | \`${escCell(input)}\` | ${escCell(desc)} | ${routePermissionKo(rows)} |`);
  }
  return lines.join('\n');
}

/** Generated apply ops table for docs/AGENT-CHANNEL.md. */
export function renderApplyOps() {
  const lines = [
    '| op | 필드 |',
    '|---|---|',
  ];
  for (const {op, fields} of applyOpSpecs()) {
    lines.push(`| \`${op}\` | ${fields.map(f => `\`${f}\``).join(', ')} |`);
  }
  return lines.join('\n');
}

/** Generated inline door-action list for docs/AGENT-CHANNEL.md (L2). */
export function renderDoorActions() {
  return commandById['human.door'].controls.filter(c => c.kind === 'action').map(c => `\`${c.name}\``).join('·');
}

/** Generated inline MCP tool count for docs/AGENT-CHANNEL.md. */
export function renderMcpCount() {
  return `${mcpTools().length} 도구`;
}

const markerStart = name => `<!-- generated:${name}:start -->`;
const markerEnd = name => `<!-- generated:${name}:end -->`;

/** Extracts the body inside a generated marker pair, or null if absent. */
export function extractGeneratedSection(doc, name, inline = false) {
  const start = markerStart(name), end = markerEnd(name);
  const i = doc.indexOf(start);
  if (i < 0) return null;
  const j = doc.indexOf(end, i + start.length);
  if (j < 0) return null;
  const raw = doc.slice(i + start.length, j);
  return inline ? raw : raw.replace(/^\n/, '').replace(/\n$/, '');
}

/** Replaces the body inside a generated marker pair in `doc`. */
export function replaceGeneratedSection(doc, name, content, inline = false) {
  const start = markerStart(name), end = markerEnd(name);
  const i = doc.indexOf(start);
  if (i < 0) throw new Error(`Missing marker ${start}`);
  const j = doc.indexOf(end, i + start.length);
  if (j < 0) throw new Error(`Missing marker ${end}`);
  const wrapped = inline ? `${start}${content}${end}` : `${start}\n${content}\n${end}`;
  return doc.slice(0, i) + wrapped + doc.slice(j + end.length);
}

/** Updates all generated sections in mcp/aphrodite-mcp/README.md. */
export function syncMcpReadme(doc) {
  let out = replaceGeneratedSection(doc, 'mcp-tools', renderMcpReadmeTools());
  out = replaceGeneratedSection(out, 'command-table', renderCommandTableMarkdown());
  return out;
}

/** Updates all generated sections in docs/AGENT-CHANNEL.md. */
export function syncAgentChannel(doc) {
  let out = replaceGeneratedSection(doc, 'door-actions', renderDoorActions(), true);
  out = replaceGeneratedSection(out, 'channel-summary', renderChannelSummary());
  out = replaceGeneratedSection(out, 'routes', renderChannelRoutes());
  out = replaceGeneratedSection(out, 'apply-ops', renderApplyOps());
  out = replaceGeneratedSection(out, 'mcp-count', renderMcpCount(), true);
  out = replaceGeneratedSection(out, 'command-table', renderCommandTableMarkdown());
  return out;
}
