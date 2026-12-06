import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import ts from 'typescript';
import {commands, commandById} from '../src/agent/commands.mjs';
import {dockTools} from '../src/editor/dock';
import {commandTable, filterCommands} from '../src/editor/command-palette';
import {shortcuts, shortcutGroups, shortcutKeys, shortcutLabel, shortcutsBodyHtml, type KeyBinding, type ShortcutEntry} from '../src/editor/shortcuts';
import {words, word} from '../src/ui/words';
import {tourSteps} from '../src/workspace/onboarding';
import {connectionMenuHtml} from '../src/ui/notices';
import {editorCalls, noop} from './support/editor-calls';

/**
 * 0.3-N7b (+ fix 1): fail-closed mechanical checks for the single shortcuts table, caps-vs-binding
 * consistency, catalogue sentences free of hardcoded keys, guards, built bundle, and command table.
 */

const srcRoot = fileURLToPath(new URL('../src/', import.meta.url));
const srcUrl = (rel: string) => new URL(`../src/${rel}`, import.meta.url);
const readSrc = (rel: string) => readFileSync(srcUrl(rel), 'utf8');

function allSrcFiles(dir = srcRoot): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== 'vendor' && name !== 'generated') out.push(...allSrcFiles(full));
    } else if (name.endsWith('.ts')) {
      out.push(full.slice(srcRoot.length));
    }
  }
  return out.sort();
}

/** Canonical cap list for any KeyBinding: the sheet's caps and its binding cannot disagree. */
function canonicalCaps(b: KeyBinding): string[] {
  const caps: string[] = [];
  if (b.shift) caps.push('⇧');
  if (b.alt && b.key !== 'Alt') caps.push('⌥');
  if (b.mod) caps.push('⌘');
  const map: Record<string, string> = {
    Space: 'Space',
    Escape: 'esc',
    Enter: '↵',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    '-': '−',
    Alt: '⌥',
  };
  caps.push(map[b.key] ?? b.key);
  return caps;
}

/** Normalizes a key or code literal from a keydown condition into the table's canonical key name. */
function normalizeKeyToken(kind: 'key' | 'code', raw: string): string | null {
  if (kind === 'code') {
    if (raw === 'Space') return 'Space';
    if (raw === 'Escape') return 'Escape';
    if (raw === 'Enter' || raw === 'NumpadEnter') return 'Enter';
    if (raw === 'Slash') return '/';
    if (raw === 'Backslash') return '\\';
    if (raw === 'Equal') return '+';
    if (raw === 'Minus') return '-';
    if (/^Key([A-Z])$/.test(raw)) return raw.slice(3);
    if (/^Digit(\d)$/.test(raw)) return raw.slice(5);
    return raw;
  }
  if (raw === ' ') return 'Space';
  if (raw === 'Escape' || raw === 'Enter' || raw === 'Tab' || raw === 'Home' || raw === 'End') return raw;
  if (raw === 'ArrowUp' || raw === 'ArrowDown' || raw === 'ArrowLeft' || raw === 'ArrowRight') return raw;
  if (raw === '=' || raw === '+') return '+';
  if (raw === '-' || raw === '−') return '-';
  if (raw === '|' || raw === '\\') return '\\';
  if (raw.length === 1 && /[a-z]/i.test(raw)) return raw.toUpperCase();
  return raw;
}

function sig(scope: string, key: string, mods: {mod?: boolean; shift?: boolean; alt?: boolean} = {}): string {
  return `${scope}:${mods.shift ? 'Shift+' : ''}${mods.mod ? 'Mod+' : ''}${mods.alt ? 'Alt+' : ''}${key}`;
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function unwrap(expr: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
  return expr;
}

/**
 * Keys handled by the app's UI/accessibility machinery that are deliberately omitted from the
 * 26-row user shortcuts sheet. Every entry carries a reason; nothing can be silently outside.
 */
const UNLISTED_KEYS: Record<string, string> = {
  'menu:Home': 'Standard ARIA menu navigation: jump to first row (src/ui/popover.ts)',
  'menu:End': 'Standard ARIA menu navigation: jump to last row (src/ui/popover.ts)',
  'menu:ArrowRight': 'Standard ARIA submenu navigation: open submenu (src/ui/popover.ts)',
  'menu:ArrowLeft': 'Standard ARIA submenu navigation: close submenu (src/ui/popover.ts)',
  'menu:Tab': 'Dialog and popover focus-trap cycling (src/ui/press.ts)',
  'menu:Space': 'Standard keyboard button activation on focused controls (src/ui/press.ts)',
  'layers:Escape': 'Cancels an active layer pointer-reorder drag (src/editor/layer-reorder.ts); drag cancel is shown on esc',
  'tooltip:Escape': 'Dismisses an open tooltip without consuming the key (src/ui/tooltip.ts)',
  'tooltip:Enter': 'Dismisses an open tooltip when activating a control (src/ui/tooltip.ts)',
  'tooltip:Space': 'Dismisses an open tooltip when activating a control (src/ui/tooltip.ts)',
  'sheet:Mod+C': 'Allows copying error text inside the fatal recovery sheet (src/ui/press.ts)',
};

/**
 * Fail-closed AST extractor for a single keydown listener body.
 * Recognizes explicit key/code comparisons, array `.includes(...)` (and negated early-return guards),
 * `dockShortcut(...)`, and local `key = keyName(e)` / `k = e.key.toLowerCase()` aliases.
 * Any `switch`, unrecognized comparison on `.key`/`.code`/`.keyCode`/`.which`/`.charCode`, or
 * unrecognized branch touching key properties throws with `${file}:${line}`.
 */
function extractFromHandlerBody(
  file: string,
  sf: ts.SourceFile,
  body: ts.Block,
  param: string,
  initialScope: string,
  opts: {
    dockKeys?: readonly string[];
    keyAliases?: ReadonlySet<string>;
    exactGuards?: readonly string[];
    allowMetaSuppressor?: boolean;
  } = {},
): Set<string> {
  const out = new Set<string>();
  const aliases = new Set<string>(opts.keyAliases ?? []);
  for (const stmt of body.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          const init = decl.initializer.getText(sf);
          if (init === `keyName(${param})` || init === `${param}.key.toLowerCase()` || init === `${param}.key`) {
            aliases.add(decl.name.text);
          }
        }
      }
    }
  }

  const keyExprRe = new RegExp(`\\b${param}\\.(?:key|code|keyCode|which|charCode)\\b`);
  const aliasRe = aliases.size ? new RegExp(`\\b(?:${[...aliases].join('|')})\\b`) : null;
  const mentionsKey = (text: string) => keyExprRe.test(text) || (aliasRe ? aliasRe.test(text) : false);
  const fail = (node: ts.Node, reason: string): never => {
    throw new Error(`${file}:${lineOf(sf, node)}: fail-closed extractor cannot read ${reason}: ${node.getText(sf).slice(0, 120)}`);
  };

  type Ctx = {scope: string; mod: boolean; shift: boolean; alt: boolean};

  function isKeyAccessor(expr: ts.Expression): 'key' | 'code' | null {
    const e = unwrap(expr);
    const t = e.getText(sf);
    if (t === `${param}.code`) return 'code';
    if (t === `${param}.key` || t === `${param}.key.toLowerCase()` || aliases.has(t)) return 'key';
    if (t.endsWith('.toLowerCase()') && aliases.has(t.slice(0, -'.toLowerCase()'.length))) return 'key';
    return null;
  }

  function extractKeysFromExpr(expr: ts.Expression, negated = false): {keys: string[]; foundKeyExpr: boolean} {
    const e = unwrap(expr);
    const keys: string[] = [];
    let foundKeyExpr = false;

    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
      return extractKeysFromExpr(e.operand, !negated);
    }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
        const l = extractKeysFromExpr(e.left, negated);
        const r = extractKeysFromExpr(e.right, negated);
        return {keys: [...l.keys, ...r.keys], foundKeyExpr: l.foundKeyExpr || r.foundKeyExpr};
      }
      if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        const lText = e.left.getText(sf), rText = e.right.getText(sf);
        // Allowed non-key length checks like `e.key.length === 1` / `e.key.length !== 1`.
        if (lText === `${param}.key.length` || rText === `${param}.key.length`) {
          return {keys: [], foundKeyExpr: false};
        }
        const lk = isKeyAccessor(e.left), rk = isKeyAccessor(e.right);
        if (lk && ts.isStringLiteral(unwrap(e.right))) {
          const lit = (unwrap(e.right) as ts.StringLiteral).text;
          const k = normalizeKeyToken(lk, lit);
          if (k) keys.push(k);
          return {keys, foundKeyExpr: true};
        }
        if (rk && ts.isStringLiteral(unwrap(e.left))) {
          const lit = (unwrap(e.left) as ts.StringLiteral).text;
          const k = normalizeKeyToken(rk, lit);
          if (k) keys.push(k);
          return {keys, foundKeyExpr: true};
        }
        if (mentionsKey(e.getText(sf))) fail(e, 'unsupported key comparison');
        return {keys: [], foundKeyExpr: false};
      }
      if (mentionsKey(e.getText(sf))) fail(e, 'unsupported binary expression on key');
      return {keys: [], foundKeyExpr: false};
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === 'includes' && e.arguments.length === 1) {
      const argKind = isKeyAccessor(e.arguments[0]);
      if (argKind && ts.isArrayLiteralExpression(e.expression.expression)) {
        for (const el of e.expression.expression.elements) {
          if (!ts.isStringLiteral(el)) return fail(e, 'non-literal element in key includes()');
          const k = normalizeKeyToken(argKind, el.text);
          if (k) keys.push(k);
        }
        return {keys, foundKeyExpr: true};
      }
      if (mentionsKey(e.getText(sf))) fail(e, 'unsupported includes() call on key');
    }
    if (ts.isCallExpression(e)) {
      const fnName = e.expression.getText(sf);
      if (fnName === 'composingKey' || fnName === 'keyName') return {keys: [], foundKeyExpr: false};
      if (mentionsKey(e.getText(sf))) fail(e, 'unsupported call referencing key');
    }
    if (mentionsKey(e.getText(sf))) fail(e, 'unrecognized key expression');
    return {keys: [], foundKeyExpr};
  }

  function isSingleReturn(stmt: ts.Statement): boolean {
    if (ts.isReturnStatement(stmt)) return true;
    if (ts.isBlock(stmt) && stmt.statements.length === 1 && ts.isReturnStatement(stmt.statements[0])) return true;
    return false;
  }

  function analyzeMods(condText: string, base: Ctx): Ctx {
    const ctx: Ctx = {...base};
    if (/\bscreen\s*===\s*['"]home['"]/.test(condText)) ctx.scope = 'home';
    else if (/\bscreen\s*===\s*['"]editor['"]/.test(condText)) ctx.scope = 'editor';
    else if (/surface\.kind\s*===\s*['"]sheet['"]/.test(condText)) ctx.scope = 'sheet';
    const modPos = new RegExp(`\\b${param}\\.(?:metaKey|ctrlKey)\\b`).test(condText);
    const modNeg = new RegExp(`!${param}\\.metaKey\\s*&&\\s*!${param}\\.ctrlKey`).test(condText);
    if (modPos && !modNeg) ctx.mod = true;
    const shiftPos = new RegExp(`\\b${param}\\.shiftKey\\b`).test(condText);
    const shiftNeg = new RegExp(`!${param}\\.shiftKey\\b`).test(condText);
    if (shiftPos && !shiftNeg) ctx.shift = true;
    const altPos = new RegExp(`\\b${param}\\.altKey\\b`).test(condText);
    const altNeg = new RegExp(`!${param}\\.altKey\\b`).test(condText);
    if (altPos && !altNeg) ctx.alt = true;
    return ctx;
  }

  function walkStmt(stmt: ts.Statement, base: Ctx) {
    if (ts.isBlock(stmt)) {
      for (const s of stmt.statements) walkStmt(s, base);
      return;
    }
    if (ts.isSwitchStatement(stmt)) {
      if (mentionsKey(stmt.expression.getText(sf)) || mentionsKey(stmt.getText(sf))) {
        fail(stmt, 'switch statement on key');
      }
      return;
    }
    if (ts.isIfStatement(stmt)) {
      const condText = stmt.expression.getText(sf);
      if (opts.exactGuards?.includes(condText)) {
        // Pure early-return guard verified by exact text (body ends in return).
        const endsWithReturn = isSingleReturn(stmt.thenStatement) ||
          (ts.isBlock(stmt.thenStatement) && stmt.thenStatement.statements.length > 0 &&
            ts.isReturnStatement(stmt.thenStatement.statements.at(-1)!));
        if (condText !== 'leaving' && !endsWithReturn) {
          fail(stmt, 'guard with non-return body');
        }
        if (stmt.elseStatement) walkStmt(stmt.elseStatement, base);
        return;
      }

      // Negated early-return filter guard, e.g.: `if (!e.altKey || !['ArrowUp','ArrowDown'].includes(e.key)) return;`
      if (isSingleReturn(stmt.thenStatement) && !stmt.elseStatement && /!/.test(condText) && mentionsKey(condText)) {
        const {keys} = extractKeysFromExpr(stmt.expression);
        if (!keys.length) fail(stmt, 'negated key guard without extractable keys');
        const alt = new RegExp(`!${param}\\.altKey\\b`).test(condText);
        const mod = new RegExp(`!${param}\\.metaKey\\b|!${param}\\.ctrlKey\\b`).test(condText);
        const shift = new RegExp(`!${param}\\.shiftKey\\b`).test(condText);
        for (const k of keys) out.add(sig(base.scope, k, {mod: base.mod || mod, shift: base.shift || shift, alt: base.alt || alt}));
        return;
      }

      const ctx = analyzeMods(condText, base);
      const {keys, foundKeyExpr} = extractKeysFromExpr(stmt.expression);
      const thenText = stmt.thenStatement.getText(sf);

      if (opts.dockKeys && /\bdockShortcut\s*\(/.test(thenText)) {
        for (const dk of opts.dockKeys) out.add(sig('editor', dk.toUpperCase()));
      } else if (keys.length) {
        for (const k of keys) {
          if (k === 'Z' && new RegExp(`${param}\\.shiftKey\\s*\\?\\s*['"]redo['"]\\s*:\\s*['"]undo['"]`).test(thenText)) {
            out.add(sig(ctx.scope, 'Z', {mod: ctx.mod}));
            out.add(sig(ctx.scope, 'Z', {mod: ctx.mod, shift: true}));
          } else {
            out.add(sig(ctx.scope, k, {mod: ctx.mod, shift: ctx.shift, alt: ctx.alt}));
          }
        }
      } else if (foundKeyExpr) {
        fail(stmt, 'key condition that yielded no keys');
      } else if (opts.allowMetaSuppressor && condText === `${param}.metaKey||${param}.ctrlKey`) {
        // Explicit drag-time meta-shortcut suppressor in pointer-editor.ts (consumes no named shortcut).
      } else {
        walkStmt(stmt.thenStatement, ctx);
      }
      if (stmt.elseStatement) walkStmt(stmt.elseStatement, base);
      return;
    }
    // Any non-if statement that checks key/code (e.g., ternary or lookup table) fails closed unless benign.
    if (ts.isVariableStatement(stmt)) return;
    if (ts.isExpressionStatement(stmt) && mentionsKey(stmt.getText(sf))) {
      // Allow `e.key === 'ArrowDown' ? 1 : -1` only when inside an already-matched key branch (never reached here).
      fail(stmt, 'top-level expression statement referencing key');
    }
  }

  for (const s of body.statements) walkStmt(s, {scope: initialScope, mod: false, shift: false, alt: false});
  return out;
}

/** Finds every `.addEventListener('keydown', ...)` call in a file and resolves its callback function. */
function findKeydownListeners(file: string, source: string): {sf: ts.SourceFile; call: ts.CallExpression; target: string; line: number; body: ts.Block; param: string}[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const decls = new Map<string, ts.ArrowFunction | ts.FunctionDeclaration>();
  function indexDecls(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) decls.set(node.name.text, node);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isArrowFunction(node.initializer)) {
      decls.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, indexDecls);
  }
  indexDecls(sf);

  const found: {sf: ts.SourceFile; call: ts.CallExpression; target: string; line: number; body: ts.Block; param: string}[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'addEventListener' &&
      node.arguments.length >= 2 &&
      ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'keydown') {
      const arg = node.arguments[1];
      let fn: ts.ArrowFunction | ts.FunctionDeclaration | ts.FunctionExpression | undefined;
      if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) fn = arg;
      else if (ts.isIdentifier(arg)) fn = decls.get(arg.text);
      if (!fn || !fn.body || !ts.isBlock(fn.body)) {
        throw new Error(`${file}:${lineOf(sf, node)}: fail-closed extractor cannot resolve keydown listener callback`);
      }
      const param = fn.parameters[0] && ts.isIdentifier(fn.parameters[0].name) ? fn.parameters[0].name.text : 'e';
      found.push({sf, call: node, target: node.expression.expression.getText(sf), line: lineOf(sf, node), body: fn.body, param});
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return found;
}

/** Extracts bindings from `document.addEventListener('keydown', ...)` in `mainTs` with fail-closed AST checks. */
export function extractMainKeydownBindings(mainTs: string, dockKeys: readonly string[]): Set<string> {
  const listeners = findKeydownListeners('src/main.ts', mainTs);
  assert.equal(listeners.length, 2, 'src/main.ts has exactly 2 keydown listeners (shelf drag cancel + main shortcuts)');
  const out = new Set<string>();
  for (const l of listeners) {
    if (l.call.arguments[1].getText(l.sf) === 'cancel') {
      for (const b of extractFromHandlerBody('src/main.ts', l.sf, l.body, l.param, 'drag')) out.add(b);
    } else {
      const exactGuards = [
        'fatalUp()',
        'leaving',
        'pageView&&!modalRoot.children.length',
        'modalRoot.children.length||topSurface().kind===\'toast\'',
        '(e.target as HTMLElement).matches(\'input,textarea,select\')',
      ];
      for (const b of extractFromHandlerBody('src/main.ts', l.sf, l.body, l.param, 'editor', {dockKeys, exactGuards})) out.add(b);
    }
  }
  return out;
}

/** Mechanically extracts every keydown binding across every file in `src/` (fails closed on unknown files or shapes). */
export function extractAllKeydownBindings(dockKeys: readonly string[]): Set<string> {
  const out = new Set<string>();
  const knownFiles = new Set([
    'main.ts',
    'ui/popover.ts',
    'ui/press.ts',
    'design/menu-select.ts',
    'editor/layer-reorder.ts',
    'editor/pointer-editor.ts',
    'ui/tooltip.ts',
  ]);

  for (const rel of allSrcFiles()) {
    const src = readSrc(rel);
    const listeners = findKeydownListeners(`src/${rel}`, src);
    if (!listeners.length) continue;
    assert.ok(knownFiles.has(rel), `unexpected keydown listener in src/${rel}:${listeners[0].line} — add it to the extractor`);

    if (rel === 'main.ts') {
      for (const b of extractMainKeydownBindings(src, dockKeys)) out.add(b);
    } else if (rel === 'ui/popover.ts') {
      assert.equal(listeners.length, 1);
      const l = listeners[0];
      for (const b of extractFromHandlerBody(`src/${rel}`, l.sf, l.body, l.param, 'menu', {
        exactGuards: ['!e.isTrusted||e.isComposing||e.repeat', '!box', '!here'],
      })) out.add(b);
    } else if (rel === 'ui/press.ts') {
      assert.equal(listeners.length, 2, 'src/ui/press.ts has held-key tracker + route');
      const route = listeners.find(l => l.call.arguments[1].getText(l.sf) === 'route');
      assert.ok(route, 'src/ui/press.ts must register route');
      for (const b of extractFromHandlerBody(`src/${rel}`, route.sf, route.body, route.param, 'menu', {
        exactGuards: ['composingKey(e)'],
      })) out.add(b);
    } else if (rel === 'design/menu-select.ts') {
      assert.equal(listeners.length, 1);
      const l = listeners[0];
      for (const b of extractFromHandlerBody(`src/${rel}`, l.sf, l.body, l.param, 'menu')) out.add(b);
    } else if (rel === 'editor/layer-reorder.ts') {
      assert.equal(listeners.length, 1);
      const l = listeners[0];
      for (const b of extractFromHandlerBody(`src/${rel}`, l.sf, l.body, l.param, 'layers', {exactGuards: ['!b']})) out.add(b);
    } else if (rel === 'editor/pointer-editor.ts') {
      assert.equal(listeners.length, 1);
      const l = listeners[0];
      for (const b of extractFromHandlerBody(`src/${rel}`, l.sf, l.body, l.param, 'drag', {allowMetaSuppressor: true})) out.add(b);
      // Verify via AST that pointermove reads ev.altKey for drag-unsnap.
      let altInDrag = false;
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'addEventListener' &&
          n.arguments.length >= 2 && ts.isStringLiteral(n.arguments[0]) && n.arguments[0].text === 'pointermove' &&
          /\.altKey\b/.test(n.arguments[1].getText(l.sf))) {
          altInDrag = true;
        }
        ts.forEachChild(n, visit);
      };
      visit(l.sf);
      assert.ok(altInDrag, 'src/editor/pointer-editor.ts reads altKey during pointermove drag');
      out.add(sig('drag', 'Alt', {alt: true}));
    } else if (rel === 'ui/tooltip.ts') {
      assert.equal(listeners.length, 1);
      const l = listeners[0];
      for (const b of extractFromHandlerBody(`src/${rel}`, l.sf, l.body, l.param, 'tooltip')) out.add(b);
    }
  }
  return out;
}

test('D1: every shortcut row caps agrees with its binding and disagreement fails', () => {
  for (const entry of shortcuts as readonly ShortcutEntry[]) {
    assert.deepEqual([...entry.caps], canonicalCaps(entry.binding), `${entry.id}: caps must match binding`);
  }
  // Changing only caps for zoom-fit to ⇧3 while binding stays Shift+1 must fail canonicalCaps check.
  const zoomFit = (shortcuts as readonly ShortcutEntry[]).find(s => s.id === 'zoom-fit')!;
  assert.notDeepEqual(['⇧', '3'], canonicalCaps(zoomFit.binding), 'mismatched caps ⇧3 disagrees with binding Shift+1');
  // Also ensure src/editor/shortcuts.ts derives caps from binding rather than hand-writing them separately.
  const shortcutsSrc = readSrc('editor/shortcuts.ts');
  assert.doesNotMatch(shortcutsSrc, /\bcaps\s*:\s*\[/, 'caps are derived from binding, not hand-written alongside it');
});

test('D2 & D3: fail-closed extractor matches every handled key against the table + allowlist in both directions', () => {
  const path = new URL('../src/editor/shortcuts.ts', import.meta.url);
  assert.ok(existsSync(path), 'src/editor/shortcuts.ts must exist as the single shortcuts table');
  const tableBindings = new Set<string>(
    (shortcuts as readonly ShortcutEntry[]).map(s => sig(s.binding.scope, s.binding.key, s.binding)),
  );
  const allowlisted = new Set<string>(Object.keys(UNLISTED_KEYS));
  const handled = extractAllKeydownBindings(dockTools.map(t => t.key));

  // No overlap between shortcuts table and allowlist.
  const overlap = [...tableBindings].filter(k => allowlisted.has(k));
  assert.deepEqual(overlap, [], 'allowlist must not duplicate keys already in shortcuts table');

  const known = new Set<string>([...tableBindings, ...allowlisted]);
  const missing = [...handled].filter(k => !known.has(k)).sort();
  const stale = [...known].filter(k => !handled.has(k)).sort();
  assert.deepEqual(missing, [], 'keydown handles keys missing from shortcuts table and allowlist');
  assert.deepEqual(stale, [], 'shortcuts table or allowlist lists keys nothing handles');

  // Self-checks: undocumented keys, pageView-mentioning branch, unreadable shapes, and stale entries all fail.
  const mainSrc = readSrc('main.ts');
  const dockKeys = dockTools.map(t => t.key);

  const mainWithExtra = mainSrc.replace(
    "document.addEventListener('keydown', e => {",
    "document.addEventListener('keydown', e => {\n  if ((e.metaKey || e.ctrlKey) && e.code === 'KeyB') { e.preventDefault(); return; }",
  );
  assert.ok(extractMainKeydownBindings(mainWithExtra, dockKeys).has('editor:Mod+B'), 'catches undocumented Mod+B');

  const mainWithQuestion = mainSrc.replace(
    "document.addEventListener('keydown', e => {",
    "document.addEventListener('keydown', e => {\n  if (screen === 'editor' && e.key === '?') { e.preventDefault(); return; }",
  );
  assert.ok(extractMainKeydownBindings(mainWithQuestion, dockKeys).has('editor:?'), 'catches bare ?');

  // A new branch mentioning `pageView` is NOT skipped!
  const mainWithPageViewKey = mainSrc.replace(
    "document.addEventListener('keydown', e => {",
    "document.addEventListener('keydown', e => {\n  if (pageView || e.key === 'x') { e.preventDefault(); return; }",
  );
  assert.ok(extractMainKeydownBindings(mainWithPageViewKey, dockKeys).has('editor:X'), 'a branch mentioning pageView cannot hide a key');

  // Unreadable comparison shapes fail closed with a message naming the line!
  for (const [label, snippet] of [
    ['startsWith', "if (e.key.startsWith('F')) { e.preventDefault(); return; }"],
    ['keyCode', "if (e.keyCode === 66) { e.preventDefault(); return; }"],
    ['switch', "switch (e.key) { case 'b': e.preventDefault(); return; }"],
    ['regex', "if (/^[a-z]$/.test(e.key)) { e.preventDefault(); return; }"],
  ] as const) {
    const mutated = mainSrc.replace(
      "document.addEventListener('keydown', e => {",
      `document.addEventListener('keydown', e => {\n  ${snippet}`,
    );
    assert.throws(
      () => extractMainKeydownBindings(mutated, dockKeys),
      /src\/main\.ts:\d+: fail-closed extractor cannot read/,
      `unreadable shape (${label}) fails closed naming file:line`,
    );
  }

  const bogusTable = new Set([...known, 'editor:Mod+J']);
  assert.deepEqual([...bogusTable].filter(k => !handled.has(k)), ['editor:Mod+J'], 'catches a stale table entry');
});

test('D2b: fail-closed extractor catches or rejects all eleven evasion shapes', () => {
  const mainSrc = readSrc('main.ts');
  const pressSrc = readSrc('ui/press.ts');
  const dockKeys = dockTools.map(t => t.key);
  const injectMain = (snippet: string) => mainSrc.replace(
    "document.addEventListener('keydown', e => {",
    `document.addEventListener('keydown', e => {\n  ${snippet}`,
  );
  const failClosed = /src\/main\.ts:\d+: fail-closed extractor cannot read/;

  // 1. Key held in a variable declared at the top.
  assert.throws(
    () => extractMainKeydownBindings(injectMain("const isJ = e.key === 'j'; if (isJ) { e.preventDefault(); return; }"), dockKeys),
    failClosed,
    'shape 1: variable holding key comparison fails closed',
  );

  // 2. Destructured const {key} = e.
  assert.throws(
    () => extractMainKeydownBindings(injectMain("const {key} = e; if (key === 'j') { e.preventDefault(); return; }"), dockKeys),
    failClosed,
    'shape 2: destructured {key} = e fails closed',
  );

  // 3. Alias declared inside a block.
  const blockAlias = extractMainKeydownBindings(
    injectMain("if (screen === 'editor') { const k = e.key; if (k === 'j') { e.preventDefault(); return; } }"),
    dockKeys,
  );
  assert.ok(blockAlias.has('editor:J'), 'shape 3: alias declared inside a block is resolved and extracts editor:J');

  // 4. Handler body inside try (and loops).
  assert.throws(
    () => extractMainKeydownBindings(injectMain("try { if (e.key === 'j') { e.preventDefault(); return; } } catch {}"), dockKeys),
    failClosed,
    'shape 4: try statement in handler fails closed',
  );
  assert.throws(
    () => extractMainKeydownBindings(injectMain("for (const ch of ['j']) { if (e.key === ch) return; }"), dockKeys),
    failClosed,
    'shape 4b: loop statement in handler fails closed',
  );

  // 5. An if whose condition equals an exact guard and whose body returns with a hidden if inside.
  assert.throws(
    () => extractMainKeydownBindings(
      mainSrc.replace('if(fatalUp())return;', "if(fatalUp()){ if(e.key==='j') return; return; }"),
      dockKeys,
    ),
    failClosed,
    'shape 5: if inside an exact guard body fails closed',
  );

  // 6. The block for a board that is closing (if (leaving) { ... }).
  const leavingExtra = extractMainKeydownBindings(
    mainSrc.replace('if(!modalRoot.children.length&&!pageView)return;}', "if(k==='j'){e.preventDefault();return;}if(!modalRoot.children.length&&!pageView)return;}"),
    dockKeys,
  );
  assert.ok(leavingExtra.has('editor:J'), 'shape 6: closing-board block (leaving) is scanned and catches editor:J');

  // 7. A modifier branch inside the body of an if that already matched a key (⇧⌘K inside ⌘K).
  assert.throws(
    () => extractMainKeydownBindings(
      mainSrc.replace(
        "if(modalRoot.querySelector('#command-search'))closeModal();else commandsModal();",
        "if(e.shiftKey){closeModal();return;}if(modalRoot.querySelector('#command-search'))closeModal();else commandsModal();",
      ),
      dockKeys,
    ),
    failClosed,
    'shape 7: modifier branch inside matched key body (⇧⌘K inside ⌘K) fails closed',
  );

  // 8. window.onkeydown = ...
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\nwindow.onkeydown = e => { if (e.key === 'j') e.preventDefault(); };`, dockKeys),
    /keydown|listener|2/i,
    'shape 8: window.onkeydown= is found by listener finder',
  );

  // 9. addEventListener(`keydown`, ...) with a template literal.
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\ndocument.addEventListener(\`keydown\`, e => { if (e.key === 'j') e.preventDefault(); });`, dockKeys),
    /keydown|listener|2/i,
    'shape 9: template-literal addEventListener(`keydown`, ...) is found by listener finder',
  );

  // 10. keyup (and keypress) listeners.
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\nwindow.addEventListener('keyup', e => { if (e.key === 'j') e.preventDefault(); });`, dockKeys),
    /listener|2/i,
    'shape 10a: keyup listener is found by listener finder',
  );
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\nwindow.addEventListener('keypress', e => { if (e.key === 'j') e.preventDefault(); });`, dockKeys),
    /listener|2/i,
    'shape 10b: keypress listener is found by listener finder',
  );

  // 11. The first handler in src/ui/press.ts.
  const mutatedPress = pressSrc.replace(
    "if(key==='Enter'||key===' '){",
    "if(key==='j')return;\n    if(key==='Enter'||key===' '){",
  );
  const pressBindings = extractPressKeyBindings(mutatedPress);
  assert.ok(pressBindings.has('menu:J'), 'shape 11: first handler in src/ui/press.ts is scanned and catches menu:J');
});

test('D3: editor Escape in the sheet explains both putting the card away and leaving a page', () => {
  assert.equal(words['keys.cardHide'].en, 'Put the card away or leave a page');
  assert.equal(words['keys.cardHide'].ko, '카드를 치우거나 페이지에서 나오기');
});

test('D4: no catalogue or main.ts UI sentence spells a keyboard shortcut itself, and filled sentences read cleanly', () => {
  const geometryLabels = new Set(['item.width', 'item.height', 'item.x', 'item.y']);
  const offenders: string[] = [];
  for (const [key, entry] of Object.entries(words)) {
    if (geometryLabels.has(key)) continue;
    for (const lang of ['en', 'ko'] as const) {
      const text = entry[lang];
      if (/[⌘⇧⌥⌃↵↑↓←→]/.test(text)) offenders.push(`${key}.${lang}: modifier/arrow symbol`);
      if (/\b(?:Esc|Escape|Enter|Space|Tab)\b/.test(text)) offenders.push(`${key}.${lang}: named key`);
      if (/(?:^|[\s·(])(?:[VHFRGAP])(?:\s+(?:to|select|hand|add|new|reference|Get|preview)|[로을를은는]\s|\s+(?:선택|손|컴포넌트|새|레퍼런스|미리))/.test(text)) {
        offenders.push(`${key}.${lang}: single-letter shortcut`);
      }
    }
  }
  // Sentences outside the catalogue (src/main.ts UI strings) must not spell keys by hand either.
  const mainSrc = readSrc('main.ts');
  const mainSf = ts.createSourceFile('src/main.ts', mainSrc, ts.ScriptTarget.Latest, true);
  const scanUiStrings = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      const text = n.text;
      if (/[⌘⇧⌥]/.test(text) || /\bPress [A-Z]\b/.test(text) || /(?:^|[\s.])A를 눌러/.test(text)) {
        offenders.push(`src/main.ts:${lineOf(mainSf, n)}: hardcoded shortcut in UI string (${text.slice(0, 60)})`);
      }
    }
    ts.forEachChild(n, scanUiStrings);
  };
  scanUiStrings(mainSf);
  assert.deepEqual(offenders, [], 'UI sentences in words.ts and main.ts must fill shortcuts from shortcuts.ts');

  // Rendered outputs still carry the real keys from shortcuts.ts.
  for (const lang of ['en', 'ko'] as const) {
    const steps = tourSteps(lang, true);
    assert.ok(steps.find(s => s.id === 'dock')!.body.includes('V'), `${lang} dock tour includes V`);
    assert.ok(steps.find(s => s.id === 'search')!.body.includes('⌘K'), `${lang} search tour includes ⌘K`);
    assert.ok(steps.find(s => s.id === 'search')!.body.includes('Enter'), `${lang} search tour includes Enter`);
    assert.ok(steps.find(s => s.id === 'frame')!.body.includes('Space'), `${lang} frame tour includes Space`);
    assert.ok(steps.find(s => s.id === 'frame')!.body.includes('⇧1'), `${lang} frame tour includes ⇧1`);
    assert.ok(steps.find(s => s.id === 'frame')!.body.includes('⇧2'), `${lang} frame tour includes ⇧2`);
    assert.ok(steps.find(s => s.id === 'agent')!.body.includes('⌘Z'), `${lang} agent tour includes ⌘Z`);
    const conn = connectionMenuHtml({writes: 0, allowed: 'Claude Code', channel: '127.0.0.1:4410'}, lang === 'ko');
    assert.ok(conn.includes('⌘Z'), `${lang} connection menu includes ⌘Z`);
  }

  // frame-form toast mentions pressing A only when hasSectionPage(project) holds.
  assert.match(mainSrc, /if\(form\.id==='frame-form'\)[^\n]*hasSectionPage\(project\)/, 'frame-form gates the Press A hint on hasSectionPage(project)');
  assert.doesNotMatch(mainSrc, /Help \(\?\) → Agent connection|도움말\(\?\) → 에이전트 연결/, 'askModal does not point at removed Help (?) → Agent connection');
});

test('D5: shortcutsModal refuses off-editor screens and the leaving guard swallows ⌘/ without swallowing European ⌘−', () => {
  // 1. shortcutsModal guard: `if (screen !== 'editor') return;`
  const opened: string[] = [];
  const modalScreen: Record<string, unknown> = {
    screen: 'home',
    uiLanguage: 'en',
    word,
    shortcutsBodyHtml,
    showModal: (title: string) => opened.push(title),
    modalRoot: {querySelector: () => null},
    focusOnSurface: noop,
    syncKeysFade: noop,
  };
  editorCalls(['function shortcutsModal('], modalScreen);
  (modalScreen.shortcutsModal as () => void)();
  assert.deepEqual(opened, [], 'shortcutsModal opens nothing on Home');
  modalScreen.screen = 'editor';
  (modalScreen.shortcutsModal as () => void)();
  assert.equal(opened.length, 1, 'shortcutsModal opens on the editor screen');

  // 2. leaving guard's Slash part when a modal is open (`modalRoot.children.length = 1` so line 3023 does not return).
  let keyHandler: ((e: Record<string, unknown>) => void) | undefined;
  let shortcutsCalls = 0, closeCalls = 0;
  const keyScreen: Record<string, unknown> = {
    document: {addEventListener: (_t: string, fn: (e: Record<string, unknown>) => void) => { keyHandler = fn; }},
    fatalUp: () => false,
    leaving: 1,
    pageView: undefined,
    enteredPage: '',
    screen: 'editor',
    modalRoot: {children: [{}], contains: () => false, querySelector: () => null},
    topSurface: () => ({kind: 'dialog'}),
    shortcutsModal: () => { shortcutsCalls++; },
    closeModal: () => { closeCalls++; },
    commandsModal: noop,
    focusRequest: noop,
    openPops: () => [],
    cardOpen: false,
    pins: {card: false},
    leavePage: noop,
    hideCardSoon: noop,
  };
  editorCalls(["document.addEventListener('keydown', e => {"], keyScreen);
  assert.ok(keyHandler, 'keydown listener registered');

  const fire = (init: {key: string; code: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean}) => {
    let prevented = false;
    keyHandler!({
      metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
      target: {matches: () => false, closest: () => null, dataset: {}},
      preventDefault: () => { prevented = true; },
      ...init,
    });
    return prevented;
  };

  assert.equal(fire({key: '/', code: 'Slash', metaKey: true}), true, 'US ⌘/ is swallowed while leaving');
  assert.equal(fire({key: '/', code: 'Digit7', shiftKey: true, metaKey: true}), true, 'German ⌘⇧7 is swallowed while leaving');
  assert.equal(fire({key: 'Dead', code: 'Slash', metaKey: true}), true, 'IME Slash is swallowed while leaving');
  assert.equal(fire({key: '-', code: 'Slash', metaKey: true}), false, 'European ⌘− is not matched by the Slash guard while leaving');
  assert.equal(shortcutsCalls, 0, 'shortcutsModal never runs while leaving');
  assert.equal(closeCalls, 0, 'closeModal never runs on ⌘/ while leaving');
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

test('E1, E2 & E3: sheet rows share Quick Actions word keys, follow sentence rulings, draw Home / as a key cap, and Quick Actions finds shortcuts', () => {
  const palette = commandTable({hasSelection: true, canUndo: true, canRedo: true, approved: false, viewport: 'desktop', sections: true});

  // E3: Quick actions has a row for Keyboard shortcuts with ⌘/, found by 단축키 / shortcuts / keys.
  const shortcutsRow = palette.find(c => c.action === 'shortcuts');
  assert.ok(shortcutsRow, 'Quick actions includes a row for action "shortcuts"');
  assert.equal(shortcutsRow!.ko, '키보드 단축키');
  assert.equal(shortcutsRow!.en, 'Keyboard shortcuts');
  assert.equal(shortcutsRow!.keys, shortcutKeys('shortcuts'));
  for (const [lang, q] of [['ko', '단축키'], ['en', 'shortcuts'], ['en', 'keys'], ['ko', 'shortcuts'], ['ko', 'keys']] as const) {
    const hits = filterCommands(palette, q, lang);
    assert.equal(hits[0]?.action, 'shortcuts', `query "${q}" (${lang}) finds Keyboard shortcuts first`);
  }

  // E1: every single-shortcut sheet row whose command is in Quick Actions matches that Quick Actions row's name in both languages.
  let matched = 0;
  for (const group of shortcutGroups) {
    for (const row of group.rows) {
      if (row.items.length !== 1 || row.items[0].length !== 1) continue;
      const id = row.items[0][0];
      const qa = palette.find(c => c.keys === shortcutKeys(id));
      if (!qa) continue;
      matched++;
      assert.equal(word(row.label, 'en'), qa.en, `sheet row for ${id} matches Quick Actions EN name`);
      assert.equal(word(row.label, 'ko'), qa.ko, `sheet row for ${id} matches Quick Actions KO name`);
    }
  }
  assert.ok(matched >= 16, `at least 16 shared commands matched between sheet and Quick Actions (got ${matched})`);

  // Quick actions names are short names alone; descriptions live in the quiet second line (`sub`).
  const hand = palette.find(c => c.id === 'tool-hand')!;
  assert.equal(hand.en, 'Hand tool');
  assert.equal(hand.ko, '손 도구');
  assert.ok(hand.sub?.en && hand.sub?.ko, 'tool-hand puts its description in the quiet second line');
  const autofill = palette.find(c => c.id === 'autofill')!;
  assert.equal(autofill.en, 'Get Vibe');
  assert.equal(autofill.ko, 'Get Vibe');
  assert.ok(autofill.sub?.en && autofill.sub?.ko, 'autofill puts its description in the quiet second line');
  for (const [key, w] of Object.entries(words)) {
    if (!key.startsWith('qa.') || key === 'qa.go' || key === 'qa.theme') continue;
    assert.doesNotMatch(w.en, /\s·\s/, `${key}.en carries no glued description`);
    assert.doesNotMatch(w.ko, /\s·\s/, `${key}.ko carries no glued description`);
  }

  // E2: sheet sentence rulings, tested on the rendered sheet text in both languages.
  assert.equal(words['keys.dragUnsnap'].ko, '끌고 있을 때 맞춤 끄기');
  assert.equal(words['keys.dragCancel'].ko, '끌고 있을 때 취소');
  assert.equal(words['keys.layerMove'].en, 'Move a layer up or down (layers list)');
  assert.equal(words['keys.zoom'].en, 'Zoom in or out');
  assert.equal(words['keys.menuRun'].ko, '메뉴와 목록에서');
  assert.equal(words['keys.menuRun'].en, 'In menus and lists');

  const stripTags = (s: string) => s.replace(/<[^>]+>/g, '');
  for (const lang of ['ko', 'en'] as const) {
    const html = shortcutsBodyHtml(lang);
    const dts = [...html.matchAll(/<dt>([\s\S]*?)<\/dt>/g)].map(m => stripTags(m[1]));
    const headings = [...html.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/g)].map(m => stripTags(m[1]));
    const notes = [...html.matchAll(/<p class="ui-keys-note">([\s\S]*?)<\/p>/g)].map(m => stripTags(m[1]));
    if (lang === 'en') {
      for (const text of [...dts, ...headings, ...notes]) {
        assert.doesNotMatch(text, /·/, `EN rendered sheet text has no middle dot: "${text}"`);
      }
    } else {
      const koDotted = dts.filter(text => text.includes('·'));
      assert.deepEqual(koDotted, ['확대 · 축소', '레이어 목록에서 순서 올리기 · 내리기'], 'KO sheet <dt> uses · only for the two paired-alternative rows');
    }

    // menuRun row draws two parts with a word after each: ↑ ↓ 고르기 · ↵ 실행 / ↑ ↓ move · ↵ run.
    const menuRow = html.match(/<div class="ui-keys-row"><dt>([^<]+)<\/dt><dd class="ui-keys-seq">([\s\S]*?)<\/dd><\/div>/);
    assert.ok(menuRow, `found menuRun row in ${lang}`);
    assert.equal(menuRow![1], lang === 'ko' ? '메뉴와 목록에서' : 'In menus and lists');
    assert.doesNotMatch(menuRow![2], /ui-keys-or|또는|\bor\b/, `${lang} menuRun row has no "or"/"또는"`);
    if (lang === 'ko') {
      assert.match(menuRow![2], /<kbd class="ui-kbd">↑<\/kbd><kbd class="ui-kbd">↓<\/kbd><\/span><span class="ui-keys-word">고르기<\/span><\/span><span class="ui-keys-sep"[^>]*>·<\/span><span class="ui-keys-alt"><span class="ui-keys"><kbd class="ui-kbd">↵<\/kbd><\/span><span class="ui-keys-word">실행<\/span>/);
    } else {
      assert.match(menuRow![2], /<kbd class="ui-kbd">↑<\/kbd><kbd class="ui-kbd">↓<\/kbd><\/span><span class="ui-keys-word">move<\/span><\/span><span class="ui-keys-sep"[^>]*>·<\/span><span class="ui-keys-alt"><span class="ui-keys"><kbd class="ui-kbd">↵<\/kbd><\/span><span class="ui-keys-word">run<\/span>/);
    }

    // E2: Home footnote renders / as a key cap, and KO has no space before 를.
    if (lang === 'ko') {
      assert.match(html, /홈에서는 <span class="ui-keys"><kbd class="ui-kbd">\/<\/kbd><\/span>를 누르면 보드 찾기 칸으로 가요\./, 'KO Home footnote draws / as a key cap with no space before 를');
    } else {
      assert.match(html, /On Home, <span class="ui-keys"><kbd class="ui-kbd">\/<\/kbd><\/span> goes to the board search\./, 'EN Home footnote draws / as a key cap');
    }
  }

  // Docs and READMEs match the rulings.
  const agentDoc = readFileSync(new URL('../docs/AGENT-CHANNEL.md', import.meta.url), 'utf8');
  assert.doesNotMatch(agentDoc, /영수증마다 `by`|영수증에 `agent:keep`|도움말\(`\?`\) → \*\*에이전트 연결\*\*/, 'docs/AGENT-CHANNEL.md reflects the ledger and archive reality');
  const readmeEn = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const readmeKo = readFileSync(new URL('../docs/i18n/README.ko.md', import.meta.url), 'utf8');
  assert.doesNotMatch(readmeEn, /currently paused until board memory replaces it/, 'README.md stays at main for the shipped build');
  assert.doesNotMatch(readmeKo, /보드 메모리가 대체할 때까지 현재 일시 중지됨/, 'README.ko.md stays at main for the shipped build');
});

test('the built bundle contains no assembly console, run form, assembly bar, or removed taste sheet strings', async () => {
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

test('the command table includes shortcuts graded as chrome and removes assembly console and taste rows and controls', () => {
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
