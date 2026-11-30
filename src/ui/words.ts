import type {Language} from '../i18n';

/**
 * The words of the workspace frame (0.3-N4): every sentence and name a person reads on its surfaces, in English and Korean.
 * A surface module takes its words from here and holds none of its own; tests/words.test.ts fails on a missing pair, and on
 * a Korean letter or a sentence written into a surface module. `find` holds the other words a row is found by (old names
 * included, so an agent's palette query from before still finds it); it is not shown.
 */
export type Word={en:string;ko:string;find?:readonly string[]};
const pair=(en:string,ko:string,find?:readonly string[]):Word=>find?{en,ko,find}:{en,ko};

export const words={
  // 빠른 실행: the window
  'quick.name':pair('Quick actions','빠른 실행'),
  'quick.field':pair('What do you want to do? Type an action or a page name.','무엇을 실행할까요? 기능이나 페이지 이름을 적어 보세요.'),
  'quick.list':pair('Actions','실행할 것'),
  'quick.recent':pair('Recent','최근'),
  'quick.move':pair('move','이동'),'quick.run':pair('run','실행'),'quick.close':pair('close','닫기'),
  'quick.none':pair('Quick actions found nothing for “{q}”.','빠른 실행에서 “{q}”에 맞는 것을 찾지 못했어요.'),
  'quick.noneSub':pair('Try other words.','다른 말로 찾아 보세요.'),
  'quick.open':pair('Quick actions','빠른 실행'),
  // 빠른 실행: groups
  'group.board':pair('Board and pages','보드와 페이지'),
  'group.view':pair('View','보기'),
  'group.agent':pair('Chat and agents','대화와 에이전트'),
  'group.out':pair('Export and share','내보내기와 공유'),
  'group.help':pair('Settings and help','설정과 도움말'),
  'group.sections':pair('Section pages','섹션 페이지'),
  // 빠른 실행: rows
  'qa.new-frame':pair('New page','새 페이지',['New frame · a page placed on the space','새 프레임 · 공간 위에 페이지 만들기','frame','프레임','페이지']),
  'qa.go':pair('Go to page · {name}','페이지로 가기 · {name}',['Go to frame','프레임으로 이동','frame','프레임','페이지']),
  'qa.duplicate-page':pair('Duplicate the picked page','고른 페이지 복제',['복사','copy']),
  'qa.tidy-frames':pair('Tidy pages into a row','페이지를 한 줄로 정리',['Tidy frames into a row','프레임 한 줄로 정렬','프레임','페이지']),
  'qa.undo':pair('Undo','되돌리기',['실행 취소']),
  'qa.redo':pair('Redo','다시 하기',['다시 실행']),
  'qa.brief':pair('Start from a brief','브리프로 시작',['Start from a brief (new draft page)','브리프로 시작 (새 초안 페이지)']),
  'sub.brief':pair('Makes a new draft page','새 초안 페이지를 만들어요'),
  'qa.moa':pair('Moa app recipe','Moa 앱 레시피',['Insert the Moa app recipe (app shell sample)','Moa 앱 레시피 삽입 (앱 셸 샘플)','moa']),
  'sub.moa':pair('Adds an app-shell sample page','앱 셸 샘플 페이지를 더해요'),
  'qa.pointer-lab':pair('Pointer lab page','포인터 랩 페이지',['Add a Pointer lab page (free-position sample)','포인터 랩 페이지 추가 (자유 배치 샘플)']),
  'sub.pointer-lab':pair('Adds a free-position sample page','자유 배치 샘플 페이지를 더해요'),
  'qa.move-up':pair('Move the picked block up','고른 블록 위로',['Move selected component up','선택한 컴포넌트 위로']),
  'qa.move-down':pair('Move the picked block down','고른 블록 아래로',['Move selected component down','선택한 컴포넌트 아래로']),
  'qa.zoom-fit':pair('Zoom to fit','전체 보기',['Zoom to fit all frames','모든 프레임 보기','줌','확대','축소','fit','맞춤']),
  'qa.zoom-frame':pair('Zoom to the picked page','고른 페이지 맞춤',['Zoom to the current frame','현재 프레임 맞춤','줌','fit','맞춤']),
  'qa.zoom-100':pair('Zoom to 100%','100%로 보기',['줌','확대','축소']),
  'qa.zoom-in':pair('Zoom in','확대',['줌']),
  'qa.zoom-out':pair('Zoom out','축소',['줌']),
  'qa.tool-select':pair('Select tool','고르기 도구',['선택 도구']),
  'qa.tool-hand':pair('Hand tool · drag the board','손 도구 · 끌어서 보드 옮기기',['Hand tool · drag to pan','손 도구 · 드래그로 이동']),
  'qa.panel-left':pair('Show or hide the library','라이브러리 접기와 펴기',['Toggle the library panel','라이브러리 패널 접기/펼치기','패널','사이드바','접기']),
  'qa.panel-right':pair('Show or hide the inspector','인스펙터 접기와 펴기',['Toggle the inspector panel','인스펙터 패널 접기/펼치기','패널','사이드바','접기']),
  'qa.panels-all':pair('Hide or show both panels','양쪽 패널 접기와 펴기',['패널','사이드바','접기']),
  'qa.card-props':pair('Show properties','속성 보기',['properties','inspector','design','인스펙터']),
  'qa.card-code':pair('Show code','코드 보기',['code','dev','handoff','markup','개발','핸드오프','마크업','dev mode','개발 모드']),
  'qa.theme':pair('Theme · {name}','테마 · {name}',['theme','테마']),
  'find.theme-system':pair('Match the system','시스템 설정 따르기',['match the system','시스템 설정 따르기','mac','auto','자동']),
  'find.theme-light':pair('Light','밝게',['light','밝게','라이트','밝은','paper','페이퍼']),
  'find.theme-dark':pair('Dark','어둡게',['dark','어둡게','다크','어두운','night','midnight','미드나이트']),
  'qa.preview':pair('Preview','미리보기',['Preview the page (no scripts, same HTML as export)','페이지 미리보기 (스크립트 없음, export와 동일 HTML)']),
  'qa.agent-connect':pair('Connect an agent','에이전트 연결',['agent','에이전트','연결']),
  'qa.agent':pair('Assembly console','조립 콘솔',['agent','에이전트','brief & run log','브리프·실행 기록']),
  'qa.export':pair('Export','내보내기',['Export handoff (ZIP, prompt, DESIGN.md, SCENE.json)','핸드오프 내보내기 (ZIP, 프롬프트, DESIGN.md, SCENE.json)','zip','handoff','핸드오프']),
  'qa.download-page-html':pair('Save the picked page as HTML','고른 페이지를 HTML 파일로 저장',['html']),
  'qa.save':pair('Save a backup file','백업 파일로 저장',['Save a backup file (.aphrodite.json)','백업 파일로 저장 (.aphrodite.json)','Save project file','프로젝트 파일 저장']),
  'qa.language':pair('Language','언어',['Language / 언어']),
  'qa.content-language':pair('Content language','콘텐츠 언어',['Content language settings','콘텐츠 언어 설정']),
  'qa.tour':pair('Show the tour again','둘러보기 다시 보기',['Show the editor tour again','에디터 둘러보기 다시 보기']),
  'qa.welcome':pair('Show the welcome sheet again','환영 화면 다시 보기'),
  'qa.home':pair('All boards','보드 목록으로',['All boards (home)','보드 목록(홈)','All projects (home)','프로젝트 목록(홈)']),
  'qa.search':pair('Find a block by name','블록 이름으로 찾기',['Find a component','컴포넌트 검색']),
  'qa.autofill':pair('Get Vibe · fill sample copy and images','Get Vibe · 샘플 문구와 그림 채우기',['vibe','바이브','분위기','샘플']),
  'qa.systems':pair('Choose a design system','디자인 시스템 고르기',['Choose design system (applies to every page)','디자인 시스템 선택 (모든 페이지 적용)','ds','design system','디자인 시스템','디자인시스템','토큰']),
  'qa.theme-review':pair('Compare colour and font drafts','색·글꼴 초안 견주기',['Compare color & font drafts','색상·폰트 초안 비교']),
  'qa.explorer':pair('Add a block','블록 넣기',['Compare components across design systems (catalog)','DS별 컴포넌트 비교 (카탈로그)','ds','design system','디자인 시스템','디자인시스템','토큰']),
  'qa.reference':pair('Three directions from a reference','레퍼런스로 3안 만들기',['Reference image · analyze · 3 directions','레퍼런스 이미지 · 분석 · 3안 비교','레퍼런스','참고','이미지','3안']),
  'qa.archive':pair('Open the Archive','Archive 열기',['Open the Archive (saved references)','Archive 열기 (모아 둔 레퍼런스)','archive','아카이브','레퍼런스','참고']),
  'qa.add':pair('Add {name}','{name} 추가'),
  // 빠른 실행: why a row cannot run now
  'why.undo':pair('There is nothing to undo yet.','아직 되돌릴 것이 없어요.'),
  'why.redo':pair('There is nothing to redo.','다시 할 것이 없어요.'),
  'why.page':pair('Put a page on the board first.','보드에 페이지를 먼저 올려 주세요.'),
  // the properties card
  'card.tabs':pair('Properties and code','속성과 코드'),
  'card.props':pair('Properties','속성'),
  'card.code':pair('Code','코드'),
  'card.codeOffMedia':pair('A picture or a video has no code. Pick a page to see its HTML and CSS variables.','그림이나 영상에는 코드가 없어요. 페이지를 고르면 HTML과 CSS 변수가 보여요.'),
  // 보기 전용
  'lock.name':pair('View only','보기 전용'),
  'lock.says':pair('Your own hands cannot change the board. An agent\'s edits follow its connection setting.','내 손으로는 고쳐지지 않아요. 에이전트의 편집은 연결 설정을 따라요.'),
  'lock.held':pair('View only is on, so nothing was changed. Turn it off from the board name menu or Quick actions.','보기 전용이라 고치지 않았어요. 보드 이름 메뉴나 빠른 실행에서 끌 수 있어요.'),
  'lock.on':pair('View only is on. Your own hands cannot change the board.','보기 전용을 켰어요. 내 손으로는 고쳐지지 않아요.'),
  'lock.off':pair('View only is off.','보기 전용을 껐어요.'),
  'qa.view-only':pair('View only','보기 전용',['lock','read only','잠금','읽기 전용']),
  // the help menu's first row
  'help.quick':pair('Keyboard shortcuts and Quick actions','키보드 단축키와 빠른 실행'),
} as const satisfies Record<string,Word>;
export type WordKey=keyof typeof words;

/** One word in the given language, with each {name} filled. */
export function word(key:WordKey,language:Language,fill:Record<string,string>={}):string{
  return words[key][language].replace(/\{(\w+)\}/g,(m,name:string)=>name in fill?fill[name]:m);
}
/** What a row is found by besides its shown name: both languages and the older names. */
export function findWords(key:WordKey):string[]{const w:Word=words[key];return [w.en,w.ko,...(w.find??[])];}
