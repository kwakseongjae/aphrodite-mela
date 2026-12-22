import test from 'node:test';
import assert from 'node:assert/strict';
import {initialProject,fingerprint} from '../src/model';
import {contrastRatio,onColor} from '../src/design/contrast';
import {choose,newHistory} from '../src/ledger/session';
import {shownPrints} from '../src/choice/choice';
import {themeProposal,applyThemeProposal} from '../src/design/theme-proposal';
test('Paper Muse text palette meets normal-text contrast',()=>{
 for(const text of ['#292820','#555047','#80601e'])assert.ok(contrastRatio(text,'#f7f5ef')>=4.5);
 assert.equal(contrastRatio('#ffffff','#ffffff'),1);
 for(const color of ['#ffffff','#d7b449','#006644','#2255cc','#777777'])assert.ok(contrastRatio(onColor(color),color)>=4.5);
});
test('theme preview is isolated; applying is explicit, undoable by caller',()=>{
 const p=initialProject(),was=fingerprint(p);const before=JSON.stringify(p);
 const proposal=themeProposal(p,'#2255cc','sans');assert.equal(JSON.stringify(p),before);
 applyThemeProposal(p,proposal);assert.equal(p.system.accent,'#2255cc');assert.notEqual(fingerprint(p),was);
 assert.throws(()=>applyThemeProposal(p,proposal),/changed/);
 assert.throws(()=>themeProposal(p,'red','sans'),/Invalid/);
});
test('a colour draft carries no choice: nobody chose a page painted that way',()=>{
 const p=initialProject(),id=p.pages[0].id,h=newHistory(p);
 assert.ok(choose(p,{board:p.id,act:'choose',page:id,shown:shownPrints(p,[id])},{author:{kind:'person',name:'you'},person:{id:'',name:''},at:'2026-12-22T05:00:00.000Z',id:'c1'},h,'choice:make').ok);
 const {candidate}=themeProposal(p,'#2255cc','sans');
 assert.deepEqual([candidate.choices,candidate.kept],[undefined,undefined]);
 assert.ok(p.choices?.standing&&p.kept);
});
