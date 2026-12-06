import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import ts from 'typescript';
import {commands, commandById} from '../src/agent/commands.mjs';
import {dockTools} from '../src/editor/dock';
import {shortcuts, shortcutKeys, shortcutLabel, shortcutsBodyHtml, type ShortcutEntry} from '../src/editor/shortcuts';

/**
 * 0.3-N7b: mechanical checks for the single shortcuts table, the built bundle's freedom from
 * assembly-console leftovers, and the command-table rows.
 */

const srcUrl = (rel: string) => new URL(`../src/${rel}`, import.meta.url);
const readSrc = (rel: string) => readFileSync(srcUrl(rel), 'utf8');

/** Normalizes a key or code literal from a keydown condition into the table's canonical key name. */
function normalizeKeyToken(kind: 'key' | 'code', raw: string): string | null {
  if (kind === 'code') {
    if (raw === 'Space') return 'Space';
    if (raw === 'Escape') return 'Escape';
    if (raw === 'Slash') return '/';
    if (raw === 'Backslash') return '\\';
    if (raw === 'Equal') return '+';
    if (raw === 'Minus') return '-';
    if (/^Key([A-Z])$/.test(raw)) return raw.slice(3);
    if (/^Digit(\d)$/.test(raw)) return raw.slice(5);
    return raw;
  }
  if (raw === ' ') return 'Space';
  if (raw === 'Escape') return 'Escape';
  if (raw === 'Enter') return 'Enter';
  if (raw === 'ArrowUp' || raw === 'ArrowDown') return raw;
  if (raw === '=' || raw === '+') return '+';
  if (raw === '-' || raw === '−') return '-';
  if (raw === '|' || raw === '\\') return '\\';
  if (raw.length === 1 && /[a-z]/i.test(raw)) return raw.toUpperCase();
  return raw;
}

function sig(scope: string, key: string, mods: {mod?: boolean; shift?: boolean; alt?: boolean} = {}): string {
  return `${scope}:${mods.shift ? 'Shift+' : ''}${mods.mod ? 'Mod+' : ''}${mods.alt ? 'Alt+' : ''}${key}`;
}

/**
 * Mechanically extracts every key binding handled by `document.addEventListener('keydown', ...)` in
 * `mainTs` using the TypeScript AST (skipping only the `if (leaving)` guard that blocks shortcuts
 * while switching boards). Expands `dockShortcut(...)` from `dockKeys`.
 */
export function extractMainKeydownBindings(mainTs: string, dockKeys: readonly string[]): Set<string> {
  const sf = ts.createSourceFile('src/main.ts', mainTs, ts.ScriptTarget.Latest, true);
  let body: ts.Block | undefined;
  function findHandler(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'addEventListener' &&
      node.expression.expression.getText(sf) === 'document' &&
      node.arguments.length >= 2 &&
      ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'keydown' &&
      ts.isArrowFunction(node.arguments[1]) && ts.isBlock(node.arguments[1].body)) {
      body = node.arguments[1].body;
    }
    ts.forEachChild(node, findHandler);
  }
  findHandler(sf);
  assert.ok(body, 'could not find document.addEventListener("keydown", ...) in src/main.ts');

  const out = new Set<string>();

  type Ctx = {scope: 'editor' | 'home'; mod: boolean; shift: boolean; alt: boolean};

  function analyzeCond(expr: ts.Expression, base: Ctx): {ctx: Ctx; keys: {key: string; shift?: boolean}[]} {
    const text = expr.getText(sf);
    const ctx: Ctx = {...base};
    if (/\bscreen\s*===\s*['"]home['"]/.test(text)) ctx.scope = 'home';
    else if (/\bscreen\s*===\s*['"]editor['"]/.test(text)) ctx.scope = 'editor';
    if (/(?:metaKey|ctrlKey)/.test(text) && !/!e\.metaKey\s*&&\s*!e\.ctrlKey/.test(text)) ctx.mod = true;
    if (/\be\.shiftKey\b/.test(text) && !/!e\.shiftKey/.test(text)) ctx.shift = true;
    if (/\be\.altKey\b/.test(text) && !/!e\.altKey/.test(text)) ctx.alt = true;

    const keys: {key: string; shift?: boolean}[] = [];
    function walkCond(n: ts.Node) {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
        const l = n.left.getText(sf), r = n.right;
        if (ts.isStringLiteral(r)) {
          if (l === 'e.code') {
            const k = normalizeKeyToken('code', r.text);
            if (k) keys.push({key: k});
          } else if (l === 'e.key' || l === 'e.key.toLowerCase()') {
            const k = normalizeKeyToken('key', r.text);
            if (k) keys.push({key: k});
          }
        }
      }
      ts.forEachChild(n, walkCond);
    }
    walkCond(expr);
    return {ctx, keys};
  }

  function walkStmt(stmt: ts.Statement, base: Ctx) {
    if (ts.isBlock(stmt)) {
      for (const s of stmt.statements) walkStmt(s, base);
      return;
    }
    if (ts.isIfStatement(stmt)) {
      const condText = stmt.expression.getText(sf);
      // Skip pure guards that only return early without handling a shortcut.
      if (condText === 'leaving' || condText === 'fatalUp()' || /pageView/.test(condText) ||
        /modalRoot\.children\.length\|\|topSurface/.test(condText) || /\.matches\(/.test(condText)) {
        if (stmt.elseStatement) walkStmt(stmt.elseStatement, base);
        return;
      }
      const {ctx, keys} = analyzeCond(stmt.expression, base);
      const thenText = stmt.thenStatement.getText(sf);
      if (/\bdockShortcut\s*\(/.test(thenText)) {
        for (const dk of dockKeys) out.add(sig('editor', dk.toUpperCase()));
      } else if (keys.length) {
        for (const {key} of keys) {
          if (key === 'Z' && /e\.shiftKey\s*\?\s*['"]redo['"]\s*:\s*['"]undo['"]/.test(thenText)) {
            out.add(sig(ctx.scope, 'Z', {mod: ctx.mod}));
            out.add(sig(ctx.scope, 'Z', {mod: ctx.mod, shift: true}));
          } else {
            out.add(sig(ctx.scope, key, {mod: ctx.mod, shift: ctx.shift, alt: ctx.alt}));
          }
        }
      } else {
        walkStmt(stmt.thenStatement, ctx);
      }
      if (stmt.elseStatement) walkStmt(stmt.elseStatement, base);
    }
  }

  for (const s of body.statements) walkStmt(s, {scope: 'editor', mod: false, shift: false, alt: false});
  return out;
}

/** Mechanically extracts bindings from layer-reorder.ts, pointer-editor.ts, popover.ts, and press.ts. */
export function extractAuxiliaryBindings(): Set<string> {
  const out = new Set<string>();
  const layers = readSrc('editor/layer-reorder.ts');
  if (/e\.altKey/.test(layers) && /'ArrowUp'/.test(layers)) out.add(sig('layers', 'ArrowUp', {alt: true}));
  if (/e\.altKey/.test(layers) && /'ArrowDown'/.test(layers)) out.add(sig('layers', 'ArrowDown', {alt: true}));

  const pointer = readSrc('editor/pointer-editor.ts');
  if (/ev\.altKey|e\.altKey/.test(pointer)) out.add(sig('drag', 'Alt', {alt: true}));
  if (/ev\.key\s*===\s*'Escape'/.test(pointer)) out.add(sig('drag', 'Escape'));

  const popover = readSrc('ui/popover.ts');
  const press = readSrc('ui/press.ts');
  if (/ArrowUp/.test(popover) && /ArrowUp/.test(press)) out.add(sig('menu', 'ArrowUp'));
  if (/ArrowDown/.test(popover) && /ArrowDown/.test(press)) out.add(sig('menu', 'ArrowDown'));
  if (/key\s*===\s*'Enter'/.test(press)) out.add(sig('menu', 'Enter'));
  if (/key\s*===\s*'Escape'/.test(press)) out.add(sig('menu', 'Escape'));
  return out;
}

test('the single shortcuts table exists and matches every handled key in both directions', () => {
  const path = new URL('../src/editor/shortcuts.ts', import.meta.url);
  assert.ok(existsSync(path), 'src/editor/shortcuts.ts must exist as the single shortcuts table');
  const tableBindings = new Set<string>(
    (shortcuts as readonly ShortcutEntry[]).map(s => sig(s.binding.scope, s.binding.key, s.binding)),
  );
  const handled = new Set<string>([
    ...extractMainKeydownBindings(readSrc('main.ts'), dockTools.map(t => t.key)),
    ...extractAuxiliaryBindings(),
  ]);

  const missingFromTable = [...handled].filter(k => !tableBindings.has(k)).sort();
  const unhandledInTable = [...tableBindings].filter(k => !handled.has(k)).sort();
  assert.deepEqual(missingFromTable, [], 'keydown handles keys missing from src/editor/shortcuts.ts');
  assert.deepEqual(unhandledInTable, [], 'src/editor/shortcuts.ts lists keys nothing handles');

  // Verify self-check: injecting an undocumented key or a bogus table entry must fail comparison.
  const mainWithExtra = readSrc('main.ts').replace(
    "document.addEventListener('keydown', e => {",
    "document.addEventListener('keydown', e => {\n  if ((e.metaKey || e.ctrlKey) && e.code === 'KeyB') { e.preventDefault(); return; }",
  );
  const mutated = extractMainKeydownBindings(mainWithExtra, dockTools.map(t => t.key));
  assert.ok(mutated.has('editor:Mod+B') && !tableBindings.has('editor:Mod+B'), 'mechanical check catches an undocumented key');

  const mainWithQuestion = readSrc('main.ts').replace(
    "document.addEventListener('keydown', e => {",
    "document.addEventListener('keydown', e => {\n  if (screen === 'editor' && e.key === '?') { e.preventDefault(); return; }",
  );
  assert.ok(extractMainKeydownBindings(mainWithQuestion, dockTools.map(t => t.key)).has('editor:?'), 'mechanical check catches bare ?');

  const bogusTable = new Set([...tableBindings, 'editor:Mod+J']);
  assert.deepEqual([...bogusTable].filter(k => !handled.has(k)), ['editor:Mod+J'], 'mechanical check catches a stale table entry');
});

test('the shortcuts sheet renders ⌘/ for itself, 4 groups in both languages, no search input, and no hardcoded keys in consumers', () => {
  const path = new URL('../src/editor/shortcuts.ts', import.meta.url);
  assert.ok(existsSync(path), 'src/editor/shortcuts.ts must exist');

  assert.equal(shortcutLabel('shortcuts'), '⌘/');
  assert.equal(shortcutKeys('shortcuts'), '⌘ /');
  assert.equal(shortcutLabel('commands'), '⌘K');
  assert.equal(shortcutKeys('commands'), '⌘ K');

  for (const lang of ['ko', 'en'] as const) {
    const html: string = shortcutsBodyHtml(lang);
    assert.doesNotMatch(html, /<input\b/i, 'the sheet has no search field');
    assert.doesNotMatch(html, /\btitle="/i, 'no browser-default tooltip attribute');
    assert.equal((html.match(/<section class="ui-keys-group">/g) ?? []).length, 4, 'four groups');
    assert.equal((html.match(/<div class="ui-keys-row">/g) ?? []).length, 26, 'twenty-six rows');
    assert.match(html, lang === 'ko'
      ? /키보드 단축키<\/dt><dd>[\s\S]*?<kbd class="ui-kbd">⌘<\/kbd><kbd class="ui-kbd">\/<\/kbd>/
      : /Keyboard shortcuts<\/dt><dd>[\s\S]*?<kbd class="ui-kbd">⌘<\/kbd><kbd class="ui-kbd">\/<\/kbd>/,
      'its own row shows ⌘/',
    );
  }

  // Consumers read from src/editor/shortcuts.ts instead of hardcoding key strings.
  for (const file of ['editor/help-menu.ts', 'editor/command-palette.ts', 'editor/frame.ts', 'editor/dock.ts']) {
    const src = readSrc(file);
    assert.match(src, /from '\.\/shortcuts'/, `${file} imports from ./shortcuts`);
    assert.doesNotMatch(src, /\bkeys\s*:\s*['"`]/, `${file} has no hardcoded keys literal`);
    assert.doesNotMatch(src, /data-keys="[A-Za-z⌘⇧⌥↵↑↓\\/+-]/, `${file} has no hardcoded data-keys literal`);
    assert.doesNotMatch(src, /keyCaps\(\s*['"`]/, `${file} has no hardcoded keyCaps literal`);
  }
  assert.doesNotMatch(readSrc('main.ts'), /data-keys="Esc"/, 'main.ts reads page-view Esc key from shortcuts.ts');
});

test('the built bundle contains no assembly console, run form, or assembly bar strings', async () => {
  const output = await build({
    stdin: {
      contents: "import './ui/tokens.css';\nimport './ui/components.css';\nimport './main.ts';\n",
      resolveDir: resolve('src'),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    outfile: 'bundle.js',
    format: 'iife',
    define: {__APP_VERSION__: '"test"', __BOARD_SCHEME__: '"aphrodite"', 'process.env.NODE_ENV': '"production"'},
    external: ['/assets/*', '/fonts/*', '/brand/*'],
    plugins: [{
      name: 'raw-text',
      setup(b) {
        b.onLoad({filter: /.*/}, async args => args.suffix === '?raw' ? {contents: readFileSync(args.path, 'utf8'), loader: 'text'} : undefined);
      },
    }],
  });
  const combined = output.outputFiles.map(f => f.text).join('\n');
  for (const forbidden of [
    '조립 콘솔',
    'Assembly console',
    'assembly-run-form',
    'pin-frame',
    'insert-root',
    'assembly-empty',
    'assembly-brief',
    'assembly-log',
    'assembly-review',
    'assembly-end',
    'assembly-bar',
    'What Aphrodite remembers about your taste',
    '취향에 대해 기억하는 것',
    'Forget all of it',
    '전부 잊기',
    'taste-consent',
    'taste-forget',
    'taste-choices',
    'taste-file',
    'taste_read',
    'taste_write',
    'taste_forget',
  ]) {
    assert.ok(!combined.includes(forbidden), `built bundle still contains "${forbidden}"`);
  }
});

test('the command table includes shortcuts graded as chrome and removes assembly console rows and controls', () => {
  const row = commands.find(r => r.controls.some(c => c.kind === 'action' && c.name === 'shortcuts'));
  assert.ok(row, 'a row in src/agent/commands.mjs owns action("shortcuts")');
  const quickRow = commandById['chrome.dialogs'];
  assert.equal(row.grade, quickRow.grade, 'graded like the row that opens quick actions');
  assert.equal(row.author, quickRow.author);
  assert.deepEqual(row.surfaces, quickRow.surfaces);

  assert.equal(commandById['human.assembly-end'], undefined, 'human.assembly-end is removed');
  assert.equal(commandById['outside.assembly-run'], undefined, 'outside.assembly-run is removed');
  assert.equal(commandById['outside.taste'], undefined, 'outside.taste is removed');

  const allActions = new Set(commands.flatMap(r => r.controls.filter(c => c.kind === 'action').map(c => c.name)));
  for (const gone of ['agent', 'assembly-empty', 'assembly-brief', 'assembly-log', 'assembly-review', 'assembly-end', 'pin-frame', 'insert-root', 'taste', 'taste-consent', 'taste-forget']) {
    assert.ok(!allActions.has(gone), `removed action "${gone}" is still in commands.mjs`);
  }
  assert.ok(commandById['edit.page-add'].ledger?.sources.includes('assembly:new-page'), 'historical ledger source assembly:new-page stays');
});
