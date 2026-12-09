import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {browserLaunchArgs,keyboardBrowser,killBrowserProcess,readBrowserPid} from './support/keyboard-browser';

function processAlive(pid:number){
  try{process.kill(pid,0);return true;}catch(error){return (error as NodeJS.ErrnoException).code==='EPERM';}
}

async function waitForProcessExit(pid:number,ms=2000){
  const deadline=Date.now()+ms;
  while(processAlive(pid)){
    if(Date.now()>=deadline)return false;
    await new Promise<void>(resolve=>setTimeout(resolve,20));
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
      new Promise<string>(resolve=>{timer=setTimeout(()=>resolve('hung'),ms);}),
    ]);
  }finally{clearTimeout(timer);}
}

test('keyboardBrowser normal close writes nothing to stderr and exits Chromium',async()=>{
  const rig=await keyboardBrowser();
  const pid=await readBrowserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  try{
    let outcome='';
    const stderr=await captureStderr(async()=>{outcome=await within(rig.close(),25_000);});
    assert.equal(outcome,'done','normal teardown did not finish within its bound');
    assert.deepEqual(stderr,[],'normal close must write nothing to stderr');
    assert.equal(rig.browser.isConnected(),false);
    assert.equal(await waitForProcessExit(pid,2000),true,`Chromium pid ${pid} stayed alive`);
  }finally{
    if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
  }
});

test('keyboardBrowser teardown waits for a slow close after disconnect without logging or killing',async()=>{
  const rig=await keyboardBrowser();
  const pid=await readBrowserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  const realClose=rig.browser.close.bind(rig.browser);
  const realIsConnected=rig.browser.isConnected.bind(rig.browser);
  const realKill=process.kill;
  const sigkills:[number,string|number|undefined][]=[];
  let exitTimer:ReturnType<typeof setTimeout>|undefined;
  let settleTimer:ReturnType<typeof setTimeout>|undefined;
  let connected=true;
  try{
    rig.browser.isConnected=()=>connected;
    rig.browser.close=()=>new Promise<void>(resolve=>{
      connected=false;
      exitTimer=setTimeout(()=>{
        rig.browser.isConnected=realIsConnected;
        realClose().catch(()=>{}).finally(()=>{settleTimer=setTimeout(resolve,150);});
      },700);
    });
    process.kill=((target:number,signal?:string|number)=>{
      if(signal!==0)sigkills.push([target,signal]);
      return realKill(target,signal as never);
    }) as typeof process.kill;
    let outcome='';
    const stderr=await captureStderr(async()=>{outcome=await within(rig.close({browserCloseMs:500}),25_000);});
    assert.equal(outcome,'done','slow teardown did not finish within its bound');
    assert.deepEqual(sigkills,[],'a slow close after disconnect must not send SIGKILL');
    assert.deepEqual(stderr,[],'a slow close after disconnect must write nothing to stderr');
    assert.equal(realIsConnected(),false);
    assert.equal(await waitForProcessExit(pid,2000),true,`Chromium pid ${pid} stayed alive`);
  }finally{
    clearTimeout(exitTimer);
    clearTimeout(settleTimer);
    process.kill=realKill;
    rig.browser.close=realClose;
    rig.browser.isConnected=realIsConnected;
    await within(realClose().catch(()=>{}),1000);
    if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
    await waitForProcessExit(pid,2000);
  }
});

test('keyboardBrowser teardown logs once and kills when a disconnected browser stays alive past the exit bound',async()=>{
  const rig=await keyboardBrowser();
  const pid=await readBrowserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  const realClose=rig.browser.close.bind(rig.browser);
  const realIsConnected=rig.browser.isConnected.bind(rig.browser);
  try{
    disableDriverKill(rig.browser);
    rig.browser.isConnected=()=>false;
    rig.browser.close=()=>new Promise(()=>{});
    let outcome='';
    // Make the fallback exit wait exceed the 25 s outer bound so ignoring exitMs or awaiting exit while connected fails.
    const stderr=await captureStderr(async()=>{outcome=await within(rig.close({browserCloseMs:300,exitMs:250},600_000),25_000);});
    assert.equal(outcome,'done','teardown hung when a disconnected process stayed alive past the exit bound');
    assert.equal(stderr.length,1,`expected one stderr line on late kill, got ${JSON.stringify(stderr)}`);
    assert.match(stderr[0],/browser\.close/);
    assert.match(stderr[0],/killing chromium/);
    assert.ok(stderr[0].includes(String(pid)),`expected stderr to name pid ${pid}: ${stderr[0]}`);
    assert.equal(await waitForProcessExit(pid,2000),true,`Chromium pid ${pid} stayed alive`);
  }finally{
    rig.browser.close=realClose;
    rig.browser.isConnected=realIsConnected;
    if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
    await waitForProcessExit(pid,2000);
  }
});

for(const step of ['context.unrouteAll','context.close'] as const){
  test(`keyboardBrowser teardown reports ${step} hang once on stderr even when browser.close succeeds`,async()=>{
    const rig=await keyboardBrowser();
    const pid=await readBrowserPid(rig.browser);
    assert.ok(pid&&pid>1,'Chromium reports its browser pid');
    const realClose=rig.browser.close.bind(rig.browser);
    const realKill=process.kill;
    const sigkills:[number,string|number|undefined][]=[];
    let closeTimer:ReturnType<typeof setTimeout>|undefined;
    try{
      if(step==='context.unrouteAll')rig.page.context().unrouteAll=()=>new Promise(()=>{});
      else rig.page.context().close=()=>new Promise(()=>{});
      rig.browser.close=()=>new Promise<void>((resolve,reject)=>{
        closeTimer=setTimeout(()=>{realClose().then(resolve,reject);},800);
      });
      process.kill=((target:number,signal?:string|number)=>{
        if(signal!==0)sigkills.push([target,signal]);
        return realKill(target,signal as never);
      }) as typeof process.kill;
      let outcome='';
      const stderr=await captureStderr(async()=>{outcome=await within(rig.close(step==='context.unrouteAll'?{unrouteMs:300,browserCloseMs:10_000}:{contextCloseMs:300,browserCloseMs:10_000}),25_000);});
      assert.equal(outcome,'done',`teardown hung when ${step} did not answer`);
      assert.deepEqual(sigkills,[],`hanging ${step} must not send SIGKILL when browser.close finishes`);
      assert.equal(stderr.length,1,`expected one stderr line naming ${step}, got ${JSON.stringify(stderr)}`);
      assert.ok(stderr[0].includes(step),`expected stderr to name ${step}: ${stderr[0]}`);
      assert.doesNotMatch(stderr[0],/killing chromium/,`unexpected kill message when browser closed cleanly: ${stderr[0]}`);
      assert.equal(rig.browser.isConnected(),false);
      assert.equal(await waitForProcessExit(pid,2000),true,`Chromium pid ${pid} stayed alive`);
    }finally{
      clearTimeout(closeTimer);
      process.kill=realKill;
      rig.browser.close=realClose;
      await within(realClose().catch(()=>{}),1000);
      if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
    }
  });
}

test('keyboardBrowser teardown kills Chromium by process group when browser.close hangs and logs once to stderr',async()=>{
  const rig=await keyboardBrowser();
  const pid=await readBrowserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  try{
    disableDriverKill(rig.browser);
    rig.browser.close=()=>new Promise(()=>{});
    let outcome='';
    const stderr=await captureStderr(async()=>{outcome=await within(rig.close({browserCloseMs:300},600_000),25_000);});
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
      try{await rig.close({browserCloseMs:300,killMs:300});}catch(caught){error=caught;}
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
    const stderr=await captureStderr(async()=>{await rig.close();});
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

test('a test file fails by name and exits when pid is unknown, driver kill is missing, and close hangs',async()=>{
  const root=fileURLToPath(new URL('..',import.meta.url));
  const dir=mkdtempSync(join(tmpdir(),'kb-lc-'));
  const file=join(dir,'repro.test.ts');
  const pwUrl=pathToFileURL(join(root,'node_modules/playwright-core/index.mjs')).href;
  const kbUrl=pathToFileURL(join(root,'tests/support/keyboard-browser.ts')).href;
  writeFileSync(file,`
    import assert from 'node:assert/strict';
    import {after,before,test} from 'node:test';
    import {chromium} from ${JSON.stringify(pwUrl)};
    import {keyboardBrowser} from ${JSON.stringify(kbUrl)};
    const realLaunch=chromium.launch.bind(chromium);
    chromium.launch=async(...args)=>{
      const browser=await realLaunch(...args);
      const impl=(browser as any)._connection?.toImpl?.(browser);
      console.log('CHROMIUM_PID='+String(impl?.options?.browserProcess?.process?.pid??''));
      browser.newBrowserCDPSession=()=>Promise.reject(new Error('cdp unavailable'));
      const raw=browser as any;
      if(raw._channel){
        const ch=raw._channel;
        raw._channel=new Proxy(ch,{get(target,prop){
          if(prop==='killForTests')return undefined;
          const v=Reflect.get(target,prop,target);
          return typeof v==='function'?v.bind(target):v;
        }});
      }
      browser.close=()=>new Promise(()=>{});
      return browser;
    };
    let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
    before(async()=>{rig=await keyboardBrowser();});
    after(async()=>{await rig?.close({browserCloseMs:200,killMs:200});});
    test('body passes before hanging teardown',()=>{assert.ok(rig.page);});
  `);
  let pid:number|undefined;
  const env={...process.env};
  delete env.NODE_TEST_CONTEXT;
  try{
    const result=spawnSync(process.execPath,['--import','tsx','--test',file],
      {cwd:root,env,encoding:'utf8',timeout:30_000});
    const combined=result.stdout+'\n'+result.stderr;
    const match=combined.match(/CHROMIUM_PID=(\d+)/);
    pid=match?Number(match[1]):undefined;
    assert.equal(result.error,undefined,`child runner hung until spawnSync error: ${result.error?.message}`);
    assert.equal(result.signal,null,`child runner was killed by ${result.signal}`);
    assert.notEqual(result.status,0,'child runner must exit non-zero on teardown failure');
    assert.match(combined,/keyboardBrowser close left Chromium connected after browser\.close \(pid=unknown\)/);
    assert.match(combined,/teardown hung at browser\.close; killing chromium pid=unknown/);
    if(pid&&pid>1)assert.equal(await waitForProcessExit(pid,2000),true,`Chromium pid ${pid} stayed alive`);
  }finally{
    if(pid&&pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
    try{unlinkSync(file);}catch{}
    try{rmdirSync(dir);}catch{}
  }
});

test('a bound awaited when nothing else is alive still resolves and clears its timer on settle',()=>{
  const root=fileURLToPath(new URL('..',import.meta.url));
  const code=
    "import {readBrowserPid} from './tests/support/keyboard-browser.ts';"+
    "const timedOut=await readBrowserPid({newBrowserCDPSession:()=>new Promise(()=>{})},80);"+
    "const settled=await readBrowserPid({newBrowserCDPSession:async()=>({send:async()=>({processInfo:[{type:'browser',id:424242}]}),detach:async()=>{}})},120_000);"+
    "console.log(String(timedOut)+','+String(settled));";
  const result=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',code],
    {cwd:root,encoding:'utf8',timeout:30_000});
  assert.equal(result.status,0,`expected prompt exit 0, got status=${result.status} signal=${result.signal} stderr=${result.stderr}`);
  assert.equal(result.stdout.trim(),'undefined,424242');
  const lines=result.stderr.split('\n').filter(Boolean);
  assert.equal(lines.length,1,`expected one stderr line, got ${JSON.stringify(lines)}`);
  assert.match(lines[0],/newBrowserCDPSession timeout/);
});

test('browserLaunchArgs returns single-process flags only when passed a headless-shell path, leaving the default Playwright headless shell multi-process and ignoring CHROME_BIN',()=>{
  assert.deepEqual(browserLaunchArgs(undefined),[]);
  assert.deepEqual(browserLaunchArgs('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),[]);
  assert.deepEqual(browserLaunchArgs('/tmp/chrome-headless-shell/chrome-headless-shell'),['--single-process','--no-zygote','--disable-gpu']);
  const previous=process.env.CHROME_BIN;
  process.env.CHROME_BIN='/tmp/chrome-headless-shell/chrome-headless-shell';
  try{
    assert.deepEqual(browserLaunchArgs(undefined),[]);
  }finally{
    if(previous===undefined)delete process.env.CHROME_BIN;
    else process.env.CHROME_BIN=previous;
  }
});

test('keyboardBrowser runs the default Playwright headless shell (or Chrome channel) with a separate renderer process unless CHROME_BIN names a headless-shell',async(t)=>{
  if(process.env.CHROME_BIN?.includes('headless-shell')){
    t.skip('CHROME_BIN names a headless-shell binary, which opts into --single-process');
    return;
  }
  const rig=await keyboardBrowser();
  try{
    await rig.page.goto('http://localhost/');
    const cdp=await rig.browser.newBrowserCDPSession();
    try{
      const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
      const browser=processInfo.find(p=>p.type==='browser');
      const renderer=processInfo.find(p=>p.type==='renderer');
      assert.ok(browser&&browser.id>1,'Chromium reports its browser pid');
      assert.ok(renderer&&renderer.id>1,'Chromium reports a renderer pid');
      assert.notEqual(renderer.id,browser.id,'renderer must run in its own process, not --single-process');
    }finally{await cdp.detach();}
  }finally{await rig.close();}
});

test('keyboardBrowser teardown releases transport and throws when pid is unknown, browser is disconnected, driver kill is missing, and close hangs',async()=>{
  const root=fileURLToPath(new URL('..',import.meta.url));
  const dir=mkdtempSync(join(tmpdir(),'kb-disc-'));
  const file=join(dir,'repro.test.ts');
  const pwUrl=pathToFileURL(join(root,'node_modules/playwright-core/index.mjs')).href;
  const kbUrl=pathToFileURL(join(root,'tests/support/keyboard-browser.ts')).href;
  writeFileSync(file,`
    import assert from 'node:assert/strict';
    import {after,before,test} from 'node:test';
    import {chromium} from ${JSON.stringify(pwUrl)};
    import {keyboardBrowser} from ${JSON.stringify(kbUrl)};
    const realLaunch=chromium.launch.bind(chromium);
    chromium.launch=async(...args)=>{
      const browser=await realLaunch(...args);
      const impl=(browser as any)._connection?.toImpl?.(browser);
      console.log('CHROMIUM_PID='+String(impl?.options?.browserProcess?.process?.pid??''));
      browser.newBrowserCDPSession=()=>Promise.reject(new Error('cdp unavailable'));
      const raw=browser as any;
      if(raw._channel){
        const ch=raw._channel;
        raw._channel=new Proxy(ch,{get(target,prop){
          if(prop==='killForTests')return undefined;
          const v=Reflect.get(target,prop,target);
          return typeof v==='function'?v.bind(target):v;
        }});
      }
      browser.isConnected=()=>false;
      browser.close=()=>new Promise(()=>{});
      return browser;
    };
    let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
    before(async()=>{rig=await keyboardBrowser();});
    after(async()=>{await rig?.close({browserCloseMs:200,exitMs:150},600_000);});
    test('body passes before disconnected hanging teardown',()=>{assert.ok(rig.page);});
  `);
  let pid:number|undefined;
  const env={...process.env};
  delete env.NODE_TEST_CONTEXT;
  try{
    const result=spawnSync(process.execPath,['--import','tsx','--test',file],
      {cwd:root,env,encoding:'utf8',timeout:30_000});
    const combined=result.stdout+'\n'+result.stderr;
    const match=combined.match(/CHROMIUM_PID=(\d+)/);
    pid=match?Number(match[1]):undefined;
    assert.equal(result.error,undefined,`child runner hung until spawnSync error: ${result.error?.message}`);
    assert.equal(result.signal,null,`child runner was killed by ${result.signal}`);
    assert.notEqual(result.status,0,'child runner must exit non-zero when nothing could be killed');
    assert.match(combined,/teardown hung at browser\.close; killing chromium pid=unknown/);
    assert.match(combined,/keyboardBrowser close could not kill Chromium after browser\.close \(pid=unknown\)/);
  }finally{
    if(pid&&pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
    try{unlinkSync(file);}catch{}
    try{rmdirSync(dir);}catch{}
  }
});

test('releaseBrowserTransport catches toImpl failures and writes one stderr line when no transport could be released',async()=>{
  const mod=await import('./support/keyboard-browser') as Record<string,unknown>;
  assert.equal(typeof mod.releaseBrowserTransport,'function','keyboard-browser exports releaseBrowserTransport');
  const releaseBrowserTransport=mod.releaseBrowserTransport as (browser:never)=>boolean;
  let closed=0;
  const noTransportCases=[
    {name:'missing _connection',browser:{}},
    {name:'missing toImpl with conn.close',browser:{_connection:{close:()=>{closed++;}}}},
    {name:'throwing toImpl with conn.close',browser:{_connection:{toImpl:()=>{throw new Error('toImpl boom');},close:()=>{closed++;}}}},
    {name:'toImpl returns empty impl',browser:{_connection:{toImpl:()=>({})}}},
  ];
  for(const item of noTransportCases){
    let released:boolean|undefined;
    const stderr=await captureStderr(async()=>{
      released=releaseBrowserTransport(item.browser as never);
    });
    assert.equal(released,false,`expected released=false for ${item.name}`);
    assert.equal(stderr.length,1,`expected one stderr line for ${item.name}, got ${JSON.stringify(stderr)}`);
    assert.match(stderr[0],/could not release browser transport/i);
  }
  assert.equal(closed,2,'conn.close still runs as fallback when toImpl is absent or throws');

  let destroyed=0;
  const working={_connection:{toImpl:()=>({_connection:{_transport:{_pipeRead:{destroy:()=>{destroyed++;}}}}})}};
  let released:boolean|undefined;
  const stderr=await captureStderr(async()=>{
    released=releaseBrowserTransport(working as never);
  });
  assert.equal(released,true);
  assert.equal(destroyed,1);
  assert.deepEqual(stderr,[],'releasing a transport must write nothing to stderr');
});

test('keyboardBrowser openPage serves the editor in an isolated context so fake clocks never touch the shared page',async()=>{
  const rig=await keyboardBrowser();
  try{
    const openPage=(rig as unknown as {openPage?:()=>Promise<{page:typeof rig.page;close:()=>Promise<void>}>}).openPage;
    assert.equal(typeof openPage,'function','keyboardBrowser exposes openPage');
    await rig.page.goto('http://localhost/');
    const isolated=await openPage!();
    try{
      assert.notEqual(isolated.page.context(),rig.page.context());
      await isolated.page.clock.install({time:new Date('2035-01-01T00:00:00Z')});
      await isolated.page.goto('http://localhost/');
      assert.equal(await isolated.page.evaluate(()=>new Date().getUTCFullYear()),2035);
      assert.equal(await isolated.page.evaluate(()=>typeof (window as unknown as {scene?:unknown}).scene),'object');
    }finally{await isolated.close();}
    await rig.page.goto('http://localhost/');
    assert.notEqual(await rig.page.evaluate(()=>new Date().getUTCFullYear()),2035,'shared context keeps its real clock');
  }finally{await rig.close();}
});

test('killBrowserProcess treats ESRCH as already exited and teardown does not throw when pid exits between wait and kill',async()=>{
  const realKill=process.kill;
  try{
    process.kill=(()=>{throw Object.assign(new Error('ESRCH'),{code:'ESRCH'});}) as typeof process.kill;
    assert.equal(killBrowserProcess(424242),true,'ESRCH means the process is already gone');
    process.kill=(()=>{throw Object.assign(new Error('EPERM'),{code:'EPERM'});}) as typeof process.kill;
    assert.equal(killBrowserProcess(424242),false,'EPERM means the process could not be killed');
  }finally{process.kill=realKill;}

  const rig=await keyboardBrowser();
  const pid=await readBrowserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  const realClose=rig.browser.close.bind(rig.browser);
  const realIsConnected=rig.browser.isConnected.bind(rig.browser);
  let exitedBetweenWaitAndKill=false;
  try{
    disableDriverKill(rig.browser);
    rig.browser.isConnected=()=>false;
    rig.browser.close=()=>new Promise(()=>{});
    process.kill=((target:number,signal?:string|number)=>{
      if(signal===0){
        if(exitedBetweenWaitAndKill)throw Object.assign(new Error('ESRCH'),{code:'ESRCH'});
        return true;
      }
      if(target===-pid&&signal==='SIGKILL'){
        exitedBetweenWaitAndKill=true;
        throw Object.assign(new Error('ESRCH'),{code:'ESRCH'});
      }
      return realKill(target,signal as never);
    }) as typeof process.kill;
    let outcome='';
    const stderr=await captureStderr(async()=>{outcome=await within(rig.close({browserCloseMs:100,exitMs:100},600_000),25_000);});
    assert.equal(exitedBetweenWaitAndKill,true,'teardown attempted SIGKILL after exit wait');
    assert.equal(outcome,'done','teardown must succeed when the process exited before SIGKILL');
    assert.equal(stderr.length,1,`expected one stderr line, got ${JSON.stringify(stderr)}`);
    assert.match(stderr[0],/killing chromium/);
  }finally{
    process.kill=realKill;
    rig.browser.close=realClose;
    rig.browser.isConnected=realIsConnected;
    await within(realClose().catch(()=>{}),1000);
    if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
    await waitForProcessExit(pid,2000);
  }
});
