import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseOps,opControl,opKinds,MAX_OPS,type Op} from '../src/agent/ops';

const ok=(payload:unknown)=>{const r=parseOps(payload);assert.ok(!('error' in r),`expected ops, got ${JSON.stringify(r)}`);return r as {ops:Op[];pageId?:string};};
const bad=(payload:unknown)=>{const r=parseOps(payload);assert.ok('error' in r,`expected an error, got ${JSON.stringify(r)}`);return (r as {error:string}).error;};

test('a batch of every operation parses into a typed list',()=>{
  const {ops,pageId}=ok({page_id:'page-1',ops:[
    {op:'add',component_kind:'hero',variant:'stacked',content:{title:'빛으로 완성하는 공간'}},
    {op:'update',block_id:'abc-0',fields:{label:'자세히 보기'}},
    {op:'move',block_id:'abc-1',direction:'up'},
    {op:'delete',block_id:'abc-2'},
    {op:'frame',preset:'mobile'},
  ]});
  assert.equal(pageId,'page-1');
  assert.deepEqual(ops.map(o=>o.op),['add','update','move','delete','frame']);
  assert.deepEqual(ops[0],{op:'add',component_kind:'hero',variant:'stacked',content:{title:'빛으로 완성하는 공간'}});
});

test('every op kind names a control a person could use',()=>{
  for(const kind of opKinds){const c=opControl[kind];assert.ok(c.kind==='not-yet'?c.until:c.name,`${kind} has no control`);}
  assert.equal(Object.keys(opControl).length,opKinds.length,'no mapping for an op that does not exist');
});

test('a missing ops list says what one looks like',()=>{
  assert.match(bad({}),/ops is required.*"op": "add"/s);
  assert.match(bad({ops:[]}),/empty/);
  assert.match(bad({ops:'add a hero'}),/ops is required/);
  assert.match(bad({ops:Array.from({length:MAX_OPS+1},()=>({op:'delete',block_id:'a'}))}),new RegExp(`${MAX_OPS} allowed`));
});

/* 0.3-2 (§13.2-9): forty was a guess. A page holds up to a hundred blocks, so one batch may touch
   every one of them; past that it is two changes, and the error says to split it. */
test('a batch carries up to a hundred operations, and the tool tells an agent so',async()=>{
  assert.equal(MAX_OPS,100,'the same bound as the blocks a page can hold');
  assert.equal(ok({ops:Array.from({length:MAX_OPS},()=>({op:'delete',block_id:'a'}))}).ops.length,100);
  assert.match(bad({ops:Array.from({length:101},()=>({op:'delete',block_id:'a'}))}),/101 operations is more than the 100 allowed/);
  const {commandById}=await import('../src/agent/commands.mjs');
  const {toolByName}=await import('../mcp/aphrodite-mcp/tools.mjs');
  const maxItems=(schema:unknown)=>(schema as {properties:{ops:{maxItems:number}}}).properties.ops.maxItems;
  assert.equal(maxItems(commandById['edit.apply'].input),MAX_OPS);
  assert.equal(maxItems(toolByName.aphrodite_apply_edits.inputSchema),MAX_OPS);
});

test('an unknown component kind lists the real ones and suggests the nearest',()=>{
  const error=bad({ops:[{op:'add',component_kind:'hero-large'}]});
  assert.match(error,/unknown ops\[0\]\.component_kind "hero-large"/);
  assert.match(error,/Valid values: frame, navigation, hero/);
  assert.match(error,/Closest match: "hero"/);
  assert.match(error,/aphrodite_list_components/);
});

test('a variant is checked against the kind that was asked for',()=>{
  assert.match(bad({ops:[{op:'add',component_kind:'hero',variant:'masonry'}]}),/unknown ops\[0\]\.variant "masonry".*split, image-left, stacked/s);
  ok({ops:[{op:'add',component_kind:'products',variant:'masonry'}]});
});

test('only fields the inspector can edit may be written',()=>{
  assert.match(bad({ops:[{op:'update',block_id:'a',fields:{provider:'mui'}}]}),/unknown ops\[0\]\.fields field "provider"/);
  assert.match(bad({ops:[{op:'update',block_id:'a',fields:{}}]}),/Name at least one of: title, text/);
  assert.match(bad({ops:[{op:'update',block_id:'a',fields:{title:42}}]}),/must be a string/);
  assert.match(bad({ops:[{op:'update',block_id:'a',fields:{title:'x'.repeat(5000)}}]}),/must be a string of at most/);
});

test('a block id is an explicit id from the contract, never literal selection or junk',()=>{
  ok({ops:[{op:'update',block_id:'block-1',fields:{title:'x'}}]});
  assert.match(bad({ops:[{op:'update',block_id:'selection',fields:{title:'x'}}]}),/aphrodite_get_contract/);
  assert.match(bad({ops:[{op:'update',fields:{title:'x'}}]}),/block_id is required/);
  assert.match(bad({ops:[{op:'update',block_id:'../etc/passwd',fields:{title:'x'}}]}),/is not an id/);
  assert.match(bad({ops:[{op:'add',component_kind:'hero',before_block_id:'selection'}]}),/aphrodite_get_contract/);
});

test('move and frame take the values the UI offers',()=>{
  assert.match(bad({ops:[{op:'move',block_id:'a',direction:'sideways'}]}),/unknown ops\[1?0\]\.direction "sideways".*up, down/s);
  assert.match(bad({ops:[{op:'frame',preset:'watch'}]}),/unknown ops\[0\]\.preset "watch".*desktop, tablet, mobile/s);
  ok({ops:[{op:'frame',preset:'desktop',page_id:'page-1'}]});
});

test('an unknown operation is named with the ones that exist',()=>{
  // 0.3-N1c fix 1 (ruling 5): a name that is no op is answered with every op there is, the three named ones too, and a near miss
  // of one of them points at it.
  const clone=bad({ops:[{op:'clone',block_id:'a'}]});
  assert.match(clone,/unknown ops\[0\]\.op "clone"/);
  for(const kind of opKinds)assert.match(clone,new RegExp(`[ ,]${kind}[,.]`),`${kind} is named`);
  assert.doesNotMatch(clone,/…|in all\)/,'nothing is left out');
  assert.match(bad({ops:[{op:'deletepage',page_id:'a'}]}),/Closest match: "delete_page"/);
  // 0.3-N1c fix 2: a patch op's name sent as an op points at the op that does the same.
  for(const [patch,op] of [['remove_page','delete_page'],['remove_block','delete'],['move_block','move'],['insert_block','add']])assert.match(bad({ops:[{op:patch,page_id:'a'}]}),new RegExp(`Closest match: "${op}"`),patch);
  assert.match(bad({ops:[{op:'approve'}]}),/unknown ops\[0\]\.op "approve"/,'approval is not an operation');
  assert.match(bad({ops:['add a hero']}),/must be an object/);
});

test('the whole batch is refused when one op is wrong, so nothing half-applies',()=>{
  const error=bad({ops:[{op:'add',component_kind:'hero'},{op:'add',component_kind:'nope'}]});
  assert.match(error,/ops\[1\]/,'the error points at which one');
});

/* A model asked to restyle a component had to add a replacement and delete the original, because
   update only took copy. That throws away the block id and puts the person's words through a round
   trip for what is a change of layout. Found in evaluation run 4. */
test('update changes the layout as well as the words',()=>{
  const one=(op:Record<string,unknown>)=>parseOps({ops:[op]});
  const restyle=one({op:'update',block_id:'block-1',variant:'editorial-wide'});
  assert.ok(!('error' in restyle),JSON.stringify(restyle));
  assert.deepEqual((restyle as {ops:unknown[]}).ops[0],{op:'update',block_id:'block-1',fields:{},variant:'editorial-wide'});

  const both=one({op:'update',block_id:'block-1',variant:'stacked',fields:{title:'빛으로 완성하는 공간'}});
  assert.deepEqual((both as {ops:unknown[]}).ops[0],{op:'update',block_id:'block-1',fields:{title:'빛으로 완성하는 공간'},variant:'stacked'});

  // An update that would do nothing is a mistake worth naming rather than a silent no-op.
  const empty=one({op:'update',block_id:'block-1'}) as {error:string};
  assert.match(empty.error,/changes nothing/);
  assert.match(empty.error,/variant/,'and it says what the other key is for');

  // The kind decides which names are legal, and only the app knows the kind, so parsing keeps the
  // string and the check happens where the block is.
  const anything=one({op:'update',block_id:'block-1',variant:'not-a-real-variant'});
  assert.ok(!('error' in anything),'parsing does not guess the kind');
});

/* Adding a mobile frame took thirty-three turns and left a page called "Pointer lab", because the
   only page-making command an agent could reach was the palette's free-position sample, which it
   then had to empty out. Making a page is a thing the surface should be able to say. */
test('a page can be made and named without borrowing a sample',()=>{
  const one=(op:Record<string,unknown>)=>parseOps({ops:[op]});
  const made=one({op:'page',name:'Mobile',preset:'mobile'}) as {ops:unknown[]};
  assert.deepEqual(made.ops[0],{op:'page',name:'Mobile',preset:'mobile'});

  const plain=one({op:'page',name:'Assembly 2'}) as {ops:unknown[]};
  assert.deepEqual(plain.ops[0],{op:'page',name:'Assembly 2'},'a preset is optional');

  const id='11111111-1111-4111-8111-111111111111';
  const renamed=one({op:'page',page_id:id,name:'모바일'});
  assert.ok(!('error' in renamed),JSON.stringify(renamed));
  assert.deepEqual((renamed as {ops:unknown[]}).ops[0],{op:'page',name:'모바일',page_id:id});

  assert.match((one({op:'page',preset:'mobile'}) as {error:string}).error,/name is required/);
  assert.match((one({op:'page',name:'X',preset:'phone'}) as {error:string}).error,/unknown|preset/i);
  // Parsing only checks that an id is shaped like one; whether that page exists is the app's to
  // know, and it answers "no page <id>" rather than guessing here.
  assert.match((one({op:'page',name:'X',page_id:'has spaces'}) as {error:string}).error,/not an id/);
});

test('every op a batch can carry has a control a person could use',async()=>{
  const {opKinds,opControl}=await import('../src/agent/ops');
  for(const kind of opKinds){
    assert.ok(opControl[kind],`${kind} has no control`);
    const c=opControl[kind];
    assert.ok(c.kind==='not-yet'?c.why.length:c.name.length,`${kind}'s control has no name`);
  }
});

/* "Make a mobile page and put a hero on it" put the hero back on the page it started from, because
   the batch fixed its target before running. A person who makes a frame lands inside it. */
test('a batch that makes a page carries on inside it',()=>{
  const parsed=parseOps({ops:[
    {op:'page',name:'Mobile',preset:'mobile'},
    {op:'add',component_kind:'hero',variant:'stacked'},
  ]});
  assert.ok(!('error' in parsed),JSON.stringify(parsed));
  const ops=(parsed as {ops:{op:string}[]}).ops;
  assert.deepEqual(ops.map(o=>o.op),['page','add'],'both survive parsing in order');
  // The move itself is the app's: runOp makes the page and applyOps retargets. What parsing must
  // guarantee is that the two arrive together in one batch, so one undo takes both back.
  assert.equal(ops.length,2);
});

/* Asked to illustrate a hero, a model could see two files in a folder and none of the fifty
   photographs the app ships with — and even with a picture in mind, no operation could place one.
   A picture is neither copy nor layout, so update carries it under its own key. */
test('update carries a picture, by an id the list gives out',()=>{
  const one=(op:Record<string,unknown>)=>parseOps({ops:[op]});
  const sample=one({op:'update',block_id:'block-1',image:'sample:desk-lamp'}) as {ops:unknown[]};
  assert.deepEqual(sample.ops[0],{op:'update',block_id:'block-1',fields:{},image:'sample:desk-lamp'});

  const cleared=one({op:'update',block_id:'block-1',image:''}) as {ops:unknown[]};
  assert.deepEqual(cleared.ops[0],{op:'update',block_id:'block-1',fields:{},image:''},'"" clears the slot');

  const all=one({op:'update',block_id:'block-1',image:'sample:desk-lamp',variant:'stacked',fields:{title:'빛'}}) as {ops:unknown[]};
  assert.deepEqual(all.ops[0],{op:'update',block_id:'block-1',fields:{title:'빛'},variant:'stacked',image:'sample:desk-lamp'},
    'words, layout and picture in one operation');

  assert.match((one({op:'update',block_id:'block-1'}) as {error:string}).error,/image to change the picture/,
    'the empty update names all three things it could have carried');
});
