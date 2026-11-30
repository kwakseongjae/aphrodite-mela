import {esc} from '../html';
import {keyCaps} from './keys';

/**
 * One tooltip for every icon-only control (0.3-N4), in place of the browser's own title balloon. A control names itself with
 * `data-tip` (its name) and `data-keys` (its keys, one cap each, space-separated); a control that cannot be used says why with
 * `data-why`, which shows instead while it is disabled. The first one waits a moment; moving on to a neighbour shows the next
 * at once. Pressing hides it until the pointer leaves; a keyboard focus shows it at once. The side comes from the nearest
 * `data-tip-side` (top, right, bottom, left) and flips when there is no room.
 */
const FIRST=500,WARM=400,GAP=6,EDGE=8;
type Side='top'|'right'|'bottom'|'left';
let tip:HTMLElement|undefined,owner:HTMLElement|null=null,timer=0,lastHide=0,pressed:HTMLElement|null=null;

function off(el:HTMLElement){return el.matches(':disabled,[aria-disabled="true"]');}
function content(el:HTMLElement){
  const why=el.dataset.why;
  if(why&&off(el))return {html:`<span>${esc(why)}</span>`,why:true};
  return {html:`<span>${esc(el.dataset.tip??'')}</span>${el.dataset.keys?keyCaps(el.dataset.keys):''}`,why:false};
}
function place(el:HTMLElement,box:HTMLElement){
  const want=(el.closest<HTMLElement>('[data-tip-side]')?.dataset.tipSide??'bottom') as Side;
  const r=el.getBoundingClientRect(),w=box.offsetWidth,h=box.offsetHeight,W=innerWidth,H=innerHeight;
  const fits:Record<Side,boolean>={top:r.top-GAP-h>=EDGE,bottom:r.bottom+GAP+h<=H-EDGE,left:r.left-GAP-w>=EDGE,right:r.right+GAP+w<=W-EDGE};
  const flip:Record<Side,Side>={top:'bottom',bottom:'top',left:'right',right:'left'};
  const side=fits[want]||!fits[flip[want]]?want:flip[want];
  let x=side==='left'?r.left-GAP-w:side==='right'?r.right+GAP:r.left+r.width/2-w/2;
  let y=side==='top'?r.top-GAP-h:side==='bottom'?r.bottom+GAP:r.top+r.height/2-h/2;
  x=Math.min(Math.max(EDGE,x),W-w-EDGE);y=Math.min(Math.max(EDGE,y),H-h-EDGE);
  box.style.left=`${Math.round(x)}px`;box.style.top=`${Math.round(y)}px`;box.dataset.side=side;
}
function show(el:HTMLElement,now=false){
  if(!tip||pressed===el||el.getAttribute('aria-expanded')==='true'||!(el.dataset.tip||(el.dataset.why&&off(el))))return;
  clearTimeout(timer);
  const warm=Date.now()-lastHide<WARM;
  timer=window.setTimeout(()=>{
    if(!tip||!el.isConnected)return;
    const {html,why}=content(el);tip.innerHTML=html;tip.classList.toggle('is-why',why);
    tip.hidden=false;owner=el;place(el,tip);tip.classList.add('is-on');
  },now||warm?0:FIRST);
}
/** Hides the tooltip; a quiet hide (moving to a neighbour) keeps the next one warm. */
export function hideTip(){clearTimeout(timer);if(!tip)return;if(owner)lastHide=Date.now();owner=null;tip.classList.remove('is-on');tip.hidden=true;}
const tipped=(t:EventTarget|null)=>(t instanceof Element?t.closest<HTMLElement>('[data-tip],[data-why]'):null);

/** Installs the one tooltip on the document. Safe to call once at start. */
export function installTips(){
  if(tip)return;
  tip=document.createElement('div');tip.className='ui-tip';tip.id='ui-tip';tip.setAttribute('role','tooltip');tip.hidden=true;document.body.append(tip);
  document.addEventListener('pointerover',e=>{const el=tipped(e.target);if(!el||el===owner)return;if(owner)hideTip();show(el);});
  document.addEventListener('pointerout',e=>{const el=tipped(e.target);if(!el||el.contains(e.relatedTarget as Node|null))return;if(pressed===el)pressed=null;if(owner===el||!owner)hideTip();});
  document.addEventListener('pointerdown',e=>{pressed=tipped(e.target);hideTip();},true);
  document.addEventListener('focusin',e=>{const el=tipped(e.target);if(el&&el.matches(':focus-visible'))show(el,true);});
  document.addEventListener('focusout',()=>hideTip());
  window.addEventListener('keydown',e=>{if(e.key==='Escape'||e.key==='Enter'||e.key===' '||!owner?.matches(':focus'))hideTip();},true);
  new MutationObserver(()=>{if(owner&&!owner.isConnected)hideTip();}).observe(document.body,{childList:true,subtree:true});
  window.addEventListener('resize',()=>hideTip());
  document.addEventListener('scroll',()=>hideTip(),true);
}
