import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import ts from 'typescript';
import {commands, commandById} from '../src/agent/commands.mjs';
import {dockTools} from '../src/editor/dock';
import {commandTable, filterCommands} from '../src/editor/command-palette';
import {frameMenus} from '../src/editor/frame';
import {shortcuts, shortcutGroups, shortcutKeys, shortcutLabel, shortcutsBodyHtml, opensDialog, type KeyBinding, type ShortcutEntry} from '../src/editor/shortcuts';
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

/** Directories under src/ skipped by allSrcFiles(), keyed by relative path from src/ with a reason. */
const SKIPPED_SRC_DIRS: Record<string, string> = {
  generated: 'Build-generated minified preview iframe bundle (src/generated/library-runtime.js), loaded ?raw into isolated preview iframes, never app chrome',
};

function allSrcFiles(dir = srcRoot, base = dir): string[] {
  const out: string[] = [];
  const prefix = base.endsWith('/') ? base : `${base}/`;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = full.slice(prefix.length);
    if (statSync(full).isDirectory()) {
      if (!(rel in SKIPPED_SRC_DIRS)) out.push(...allSrcFiles(full, prefix));
    } else if (/\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(name) && !/\.d\.[mc]?ts$/.test(name)) {
      out.push(rel);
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
 * Every function or method that may receive the event parameter inside a scanned keyboard
 * listener, bound to `${file}:${callee}` with its reason. Every entry's implementation or
 * WeakMap/WeakSet declaration is verified by the extractor's AST audits below; any other
 * call passing the event parameter fails closed.
 */
const ALLOWED_EVENT_CALLS: Record<string, string> = {
  'src/main.ts:who': 'Records human vs agent dispatch provenance for undo/ledger (src/main.ts); body audited for zero key/code/modifier reads',
  'src/main.ts:dispatchOf': 'Reads human vs agent dispatch provenance from WeakMap (src/agent/dispatch.ts); body audited for zero key/code/modifier reads',
  'src/ui/press.ts:dispatchOf': 'Reads human vs agent dispatch provenance from WeakMap (src/agent/dispatch.ts); body audited for zero key/code/modifier reads',
  'src/ui/press.ts:composingKey': 'Checks IME composition state (isComposing || keyCode === 229) in src/ui/press.ts; body audited',
  'src/ui/press.ts:keyName': 'Normalizes Enter/Space/Arrow/Escape in src/ui/press.ts; recognized as key accessor and body audited',
  'src/ui/press.ts:stop': 'Local helper calling e.preventDefault() and e.stopImmediatePropagation() in src/ui/press.ts; body audited',
  'src/ui/press.ts:fresh.add': 'WeakSet tracking non-repeat keydowns by event object identity in src/ui/press.ts; declaration verified',
  'src/ui/press.ts:fresh.has': 'WeakSet membership check by event object identity in src/ui/press.ts; declaration verified',
  'src/ui/press.ts:releases.set': 'WeakMap mapping keyup event identity to keydown origin in src/ui/press.ts; declaration verified',
  'src/ui/press.ts:releases.get': 'WeakMap lookup by event object identity in src/ui/press.ts; declaration verified',
  'src/ui/press.ts:releases.has': 'WeakMap membership check by event object identity in src/ui/press.ts; declaration verified',
  'src/ui/press.ts:keyboardClicks.set': 'WeakMap attaching originating KeyboardEvent to synthetic click in src/ui/press.ts; declaration verified',
  'src/ui/press.ts:actions.escape': 'Routes an already-matched Escape key in src/ui/press.ts; main.ts callback audited for zero key/modifier reads',
  'src/ui/press.ts:actions.paletteArrow': 'Routes already-matched ArrowUp/ArrowDown in src/ui/press.ts; main.ts callback audited for zero key/modifier reads',
  'src/editor/layer-reorder.ts:commit': 'Passes event for dispatch provenance inside already-matched Alt+Arrow layer move; main.ts layerCommit audited',
  'src/main.ts:opensDialog': 'Matches the event against the table\'s own opens:\'dialog\' bindings (src/editor/shortcuts.ts) so a running bring-in swallows exactly those keys; it handles no key the table lacks (0.3-L2a fix 1 B3)',
};

/** Safe non-key metadata properties on the event parameter (cannot branch on which key was pressed). */
const ALLOWED_EVENT_PROPS: Record<string, string> = {
  isTrusted: 'Distinguishes real user input from synthetic events',
  isComposing: 'IME composition flag',
  repeat: 'Key auto-repeat flag',
  target: 'DOM target element (used for input/textarea/select and block checks)',
  type: 'Event type string (keydown vs keyup in src/ui/press.ts)',
};

/** Safe zero-argument methods on the event parameter. */
const ALLOWED_EVENT_METHODS: Record<string, string> = {
  preventDefault: 'Suppresses browser default action',
  stopImmediatePropagation: 'Stops further listeners on the same target',
  stopPropagation: 'Stops event bubbling',
};

/**
 * Non-string-literal addEventListener sites across src/, each matched to its exact enclosing
 * `for (const type of [...])` literal event array and documented with a reason. Any other
 * non-literal event name fails closed.
 */
const DYNAMIC_EVENT_LISTENERS: Record<string, {file: string; events: readonly string[]; handlerName: string; reason: string}> = {
  'pointer-editor-wait': {
    file: 'src/editor/pointer-editor.ts',
    events: ['pointerup', 'pointercancel'],
    handlerName: 'pointer-wait',
    reason: 'Aborts drag-threshold wait on pointerup/pointercancel; attaches no keyboard events',
  },
  'main-pointer-held': {
    file: 'src/main.ts',
    events: ['pointerup', 'pointercancel'],
    handlerName: 'pointer-held',
    reason: 'Clears pointerHeld on pointerup/pointercancel; attaches no keyboard events',
  },
  'main-human-lease': {
    file: 'src/main.ts',
    events: ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'keydown', 'keyup', 'keypress', 'beforeinput', 'paste', 'drop', 'dragstart'],
    handlerName: 'human-lease',
    reason: 'Reclaims human editing lease on trusted user input; because it includes keydown/keyup/keypress, its body is also scanned by the extractor',
  },
};

/** Non-call references to addEventListener across src/, each with a reason. */
const ALLOWED_LISTENER_REFS: Record<string, string> = {
  'src/design/native-preview.ts:root.addEventListener.bind(root)':
    'Binds shadow-root addEventListener for preview-only installPatternRuntime and installMoaRuntime, which only register literal click/input/change listeners',
};

/**
 * Fail-closed AST extractor for a single keyboard listener body (keydown/keyup/keypress).
 * Whitelists statement kinds, comparison shapes, and EVERY appearance of the event parameter
 * (and any key/modifier/id alias of it): any unallowlisted property, bracket/optional/cast
 * read, event alias, unallowlisted function call, negated `!==` in a positive branch, or
 * unread statement kind fails closed naming `${file}:${line}`.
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
    allowSheetSuppressor?: boolean;
    allowKeyIdAlias?: boolean;
    extractVarKeyCalls?: readonly string[];
  } = {},
): Set<string> {
  const out = new Set<string>();
  const recognized = new Set<ts.Node>();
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
    idAliases: Set<string>;
    narrowedKeys: Set<string>;
  };

  const cloneState = (s: State): State => ({
    ...s,
    aliases: new Set(s.aliases),
    modAliases: new Set(s.modAliases),
    idAliases: new Set(s.idAliases),
    narrowedKeys: new Set(s.narrowedKeys),
  });

  function isNonOptionalProp(node: ts.Node, propName?: string): node is ts.PropertyAccessExpression {
    return ts.isPropertyAccessExpression(node) && !node.questionDotToken && (!propName || node.name.text === propName);
  }

  function isParamProp(node: ts.Node, props: readonly string[]): ts.PropertyAccessExpression | null {
    const e = ts.isExpression(node) ? unwrap(node) : node;
    if (isNonOptionalProp(e) && ts.isIdentifier(e.expression) && e.expression.text === param && props.includes(e.name.text)) {
      return e;
    }
    return null;
  }

  function isKeyLengthExpr(expr: ts.Expression): boolean {
    const e = unwrap(expr);
    if (!isNonOptionalProp(e, 'length')) return false;
    const inner = isParamProp(e.expression, ['key']);
    if (!inner) return false;
    recognized.add(inner);
    return true;
  }

  function isKeyIdExpr(expr: ts.Expression): boolean {
    const e = unwrap(expr);
    if (!ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.BarBarToken) return false;
    const l = isParamProp(e.left, ['code']);
    const r = isParamProp(e.right, ['key']);
    if (!l || !r) return false;
    return true;
  }

  function markKeyIdExpr(expr: ts.Expression): boolean {
    const e = unwrap(expr);
    if (!ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.BarBarToken) return false;
    const l = isParamProp(e.left, ['code']);
    const r = isParamProp(e.right, ['key']);
    if (!l || !r) return false;
    recognized.add(l);
    recognized.add(r);
    return true;
  }

  /** Recognizes an allowlisted key/code accessor AST node and marks it recognized when matched. */
  function matchKeyAccessor(expr: ts.Expression, s: State, mark = true): 'key' | 'code' | null {
    const e = unwrap(expr);
    const codeProp = isParamProp(e, ['code']);
    if (codeProp) {
      if (mark) recognized.add(codeProp);
      return 'code';
    }
    const keyProp = isParamProp(e, ['key']);
    if (keyProp) {
      if (mark) recognized.add(keyProp);
      return 'key';
    }
    // e.key.toLowerCase() or alias.toLowerCase()
    if (ts.isCallExpression(e) && e.arguments.length === 0 && isNonOptionalProp(e.expression, 'toLowerCase')) {
      const recv = unwrap(e.expression.expression);
      const rk = isParamProp(recv, ['key']);
      if (rk) {
        if (mark) recognized.add(rk);
        return 'key';
      }
      if (ts.isIdentifier(recv) && s.aliases.has(recv.text)) {
        if (mark) recognized.add(recv);
        return 'key';
      }
    }
    // keyName(e)
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'keyName' && e.arguments.length === 1 && ts.isIdentifier(e.arguments[0]) && e.arguments[0].text === param) {
      if (mark) recognized.add(e);
      return 'key';
    }
    // Registered key alias identifier
    if (ts.isIdentifier(e) && s.aliases.has(e.text)) {
      if (mark) recognized.add(e);
      return 'key';
    }
    return null;
  }

  function mentionsModInAst(node: ts.Node, s: State): boolean {
    let hit = false;
    const walk = (n: ts.Node) => {
      if (hit) return;
      if (isParamProp(n, ['metaKey', 'ctrlKey', 'shiftKey', 'altKey'])) { hit = true; return; }
      if (ts.isIdentifier(n) && s.modAliases.has(n.text)) {
        if (!(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) { hit = true; return; }
      }
      ts.forEachChild(n, walk);
    };
    walk(node);
    return hit;
  }

  function mentionsKeyInAst(node: ts.Node, s: State): boolean {
    let hit = false;
    const walk = (n: ts.Node) => {
      if (hit) return;
      if (isParamProp(n, ['key', 'code', 'keyCode', 'which', 'charCode'])) { hit = true; return; }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'keyName') { hit = true; return; }
      if (ts.isIdentifier(n) && s.aliases.has(n.text)) {
        if (!(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) { hit = true; return; }
      }
      ts.forEachChild(n, walk);
    };
    walk(node);
    return hit;
  }

  function mentionsScopeInAst(node: ts.Node): boolean {
    let hit = false;
    const walk = (n: ts.Node) => {
      if (hit || ts.isTypeNode(n)) return;
      if (ts.isIdentifier(n) && n.text === 'screen') {
        const p = n.parent;
        if (!(ts.isPropertyAccessExpression(p) && p.name === n) && !(ts.isPropertyAssignment(p) && p.name === n)) {
          hit = true;
          return;
        }
      }
      if (isNonOptionalProp(n, 'kind') && ts.isIdentifier(n.expression) && n.expression.text === 'surface') {
        hit = true;
        return;
      }
      ts.forEachChild(n, walk);
    };
    walk(node);
    return hit;
  }

  function isScopeTarget(expr: ts.Expression): 'screen' | 'surface.kind' | null {
    const e = unwrap(expr);
    if (ts.isIdentifier(e) && e.text === 'screen') return 'screen';
    if (isNonOptionalProp(e, 'kind') && ts.isIdentifier(e.expression) && e.expression.text === 'surface') return 'surface.kind';
    return null;
  }

  function parseScopeAtom(expr: ts.Expression, negated = false): 'home' | 'editor' | 'sheet' {
    const e = unwrap(expr);
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
      return parseScopeAtom(e.operand, !negated);
    }
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || e.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)) {
      const isNeq = e.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken;
      const effectivePositive = negated === isNeq;
      const lt = isScopeTarget(e.left), rt = isScopeTarget(e.right);
      let target: 'screen' | 'surface.kind' | null = null;
      let lit: string | null = null;
      if (lt && ts.isStringLiteral(unwrap(e.right))) { target = lt; lit = (unwrap(e.right) as ts.StringLiteral).text; }
      else if (rt && ts.isStringLiteral(unwrap(e.left))) { target = rt; lit = (unwrap(e.left) as ts.StringLiteral).text; }
      if (target && lit !== null) {
        if (!effectivePositive) fail(e, `negated ${target} scope check`);
        if (target === 'screen' && (lit === 'home' || lit === 'editor')) return lit;
        if (target === 'surface.kind' && lit === 'sheet') return 'sheet';
        fail(e, `unrecognized ${target} scope value '${lit}'`);
      }
    }
    return fail(e, 'unrecognized screen/surface scope expression');
  }

  type ModAtom = {kind: 'mod' | 'meta' | 'ctrl' | 'shift' | 'alt'; positive: boolean; nodes: ts.Node[]};

  function parseModAtom(expr: ts.Expression, s: State, negated = false): ModAtom {
    const e = unwrap(expr);
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
      return parseModAtom(e.operand, s, !negated);
    }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        const isNeq = op === ts.SyntaxKind.ExclamationEqualsEqualsToken;
        const l = unwrap(e.left), r = unwrap(e.right);
        const lBool = l.kind === ts.SyntaxKind.TrueKeyword || l.kind === ts.SyntaxKind.FalseKeyword;
        const rBool = r.kind === ts.SyntaxKind.TrueKeyword || r.kind === ts.SyntaxKind.FalseKeyword;
        if (lBool !== rBool) {
          const isTrue = (lBool ? l : r).kind === ts.SyntaxKind.TrueKeyword;
          const other = lBool ? r : l;
          const flip = isTrue === isNeq;
          return parseModAtom(other, s, flip ? !negated : negated);
        }
        fail(e, 'unrecognized modifier comparison');
      }
      if (op === ts.SyntaxKind.BarBarToken) {
        const l = parseModAtom(e.left, s, false), r = parseModAtom(e.right, s, false);
        if (((l.kind === 'meta' && r.kind === 'ctrl') || (l.kind === 'ctrl' && r.kind === 'meta')) && l.positive && r.positive) {
          return {kind: 'mod', positive: !negated, nodes: [...l.nodes, ...r.nodes]};
        }
        fail(e, 'unrecognized modifier disjunction');
      }
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
        const l = parseModAtom(e.left, s, false), r = parseModAtom(e.right, s, false);
        if (((l.kind === 'meta' && r.kind === 'ctrl') || (l.kind === 'ctrl' && r.kind === 'meta')) && !l.positive && !r.positive) {
          return {kind: 'mod', positive: negated, nodes: [...l.nodes, ...r.nodes]};
        }
        fail(e, 'unrecognized modifier conjunction');
      }
      fail(e, 'unrecognized binary expression on modifier');
    }
    const mp = isParamProp(e, ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']);
    if (mp) {
      const kind = mp.name.text === 'metaKey' ? 'meta' : mp.name.text === 'ctrlKey' ? 'ctrl' : mp.name.text === 'shiftKey' ? 'shift' : 'alt';
      return {kind, positive: !negated, nodes: [mp]};
    }
    if (ts.isIdentifier(e) && s.modAliases.has(e.text)) {
      return {kind: 'mod', positive: !negated, nodes: [e]};
    }
    return fail(e, 'unrecognized modifier expression');
  }

  function splitConjuncts(expr: ts.Expression, negated = false): {expr: ts.Expression; negated: boolean}[] {
    const e = unwrap(expr);
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
      return splitConjuncts(e.operand, !negated);
    }
    if (!negated && ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return [...splitConjuncts(e.left, false), ...splitConjuncts(e.right, false)];
    }
    if (negated && ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      return [...splitConjuncts(e.left, true), ...splitConjuncts(e.right, true)];
    }
    return [{expr: e, negated}];
  }

  function applyModAtoms(atoms: {atom: ModAtom; node: ts.Node}[], ctx: State): void {
    let modState: boolean | undefined;
    let metaState: boolean | undefined;
    let ctrlState: boolean | undefined;
    let shiftState: boolean | undefined;
    let altState: boolean | undefined;
    let modNode: ts.Node | undefined;
    const setOnce = (cur: boolean | undefined, next: boolean, node: ts.Node, label: string): boolean => {
      if (cur !== undefined && cur !== next) fail(node, `contradictory ${label} checks`);
      return next;
    };
    for (const {atom, node} of atoms) {
      if (atom.kind === 'mod') { modState = setOnce(modState, atom.positive, node, 'mod'); modNode = node; }
      else if (atom.kind === 'meta') { metaState = setOnce(metaState, atom.positive, node, 'metaKey'); modNode = node; }
      else if (atom.kind === 'ctrl') { ctrlState = setOnce(ctrlState, atom.positive, node, 'ctrlKey'); modNode = node; }
      else if (atom.kind === 'shift') shiftState = setOnce(shiftState, atom.positive, node, 'shiftKey');
      else if (atom.kind === 'alt') altState = setOnce(altState, atom.positive, node, 'altKey');
      for (const n of atom.nodes) recognized.add(n);
    }
    if (metaState !== undefined || ctrlState !== undefined) {
      if (metaState === false && ctrlState === false) {
        modState = setOnce(modState, false, modNode!, 'mod');
      } else {
        fail(modNode!, 'partial or unrecognized metaKey/ctrlKey modifier check');
      }
    }
    if (modState === true) ctx.mod = true;
    else if (modState === false && ctx.mod) fail(modNode!, 'negated mod check inside positive mod branch');
    if (shiftState === true) ctx.shift = true;
    else if (shiftState === false && ctx.shift) fail(atoms.find(a => a.atom.kind === 'shift')!.node, 'negated shiftKey inside positive shift branch');
    if (altState === true) ctx.alt = true;
    else if (altState === false && ctx.alt) fail(atoms.find(a => a.atom.kind === 'alt')!.node, 'negated altKey inside positive alt branch');
  }

  /** Audits modifiers nested inside a key disjunction: only negated modifier exclusions (e.g. !e.altKey, !e.shiftKey) are allowed. */
  function auditNestedModsInKeyExpr(expr: ts.Expression, s: State): void {
    const e = unwrap(expr);
    if (mentionsScopeInAst(e)) fail(e, 'screen/surface scope inside key expression');
    if (!mentionsModInAst(e, s)) return;
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      auditNestedModsInKeyExpr(e.left, s);
      auditNestedModsInKeyExpr(e.right, s);
      return;
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const terms = splitConjuncts(e, false);
      const nestedAtoms: {atom: ModAtom; node: ts.Node}[] = [];
      for (const term of terms) {
        if (mentionsScopeInAst(term.expr)) fail(term.expr, 'screen/surface scope inside key expression');
        if (mentionsModInAst(term.expr, s) && !mentionsKeyInAst(term.expr, s)) {
          const atom = parseModAtom(term.expr, s, term.negated);
          if (atom.positive) fail(term.expr, 'positive modifier nested inside key disjunction');
          nestedAtoms.push({atom, node: term.expr});
        } else if (mentionsModInAst(term.expr, s)) {
          auditNestedModsInKeyExpr(term.expr, s);
        }
      }
      const scratch = cloneState(s);
      scratch.mod = false;
      scratch.shift = false;
      scratch.alt = false;
      applyModAtoms(nestedAtoms, scratch);
      return;
    }
    fail(e, 'unrecognized modifier nested inside key expression');
  }

  /** Marks modifier property reads and modAliases inside an analyzed condition AST node as recognized. */
  function markModReads(node: ts.Node, s: State): void {
    const walk = (n: ts.Node) => {
      const mp = isParamProp(n, ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']);
      if (mp) { recognized.add(mp); return; }
      if (ts.isIdentifier(n) && s.modAliases.has(n.text) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
        recognized.add(n);
      }
      ts.forEachChild(n, walk);
    };
    walk(node);
  }

  /**
   * Audits EVERY appearance of `param` and of every active alias (`aliases`, `modAliases`, `idAliases`)
   * in `root`. Anything not on the allowlist or not explicitly recognized by the extractor fails closed.
   */
  function auditEventUses(root: ts.Node, s: State, inMatched: boolean, matchedKeys?: ReadonlySet<string>): void {
    const isShadowed = (n: ts.Node, name: string): boolean => {
      let cur: ts.Node | undefined = n.parent;
      while (cur && cur !== root.parent) {
        if (ts.isFunctionLike(cur) && cur.parameters.some(p => ts.isIdentifier(p.name) && p.name.text === name)) return true;
        cur = cur.parent;
      }
      return false;
    };

    const walk = (n: ts.Node) => {
      if (ts.isTypeNode(n)) return;

      // Allow held.get(e.code || e.key) and held.set(e.code || e.key, ...) in src/ui/press.ts.
      if (opts.allowKeyIdAlias && ts.isCallExpression(n) && isNonOptionalProp(n.expression) &&
        ts.isIdentifier(n.expression.expression) && n.expression.expression.text === 'held' &&
        (n.expression.name.text === 'get' || n.expression.name.text === 'set') &&
        n.arguments.length >= 1 && isKeyIdExpr(n.arguments[0])) {
        markKeyIdExpr(n.arguments[0]);
      }

      // Forbid global window.event / globalThis.event / self.event (dot or bracket access) anywhere in a scanned handler.
      if (ts.isPropertyAccessExpression(n) && n.name.text === 'event') {
        const recv = unwrap(n.expression);
        if (ts.isIdentifier(recv) && (recv.text === 'window' || recv.text === 'globalThis' || recv.text === 'self')) {
          fail(n, `global ${recv.text}.event access inside keyboard handler`);
        }
      }
      if (ts.isElementAccessExpression(n) && stringLikeText(n.argumentExpression) === 'event') {
        const recv = unwrap(n.expression);
        if (ts.isIdentifier(recv) && (recv.text === 'window' || recv.text === 'globalThis' || recv.text === 'self')) {
          fail(n, `global ${recv.text}['event'] access inside keyboard handler`);
        }
      }

      if (ts.isIdentifier(n)) {
        const p = n.parent;
        // Skip property names (obj.e), binding declaration names (const k = ...), and shadowed inner params.
        if (ts.isPropertyAccessExpression(p) && p.name === n) return;
        if (ts.isPropertyAssignment(p) && p.name === n) return;
        if (ts.isVariableDeclaration(p) && p.name === n) return;
        if (ts.isParameter(p) && p.name === n) return;
        if (isShadowed(n, n.text)) return;

        // 0. Global `event` identifier (when the handler's own parameter is not named `event`).
        if (n.text === 'event' && param !== 'event') {
          fail(n, 'global event access inside keyboard handler');
        }

        // 1. The event parameter itself (e / ev / event).
        if (n.text === param) {
          if (isNonOptionalProp(p) && p.expression === n) {
            const prop = p.name.text;
            if (prop in ALLOWED_EVENT_PROPS) return;
            if (prop in ALLOWED_EVENT_METHODS && ts.isCallExpression(p.parent) && p.parent.expression === p && p.parent.arguments.length === 0) return;
            if ((prop === 'key' || prop === 'code' || prop === 'metaKey' || prop === 'ctrlKey' || prop === 'shiftKey' || prop === 'altKey') && recognized.has(p)) return;
            fail(p, `unallowlisted event property ${param}.${prop}`);
          }
          if (ts.isCallExpression(p) && p.arguments.includes(n)) {
            const callee = p.expression.getText(sf);
            const scopedCallee = `${file}:${callee}`;
            if (callee === 'keyName') {
              if (scopedCallee in ALLOWED_EVENT_CALLS && recognized.has(p)) return;
              fail(p, `unrecognized keyName(${param}) call`);
            }
            if (scopedCallee in ALLOWED_EVENT_CALLS) {
              if ((callee === 'actions.escape' || callee === 'actions.paletteArrow' || callee === 'commit') && !inMatched) {
                fail(p, `event call ${callee}(...) outside matched key body`);
              }
              return;
            }
            fail(p, `unallowlisted function call taking event parameter: ${callee}(...)`);
          }
          fail(p, `unallowlisted use of event parameter ${param}`);
        }

        // 2. Key-id alias (`const id = e.code || e.key` in src/ui/press.ts): ONLY allowed as key arg to held.has/get/set/delete.
        if (s.idAliases.has(n.text)) {
          if (ts.isCallExpression(p) && p.arguments[0] === n && isNonOptionalProp(p.expression) &&
            ts.isIdentifier(p.expression.expression) && p.expression.expression.text === 'held' &&
            (p.expression.name.text === 'has' || p.expression.name.text === 'get' || p.expression.name.text === 'set' || p.expression.name.text === 'delete')) {
            return;
          }
          fail(p, `unallowlisted use of key-id alias ${n.text}`);
        }

        // 3. Key alias (`const k = e.key.toLowerCase()`, `const key = keyName(e)`).
        if (s.aliases.has(n.text)) {
          if (recognized.has(n)) return;
          if (inMatched && ts.isCallExpression(p) && p.arguments.includes(n)) {
            const callee = p.expression.getText(sf);
            if (callee === 'buttonFor' && matchedKeys && (matchedKeys.has('Enter') || matchedKeys.has('Space'))) return;
            if (callee === 'actions.paletteArrow' && matchedKeys && (matchedKeys.has('ArrowUp') || matchedKeys.has('ArrowDown'))) return;
          }
          fail(p, `unallowlisted use of key alias ${n.text}`);
        }

        // 4. Modifier alias (`const meta = e.metaKey || e.ctrlKey`).
        if (s.modAliases.has(n.text)) {
          if (recognized.has(n)) return;
          fail(p, `unallowlisted use of modifier alias ${n.text}`);
        }
      }
      ts.forEachChild(n, walk);
    };
    walk(root);
  }

  function extractKeysFromExpr(
    expr: ts.Expression,
    s: State,
    optsExpr: {negated?: boolean; allowNegatedKey?: boolean} = {},
  ): {keys: string[]; foundKeyExpr: boolean; hasNegatedKey: boolean} {
    const e = unwrap(expr);
    const negated = optsExpr.negated ?? false;
    const allowNegatedKey = optsExpr.allowNegatedKey ?? false;
    const keys: string[] = [];

    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
      return extractKeysFromExpr(e.operand, s, {negated: !negated, allowNegatedKey});
    }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
        const l = extractKeysFromExpr(e.left, s, {negated, allowNegatedKey});
        const r = extractKeysFromExpr(e.right, s, {negated, allowNegatedKey});
        return {
          keys: [...l.keys, ...r.keys],
          foundKeyExpr: l.foundKeyExpr || r.foundKeyExpr,
          hasNegatedKey: l.hasNegatedKey || r.hasNegatedKey,
        };
      }
      if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        if (isKeyLengthExpr(e.left) || isKeyLengthExpr(e.right)) {
          return {keys: [], foundKeyExpr: false, hasNegatedKey: false};
        }
        const isNeq = op === ts.SyntaxKind.ExclamationEqualsEqualsToken;
        const effectiveNegated = isNeq ? !negated : negated;
        const lk = matchKeyAccessor(e.left, s, false), rk = matchKeyAccessor(e.right, s, false);
        if (lk && ts.isStringLiteral(unwrap(e.right))) {
          if (effectiveNegated && !allowNegatedKey) fail(e, 'negated key comparison (!== / !) in positive branch');
          matchKeyAccessor(e.left, s, true);
          const lit = (unwrap(e.right) as ts.StringLiteral).text;
          const k = normalizeKeyToken(lk, lit);
          if (k) keys.push(k);
          return {keys, foundKeyExpr: true, hasNegatedKey: effectiveNegated};
        }
        if (rk && ts.isStringLiteral(unwrap(e.left))) {
          if (effectiveNegated && !allowNegatedKey) fail(e, 'negated key comparison (!== / !) in positive branch');
          matchKeyAccessor(e.right, s, true);
          const lit = (unwrap(e.left) as ts.StringLiteral).text;
          const k = normalizeKeyToken(rk, lit);
          if (k) keys.push(k);
          return {keys, foundKeyExpr: true, hasNegatedKey: effectiveNegated};
        }
        if (mentionsKeyInAst(e, s)) fail(e, 'unsupported key comparison');
        return {keys: [], foundKeyExpr: false, hasNegatedKey: false};
      }
      if (mentionsKeyInAst(e, s)) fail(e, 'unsupported binary expression on key');
      return {keys: [], foundKeyExpr: false, hasNegatedKey: false};
    }
    if (ts.isCallExpression(e) && isNonOptionalProp(e.expression, 'includes') && e.arguments.length === 1) {
      const argKind = matchKeyAccessor(e.arguments[0], s, false);
      if (argKind && ts.isArrayLiteralExpression(e.expression.expression)) {
        if (negated && !allowNegatedKey) fail(e, 'negated key includes() in positive branch');
        matchKeyAccessor(e.arguments[0], s, true);
        for (const el of e.expression.expression.elements) {
          if (!ts.isStringLiteral(el)) return fail(e, 'non-literal element in key includes()');
          const k = normalizeKeyToken(argKind, el.text);
          if (k) keys.push(k);
        }
        return {keys, foundKeyExpr: true, hasNegatedKey: negated};
      }
      if (mentionsKeyInAst(e, s)) fail(e, 'unsupported includes() call on key');
    }
    if (ts.isCallExpression(e)) {
      const fnName = e.expression.getText(sf);
      if (fnName === 'composingKey') return {keys: [], foundKeyExpr: false, hasNegatedKey: false};
      if (mentionsKeyInAst(e, s)) fail(e, 'unsupported call referencing key');
    }
    if (mentionsKeyInAst(e, s)) fail(e, 'unrecognized key expression');
    return {keys: [], foundKeyExpr: false, hasNegatedKey: false};
  }

  function isSingleReturn(stmt: ts.Statement): boolean {
    if (ts.isReturnStatement(stmt) && !stmt.expression) return true;
    if (ts.isBlock(stmt) && stmt.statements.length === 1 && ts.isReturnStatement(stmt.statements[0]) && !stmt.statements[0].expression) return true;
    return false;
  }

  /** True if `expr` is a pure negated key check (no modifiers or scope), e.g. `e.key !== 'a' && e.key !== 'b'`, `!(e.key === 'a')`, `!['a'].includes(e.key)`. */
  function isPureNegatedKeyExpr(expr: ts.Expression, s: State): boolean {
    const e = unwrap(expr);
    if (mentionsModInAst(e, s) || mentionsScopeInAst(e)) return false;
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return isPureNegatedKeyExpr(e.left, s) && isPureNegatedKeyExpr(e.right, s);
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
      return matchKeyAccessor(e.left, s, false) !== null || matchKeyAccessor(e.right, s, false) !== null;
    }
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
      const inner = unwrap(e.operand);
      if (ts.isCallExpression(inner) && isNonOptionalProp(inner.expression, 'includes') && inner.arguments.length === 1) {
        return matchKeyAccessor(inner.arguments[0], s, false) !== null;
      }
      if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
        return matchKeyAccessor(inner.left, s, false) !== null || matchKeyAccessor(inner.right, s, false) !== null;
      }
    }
    return false;
  }

  function isPositiveKeyExpr(expr: ts.Expression, s: State): boolean {
    const e = unwrap(expr);
    if (mentionsModInAst(e, s) || mentionsScopeInAst(e)) return false;
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      return isPositiveKeyExpr(e.left, s) && isPositiveKeyExpr(e.right, s);
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
      return matchKeyAccessor(e.left, s, false) !== null || matchKeyAccessor(e.right, s, false) !== null;
    }
    if (ts.isCallExpression(e) && isNonOptionalProp(e.expression, 'includes') && e.arguments.length === 1) {
      return matchKeyAccessor(e.arguments[0], s, false) !== null;
    }
    return false;
  }

  /**
   * Analyzes a negated early-return guard (`if (...) return;`) via De Morgan on `!cond`.
   * Returns `{ctx, keys}` when the guard genuinely narrows the remaining statements; returns `null`
   * if it is not a negated narrowing guard (and fails closed if its modifier/scope clause is invalid).
   */
  function analyzeNegatedNarrowingGuard(expr: ts.Expression, base: State): {ctx: State; keys: string[]} | null {
    const terms = splitConjuncts(expr, true);
    let sawKeyTerm = false;
    for (const term of terms) {
      if (mentionsKeyInAst(term.expr, base)) {
        const ok = term.negated ? isPureNegatedKeyExpr(term.expr, base) : isPositiveKeyExpr(term.expr, base);
        if (!ok) return null;
        sawKeyTerm = true;
      }
    }
    if (!sawKeyTerm) return null;
    const ctx = cloneState(base);
    const modAtoms: {atom: ModAtom; node: ts.Node}[] = [];
    const keys: string[] = [];
    for (const term of terms) {
      if (mentionsKeyInAst(term.expr, base)) {
        const res = extractKeysFromExpr(term.expr, base, {allowNegatedKey: term.negated});
        keys.push(...res.keys);
      } else if (mentionsScopeInAst(term.expr)) {
        const nextScope = parseScopeAtom(term.expr, term.negated);
        if (ctx.scope !== base.scope && ctx.scope !== nextScope) fail(term.expr, 'contradictory scope checks in narrowing guard');
        ctx.scope = nextScope;
      } else if (mentionsModInAst(term.expr, base)) {
        modAtoms.push({atom: parseModAtom(term.expr, base, term.negated), node: term.expr});
      }
    }
    applyModAtoms(modAtoms, ctx);
    return {ctx, keys};
  }

  function analyzeMods(cond: ts.Expression, base: State): State {
    const ctx = cloneState(base);
    const terms = splitConjuncts(cond, false);
    const modAtoms: {atom: ModAtom; node: ts.Node}[] = [];
    let scopeSet = false;
    for (const term of terms) {
      const hasKey = mentionsKeyInAst(term.expr, base);
      const hasMod = mentionsModInAst(term.expr, base);
      const hasScope = mentionsScopeInAst(term.expr);
      if (hasScope && !hasKey && !hasMod) {
        const nextScope = parseScopeAtom(term.expr, term.negated);
        if (scopeSet && ctx.scope !== nextScope) fail(term.expr, 'contradictory screen/surface scope checks');
        ctx.scope = nextScope;
        scopeSet = true;
      } else if (hasScope) {
        fail(term.expr, 'screen/surface scope mixed into compound expression');
      } else if (hasMod && !hasKey) {
        modAtoms.push({atom: parseModAtom(term.expr, base, term.negated), node: term.expr});
      } else if (hasMod && hasKey) {
        if (term.negated) fail(term.expr, 'negated compound key/modifier expression');
        auditNestedModsInKeyExpr(term.expr, base);
      }
    }
    applyModAtoms(modAtoms, ctx);
    return ctx;
  }

  /** Inspects a VariableStatement: registers known key/mod/id aliases, fails closed on destructuring or unallowlisted event uses. */
  function handleVarStmt(stmt: ts.VariableStatement, s: State, allowedKeys?: ReadonlySet<string>): void {
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isObjectBindingPattern(decl.name) || ts.isArrayBindingPattern(decl.name)) {
        if (decl.initializer) auditEventUses(decl.initializer, s, Boolean(allowedKeys?.size), allowedKeys);
        continue;
      }
      if (!decl.initializer) continue;
      const initRaw = decl.initializer.getText(sf);
      const initCompact = initRaw.replace(/\s+/g, '');
      if (ts.isIdentifier(decl.name)) {
        if (matchKeyAccessor(decl.initializer, s, false) === 'key') {
          matchKeyAccessor(decl.initializer, s, true);
          auditEventUses(decl.initializer, s, Boolean(allowedKeys?.size), allowedKeys);
          s.aliases.add(decl.name.text);
          continue;
        }
        if (initCompact === `${param}.metaKey||${param}.ctrlKey` || initCompact === `${param}.ctrlKey||${param}.metaKey`) {
          markModReads(decl.initializer, s);
          auditEventUses(decl.initializer, s, Boolean(allowedKeys?.size), allowedKeys);
          s.modAliases.add(decl.name.text);
          continue;
        }
        if (opts.allowKeyIdAlias && markKeyIdExpr(decl.initializer)) {
          auditEventUses(decl.initializer, s, Boolean(allowedKeys?.size), allowedKeys);
          s.idAliases.add(decl.name.text);
          continue;
        }
        if (opts.extractVarKeyCalls && ts.isCallExpression(decl.initializer) && opts.extractVarKeyCalls.includes(decl.initializer.expression.getText(sf))) {
          for (const arg of decl.initializer.arguments) {
            const {keys} = extractKeysFromExpr(arg, s);
            for (const k of keys) out.add(sig(s.scope, k, {mod: s.mod, shift: s.shift, alt: s.alt}));
            auditEventUses(arg, s, Boolean(allowedKeys?.size), allowedKeys);
          }
          continue;
        }
      }
      if (allowedKeys && allowedKeys.size) {
        checkExprInsideMatched(decl.initializer, allowedKeys, s, false);
        auditEventUses(decl.initializer, s, true, allowedKeys);
        continue;
      }
      auditEventUses(decl.initializer, s, false);
    }
  }

  /** Checks an expression inside an already-matched key body (or after a narrowed filter guard). */
  function checkExprInsideMatched(node: ts.Node, allowedKeys: ReadonlySet<string>, s: State, allowZShiftRedo: boolean): void {
    if (ts.isConditionalExpression(node)) {
      if (mentionsModInAst(node.condition, s)) {
        const isZRedo = allowZShiftRedo && new RegExp(`^${param}\\.shiftKey\\s*\\?\\s*['"]redo['"]\\s*:\\s*['"]undo['"]$`).test(node.getText(sf));
        if (!isZRedo) fail(node, 'modifier branch inside matched key body');
        markModReads(node.condition, s);
        return;
      }
      if (mentionsKeyInAst(node.condition, s)) {
        const {keys, foundKeyExpr} = extractKeysFromExpr(node.condition, s, {allowNegatedKey: true});
        if (!foundKeyExpr || keys.some(k => !allowedKeys.has(k))) fail(node, 'key branch outside matched keys');
      }
      checkExprInsideMatched(node.whenTrue, allowedKeys, s, allowZShiftRedo);
      checkExprInsideMatched(node.whenFalse, allowedKeys, s, allowZShiftRedo);
      return;
    }
    if (ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)) {
      if (mentionsKeyInAst(node, s)) {
        const {keys, foundKeyExpr} = extractKeysFromExpr(node, s, {allowNegatedKey: true});
        if (!foundKeyExpr || keys.some(k => !allowedKeys.has(k))) fail(node, 'key comparison outside matched keys');
        return;
      }
    }
    // Allow Shift+Tab direction argument `cycle(surface.root, e.shiftKey)` inside the matched Tab branch.
    if (allowedKeys.has('Tab') && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'cycle' && node.arguments.length === 2) {
      const sp = isParamProp(node.arguments[1], ['shiftKey']);
      if (sp) recognized.add(sp);
    }
    // Allow `dockShortcut(e.key, ...)` inside the dock branch.
    if (opts.dockKeys && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'dockShortcut' && node.arguments.length >= 1) {
      const kp = isParamProp(node.arguments[0], ['key']);
      if (kp) recognized.add(kp);
    }
    ts.forEachChild(node, child => checkExprInsideMatched(child, allowedKeys, s, allowZShiftRedo));
  }

  /** Verifies an exact guard's body contains no branches, no unreadable statements, and only allowlisted event uses. */
  function walkGuardBody(stmt: ts.Statement, s: State): void {
    if (ts.isReturnStatement(stmt)) {
      if (stmt.expression) auditEventUses(stmt.expression, s, false);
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
      auditEventUses(stmt.expression, s, false);
      return;
    }
    fail(stmt, `statement ${ts.SyntaxKind[stmt.kind]} inside guard body`);
  }

  /** Walks the body of a matched key branch: forbids modifier branches, new keys, loops, and switches; treats try/catch and try/finally alike. */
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
      if (stmt.expression) {
        checkExprInsideMatched(stmt.expression, allowedKeys, s, allowZShiftRedo);
        auditEventUses(stmt.expression, s, true, allowedKeys);
      }
      return;
    }
    if (ts.isExpressionStatement(stmt)) {
      checkExprInsideMatched(stmt.expression, allowedKeys, s, allowZShiftRedo);
      auditEventUses(stmt.expression, s, true, allowedKeys);
      return;
    }
    if (ts.isIfStatement(stmt)) {
      if (mentionsModInAst(stmt.expression, s)) {
        fail(stmt, 'modifier branch inside matched key body');
      }
      if (mentionsKeyInAst(stmt.expression, s)) {
        const {keys, foundKeyExpr} = extractKeysFromExpr(stmt.expression, s, {allowNegatedKey: true});
        if (!foundKeyExpr || keys.some(k => !allowedKeys.has(k))) {
          fail(stmt, 'key branch inside matched key body');
        }
      }
      auditEventUses(stmt.expression, s, true, allowedKeys);
      walkMatchedBody(stmt.thenStatement, allowedKeys, s, allowZShiftRedo);
      if (stmt.elseStatement) walkMatchedBody(stmt.elseStatement, allowedKeys, s, allowZShiftRedo);
      return;
    }
    if (ts.isTryStatement(stmt)) {
      walkMatchedBody(stmt.tryBlock, allowedKeys, s, allowZShiftRedo);
      if (stmt.catchClause) walkMatchedBody(stmt.catchClause.block, allowedKeys, s, allowZShiftRedo);
      if (stmt.finallyBlock) walkMatchedBody(stmt.finallyBlock, allowedKeys, s, allowZShiftRedo);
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
        if (base.narrowedKeys.size) {
          checkExprInsideMatched(stmt.expression, base.narrowedKeys, base, false);
          auditEventUses(stmt.expression, base, true, base.narrowedKeys);
        } else {
          auditEventUses(stmt.expression, base, false);
        }
      }
      return;
    }
    if (ts.isExpressionStatement(stmt)) {
      if (base.narrowedKeys.size) {
        checkExprInsideMatched(stmt.expression, base.narrowedKeys, base, false);
        auditEventUses(stmt.expression, base, true, base.narrowedKeys);
      } else {
        auditEventUses(stmt.expression, base, false);
      }
      return;
    }
    if (ts.isIfStatement(stmt)) {
      const condText = stmt.expression.getText(sf);
      if (opts.exactGuards?.includes(condText)) {
        auditEventUses(stmt.expression, base, false);
        walkGuardBody(stmt.thenStatement, base);
        if (stmt.elseStatement) walkStmt(stmt.elseStatement, base);
        return;
      }

      // Negated early-return filter guard, e.g.: `if (!e.altKey || !['ArrowUp','ArrowDown'].includes(e.key)) return;`
      if (isSingleReturn(stmt.thenStatement) && !stmt.elseStatement && mentionsKeyInAst(stmt.expression, base)) {
        const narrowed = analyzeNegatedNarrowingGuard(stmt.expression, base);
        if (narrowed) {
          if (!narrowed.keys.length) fail(stmt, 'negated key guard without extractable keys');
          auditEventUses(stmt.expression, base, false);
          for (const k of narrowed.keys) {
            out.add(sig(narrowed.ctx.scope, k, {mod: narrowed.ctx.mod, shift: narrowed.ctx.shift, alt: narrowed.ctx.alt}));
            base.narrowedKeys.add(k);
          }
          return;
        }
      }

      // Fatal sheet suppressor in src/ui/press.ts: blocks all keys on the fatal sheet except Mod+C (`stop(e);`).
      const thenText = stmt.thenStatement.getText(sf);
      if (opts.allowSheetSuppressor && !stmt.elseStatement && thenText === 'stop(e);') {
        const terms = splitConjuncts(stmt.expression, false);
        const scopeTerms = terms.filter(t => mentionsScopeInAst(t.expr) && !mentionsKeyInAst(t.expr, base) && !mentionsModInAst(t.expr, base));
        const negatedKeyTerms = terms.filter(t => t.negated && mentionsKeyInAst(t.expr, base));
        if (scopeTerms.length === 1 && parseScopeAtom(scopeTerms[0].expr, scopeTerms[0].negated) === 'sheet' && negatedKeyTerms.length === 1 && terms.length === 2) {
          const inner = negatedKeyTerms[0].expr;
          const ctx = analyzeMods(inner, {...base, scope: 'sheet'});
          const {keys} = extractKeysFromExpr(inner, base);
          auditEventUses(stmt.expression, base, false);
          for (const k of keys) out.add(sig(ctx.scope, k, {mod: ctx.mod, shift: ctx.shift, alt: ctx.alt}));
          walkMatchedBody(stmt.thenStatement, new Set(keys), ctx, false);
          return;
        }
      }

      const ctx = analyzeMods(stmt.expression, base);
      const {keys, foundKeyExpr} = extractKeysFromExpr(stmt.expression, base);
      auditEventUses(stmt.expression, base, false);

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
    idAliases: new Set(),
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

/** Extracts literal event names if `evArg` is the loop variable of an enclosing `for (const v of ['a','b'])`. */
function enclosingForOfLiteralEvents(node: ts.Node, evArg: ts.Expression): string[] | null {
  if (!ts.isIdentifier(evArg)) return null;
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (ts.isForOfStatement(cur) && ts.isVariableDeclarationList(cur.initializer) && cur.initializer.declarations.length === 1) {
      const decl = cur.initializer.declarations[0];
      if (ts.isIdentifier(decl.name) && decl.name.text === evArg.text) {
        let arr: ts.Expression = cur.expression;
        while (ts.isAsExpression(arr) || ts.isParenthesizedExpression(arr)) arr = arr.expression;
        if (!ts.isArrayLiteralExpression(arr)) return null;
        const out: string[] = [];
        for (const el of arr.elements) {
          const lit = stringLikeText(el);
          if (!lit) return null;
          out.push(lit);
        }
        return out;
      }
    }
    cur = cur.parent;
  }
  return null;
}

/**
 * Finds every keyboard listener (addEventListener with string/template literal, listed for-of loop
 * including key events, or onkey*= assignment) for keydown, keyup, and keypress. Fails closed on
 * any unlisted non-literal addEventListener event name, indirect addEventListener reference, or
 * wrapper call passing a keyboard event literal.
 */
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
    if (ts.isTypeNode(node)) return;

    // 0. Non-call references to addEventListener (e.g. `const add = doc.addEventListener`, `doc['addEventListener']`).
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'addEventListener') {
      const isDirectCall = ts.isCallExpression(node.parent) && node.parent.expression === node;
      if (!isDirectCall) {
        const refText = ts.isCallExpression(node.parent.parent) && node.parent.parent.expression === node.parent
          ? node.parent.parent.getText(sf)
          : node.getText(sf);
        if (!(`${file}:${refText}` in ALLOWED_LISTENER_REFS)) {
          throw new Error(`${file}:${lineOf(sf, node)}: fail-closed extractor cannot read indirect addEventListener reference: ${refText}`);
        }
      }
    }
    if (ts.isElementAccessExpression(node) && stringLikeText(node.argumentExpression) === 'addEventListener') {
      throw new Error(`${file}:${lineOf(sf, node)}: fail-closed extractor cannot read bracket addEventListener reference: ${node.getText(sf)}`);
    }

    // 1. target.addEventListener(ev, fn) or bare addEventListener(ev, fn)
    if (ts.isCallExpression(node)) {
      const isMethodAel = ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'addEventListener';
      const isBareAel = ts.isIdentifier(node.expression) && node.expression.text === 'addEventListener';
      const isRemoveAel = (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'removeEventListener')
        || (ts.isIdentifier(node.expression) && node.expression.text === 'removeEventListener');

      if ((isMethodAel || isBareAel) && node.arguments.length >= 2) {
        const evArg = node.arguments[0];
        const evName = stringLikeText(evArg);
        const target = isMethodAel ? (node.expression as ts.PropertyAccessExpression).expression.getText(sf) : 'window';
        if (evName) {
          if (KEY_EVENTS.has(evName)) {
            const {body, param, handlerName} = resolveFn(node.arguments[1], node);
            found.push({
              sf,
              node,
              event: evName as 'keydown' | 'keyup' | 'keypress',
              attachment: 'addEventListener',
              handlerName,
              target,
              line: lineOf(sf, node),
              body,
              param,
            });
          }
        } else {
          // Non-literal event name: fail closed unless matched against DYNAMIC_EVENT_LISTENERS.
          const loopEvents = enclosingForOfLiteralEvents(node, evArg);
          const match = loopEvents
            ? Object.values(DYNAMIC_EVENT_LISTENERS).find(
                d => d.file === file && d.events.length === loopEvents.length && d.events.every((e, i) => e === loopEvents[i]),
              )
            : undefined;
          if (!match) {
            throw new Error(`${file}:${lineOf(sf, node)}: fail-closed extractor cannot read non-literal event name in addEventListener: ${evArg.getText(sf)}`);
          }
          if (loopEvents!.some(e => KEY_EVENTS.has(e))) {
            const {body, param} = resolveFn(node.arguments[1], node);
            found.push({
              sf,
              node,
              event: 'keydown',
              attachment: 'addEventListener',
              handlerName: match.handlerName,
              target,
              line: lineOf(sf, node),
              body,
              param,
            });
          }
        }
      } else if (!isRemoveAel) {
        // Wrapper call attaching a keyboard listener: any non-addEventListener/removeEventListener call passing 'keydown'|'keyup'|'keypress'.
        for (const arg of node.arguments) {
          const lit = stringLikeText(arg);
          if (lit && KEY_EVENTS.has(lit)) {
            throw new Error(`${file}:${lineOf(sf, node)}: fail-closed extractor cannot read keyboard listener wrapper call: ${node.getText(sf).slice(0, 120)}`);
          }
        }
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

/** Audits an allowlisted helper function's AST body to prove its event parameter (and global event) never reads key/code/modifiers. */
function auditEventHelperBody(
  file: string,
  sf: ts.SourceFile,
  fn: ts.FunctionLikeDeclarationBase,
  paramIndex: number,
  opts: {allowedProps?: readonly string[]; allowedMethods?: readonly string[]; allowedCalls?: readonly string[]} = {},
): void {
  const fail = (node: ts.Node, reason: string): never => {
    throw new Error(`${file}:${lineOf(sf, node)}: fail-closed extractor cannot read ${reason}: ${node.getText(sf).slice(0, 120)}`);
  };
  if (!fn.body) return fail(fn, 'allowlisted helper without body');
  let paramName: string | null = null;
  if (paramIndex < fn.parameters.length) {
    const p = fn.parameters[paramIndex];
    if (!ts.isIdentifier(p.name)) return fail(p, 'destructured event parameter in allowlisted helper');
    paramName = p.name.text;
  }
  const allowedProps = new Set(opts.allowedProps ?? []);
  const allowedMethods = new Set(opts.allowedMethods ?? []);
  const allowedCalls = new Set(opts.allowedCalls ?? []);

  const isShadowed = (n: ts.Node, name: string): boolean => {
    let cur: ts.Node | undefined = n.parent;
    while (cur && cur !== fn) {
      if (ts.isFunctionLike(cur) && cur.parameters.some(p => ts.isIdentifier(p.name) && p.name.text === name)) return true;
      cur = cur.parent;
    }
    return false;
  };

  const walk = (n: ts.Node) => {
    if (ts.isTypeNode(n)) return;
    if (ts.isPropertyAccessExpression(n) && n.name.text === 'event') {
      const recv = unwrap(n.expression);
      if (ts.isIdentifier(recv) && (recv.text === 'window' || recv.text === 'globalThis' || recv.text === 'self')) {
        fail(n, `global ${recv.text}.event access inside allowlisted helper`);
      }
    }
    if (ts.isElementAccessExpression(n) && stringLikeText(n.argumentExpression) === 'event') {
      const recv = unwrap(n.expression);
      if (ts.isIdentifier(recv) && (recv.text === 'window' || recv.text === 'globalThis' || recv.text === 'self')) {
        fail(n, `global ${recv.text}['event'] access inside allowlisted helper`);
      }
    }
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      if (ts.isPropertyAccessExpression(p) && p.name === n) return;
      if (ts.isPropertyAssignment(p) && p.name === n) return;
      if (ts.isVariableDeclaration(p) && p.name === n) return;
      if (ts.isParameter(p) && p.name === n) return;
      if (ts.isFunctionDeclaration(p) && p.name === n) return;
      if (isShadowed(n, n.text)) return;

      if (n.text === 'event' && paramName !== 'event') {
        fail(n, 'global event access inside allowlisted helper');
      }
      if (paramName && n.text === paramName) {
        if (ts.isPropertyAccessExpression(p) && !p.questionDotToken && p.expression === n) {
          const prop = p.name.text;
          if (allowedProps.has(prop)) return;
          if (allowedMethods.has(prop) && ts.isCallExpression(p.parent) && p.parent.expression === p && p.parent.arguments.length === 0) return;
          fail(p, `disallowed event property ${paramName}.${prop} in allowlisted helper`);
        }
        if (ts.isCallExpression(p) && p.arguments.includes(n)) {
          const callee = p.expression.getText(sf);
          if (allowedCalls.has(callee)) return;
          fail(p, `disallowed event call ${callee}(...) in allowlisted helper`);
        }
        fail(p, `disallowed use of event parameter ${paramName} in allowlisted helper`);
      }
    }
    ts.forEachChild(n, walk);
  };
  walk(fn.body);
}

function findFnDecls(sf: ts.SourceFile): Map<string, ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression> {
  const decls = new Map<string, ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression>();
  const visit = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) decls.set(n.name.text, n);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
      decls.set(n.name.text, n.initializer);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return decls;
}

function assertWeakCollectionDecl(file: string, sf: ts.SourceFile, name: string, ctor: 'WeakMap' | 'WeakSet'): void {
  let ok = false;
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer) {
      const init = unwrap(n.initializer);
      if (ts.isNewExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === ctor) ok = true;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (!ok) throw new Error(`${file}:1: fail-closed extractor cannot verify ${name} is a ${ctor}`);
}

/** Audits dispatchOf(e) and personAt(e) in src/agent/dispatch.ts to verify neither reads key/code/modifiers. */
function auditDispatchSource(dispatchTs: string): void {
  const file = 'src/agent/dispatch.ts';
  const sf = ts.createSourceFile(file, dispatchTs, ts.ScriptTarget.Latest, true);
  const decls = findFnDecls(sf);
  const dispatchOfFn = decls.get('dispatchOf');
  const personAtFn = decls.get('personAt');
  assert.ok(dispatchOfFn, `${file}: dispatchOf declaration not found`);
  assert.ok(personAtFn, `${file}: personAt declaration not found`);
  assertWeakCollectionDecl(file, sf, 'carried', 'WeakMap');
  assertWeakCollectionDecl(file, sf, 'savesTyping', 'WeakSet');
  auditEventHelperBody(file, sf, dispatchOfFn, 0, {
    allowedProps: ['isTrusted'],
    allowedCalls: ['carried.get', 'personAt', 'savesTyping.has'],
  });
  auditEventHelperBody(file, sf, personAtFn, 0, {allowedProps: ['isTrusted']});
}

/** Audits every allowlisted helper wired in src/main.ts: who(e), layerCommit, and installPress callbacks. */
function auditMainHelpers(sf: ts.SourceFile): void {
  const file = 'src/main.ts';
  const decls = findFnDecls(sf);
  const whoFn = decls.get('who');
  assert.ok(whoFn, `${file}: who() declaration not found`);
  auditEventHelperBody(file, sf, whoFn, 0, {allowedCalls: ['dispatchOf']});

  // Verify every mountLayerReorder(..., commit, ...) callback in src/main.ts.
  let checkedLayerCommit = false;
  let checkedEscape = false;
  let checkedPaletteArrow = false;
  const resolveCallback = (expr: ts.Expression): ts.FunctionLikeDeclarationBase => {
    const e = unwrap(expr);
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e;
    if (ts.isIdentifier(e) && decls.has(e.text)) return decls.get(e.text)!;
    throw new Error(`${file}:${lineOf(sf, expr)}: fail-closed extractor cannot resolve allowlisted callback: ${expr.getText(sf)}`);
  };
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      if (n.expression.text === 'mountLayerReorder' && n.arguments.length >= 3) {
        const cb = resolveCallback(n.arguments[2]);
        auditEventHelperBody(file, sf, cb, 1, {allowedCalls: ['who']});
        checkedLayerCommit = true;
      }
      if (n.expression.text === 'installPress' && n.arguments.length >= 1 && ts.isObjectLiteralExpression(n.arguments[0])) {
        for (const prop of n.arguments[0].properties) {
          if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name)) {
            if (prop.name.text === 'escape') {
              auditEventHelperBody(file, sf, resolveCallback(prop.initializer), 1);
              checkedEscape = true;
            } else if (prop.name.text === 'paletteArrow') {
              auditEventHelperBody(file, sf, resolveCallback(prop.initializer), 1);
              checkedPaletteArrow = true;
            }
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  assert.ok(checkedLayerCommit, `${file}: mountLayerReorder commit callback must be audited`);
  assert.ok(checkedEscape, `${file}: installPress escape callback must be audited`);
  assert.ok(checkedPaletteArrow, `${file}: installPress paletteArrow callback must be audited`);
}

/** Audits every allowlisted helper and WeakSet/WeakMap in src/ui/press.ts. */
function auditPressHelpers(sf: ts.SourceFile): void {
  const file = 'src/ui/press.ts';
  const decls = findFnDecls(sf);
  const stopFn = decls.get('stop');
  const composingFn = decls.get('composingKey');
  const keyNameFn = decls.get('keyName');
  assert.ok(stopFn, `${file}: stop() declaration not found`);
  assert.ok(composingFn, `${file}: composingKey() declaration not found`);
  assert.ok(keyNameFn, `${file}: keyName() declaration not found`);

  auditEventHelperBody(file, sf, stopFn, 0, {allowedMethods: ['preventDefault', 'stopImmediatePropagation']});

  // composingKey(e) may ONLY check e.isComposing || e.keyCode === 229.
  if (!composingFn.body || !ts.isBlock(composingFn.body) || composingFn.body.statements.length !== 1 || !ts.isReturnStatement(composingFn.body.statements[0]) || !composingFn.body.statements[0].expression) {
    throw new Error(`${file}:${lineOf(sf, composingFn)}: fail-closed extractor cannot read composingKey() body`);
  }
  auditEventHelperBody(file, sf, composingFn, 0, {allowedProps: ['isComposing', 'keyCode']});
  const retText = composingFn.body.statements[0].expression.getText(sf).replace(/\s+/g, '');
  if (retText !== 'e.isComposing||e.keyCode===229') {
    throw new Error(`${file}:${lineOf(sf, composingFn)}: fail-closed extractor cannot read composingKey() expression: ${retText}`);
  }

  // keyName(e) may ONLY read e.code, e.key, e.keyCode and make no calls or modifier reads.
  auditEventHelperBody(file, sf, keyNameFn, 0, {allowedProps: ['code', 'key', 'keyCode']});

  assertWeakCollectionDecl(file, sf, 'fresh', 'WeakSet');
  assertWeakCollectionDecl(file, sf, 'releases', 'WeakMap');
  assertWeakCollectionDecl(file, sf, 'keyboardClicks', 'WeakMap');
}

/** Extracts bindings from every keyboard listener in `mainTs` with fail-closed AST checks. */
export function extractMainKeydownBindings(mainTs: string, dockKeys: readonly string[]): Set<string> {
  const listeners = findKeyListeners('src/main.ts', mainTs);
  assert.equal(listeners.length, 3, `src/main.ts must have exactly 3 keyboard listeners (shelf drag cancel + human-lease + main shortcuts), found ${listeners.length}`);
  auditMainHelpers(listeners[0].sf);
  const out = new Set<string>();
  for (const l of listeners) {
    if (l.handlerName === 'cancel') {
      for (const b of extractFromHandlerBody('src/main.ts', l.sf, l.body, l.param, 'drag')) out.add(b);
    } else if (l.handlerName === 'human-lease') {
      for (const b of extractFromHandlerBody('src/main.ts', l.sf, l.body, l.param, 'editor')) out.add(b);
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
  assert.ok(pressTs.includes('function stop(e:Event){e.preventDefault();e.stopImmediatePropagation();}'), 'src/ui/press.ts stop() helper only suppresses default/propagation');
  const listeners = findKeyListeners('src/ui/press.ts', pressTs);
  assert.equal(listeners.length, 4, `src/ui/press.ts must have 4 keyboard listeners (held down/up + route down/up), found ${listeners.length}`);
  auditPressHelpers(listeners[0].sf);
  const out = new Set<string>();
  for (const l of listeners) {
    const id = `src/ui/press.ts:${l.line}`;
    if (id in UNSCANNED_HANDLERS) continue;
    if (l.handlerName === 'route') {
      for (const b of extractFromHandlerBody('src/ui/press.ts', l.sf, l.body, l.param, 'menu', {
        exactGuards: ['composingKey(e)'],
        allowKeyIdAlias: true,
        allowSheetSuppressor: true,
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
export function extractAllKeydownBindings(dockKeys: readonly string[], root = srcRoot): Set<string> {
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
  for (const [key, reason] of [
    ...Object.entries(SKIPPED_SRC_DIRS),
    ...Object.entries(UNSCANNED_HANDLERS),
    ...Object.entries(ALLOWED_EVENT_CALLS),
    ...Object.entries(ALLOWED_LISTENER_REFS),
  ]) {
    assert.ok(reason.trim().length >= 10, `allowlist entry '${key}' must carry a reason`);
  }
  for (const [key, entry] of Object.entries(DYNAMIC_EVENT_LISTENERS)) {
    assert.ok(entry.reason.trim().length >= 10, `DYNAMIC_EVENT_LISTENERS['${key}'] must carry a reason`);
  }
  const dispatchPath = join(root, 'agent/dispatch.ts');
  if (existsSync(dispatchPath)) auditDispatchSource(readFileSync(dispatchPath, 'utf8'));

  for (const rel of allSrcFiles(root)) {
    const src = readFileSync(join(root, rel), 'utf8');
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

test('D2d: modifiers and screen scope are read from AST including negation, === false, !==, operand order, and unrecognized forms fail closed', () => {
  const mainSrc = readSrc('main.ts');
  const dockKeys = dockTools.map(t => t.key);
  const injectMain = (snippet: string) => mainSrc.replace(
    "document.addEventListener('keydown', e => {",
    `document.addEventListener('keydown', e => {\n  ${snippet}`,
  );
  const failMain = /src\/main\.ts:\d+: fail-closed extractor cannot read/;

  // Shape A3: swapped negated modifier pair (!e.ctrlKey && !e.metaKey) is bare K, not Mod+K.
  const swappedNeg = extractMainKeydownBindings(
    injectMain("if(screen==='editor'&&!e.ctrlKey&&!e.metaKey&&e.key==='k'){e.preventDefault();return;}"),
    dockKeys,
  );
  assert.ok(swappedNeg.has('editor:K'), 'swapped !e.ctrlKey && !e.metaKey extracts bare editor:K, not Mod+K');

  // Reversed operand order on scope and === false on modifiers.
  const reversedScope = extractMainKeydownBindings(
    injectMain("if('editor'===screen&&false===e.ctrlKey&&false===e.metaKey&&e.key==='k'){e.preventDefault();return;}"),
    dockKeys,
  );
  assert.ok(reversedScope.has('editor:K'), 'reversed operand order on screen and === false extracts bare editor:K');

  // Shape A2: e.metaKey === false && e.ctrlKey === false is bare K, not Mod+K.
  const eqFalse = extractMainKeydownBindings(
    injectMain("if(e.metaKey===false&&e.ctrlKey===false&&e.key==='k'){e.preventDefault();return;}"),
    dockKeys,
  );
  assert.ok(eqFalse.has('editor:K'), 'e.metaKey===false && e.ctrlKey===false extracts bare editor:K, not Mod+K');

  // shiftKey === false does not set Shift+.
  const shiftFalse = extractMainKeydownBindings(
    injectMain("if((e.metaKey||e.ctrlKey)&&e.shiftKey===false&&e.key==='j'){e.preventDefault();return;}"),
    dockKeys,
  );
  assert.ok(shiftFalse.has('editor:Mod+J'), 'e.shiftKey===false extracts editor:Mod+J');
  assert.ok(!shiftFalse.has('editor:Shift+Mod+J'), 'e.shiftKey===false does not report Shift+Mod+J');

  // Shape A: partial modifier check (!e.ctrlKey without !e.metaKey) fails closed naming file:line.
  assert.throws(
    () => extractMainKeydownBindings(injectMain("if(!e.ctrlKey&&e.key==='k'){e.preventDefault();return;}"), dockKeys),
    failMain,
    'partial !e.ctrlKey without !e.metaKey fails closed naming file:line',
  );

  // Shape E: negated screen scope (!(screen==='home') and screen!=='home') fails closed instead of reading as home:/.
  assert.throws(
    () => extractMainKeydownBindings(injectMain("if(!(screen==='home')&&e.key==='/'&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();return;}"), dockKeys),
    failMain,
    "!(screen==='home') fails closed instead of reading as home:/",
  );
  assert.throws(
    () => extractMainKeydownBindings(injectMain("if(screen!=='home'&&e.key==='/'&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();return;}"), dockKeys),
    failMain,
    "screen!=='home' fails closed instead of reading as home:/",
  );

  // Narrowing guard with partial modifier fails closed instead of reading via regex.
  assert.throws(
    () => extractMainKeydownBindings(injectMain("if(!e.ctrlKey||e.key!=='k')return;"), dockKeys),
    failMain,
    'negated narrowing guard with partial !e.ctrlKey fails closed',
  );
});

test('D2e: allowlisted event helpers are file-bound and body-audited, and global event / window.event fail closed', () => {
  const mainSrc = readSrc('main.ts');
  const pressSrc = readSrc('ui/press.ts');
  const dispatchSrc = readSrc('agent/dispatch.ts');
  const dockKeys = dockTools.map(t => t.key);
  const injectMain = (snippet: string) => mainSrc.replace(
    "document.addEventListener('keydown', e => {",
    `document.addEventListener('keydown', e => {\n  ${snippet}`,
  );
  const failMain = /src\/main\.ts:\d+: fail-closed extractor cannot read/;
  const failPress = /src\/ui\/press\.ts:\d+: fail-closed extractor cannot read/;

  // Repro C: who(e) body inspecting key/modifiers fails closed instead of passing by name alone.
  const mutatedWho = mainSrc.replace(
    'function who(e:Event):Dispatch|undefined{const d=dispatchOf(e);return d&&!refusal(d)?d:undefined;}',
    "function who(e:Event):Dispatch|undefined{if(e instanceof KeyboardEvent&&(e.metaKey||e.ctrlKey)&&e.key==='j')e.preventDefault();const d=dispatchOf(e);return d&&!refusal(d)?d:undefined;}",
  );
  assert.throws(
    () => extractMainKeydownBindings(mutatedWho, dockKeys),
    failMain,
    'repro C: who(e) reading key/modifiers inside its body fails closed',
  );

  // Cross-file allowlist collision: commit(e) is only allowlisted in src/editor/layer-reorder.ts, not src/main.ts.
  assert.throws(
    () => extractMainKeydownBindings(injectMain('commit(e);'), dockKeys),
    failMain,
    'commit(e) is bound to layer-reorder.ts and fails closed in src/main.ts',
  );

  // composingKey(e) body inspecting e.key fails closed.
  const mutatedComposing = pressSrc.replace(
    'export function composingKey(e:KeyboardEvent){return e.isComposing||e.keyCode===229;}',
    "export function composingKey(e:KeyboardEvent){if(e.key==='j')return true;return e.isComposing||e.keyCode===229;}",
  );
  assert.throws(
    () => extractPressKeyBindings(mutatedComposing),
    failPress,
    'composingKey(e) inspecting e.key fails closed',
  );

  // dispatchOf(e) body inspecting e.key fails closed when scanning src/agent/dispatch.ts.
  const tmpDir = mkdtempSync(join(tmpdir(), 'aphrodite-dispatch-'));
  const agentDir = join(tmpDir, 'agent');
  const dispatchPath = join(agentDir, 'dispatch.ts');
  try {
    mkdirSync(agentDir);
    writeFileSync(
      dispatchPath,
      dispatchSrc.replace(
        'export function dispatchOf(e: Event): Dispatch | undefined {',
        "export function dispatchOf(e: Event): Dispatch | undefined {\n  if ((e as KeyboardEvent).key === 'j') return undefined;",
      ),
    );
    assert.throws(
      () => extractAllKeydownBindings(dockKeys, `${tmpDir}/`),
      /src\/agent\/dispatch\.ts:\d+: fail-closed extractor cannot read/,
      'dispatchOf(e) inspecting e.key fails closed',
    );
  } finally {
    if (existsSync(dispatchPath)) unlinkSync(dispatchPath);
    if (existsSync(agentDir)) rmdirSync(agentDir);
    if (existsSync(tmpDir)) rmdirSync(tmpDir);
  }

  // Repro B: bare global `event` inside a scanned handler fails closed.
  assert.throws(
    () => extractMainKeydownBindings(
      injectMain("if(event instanceof KeyboardEvent&&(event.metaKey||event.ctrlKey)&&event.key==='j'){e.preventDefault();return;}"),
      dockKeys,
    ),
    failMain,
    'repro B: global event identifier inside scanned handler fails closed',
  );

  // Repro B2: window.event and globalThis.event inside a scanned handler fail closed.
  assert.throws(
    () => extractMainKeydownBindings(
      injectMain("const w=window.event as KeyboardEvent;if((w.metaKey||w.ctrlKey)&&w.key==='j'){e.preventDefault();return;}"),
      dockKeys,
    ),
    failMain,
    'repro B2: window.event inside scanned handler fails closed',
  );
  assert.throws(
    () => extractMainKeydownBindings(
      injectMain("const w=globalThis.event as KeyboardEvent;if((w.metaKey||w.ctrlKey)&&w.key==='j'){e.preventDefault();return;}"),
      dockKeys,
    ),
    failMain,
    'globalThis.event inside scanned handler fails closed',
  );
});

test('D2f: extractor scans .mts, .cts, .jsx, .cjs and src/vendor while skipping only named top-level directories with reasons', () => {
  const dockKeys = dockTools.map(t => t.key);
  const tmpDir = mkdtempSync(join(tmpdir(), 'aphrodite-exts-'));
  const uiDir = join(tmpDir, 'ui');
  const nestedGenDir = join(uiDir, 'generated');
  const vendorDir = join(tmpDir, 'vendor');
  const genDir = join(tmpDir, 'generated');
  const files: string[] = [];
  const writeTmp = (p: string, content: string) => { writeFileSync(p, content); files.push(p); };
  try {
    mkdirSync(uiDir);
    mkdirSync(nestedGenDir);
    mkdirSync(vendorDir);
    mkdirSync(genDir);
    // All four newly scanned extensions plus a declaration file (.d.cts) that stays excluded.
    writeTmp(join(uiDir, 'zz-extra.mts'), "document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'j') e.preventDefault(); });\n");
    writeTmp(join(uiDir, 'a.cts'), 'export const a = 1;\n');
    writeTmp(join(uiDir, 'b.jsx'), 'export const b = 2;\n');
    writeTmp(join(uiDir, 'c.cjs'), 'module.exports = 3;\n');
    writeTmp(join(uiDir, 'types.d.cts'), 'export declare const t: number;\n');
    // Nested folder named 'generated' is NOT skipped (only top-level src/generated is on the named skip list).
    writeTmp(join(nestedGenDir, 'nested.ts'), 'export const n = 4;\n');
    // Top-level generated/ IS on the named skip list.
    writeTmp(join(genDir, 'runtime.js'), 'export const g = 5;\n');
    // Top-level vendor/ IS scanned for keyboard listeners (repro F).
    writeTmp(join(vendorDir, 'zz-keys.ts'), 'export const v = 6;\n');

    const listed = allSrcFiles(`${tmpDir}/`);
    assert.deepEqual(
      listed,
      ['ui/a.cts', 'ui/b.jsx', 'ui/c.cjs', 'ui/generated/nested.ts', 'ui/zz-extra.mts', 'vendor/zz-keys.ts'],
      'allSrcFiles scans .mts, .cts, .jsx, .cjs, nested generated/, and vendor/, while skipping top-level generated/ and .d.cts',
    );

    // Repro D: keyboard listener in .mts fails closed.
    assert.throws(
      () => extractAllKeydownBindings(dockKeys, `${tmpDir}/`),
      /unexpected keyboard listener in src\/ui\/zz-extra\.mts:1/,
      'repro D: keyboard listener in .mts file fails closed',
    );

    // Repro F: keyboard listener in src/vendor/zz-keys.ts fails closed once .mts is clean.
    writeFileSync(join(uiDir, 'zz-extra.mts'), 'export const ok = 1;\n');
    writeFileSync(join(vendorDir, 'zz-keys.ts'), "document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'j') e.preventDefault(); });\n");
    assert.throws(
      () => extractAllKeydownBindings(dockKeys, `${tmpDir}/`),
      /unexpected keyboard listener in src\/vendor\/zz-keys\.ts:1/,
      'repro F: keyboard listener in src/vendor/zz-keys.ts fails closed',
    );
  } finally {
    for (const p of files) if (existsSync(p)) unlinkSync(p);
    for (const d of [nestedGenDir, uiDir, vendorDir, genDir, tmpDir]) if (existsSync(d)) rmdirSync(d);
  }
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
      if (/\b(?:Esc|Escape|Enter|Space|Tab|Ctrl|Cmd|Option|Alt)\b|Shift\+|방향키|엔터/.test(text)) offenders.push(`${key}.${lang}: named key or modifier`);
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
  const NON_CHROME_UI_DIRS: Record<string, string> = {
    vendor: 'Vendored React/shadcn preview adapters compiled for isolated preview iframes (sample "Option" labels are preview data, not app chrome)',
  };
  const NON_KEY_PROSE: Record<string, string> = {
    'design/fonts.ts:Space Grotesk': 'Typeface name in font registry, not a keyboard shortcut',
    'moa-render.ts:⌃': 'Priority chevron glyph on the Moa sample card design, not a Control key label',
    'export.ts: → ': 'File-to-block mapping arrow in generated uploadsMarkdown handoff text, not an arrow key',
    'patterns.ts:한 줄에 탭 이름|패널 내용. 키보드 방향키로 선택할 수 있는 radio 기반 전환입니다.': 'Describes standard HTML radio-group arrow navigation inside the user prototype tabs pattern, not an app shortcut',
  };
  const NON_PROSE_CODE_STRINGS: Record<string, string> = {
    'free-page.ts:HOST_SCRIPT': 'Inline JavaScript injected into sandboxed free-page iframes (contains e.key===Escape comparison, not UI prose)',
  };
  for (const [key, reason] of [
    ...Object.entries(AGENT_TEXT_FILES),
    ...Object.entries(NON_CHROME_UI_DIRS),
    ...Object.entries(NON_KEY_PROSE),
    ...Object.entries(NON_PROSE_CODE_STRINGS),
  ]) {
    assert.ok(reason.trim().length >= 10, `D4 exclusion '${key}' must carry a reason`);
  }
  const HARDCODED_KEY_RE = /[⌘⇧⌥⌃↵↑↓←→]|\b(?:Esc|Escape|Enter|Space|Tab|Ctrl|Cmd|Option|Alt)\b|Shift\+|방향키|엔터|\bPress [A-Z]\b|(?:^|[\s.])[A-Z]를 눌러/;
  const isCodeKeyToken = (n: ts.Node, text: string): boolean => {
    if (!/^(?:Enter|Space|Tab|Escape)$/.test(text)) return false;
    const p = n.parent;
    if (ts.isBinaryExpression(p) && (p.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || p.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)) return true;
    if (ts.isCaseClause(p)) return true;
    let cur: ts.Node | undefined = p;
    let inReturn = false;
    while (cur && !ts.isFunctionDeclaration(cur)) {
      if (ts.isReturnStatement(cur)) inReturn = true;
      cur = cur.parent;
    }
    if (inReturn && cur && ts.isFunctionDeclaration(cur) && cur.name?.text === 'keyName') return true;
    return false;
  };
  const isNamedCodeString = (rel: string, n: ts.Node): boolean => {
    const p = n.parent;
    return ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && `${rel}:${p.name.text}` in NON_PROSE_CODE_STRINGS;
  };
  const scanUiStrings = (rel: string, source: string): string[] => {
    const hits: string[] = [];
    const sf = ts.createSourceFile(`src/${rel}`, source, ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node) => {
      if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
        if (ts.isImportDeclaration(n.parent) || ts.isExportDeclaration(n.parent)) return;
        const text = n.text;
        if (HARDCODED_KEY_RE.test(text) && !isCodeKeyToken(n, text) && !isNamedCodeString(rel, n) && !(`${rel}:${text}` in NON_KEY_PROSE)) {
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
    if (Object.keys(NON_CHROME_UI_DIRS).some(dir => rel.startsWith(`${dir}/`))) continue;
    offenders.push(...scanUiStrings(rel, readSrc(rel)));
  }
  assert.deepEqual(offenders, [], 'UI sentences in words.ts and person-visible src/ strings must fill shortcuts from shortcuts.ts');

  // Self-checks: scanner catches symbols, named keys, modifiers, Korean key words, and single-letter hints in any src file, while leaving key comparisons alone.
  for (const [label, sample] of [
    ['symbol ⌘', "toast('Press ⌘J to run');"],
    ['symbol ⌃', "toast('Press ⌃K');"],
    ['symbol ↵', "toast('Press ↵ to run');"],
    ['arrow ↑', "toast('Use ↑ to move');"],
    ['arrow ↓', "toast('Use ↓ to move');"],
    ['arrow ←', "toast('Use ← to close');"],
    ['arrow →', "toast('Use → to open');"],
    ['named Esc', "say('Esc 취소');"],
    ['named Escape', "toast('Press Escape to close');"],
    ['named Enter', "toast('Hit Enter to apply');"],
    ['named Space', "toast('Hold Space to pan');"],
    ['named Tab', "toast('Use Tab to move');"],
    ['Ctrl', "toast('Ctrl+K opens palette');"],
    ['Cmd', "toast('Cmd+K opens palette');"],
    ['Shift+', "toast('Shift+1 fits all');"],
    ['Option', "toast('Hold Option to unsnap');"],
    ['Alt', "say('Alt 스냅 해제');"],
    ['Alt + 방향키', "toast('Alt + 방향키로 옮기기');"],
    ['방향키', "toast('방향키로 이동');"],
    ['엔터', "toast('엔터로 실행');"],
    ['Press A', "toast('Press A to add');"],
    ['A를 눌러', "toast('A를 눌러 추가');"],
  ] as const) {
    assert.equal(scanUiStrings('editor/sample.ts', sample).length, 1, `D4 scanner catches ${label}`);
  }
  assert.deepEqual(scanUiStrings('editor/sample.ts', "if (e.key === 'Enter' || e.code === 'Space' || e.key === 'Escape') return;"), [], 'D4 scanner ignores bare key comparison tokens');

  // Layers row tooltip reads its reorder keys from shortcuts.ts (⌥↑ / ⌥↓) and omits the middle dot in English.
  const layerTipEn = word('layers.reorderTip', 'en', {up: shortcutLabel('layer-up'), down: shortcutLabel('layer-down')});
  const layerTipKo = word('layers.reorderTip', 'ko', {up: shortcutLabel('layer-up'), down: shortcutLabel('layer-down')});
  assert.ok(layerTipEn.includes('⌥↑') && layerTipEn.includes('⌥↓'), 'EN layers tooltip includes ⌥↑ and ⌥↓ from shortcuts.ts');
  assert.ok(!layerTipEn.includes('·'), 'EN layers tooltip drops the middle dot when reading as "or"');
  assert.ok(layerTipKo.includes('⌥↑') && layerTipKo.includes('⌥↓'), 'KO layers tooltip includes ⌥↑ and ⌥↓ from shortcuts.ts');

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
    bringInState: null,
    opensDialog: () => undefined,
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

test('the table says which keys open a dialog, and only those stay quiet while a bring-in runs (0.3-L2a fix 1 B3)', () => {
  const ev = (key: string, code: string, mods: Partial<{metaKey: boolean; ctrlKey: boolean; altKey: boolean}> = {}) => ({key, code, metaKey: false, ctrlKey: false, altKey: false, ...mods});
  assert.equal(opensDialog(ev('k', 'KeyK', {metaKey: true})), 'commands');
  assert.equal(opensDialog(ev('K', 'KeyK', {ctrlKey: true})), 'commands');
  assert.equal(opensDialog(ev('/', 'Slash', {metaKey: true})), 'shortcuts');
  assert.equal(opensDialog(ev('k', 'KeyK')), undefined, 'a plain K opens nothing');
  assert.equal(opensDialog(ev('z', 'KeyZ', {metaKey: true})), undefined, 'undo is not a dialog');
  assert.equal(opensDialog(ev('l', 'KeyL', {metaKey: true})), undefined);
  assert.deepEqual(shortcuts.filter(s => (s.binding as {opens?: string}).opens === 'dialog').map(s => s.id), ['commands', 'shortcuts']);
});
