/**
 * What a page shows on Home, where none of its scripts run (0.3-TN2). A page its scripts draw, or one that hides its words until
 * a script brings them in, would be an empty sheet there, or a small "You need to enable JavaScript"; its name is drawn instead.
 * The page is read, never run: an inert document, its own styles, and which of its words those styles hide.
 */
/** Fewer characters than this, with nothing drawn beside them, is next to nothing: a Korean syllable says about as much as two letters and a half. */
const FEW=24,said=(text:string)=>text.length+(text.match(/[\u1100-\u11ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/g)?.length??0)*1.5;
type Look={display?:string;visibility?:string;opacity?:string;moves?:boolean};
/**
 * What Home will draw or read of one page. Past any of these its name is drawn instead: Home is the first screen, and one page
 * must not hold it. Measured in Chromium and WebKit: a page drawn at 400,000 characters of its own (embedded files aside) or at
 * 4 million rule-and-element pairs holds the window for about 0.05 to 0.15 seconds, and reading a million pairs takes as long.
 */
export const HOME_WEIGHT={text:400_000,draw:4_000_000,read:1_000_000};
/** A page's own characters, without the files written into it, and how many rules have how many elements to be asked about. */
export function pageWeight(html:string):{text:number;pairs:number}{
  const own=html.replace(/data:[^"')\s<>]{64,}/g,''),styles=[...own.matchAll(/<style[^>]*>([\s\S]*?)<\/style/gi)].reduce((n,s)=>n+s[1].split('{').length-1,0);
  return {text:own.length,pairs:styles*(own.match(/<[a-z]/gi)?.length??0)};
}
export function showsStill(html:string):boolean{
  const weight=pageWeight(html);if(weight.text>HOME_WEIGHT.text||weight.pairs>HOME_WEIGHT.draw)return false;
  const doc=new DOMParser().parseFromString(html,'text/html');
  if(!doc.querySelector('script'))return true;
  const styles=[...doc.querySelectorAll('style')].map(s=>s.textContent??''),looks=new Map<Element,Look>(),many=doc.querySelectorAll('*').length;let asked=0;
  for(const el of doc.querySelectorAll('script,style,noscript,template'))el.remove();
  const put=(el:Element,s:CSSStyleDeclaration)=>{
    const look=looks.get(el)??{};looks.set(el,look);
    if(s.display)look.display=s.display;if(s.visibility)look.visibility=s.visibility;if(s.opacity)look.opacity=s.opacity;
    // What an animation brings in needs no script.
    if(s.animationName)look.moves=s.animationName!=='none';
  };
  const read=(rules:CSSRuleList)=>{for(const rule of rules){
    if(rule instanceof CSSStyleRule){const s=rule.style;if((s.display||s.visibility||s.opacity||s.animationName)&&(asked+=many)<=HOME_WEIGHT.read)try{for(const el of doc.querySelectorAll(rule.selectorText))put(el,s);}catch{/* a selector this engine cannot ask */}}
    else if(rule instanceof CSSMediaRule){if(matchMedia(rule.conditionText).matches)read(rule.cssRules);}
    else if(rule instanceof CSSSupportsRule)read(rule.cssRules);
  }};
  for(const text of styles)try{const sheet=new CSSStyleSheet();sheet.replaceSync(text);read(sheet.cssRules);}catch{/* read as if the page had no such style */}
  if(asked>HOME_WEIGHT.read)return false;
  for(const el of doc.querySelectorAll<HTMLElement>('[style]'))put(el,el.style);
  const hides=(el:Element)=>{const l=looks.get(el);return el.hasAttribute('hidden')||!!l&&(l.display==='none'||l.visibility==='hidden'||l.opacity!==undefined&&parseFloat(l.opacity)<.05&&!l.moves);};
  let words=0,all=0,drawn=0;
  const stack:[Element,boolean][]=doc.body?[[doc.body,false]]:[];
  while(stack.length){
    const [el,gone]=stack.pop()!,off=gone||hides(el);let own=0;
    for(const n of el.childNodes)if(n.nodeType===3)own+=said(n.textContent!.replace(/\s+/g,' ').trim());
    all+=own;
    if(!off){words+=own;if(el.matches('img,svg,video[poster]')||own&&el.matches('h1,h2,h3'))drawn+=3;else if(!el.childElementCount&&!own&&(el.hasAttribute('class')||el.hasAttribute('style'))&&!el.matches('canvas,video,br,hr'))drawn++;}
    if(!el.matches('svg'))for(const child of el.children)stack.push([child,off]);
  }
  if(all>=FEW&&words<all*.15)return false;
  return words>=FEW||drawn>=3;
}
