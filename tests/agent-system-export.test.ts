import {test} from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync, strFromU8} from 'fflate';
import {parseAgentCommand} from '../src/agent/bridge';
import {isWrite,isRead,gateFor,judge} from '../src/agent/authority';
import {commandById} from '../src/agent/commands.mjs';
import {exportBundle} from '../src/export';
import {initialProject} from '../src/model';
import {begin,end,newHistory} from '../src/ledger/session';

test('export is two rows: contract is a read and files is outside the app',()=>{
  const contractRow=commandById['read.export-contract'];
  const filesRow=commandById['outside.export-files'];
  assert.ok(contractRow,'read.export-contract row exists');
  assert.ok(filesRow,'outside.export-files row exists');
  assert.equal(contractRow.grade,'read');
  assert.equal(filesRow.grade,'outside');
  assert.equal(contractRow.route?.path,'/agent/export');
  assert.equal(filesRow.route?.path,'/agent/export');
  assert.equal(contractRow.mcp?.name,'aphrodite_export_contract');
  assert.equal(filesRow.mcp?.name,'aphrodite_export_files');
  assert.equal(isWrite('system'),true);
  assert.equal(isRead('system'),false);
  assert.equal(isRead(gateFor({kind:'export',format:'contract'})),true,'reading the contract needs no open door');
  assert.equal(isWrite(gateFor({kind:'export',format:'files'})),true,'writing files is outside the app');
  const closed={mode:'design' as const,holder:null,now:1_700_000_000_000};
  assert.equal(judge(gateFor({kind:'export',format:'contract'}),'claude-code',closed).allow,true);
  const filesVerdict=judge(gateFor({kind:'export',format:'files'}),'claude-code',closed);
  assert.equal(filesVerdict.allow,false);
  assert.equal(!filesVerdict.allow&&filesVerdict.status,423);
});

test('system takes a built-in id, a DESIGN.md, or loose tokens — but not nothing',()=>{
  const empty=parseAgentCommand('system',{reason:'Why.',base_revision:'1:a:b'});
  assert.ok('error' in empty);
  assert.match(empty.error,/needs/);
  assert.ok('command' in parseAgentCommand('system',{id:'toss',reason:'Why.',base_revision:'1:a:b'}));
  assert.ok('command' in parseAgentCommand('system',{markdown:'# Brand\n\naccent: #ff0000',reason:'Why.',base_revision:'1:a:b'}));
  assert.ok('command' in parseAgentCommand('system',{tokens:{accent:'#ff0000'},reason:'Why.',base_revision:'1:a:b'}));
});

/* 0.3-2b: repainting the whole project is an edit like any other, so it says why and what it read. */
test('system needs a reason, and carries the revision it was written against',()=>{
  const bare=parseAgentCommand('system',{id:'toss'});
  assert.ok('error' in bare);
  assert.match(bare.error,/reason is required/);
  assert.match((parseAgentCommand('system',{id:'toss',reason:'   '}) as {error:string}).error,/reason is required/);
  assert.match((parseAgentCommand('system',{id:'toss',reason:42}) as {error:string}).error,/reason must be text/);
  assert.match((parseAgentCommand('system',{id:'toss',reason:'x'.repeat(501)}) as {error:string}).error,/keep it under 500/);
  assert.deepEqual(parseAgentCommand('system',{id:'toss',reason:'The person asked for it.',base_revision:'1:a:b'}),
    {command:{kind:'system',id:'toss',markdown:undefined,name:undefined,tokens:undefined,reason:'The person asked for it.',baseRevision:'1:a:b'}});
  assert.match((parseAgentCommand('system',{id:'toss',reason:'Why.',base_revision:7}) as {error:string}).error,/base_revision must be/);
});

test('edit needs blockId, reason and base_revision, and act and command may carry reason',()=>{
  assert.match((parseAgentCommand('edit',{field:'title',text:'Hi'}) as {error:string}).error,/aphrodite_get_contract/);
  assert.match((parseAgentCommand('edit',{blockId:'b1',field:'title',text:'Hi'}) as {error:string}).error,/reason is required/);
  assert.match((parseAgentCommand('edit',{blockId:'b1',field:'title',text:'Hi',reason:'Why.',base_revision:''}) as {error:string}).error,/base_revision must be/);
  assert.deepEqual(parseAgentCommand('act',{action:'add',data:{kind:'cta'},reason:'Why.'}),{command:{kind:'act',action:'add',data:{kind:'cta'},reason:'Why.'}});
  assert.deepEqual(parseAgentCommand('act',{action:'add'}),{command:{kind:'act',action:'add',data:{}}},'optional: none is fine');
  assert.deepEqual(parseAgentCommand('command',{query:'Add CTA',reason:'Why.'}),{command:{kind:'command',query:'Add CTA',reason:'Why.'}});
  assert.match((parseAgentCommand('command',{query:'Add CTA',reason:7}) as {error:string}).error,/reason must be text/);
  // use_interface hands its payload to the verb's own parser, so a command through it keeps its reason.
  assert.ok('command' in parseAgentCommand('ui',{action:'command',query:'Add CTA',reason:'Why.'}));
});

/** An id becomes a lookup key, never anything else. */
test('a system id cannot carry a path or a script',()=>{
  for(const id of ['../../etc','<script>','a b','UPPER']){
    assert.ok('error' in parseAgentCommand('system',{id}),`${id} should be refused`);
  }
});

/* Half a DESIGN.md is not a design system, so an oversized one is refused rather than clamped — and
   the refusal has to say which problem it was. Answering "you sent nothing" to someone who sent
   300 KB just makes them send it again. */
test('an oversized DESIGN.md is refused, and told why',()=>{
  const out=parseAgentCommand('system',{markdown:'#'.repeat(300_000)});
  assert.ok('error' in out);
  assert.match(out.error,/200KB/);
  assert.doesNotMatch(out.error,/needs a built-in/,'that message would send them round the loop again');
});

test('export answers with the contract unless files are asked for, and without_history belongs only to files',()=>{
  const dflt=parseAgentCommand('export',{});
  assert.ok('command' in dflt);
  assert.equal((dflt.command as {format:string}).format,'contract');
  const files=parseAgentCommand('export',{format:'files'});
  assert.ok('command' in files);
  assert.equal((files.command as {format:string}).format,'files');
  const clean=parseAgentCommand('export',{format:'files',without_history:true});
  assert.ok('command' in clean,'error' in clean?clean.error:'');
  assert.equal((clean.command as {withoutHistory?:boolean}).withoutHistory,true);
  const wrongRow=parseAgentCommand('export',{format:'contract',without_history:true});
  assert.ok('error' in wrongRow,'without_history on contract must be refused');
  assert.match(wrongRow.error,/without_history.*files/i);
  const implicitContract=parseAgentCommand('export',{without_history:true});
  assert.ok('error' in implicitContract,'without_history without format=files must be refused');
  assert.ok('error' in parseAgentCommand('export',{format:'files',without_history:'yes'}));
  assert.ok('error' in parseAgentCommand('export',{format:'pdf'}));
});

test('exportBundle omits the ledger only when withoutHistory is set',async()=>{
  const p={...initialProject(),pages:[{id:'p1',name:'Home',blocks:[]}],activePageId:'p1'};
  const h=newHistory(p),before=begin(p,h);
  p.brief='Edited once for history';
  end(p,before,{author:{kind:'person',name:'you'},source:'editor:change'},h);
  assert.ok((p.ledger?.changes.length??0)>=1,'the board has history');
  const withHistory=unzipSync(await exportBundle(p));
  const fullProject=JSON.parse(strFromU8(withHistory['project.aphrodite.json']));
  assert.ok(fullProject.ledger?.changes.length>=1,'default bundle keeps history');
  const stripped=unzipSync(await (exportBundle as Function)(p,undefined,undefined,{withoutHistory:true}));
  const cleanProject=JSON.parse(strFromU8(stripped['project.aphrodite.json']));
  assert.equal(cleanProject.ledger,undefined,'withoutHistory omits the ledger from project.aphrodite.json');
  assert.equal(cleanProject.brief,'Edited once for history','design content stays intact');
  assert.ok((p.ledger?.changes.length??0)>=1,'the live board still has its history');
});
