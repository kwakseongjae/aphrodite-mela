/**
 * Which of Home's cards hold a live page (0.3-TN2). A page is a frame, and a frame costs memory and time, so one is made only
 * for a card in view or near it, a few at a time, and taken away once the card is far. HOME_FRAMES is the most there can ever
 * be at once, whatever the window's size and however many boards there are; a card past it shows its pages' names.
 */
export const HOME_FRAMES=96;
/** How many are being made at once: the rest wait, so the window keeps answering. */
export const HOME_AT_ONCE=4;
/** How far past the edge of the list a card counts as near. */
const NEAR=240;
/** Scrolling and typing come first: nothing is made until this long after the last card came or went. */
const REST=90;
type Place={key:string;near:boolean;state:'empty'|'busy'|'drawn'|'still'|'named'};
export type HomePages={sync(list:HTMLElement|null):void;live():number};

/** `draw` puts a page in its place and says whether it took a frame; `name` writes its name there instead. */
export function homePages(draw:(place:HTMLElement)=>Promise<boolean>,name:(place:HTMLElement)=>void):HomePages{
  const places=new Map<HTMLElement,Place>();let root:HTMLElement|null=null,sight:IntersectionObserver|undefined,timer=0;
  const live=()=>{let n=0;for(const p of places.values())if(p.state==='busy'||p.state==='drawn')n++;return n;};
  const empty=(el:HTMLElement,p:Place)=>{el.replaceChildren();p.state='empty';};
  /** A card the search has put away keeps its page while there is room: typing makes nothing again. */
  const away=(el:HTMLElement)=>!!el.closest('[hidden]');
  const soon=()=>{clearTimeout(timer);timer=window.setTimeout(pump,REST);};
  /** One made: the next at once, unless the list is moving. */
  const next=()=>{if(!timer)timer=window.setTimeout(pump,0);};
  const pump=()=>{
    timer=0;
    if(!root?.isConnected){sight?.disconnect();places.clear();root=null;return;}
    for(const [el,p] of places)if(!p.near&&p.state!=='empty'&&p.state!=='busy'&&!away(el))empty(el,p);
    const view=root.closest('.ui-home-main')!.getBoundingClientRect(),off=(el:HTMLElement)=>{const r=el.getBoundingClientRect();return Math.max(0,view.top-r.bottom,r.top-view.bottom);};
    let busy=0,count=live();for(const p of places.values())if(p.state==='busy')busy++;
    // What is in view first, then the nearest.
    const near=[...places].filter(([,p])=>p.near).map(([el,p])=>({el,p,far:off(el)})).sort((a,b)=>a.far-b.far);
    for(const {el,p,far} of near){
      if(p.state!=='empty'&&!(p.state==='named'&&count<HOME_FRAMES))continue;
      if(count>=HOME_FRAMES){
        const spare=[...places].find(([at,x])=>x.state==='drawn'&&!x.near&&away(at))??(far?undefined:near.filter(x=>x.p.state==='drawn'&&x.far>0).map(x=>[x.el,x.p] as const).pop());
        if(!spare){if(!far){name(el);p.state='named';}continue;}
        empty(...spare);count--;
      }
      if(busy>=HOME_AT_ONCE)break;
      p.state='busy';busy++;count++;
      const key=p.key;void draw(el).catch(()=>{name(el);return false;}).then(framed=>{if(places.get(el)===p&&p.key===key)p.state=framed?'drawn':'still';next();});
    }
  };
  return {live,sync(list){
    if(list!==root){sight?.disconnect();places.clear();root=list;sight=list?new IntersectionObserver(seen=>{for(const s of seen){const p=places.get(s.target as HTMLElement);if(p)p.near=s.isIntersecting;}soon();},{root:list.closest('.ui-home-main'),rootMargin:`${NEAR}px 0px`}):undefined;}
    if(!list)return;
    const here=new Set(list.querySelectorAll<HTMLElement>('[data-home-page]'));
    for(const [el] of places)if(!here.has(el)){sight!.unobserve(el);el.replaceChildren();places.delete(el);}
    for(const el of here){const key=el.dataset.homePage!,p=places.get(el);if(!p){places.set(el,{key,near:false,state:'empty'});sight!.observe(el);}else if(p.key!==key){p.key=key;empty(el,p);}}
    soon();
  }};
}
