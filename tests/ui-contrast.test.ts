import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {contrastRatio} from '../src/design/contrast';
import {pairs,primitives,resolve,themes,type Theme} from '../src/ui/tokens';
import {drawn,sheetKind,rules,type DrawPolicy} from './support/css';

/** The system sheets the app ships: every one under src/ui but the generated tokens and the development gallery. */
const src=new URL('../src/',import.meta.url);
const shipped=readdirSync(src,{recursive:true}).map(String).filter(f=>f.endsWith('.css')&&sheetKind(f)==='system'&&f!=='ui/gallery.css').sort();
const css=shipped.map(f=>readFileSync(new URL(f,src),'utf8')).join('\n');

/**
 * How the pairs are read off the sheet (tests/support/css.ts, drawn()).
 *
 * Meta: the rules whose text may be held to 3:1, because it is a placeholder or meta that repeats
 * something said elsewhere (a count, a shortcut, a time): those that style a placeholder, .ui-caps,
 * .ui-kbd, .ui-tab-count, .ui-row-meta, .ui-side-sub, .ui-frame-size, .ui-menu-key, .ui-option-ext, .ui-board-card-when, .ui-pagebar-slash or .ui-pagebar-size. Anything else a person reads is text, at 4.5.
 * Fills: elements whose colour is the graphic itself. The switch knob is not read: its position, not its
 * colour against the track, tells on from off. On, it takes on-accent, which is a listed pair on accent.
 * Silent: elements that hold no text, read for their border only (a picture, the page's sheet, the selection edge and handles).
 * Decorative: --ui-line separates things already told apart by fill, text or position (dividers, the edge
 * of a card or a segmented control), so it is never read; it is never a text colour either (tested below).
 */
const policy:DrawPolicy={
  solid:role=>!!resolve('light',role)&&!!resolve('dark',role),
  colours:Object.keys(themes.light),
  meta:rule=>/\.ui-(caps|kbd|tab-count|row-meta|side-sub|frame-size|menu-key|option-ext|board-card-when|pagebar-slash|pagebar-size|popover-step)$|::placeholder$/.test(rule),
  fills:(target,host)=>target.classes.has('ui-switch-track')||target.classes.has('ui-dot')||target.classes.has('ui-drop-line')||target.classes.has('ui-progress-bar')||(target.element==='after'&&!!host?.classes.has('ui-tab')),
  silent:target=>['img','iframe','video'].includes(target.tag??'')||['ui-switch-input','ui-switch-track','ui-dot','ui-toolbar-sep','ui-cluster-sep','ui-rail-sep','ui-scrim','ui-drop-line','ui-frame-sheet','ui-selection','ui-handle','ui-menu-sep','ui-option-radio','ui-check-box','ui-board-card-thumb','ui-swatch','ui-progress-bar','ui-home-sheet','ui-home-frame'].some(k=>target.classes.has(k)),
  decorative:['line'],
};

/** Each drawn pair the list does not hold at the strength it is drawn: text needs 4.5, meta 4.5 or a meta entry, a graphic any entry. */
function unlisted(sheet:string){
  return drawn(sheet,policy).pairs.filter(d=>{
    const p=pairs.find(p=>p.fg===d.fg&&p.bg===d.bg);
    return !p||(d.kind==='text'&&p.min!==4.5)||(d.kind==='meta'&&p.min!==4.5&&!p.meta);
  }).map(d=>`${d.fg} on ${d.bg} as ${d.kind}: ${d.where} (colour from ${d.rule})`);
}

/**
 * Contrast is computed from the source, in both themes, so a value cannot be nudged into a pair that
 * no longer reads. 4.5 for text, 3 for large text and for graphics (WCAG 2.1, 1.4.3 and 1.4.11).
 */
for(const theme of Object.keys(themes) as Theme[]){
  test(`every foreground reads on its background in the ${theme} theme`,()=>{
    const short:string[]=[];
    for(const {fg,bg,min,short:known} of pairs){
      const a=resolve(theme,fg),b=resolve(theme,bg);
      assert.ok(a&&b,`${fg} on ${bg} does not resolve to two colours in ${theme}`);
      const ratio=contrastRatio(a,b);
      if(known?.[theme]){
        assert.ok(ratio<min,`${fg} on ${bg} reaches ${ratio.toFixed(2)}:1 in ${theme} now: remove its \`short\` note in tokens.ts`);
        assert.ok(known[theme]!.length>20,`${fg} on ${bg} is let off in ${theme} without a reason`);
        continue;
      }
      if(ratio<min)short.push(`${fg} on ${bg}: ${ratio.toFixed(2)}:1, under ${min}`);
    }
    assert.deepEqual(short,[],`pairs under their minimum in ${theme}`);
  });
}

test('two soft fills are let off their minimum, and each says what it is a second way',()=>{
  const let_off=pairs.filter(p=>p.short);
  assert.deepEqual(let_off.map(p=>p.fg+'/'+p.bg),['bg-field/bg-panel','bg-active/bg-app'],'a new exception is a decision about the look, not a test edit');
  for(const p of let_off){assert.equal(p.min,3,'text has no exceptions');assert.equal(p.meta,undefined,'an exception is never read as text');}
  // The chosen row by its weight; the property card's number by its letter and its arrow, which src/editor/card.ts writes.
  for(const state of ['.is-on','[aria-current="true"]','[aria-current="page"]','[aria-pressed="true"]'])assert.equal(rules(css).find(r=>r.selector==='.ui-row'+state&&r.decls['font-weight'])?.decls['font-weight'].value,'var(--ui-w-medium)',state);
  assert.match(readFileSync(new URL('editor/card.ts',src),'utf8'),/data-pop="frame-width"[^\n]*>W<\/span>[^\n]*ui-props-caret/);
});

test('a field a person types into, the off switch and a chip have a line or a fill that reaches 3:1',()=>{
  const edge=(selector:string,prop:string)=>rules(css).filter(r=>r.selector===selector&&r.decls[prop]).map(r=>r.decls[prop].value).join(' ');
  for(const field of ['.ui-input','.ui-textarea','.ui-select','.ui-chip'])assert.match(edge(field,'border'),/var\(--ui-edge-control\)/,field);
  assert.match(edge('.ui-switch-track','background'),/var\(--ui-edge-control\)/);
  const old=readFileSync(new URL('style.css',src),'utf8');assert.match(old,/select:not\(:where\(\.design-page \*\)\)\{[^}]*border-color:var\(--ui-edge-control\)/);assert.match(old,/\.menu-select summary\{[^}]*border:1px solid var\(--ui-edge-control\)/);
  for(const theme of Object.keys(themes) as Theme[])for(const bg of ['bg-app','bg-panel','bg-raised','bg-sunken','bg-field'])assert.ok(contrastRatio(resolve(theme,'edge-control')!,resolve(theme,bg)!)>=3,theme+' '+bg);
});

test('the keyboard ring reaches 3:1 on every fill it can lie on, in both themes',()=>{
  const fills=Object.keys(themes.light).filter(r=>/^bg-|-soft$/.test(r)&&!['bg-inverse','bg-page','bg-paper','bg-media','accent-soft'].includes(r));
  assert.ok(fills.length>=13);
  for(const theme of Object.keys(themes) as Theme[]){for(const bg of fills)assert.ok(contrastRatio(resolve(theme,'focus')!,resolve(theme,bg)!)>=3,theme+' '+bg);assert.ok(contrastRatio(resolve(theme,'focus-inverse')!,resolve(theme,'bg-inverse')!)>=3,theme);}
});

/**
 * text-3 is the quietest step. It reaches 4.5 on the panel, the sidebar, the sunken and the hover fills, and falls to about
 * 4.5 on bg-active, which is why a lit row moves its meta up to text-2. It
 * still writes only meta (a placeholder, a count, a shortcut, a row's repeated detail), a disabled control
 * or an icon, so the steps keep their order. These are the rules that do.
 */
test('text-3 writes only meta, disabled controls and icons, in these rules',()=>{
  const writers=rules(css).filter(r=>/var\(--ui-text-3\)/.test(r.decls.color?.value??'')).map(r=>r.selector);
  for(const s of writers)assert.ok(policy.meta(s)||/:disabled|\.is-disabled/.test(s)||/\.ui-icon$/.test(s),s+' writes text in text-3, which only meta, a disabled control or an icon may');
  assert.deepEqual(writers,['.ui-caps','.ui-kbd','.ui-input::placeholder','.ui-textarea::placeholder','.ui-input:disabled','.ui-input.is-disabled','.ui-textarea:disabled','.ui-textarea.is-disabled',
    '.ui-select.is-disabled','.ui-select:has(> select:disabled)','.ui-select > .ui-icon','.ui-tab-count','.ui-row-meta','.ui-side-sub','.ui-floor .ui-frame-size','.ui-menu-key','.ui-option-ext','.ui-board-card-when','.ui-pagebar-slash','.ui-pagebar-size','.ui-input > input::placeholder','.ui-input > .ui-icon','.ui-input:has(> input:disabled)','.ui-composer-input::placeholder','.ui-send:disabled','.ui-send.is-disabled','.ui-quick-row[aria-disabled="true"] > .ui-icon']);
});

test('the greys carry no tint: every neutral is the same amount of red, green and blue',()=>{
  // 0.3-TN2: the pages on the board carry the colour, so the app's own greys cannot be named warm, cool or anything else.
  const tinted=Object.entries(primitives).filter(([name,hex])=>/^(n|d)-|^floor-|^white$/.test(name)&&new Set([1,3,5].map(i=>hex.slice(i,i+2).toLowerCase())).size>1).map(([name,hex])=>name+' '+hex);
  assert.deepEqual(tinted,[]);
});

test('the main action, the selection and the keyboard share one blue, and nothing an agent does has a colour of its own',()=>{
  for(const theme of Object.keys(themes) as Theme[]){
    assert.equal(resolve(theme,'accent'),resolve(theme,'select'),theme);assert.equal(resolve(theme,'focus'),resolve(theme,theme==='dark'?'select-text':'select'),theme+': on dark the ring takes the lighter step of the same blue');
    for(const role of ['agent','agent-text','agent-soft','mark']){const hex=resolve(theme,role)!;assert.equal(new Set([1,3,5].map(i=>hex.slice(i,i+2))).size,1,theme+' '+role);}
  }
});

test('every colour pair a part draws is in the list, at the strength it is drawn',()=>{
  assert.deepEqual(unlisted(css),[]);
});

test('the pair reader finds a pair drawn across two rules and a border on what is outside it',()=>{
  const sheet='.ui-row{background:none} .ui-row.is-on{background:var(--ui-bg-active)} .ui-row-meta{color:var(--ui-text-3)}\n'+
    '.ui-input{background:var(--ui-bg-panel);border:var(--ui-hairline) solid var(--ui-line-strong)} .ui-input.is-error{border-color:var(--ui-danger)}';
  const found=drawn(sheet,{...policy,meta:()=>false}).pairs.map(d=>d.fg+'/'+d.bg+'/'+d.kind);
  for(const pair of ['text-3/bg-active/text','danger/bg-panel/graphic','line-strong/bg-panel/graphic'])assert.ok(found.includes(pair),pair+' in '+found.join(', '));
});

test('the pairs the reader cannot read are these, and why',()=>{
  // The toast's button hover is color-mix() of the inverse text over the inverse fill, and the error toast's
  // of on-danger over the danger fill: not tokens.
  assert.deepEqual(drawn(css,policy).unread,['.ui-toast > .ui-btn:hover','.ui-toast > .ui-btn.is-hover','.ui-toast.ui-toast-error > .ui-btn:hover','.ui-toast.ui-toast-error > .ui-btn.is-hover']);
});

test('nothing writes text in a separator colour',()=>{
  for(const r of rules(css))assert.doesNotMatch(r.decls.color?.value??'',/--ui-line\b/,r.selector);
});
