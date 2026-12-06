import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {keyboardBrowser,killBrowserProcess,readBrowserPid} from './support/keyboard-browser';

function processAlive(pid:number){
  try{process.kill(pid,0);return true;}catch(error){return (error as NodeJS.ErrnoException).code==='EPERM';}
}

async function waitForProcessExit(pid:number,ms=2000){
  const deadline=Date.now()+ms;
  while(processAlive(pid)){
    if(Date.now()>=deadline)return false;
    await new Promise<void>(resolve=>{const timer=setTimeout(resolve,20);timer.unref?.();});
  }
  return true;
}

function disableDriverKill(browser:Awaited<ReturnType<typeof keyboardBrowser>>['browser']){
  const raw=browser as unknown as {_channel?:Record<PropertyKey,unknown>};
  if(!raw._channel)return;
  const channel=raw._channel;
  raw._channel=new Proxy(channel,{get(target,prop){
    if(prop==='killForTests')return undefined;
    const value=Reflect.get(target,prop,target);
    return typeof value==='function'?value.bind(target):value;
  }});
}

async function captureStderr(fn:()=>Promise<void>){
  const chunks:string[]=[];
  const original=process.stderr.write.bind(process.stderr);
  process.stderr.write=((chunk:string|Uint8Array)=>{
    chunks.push(typeof chunk==='string'?chunk:Buffer.from(chunk).toString('utf8'));
    return true;
  }) as typeof process.stderr.write;
  try{await fn();}finally{process.stderr.write=original;}
  return chunks.join('').split('\n').filter(Boolean);
}

async function within(task:Promise<unknown>,ms:number){
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([
      task.then(()=>'done'),
      new Promise<string>(resolve=>{timer=setTimeout(()=>resolve('hung'),ms);timer.unref?.();}),
    ]);
  }finally{clearTimeout(timer);}
}

test('keyboardBrowser teardown finishes within its bound when context.close hangs',async()=>{
  const rig=await keyboardBrowser();
  const pid=await readBrowserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  try{
    rig.page.context().close=()=>new Promise(()=>{});
    let outcome='';
    const stderr=await captureStderr(async()=>{outcome=await within(rig.close(300),2000);});
    assert.equal(outcome,'done','teardown hung when context.close did not answer');
    if(stderr.length>0){
      assert.equal(stderr.length,1,`expected at most one stderr line, got ${JSON.stringify(stderr)}`);
      assert.match(stderr[0],/context\.close.*browser\.close/);
      assert.ok(stderr[0].includes(String(pid)),`expected stderr to name pid ${pid}: ${stderr[0]}`);
    }
    assert.equal(rig.browser.isConnected(),false);
    assert.equal(await waitForProcessExit(pid,2000),true,`Chromium pid ${pid} stayed alive`);
  }finally{
    if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
  }
});

test('keyboardBrowser teardown kills Chromium by process group when browser.close hangs and logs once to stderr',async()=>{
  const rig=await keyboardBrowser();
  const pid=await readBrowserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  try{
    disableDriverKill(rig.browser);
    rig.browser.close=()=>new Promise(()=>{});
    let outcome='';
    const stderr=await captureStderr(async()=>{outcome=await within(rig.close(300),2000);});
    assert.equal(outcome,'done','teardown hung when browser.close did not answer');
    assert.equal(stderr.length,1,`expected one stderr line on kill, got ${JSON.stringify(stderr)}`);
    assert.match(stderr[0],/browser\.close/);
    assert.ok(stderr[0].includes(String(pid)),`expected stderr to name pid ${pid}: ${stderr[0]}`);
    assert.equal(rig.browser.isConnected(),false);
    assert.equal(await waitForProcessExit(pid,2000),true,`Chromium pid ${pid} stayed alive`);
  }finally{
    if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
  }
});

test('keyboardBrowser teardown throws when Chromium stays connected after close hangs',async()=>{
  const rig=await keyboardBrowser();
  const pid=await readBrowserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  const realKill=process.kill;
  try{
    disableDriverKill(rig.browser);
    rig.browser.close=()=>new Promise(()=>{});
    process.kill=(()=>{throw Object.assign(new Error('ESRCH'),{code:'ESRCH'});}) as typeof process.kill;
    let error:unknown;
    const stderr=await captureStderr(async()=>{
      try{await rig.close(300);}catch(caught){error=caught;}
    });
    assert.ok(error instanceof Error,`expected close() to throw when browser stays connected, got ${String(error)}`);
    assert.match(error.message,/connected/i);
    assert.equal(stderr.length,1,`expected one stderr line on kill, got ${JSON.stringify(stderr)}`);
    assert.match(stderr[0],/browser\.close/);
    assert.ok(stderr[0].includes(String(pid)),`expected stderr to name pid ${pid}: ${stderr[0]}`);
  }finally{
    process.kill=realKill;
    if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
    await waitForProcessExit(pid,2000);
  }
});

test('killBrowserProcess ignores pid <= 1 and never falls back to killing a single pid',()=>{
  const calls:[number,string|number|undefined][]=[];
  const realKill=process.kill;
  process.kill=((target:number,signal?:string|number)=>{
    calls.push([target,signal]);
    throw Object.assign(new Error('ESRCH'),{code:'ESRCH'});
  }) as typeof process.kill;
  try{
    for(const bad of [undefined,0,1,-5,Number.NaN,1.5])killBrowserProcess(bad);
    assert.deepEqual(calls,[],'pid <= 1 or non-integer must never call process.kill');
    killBrowserProcess(424242);
    assert.deepEqual(calls,[[-424242,'SIGKILL']],'only process-group SIGKILL may run, with no single-pid fallback');
  }finally{process.kill=realKill;}
});

test('keyboardBrowser teardown skips killing when browser.close rejects after disconnect',async()=>{
  const rig=await keyboardBrowser();
  const pid=await readBrowserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  const realClose=rig.browser.close.bind(rig.browser);
  const realIsConnected=rig.browser.isConnected.bind(rig.browser);
  const realKill=process.kill;
  const killCalls:[number,string|number|undefined][]=[];
  try{
    rig.browser.close=()=>Promise.reject(new Error('Target closed'));
    rig.browser.isConnected=()=>false;
    process.kill=((target:number,signal?:string|number)=>{
      killCalls.push([target,signal]);
      throw Object.assign(new Error('ESRCH'),{code:'ESRCH'});
    }) as typeof process.kill;
    const stderr=await captureStderr(async()=>{await rig.close(300);});
    assert.deepEqual(killCalls,[],'a rejected browser.close on a disconnected browser must not kill');
    assert.deepEqual(stderr,[],'a rejected browser.close on a disconnected browser must not log a kill');
  }finally{
    process.kill=realKill;
    rig.browser.close=realClose;
    rig.browser.isConnected=realIsConnected;
    await within(realClose().catch(()=>{}),1000);
    if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
    await waitForProcessExit(pid,2000);
  }
});

test('readBrowserPid bounds newBrowserCDPSession and SystemInfo.getProcessInfo and reports failures once on stderr',async()=>{
  let detached=false;
  const cases=[
    {
      name:'newBrowserCDPSession hangs',
      browser:{newBrowserCDPSession:()=>new Promise(()=>{})},
    },
    {
      name:'SystemInfo.getProcessInfo hangs',
      browser:{
        newBrowserCDPSession:async()=>({
          send:()=>new Promise(()=>{}),
          detach:async()=>{detached=true;},
        }),
      },
    },
    {
      name:'newBrowserCDPSession rejects',
      browser:{newBrowserCDPSession:async()=>{throw new Error('cdp refused');}},
    },
  ];
  for(const item of cases){
    let result:number|undefined=-1;
    let outcome='';
    const stderr=await captureStderr(async()=>{
      outcome=await within(readBrowserPid(item.browser as never,100).then(pid=>{result=pid;}),600);
    });
    assert.equal(outcome,'done',`readBrowserPid hung when ${item.name}`);
    assert.equal(result,undefined,`readBrowserPid should return undefined when ${item.name}`);
    assert.equal(stderr.length,1,`expected one stderr line when ${item.name}, got ${JSON.stringify(stderr)}`);
  }
  assert.equal(detached,true,'cdp session is detached after SystemInfo.getProcessInfo times out');
});

test('a bound awaited when nothing else is alive still resolves and clears its timer on settle',()=>{
  const root=fileURLToPath(new URL('..',import.meta.url));
  const run=(code:string)=>spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',code],
    {cwd:root,encoding:'utf8',timeout:10_000});

  const timedOut=run(
    "import {readBrowserPid} from './tests/support/keyboard-browser.ts';"+
    "const pid=await readBrowserPid({newBrowserCDPSession:()=>new Promise(()=>{})},80);"+
    "console.log('PID:'+String(pid));"
  );
  assert.equal(timedOut.status,0,`expected exit 0, got status=${timedOut.status} signal=${timedOut.signal} stderr=${timedOut.stderr}`);
  assert.equal(timedOut.stdout.trim(),'PID:undefined');
  assert.match(timedOut.stderr,/newBrowserCDPSession timeout/);

  const settled=run(
    "import {readBrowserPid} from './tests/support/keyboard-browser.ts';"+
    "const pid=await readBrowserPid({newBrowserCDPSession:async()=>({send:async()=>({processInfo:[{type:'browser',id:424242}]}),detach:async()=>{}})},60_000);"+
    "console.log('PID:'+String(pid));"
  );
  assert.equal(settled.status,0,`expected prompt exit 0, got status=${settled.status} signal=${settled.signal} stderr=${settled.stderr}`);
  assert.equal(settled.stdout.trim(),'PID:424242');
  assert.equal(settled.stderr,'');
});
