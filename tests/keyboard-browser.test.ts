import assert from 'node:assert/strict';
import {test} from 'node:test';
import {keyboardBrowser} from './support/keyboard-browser';

async function browserPid(browser:Awaited<ReturnType<typeof keyboardBrowser>>['browser']){
  const cdp=await browser.newBrowserCDPSession();
  try{
    const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
    return processInfo.find(p=>p.type==='browser')?.id;
  }finally{await cdp.detach().catch(()=>{});}
}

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

async function within(task:Promise<unknown>,ms:number){
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([
      task.then(()=>'done'),
      new Promise<string>(resolve=>{timer=setTimeout(()=>resolve('hung'),ms);timer.unref?.();}),
    ]);
  }finally{clearTimeout(timer);}
}

test('keyboardBrowser teardown finishes within its bound via browser.close when context.close hangs',async()=>{
  const rig=await keyboardBrowser();
  const pid=await browserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  try{
    rig.page.context().close=()=>new Promise(()=>{});
    const outcome=await within(rig.close(300),2000);
    assert.equal(outcome,'done','teardown hung when context.close did not answer');
    assert.equal(rig.browser.isConnected(),false);
    assert.equal(await waitForProcessExit(pid,2000),true,`Chromium pid ${pid} stayed alive`);
  }finally{
    if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
  }
});

test('keyboardBrowser teardown kills Chromium by process group when browser.close hangs',async()=>{
  const rig=await keyboardBrowser();
  const pid=await browserPid(rig.browser);
  assert.ok(pid&&pid>1,'Chromium reports its browser pid');
  try{
    disableDriverKill(rig.browser);
    rig.browser.close=()=>new Promise(()=>{});
    const outcome=await within(rig.close(300),2000);
    assert.equal(outcome,'done','teardown hung when browser.close did not answer');
    assert.equal(rig.browser.isConnected(),false);
    assert.equal(await waitForProcessExit(pid,2000),true,`Chromium pid ${pid} stayed alive`);
  }finally{
    if(pid>1&&processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{}
  }
});
