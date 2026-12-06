import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deriveTaste,renderTaste,parseTaste,mergeTaste,EMPTY,type TasteProject,type TasteRun} from '../src/design/taste';

const projects=(): TasteProject[]=>[
  {id:'p1',brief:'따뜻하고 편집적인',systemName:'Atelier',font:'serif',variants:['hero:stacked','cta:panel']},
  {id:'p2',systemName:'Atelier',font:'serif',variants:['hero:stacked']},
  {id:'p3',systemName:'Toss',font:'sans',variants:['hero:full-bleed']},
];
const runs=(): TasteRun[]=>[
  {id:'r1',intent:'특징 섹션을 추가해 주세요',vibeWrote:['b1:title','b1:text'],personRewrote:['b1:title'],discarded:2},
  {id:'r2',vibeWrote:['b2:title','b2:label'],personRewrote:['b2:title','b2:label'],discarded:1},
];

test('consent off derives nothing at all, not merely nothing shown',()=>{
  const t=deriveTaste(projects(),runs(),'off','','2026-09-16');
  assert.deepEqual({...t,updated:''},EMPTY);
  assert.equal(t.chosen.length+t.corrected.length+t.rejected.length+t.said.length,0);
});

test('every line carries a count and the ids it came from',()=>{
  const t=deriveTaste(projects(),runs(),'global','2026-09-14','2026-09-16');
  for(const key of ['chosen','corrected','rejected','said'] as const)
    for(const line of t[key]){
      assert.ok(line.evidence.length>0,`${key}: "${line.text}" claims nothing`);
      assert.equal(line.count,line.evidence.length);
    }
});

test('what the machine wrote and the person rewrote is the sharpest signal',()=>{
  const t=deriveTaste(projects(),runs(),'global','2026-09-14','2026-09-16');
  const title=t.corrected.find(l=>l.text.includes('title'));
  assert.ok(title,'the title was rewritten in both runs');
  assert.equal(title!.count,2);
  assert.deepEqual(title!.evidence,['r1','r2']);
  // A field the person changed that Get Vibe never touched is not a correction of anything.
  const stray=deriveTaste([],[{id:'r9',vibeWrote:[],personRewrote:['b1:title']}],'global','','2026-09-16');
  assert.equal(stray.corrected.length,0);
});

test('anything chosen once is a project, not a habit',()=>{
  const t=deriveTaste(projects(),[],'global','','2026-09-16');
  assert.ok(t.chosen.some(l=>l.text.startsWith('hero:stacked')),'twice counts');
  assert.ok(!t.chosen.some(l=>l.text.startsWith('cta:panel')),'a variant used once does not');
  assert.ok(t.chosen.some(l=>l.text.startsWith('Atelier')),'two projects on Atelier counts');
  assert.ok(!t.chosen.some(l=>l.text.startsWith('Toss')),'one project on Toss says nothing about taste');
});

test('their own words are quoted, never summarised',()=>{
  const t=deriveTaste(projects(),runs(),'global','','2026-09-16');
  assert.ok(t.said.some(l=>l.text==='"따뜻하고 편집적인" (brief)'));
  assert.ok(t.said.some(l=>l.text.includes('특징 섹션을 추가해 주세요')));
});

test('the file round-trips, including the consent line',()=>{
  const t=deriveTaste(projects(),runs(),'global','2026-09-14','2026-09-16');
  const back=parseTaste(renderTaste(t));
  assert.equal(back.consent,'global');
  assert.equal(back.since,'2026-09-14');
  assert.equal(back.updated,'2026-09-16');
  for(const key of ['chosen','corrected','rejected','said'] as const)
    assert.deepEqual(back[key].map(l=>l.text),t[key].map(l=>l.text),key);
});

test('a line the person struck out does not come back',()=>{
  const derived=deriveTaste(projects(),runs(),'global','','2026-09-16');
  const onFile=parseTaste(renderTaste(derived));
  const struck={...onFile,chosen:onFile.chosen.filter(l=>!l.text.startsWith('Atelier'))};
  const merged=mergeTaste(derived,struck,derived);
  assert.ok(!merged.chosen.some(l=>l.text.startsWith('Atelier')),'it was removed on purpose');
  assert.ok(merged.chosen.length>0,'the rest survives');
});

test('a line the person wrote themselves is kept',()=>{
  const derived=deriveTaste(projects(),[],'global','','2026-09-16');
  const onFile=parseTaste(renderTaste(derived));
  onFile.chosen.push({text:'I like a lot of air at the top',count:0,evidence:[]});
  const merged=mergeTaste(derived,onFile,derived);
  assert.ok(merged.chosen.some(l=>l.text==='I like a lot of air at the top'),'their own line survives a re-derive');
});

test('a hand-edited file with no evidence brackets still reads',()=>{
  const t=parseTaste('# Taste\nconsent: project · since 2026-09-01\n\n## Chosen\n- serif, always\n');
  assert.equal(t.consent,'project');
  assert.deepEqual(t.chosen,[{text:'serif, always',count:0,evidence:[]}]);
});

/**
 * The file has to be readable or it is just a hidden profile in a text editor. Seventeen UUIDs on
 * one line is not readable, so the bracket shows a few short ids and says how many there were — and
 * the true count has to survive being read back.
 */
test('a long evidence list stays readable and keeps its count',()=>{
  const many=Array.from({length:15},(_,i)=>`${String(i).padStart(8,'0')}-4444-4444-4444-121212121212`);
  const t={...EMPTY,consent:'global' as const,since:'2026-09-14',updated:'2026-09-16',
    chosen:[{text:'Atelier — 14 of 17 projects',count:many.length,evidence:many}]};
  const text=renderTaste(t);
  const line=text.split('\n').find(l=>l.startsWith('- Atelier'))!;
  assert.ok(line.length<120,`a line nobody reads is no better than no file: ${line.length} chars`);
  assert.match(line,/15×/,'it says how many');
  const back=parseTaste(text);
  assert.equal(back.chosen[0].count,15,'the count survives the round trip');
  assert.equal(back.chosen[0].evidence.length,4,'only the shown ids come back, and that is honest');
});

import {orderDirections,againstLabel} from '../src/design/taste';

const three=[{variant:'split',name:'Editorial balance'},{variant:'image-left',name:'Visual first'},{variant:'stacked',name:'A bigger statement'}];
const withChosen=(...texts:string[])=>({...EMPTY,consent:'global' as const,
  chosen:texts.map((text,i)=>({text,count:i===0?6:2,evidence:['p1']}))});

/* Variant names repeat across kinds — `stacked` is a hero, a navigation and a footer. Evidence from
   one component must not order another's. */
test('a habit in another component does not reorder these directions',()=>{
  const footerOnly=withChosen('footer:stacked — used in 6 projects','navigation:split — used in 4 projects');
  const out=orderDirections(three,footerOnly);
  assert.deepEqual(out.map(d=>d.variant),three.map(d=>d.variant),'nothing here is about heroes');
  assert.equal(out.filter(d=>d.against).length,0);
  const heroOnly=withChosen('hero:stacked — used in 6 projects');
  assert.equal(orderDirections(three,heroOnly)[0].variant,'stacked','hero evidence does order heroes');
});

/**
 * The rule the feature stands or falls on: taste may reorder what someone is offered, and may never
 * remove anything. A tool that only shows you what you already like is a mirror, not a workbench.
 */
test('taste reorders the directions but never drops one',()=>{
  const out=orderDirections(three,withChosen('hero:stacked — used in 6 projects'));
  assert.equal(out.length,3,'all three are still offered');
  assert.deepEqual(out.map(d=>d.variant).sort(),three.map(d=>d.variant).sort());
  assert.equal(out[0].variant,'stacked','the familiar one leads');
});

test('one direction is always marked as the one that goes against the profile',()=>{
  const out=orderDirections(three,withChosen('hero:stacked — used in 6 projects','hero:split — used in 2 projects'));
  assert.equal(out.filter(d=>d.against).length,1,'exactly one, always');
  assert.equal(out.at(-1)!.against,true,'and it is the least familiar');
  assert.equal(out.at(-1)!.familiar,false,'it is not claimed to be familiar as well');
});

test('with no consent, or nothing recognised, the order is left alone',()=>{
  assert.deepEqual(orderDirections(three,EMPTY).map(d=>d.variant),three.map(d=>d.variant));
  assert.deepEqual(orderDirections(three,EMPTY).filter(d=>d.against).length,0,'nothing is singled out for no reason');
  const unrelated=withChosen('Atelier — 14 of 17 projects');
  assert.deepEqual(orderDirections(three,unrelated).map(d=>d.variant),three.map(d=>d.variant));
});

test('the odd one out is labelled in the person\'s language',()=>{
  assert.match(againstLabel(true),/평소/);
  assert.match(againstLabel(false),/usually/);
});

/*
 * The struck-out rule only works if we remember what we offered last time. Passing the file as both
 * "what they left" and "what we offered" makes every deletion invisible — which is what the app did
 * until this test existed: the unit test passed while the feature did nothing.
 */
test('without the previous derivation, a deletion cannot be seen — so it must be supplied',()=>{
  const derived=deriveTaste(projects(),runs(),'global','','2026-09-16');
  const onFile=parseTaste(renderTaste(derived));
  const struck={...onFile,chosen:onFile.chosen.filter(l=>!l.text.startsWith('Atelier'))};
  const wrong=mergeTaste(derived,struck,struck);
  assert.ok(wrong.chosen.some(l=>l.text.startsWith('Atelier')),'this is the broken wiring, kept here as the contrast');
  const right=mergeTaste(derived,struck,derived);
  assert.ok(!right.chosen.some(l=>l.text.startsWith('Atelier')),'given what we offered, the deletion holds');
});

test('a new observation still arrives after a deletion',()=>{
  const before=deriveTaste(projects(),[],'global','','2026-09-16');
  const onFile=parseTaste(renderTaste(before));
  const struck={...onFile,chosen:onFile.chosen.filter(l=>!l.text.startsWith('Atelier'))};
  const later=deriveTaste([...projects(),{id:'p4',systemName:'Mono',font:'sans'},{id:'p5',systemName:'Mono',font:'sans'}],[],'global','','2026-09-17');
  const merged=mergeTaste(later,struck,before);
  assert.ok(merged.chosen.some(l=>l.text.startsWith('Mono')),'something we never offered before is not treated as struck out');
  assert.ok(!merged.chosen.some(l=>l.text.startsWith('Atelier')),'and the deletion still holds');
});

import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseAgentCommand, REMOVED_COMMAND, reachedControl} from '../src/agent/bridge';
import {isAgentSurface, agentDispatch} from '../src/agent/dispatch';
import {screenRefuses} from '../src/editor/screens';
import {normalizeCaller, gateFor, judge, isWrite} from '../src/agent/authority';
import {personOnlyRow, personRefusal, commandById} from '../src/agent/commands.mjs';
import {playbook} from '../src/agent/guide';
import {initialProject} from '../src/model';
import {editorCalls, noop} from './support/editor-calls';

/* 0.3-N7b fix 1 (B): taste is dormant until board memory replaces it. */
test('aphrodite_get_taste always returns consent off on every transport and leaves taste.md untouched on disk', async () => {
  const expected = {
    consent: 'off',
    taste: null,
    note: 'This person has not turned taste on. There is nothing recorded — write in your own judgement, and do not ask them to turn it on.',
  };
  const tempHome = mkdtempSync(join(tmpdir(), 'aphrodite-taste-dormant-'));
  try {
    for (const consent of ['project', 'global'] as const) {
      const md = renderTaste(deriveTaste(projects(), runs(), consent, '2026-09-14', '2026-09-16'));
      const tastePath = join(tempHome, `taste-${consent}.md`);
      writeFileSync(tastePath, md, 'utf8');
      const beforeBytes = readFileSync(tastePath);
      const calls: string[] = [];

      for (const nativeDesktop of [true, false]) {
        for (const surface of ['loopback', 'mcp', 'inApp'] as const) {
          const project = initialProject();
          const screen: Record<string, unknown> = {
            isAgentSurface, agentDispatch, halfPairIn: () => null, parseAgentCommand, REMOVED_COMMAND, normalizeCaller, reachedControl, filterCommands: () => [],
            commandTable: () => [], paletteContext: () => ({}), uiLanguage: 'en',
            gateFor, judge, currentAuthority: () => ({mode: 'design', holder: null, now: Date.now(), allowed: []}),
            closer: {busy: () => false}, isWrite, personOnlyRow, personRefusal, askShown: () => false,
            connectionMode: () => 'design', screenRefuses,
            lease: null, nativeDesktop, screen: 'editor', project,
            connectedCommands: new WeakSet(),
            invoke: async (cmd: string) => { calls.push(cmd); return {markdown: md}; },
            archive: {
              readTaste: async () => { calls.push('readTaste'); return {markdown: md, taste: parseTaste(md)}; },
            },
            agentState: noop,
          };
          editorCalls(['async function runAgentCommand('], screen);
          const reply = await (screen.runAgentCommand as Function)('taste', {}, 'claude-code', surface);
          assert.deepEqual(JSON.parse(JSON.stringify(reply)), expected, `consent=${consent} desktop=${nativeDesktop} surface=${surface}`);
        }
      }
      assert.deepEqual(calls, [], `no taste IPC or reader ran for consent=${consent}`);
      assert.deepEqual(readFileSync(tastePath), beforeBytes, `taste.md (${consent}) is byte-identical`);
    }
  } finally {
    rmSync(tempHome, {recursive: true, force: true});
  }
});

test('unreachable taste UI, Rust IPC, CSS, and outside.taste are removed while docs say taste is paused', () => {
  assert.equal(commandById['outside.taste'], undefined, 'outside.taste is removed from commands.mjs');
  assert.ok(commandById['read.taste'], 'read.taste / aphrodite_get_taste stays in commands.mjs');
  assert.equal(existsSync(new URL('../src-tauri/src/taste.rs', import.meta.url)), false, 'src-tauri/src/taste.rs is removed');
  const rustMain = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  assert.doesNotMatch(rustMain, /\bmod taste\b|taste_read|taste_write|taste_forget/, 'Rust registers no taste commands');
  const archive = readFileSync(new URL('../src/workspace/archive.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(archive, /tasteModal|setTasteConsent|taste-consent|taste-forget|taste_read|taste_write|taste_forget/, 'archive.ts has no taste UI or IPC');
  const style = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(style, /\.taste-/, 'src/style.css has no .taste-* rules');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(main, /archive\.readTaste|archive\.taste\(|taste_read|taste_write|taste_forget/, 'main.ts never reads or writes taste files');
  assert.match(playbook, /aphrodite_get_taste.*paused/i, 'agent guide says taste is paused');
  assert.match(readFileSync(new URL('../mcp/aphrodite-mcp/README.md', import.meta.url), 'utf8'), /aphrodite_get_taste[^\n]*paused/i, 'MCP README says taste is paused');
  assert.match(readFileSync(new URL('../docs/AGENT-CHANNEL.md', import.meta.url), 'utf8'), /\/agent\/taste[^\n]*(일시 중지|paused)/i, 'AGENT-CHANNEL.md says taste is paused');
});
