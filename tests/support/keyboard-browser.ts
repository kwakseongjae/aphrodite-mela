import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {chromium,type Browser,type BrowserContext,type LaunchOptions,type Page} from 'playwright-core';

export type CloseTimeouts={
  unrouteMs?:number;
  contextCloseMs?:number;
  browserCloseMs?:number;
  exitMs?:number;
  killMs?:number;
};

type BoundedResult<T>={state:'done';value:T}|{state:'rejected';error:unknown}|{state:'timeout'};
async function bounded<T>(task:Promise<T>,ms:number):Promise<BoundedResult<T>>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([
      task.then(value=>({state:'done' as const,value}),error=>({state:'rejected' as const,error})),
      new Promise<BoundedResult<T>>(resolve=>{timer=setTimeout(()=>resolve({state:'timeout'}),ms);}),
    ]);
  }finally{clearTimeout(timer);}
}

export async function readBrowserPid(browser:Browser,timeoutMs=3_000){
  let sessionTask:ReturnType<Browser['newBrowserCDPSession']>;
  try{sessionTask=browser.newBrowserCDPSession();}catch{
    process.stderr.write('[keyboard-browser] could not read browser pid (newBrowserCDPSession threw)\n');
    return undefined;
  }
  const session=await bounded(sessionTask,timeoutMs);
  if(session.state!=='done'){
    sessionTask.then(cdp=>cdp.detach().catch(()=>{}),()=>{});
    process.stderr.write(`[keyboard-browser] could not read browser pid (newBrowserCDPSession ${session.state})\n`);
    return undefined;
  }
  const cdp=session.value;
  try{
    const info=await bounded(cdp.send('SystemInfo.getProcessInfo'),timeoutMs);
    if(info.state!=='done'){
      process.stderr.write(`[keyboard-browser] could not read browser pid (SystemInfo.getProcessInfo ${info.state})\n`);
      return undefined;
    }
    const pid=info.value.processInfo.find(p=>p.type==='browser')?.id;
    if(pid===undefined||!Number.isInteger(pid)||pid<=1){
      process.stderr.write('[keyboard-browser] could not read browser pid (missing valid browser pid)\n');
      return undefined;
    }
    return pid;
  }finally{await bounded(cdp.detach(),Math.min(timeoutMs,1000));}
}

function processAlive(pid:number){
  try{process.kill(pid,0);return true;}catch(error){return (error as NodeJS.ErrnoException).code==='EPERM';}
}

async function waitForProcessExit(pid:number,ms:number){
  const deadline=Date.now()+ms;
  while(processAlive(pid)){
    const remaining=deadline-Date.now();
    if(remaining<=0)return false;
    await new Promise<void>(resolve=>setTimeout(resolve,Math.min(50,remaining)));
  }
  return true;
}

/** Playwright's default headless launch (its chrome-headless-shell) runs multi-process;
 * single-process flags apply only when CHROME_BIN itself names a headless-shell binary. */
export function browserLaunchArgs(executablePath:string|undefined){
  return executablePath?.includes('headless-shell')?['--single-process','--no-zygote','--disable-gpu']:[];
}

export function killBrowserProcess(pid:number|undefined){
  if(pid===undefined||!Number.isInteger(pid)||pid<=1)return false;
  try{process.kill(-pid,'SIGKILL');return true;}
  catch(error){return (error as NodeJS.ErrnoException).code==='ESRCH';}
}

export function releaseBrowserTransport(browser:Browser){
  const conn=(browser as unknown as {_connection?:{close?:()=>void;toImpl?:(obj:unknown)=>{
    _connection?:{_transport?:{_pipeRead?:{destroy?:()=>void};_pipeWrite?:{destroy?:()=>void};close?:()=>void}};
    options?:{browserProcess?:{process?:{stdio?:Array<{destroy?:()=>void;unref?:()=>void}|null>;unref?:()=>void}}};
  }}})._connection;
  let impl:ReturnType<NonNullable<NonNullable<typeof conn>['toImpl']>>|undefined;
  let released=false;
  const run=(fn:(() => unknown)|undefined)=>{
    if(typeof fn!=='function')return;
    try{fn();released=true;}catch{}
  };
  try{impl=conn?.toImpl?.(browser);}catch{}
  const transport=impl?._connection?._transport;
  run(transport?._pipeRead?.destroy?.bind(transport._pipeRead));
  run(transport?._pipeWrite?.destroy?.bind(transport._pipeWrite));
  run(transport?.close?.bind(transport));
  const proc=impl?.options?.browserProcess?.process;
  for(const stream of proc?.stdio??[]){
    run(stream?.destroy?.bind(stream));
    run(stream?.unref?.bind(stream));
  }
  run(proc?.unref?.bind(proc));
  if(!released)try{conn?.close?.();}catch{}
  if(!released){
    process.stderr.write('[keyboard-browser] could not release browser transport (no Playwright transport handle found)\n');
  }
  return released;
}

/** The working editor bundled in memory, with the test-only doors below: for keyboardBrowser, and for a test that opens it in a browser of its own. */
export async function editorBundle(){
  const main=await readFile('src/main.ts','utf8');
  const fixture=`
    // A card selection can still move the camera after the arrival timer, in a layout frame.
    async function waitForCardNudge(){
      while(nudgeTimer||pendingNudgeFrames)await new Promise(requestAnimationFrame);
    }
    /* The person has the conversation open, as on a board an agent has worked on. */
    const unfold=()=>{chatAsked=true;render();if(!readCamera(store,project.id))fitAll();};
    Object.assign(window,{scene:{
      board:(name)=>{markWelcomed();closeModal();openProject(name?newBoard(name):project);unfold();},
      welcome:()=>welcomeModal(),
      /* A board made of sections, saved and opened: what older boards hold. */
      sample:()=>{markWelcomed();closeModal();const sample=sampleProject(uiLanguage);screen='home';try{saveLibrary(()=>upsertProject(library,sample,undefined,workspaces.activeId));}catch{}openProject(sample);unfold();},
      sheet:()=>showFatal('test diagnostic'),
      request:()=>window.aphroditeAgent.run('connect',{},'keyboard-test'),
      palette:()=>commandsModal(),
      toast:(m)=>notice(m??'The board was changed.'),
      mark:()=>{setAllowed([ANYONE]);refreshConnection();},
      connections:()=>agentConnectModal(),
      titleEdit:(title)=>{const block=currentPage(project).blocks[0];return window.aphroditeAgent.run('edit',
        {blockId:block.id,field:'title',text:title??block.title,reason:'Set the block title',base_revision:agentRevision(project)},'claude-code');},
      wrote:()=>bumpConnect('claude-code'),
      /* What Home's connected mark says now, read without leaving the board. */
      homeMark:()=>{const t=document.createElement('template');t.innerHTML=marksHtml(true);const q=s=>t.content.querySelector(s);return {allowed:q('[data-connect-who]')?.textContent,count:q('[data-connect-writes]')?.textContent,logo:q('[data-connect-mark] img')?.getAttribute('src')??null};},
      page:()=>openPageView(project.activePageId),
      disk:(data=null)=>{window.__TAURI_INTERNALS__={invoke:async cmd=>{
        if(cmd==='workspace_read')return {revision:0,path:'/old',data};
        if(cmd==='workspace_write')return new Promise((yes,no)=>{window.finishWrite=yes;window.failWrite=no;});
        throw Error(cmd);
      }};attachDiskQueue(0);},
      reloadDisk:()=>reloadFromDiskNow(),
      edit:()=>{project.name='Queued';persist(true,personHere({isTrusted:true}));},
      refuse:()=>{project.reference='x'.repeat(20_000_000);persist(true,personHere({isTrusted:true}));},
      home:()=>{screen='home';render();},
      /* A dialog of one of showModal's sizes, as full as a dialog can be. */
      dialog:(size)=>{showModal('A dialog','What it is for.','<p>'+'words '.repeat(4000)+'</p>',size);},
      close:()=>closeModal(),
      /* What the app says in passing, a line each; the last with a way to a board, which stays. */
      notices:(lines)=>{lines.forEach((line,i)=>notice(line,i===lines.length-1?{board:project.id}:{}));},
      /* Names as long as they come, longer than any way in lets them be: what a screen does with one. */
      named:(board,page)=>{project.name=board;project.pages.forEach((p,i)=>{p.name=page+' '+i;});library={...library,entries:library.entries.map(e=>e.project.id===project.id?{...e,project:{...e.project,name:board}}:e)};render();if(pageView)openPageView(pageView.page);},
      link:(href)=>{void followOpenLink(readOpenLink(href));},
      /* Boards made at once, each of the pages given: Home, opened on them. */
      manyBoards:(boards)=>{closeModal();markWelcomed();library={version:1,entries:[]};boards.forEach((pages,b)=>{const p=newBoard('Board '+b);p.id='many-'+b;p.pages=pages.map((x,i)=>({id:'many-'+b+'-'+i,name:x.name,kind:'html',html:x.html,blocks:[]}));p.activePageId=p.pages[0].id;ensureSpace(p);library=upsertProject(library,p);});screen='home';render();},
      saveHome:()=>saveLibrary(library,true,personHere({isTrusted:true})),
      redraw:()=>render(),
      waitForCardNudge,
      /* The board after the card has moved it, fitted between the panel and the card: every page can be pressed. */
      settle:async()=>{await waitForCardNudge();fitAll();},
      dispatchBoard:async(home)=>{markWelcomed();openProject(initialProject());unfold();selectBlock(currentPage(project).blocks[0].id);
        if(home){screen='home';render();}setAllowed(['astra']);refreshConnection();
        await waitForCardNudge();return {blockId:selected,pageId:project.activePageId,revision:agentRevision(project)};},
      resetDoor:(names=[],home=false,fresh=false)=>{askState=null;lease=null;closeModal();setAllowed(names);refreshConnection();
        if(fresh){markWelcomed();const base=initialProject();base.id=project.id;openProject(base);const first=currentPage(project).blocks[0];if(first)selectBlock(first.id);}
        if(home){if(screen!=='home'){screen='home';render();}}else if(screen!=='editor'){openProject(project);const first=currentPage(project).blocks[0];if(first)selectBlock(first.id);}
        return {blockId:selected,pageId:project.activePageId,projectId:project.id,revision:agentRevision(project)};},
      palettePersonOnly:()=>commandTable(paletteContext()).filter(c=>personOnlyRow(c.action)).map(c=>({id:c.id,action:c.action,query:c.en})),
      onePage:()=>{project.pages=[currentPage(project)];render();},
      item:(kind,html='<p>Page</p>')=>{
        const p=currentPage(project);
        p.kind=kind;p.blocks=[];
        if(kind==='html')p.html=html;
        else p.media={src:'media:'+'a'.repeat(64),width:32,height:24,mime:'image/png'};
        Object.assign(project.space.frames[p.id],{x:0,y:0,height:456});render();
      },
      freePages:(names)=>{closePops();project.pages=names.map((name,i)=>({id:'free-'+i,name,kind:'html',html:'<p>'+name+'</p>',blocks:[]}));project.activePageId='free-0';selected='';
        delete project.space;ensureSpace(project);names.forEach((_,i)=>Object.assign(project.space.frames['free-'+i],{x:i*1500,y:0,height:900}));render();fitAll();},
      fillPages:()=>{while(project.pages.length<MAX_PAGES)project.pages.push({id:uid(),name:'Full',blocks:[]});ensureSpace(project);render();},
      watchFileWrites:()=>{const put=frameHost.put.bind(frameHost);let writes=0;
        frameHost.put=(...args)=>{writes++;return put(...args);};window.scene.fileWrites=()=>writes;},
      storeLock:(id,on)=>setViewOnly(store,id,on),
      boardJson:()=>JSON.stringify(project,null,2),
      entry:()=>library.entries.find(e=>e.project.id===project.id),
      choice:()=>choiceStatus(project),
      shown:()=>JSON.stringify(shownPrints(project,project.pages.map(p=>p.id))),
      /* A control a screen would draw, in front of everything: the person's press on it is a real one. */
      control:(data)=>{document.querySelector('#test-control')?.remove();const b=document.createElement('button');b.id='test-control';b.textContent='Press';Object.assign(b.dataset,data);b.style.cssText='position:fixed;left:0;top:0;z-index:99999;width:80px;height:40px';app.append(b);},
      age:(days)=>{library={...library,entries:library.entries.map(e=>{const back=d=>new Date(Date.parse(d)-days*86400000).toISOString();const p=JSON.parse(JSON.stringify(e.project));p.ledger?.changes.forEach(c=>{c.at=back(c.at);});return {...e,project:p,countFrom:e.countFrom&&back(e.countFrom)};})};},
      sweep:()=>sweepOneOffs(),
      /* The person's save that finds no room left for any page kept with a choice but the open board's. */
      noRoom:()=>{const was=library,next=makeRoom(was,{limit:1,unit:'bytes'},project.id),d=personHere({isTrusted:true});saveLibrary(next,true,d);sayLetGo(letGo(was,next));},
      /* One edit under a row of the table, through commit as every edit goes. */
      attempt:(row,agent)=>{const d=agent?agentDispatch('claude-code','mcp',{reason:'Try.'}):personHere({isTrusted:true});try{commit(()=>{project.brief+='!';},d,row);return d.outcome?.code??'done';}catch(error){return d.outcome?.code??String(error.message);}},
      open:()=>JSON.parse(JSON.stringify(project)),
      /* A control's action asked for past every gate before it, by the person or an agent. */
      act:(data,agent)=>{const b=document.createElement('button');Object.assign(b.dataset,data);return action(b,agent?agentDispatch('claude-code','mcp',{reason:'Try.'}):personHere({isTrusted:true}),true);},
      /* An agent's own small change: a section page to type on and two html pages. */
      seed:()=>{commit(()=>{project.pages=[{id:'s',name:'S',blocks:[{...makeBlock('cta'),id:'b1'}]},{id:'h1',name:'H',kind:'html',html:'<p>h</p>',blocks:[]},{id:'h2',name:'H2',kind:'html',html:'<p>h</p>',blocks:[]}];project.activePageId='s';delete project.starter;delete project.space;},agentDispatch('claude-code','loopback',{reason:'Seed.'}),'edit.apply',{source:'agent:apply'});return app.dataset.saved;},
      threePages:()=>{while(project.pages.length<3)project.pages.push({id:'more'+project.pages.length,name:'M',kind:'html',html:'<p>m</p>',blocks:[]});},
      /* A board whose thirty days as a one-off are over. */
      later:(id)=>{library={...library,entries:library.entries.map(e=>e.project.id===id?{...e,kind:'oneoff',countFrom:'2020-01-01T00:00:00.000Z'}:e)};},
      /* The person's edit that makes the open board this much longer; whether it was saved. */
      grow:(n)=>{commit(()=>{project.pages[2].html='<p>'+'d'.repeat(n)+'</p>';},personHere({isTrusted:true}),'edit.text');return app.dataset.saved;},
      keepAs:(kind)=>decideKind(project.id,kind,personHere({isTrusted:true})),
      /* The person has let go of the screen, without the wait. */
      idle:()=>{lease=null;},
      /* A batch with a file waits here until the test lets it go. */
      holdFiles:()=>{let go;const wait=new Promise(r=>{go=r;});frameHost.importFile=async()=>{window.scene.waiting=true;await wait;return {sha:'c'.repeat(64),mime:'image/png',bytes:1};};frameHost.mediaUrl=async()=>'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';window.scene.letGo=()=>go();},
      chosen:()=>choiceStatus(project)==='chosen',
      /* No screen draws the choice yet: a control the person can press, over the pages as they are now, to hold the rules behind it. */
      chooseControl:()=>{document.querySelector('#test-choose')?.remove();const b=document.createElement('button');b.id='test-choose';b.dataset.action='choice-make';b.dataset.board=project.id;b.dataset.page=project.activePageId;b.dataset.shown=JSON.stringify(shownPrints(project,project.pages.map(p=>p.id)));b.textContent='Choose';b.style.cssText='position:fixed;left:0;bottom:0;z-index:9999';document.body.append(b);},
      /* 0.3-N4: the card comes with a selection. */
      placeUnderCard:(id,open=false)=>{
        const r=boardSection(id).querySelector('.board-item').getBoundingClientRect(),card=app.querySelector('.ui-frame-card').getBoundingClientRect();
        const x=card.left+(open?-30:60),y=card.top+70;
        camera={...camera,x:camera.x+x-r.left-45,y:camera.y+y-r.top-40};applyCamera();
        return {x,y};
      },
      pick:()=>selectBlock(currentPage(project).blocks[0].id),
      view:(v)=>{showView(v);render();},
      localLib:()=>localLibrary,
      drift:(name)=>{project.name=name;},
    }});
  `;
  return build({stdin:{contents:"import './ui/tokens.css';import './ui/components.css';import {personOnlyRow} from './agent/commands.mjs';import {personAt as personHere} from './agent/dispatch';import {makeBlock} from './model';import {sampleProject} from '../tests/support/sample-board';\n"+main+fixture,resolveDir:resolve('src'),loader:'ts'},bundle:true,write:false,outfile:'editor.js',format:'iife',
    define:{__APP_VERSION__:'"test"',__BOARD_SCHEME__:'"aphrodite"','process.env.NODE_ENV':'"production"'},
    external:['/assets/*','/fonts/*','/brand/*'],plugins:[{name:'raw-text',setup(build){
      build.onLoad({filter:/.*/},async args=>args.suffix==='?raw'?{contents:await readFile(args.path,'utf8'),loader:'text'}:undefined);
    }}]});
}

/** Every request of a context answered from the bundle: the editor at /, its script and its sheet beside it. */
export function serveEditor(ctx:BrowserContext,output:Awaited<ReturnType<typeof editorBundle>>){
  return ctx.route('**/*',route=>{
    const url=new URL(route.request().url()),file=output.outputFiles.find(f=>f.path.endsWith(url.pathname));
    if(file&&url.pathname!=='/')return route.fulfill({body:file.text,contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript'});
    if(url.pathname==='/')return route.fulfill({body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/editor.css"><div id="app"></div><div id="modal-root"></div><div id="toast" class="ui-toast-stack"></div><script src="/editor.js"></script>',contentType:'text/html'});
    return route.fulfill({status:404,body:''});
  });
}

/** Boot the working editor in a real browser. Everything is served from memory, including the few
 * test-only doors for arranging a sheet, a toast or an agent lease between native key events. */
export async function keyboardBrowser(launch:Pick<LaunchOptions,'args'|'ignoreDefaultArgs'>={}){
  const output=await editorBundle();
  const executablePath=process.env.CHROME_BIN;
  // Full "Chrome for Testing" build presence indicates Playwright browsers are installed; default headless launch runs Playwright's headless shell multi-process.
  const hasPlaywrightFullBuild=existsSync(chromium.executablePath());
  const args=browserLaunchArgs(executablePath);
  const browser=await chromium.launch({executablePath,channel:executablePath||hasPlaywrightFullBuild?undefined:'chrome',
    ignoreDefaultArgs:launch.ignoreDefaultArgs,args:[...args,...(launch.args??[])]});
  const pid=await readBrowserPid(browser);
  let closing:Promise<void>|undefined;
  const close=(timeout:number|CloseTimeouts=3_000,exitTimeoutMs=20_000)=>{
    const opts=typeof timeout==='number'?{}:timeout;
    const fallback=typeof timeout==='number'?timeout:3_000;
    const unrouteMs=opts.unrouteMs??fallback;
    const contextCloseMs=opts.contextCloseMs??fallback;
    const browserCloseMs=opts.browserCloseMs??fallback;
    const exitMs=opts.exitMs??exitTimeoutMs;
    const killMs=opts.killMs??fallback;
    closing??=(async()=>{
      const hung:string[]=[];
      const noteHung=(step:string)=>{if(!hung.includes(step))hung.push(step);};
      for(const context of browser.contexts()){
        if((await bounded(context.unrouteAll({behavior:'ignoreErrors'}),unrouteMs)).state==='timeout')noteHung('context.unrouteAll');
        if((await bounded(context.close(),contextCloseMs)).state==='timeout')noteHung('context.close');
      }
      const closeTask=browser.close();
      const closed=await bounded(closeTask,browserCloseMs);
      let needsKill=browser.isConnected();
      if(closed.state==='timeout'&&!needsKill){
        const exited=pid!==undefined&&Number.isInteger(pid)&&pid>1
          ?await waitForProcessExit(pid,exitMs)
          :(await bounded(closeTask,exitMs)).state!=='timeout';
        if(!exited)needsKill=true;
      }
      if(needsKill){
        noteHung('browser.close');
        const step=hung.join(', ');
        process.stderr.write(`[keyboard-browser] teardown hung at ${step}; killing chromium pid=${pid??'unknown'}\n`);
        const waitDisconnect=()=>new Promise<void>(resolve=>browser.once('disconnected',()=>resolve()));
        const killed=killBrowserProcess(pid);
        if(killed&&browser.isConnected())await bounded(waitDisconnect(),killMs);
        const kill=(browser as unknown as {_channel?:{killForTests?:()=>Promise<unknown>}})._channel?.killForTests;
        let driverKilled=false;
        if((browser.isConnected()||!killed)&&kill){
          driverKilled=(await bounded(kill(),killMs)).state==='done';
        }
        if(browser.isConnected())await bounded(waitDisconnect(),killMs);
        if(killed&&!browser.isConnected()&&pid!==undefined&&Number.isInteger(pid)&&pid>1){
          await waitForProcessExit(pid,Math.min(killMs,1000));
        }
        if(browser.isConnected()){
          releaseBrowserTransport(browser);
          throw new Error(`keyboardBrowser close left Chromium connected after ${step} (pid=${pid??'unknown'})`);
        }
        if(!killed&&!driverKilled){
          releaseBrowserTransport(browser);
          throw new Error(`keyboardBrowser close could not kill Chromium after ${step} (pid=${pid??'unknown'})`);
        }
      }else if(hung.length>0){
        process.stderr.write(`[keyboard-browser] teardown hung at ${hung.join(', ')}; browser closed\n`);
      }
    })();
    return closing;
  };
  // CPU_RATE=6 runs a browser test as a machine six times slower would: what falls then falls by its speed.
  const rate=Number(process.env.CPU_RATE)||1,slowed=async(p:Page)=>{if(rate>1)await (await p.context().newCDPSession(p)).send('Emulation.setCPUThrottlingRate',{rate});return p;};
  try{
    const serve=async(ctx:BrowserContext)=>{await serveEditor(ctx,output);if(rate>1)ctx.on('page',p=>{void slowed(p).catch(()=>{});});};
    const openPage=async(timeoutMs=3_000)=>{
      const ctx=await browser.newContext();
      try{
        await serve(ctx);
        const isolatedPage=await slowed(await ctx.newPage());
        return {page:isolatedPage,close:async()=>{
          await bounded(ctx.unrouteAll({behavior:'ignoreErrors'}),timeoutMs);
          await bounded(ctx.close(),timeoutMs);
        }};
      }catch(error){await bounded(ctx.close(),timeoutMs);throw error;}
    };
    const context=await browser.newContext();
    const page=await slowed(await context.newPage());
    await serve(context);
    return {page,browser,openPage,close};
  }catch(error){await close();throw error;}
}
