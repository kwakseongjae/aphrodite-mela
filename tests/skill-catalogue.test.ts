import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

test('the checked catalogue can be reproduced from the November evidence alone',()=>{
  const file=readFileSync('src/skills/catalogue.json','utf8');
  assert.equal(execFileSync(process.execPath,['scripts/generate-skill-catalogue.mjs','--stdout'],{encoding:'utf8'}),file);
  const {skills,kinds,scripted}=JSON.parse(file);
  assert.equal(skills.length,31);
  assert.equal(new Set(skills.map((s:{name:string})=>s.name)).size,31);
  assert.equal(kinds.length,7);
  assert.equal(scripted.length,3);
  for(const kind of kinds)assert.ok(kind.names.length===2&&kind.names.every(Boolean));
  assert.deepEqual(skills.filter((s:{recommended:boolean})=>s.recommended).map((s:{name:string})=>s.name).sort(),['emil-design-eng','frontend-design','web-design-guidelines']);
  for(const skill of skills){
    assert.match(skill.name,/^[a-z0-9][a-z0-9-]{0,63}$/);
    assert.match(skill.commit,skill.pin==='verified'?/^[a-f0-9]{40}$/:/^[a-f0-9]{7,40}$/);
    assert.ok(skill.folder&&skill.repository&&skill.description&&skill.licence.spdx);
    assert.ok(kinds.some((k:{id:string})=>k.id===skill.kind));
    assert.ok(skill.files.some((f:{path:string})=>f.path==='SKILL.md'));
    assert.ok(skill.links.every((l:string)=>new URL(l).protocol==='https:'));
    for(const f of skill.files){
      assert.ok(Number.isSafeInteger(f.bytes)&&f.bytes>=0);
      if(skill.installable){
        assert.doesNotMatch(f.path,/(?:^|\/)(?:scripts|hooks|bin)\//i);
        assert.match(f.path,/\.md$|^(LICENSE|NOTICE)|^agents\/openai\.yaml$/);
      }
    }
    assert.equal(skill.installable,skill.refusals.length===0);
    if(!skill.installable)assert.ok(skill.installCommand&&skill.links.length);
  }
  assert.deepEqual(skills.filter((s:{installable:boolean})=>!s.installable).map((s:{name:string})=>s.name),['improve-ui']);
  for(const repo of scripted)assert.ok(repo.installCommand&&new URL(repo.link).protocol==='https:');
});

test('each repository names the actual pinned source of its licence',()=>{
  const {skills}=JSON.parse(readFileSync('src/skills/catalogue.json','utf8'));
  const sources:Record<string,[string,string]>={
    'anthropics/skills':['Apache-2.0','skills/frontend-design/LICENSE.txt'],
    'anthropics/knowledge-work-plugins':['Apache-2.0','LICENSE'],
    'emilkowalski/skills':['MIT','LICENSE'],
    'vercel-labs/agent-skills':['MIT','README.md'],
    'jakubkrehel/make-interfaces-feel-better':['MIT','LICENSE'],
    'ibelick/ui-skills':['MIT','LICENSE'],
  };
  for(const {repository,licence} of skills)assert.deepEqual([licence.spdx,licence.evidence],sources[repository]);
});

// Independently read from all 31 SKILL.md headers and both agents/openai.yaml
// files at the six catalogue commits. Also checks entries with no extra keys.
test('the catalogue records the declarations found in the pinned author files',()=>{
  const {skills}=JSON.parse(readFileSync('src/skills/catalogue.json','utf8'));
  const extraKeys:Record<string,string>={
    'frontend-design':'license','web-design-guidelines':'metadata',
    'design-critique':'argument-hint','accessibility-review':'argument-hint','ux-copy':'argument-hint',
    'design-system':'argument-hint','design-handoff':'argument-hint',
    'review-animations':'disable-model-invocation',prototype:'disable-model-invocation',
    'pick-ui-library':'disable-model-invocation','ask-emil':'disable-model-invocation','learn-taste':'disable-model-invocation',
  };
  const agentFiles:Record<string,string>={
    'make-interfaces-feel-better':'interface (display_name, short_description) only',
    'improve-ui':'interface (display_name, short_description, default_prompt) and policy (products, allow_implicit_invocation: true); no dependencies',
  };
  for(const {name,declarations,installable} of skills){
    const keys=['name','description'];
    if(extraKeys[name])keys.push(extraKeys[name]);
    assert.deepEqual([...declarations.headerKeys].sort(),keys.sort(),name);
    assert.equal(declarations.agentYaml,agentFiles[name]??null,name);
    assert.equal(installable,name!=='improve-ui',name);
  }
});
