import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import ts from 'typescript';
import {commands, commandById} from '../src/agent/commands.mjs';
import {dockTools} from '../src/editor/dock';
import {commandTable, filterCommands} from '../src/editor/command-palette';
import {frameMenus} from '../src/editor/frame';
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
  'menu:Meta': 'Clears held-key map on Meta release because macOS omits keyup for keys held with Meta (src/ui/press.ts)',
  'layers:Escape': 'Cancels an active layer pointer-reorder drag (src/editor/layer-reorder.ts); drag cancel is shown on esc',
  'tooltip:Escape': 'Dismisses an open tooltip without consuming the key (src/ui/tooltip.ts)',
  'tooltip:Enter': 'Dismisses an open tooltip when activating a control (src/ui/tooltip.ts)',
  'tooltip:Space': 'Dismisses an open tooltip when activating a control (src/ui/tooltip.ts)',
  'sheet:Mod+C': 'Allows copying error text inside the fatal recovery sheet (src/ui/press.ts)',
};

/**
 * Keyboard listeners deliberately not scanned, each with a reason. Currently empty: every
 * keydown, keyup, and keypress listener across src/ is scanned by the fail-closed extractor.
 */
const UNSCANNED_HANDLERS: Record<string, string> = {};

/**
 * Fail-closed AST extractor for a single keyboard listener body (keydown/keyup/keypress).
 * Whitelists statement kinds and expression shapes: any try/loop/switch, destructuring of the
 * event, unresolved variable mentioning key/code, branch inside a matched key's body (such as a
 * modifier check), or if inside an exact guard's body fails closed naming `${file}:${line}`.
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
    allowKeyIdAlias?: boolean;
    extractVarKeyCalls?: readonly string[];
  } = {},
): Set<string> {
  const out = new Set<string>();
  const keyPropRe = new RegExp(`\\b${param}\\.(?:key|code|keyCode|which|charCode)\\b`);
  const modPropRe = new RegExp(`\\b${param}\\.(?:metaKey|ctrlKey|shiftKey|altKey)\\b`);
  const fail = (node: ts.Node, reason: string): never => {
    throw new Error(`${file}:${lineOf(sf, node)}: fail-closed extractor cannot read ${reason}: ${node.getText(sf).slice(0, 120)}`);
  };

  type State = {
    scope: string;
    mod: boolean;
    shift: boolean;
    alt: boolean;
    aliases: Set<string>;
    modAliases: Set<string>;
    narrowedKeys: Set<string>;
  };

  const cloneState = (s: State): State => ({
    ...s,
    aliases: new Set(s.aliases),
    modAliases: new Set(s.modAliases),
    narrowedKeys: new Set(s.narrowedKeys),
  });

  const mentionsKey = (text: string, s: State): boolean => {
    if (keyPropRe.test(text)) return true;
    if (s.aliases.size && new RegExp(`\\b(?:${[...s.aliases].join('|')})\\b`).test(text)) return true;
    return false;
  };
  const mentionsMod = (text: string, s: State): boolean => {
    if (modPropRe.test(text)) return true;
    if (s.modAliases.size && new RegExp(`\\b(?:${[...s.modAliases].join('|')})\\b`).test(text)) return true;
    return false;
  };

  function isKeyAccessor(expr: ts.Expression, s: State): 'key' | 'code' | null {
    const e = unwrap(expr);
    const t = e.getText(sf);
    if (t === `${param}.code`) return 'code';
    if (t === `${param}.key` || t === `${param}.key.toLowerCase()` || t === `keyName(${param})` || s.aliases.has(t)) return 'key';
    if (t.endsWith('.toLowerCase()') && s.aliases.has(t.slice(0, -'.toLowerCase()'.length))) return 'key';
    return null;
  }

  function extractKeysFromExpr(expr: ts.Expression, s: State, negated = false): {keys: string[]; foundKeyExpr: boolean} {
    const e = unwrap(expr);
    const keys: string[] = [];
    let foundKeyExpr = false;

    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
      return extractKeysFromExpr(e.operand, s, !negated);
    }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
        const l = extractKeysFromExpr(e.left, s, negated);
        const r = extractKeysFromExpr(e.right, s, negated);
        return {keys: [...l.keys, ...r.keys], foundKeyExpr: l.foundKeyExpr || r.foundKeyExpr};
      }
      if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        const lText = e.left.getText(sf), rText = e.right.getText(sf);
        if (lText === `${param}.key.length` || rText === `${param}.key.length`) {
          return {keys: [], foundKeyExpr: false};
        }
        const lk = isKeyAccessor(e.left, s), rk = isKeyAccessor(e.right, s);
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
        if (mentionsKey(e.getText(sf), s)) fail(e, 'unsupported key comparison');
        return {keys: [], foundKeyExpr: false};
      }
      if (mentionsKey(e.getText(sf), s)) fail(e, 'unsupported binary expression on key');
      return {keys: [], foundKeyExpr: false};
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === 'includes' && e.arguments.length === 1) {
      const argKind = isKeyAccessor(e.arguments[0], s);
      if (argKind && ts.isArrayLiteralExpression(e.expression.expression)) {
        for (const el of e.expression.expression.elements) {
          if (!ts.isStringLiteral(el)) return fail(e, 'non-literal element in key includes()');
          const k = normalizeKeyToken(argKind, el.text);
          if (k) keys.push(k);
        }
        return {keys, foundKeyExpr: true};
      }
      if (mentionsKey(e.getText(sf), s)) fail(e, 'unsupported includes() call on key');
    }
    if (ts.isCallExpression(e)) {
      const fnName = e.expression.getText(sf);
      if (fnName === 'composingKey' || fnName === 'keyName') return {keys: [], foundKeyExpr: false};
      if (mentionsKey(e.getText(sf), s)) fail(e, 'unsupported call referencing key');
    }
    if (mentionsKey(e.getText(sf), s)) fail(e, 'unrecognized key expression');
    return {keys: [], foundKeyExpr};
  }

  function isSingleReturn(stmt: ts.Statement): boolean {
    if (ts.isReturnStatement(stmt)) return true;
    if (ts.isBlock(stmt) && stmt.statements.length === 1 && ts.isReturnStatement(stmt.statements[0])) return true;
    return false;
  }

  function analyzeMods(condText: string, base: State): State {
    const ctx = cloneState(base);
    if (/\bscreen\s*===\s*['"]home['"]/.test(condText)) ctx.scope = 'home';
    else if (/\bscreen\s*===\s*['"]editor['"]/.test(condText)) ctx.scope = 'editor';
    else if (/surface\.kind\s*===\s*['"]sheet['"]/.test(condText)) ctx.scope = 'sheet';
    const modAliasPos = base.modAliases.size ? new RegExp(`\\b(?:${[...base.modAliases].join('|')})\\b`).test(condText) : false;
    const modPos = modAliasPos || new RegExp(`\\b${param}\\.(?:metaKey|ctrlKey)\\b`).test(condText);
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

  function isKeyIdExpr(expr: ts.Expression): boolean {
    const t = unwrap(expr).getText(sf).replace(/\s+/g, '');
    return t === `${param}.code||${param}.key`;
  }

  /** Inspects a VariableStatement: registers known key/mod aliases, fails closed on destructuring or unrecognized key declarations. */
  function handleVarStmt(stmt: ts.VariableStatement, s: State, allowedKeys?: ReadonlySet<string>): void {
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isObjectBindingPattern(decl.name) || ts.isArrayBindingPattern(decl.name)) {
        const initText = decl.initializer?.getText(sf) ?? '';
        if (initText === param || new RegExp(`\\b${param}\\b`).test(initText)) {
          fail(decl, 'destructuring of key event');
        }
        continue;
      }
      if (!decl.initializer) continue;
      const initRaw = decl.initializer.getText(sf);
      const initCompact = initRaw.replace(/\s+/g, '');
      if (ts.isIdentifier(decl.name)) {
        if (initCompact === `keyName(${param})` || initCompact === `${param}.key.toLowerCase()` || initCompact === `${param}.key`) {
          s.aliases.add(decl.name.text);
          continue;
        }
        if (initCompact === `${param}.metaKey||${param}.ctrlKey` || initCompact === `${param}.ctrlKey||${param}.metaKey`) {
          s.modAliases.add(decl.name.text);
          continue;
        }
        if (opts.allowKeyIdAlias && isKeyIdExpr(decl.initializer)) {
          continue;
        }
        if (opts.extractVarKeyCalls && ts.isCallExpression(decl.initializer) && opts.extractVarKeyCalls.includes(decl.initializer.expression.getText(sf))) {
          for (const arg of decl.initializer.arguments) {
            const {keys} = extractKeysFromExpr(arg, s);
            for (const k of keys) out.add(sig(s.scope, k, {mod: s.mod, shift: s.shift, alt: s.alt}));
          }
          continue;
        }
      }
      if (allowedKeys && allowedKeys.size) {
        checkExprInsideMatched(decl.initializer, allowedKeys, s, false);
        continue;
      }
      if (mentionsKey(initRaw, s)) {
        fail(decl, 'variable declaration referencing key');
      }
    }
  }

  /** Checks an expression inside an already-matched key body (or after a narrowed filter guard). */
  function checkExprInsideMatched(node: ts.Node, allowedKeys: ReadonlySet<string>, s: State, allowZShiftRedo: boolean): void {
    if (ts.isConditionalExpression(node)) {
      const condText = node.condition.getText(sf);
      if (mentionsMod(condText, s)) {
        const isZRedo = allowZShiftRedo && new RegExp(`^${param}\\.shiftKey\\s*\\?\\s*['"]redo['"]\\s*:\\s*['"]undo['"]$`).test(node.getText(sf));
        if (!isZRedo) fail(node, 'modifier branch inside matched key body');
        return;
      }
      if (mentionsKey(condText, s)) {
        const {keys, foundKeyExpr} = extractKeysFromExpr(node.condition, s);
        if (!foundKeyExpr || keys.some(k => !allowedKeys.has(k))) fail(node, 'key branch outside matched keys');
      }
      checkExprInsideMatched(node.whenTrue, allowedKeys, s, allowZShiftRedo);
      checkExprInsideMatched(node.whenFalse, allowedKeys, s, allowZShiftRedo);
      return;
    }
    if (ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)) {
      if (mentionsKey(node.getText(sf), s)) {
        const {keys, foundKeyExpr} = extractKeysFromExpr(node, s);
        if (!foundKeyExpr || keys.some(k => !allowedKeys.has(k))) fail(node, 'key comparison outside matched keys');
        return;
      }
    }
    ts.forEachChild(node, child => checkExprInsideMatched(child, allowedKeys, s, allowZShiftRedo));
  }

  /** Verifies an exact guard's body contains no branches, no unreadable statements, and no key/mod checks. */
  function walkGuardBody(stmt: ts.Statement, s: State): void {
    if (ts.isReturnStatement(stmt)) {
      if (stmt.expression && (mentionsKey(stmt.expression.getText(sf), s) || mentionsMod(stmt.expression.getText(sf), s))) {
        fail(stmt, 'key/modifier reference in guard return');
      }
      return;
    }
    if (ts.isBlock(stmt)) {
      if (!stmt.statements.length || !ts.isReturnStatement(stmt.statements.at(-1)!)) {
        fail(stmt, 'guard block not ending in return');
      }
      for (const inner of stmt.statements) walkGuardBody(inner, s);
      return;
    }
    if (ts.isExpressionStatement(stmt)) {
      if (mentionsKey(stmt.getText(sf), s) || mentionsMod(stmt.getText(sf), s)) {
        fail(stmt, 'key/modifier reference in guard body');
      }
      return;
    }
    fail(stmt, `statement ${ts.SyntaxKind[stmt.kind]} inside guard body`);
  }

  /** Walks the body of a matched key branch: forbids modifier branches, new keys, loops, switches, and try/catch. */
  function walkMatchedBody(stmt: ts.Statement, allowedKeys: ReadonlySet<string>, s: State, allowZShiftRedo: boolean): void {
    if (ts.isEmptyStatement(stmt)) return;
    if (ts.isBlock(stmt)) {
      const inner = cloneState(s);
      for (const st of stmt.statements) walkMatchedBody(st, allowedKeys, inner, allowZShiftRedo);
      return;
    }
    if (ts.isVariableStatement(stmt)) {
      handleVarStmt(stmt, s, allowedKeys);
      return;
    }
    if (ts.isReturnStatement(stmt)) {
      if (stmt.expression) checkExprInsideMatched(stmt.expression, allowedKeys, s, allowZShiftRedo);
      return;
    }
    if (ts.isExpressionStatement(stmt)) {
      checkExprInsideMatched(stmt.expression, allowedKeys, s, allowZShiftRedo);
      return;
    }
    if (ts.isIfStatement(stmt)) {
      const condText = stmt.expression.getText(sf);
      if (mentionsMod(condText, s)) {
        fail(stmt, 'modifier branch inside matched key body');
      }
      if (mentionsKey(condText, s)) {
        const {keys, foundKeyExpr} = extractKeysFromExpr(stmt.expression, s);
        if (!foundKeyExpr || keys.some(k => !allowedKeys.has(k))) {
          fail(stmt, 'key branch inside matched key body');
        }
      }
      walkMatchedBody(stmt.thenStatement, allowedKeys, s, allowZShiftRedo);
      if (stmt.elseStatement) walkMatchedBody(stmt.elseStatement, allowedKeys, s, allowZShiftRedo);
      return;
    }
    if (ts.isTryStatement(stmt) && !stmt.catchClause && stmt.finallyBlock) {
      walkMatchedBody(stmt.tryBlock, allowedKeys, s, allowZShiftRedo);
      walkMatchedBody(stmt.finallyBlock, allowedKeys, s, allowZShiftRedo);
      return;
    }
    fail(stmt, `statement ${ts.SyntaxKind[stmt.kind]} inside matched key body`);
  }

  function walkStmt(stmt: ts.Statement, base: State): void {
    if (ts.isEmptyStatement(stmt)) return;
    if (ts.isBlock(stmt)) {
      const inner = cloneState(base);
      for (const s of stmt.statements) walkStmt(s, inner);
      return;
    }
    if (ts.isVariableStatement(stmt)) {
      handleVarStmt(stmt, base, base.narrowedKeys.size ? base.narrowedKeys : undefined);
      return;
    }
    if (ts.isReturnStatement(stmt)) {
      if (stmt.expression) {
        if (base.narrowedKeys.size) checkExprInsideMatched(stmt.expression, base.narrowedKeys, base, false);
        else if (mentionsKey(stmt.expression.getText(sf), base)) fail(stmt, 'return expression referencing key');
      }
      return;
    }
    if (ts.isExpressionStatement(stmt)) {
      if (base.narrowedKeys.size) {
        checkExprInsideMatched(stmt.expression, base.narrowedKeys, base, false);
        return;
      }
      if (mentionsKey(stmt.getText(sf), base)) {
        fail(stmt, 'top-level expression statement referencing key');
      }
      return;
    }
    if (ts.isIfStatement(stmt)) {
      const condText = stmt.expression.getText(sf);
      if (opts.exactGuards?.includes(condText)) {
        walkGuardBody(stmt.thenStatement, base);
        if (stmt.elseStatement) walkStmt(stmt.elseStatement, base);
        return;
      }

      // Negated early-return filter guard, e.g.: `if (!e.altKey || !['ArrowUp','ArrowDown'].includes(e.key)) return;`
      if (isSingleReturn(stmt.thenStatement) && !stmt.elseStatement && /!/.test(condText) && mentionsKey(condText, base)) {
        const {keys} = extractKeysFromExpr(stmt.expression, base);
        if (!keys.length) fail(stmt, 'negated key guard without extractable keys');
        const alt = new RegExp(`!${param}\\.altKey\\b`).test(condText);
        const mod = new RegExp(`!${param}\\.metaKey\\b|!${param}\\.ctrlKey\\b`).test(condText);
        const shift = new RegExp(`!${param}\\.shiftKey\\b`).test(condText);
        for (const k of keys) {
          out.add(sig(base.scope, k, {mod: base.mod || mod, shift: base.shift || shift, alt: base.alt || alt}));
          base.narrowedKeys.add(k);
        }
        return;
      }

      const ctx = analyzeMods(condText, base);
      const {keys, foundKeyExpr} = extractKeysFromExpr(stmt.expression, base);
      const thenText = stmt.thenStatement.getText(sf);

      if (opts.dockKeys && /\bdockShortcut\s*\(/.test(thenText)) {
        const dockSet = new Set(opts.dockKeys.map(dk => dk.toUpperCase()));
        for (const dk of dockSet) out.add(sig('editor', dk));
        walkMatchedBody(stmt.thenStatement, dockSet, ctx, false);
      } else if (keys.length) {
        const keySet = new Set(keys);
        for (const k of keys) {
          if (k === 'Z' && new RegExp(`${param}\\.shiftKey\\s*\\?\\s*['"]redo['"]\\s*:\\s*['"]undo['"]`).test(thenText)) {
            out.add(sig(ctx.scope, 'Z', {mod: ctx.mod}));
            out.add(sig(ctx.scope, 'Z', {mod: ctx.mod, shift: true}));
          } else {
            out.add(sig(ctx.scope, k, {mod: ctx.mod, shift: ctx.shift, alt: ctx.alt}));
          }
        }
        walkMatchedBody(stmt.thenStatement, keySet, ctx, keySet.has('Z'));
      } else if (foundKeyExpr) {
        fail(stmt, 'key condition that yielded no keys');
      } else if (opts.allowMetaSuppressor && condText === `${param}.metaKey||${param}.ctrlKey`) {
        walkMatchedBody(stmt.thenStatement, new Set(), ctx, false);
      } else {
        walkStmt(stmt.thenStatement, ctx);
      }
      if (stmt.elseStatement) walkStmt(stmt.elseStatement, base);
      return;
    }
    fail(stmt, `unsupported statement kind ${ts.SyntaxKind[stmt.kind]}`);
  }

  const rootState: State = {
    scope: initialScope,
    mod: false,
    shift: false,
    alt: false,
    aliases: new Set(opts.keyAliases ?? []),
    modAliases: new Set(),
    narrowedKeys: new Set(),
  };
  for (const s of body.statements) walkStmt(s, rootState);
  return out;
}

type KeyListener = {
  sf: ts.SourceFile;
  node: ts.Node;
  event: 'keydown' | 'keyup' | 'keypress';
  attachment: 'addEventListener' | 'on';
  handlerName: string;
  target: string;
  line: number;
  body: ts.Block;
  param: string;
};

const KEY_EVENTS = new Set(['keydown', 'keyup', 'keypress']);
const ON_KEY_PROPS = new Map<string, 'keydown' | 'keyup' | 'keypress'>([
  ['onkeydown', 'keydown'],
  ['onkeyup', 'keyup'],
  ['onkeypress', 'keypress'],
]);

function stringLikeText(expr: ts.Expression): string | null {
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return expr.text;
  return null;
}

/** Finds every keyboard listener (addEventListener with string or template literal, or onkey*= assignment) for keydown, keyup, and keypress. */
function findKeyListeners(file: string, source: string): KeyListener[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const decls = new Map<string, ts.ArrowFunction | ts.FunctionDeclaration | ts.FunctionExpression>();
  function indexDecls(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) decls.set(node.name.text, node);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      decls.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, indexDecls);
  }
  indexDecls(sf);

  function resolveFn(arg: ts.Expression, site: ts.Node): {body: ts.Block; param: string; handlerName: string} {
    let fn: ts.ArrowFunction | ts.FunctionDeclaration | ts.FunctionExpression | undefined;
    const handlerName = arg.getText(sf);
    if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) fn = arg;
    else if (ts.isIdentifier(arg)) fn = decls.get(arg.text);
    if (!fn || !fn.body || !ts.isBlock(fn.body)) {
      throw new Error(`${file}:${lineOf(sf, site)}: fail-closed extractor cannot resolve keyboard listener callback`);
    }
    const param = fn.parameters[0] && ts.isIdentifier(fn.parameters[0].name) ? fn.parameters[0].name.text : 'e';
    return {body: fn.body, param, handlerName};
  }

  const found: KeyListener[] = [];
  function visit(node: ts.Node) {
    // 1. target.addEventListener('keydown'|`keydown`|'keyup'|'keypress', fn)
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'addEventListener' && node.arguments.length >= 2) {
      const evArg = node.arguments[0];
      const evName = stringLikeText(evArg);
      if (evName && KEY_EVENTS.has(evName)) {
        const {body, param, handlerName} = resolveFn(node.arguments[1], node);
        found.push({
          sf,
          node,
          event: evName as 'keydown' | 'keyup' | 'keypress',
          attachment: 'addEventListener',
          handlerName,
          target: node.expression.expression.getText(sf),
          line: lineOf(sf, node),
          body,
          param,
        });
      } else if (!evName && /\bkey(?:down|up|press)?\b/i.test(evArg.getText(sf))) {
        throw new Error(`${file}:${lineOf(sf, node)}: fail-closed extractor cannot read dynamic keyboard event name: ${evArg.getText(sf)}`);
      }
    }
    // 2. target.onkeydown = fn / target.onkeyup = fn / target.onkeypress = fn (or ['onkeydown'] = fn)
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      let propName: string | null = null;
      let target = '';
      if (ts.isPropertyAccessExpression(node.left)) {
        propName = node.left.name.text;
        target = node.left.expression.getText(sf);
      } else if (ts.isElementAccessExpression(node.left)) {
        propName = stringLikeText(node.left.argumentExpression);
        target = node.left.expression.getText(sf);
      }
      const ev = propName ? ON_KEY_PROPS.get(propName) : undefined;
      if (ev) {
        const {body, param, handlerName} = resolveFn(node.right, node);
        found.push({
          sf,
          node,
          event: ev,
          attachment: 'on',
          handlerName,
          target,
          line: lineOf(sf, node),
          body,
          param,
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return found;
}

/** Extracts bindings from every keyboard listener in `mainTs` with fail-closed AST checks. */
export function extractMainKeydownBindings(mainTs: string, dockKeys: readonly string[]): Set<string> {
  const listeners = findKeyListeners('src/main.ts', mainTs);
  assert.equal(listeners.length, 2, `src/main.ts must have exactly 2 keyboard listeners (shelf drag cancel + main shortcuts), found ${listeners.length}`);
  const out = new Set<string>();
  for (const l of listeners) {
    if (l.handlerName === 'cancel') {
      for (const b of extractFromHandlerBody('src/main.ts', l.sf, l.body, l.param, 'drag')) out.add(b);
    } else {
      const exactGuards = [
        'fatalUp()',
        'pageView&&!modalRoot.children.length',
        'modalRoot.children.length||topSurface().kind===\'toast\'',
        '(e.target as HTMLElement).matches(\'input,textarea,select\')',
      ];
      for (const b of extractFromHandlerBody('src/main.ts', l.sf, l.body, l.param, 'editor', {dockKeys, exactGuards})) out.add(b);
    }
  }
  return out;
}

/** Extracts bindings from every keyboard listener in `src/ui/press.ts` (all 4 listeners: held-key down/up + route down/up). */
export function extractPressKeyBindings(pressTs: string): Set<string> {
  const listeners = findKeyListeners('src/ui/press.ts', pressTs);
  assert.equal(listeners.length, 4, `src/ui/press.ts must have 4 keyboard listeners (held down/up + route down/up), found ${listeners.length}`);
  const out = new Set<string>();
  for (const l of listeners) {
    const id = `src/ui/press.ts:${l.line}`;
    if (id in UNSCANNED_HANDLERS) continue;
    if (l.handlerName === 'route') {
      for (const b of extractFromHandlerBody('src/ui/press.ts', l.sf, l.body, l.param, 'menu', {
        exactGuards: ['composingKey(e)'],
        allowKeyIdAlias: true,
        extractVarKeyCalls: ['topSurface'],
      })) out.add(b);
    } else {
      for (const b of extractFromHandlerBody('src/ui/press.ts', l.sf, l.body, l.param, 'menu', {
        exactGuards: ['!e.isTrusted', 'composingKey(e)'],
        allowKeyIdAlias: true,
      })) out.add(b);
    }
  }
  return out;
}

/** Mechanically extracts every keyboard binding across every file in `src/` (fails closed on unknown files or shapes). */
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
  for (const [key, reason] of Object.entries(UNSCANNED_HANDLERS)) {
    assert.ok(reason.trim().length >= 10, `UNSCANNED_HANDLERS['${key}'] must explain why it is not read`);
  }

  for (const rel of allSrcFiles()) {
    const src = readSrc(rel);
    const listeners = findKeyListeners(`src/${rel}`, src);
    if (!listeners.length) continue;
    assert.ok(knownFiles.has(rel), `unexpected keyboard listener in src/${rel}:${listeners[0].line} (${listeners[0].event}) — add it to the extractor`);

    if (rel === 'main.ts') {
      for (const b of extractMainKeydownBindings(src, dockKeys)) out.add(b);
    } else if (rel === 'ui/popover.ts') {
      assert.equal(listeners.length, 1);
      const l = listeners[0];
      for (const b of extractFromHandlerBody(`src/${rel}`, l.sf, l.body, l.param, 'menu', {
        exactGuards: ['!e.isTrusted||e.isComposing||e.repeat', '!box', '!here'],
      })) out.add(b);
    } else if (rel === 'ui/press.ts') {
      for (const b of extractPressKeyBindings(src)) out.add(b);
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

  // 4. Handler body inside try/catch, try/finally, and loops.
  assert.throws(
    () => extractMainKeydownBindings(injectMain("try { if (e.key === 'j') { e.preventDefault(); return; } } catch {}"), dockKeys),
    failClosed,
    'shape 4a: try/catch statement in handler fails closed',
  );
  assert.throws(
    () => extractMainKeydownBindings(injectMain("try { if (e.key === 'j') { e.preventDefault(); return; } } finally {}"), dockKeys),
    failClosed,
    'shape 4b: try/finally statement in handler fails closed alike',
  );
  assert.throws(
    () => extractMainKeydownBindings(injectMain("for (const ch of ['j']) { if (e.key === ch) return; }"), dockKeys),
    failClosed,
    'shape 4c: loop statement in handler fails closed',
  );

  // 5. An if whose condition equals an exact guard and whose body returns with a hidden if inside.
  assert.throws(
    () => extractMainKeydownBindings(
      mainSrc.replace(
        "document.addEventListener('keydown', e => {\n  if(fatalUp())return;",
        "document.addEventListener('keydown', e => {\n  if(fatalUp()){ if(e.key==='j') return; return; }",
      ),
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
  const extraListenerMsg = /src\/main\.ts must have exactly 3 keyboard listeners \(shelf drag cancel \+ human-lease \+ main shortcuts\), found 4/;
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\nwindow.onkeydown = e => { if (e.key === 'j') e.preventDefault(); };`, dockKeys),
    extraListenerMsg,
    'shape 8: window.onkeydown= is found by listener finder with exact count mismatch message',
  );

  // 9. addEventListener(`keydown`, ...) with a template literal.
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\ndocument.addEventListener(\`keydown\`, e => { if (e.key === 'j') e.preventDefault(); });`, dockKeys),
    extraListenerMsg,
    'shape 9: template-literal addEventListener(`keydown`, ...) is found by listener finder with exact count mismatch message',
  );

  // 10. keyup (and keypress) listeners.
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\nwindow.addEventListener('keyup', e => { if (e.key === 'j') e.preventDefault(); });`, dockKeys),
    extraListenerMsg,
    'shape 10a: keyup listener is found by listener finder with exact count mismatch message',
  );
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\nwindow.addEventListener('keypress', e => { if (e.key === 'j') e.preventDefault(); });`, dockKeys),
    extraListenerMsg,
    'shape 10b: keypress listener is found by listener finder with exact count mismatch message',
  );

  // 11. The first handler in src/ui/press.ts.
  const mutatedPress = pressSrc.replace(
    "if(key==='Enter'||key===' '){",
    "if(key==='j')return;\n    if(key==='Enter'||key===' '){",
  );
  const pressBindings = extractPressKeyBindings(mutatedPress);
  assert.ok(pressBindings.has('menu:J'), 'shape 11: first handler in src/ui/press.ts is scanned and catches menu:J');
});

test('D2c: fail-closed extractor rejects all eleven expression, operator, wrapper, alias, and extension evasion shapes', () => {
  const mainSrc = readSrc('main.ts');
  const pressSrc = readSrc('ui/press.ts');
  const dockKeys = dockTools.map(t => t.key);
  const injectMain = (snippet: string) => mainSrc.replace(
    "document.addEventListener('keydown', e => {",
    `document.addEventListener('keydown', e => {\n  ${snippet}`,
  );
  const failMain = /src\/main\.ts:\d+: fail-closed extractor cannot read/;
  const failPress = /src\/ui\/press\.ts:\d+: fail-closed extractor cannot read/;

  // 1. Module function taking the event inside an if condition: if (isMine(e))
  assert.throws(
    () => extractMainKeydownBindings(injectMain("if (isMine(e)) { e.preventDefault(); return; }"), dockKeys),
    failMain,
    'evasion 1: unallowlisted function call isMine(e) in condition fails closed',
  );

  // 2. Bare module function taking the event as a statement: jKeys(e);
  assert.throws(
    () => extractMainKeydownBindings(injectMain("jKeys(e);"), dockKeys),
    failMain,
    'evasion 2: bare unallowlisted function call jKeys(e) fails closed',
  );

  // 3. Bracket property access: e['key']
  assert.throws(
    () => extractMainKeydownBindings(injectMain("if ((e.metaKey || e.ctrlKey) && e['key'] === 'j') { e.preventDefault(); return; }"), dockKeys),
    failMain,
    "evasion 3: bracket access e['key'] fails closed",
  );

  // 4. Optional chaining: e?.key
  assert.throws(
    () => extractMainKeydownBindings(injectMain("if ((e.metaKey || e.ctrlKey) && e?.key === 'j') { e.preventDefault(); return; }"), dockKeys),
    failMain,
    'evasion 4: optional chaining e?.key fails closed',
  );

  // 5. Type assertion on the event parameter: (e as KeyboardEvent).key
  assert.throws(
    () => extractMainKeydownBindings(injectMain("if ((e.metaKey || e.ctrlKey) && (e as KeyboardEvent).key === 'j') { e.preventDefault(); return; }"), dockKeys),
    failMain,
    'evasion 5: type assertion (e as KeyboardEvent).key fails closed',
  );

  // 6. Event alias: const ev = e; ev.key
  assert.throws(
    () => extractMainKeydownBindings(injectMain("const ev = e; if ((ev.metaKey || ev.ctrlKey) && ev.key === 'j') { ev.preventDefault(); return; }"), dockKeys),
    failMain,
    'evasion 6: event alias const ev = e fails closed',
  );

  // 7. Negated condition using !== in a positive branch (swallows every ⌘ key except K and Z).
  assert.throws(
    () => extractMainKeydownBindings(injectMain("if ((e.metaKey || e.ctrlKey) && e.key !== 'k' && e.key !== 'z') { e.preventDefault(); return; }"), dockKeys),
    failMain,
    'evasion 7: !== key comparison in a positive branch fails closed instead of reading as ===',
  );

  // 8. addEventListener(KEY_EVENT, ...) with a constant (non-string-literal event name).
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\nconst KEY_EVENT = 'keydown';\ndocument.addEventListener(KEY_EVENT, e => { if ((e.metaKey || e.ctrlKey) && e.key === 'j') e.preventDefault(); });`, dockKeys),
    failMain,
    'evasion 8: non-literal addEventListener(KEY_EVENT, ...) fails closed',
  );

  // 9. Abusing the `id` alias (`const id = e.code || e.key`) in the first handler of src/ui/press.ts.
  const mutatedPressId = pressSrc.replace(
    "const id=e.code||e.key;",
    "const id=e.code||e.key;\n    if(id==='KeyJ')return;",
  );
  assert.throws(
    () => extractPressKeyBindings(mutatedPressId),
    failPress,
    'evasion 9: reading the id alias outside held.* in src/ui/press.ts fails closed',
  );

  // 10. Wrapper attaching a keyboard listener: listen(document, 'keydown', ...)
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\nlisten(document, 'keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'j') e.preventDefault(); });`, dockKeys),
    failMain,
    "evasion 10a: wrapper call listen(document, 'keydown', ...) fails closed",
  );
  assert.throws(
    () => extractMainKeydownBindings(`${mainSrc}\nfunction listen(t: EventTarget, ev: string, fn: EventListener) { t.addEventListener(ev, fn); }`, dockKeys),
    failMain,
    'evasion 10b: wrapper definition forwarding non-literal addEventListener(ev, fn) fails closed',
  );

  // 11. Keyboard handler in a .mjs (or .js / .tsx) file under src/.
  const tmpDir = mkdtempSync(join(tmpdir(), 'aphrodite-keys-'));
  const mjsPath = join(tmpDir, 'hidden.mjs');
  const jsPath = join(tmpDir, 'hidden.js');
  const tsxPath = join(tmpDir, 'hidden.tsx');
  try {
    writeFileSync(mjsPath, "document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'j') e.preventDefault(); });\n");
    writeFileSync(jsPath, "export const ok = 1;\n");
    writeFileSync(tsxPath, "export const ok = 2;\n");
    const listed = allSrcFiles(`${tmpDir}/`);
    assert.deepEqual(listed, ['hidden.js', 'hidden.mjs', 'hidden.tsx'], 'allSrcFiles scans .mjs, .js, and .tsx in addition to .ts');
    assert.throws(
      () => extractAllKeydownBindings(dockKeys, `${tmpDir}/`),
      /unexpected keyboard listener in src\/hidden\.mjs:1/,
      'evasion 11: keyboard listener in a .mjs file under src/ fails closed',
    );
  } finally {
    for (const p of [mjsPath, jsPath, tsxPath]) if (existsSync(p)) unlinkSync(p);
    if (existsSync(tmpDir)) rmdirSync(tmpDir);
  }

  // try/catch and try/finally are treated alike inside matched key bodies too.
  const matchedTryCatchOk = mainSrc.replace(
    "if(modalRoot.querySelector('#command-search'))closeModal();else commandsModal();",
    "try{if(modalRoot.querySelector('#command-search'))closeModal();else commandsModal();}catch{}",
  );
  assert.ok(extractMainKeydownBindings(matchedTryCatchOk, dockKeys).has('editor:Mod+K'), 'clean try/catch inside matched body is treated like try/finally');
  const matchedTryCatchBad = mainSrc.replace(
    "if(modalRoot.querySelector('#command-search'))closeModal();else commandsModal();",
    "try{closeModal();}catch{if(e.shiftKey)return;}",
  );
  assert.throws(() => extractMainKeydownBindings(matchedTryCatchBad, dockKeys), failMain, 'modifier branch inside catch block of matched body fails closed');
  const matchedTryFinallyBad = mainSrc.replace(
    "if(modalRoot.querySelector('#command-search'))closeModal();else commandsModal();",
    "try{closeModal();}finally{if(e.shiftKey)return;}",
  );
  assert.throws(() => extractMainKeydownBindings(matchedTryFinallyBad, dockKeys), failMain, 'modifier branch inside finally block of matched body fails closed');
});

test('D3: editor Escape in the sheet explains both putting the card away and leaving a page', () => {
  assert.equal(words['keys.cardHide'].en, 'Put the card away or leave a page');
  assert.equal(words['keys.cardHide'].ko, '카드를 치우거나 페이지에서 나오기');
});

test('D4: no catalogue or person-visible src string spells a keyboard shortcut itself, and filled sentences read cleanly', () => {
  const geometryLabels = new Set(['item.width', 'item.height', 'item.x', 'item.y']);
  const offenders: string[] = [];
  for (const [key, entry] of Object.entries(words)) {
    if (geometryLabels.has(key)) continue;
    for (const lang of ['en', 'ko'] as const) {
      const text = entry[lang];
      if (/[⌘⇧⌥⌃↵↑↓←→]/.test(text)) offenders.push(`${key}.${lang}: modifier/arrow symbol`);
      if (/\b(?:Esc|Escape|Enter|Space|Tab|Ctrl|Cmd|Option)\b|Shift\+/.test(text)) offenders.push(`${key}.${lang}: named key or modifier`);
      if (/(?:^|[\s·(])(?:[VHFRGAP])(?:\s+(?:to|select|hand|add|new|reference|Get|preview)|[로을를은는]\s|\s+(?:선택|손|컴포넌트|새|레퍼런스|미리))/.test(text)) {
        offenders.push(`${key}.${lang}: single-letter shortcut`);
      }
    }
  }

  // Every person-visible string across src/ (excluding shortcuts.ts, words.ts already checked above, and text addressed to agents)
  // must not spell a key symbol, named key, modifier, or "Press X" / "X를 눌러" outside shortcuts.ts.
  const AGENT_TEXT_FILES: Record<string, string> = {
    'agent/playbook.mjs': 'Playbook instructions addressed to connected agents, not person-visible UI',
    'agent/commands.mjs': 'Agent/MCP command catalogue descriptions addressed to agents, not person-visible UI',
  };
  const NON_KEY_PROSE: Record<string, string> = {
    'design/fonts.ts:Space Grotesk': 'Typeface name in font registry, not a keyboard shortcut',
  };
  const HARDCODED_KEY_RE = /[⌘⇧⌥]|\b(?:Esc|Enter|Space|Tab|Ctrl|Cmd|Option)\b|Shift\+|\bPress [A-Z]\b|(?:^|[\s.])[A-Z]를 눌러/;
  const isCodeKeyToken = (n: ts.Node, text: string): boolean => {
    if (!/^(?:Enter|Space|Tab|Escape)$/.test(text)) return false;
    const p = n.parent;
    if (ts.isBinaryExpression(p) && (p.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || p.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)) return true;
    if (ts.isCaseClause(p)) return true;
    if (ts.isReturnStatement(p)) {
      let cur: ts.Node | undefined = p.parent;
      while (cur && !ts.isFunctionDeclaration(cur)) cur = cur.parent;
      if (cur && ts.isFunctionDeclaration(cur) && cur.name?.text === 'keyName') return true;
    }
    return false;
  };
  const scanUiStrings = (rel: string, source: string): string[] => {
    const hits: string[] = [];
    const sf = ts.createSourceFile(`src/${rel}`, source, ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node) => {
      if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
        if (ts.isImportDeclaration(n.parent) || ts.isExportDeclaration(n.parent)) return;
        const text = n.text;
        if (HARDCODED_KEY_RE.test(text) && !isCodeKeyToken(n, text) && !(`${rel}:${text}` in NON_KEY_PROSE)) {
          hits.push(`src/${rel}:${lineOf(sf, n)}: hardcoded shortcut in UI string (${text.slice(0, 60)})`);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return hits;
  };
  for (const rel of allSrcFiles()) {
    if (rel === 'editor/shortcuts.ts' || rel === 'ui/words.ts' || rel in AGENT_TEXT_FILES) continue;
    offenders.push(...scanUiStrings(rel, readSrc(rel)));
  }
  assert.deepEqual(offenders, [], 'UI sentences in words.ts and person-visible src/ strings must fill shortcuts from shortcuts.ts');

  // Self-checks: scanner catches symbols, named keys, modifiers, and single-letter hints in any src file, while leaving key comparisons alone.
  for (const [label, sample] of [
    ['symbol ⌘', "toast('Press ⌘J to run');"],
    ['named Esc', "say('Esc 취소');"],
    ['named Enter', "toast('Hit Enter to apply');"],
    ['named Space', "toast('Hold Space to pan');"],
    ['named Tab', "toast('Use Tab to move');"],
    ['Ctrl', "toast('Ctrl+K opens palette');"],
    ['Cmd', "toast('Cmd+K opens palette');"],
    ['Shift+', "toast('Shift+1 fits all');"],
    ['Option', "toast('Hold Option to unsnap');"],
    ['Press A', "toast('Press A to add');"],
    ['A를 눌러', "toast('A를 눌러 추가');"],
  ] as const) {
    assert.equal(scanUiStrings('editor/sample.ts', sample).length, 1, `D4 scanner catches ${label}`);
  }
  assert.deepEqual(scanUiStrings('editor/sample.ts', "if (e.key === 'Enter' || e.code === 'Space') return;"), [], 'D4 scanner ignores bare key comparison tokens');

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
  const mainSrc = readSrc('main.ts');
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

    // menuRun row draws two parts with a word after each: ↑ ↓ 이동 · ↵ 실행 / ↑ ↓ move · ↵ run (matching Quick Actions footer).
    const menuRow = html.match(/<div class="ui-keys-row"><dt>([^<]+)<\/dt><dd class="ui-keys-seq">([\s\S]*?)<\/dd><\/div>/);
    assert.ok(menuRow, `found menuRun row in ${lang}`);
    assert.equal(menuRow![1], lang === 'ko' ? '메뉴와 목록에서' : 'In menus and lists');
    assert.doesNotMatch(menuRow![2], /ui-keys-or|또는|\bor\b/, `${lang} menuRun row has no "or"/"또는"`);
    if (lang === 'ko') {
      assert.match(menuRow![2], /<kbd class="ui-kbd">↑<\/kbd><kbd class="ui-kbd">↓<\/kbd><\/span><span class="ui-keys-word">이동<\/span><\/span><span class="ui-keys-sep"[^>]*>·<\/span><span class="ui-keys-alt"><span class="ui-keys"><kbd class="ui-kbd">↵<\/kbd><\/span><span class="ui-keys-word">실행<\/span>/);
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

test('the rail blocks menu shows the quiet second line for rows whose command has sub.* and leaves other rows unchanged', () => {
  const palette = commandTable({hasSelection: true, canUndo: true, canRedo: true, approved: false, viewport: 'desktop', sections: true});
  for (const lang of ['ko', 'en'] as const) {
    const html = frameMenus({language: lang, panelOpen: true, viewOnly: false, media: false, theme: 'system'}, '')['rail-block'];
    const buttons = [...html.matchAll(/<button[^>]*data-action="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)];
    assert.deepEqual(buttons.map(m => m[1]), ['component-explorer', 'reference', 'autofill']);
    for (const [, actionName, inner] of buttons) {
      const cmd = palette.find(c => c.action === actionName);
      assert.ok(cmd, `commandTable has ${actionName}`);
      if (cmd!.sub) {
        const subText = cmd!.sub[lang];
        assert.match(inner, new RegExp(`<span class="ui-menu-text"><span class="ui-menu-name">[^<]+<\\/span><span class="ui-menu-sub">${subText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}<\\/span><\\/span>`), `${lang} ${actionName} renders its quiet second line`);
      } else {
        assert.doesNotMatch(inner, /ui-menu-sub|ui-menu-text/, `${lang} ${actionName} stays an unchanged single-line row`);
      }
    }
  }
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
