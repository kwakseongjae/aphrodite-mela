import {word} from '../ui/words';
import {shortcutLabel,shortcutMod,shortcutWord} from '../editor/shortcuts';
import {esc} from '../html';
import {icon} from '../design/icon';
import {initialProject,makeBlock,uid,type BlockKind,type Project} from '../model';
import type {Language} from '../i18n';

export const ONBOARDING_KEY='aphrodite-onboarding-v1';
export type OnboardingState={welcomed:boolean;toured:boolean};

export function readOnboarding(storage:Pick<Storage,'getItem'>):OnboardingState{
  try{
    const raw=storage.getItem(ONBOARDING_KEY);if(!raw)return {welcomed:false,toured:false};
    const v=JSON.parse(raw) as Partial<OnboardingState>;
    return {welcomed:v.welcomed===true,toured:v.toured===true};
  }catch{return {welcomed:false,toured:false};}
}
export function writeOnboarding(storage:Pick<Storage,'setItem'>,state:OnboardingState):void{
  try{storage.setItem(ONBOARDING_KEY,JSON.stringify(state));}catch{/* private mode / quota */}
}

/** First-run sheet on Home: what this is, pick a language, start with a sample or a blank project. */
export function welcomeHtml(language:Language):string{
  const points:[string,string,string][]=[
    [icon('bot','ui-icon'),word('welcome.agentTitle',language),word('welcome.agentDescription',language)],
    [icon('scan-eye','ui-icon'),word('welcome.choiceTitle',language),word('welcome.choiceDescription',language)],
    [icon('file-up','ui-icon'),word('welcome.fileTitle',language),word('welcome.fileDescription',language)],
    [icon('hard-drive','ui-icon'),word('welcome.storageTitle',language),word('welcome.storageDescription',language)],
  ];
  return `<div class="welcome ui-welcome"><div class="ui-welcome-art"><img src="/brand/cutouts/aphrodite.png" alt="" width="360" height="360"></div><div class="ui-welcome-body"><div class="ui-seg ui-welcome-lang" role="group" aria-label="${word('qa.language',language)}">${(['en','ko'] as const).map(l=>`<button type="button" class="ui-seg-item" data-action="set-language" data-lang="${l}" aria-pressed="${language===l}">${word('language.nativeName',l)}</button>`).join('')}</div><ul class="ui-welcome-points">${points.map(([ic,h,p])=>`<li>${ic}<div><strong>${esc(h)}</strong><span>${esc(p)}</span></div></li>`).join('')}</ul><div class="ui-welcome-actions"><button type="button" class="ui-btn ui-btn-primary ui-btn-md" data-action="welcome-sample">${icon('sparkles','ui-icon ui-icon-sm')}${word('welcome.sample',language)}</button><button type="button" class="ui-btn ui-btn-secondary ui-btn-md" data-action="welcome-blank">${word('welcome.blank',language)}</button><button type="button" class="ui-btn ui-btn-quiet ui-btn-md ui-welcome-skip" data-action="welcome-dismiss">${word('welcome.later',language)}</button></div><p class="ui-help">${word('welcome.sampleDescription',language)}</p></div></div>`;
}

/** A small furniture brand: a filled desktop page and a mobile page, placed side by side on the space. */
export function sampleProject(language:Language):Project{
  const p=initialProject();
  const ko=language==='ko';
  p.name=ko?'빛공방 · 샘플':'Light Atelier · Sample';
  p.brief=ko?'따뜻하고 에디토리얼한 조명 브랜드. 자연 소재, 사려 깊은 오브제, 조금 느린 생활.':'A warm, editorial lighting brand. Natural materials, thoughtful objects, and a slower way of living.';
  p.contentLanguage=language;
  const home=p.pages[0];
  const mobileId=uid();
  const mobile={id:mobileId,name:ko?'모바일':'Mobile',blocks:(['navigation','hero','cta','footer'] as BlockKind[]).map(k=>makeBlock(k,true))};
  p.pages.push(mobile);
  p.space={frames:{[home.id]:{x:0,y:0,preset:'desktop'},[mobileId]:{x:1600,y:0,preset:'mobile'}}};
  return p;
}

export type TourStep={id:string;target:string|string[];placement:'top'|'bottom'|'left'|'right';title:string;body:string};
// In order of preference. When disconnected, the request bar carries the connection button (0.3-N7b: agent-connect left the help menu).
const agentConnectionTargets=[
  '.ui-pop[data-pop-menu="connection"]',
  '.connect-mark > button',
  '.ui-bar [data-action="agent-connect"]',
  '.board-empty [data-action="agent-connect"]',
];
export function tourSteps(language:Language,sections=true):TourStep[]{
  const keys={select:shortcutLabel('tool-select'),hand:shortcutLabel('tool-hand'),add:shortcutLabel('add-component'),frame:shortcutLabel('new-frame'),ref:shortcutLabel('reference'),vibe:shortcutLabel('vibe'),preview:shortcutLabel('preview')};
  return [
    {id:'dock',target:'.ui-rail',placement:'right',title:word('tour.railTitle',language),body:(sections?word('tour.sectionKeys',language,keys):word('tour.boardKeys',language,keys))+' '+word('tour.codeHint',language)},
    {id:'search',target:'.ui-rail [data-action="commands"]',placement:'right',title:word('tour.searchTitle',language),body:word('tour.searchKey',language,{commands:shortcutLabel('commands')})+' '+(sections?word('tour.searchSections',language,{run:shortcutWord('menu-run')}):word('tour.searchPages',language,{run:shortcutWord('menu-run')}))},
    {id:'frame',target:'.space-frame.active .frame-head',placement:'bottom',title:word('tour.frameTitle',language),body:word('tour.frameBody',language,{pan:shortcutLabel('pan'),mod:shortcutMod,fit:shortcutLabel('zoom-fit'),frame:shortcutLabel('zoom-frame')})},
    {id:'inspector',target:'.inspector',placement:'left',title:word('tour.cardTitle',language),body:word('tour.cardBody',language)},
    {id:'agent',target:agentConnectionTargets,placement:'top',title:word('tour.agentTitle',language),body:word('tour.agentBody',language,{undo:shortcutLabel('undo')})},
  ];
}
export function tourCardHtml(step:TourStep,index:number,total:number,language:Language):string{
  const last=index===total-1;
  return `<div class="tour-card ui-popover" data-placement="${step.placement}" role="dialog" aria-label="${esc(step.title)}"><h3 class="ui-popover-title">${esc(step.title)}</h3><p class="ui-popover-text">${esc(step.body)}</p><div class="ui-popover-foot"><span class="ui-popover-step">${index+1} / ${total}</span><button type="button" class="ui-btn ui-btn-quiet" data-action="tour-skip">${word('tour.skip',language)}</button><button type="button" class="ui-btn ui-btn-primary" data-action="${last?'tour-skip':'tour-next'}">${last?(word('tour.startMaking',language)):(word('tour.next',language))}</button></div></div>`;
}
