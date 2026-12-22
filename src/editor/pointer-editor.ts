import type {Block} from '../model';
import {canParent} from '../layout';
import {clamp} from './geometry';
import type {EditorCommand} from './commands';
import {nearestGuide,edgeVelocity} from './assists';
import {shortcutLabel,shortcutWord} from './shortcuts';
import './pointer-editor.css';
/** Where a mouse or a pen last was, whatever has been drawn since: it can rest while the board moves under it. */
let pointer:{x:number;y:number}|undefined;
/** `commit` is handed the event that finished the gesture, so the editor can tell whose hands it was; what it returns when the gesture
 *  landed is handed back with the line that says so, so that line can offer to take back that gesture. */
type Options<C>={onPosition?:(fn:(()=>void)|undefined)=>void;canvas:HTMLElement;blocks:Block[];selected:string;select:(id:string)=>void;commit:(c:EditorCommand,e:Event)=>C;announce:(s:string,done?:C)=>void;ko?:boolean};
export function mountPointerEditor<C>(o:Options<C>):()=>void {
  const abort=new AbortController(),signal=abort.signal,canvas=o.canvas;
  canvas.classList.add('editor-design');
  const overlay=document.createElement('div');overlay.className='editor-selection ui-sel';overlay.hidden=true;
  // 0.3-N5: the size under the selection and the fine outline over a block the pointer is on, drawn over the board and outside the design.
  const size=document.createElement('div');size.className='ui-sel-size';size.setAttribute('aria-hidden','true');size.hidden=true;
  const hover=document.createElement('div');hover.className='ui-sel-hover';hover.setAttribute('aria-hidden','true');hover.hidden=true;
  const hud=document.createElement('div');hud.className='editor-hud';hud.setAttribute('role','status');hud.setAttribute('aria-live','polite');hud.hidden=true;let hudTimer=0;const say=(text:string,transient=false)=>{hud.textContent=text;hud.hidden=false;clearTimeout(hudTimer);if(transient)hudTimer=window.setTimeout(()=>{hud.hidden=true;},1600);};
  document.body.append(overlay,size,hover,hud);
  const locked=()=>document.querySelector('#app')?.getAttribute('data-view-only')==='true';
  const guides=document.createElement('div');guides.className='editor-guides';document.body.append(guides);
  const wrap=()=>canvas.querySelector<HTMLElement>(`[data-block-id="${o.selected}"]`);
  const item=()=>wrap()?.parentElement;
  const block=o.blocks.find(b=>b.id===o.selected);
  const scroll=canvas.closest<HTMLElement>('.canvas-scroll')!;
  let active=false,frame=0,restore:(()=>void)|undefined;
  function position(){
    if(active)return;
    const el=item();const inert=!!document.querySelector('#app')?.hasAttribute('inert');if(inert)hud.hidden=true;if(!el||inert){overlay.hidden=true;size.hidden=true;return;}
    const r=el.getBoundingClientRect(),clip=scroll.getBoundingClientRect();
    overlay.hidden=r.bottom<clip.top+8||r.top>clip.bottom-8;
    Object.assign(overlay.style,{left:`${r.left}px`,top:`${r.top}px`,width:`${r.width}px`,height:`${r.height}px`,clipPath:`inset(${Math.max(-14,clip.top-r.top)}px ${Math.max(-14,r.right-clip.right)}px ${Math.max(-14,r.bottom-clip.bottom)}px ${Math.max(-14,clip.left-r.left)}px)`});
    placeSize(r,el.offsetWidth,el.offsetHeight,overlay.hidden||r.bottom>clip.bottom-8);
  }
  /** The size sits centred under the bottom edge at one size whatever the zoom, and hides when the box is narrower than it. */
  function placeSize(r:{left:number;bottom:number;width:number},w:number,h:number,off:boolean){
    size.textContent=`${Math.round(w)} × ${Math.round(h)}`;size.hidden=off;if(off)return;
    Object.assign(size.style,{left:`${r.left+r.width/2}px`,top:`${r.bottom}px`});
    size.hidden=r.width<size.offsetWidth+8;
  }
  if(block){
    // The whole box moves it (a drag that starts inside the block, below); this keeps the name for a screen reader and takes no pointer.
    const move=document.createElement('button');move.className='editor-move ui-sel-move';move.setAttribute('aria-label',`Move ${block.title}`);move.tabIndex=-1;overlay.append(move);
  }
  canvas.addEventListener('click',e=>{
    if((e.target as HTMLElement).closest('[data-action]'))return;
    const el=(e.target as HTMLElement).closest<HTMLElement>('[data-block-id]');
    if(el){e.preventDefault();e.stopImmediatePropagation();o.select(el.dataset.blockId!);}
  },{capture:true,signal});
  // Geometry is transient until pointerup. No project mutations or React remounts during a gesture.
  // A drag that starts anywhere inside the selected block moves it, once the pointer has travelled 8px;
  // a press without a drag stays a press, so it selects what is under it as it always did. Controls inside the block keep their presses.
  canvas.addEventListener('pointerdown',e=>{
    const t=e.target as HTMLElement,selectedItem=item();
    if(e.button!==0||!block||!selectedItem||!selectedItem.contains(t)||active||locked()||canvas.clientWidth<=650)return;
    if(t.closest('[data-action],input,textarea,select,iframe'))return;
    if(scroll.dataset.tool==='hand'||scroll.classList.contains('pan-ready'))return;
    const from={x:e.clientX,y:e.clientY},id=e.pointerId,wait=new AbortController();
    window.addEventListener('pointermove',ev=>{if(ev.pointerId===id&&Math.hypot(ev.clientX-from.x,ev.clientY-from.y)>=8){wait.abort();document.getSelection()?.removeAllRanges();begin(from,{pointerId:id,altKey:ev.altKey});}},{signal:wait.signal});
    for(const type of ['pointerup','pointercancel'])window.addEventListener(type,ev=>{if((ev as PointerEvent).pointerId===id)wait.abort();},{signal:wait.signal});
    signal.addEventListener('abort',()=>wait.abort(),{once:true});
  },{signal});
  function begin(startPoint:{x:number;y:number},e:{pointerId:number;altKey:boolean}){
    const el:HTMLElement=item()!;
    if(!block||!el)return;
    active=true;hover.hidden=true;
    const rect=el.getBoundingClientRect();
    const scale=rect.width/el.offsetWidth;
    const oldStyle=el.getAttribute('style')??'';
    const shield=document.createElement('div');shield.className='editor-gesture-shield';document.body.append(shield);
    try{overlay.setPointerCapture(e.pointerId);}catch{/* the press already ended */}
    let last={...startPoint},moved=false,target:HTMLElement|undefined,alt=e.altKey;
    let moveLeft=rect.left,moveTop=rect.top,previousTime=performance.now();
    const clearTargets=()=>canvas.querySelectorAll('.editor-drop-target').forEach(e=>e.classList.remove('editor-drop-target'));
    const restoreStyle=()=>{el.setAttribute('style',oldStyle);clearTargets();guides.replaceChildren();};restore=restoreStyle;
    function snap(left:number,top:number,width:number,height:number,parentId?:string){
      const xs:number[]=[],ys:number[]=[];
      const parentElement=parentId?canvas.querySelector<HTMLElement>(`[data-block-id="${parentId}"] .layout-frame`):canvas;
      const candidates=[parentElement,...o.blocks.filter(b=>b.parentId===parentId&&b.id!==block!.id).map(b=>canvas.querySelector<HTMLElement>(`[data-block-id="${b.id}"]`)?.parentElement)];
      for(const candidate of candidates){if(!candidate||el.contains(candidate))continue;const r=candidate.getBoundingClientRect();xs.push(r.left,r.left+r.width/2,r.right);ys.push(r.top,r.top+r.height/2,r.bottom);}
      const x=alt?{delta:0}:nearestGuide([left,left+width/2,left+width],xs),y=alt?{delta:0}:nearestGuide([top,top+height/2,top+height],ys);
      guides.replaceChildren();const clip=scroll.getBoundingClientRect();
      for(const [axis,result] of [['x',x],['y',y]] as const){if(result.guide===undefined)continue;const line=document.createElement('div');line.className=`editor-guide ${axis}`;Object.assign(line.style,axis==='x'?{left:`${result.guide}px`,top:`${clip.top}px`,height:`${clip.height}px`}:{top:`${result.guide}px`,left:`${clip.left}px`,width:`${clip.width}px`});guides.append(line);}
      return {x:x.delta,y:y.delta};
    }
    function candidate():HTMLElement|undefined{
      // Ignore editor chrome and the moving subtree; choose the deepest eligible frame/peer.
      shield.style.pointerEvents='none';
      const hits=document.elementsFromPoint(last.x,last.y);shield.style.pointerEvents='';
      for(const hit of hits){const w=hit.closest<HTMLElement>('[data-block-id]');if(!w||el.contains(w)||!canvas.contains(w))continue;const b=o.blocks.find(b=>b.id===w.dataset.blockId);const parentId=b?.kind==='frame'?b.id:b?.parentId;if(b&&canParent(o.blocks,block!.id,parentId))return w;}
      return undefined;
    }
    function paint(schedule=true){
      if(!active)return;
      // A press that wobbles a few pixels is a click on what is under it, not a move.
      moved ||= Math.hypot(last.x-startPoint.x,last.y-startPoint.y)>=8;
      const now=performance.now(),dt=Math.min(32,now-previousTime)/1000;previousTime=now;
      if(moved&&schedule){const clip=scroll.getBoundingClientRect();if(last.x>=clip.left&&last.x<=clip.right&&last.y>=clip.top&&last.y<=clip.bottom){scroll.scrollLeft+=edgeVelocity(last.x,clip.left,clip.right)*dt;scroll.scrollTop+=edgeVelocity(last.y,clip.top,clip.bottom)*dt;}}
      if(moved){
        clearTargets();target=candidate();target?.classList.add('editor-drop-target');
        moveLeft=rect.left+last.x-startPoint.x;moveTop=rect.top+last.y-startPoint.y;
        const t=o.blocks.find(b=>b.id===target?.dataset.blockId),pid=t?.kind==='frame'?t.id:t?.parentId;
        if(o.blocks.find(b=>b.id===pid)?.layout?.mode==='free'){const s=snap(moveLeft,moveTop,rect.width,rect.height,pid);moveLeft+=s.x;moveTop+=s.y;}else guides.replaceChildren();
        Object.assign(overlay.style,{left:`${moveLeft}px`,top:`${moveTop}px`,clipPath:'none'});placeSize({left:moveLeft,bottom:moveTop+rect.height,width:rect.width},el.offsetWidth,el.offsetHeight,false);
        {const inside=target?.dataset.kind==='frame',at=target?.getAttribute('aria-label')??'Page root';say(o.ko?`이동 · ${inside?'프레임 안으로':'앞에 삽입'} · ${at} · ${shortcutLabel('drag-unsnap')} 스냅 해제 · ${shortcutWord('drag-cancel')} 취소`:`Move · ${inside?'inside':'before'} · ${at} · ${shortcutLabel('drag-unsnap')} no snapping · ${shortcutWord('drag-cancel')} cancel`);}
      }
      if(schedule)frame=requestAnimationFrame(()=>paint());
    }
    frame=requestAnimationFrame(()=>paint());
    const gesture=new AbortController(),gs=gesture.signal;
    function commitKeepingViewport(command:EditorCommand,ev:Event){
      const left=scroll.scrollLeft,top=scroll.scrollTop;
      const changed=o.commit(command,ev);
      const replacement=document.querySelector<HTMLElement>('.canvas-scroll');
      if(replacement){replacement.scrollLeft=left;replacement.scrollTop=top;replacement.dispatchEvent(new Event('scroll'));}
      return changed;
    }
    function finish(cancel:boolean,ev?:Event){
      if(!active)return;active=false;cancelAnimationFrame(frame);gesture.abort();shield.remove();restoreStyle();restore=undefined;
      if(overlay.hasPointerCapture(e.pointerId))overlay.releasePointerCapture(e.pointerId);
      if(cancel||!moved||!ev){
        position();if(cancel)say(o.ko?'취소됨 · 변경 사항 없음':'Cancelled · nothing changed',true);else hud.hidden=true;
        // The press was a click, and it lands on whatever section is under it.
        const under=cancel?undefined:document.elementsFromPoint(last.x,last.y).map(hit=>hit.closest<HTMLElement>('[data-block-id]')).find(w=>!!w&&canvas.contains(w));
        if(under&&under.dataset.blockId!==block!.id)o.select(under.dataset.blockId!);
        return;
      }
      const r=canvas.getBoundingClientRect();
      if(last.x<r.left||last.x>r.right||last.y<r.top||last.y>r.bottom){position();say(o.ko?'캔버스 밖입니다 · 이동 취소':'Outside the board · not moved',true);return;}
      const t=o.blocks.find(b=>b.id===target?.dataset.blockId),parentId=t?.kind==='frame'?t.id:t?.parentId;
      const parent=o.blocks.find(b=>b.id===parentId);
      let x:number|undefined,y:number|undefined;
      if(parent?.layout?.mode==='free'){
        const container=canvas.querySelector<HTMLElement>(`[data-block-id="${parent.id}"] .layout-frame`)!;const pr=container.getBoundingClientRect();
        x=clamp(Math.round((moveLeft-pr.left)/scale),0,1500);y=clamp(Math.round((moveTop-pr.top)/scale),0,1500);
      }
      const done=commitKeepingViewport({type:'move',id:block!.id,parentId,beforeId:t?.kind==='frame'?undefined:t?.id,x,y},ev);
      if(done)o.announce(o.ko?'블록을 옮겼어요.':'The block was moved.',done);else o.announce(o.ko?'이동할 수 없습니다 · 기존 위치 유지':'It cannot go there · it stays where it was');
    }
    overlay.addEventListener('pointermove',ev=>{if(ev.pointerId===e.pointerId){last={x:ev.clientX,y:ev.clientY};alt=ev.altKey;}},{signal:gs});
    overlay.addEventListener('pointerup',ev=>{if(ev.pointerId!==e.pointerId)return;last={x:ev.clientX,y:ev.clientY};alt=ev.altKey;paint(false);finish(false,ev);},{signal:gs});
    overlay.addEventListener('pointercancel',()=>finish(true),{signal:gs});
    overlay.addEventListener('lostpointercapture',()=>finish(true),{signal:gs});
    window.addEventListener('keydown',ev=>{if(ev.key==='Escape'){ev.preventDefault();ev.stopImmediatePropagation();finish(true);}else if(ev.metaKey||ev.ctrlKey){ev.preventDefault();ev.stopImmediatePropagation();}},{capture:true,signal:gs});
    window.addEventListener('blur',()=>finish(true),{signal:gs});
    signal.addEventListener('abort',()=>{gesture.abort();shield.remove();},{once:true});
  }
  // A fine outline over a block the pointer is on, when it is not the selected one; nothing over the selection itself.
  function outline(under:Element|null,x:number,y:number){
    const w=under?.closest<HTMLElement>('[data-block-id]'),sel=overlay.hidden?undefined:overlay.getBoundingClientRect();
    const overSel=!!sel&&x>=sel.left&&x<=sel.right&&y>=sel.top&&y<=sel.bottom;
    const box=w&&canvas.contains(w)&&!active&&!overSel&&w.dataset.blockId!==o.selected?(w.parentElement??w).getBoundingClientRect():undefined;
    hover.hidden=!box;if(box)Object.assign(hover.style,{left:`${box.left}px`,top:`${box.top}px`,width:`${box.width}px`,height:`${box.height}px`});
  }
  // While the board moves the outline is away; once it has stood still for a moment, what is under a resting pointer is asked again.
  let rest=0;const moved=()=>{hover.hidden=true;clearTimeout(rest);rest=window.setTimeout(()=>{if(pointer)outline(document.elementFromPoint(pointer.x,pointer.y),pointer.x,pointer.y);},120);};
  signal.addEventListener('abort',()=>clearTimeout(rest),{once:true});
  const seen=(e:PointerEvent)=>{pointer=e.pointerType==='touch'?undefined:{x:e.clientX,y:e.clientY};};
  window.addEventListener('pointermove',seen,{capture:true,signal});window.addEventListener('pointerdown',seen,{capture:true,signal});
  document.documentElement.addEventListener('pointerleave',()=>{pointer=undefined;},{signal});
  canvas.addEventListener('pointermove',e=>outline(e.target as Element,e.clientX,e.clientY),{signal});
  canvas.addEventListener('pointerleave',()=>{hover.hidden=true;},{signal});
  document.addEventListener('scroll',moved,{capture:true,signal});
  document.addEventListener('scroll',position,{capture:true,signal});window.addEventListener('resize',position,{signal});
  const observer=new ResizeObserver(position);observer.observe(canvas);if(item())observer.observe(item()!);
  const modalObserver=new MutationObserver(position);modalObserver.observe(document.querySelector('#app')!,{attributes:true,attributeFilter:['inert']});
  position();
  o.onPosition?.(()=>{position();moved();});
  return ()=>{o.onPosition?.(undefined);active=false;cancelAnimationFrame(frame);restore?.();abort.abort();observer.disconnect();modalObserver.disconnect();overlay.remove();size.remove();hover.remove();hud.remove();guides.remove();canvas.classList.remove('editor-design');};
}
