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

async function within(task:Promise<unknown>,ms:number){
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([
      task.then(()=>'done'),
      new Promise<string>(resolve=>{timer=setTimeout(()=>resolve('hung'),ms);timer.unref?.();}),
    ]);
  }finally{clearTimeout(timer);}
}

for(const stuck of ['browser.close','context.close'] as const){
  test(`keyboardBrowser teardown finishes within its bound and kills Chromium when ${stuck} hangs`,async()=>{
    const rig=await keyboardBrowser();
    const pid=await browserPid(rig.browser);
    assert.ok(pid,'Chromium reports its browser pid');
    try{
      if(stuck==='browser.close')rig.browser.close=()=>new Promise(()=>{});
      else rig.page.context().close=()=>new Promise(()=>{});
      const close=(rig as {close?:(ms?:number)=>Promise<void>}).close;
      const outcome=await within(close?close(300):rig.browser.close(),2000);
      assert.equal(outcome,'done',`teardown hung when ${stuck} did not answer`);
      assert.equal(rig.browser.isConnected(),false);
      assert.equal(processAlive(pid),false,`Chromium pid ${pid} stayed alive`);
    }finally{
      if(processAlive(pid))try{process.kill(-pid,'SIGKILL');}catch{try{process.kill(pid,'SIGKILL');}catch{}}
    }
  });
}
