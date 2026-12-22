import type {Language} from '../i18n';
/**
 * Sentences the app shares with agents and saved files still say "project": the library's and the board reader's errors, the
 * desktop's, a design system's description. Agents read them word for word, so they stay; a person reads "board", so they are
 * said that way where a person sees them (0.3-L5 fix 1). Only these, whole, so a file name such as project.aphrodite.json is
 * never touched.
 */
const said:readonly [string,string][]=[
  ['프로젝트는 20MB 이하여야 합니다.','보드는 20MB 이하여야 합니다.'],
  ['지원하지 않는 프로젝트 형식입니다.','지원하지 않는 보드 형식입니다.'],
  ['프로젝트 참조가 올바르지 않습니다.','보드 참조가 올바르지 않습니다.'],
  ['프로젝트 메타데이터가 올바르지 않습니다.','보드 메타데이터가 올바르지 않습니다.'],
  ['프로젝트 보관함이 너무 큽니다.','보드 보관함이 너무 큽니다.'],
  ['프로젝트 보관함 형식을 읽지 못했습니다.','보드 보관함 형식을 읽지 못했습니다.'],
  ['프로젝트를 파일로 내보내주세요.','보드를 파일로 내보내주세요.'],
  ['중복 프로젝트 ID가 있습니다.','중복 보드 ID가 있습니다.'],
  ['최대 200개 프로젝트를 지원합니다.','최대 200개 보드를 지원합니다.'],
  ['the saved projects could come to','the saved boards could come to'],
  ['ask the person to export or remove a project.','ask the person to export or remove a board.'],
  ['With the files it names listed, this project would be','With the files it names listed, this board would be'],
  ['; a project holds at most','; a board holds at most'],
  ['Invalid project assembly shelf','Invalid board assembly shelf'],
  ['Project changed since preview. Create a new preview.','Board changed since preview. Create a new preview.'],
  ['Workspace exceeds 40MB; export large projects','Workspace exceeds 40MB; export large boards'],
  ['Project changed. Reopen the vault after saving.','Board changed. Reopen the vault after saving.'],
  ['Official React adapters + project tokens','Official React adapters + board tokens'],
  ['adapted with project-owned tokens','adapted with board-owned tokens'],
  ['Aphrodite original project preset.','Aphrodite original board preset.'],
  ['Other values retain prior project decisions.','Other values retain prior board decisions.'],
  ['Project-owned HTML/CSS','Board-owned HTML/CSS'],
  ['프로젝트를 찾지 못했습니다.','보드를 찾지 못했습니다.'],
  ['There is work that could not be saved. Save the project to a file first.','There is work that could not be saved. Keep it with Save a backup file first.'],
  ['저장하지 못한 작업이 있습니다. 먼저 Save project로 내보내주세요.','저장하지 못한 작업이 있습니다. 먼저 "백업 파일로 저장"으로 보드를 파일로 남겨 주세요.'],
  ['Projects kept arriving in this workspace','Boards kept arriving in this workspace'],
  ['이 작업 공간에 프로젝트가 계속 들어와','이 작업 공간에 보드가 계속 들어와'],
  [' Its projects could not be put back; they are in ',' Its boards could not be put back; they are in '],
  [' 프로젝트를 되돌리지 못했습니다. ',' 보드를 되돌리지 못했습니다. '],
  ['Project changed. Select the reference again.','Board changed. Select the reference again.'],
  ['미리보기 이후 프로젝트가 바뀌었습니다.','미리보기 이후 보드가 바뀌었습니다.'],
  ['프로젝트 저장 실패','보드 저장 실패'],
  ['문구는 프로젝트 설명에서 가져옵니다.','문구는 보드 설명에서 가져옵니다.'],
  ['프로젝트 설명을 사용합니다.','보드 설명을 사용합니다.'],
];
/** The sentences above and beside them that are thrown in Korean only, as an English screen says them: agents still read them as thrown (0.3-SF). One that holds another comes before it. */
const english:readonly [string,string][]=[
  ['보드는 20MB 이하여야 합니다.','A board can be at most 20 MB.'],
  ['지원하지 않는 보드 형식입니다.','This is not a board this app can read.'],
  ['디자인 토큰 형식이 올바르지 않습니다.','Its design tokens are not in a form this app can read.'],
  ['페이지 제안 형식이 올바르지 않습니다.','A page proposal in it is not in a form this app can read.'],
  ['페이지 형식이 올바르지 않습니다','A page in it is not in a form this app can read'],
  ['Get Vibe 기록이 올바르지 않습니다.','Its Get Vibe record is not in a form this app can read.'],
  ['레퍼런스 분석 기록이 올바르지 않습니다.','Its reference analysis is not in a form this app can read.'],
  ['블록 형식이 올바르지 않습니다.','A block in it is not in a form this app can read.'],
  ['블록 변형이 올바르지 않습니다.','A variant or option of a block in it is not one this app knows.'],
  ['라이브러리 또는 레이아웃 설정이 올바르지 않습니다.','A library or layout setting in it is not one this app knows.'],
  ['프레임 중첩이 올바르지 않습니다 (순환/누락/깊이 초과).','Its layout is nested in a way this app cannot draw.'],
  ['보드 참조가 올바르지 않습니다.','It names a page it does not have.'],
  ['DESIGN.md는 200KB 이하여야 합니다.','DESIGN.md can be at most 200 KB.'],
  ['primary: #RRGGBB 같은 명시적인 색상 토큰을 찾지 못했습니다. 원본 형식을 확인해주세요.','No colour written out, such as primary: #RRGGBB, was found. Check the original file.'],
  ['보드 메타데이터가 올바르지 않습니다.','The details kept about a board are not in a form this app can read.'],
  ['보드 보관함이 너무 큽니다. 원본은 보존됩니다.','The library is too large to open. The saved file is left as it is.'],
  ['보드 보관함이 너무 큽니다. 보드를 파일로 내보내주세요.','The library is too large to save. Save some boards as files.'],
  ['보드 보관함 형식을 읽지 못했습니다.','The library is not in a form this app can read.'],
  ['중복 보드 ID가 있습니다.','Two boards have the same id.'],
  ['최대 200개 보드를 지원합니다.','The library holds 200 boards at most.'],
  ['보드를 찾지 못했습니다.','This board could not be found.'],
  ['미리보기 이후 보드가 바뀌었습니다. 다시 Preview하세요.','The board changed after this preview. Preview it again.'],
  ['보드 저장 실패','The board could not be saved.'],
];
/** The desktop's short errors, said as board only when one is the whole message: a name a person typed can hold the same words (0.3-L5 fix 2). */
const whole:ReadonlyMap<string,string>=new Map([['Save a project first','Save a board first'],['Unknown project','Unknown board']]);
/** A shared sentence as a person reads it, on a screen in `language`. */
export function boardWords(text:string,language:Language='ko'):string{
  if(whole.has(text))return whole.get(text)!;
  for(const [shared,person] of said)text=text.split(shared).join(person);
  if(language==='en')for(const [korean,person] of english)text=text.split(korean).join(person);
  return text;
}
