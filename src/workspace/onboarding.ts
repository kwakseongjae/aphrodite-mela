import {word} from '../ui/words';
import type {Language} from '../i18n';

export const ONBOARDING_KEY='aphrodite-onboarding-v1';
export type OnboardingState={welcomed:boolean};

export function readOnboarding(storage:Pick<Storage,'getItem'>):OnboardingState{
  try{return {welcomed:(JSON.parse(storage.getItem(ONBOARDING_KEY)??'{}') as Partial<OnboardingState>|null)?.welcomed===true};}
  catch{return {welcomed:false};}
}
export function writeOnboarding(storage:Pick<Storage,'setItem'>,state:OnboardingState):void{
  try{storage.setItem(ONBOARDING_KEY,JSON.stringify(state));}catch{/* private mode / quota */}
}

/** First-run sheet on Home: the language, and one button that leads to Home. Its one sentence is the dialog's own (main.ts welcomeModal). */
export function welcomeHtml(language:Language):string{
  return `<div class="welcome ui-welcome"><div class="ui-seg ui-welcome-lang" role="group" aria-label="${word('qa.language',language)}">${(['en','ko'] as const).map(l=>`<button type="button" class="ui-seg-item" data-action="set-language" data-lang="${l}" aria-pressed="${language===l}">${word('language.nativeName',l)}</button>`).join('')}</div><button type="button" class="ui-btn ui-btn-primary ui-btn-md" data-action="welcome-dismiss">${word('welcome.start',language)}</button></div>`;
}
