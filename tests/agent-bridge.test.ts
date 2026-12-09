import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as bridgeMod from '../src/agent/bridge';
import {parseAgentCommand,bridgeExamples,libraryActions} from '../src/agent/bridge';

test('parseAgentCommand validates every kind and rejects junk',()=>{
  assert.equal('reachedControl' in bridgeMod,false,'reachedControl is removed from bridge.ts');
  assert.deepEqual(parseAgentCommand('state',null),{command:{kind:'state'}});
  assert.deepEqual(parseAgentCommand('act',{action:'add',data:{kind:'hero'}}),{command:{kind:'act',action:'add',data:{kind:'hero'}}});
  assert.match((parseAgentCommand('act',{action:'Add Thing'}) as {error:string}).error,/kebab-case/);
  assert.match((parseAgentCommand('act',{action:'add',data:{'bad key':'x'}}) as {error:string}).error,/bad data key/);
  for(const key of ['action','Action','ACTION'])assert.match((parseAgentCommand('act',{action:'preview',data:{[key]:'ask-allow'}}) as {error:string}).error,/may not name an action/,'data cannot swap in an action the gate never judged');
  for(const kind of ['click','type','key','end']){
    const gone={error:'This command no longer exists, so use act instead.'};
    assert.deepEqual(parseAgentCommand(kind,{}),gone);
    assert.deepEqual(parseAgentCommand('ui',{action:kind}),gone);
  }
  assert.deepEqual(parseAgentCommand('ui',{action:'bogus'}),{error:'ui action must be act'});
  assert.deepEqual(parseAgentCommand('act',{action:'delegation-return'}),{command:{kind:'act',action:'delegation-return',data:{}}},'retired control names under act follow the one order instead of 410');
  assert.deepEqual(parseAgentCommand('act',{action:'editor-mode',data:{mode:'agent'}}),{command:{kind:'act',action:'editor-mode',data:{mode:'agent'}}},'editor-mode under act follows the one order instead of 410');
  assert.deepEqual(parseAgentCommand('ui',{action:'act',name:'delegation-return'}),{command:{kind:'act',action:'delegation-return',data:{}}},'delegation-return under ui act follows the one order');
  assert.deepEqual(parseAgentCommand('ui',{action:'act',name:'editor-mode',data:{mode:'agent'}}),{command:{kind:'act',action:'editor-mode',data:{mode:'agent'}}},'editor-mode under ui act follows the one order');
  assert.deepEqual(parseAgentCommand('command',{query:'mode-agent'}),{command:{kind:'command',query:'mode-agent'}},'retired queries under command flow through judgeScreenVerb in the one order');
  assert.deepEqual(parseAgentCommand('command',{query:' 버튼 추가 '}),{command:{kind:'command',query:'버튼 추가'}});
  assert.match((parseAgentCommand('edit',{field:'title',text:'Hello',reason:' Why. ',base_revision:'1:a:b'}) as {error:string}).error,/aphrodite_get_contract/);
  assert.match((parseAgentCommand('edit',{blockId:'selection',field:'title',text:'Hello',reason:' Why. ',base_revision:'1:a:b'}) as {error:string}).error,/aphrodite_get_contract/);
  assert.deepEqual(parseAgentCommand('edit',{field:'text',text:'x',blockId:'abc-1',reason:'Why.',base_revision:'1:a:b'}),{command:{kind:'edit',field:'text',text:'x',blockId:'abc-1',reason:'Why.',baseRevision:'1:a:b'}});
  assert.match((parseAgentCommand('edit',{field:'image',text:'x'}) as {error:string}).error,/field/);
  assert.match((parseAgentCommand('dance',{}) as {error:string}).error,/unknown command kind/);
});

/* The agent console printed these lines with the live token inside them, so any demo, stream or
   screenshot of that panel carried a working credential out of the room. The lines now read the
   token out of the endpoint file at run time — the same recipe docs/AGENT-CHANNEL.md gives. */
test('bridge examples reach the channel without ever printing the token',()=>{
  const secret='s3cret-token-value';
  const text=bridgeExamples('http://127.0.0.1:4321','/Users/someone/Library/Application Support/studio.aphrodite.mela/agent-endpoint.json');
  assert.ok(!text.includes(secret),'no caller secret can reach the screen: the function is not given one');
  assert.doesNotMatch(text,/Bearer [A-Za-z0-9]{8}/,'nothing that looks like a literal token is rendered');
  assert.match(text,/agent-endpoint\.json/,'it says where the token lives');
  assert.match(text,/Bearer \$T/,'the shell reads the token at run time');
  assert.match(text,/\$B\/agent\/state/);
  assert.doesNotMatch(text,/\/agent\/(end|click|type|key)\b/);
});

test('library commands validate the action, the scope and the payload',()=>{
  assert.deepEqual(libraryActions,['list','delete','import']);
  assert.deepEqual(parseAgentCommand('library',{}),{command:{kind:'library',action:'list',scope:'global'}});
  assert.deepEqual(parseAgentCommand('library',{action:'list',scope:'project'}),{command:{kind:'library',action:'list',scope:'project'}});
  assert.deepEqual(parseAgentCommand('library',{action:'delete',id:'0123456789abcdef'}),{command:{kind:'library',action:'delete',id:'0123456789abcdef',scope:'global'}});
  assert.match((parseAgentCommand('library',{action:'delete'}) as {error:string}).error,/16-character/);
  assert.match((parseAgentCommand('library',{action:'delete',id:'nope'}) as {error:string}).error,/16-character/);
  assert.match((parseAgentCommand('library',{action:'wipe'}) as {error:string}).error,/list\|delete\|import/);
  assert.match((parseAgentCommand('library',{scope:'/etc'}) as {error:string}).error,/scope/);
  assert.match((parseAgentCommand('library',{action:'import',name:'x'}) as {error:string}).error,/base64/);
  assert.match((parseAgentCommand('library',{action:'import',base64:'AAAA'}) as {error:string}).error,/name/);
  assert.match((parseAgentCommand('library',{action:'import',name:'x',base64:'not base64 <>'}) as {error:string}).error,/base64/);
  assert.deepEqual(parseAgentCommand('library',{action:'import',name:'hero',base64:'AAAA',scope:'project'}),{command:{kind:'library',action:'import',name:'hero',base64:'AAAA',scope:'project'}});
});
