import type {Project} from './model';
export type Language='en'|'ko';
export const UI_LANGUAGE_KEY='aphrodite-ui-language';
export function isLanguage(value:unknown):value is Language{return value==='en'||value==='ko';}
export function readUiLanguage(storage:Pick<Storage,'getItem'>,fallback:Language='en'):Language{
 try{const value=storage.getItem(UI_LANGUAGE_KEY);return isLanguage(value)?value:fallback;}catch{return fallback;}
}
/** First-run default from the OS locale; an explicit saved choice always wins. */
export function detectUiLanguage(locale:string|undefined|null):Language{return (locale||'').toLowerCase().startsWith('ko')?'ko':'en';}
export function saveUiLanguage(storage:Pick<Storage,'setItem'>,value:Language){
 if(!isLanguage(value))throw new Error('Unsupported UI language');
 storage.setItem(UI_LANGUAGE_KEY,value);
}
/** Preference only: never translate reviewed fields, change IDs or synthesize approval. */
export function setContentLanguage(project:Project,value:Language){
 if(!isLanguage(value))throw new Error('Unsupported content language');
 project.contentLanguage=value;
}
export function languageSettingsHtml(ui:Language,content?:Language){
 const ko=ui==='ko';
 const options=(value:Language)=>`<option value="en" ${value==='en'?'selected':''}>English</option><option value="ko" ${value==='ko'?'selected':''}>한국어</option>`;
 const chevron='<i data-lucide="chevron-down" class="ui-icon ui-icon-sm" aria-hidden="true"></i>';
 const field=(name:string,label:string,value:Language,help:string)=>`<label class="ui-label">${label}<span class="ui-select no-menu-select"><select name="${name}" aria-label="${label}">${options(value)}</select>${chevron}</span></label><p class="ui-home-form-text">${help}</p>`;
 return `<form id="language-settings-form" class="ui-home-form">${field('uiLanguage',ko?'앱 언어':'App language',ui,ko?'이 Mac의 앱에만 적용돼요. 보드 내용은 그대로예요.':'It applies to the app on this Mac. What is on your boards stays as it is.')}${content?field('contentLanguage',ko?'이 보드의 글 언어':'Language of this board’s words',content,ko?'블록에 기본으로 들어가는 작은 글과 내보낸 페이지의 언어 표시에 쓰여요. 이미 적은 글은 바뀌지 않아요.':'Used for the small words a block starts with and the language an exported page names. What you wrote stays as it is.'):''}<div class="ui-home-form-foot"><button class="ui-btn ui-btn-primary ui-btn-md" type="submit">${ko?'저장':'Save'}</button></div></form>`;
}

// Only use at known application-control creation sites, never on document HTML.
const controls:Record<string,string>={
 'Undo':'실행 취소','Redo':'다시 실행','Export':'내보내기',
 'Reference':'레퍼런스','Manage board':'보드 관리','Page options':'페이지 옵션',
 'Desktop viewport':'데스크탑 보기','Mobile viewport':'모바일 보기',
 'Close':'닫기','Start from a brief':'브리프로 시작','All boards':'전체 보드',
 'Saved to disk':'디스크에 저장됨','Not saved to disk':'디스크에 저장되지 않음',
 'Saved locally':'로컬에 저장됨','Unsaved':'저장되지 않음','Saving to disk…':'디스크에 저장 중…',
 'Unsaved · export a backup':'저장되지 않음 · 백업을 내보내세요',
 'Blocks':'블록','Layers':'레이어','Assets':'에셋','Draft':'초안','Filled':'채움',
 'Get Vibe':'Get Vibe','Choose design system':'디자인 시스템 선택',
 'Archive':'아카이브',
 'Import your DESIGN.md':'DESIGN.md 가져오기','Close dialog':'닫기',
 'Replace reference':'레퍼런스 교체','Upload reference':'레퍼런스 올리기','Analyze reference':'레퍼런스 분석',
 'Try a sample reference':'샘플 레퍼런스 써보기','Remove reference':'레퍼런스 제거','Compare 3 directions':'3안 비교','Back to evidence':'단서로 돌아가기',
 'Save a backup file':'백업 파일로 저장','Open board':'보드 열기','New board':'새 보드','Board library':'보드 자료함',
 'Duplicate page':'페이지 복제','Delete page':'페이지 삭제',
 'Export current workspace':'현재 작업 공간 내보내기','Export disk recovery files':'디스크 복구 파일 내보내기',
 'Back to files':'파일 목록으로','Export file':'파일 내보내기','Download issue proposal':'이슈 제안 내려받기',
 'Move the selected block up':'고른 블록 위로','Move the selected block down':'고른 블록 아래로','Duplicate the selected block':'고른 블록 복제','Delete the selected block':'고른 블록 삭제',
 'Language / 언어':'Language / 언어',
};
export function controlText(label:string,language:Language){return language==='ko'?(controls[label]??label):label;}
