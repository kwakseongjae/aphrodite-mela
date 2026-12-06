/**
 * One popover for every menu of the frame (0.3-N4): a trigger carries `data-pop="<id>"` (and `data-pop-side`: bottom by
 * default, right on the rail, top above the request bar); what the menu holds comes from the function registered for that id,
 * and its rows are ordinary `ui-menu-item` controls with their `data-action`, so pressing one runs through the same
 * dispatcher as any button. It opens under (or beside) its trigger and stays in the window; it closes on a row, on Escape,
 * on a press outside it, when the window changes size and when the board scrolls; Escape and a row give the focus back to
 * the trigger. Opened from the keyboard, the first row takes the focus and the arrows move it. A row with `data-sub`
 * opens its own menu to the side.
 */
import {pressOrigin} from './press';

type Side='top'|'right'|'bottom'|'left';
type Open={selector:string;id:string;box:HTMLElement;trigger:HTMLElement;level:number};
const menus=new Map<string,()=>string>();
let layer:HTMLElement|undefined,open:Open[]=[],hydrate:(el:HTMLElement)=>void=()=>{},changed:()=>void=()=>{};

/** What the menu with this id holds, drawn each time it opens. */
export function registerPop(id:string,items:()=>string){menus.set(id,items);}
export function openPops(){return open.map(p=>p.id);}

function rows(box:HTMLElement){return [...box.querySelectorAll<HTMLElement>('.ui-menu-item,[role=menuitem]')].filter(el=>!el.matches(':disabled,[aria-disabled="true"]'));}
function place(box:HTMLElement,trigger:HTMLElement,side:Side){
  const r=trigger.getBoundingClientRect(),w=box.offsetWidth,h=box.offsetHeight,W=innerWidth,H=innerHeight,mark=box.dataset.popMenu==='connection',gap=mark?4:6,edge=mark?4:8;
  const flipped:Side=side==='bottom'&&r.bottom+gap+h>H-edge&&r.top-gap-h>=edge?'top':side==='top'&&r.top-gap-h<edge?'bottom':side==='right'&&r.right+gap+w>W-edge?'left':side;
  let x=flipped==='right'?r.right+gap:flipped==='left'?r.left-gap-w:r.left;
  let y=flipped==='bottom'?r.bottom+gap:flipped==='top'?r.top-gap-h:r.top;
  if((flipped==='bottom'||flipped==='top')&&(mark||x+w>W-edge))x=r.right-w;
  x=Math.min(Math.max(edge,x),W-w-edge);y=Math.min(Math.max(edge,y),H-h-edge);
  box.style.left=`${Math.round(x)}px`;box.style.top=`${Math.round(y)}px`;box.dataset.side=flipped;
}
/** Closes the menus from this level up; the focus goes back to the trigger of the lowest one closed when asked. */
export function closePops(level=0,focusBack=false){
  const closing=open.filter(p=>p.level>=level);if(!closing.length)return;
  open=open.filter(p=>p.level<level);
  const trigger=(p:Open)=>p.trigger.isConnected?p.trigger:document.querySelector<HTMLElement>(p.selector);
  for(const p of closing){p.box.remove();trigger(p)?.setAttribute('aria-expanded','false');}
  if(focusBack)trigger(closing[0])?.focus({preventScroll:true});
  changed();
}
export function dismissMenus(){
  closePops(0,!!document.activeElement?.closest('.ui-pop'));
  const openMenus=document.querySelectorAll<HTMLDetailsElement>('details[open]:is(.menu-select,.folio-ws,.folio-more,.folio-lang,.folio-theme,.folio-help,.top-lang)');
  for(const menu of openMenus){
    const inside=menu.contains(document.activeElement);
    menu.open=false;
    if(inside)menu.querySelector('summary')?.focus({preventScroll:true});
  }
}
export function openPop(trigger:HTMLElement,byKey=false,level=0){
  if(document.querySelector('#modal-root .modal,.fatal-scrim'))return;
  if(trigger.matches(':disabled,[aria-disabled="true"]')||trigger.closest('[inert]'))return;
  const id=trigger.dataset.pop??trigger.dataset.sub??'',items=menus.get(id);if(!items||!layer)return;
  closePops(level);
  const box=document.createElement('div');
  box.className=id==='connection'?'ui-pop ui-popover notice-pop is-placed':'ui-menu ui-pop';box.setAttribute('role','menu');box.dataset.popMenu=id;box.tabIndex=-1;
  const label=trigger.dataset.popLabel??trigger.getAttribute('aria-label');
  if(label)box.setAttribute('aria-label',label);
  box.innerHTML=items();
  if(trigger.dataset.targetBoard)for(const row of box.querySelectorAll<HTMLElement>('[data-action],[data-sub]')){
    const {targetBoard,targetPage,targetItem}=trigger.dataset;
    Object.assign(row.dataset,{targetBoard,targetPage,targetItem});
  }
  layer.append(box);hydrate(box);
  for(const row of box.querySelectorAll<HTMLElement>('.ui-menu-item,[role=menuitem]'))row.tabIndex=-1;
  const side=(level?'right':trigger.dataset.popSide??'bottom') as Side;
  place(box,trigger,side);
  trigger.setAttribute('aria-expanded','true');
  const region=trigger.closest('.page-view,.ui-frame-panel,.ui-rail,.ui-cluster,.ui-frame-card');
  const scope=region?'.'+CSS.escape(region.classList[0])+' ':'';
  const selector=scope+`[data-${level?'sub':'pop'}="${CSS.escape(id)}"]`+[...trigger.classList].map(cls=>'.'+CSS.escape(cls)).join('');
  open.push({id,box,trigger,level,selector});
  // Told once it shows, and again once its fade has ended, so what points at a row (the tour) finds it visible.
  box.addEventListener('transitionend',()=>changed(),{once:true});
  requestAnimationFrame(()=>{box.classList.add('is-open');changed();});
  if(byKey)rows(box)[0]?.focus({preventScroll:true});
}
function move(box:HTMLElement,by:number|'first'|'last'){
  const list=rows(box);if(!list.length)return;
  const at=list.indexOf(document.activeElement as HTMLElement);
  const next=by==='first'?0:by==='last'?list.length-1:(at+by+list.length)%list.length;
  list[next].focus({preventScroll:true});
}

/** Installs the popover layer and its listeners; `hydrateIcons` draws the icons a menu's rows carry, `onChange` hears a menu open or close. */
export function installPops(hydrateIcons:(el:HTMLElement)=>void,onChange:()=>void=()=>{}){
  if(layer)return;hydrate=hydrateIcons;changed=onChange;
  // First in the body: what opened on top of a menu later (a tour card, a dialog) takes Escape before it.
  layer=document.createElement('div');layer.className='ui-pop-layer';document.body.prepend(layer);
  // A trigger opens its menu (a second press closes it); detail 0 is a click made by a key, which focuses the first row.
  document.addEventListener('click',e=>{
    const t=(e.target as Element).closest?.<HTMLElement>('[data-pop],.ui-pop [data-sub]');
    if(t){e.preventDefault();if(!pressOrigin(e).isTrusted||t.matches(':disabled,[aria-disabled="true"]'))return;const level=t.closest('.ui-pop')?open.find(p=>p.box===t.closest('.ui-pop'))!.level+1:0;
      if(t.getAttribute('aria-expanded')==='true')closePops(level,level===0);else openPop(t,e.detail===0,level);return;}
    // Read from the path the press took: a row a choice redraws in place (the theme rows) is gone from the menu by now.
    const path=e.composedPath().filter((el):el is HTMLElement=>el instanceof HTMLElement);
    const row=path.find(el=>el.matches('.ui-menu-item,[role=menuitem]'));
    if(!row||!path.some(el=>el.classList.contains('ui-pop'))||row.matches(':disabled,[aria-disabled="true"]'))return;
    // A group marked to stay (a choice the menu shows, like the theme) keeps the menu open to show the new mark.
    if(path.some(el=>el.hasAttribute('data-pop-stay')))return;
    closePops(0,!document.querySelector('#modal-root .modal,.fatal-scrim'));
  });
  document.addEventListener('pointerdown',e=>{const t=e.target as Element;if(open.length&&!t.closest?.('.ui-pop')&&!t.closest?.('[data-pop]'))closePops(0);},true);
  document.addEventListener('keydown',e=>{
    if(!e.isTrusted||e.isComposing||e.repeat)return;
    const box=(document.activeElement as Element|null)?.closest?.<HTMLElement>('.ui-pop');if(!box)return;
    const here=open.find(p=>p.box===box);if(!here)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();move(box,e.key==='ArrowDown'?1:-1);}
    else if(e.key==='Home'||e.key==='End'){e.preventDefault();move(box,e.key==='Home'?'first':'last');}
    else if(e.key==='ArrowRight'){const sub=(document.activeElement as HTMLElement).closest<HTMLElement>('[data-sub]');if(sub){e.preventDefault();openPop(sub,true,here.level+1);}}
    else if(e.key==='ArrowLeft'&&here.level>0){e.preventDefault();closePops(here.level,true);}
  });
  window.addEventListener('resize',()=>closePops(0,true));
  document.addEventListener('scroll',e=>{
    const scroller=e.target;
    if(scroller===document||scroller instanceof Element&&(scroller.id==='canvas-scroll'||open.some(p=>scroller.contains(p.trigger))))
      closePops(0,true);
  },true);
}
/** Escape on an open menu (src/ui/press.ts routes it here): the top one closes and its trigger takes the focus. */
export function escapePop(box:HTMLElement){const here=open.find(p=>p.box===box)??open[open.length-1];if(here)closePops(here.level,true);}
