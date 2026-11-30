import {word} from '../ui/words';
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
    [icon('bot','ui-icon'),word('tour.agentsPutPagesOnTheBoard',language),word('tour.aConnectedAgentSuchAsClaudeCodeOr',language)],
    [icon('scan-eye','ui-icon'),word('tour.youLookAndChoose',language),word('tour.youSeeThePagesSideBySideAnd',language)],
    [icon('file-up','ui-icon'),word('tour.handItOverAsAFile',language),word('tour.aBoardSavesAsOneFileWhoeverReceives',language)],
    [icon('hard-drive','ui-icon'),word('tour.itStaysOnThisMac',language),word('tour.boardsAreKeptInAFolderOnThis',language)],
  ];
  return `<div class="welcome ui-welcome"><div class="ui-welcome-art"><img src="/brand/cutouts/aphrodite.png" alt="" width="360" height="360"></div><div class="ui-welcome-body"><div class="ui-seg ui-welcome-lang" role="group" aria-label="${word('qa.language',language)}">${(['en','ko'] as const).map(l=>`<button type="button" class="ui-seg-item" data-action="set-language" data-lang="${l}" aria-pressed="${language===l}">${word('language.english',l)}</button>`).join('')}</div><ul class="ui-welcome-points">${points.map(([ic,h,p])=>`<li>${ic}<div><strong>${esc(h)}</strong><span>${esc(p)}</span></div></li>`).join('')}</ul><div class="ui-welcome-actions"><button type="button" class="ui-btn ui-btn-primary ui-btn-md" data-action="welcome-sample">${icon('sparkles','ui-icon ui-icon-sm')}${word('tour.startWithASampleBoard',language)}</button><button type="button" class="ui-btn ui-btn-secondary ui-btn-md" data-action="welcome-blank">${word('tour.createABlankBoard',language)}</button><button type="button" class="ui-btn ui-btn-quiet ui-btn-md ui-welcome-skip" data-action="welcome-dismiss">${word('tour.notNow',language)}</button></div><p class="ui-help">${word('tour.theSampleIsASmallFurnitureBrandA',language)}</p></div></div>`;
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
// In order of preference. A closed Help menu exposes only its question-mark button.
const agentConnectionTargets=[
  '.ui-pop[data-pop-menu="connection"]',
  '.connect-mark > button',
  '.ui-pop[data-pop-menu="help"] [data-action="agent-connect"]',
  '.board-empty [data-action="agent-connect"]',
  '.help-fab > [data-pop]',
];
export function tourSteps(language:Language,sections=true):TourStep[]{
  return [
    {id:'dock',target:'.ui-rail',placement:'right',title:word('tour.toolsSitOnTheRailAtTheLeft',language),body:(sections?word('tour.vSelectHHandAAddAComponent',language):word('tour.useVToSelectHToPanF',language))+' '+word('tour.theCodeOfWhatYouPickIsOn',language)},
    {id:'search',target:'.ui-rail [data-action="commands"]',placement:'right',title:word('tour.quickActionsFindsEverything',language),body:word('tour.pressKToOpenIt',language)+' '+(sections?word('tour.typeTheNameOfAnActionABlock',language):word('tour.typeTheNameOfAnActionOrA',language))},
    {id:'frame',target:'.space-frame.active .frame-head',placement:'bottom',title:word('tour.pagesAreFramesOnTheBoard',language),body:word('tour.dragAFrameByItsNameAndChange',language)},
    {id:'inspector',target:'.inspector',placement:'left',title:word('tour.theCardAtTheRightShowsWhatYou',language),body:word('tour.propertiesHoldsTheTokensCopyAndLayoutOf',language)},
    {id:'agent',target:agentConnectionTargets,placement:'left',title:word('tour.agentsWorkOnThisBoardToo',language),body:word('tour.aConnectedAgentPutsPagesOnTheBoard',language)},
  ];
}
export function tourCardHtml(step:TourStep,index:number,total:number,language:Language):string{
  const last=index===total-1;
  return `<div class="tour-card ui-popover" data-placement="${step.placement}" role="dialog" aria-label="${esc(step.title)}"><h3 class="ui-popover-title">${esc(step.title)}</h3><p class="ui-popover-text">${esc(step.body)}</p><div class="ui-popover-foot"><span class="ui-popover-step">${index+1} / ${total}</span><button type="button" class="ui-btn ui-btn-quiet" data-action="tour-skip">${word('tour.skip',language)}</button><button type="button" class="ui-btn ui-btn-primary" data-action="${last?'tour-skip':'tour-next'}">${last?(word('tour.startMaking',language)):(word('tour.next',language))}</button></div></div>`;
}
