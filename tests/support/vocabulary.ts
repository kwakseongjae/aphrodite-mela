import ts from 'typescript';
import {readdirSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';

/**
 * 0.3-N7c (owner 2026-12-09, review 2026-12-10): a page is 페이지 / page and a block is 블록 / block everywhere a person
 * reads, and selecting on the board is 고르다 in Korean, select / selected / selection in English. A sentence says 고르다;
 * the tool is 선택 도구, and no control is named 고르기 but the one that chooses a page (이걸로 고르기). These are the old or
 * other names for those things. A sentence may still hold one only when it names a different thing, written in `kept`
 * with what that thing is.
 */
export const retired={
  ko:[/프레임/,/컴포넌트/,/요소/,/선택(?! ?도구)/,/(?<!이걸로 )고르기(?= ?도구| ·|…|\.\.\.|$)/,/섹션(?! ?페이지)/,/화면/,/지금 (?:페이지|프레임)/],
  en:[/\bframes?\b/i,/\bcomponents?\b/i,/\belements?\b/i,/\bsections?\b(?! pages?)/i,/\bscreens?\b/i,/\bpick(?:s|ed|ing)?\b/i,/shows everything/i],
};

const SCREEN='화면 / screen is the screen itself (the window, the display or what it shows), not a page';
const CHOOSE='선택 is choosing a file, an option or a design system from a list, not selecting on the board; a control for it is named 선택, since 고르기 names choosing a page';
const TEXT='selecting text with the pointer to copy it';
const OPTIONAL='선택 here means optional';
const FRAME_BLOCK='the Frame block (Layout frame), a container block from the library, not a page';
const CONTRACT='the design contract\'s own term (DESIGN.md sections, contract component ids), not a block on the board';
const LIST='pick is choosing one item from a list (a picture, a font, a direction), where it reads naturally';
const SECTION_PAGE='the section page, a kind of page, which keeps its name';
const NOW_PAGE='지금 페이지 is the page open now, not the old name of ⇧2';
const AGENT='written for a coding agent (handoff and capability text); agent-facing English is a later chunk';

export const kept:Record<string,string>={
  // words.ts
  '선택한 스킬과 이름이 같은 다른 폴더가 있어요.':CHOOSE,
  '예전 선택에는 이름만 저장되어 있어요. 이 사본을 선택하려면 스킬을 다시 켜 주세요.':CHOOSE,
  'This is the person’s decision. Use the skill book on your own screen.':SCREEN,
  '사람이 직접 선택하는 일이에요. 화면의 스킬북에서 눌러 주세요.':CHOOSE+'; '+SCREEN,
  '선택은 이 창에 적용했어요. 이 Mac에 저장하지 못했어요.':CHOOSE,
  "This Mac's macOS cannot keep a page inside its frame, so it is not drawn. An agent can still read its words.":'the sandboxed frame (iframe) a page is drawn in, not the page',
  'src/ui/words.ts::섹션':SECTION_PAGE+' (the tag beside a section page in the pages list)',
  'You keep the screen. {undo} takes back an agent’s change like your own.':SCREEN,
  '화면은 그대로 쓰시면 돼요. 에이전트가 고친 것도 {undo}로 되돌려요.':SCREEN,
  '무엇이든 {undo}로 되돌립니다. 화면은 그대로 쓰시면 됩니다.':SCREEN,
  'You see the pages side by side and pick the one that works. Deciding the direction is always yours.':LIST,
  '환영 화면 다시 보기':SCREEN+' (the welcome screen)',
  'This frame cannot hold anything nested deeper. Choose another place to insert.':FRAME_BLOCK,
  '이 프레임에는 더 깊게 중첩할 수 없습니다. 삽입 대상을 바꾸세요.':FRAME_BLOCK,
  '채울 항목을 선택하세요.':CHOOSE,
  'Nest it in a frame or drag its layer handle to change the order. Free placement is set with X and Y. On a narrow screen it stacks in reading order.':FRAME_BLOCK+'; '+SCREEN,
  '프레임으로 중첩하거나 레이어 핸들을 끌어 순서를 변경하세요. 자유 배치는 X/Y로 조정합니다. 좁은 화면에서는 읽기 순서로 쌓입니다.':FRAME_BLOCK+'; '+SCREEN,
  // main.ts
  '복사하지 못했어요. 글을 선택해서 복사해 주세요.':TEXT,
  '복사하지 못했습니다. 경로를 선택해 복사하세요.':TEXT,
  '복사하지 못했습니다. 텍스트를 선택해 복사하세요.':TEXT,
  'Could not save on this device. Keep the board with Save a backup file; the screen stays as it is.':SCREEN,
  '로컬 저장 실패. "백업 파일로 저장"으로 보드를 파일로 남겨 주세요. 현재 화면은 유지됩니다.':SCREEN,
  '초 안에 끝나지 않아 화면을 돌려드립니다. 곧 끝날 수도 있습니다.':SCREEN,
  '그 단계는 지금 페이지와 맞지 않아 건너뛰었습니다.':NOW_PAGE,
  '비워두면 지금 페이지가 칠해지는 값 그대로입니다. 디자인 시스템이 지정하면 그쪽이 이깁니다.':NOW_PAGE,
  'Pick from the fonts on this Mac and freely licensed fonts the app can install.':LIST,
  '이미지 선택':CHOOSE,
  'Parent frame':FRAME_BLOCK,'상위 프레임':FRAME_BLOCK,'Frame layout':FRAME_BLOCK,'프레임 레이아웃':FRAME_BLOCK,'Frame columns':FRAME_BLOCK,'프레임 열':FRAME_BLOCK,
  'Frame gap':FRAME_BLOCK,'프레임 간격':FRAME_BLOCK,'Frame padding':FRAME_BLOCK,'프레임 여백':FRAME_BLOCK,'Frame recipe':FRAME_BLOCK,'프레임 레시피':FRAME_BLOCK,
  'Select a block, then pick a picture.':LIST,
  '카탈로그에서 선반에 담기를 선택하세요.':CHOOSE,
  '돌아가기 · 선택 유지':CHOOSE+' (the catalogue card that was chosen)',
  '유효하지 않은 카탈로그 선택입니다':CHOOSE,
  "Without its scripts it also goes without its forms' addresses, frames inside it, formulas written in MathML, and links to its other pages.":'frames inside an HTML file (iframes), not pages',
  'Missing component coverage':CONTRACT+' (a design system\'s coverage, in an issue proposal)',
  'The file is removed from the folder. Any block still using it shows a gap until you pick another.':LIST,
  'The tokens and component contract of this work. Checking against the full OmD spec is not connected yet.':CONTRACT,
  '현재 작업의 토큰과 컴포넌트 계약입니다. OmD 전체 규격 검증은 아직 연결되지 않았습니다.':CONTRACT,
  'Keep the board as a file and pick it up again any time.':'"pick it up again" is resuming work, not selecting',
  'Material / shadcn / SEED / Astryx를 고르면 지원되는 새 블록에 어댑터가 기본 적용됩니다. 기존 블록은 Implementation에서 선택하세요. Karrot inspired / Toss는 색상 참조 프리셋입니다.':CHOOSE+' (an implementation)',
  'DESIGN.md 또는 디자인 시스템 그래프(.json). 이름이 맞는 색은 화면에 적용하고, 나머지는 보드에 그대로 보관해 왕복해도 잃지 않습니다.':SCREEN,
  // i18n.ts
  '번역 적용: 홈, 편집기 화면, 주요 조작, Get Vibe. 일부 진단·기술 식별자와 에이전트용 aria-label은 영어로 남습니다.':SCREEN+' (the editor\'s screens)',
  '디자인 시스템 선택':CHOOSE,
  // other modules
  '일치하는 블록이 없습니다. 필터를 초기화하거나 다른 카테고리를 선택하세요.':CHOOSE+' (a category)',
  'A screen-first Latin sans with a tall x-height for dense UI.':SCREEN+' (a typeface made for screens)',
  '화면용 라틴 산스. 높은 x-height로 밀집한 UI를 또렷하게 한다.':SCREEN+' (a typeface made for screens)',
  '개를 화면에 적용하고,':SCREEN,
  'Newspaper collage pieces. Use them large on paper, one per screen, never as icons.':SCREEN,
  '신문 콜라주 조각들. 종이 위에 크게, 한 화면에 하나만, 아이콘으로는 쓰지 않습니다.':SCREEN,
  '한 줄에 상품 하나, `제목|가격` 형식입니다. 소개와 행별 이미지는 선택입니다.':OPTIONAL,
  '제목·본문·액션 슬롯입니다. 아이브로우는 선택이며, 미디어는 이미지 또는 캘린더입니다.':OPTIONAL,
  'src/editor/dev-panel.ts::컴포넌트':CONTRACT+' (the Code tab\'s column of contract component ids; the Instance column beside it is the block)',
  '프레임 안으로':FRAME_BLOCK,
  'Layout frame':FRAME_BLOCK+' (its library name)',
  '프레임 중첩이 올바르지 않습니다 (순환/누락/깊이 초과).':FRAME_BLOCK,
  'Invalid frame nesting (cycle, missing parent, or depth exceeded).':FRAME_BLOCK,
  'OCR 문구와 영역 추정은 틀릴 수 있습니다. 선택 전에 확인해주세요.':CHOOSE+' (choosing a copy or picture candidate)',
  'This saves the open board, as it is on screen, as one .json file.':SCREEN,
  '화면에 열린 그대로의 보드를 .json 파일 하나로 받아요.':SCREEN,
  'The screen stopped drawing.':SCREEN,'화면을 그리다가 멈췄어요.':SCREEN,'화면을 다시 그려 보세요. 또 멈추면 보드를 먼저 파일로 받아 두세요.':SCREEN,
  'Workspace sections':'the parts of the home screen, not blocks',
  'Pick your own':LIST+' (a colour)','직접 선택':CHOOSE+' (a colour)','색상 직접 선택':CHOOSE+' (a colour)',
  '이 Mac의 에이전트는 열린 보드의 페이지·블록·토큰을 읽을 수 있습니다. 다른 보드 검색, 창 스크린샷, 편집은 이 스위치를 켜기 전까지 막혀 있습니다. 화면은 내내 사용자 것입니다. 사용자의 입력이 우선하고, 에이전트의 편집도 {undo}로 되돌립니다.':SCREEN+' ("창 스크린샷" and "화면은 내내 사용자 것")',
  'An agent on this Mac can read the open board — its pages, blocks and tokens. Searching across boards, taking a window screenshot, and editing stay off until you turn this on. You keep the screen the whole time: your own typing takes priority, and {undo} undoes an agent edit like any other.':SCREEN,
  '기존 스냅샷은 유지됩니다. 이 화면은 모델 실행이나 문서 지시 자동 실행을 하지 않습니다.':SCREEN,
  // found by the guard after the fixes
  "is an html page, which has no sections. Change it with html_set or html_replace.":AGENT,
  "is a media item, which has no sections; it is a picture or a video.":AGENT,
  "seconds, so the screen is yours again; it may still finish.":SCREEN,
  "'s tokens and real blocks. Pick one and it becomes a new page you can edit.":LIST,
  "is not one of this board's: it may be another board's, from before a frame was resized or moved, or older than the history kept here. Read the contract again, then send the":AGENT,
  "is not in this board's history: it may be another board's, from before a frame was resized or moved, or older than what is kept. Read the contract again and go on from the revision above.":AGENT,
  "oh-my-design/design-md/karrot/DESIGN.md, inspected locally 2026-09-08. SEED product primary, canvas, foreground and radius. Compositions are Aphrodite originals, not official SEED components.":'a design system\'s own components, in the note on where its source came from',
  "oh-my-design/design-md/toss/DESIGN.md, inspected locally 2026-09-08. TDS product primary, canvas and foreground. Radius and layouts are prototype decisions, not official TDS components.":'a design system\'s own components, in the note on where its source came from',
  "This saves the open board, as it is on screen, as one .json file. Pictures and videos placed on the board by themselves, and pictures from the image library, are separate files and are not in it.":SCREEN,
  "화면에 열린 그대로의 보드를 .json 파일 하나로 받아요. 보드에 따로 놓은 그림·영상과 이미지 라이브러리의 그림은 별도 파일이라 들어 있지 않아요.":SCREEN,
  "{undo} undoes any of it. You keep the screen.":SCREEN,
  "이름표를 끌어 페이지를 옮기고, 옆에서 너비를 바꿔요. {pan}를 누른 채 끌거나 휠로 움직이고, {mod}와 휠로 확대해요. {fit}(전체 보기)을 누르면 보드 전체가, {frame}(고른 페이지 맞춤)를 누르면 고른 페이지가 화면에 맞춰져요.":SCREEN,
  'Component states':CONTRACT,'Component-specific radii':CONTRACT,
};

/** Files a person never reads, or reads only as board content, with why. */
export const unread:Record<string,string>={
  'src/agent/':'agent-facing tool text and refusals (a later chunk)',
  'src/vendor/':'vendored preview adapters','src/generated/':'generated data','src/skills/':'the skill catalogue data',
  'src/moa.ts':'sample board content','src/moa-specs.ts':'sample board content','src/moa-runtime.ts':'sample board content','src/moa-render.ts':'sample board content',
  'src/patterns.ts':'sample board content','src/design/decoration-copy.ts':'sample board content','src/design/sample-images.ts':'sample picture names',
  'src/design/vibe-ko.ts':'sample copy Get Vibe writes onto the board','src/design/vibe.ts':'sample copy Get Vibe writes onto the board','src/editor/pointer-lab.ts':'the pointer lab sample page',
  'src/ui/tokens.ts':'notes of the contrast table, rendered nowhere','src/design/contract.ts':'the DESIGN.md text, written in that format\'s own words','src/design/catalog-filter.ts':'search aliases, matched and never shown',
  'src/export.ts':'the handoff text written for a coding agent','src/design/capability-report.ts':'a report written for a coding agent',
};
const isUnread=(f:string)=>Object.keys(unread).some(p=>p.endsWith('/')?f.startsWith(p):f===p);

const quiet=new Set(['fail','Error','TypeError','RangeError','log','warn','error','debug','info']);
const looksLikeProse=(s:string)=>/[가-힣]/.test(s)||/[A-Za-z]{2,}[ ,][ A-Za-z]/.test(s)&&!/^\s*[.#\[:@]|-src |=>|^[a-z-]+(?: [a-z-]+)*$/.test(s);
const shown=(text:string)=>{
  if(!/[<>]/.test(text))return [text];
  const out:string[]=[];
  for(const m of text.matchAll(/>([^<>]*)</g))if(m[1].trim())out.push(m[1]);
  for(const m of text.matchAll(/(?:aria-label|placeholder|data-tip|data-why|title|alt|aria-description)="([^"$]*)"/g))out.push(m[1]);
  for(const m of text.matchAll(/^([^<>]+)</g))if(m[1].trim())out.push(m[1]);
  for(const m of text.matchAll(/>([^<>]+)$/g))if(m[1].trim())out.push(m[1]);
  return out;
};
export type Hit={file:string;line:number;text:string;words:string[]};
export function wordsIn(text:string):string[]{
  const t=text.replace(/\{\w+\}/g,'');
  if(/[가-힣]/.test(t))return retired.ko.filter(r=>r.test(t)).map(String);
  return looksLikeProse(t)?retired.en.filter(r=>r.test(t)).map(String):[];
}
/** Every string a person can read in one source: literals, template pieces, the visible text and readable attributes of markup. */
export function scanSource(file:string,source:string):Hit[]{
  const sf=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true),hits:Hit[]=[];
  const visit=(n:ts.Node):void=>{
    if(ts.isCallExpression(n)||ts.isNewExpression(n)){
      const c=n.expression,name=ts.isIdentifier(c)?c.text:ts.isPropertyAccessExpression(c)?c.name.text:'';
      if(quiet.has(name))return;
      if(name==='pair'&&n.arguments?.[2]&&ts.isArrayLiteralExpression(n.arguments[2])){n.arguments.slice(0,2).forEach(visit);return;}
    }
    if(ts.isPropertyAssignment(n)&&ts.isStringLiteral(n.name)&&/^agent\./.test(n.name.text))return;
    if(ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n)||ts.isTemplateHead(n)||ts.isTemplateMiddle(n)||ts.isTemplateTail(n)){
      for(const piece of shown(n.text)){const text=piece.trim(),words=wordsIn(text);if(words.length)hits.push({file,line:sf.getLineAndCharacterOfPosition(n.getStart()).line+1,text,words});}
    }
    ts.forEachChild(n,visit);
  };
  visit(sf);return hits;
}
export function personFiles(dir='src'):string[]{
  return readdirSync(dir).flatMap(n=>{const p=join(dir,n);return statSync(p).isDirectory()?personFiles(p):/\.(ts|mjs)$/.test(p)&&!/\.d\.mts$/.test(p)&&!isUnread(p)?[p]:[];});
}
/** A kept sentence is found by its text, or by file::text when the text is short enough to mean different things in different places. */
export const isKept=(h:{file:string;text:string})=>`${h.file}::${h.text}` in kept||h.text in kept;
export const scanAll=()=>personFiles().flatMap(f=>scanSource(f,readFileSync(f,'utf8')));
