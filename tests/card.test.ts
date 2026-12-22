import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {blockCardHtml} from '../src/editor/card';
import {decorationCopy} from '../src/design/decoration-copy';
import {sampleProject} from './support/sample-board';

const board=sampleProject('en'),page=board.pages[0]!,hero=page.blocks.find(b=>b.kind==='hero')!;

test('a field whose words the page fills in by itself shows those words, so it never looks empty',()=>{
  const {eyebrow:_,...plain}=hero;
  assert.match(blockCardHtml(plain,page,'ko','en'),new RegExp(`data-field="eyebrow"[^>]*placeholder="${decorationCopy.en.eyebrow}"`));
  assert.match(blockCardHtml(plain,page,'en','ko'),new RegExp(`data-field="eyebrow"[^>]*placeholder="${decorationCopy.ko.eyebrow}"`));
});

test('the caption field is on the card only where the page draws a caption of its own',()=>{
  const field=/data-kit-option="placeholder"/;
  assert.ok(hero.image);
  assert.doesNotMatch(blockCardHtml(hero,page,'ko','en'),field);
  assert.match(blockCardHtml({...hero,image:''},page,'ko','en'),field);
  assert.match(blockCardHtml({...hero,options:{...hero.options,media:'calendar'}},page,'ko','en'),field);
});

test('a notice on a board clears the request box at its foot',()=>{
  const css=readFileSync(new URL('../src/ui/screens/surfaces.css',import.meta.url),'utf8');
  assert.match(css,/\.ui-toast-stack\[data-screen="editor"\] \{ bottom: calc\(var\(--ui-space-7\) \* 2 \+ var\(--ui-space-5\)\); \}/);
});
