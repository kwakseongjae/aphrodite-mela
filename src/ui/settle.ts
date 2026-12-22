/** What the two copies of a control may differ in without being another control: what the screen holds, not what was drawn. */
const HELD=new Set(['aria-expanded','tabindex']);
const name=(el:Element)=>el.tagName+['data-action','data-pop','id'].map(a=>'|'+(el.getAttribute(a)??'')).join('');
/**
 * Brings what is on screen to what was just drawn, in place: words and attributes change, and an element that is still the same
 * one stays the same object where it is, so a control under the pointer is never swapped for its copy and a press on it counts.
 */
export function settle(live:Element,fresh:Element):void{
  for(const {name:a,value} of [...fresh.attributes])if(!HELD.has(a)&&live.getAttribute(a)!==value)live.setAttribute(a,value);
  for(const {name:a} of [...live.attributes])if(!HELD.has(a)&&!fresh.hasAttribute(a))live.removeAttribute(a);
  const want=[...fresh.childNodes];
  const same=(a:Node|undefined,b:Node)=>a instanceof Element&&b instanceof Element&&name(a)===name(b);
  want.forEach((next,i)=>{
    // What went from before the next one goes, and what came before the one here is put in: neither takes it off the screen.
    if(live.childNodes[i]&&!same(live.childNodes[i],next)&&[...live.childNodes].slice(i).some(n=>same(n,next)))while(!same(live.childNodes[i],next))live.childNodes[i].remove();
    const at=live.childNodes[i];
    if(!at)live.append(next);
    else if(same(at,next))settle(at as Element,next as Element);
    else if(want.slice(i+1).some(n=>same(at,n)))live.insertBefore(next,at);
    else if(at.nodeType===3&&next.nodeType===3){if(at.nodeValue!==next.nodeValue)at.nodeValue=next.nodeValue;}
    else at.replaceWith(next);
  });
  while(live.childNodes.length>want.length)live.lastChild!.remove();
}
