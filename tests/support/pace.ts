import type {Page} from 'playwright-core';

/* A test that waits a number of milliseconds, or allows one, passes or fails by the machine it is on. These wait for the state itself,
   and measure what a machine takes against a known piece of work on that same machine. */

/** What the screen was asked for is drawn, and every movement that ends has ended. */
export const atRest=(page:Page)=>page.evaluate(async()=>{
  for(let again=true;again;){
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const moving=document.getAnimations().filter(a=>a.playState==='running'&&Number.isFinite(Number(a.effect?.getComputedTiming().endTime)));
    await Promise.all(moving.map(a=>a.finished.catch(()=>{})));again=moving.length>0;
  }
});
/** The best of a few runs: what else the machine is doing slows some of them, and never speeds one. */
export function best(run:()=>void,times=5):number{let least=Infinity;for(let i=0;i<times;i++){const at=performance.now();run();least=Math.min(least,performance.now()-at);}return least;}
/** How long this page takes, now, for a page's worth of selectors asked of a page's worth of elements: the kind of work Home does to read a page, in milliseconds. */
export const knownWork=(page:Page)=>page.evaluate(()=>{
  const doc=new DOMParser().parseFromString('<div><p><span>word</span></p></div>'.repeat(2000),'text/html');let least=Infinity;
  for(let run=0;run<5;run++){const at=performance.now();for(let i=0;i<60;i++)doc.querySelectorAll(`body div:not(.z${run}-${i}) p:nth-child(odd) span`);least=Math.min(least,performance.now()-at);}
  return least;
});
