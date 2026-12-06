import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {chromium,type LaunchOptions} from 'playwright-core';

/** Boot the working editor in a real browser. Everything is served from memory, including the few
 * test-only doors for arranging a sheet, a toast or an agent lease between native key events. */
export async function keyboardBrowser(launch:Pick<LaunchOptions,'args'|'ignoreDefaultArgs'>={}){
  const main=await readFile('src/main.ts','utf8');
  const fixture=`
    // A card selection can still move the camera after the arrival timer, in a layout frame.
    async function waitForCardNudge(){
      while(nudgeTimer||pendingNudgeFrames)await new Promise(requestAnimationFrame);
    }
    Object.assign(window,{scene:{
      board:(name)=>{markWelcomed();endTour();closeModal();openProject(name?newBoard(name):project);},
      welcome:()=>welcomeModal(),
      sheet:()=>showFatal('test diagnostic'),
      request:()=>window.aphroditeAgent.run('connect',{},'keyboard-test'),
      palette:()=>commandsModal(),
      toast:(m)=>notice(m??'The board was changed.'),
      mark:()=>{setAllowed([ANYONE]);refreshConnection();},
      connections:()=>agentConnectModal(),
      titleEdit:(title)=>{const block=currentPage(project).blocks[0];return window.aphroditeAgent.run('edit',
        {blockId:block.id,field:'title',text:title??block.title,reason:'Set the block title',base_revision:agentRevision(project)},'claude-code');},
      wrote:()=>bumpConnect('claude-code'),
      page:()=>openPageView(project.activePageId),
      disk:(data=null)=>{window.__TAURI_INTERNALS__={invoke:async cmd=>{
        if(cmd==='workspace_read')return {revision:0,path:'/old',data};
        if(cmd==='workspace_write')return new Promise((yes,no)=>{window.finishWrite=yes;window.failWrite=no;});
        throw Error(cmd);
      }};attachDiskQueue(0);},
      reloadDisk:()=>reloadFromDiskNow(),
      edit:()=>{project.name='Queued';persist();},
      refuse:()=>{project.reference='x'.repeat(20_000_000);persist();},
      home:()=>{screen='home';render();},
      saveHome:()=>saveLibrary(library),
      redraw:()=>render(),
      waitForCardNudge,
      dispatchBoard:async(home)=>{markWelcomed();endTour();openProject(initialProject());selectBlock(currentPage(project).blocks[0].id);
        if(home){screen='home';render();}setAllowed(['astra']);refreshConnection();
        await waitForCardNudge();return {blockId:selected,pageId:project.activePageId,revision:agentRevision(project)};},
      resetDoor:(names=[],home=false,fresh=false)=>{askState=null;lease=null;closeModal();setAllowed(names);refreshConnection();
        if(fresh){markWelcomed();endTour();const base=initialProject();base.id=project.id;openProject(base);const first=currentPage(project).blocks[0];if(first)selectBlock(first.id);}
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
      fillPages:()=>{while(project.pages.length<MAX_PAGES)project.pages.push({id:uid(),name:'Full',blocks:[]});ensureSpace(project);render();},
      shelf:()=>showModal('Shelf','','<section>'+shelfHtml()+'</section>'),
      watchFileWrites:()=>{const put=frameHost.put.bind(frameHost);let writes=0;
        frameHost.put=(...args)=>{writes++;return put(...args);};window.scene.fileWrites=()=>writes;},
      storeLock:(id,on)=>setViewOnly(store,id,on),
      boardJson:()=>JSON.stringify(project,null,2),
      approved:()=>isApproved(project),
      /* 0.3-N4: the card comes with a selection; the component search is in the panel's 자료 view. */
      placeUnderCard:(id,open=false)=>{
        const r=boardSection(id).querySelector('.board-item').getBoundingClientRect(),card=app.querySelector('.ui-frame-card').getBoundingClientRect();
        const x=card.left+(open?-30:60),y=card.top+70;
        camera={...camera,x:camera.x+x-r.left-45,y:camera.y+y-r.top-40};applyCamera();
        return {x,y};
      },
      pick:()=>selectBlock(currentPage(project).blocks[0].id),
      search:()=>{tab='components';showView('assets');render();},
      view:(v)=>{showView(v);render();},
    }});
  `;
  const output=await build({stdin:{contents:"import './ui/tokens.css';import './ui/components.css';\n"+main+fixture,resolveDir:resolve('src'),loader:'ts'},bundle:true,write:false,outfile:'editor.js',format:'iife',
    define:{__APP_VERSION__:'"test"',__BOARD_SCHEME__:'"aphrodite"','process.env.NODE_ENV':'"production"'},
    external:['/assets/*','/fonts/*','/brand/*'],plugins:[{name:'raw-text',setup(build){
      build.onLoad({filter:/.*/},async args=>args.suffix==='?raw'?{contents:await readFile(args.path,'utf8'),loader:'text'}:undefined);
    }}]});
  const executablePath=process.env.CHROME_BIN;
  const bundled=existsSync(chromium.executablePath());
  const args=bundled||executablePath?.includes('headless-shell')?['--single-process','--no-zygote','--disable-gpu']:[];
  const browser=await chromium.launch({executablePath,channel:executablePath||bundled?undefined:'chrome',
    ignoreDefaultArgs:launch.ignoreDefaultArgs,args:[...args,...(launch.args??[])]});
  try{
    const context=await browser.newContext();
    const page=await context.newPage();
    await page.context().route('**/*',route=>{
      const url=new URL(route.request().url()),file=output.outputFiles.find(f=>f.path.endsWith(url.pathname));
      if(file&&url.pathname!=='/')return route.fulfill({body:file.text,contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript'});
      if(url.pathname==='/')return route.fulfill({body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/editor.css"><div id="app"></div><div id="modal-root"></div><div id="toast" class="ui-toast-stack"></div><script src="/editor.js"></script>',contentType:'text/html'});
      return route.fulfill({status:404,body:''});
    });
    return {page,browser};
  }catch(error){await browser.close();throw error;}
}
