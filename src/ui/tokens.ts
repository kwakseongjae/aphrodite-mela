/**
 * The app's own look: the one source for its colours, type, space, shape and control sizes.
 *
 * It is a tool that steps back (0.3-TN2): grey without a tint, one blue, one size of text, controls 28 high. The pages on
 * the board carry the colour. This file is not imported by the app; `scripts/build-ui-tokens.mjs` renders it to
 * `src/ui/tokens.css` and to the token table in `docs/UI-SYSTEM.md`, and tests/ui-tokens.test.ts refuses a stylesheet or a
 * table that no longer matches it. Every emitted name is `--ui-` prefixed so nothing an existing screen or a design on the
 * canvas already uses is redefined.
 *
 * Two layers. Primitives are raw values and are never used by a component directly; roles are what
 * components use, and light and dark differ only in the roles. `{name}` in a value is a reference to
 * another token and renders as `var(--ui-name)`.
 */

/**
 * Neutral ramps: grey with no chroma at all, so no tint can be named. Light runs n-0 (white) to n-950; dark has its own
 * ramp, d-0 (deepest) to d-950, because its surfaces sit closer together. Blue is the person's: what is selected, where the
 * keyboard is, and the one main action. Green, amber and red are states only.
 */
export const primitives={
  'n-0':'#FFFFFF','n-50':'#FAFAFA','n-100':'#F4F4F4','n-150':'#ECECEC','n-200':'#E6E6E6','n-300':'#D0D0D0','n-400':'#868686',
  'n-500':'#696969','n-600':'#545454','n-900':'#1C1C1C','n-950':'#111111',
  'd-0':'#1A1A1A','d-50':'#1F1F1F','d-100':'#242424','d-200':'#2B2B2B','d-300':'#303030','d-350':'#333333','d-400':'#3A3A3A',
  'd-500':'#4A4A4A','d-600':'#8A8A8A','d-700':'#A0A0A0','d-800':'#B8B8B8','d-950':'#EDEDED',
  'floor-light':'#EFEFEF','floor-dark':'#1A1A1A',
  'blue-700':'#0059DB','blue-600':'#0A5FE0','blue-500':'#0A6CFF','blue-300':'#79AEFF','blue-soft-light':'#E5F0FF','blue-soft-dark':'#1B3152',
  'ok-600':'#2F7A4A','ok-300':'#7CC395','ok-soft-light':'#E4F2E8','ok-soft-dark':'#1B3422',
  'warn-600':'#8F5A0F','warn-300':'#E8B45E','warn-soft-light':'#FFF1CC','warn-soft-dark':'#402C12',
  'danger-600':'#BA362E','danger-300':'#F07F77','danger-soft-light':'#FCEBEA','danger-soft-dark':'#4A2321',
  white:'#FFFFFF',
} as const;

/** Type, space, shape, control sizes and motion: the same in both themes. */
export const scale={
  'font-sans':'"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
  'font-mono':'"Geist Mono Variable", "Pretendard Variable", ui-monospace, "SF Mono", Menlo, monospace',
  'text-11':'11px','lh-11':'16px','text-12':'12px','lh-12':'16px','lh-text':'18px','text-13':'13px','lh-13':'18px',
  'w-regular':'400','w-medium':'500',
  'space-1':'4px','space-2':'8px','space-3':'12px','space-4':'16px','space-5':'24px','space-6':'32px','space-7':'48px',
  'radius-1':'5px','radius-2':'6px','radius-3':'8px','radius-4':'10px','radius-pill':'999px',
  hairline:'1px',ring:'2px',
  'control-xs':'24px','control-sm':'28px','control-md':'28px','control-lg':'32px','bar-h':'40px',
  'icon-12':'12px','icon-14':'14px','icon-16':'16px','icon-20':'20px','icon-stroke':'1.5','icon-stroke-xs':'2',
  'switch-w':'26px','switch-h':'16px','switch-knob':'12px','dot':'6px','dot-sm':'6px','avatar':'18px',
  'composer-min-h':'112px','composer-sm-min-h':'64px','composer-lg-min-h':'152px',
  'modal-w':'420px','modal-w-md':'560px','modal-w-lg':'600px','modal-w-xl':'960px','strip-h':'32px',
  'home-side-w':'220px','card-min-w':'256px',
  'thumb-w':'28px','thumb-h':'20px','handle':'7px',
  'disabled-opacity':'0.4','danger-hover':'brightness(0.92)','danger-press':'brightness(0.84)',
  ease:'cubic-bezier(.2, 0, 0, 1)','dur-fast':'120ms',dur:'200ms',
  'dur-tip':'100ms','dur-pop':'140ms','dur-thumb':'180ms','dur-move':'220ms',
  'key':'18px','notice-room':'76px','quick-w':'560px','quick-top':'104px','quick-list-h':'440px','pop-w':'200px','pop-max-w':'320px','tip-max-w':'280px',
} as const;

/**
 * Two roles keep what is not the app's own look the same in both themes (0.3-L5): bg-paper is the sheet a reference poster
 * sits on, as bg-page is white; bg-media is the ink behind a picture or video, so a transparent one looks the same in both.
 * bg-field is what a control is filled with: a field and a second button have a fill and no outline. bg-thumb is the chosen
 * side of a two-way control on that fill, lighter than it in both themes. logo-ink turns a maker's black logo white on the
 * dark theme, as the maker's own white file is.
 */
type Roles=Record<string,string>;
const light:Roles={
  'color-scheme':'light','logo-ink':'none',
  'bg-app':'{n-50}','bg-panel':'{n-0}','bg-raised':'{n-0}','bg-sunken':'{n-100}','bg-field':'{n-100}','bg-thumb':'{n-0}','bg-page':'{white}','bg-paper':'{n-100}','bg-media':'{n-900}','bg-canvas':'{floor-light}',
  'bg-hover':'{n-100}','bg-active':'{n-150}','bg-inverse':'{n-900}','line':'{n-200}','line-strong':'{n-300}','edge-control':'{n-400}',
  'text-1':'{n-900}','text-2':'{n-600}','text-3':'{n-500}','text-inverse':'{n-50}',
  accent:'{blue-500}','accent-hover':'{blue-700}','accent-pressed':'{blue-700}','accent-soft':'{blue-soft-light}','accent-text':'{blue-600}','on-accent':'{white}',
  select:'{blue-500}','select-soft':'{blue-soft-light}','select-text':'{blue-600}','on-select':'{white}',
  agent:'{n-600}','agent-soft':'{n-100}','agent-text':'{n-600}','on-agent':'{white}','mark':'{n-500}',
  'ok-text':'{ok-600}','ok-soft':'{ok-soft-light}','warn-text':'{warn-600}','warn-soft':'{warn-soft-light}',
  danger:'{danger-600}','danger-soft':'{danger-soft-light}','danger-text':'{danger-600}','danger-line':'{danger-600}','on-danger':'{white}',
  focus:'{blue-500}','focus-inverse':'{blue-300}','knob':'{n-0}',
  scrim:'rgb(0 0 0 / 0.2)',
  'shadow-panel':'0 1px 2px rgb(0 0 0 / 0.04), 0 2px 8px rgb(0 0 0 / 0.06)',
  'shadow-window':'0 2px 4px rgb(0 0 0 / 0.04), 0 8px 24px rgb(0 0 0 / 0.12)',
  'shadow-frame':'0 0 0 1px rgb(0 0 0 / 0.05)',
  'shadow-press':'inset 0 0 0 1px rgb(0 0 0 / 0.1)',
  'shadow-knob':'0 1px 1px rgb(0 0 0 / 0.12)',
  'shadow-seg':'0 0 0 1px {line}',
  'swatch-edge':'rgb(0 0 0 / 0.12)',
};
const dark:Roles={
  'color-scheme':'dark','logo-ink':'invert(1)',
  'bg-app':'{d-50}','bg-panel':'{d-100}','bg-raised':'{d-200}','bg-sunken':'{d-0}','bg-field':'{d-350}','bg-thumb':'{d-500}','bg-page':'{white}','bg-paper':'{n-100}','bg-media':'{n-900}','bg-canvas':'{floor-dark}',
  'bg-hover':'{d-300}','bg-active':'{d-400}','bg-inverse':'{d-950}','line':'{d-400}','line-strong':'{d-500}','edge-control':'{d-600}',
  'text-1':'{d-950}','text-2':'{d-800}','text-3':'{d-700}','text-inverse':'{d-50}',
  accent:'{blue-500}','accent-hover':'{blue-700}','accent-pressed':'{blue-700}','accent-soft':'{blue-soft-dark}','accent-text':'{blue-300}','on-accent':'{white}',
  select:'{blue-500}','select-soft':'{blue-soft-dark}','select-text':'{blue-300}','on-select':'{white}',
  agent:'{d-800}','agent-soft':'{d-350}','agent-text':'{d-800}','on-agent':'{n-950}','mark':'{d-700}',
  'ok-text':'{ok-300}','ok-soft':'{ok-soft-dark}','warn-text':'{warn-300}','warn-soft':'{warn-soft-dark}',
  danger:'{danger-600}','danger-soft':'{danger-soft-dark}','danger-text':'{danger-300}','danger-line':'{danger-300}','on-danger':'{white}',
  focus:'{blue-300}','focus-inverse':'{blue-500}','knob':'{white}',
  scrim:'rgb(0 0 0 / 0.5)',
  'shadow-panel':'0 2px 8px rgb(0 0 0 / 0.24)',
  'shadow-window':'0 8px 24px rgb(0 0 0 / 0.4)',
  'shadow-frame':'0 0 0 1px rgb(255 255 255 / 0.06)',
  'shadow-press':'inset 0 0 0 1px rgb(0 0 0 / 0.2)',
  'shadow-knob':'0 1px 1px rgb(0 0 0 / 0.3)',
  'shadow-seg':'0 0 0 1px {d-500}',
  'swatch-edge':'rgb(255 255 255 / 0.14)',
};
export const themes={light,dark};
export type Theme=keyof typeof themes;

/**
 * Every foreground a component puts on a background, with the contrast it must reach in both themes:
 * 4.5 for text, 3 for large text and for graphics that carry meaning (WCAG 2.1, 1.4.3 and 1.4.11).
 * tests/ui-contrast.test.ts reads the pairs the parts actually draw off the stylesheet and fails on one
 * that is not here, or is here at a lower minimum than the way it is drawn needs.
 *
 * A pair at 3 is for graphics only, unless it is marked `meta`: then text in a placeholder or in meta
 * that repeats something said elsewhere (a count, a shortcut, a time) may use it too. The test names
 * those selectors. Anything else a person must read to act is text, at 4.5.
 *
 * `short` names a theme where the value is known to fall under its minimum, and why that is tolerated
 * for now. The test fails if such a pair starts passing, so a fix also removes the note.
 */
export const pairs:{fg:string,bg:string,min:4.5|3,meta?:true,use:string,short?:Partial<Record<'light'|'dark',string>>}[]=[
  {fg:'text-1',bg:'bg-panel',min:4.5,use:'본문, 제목'},
  {fg:'text-1',bg:'bg-app',min:4.5,use:'사이드바 본문'},
  {fg:'text-1',bg:'bg-raised',min:4.5,use:'모달, 메뉴'},
  {fg:'text-1',bg:'bg-sunken',min:4.5,use:'칸 안, 띠'},
  {fg:'text-1',bg:'bg-hover',min:4.5,use:'마우스를 올린 버튼, 칩, 줄'},
  {fg:'text-1',bg:'bg-active',min:4.5,use:'현재 줄, 눌린 버튼'},
  {fg:'text-1',bg:'select-soft',min:4.5,use:'선택한 줄, 선택 알약'},
  {fg:'text-1',bg:'agent-soft',min:4.5,use:'에이전트가 바꾼 줄, 에이전트 띠'},
  {fg:'text-1',bg:'ok-soft',min:4.5,use:'성공 띠 제목'},
  {fg:'text-1',bg:'warn-soft',min:4.5,use:'주의 띠 제목'},
  {fg:'text-1',bg:'danger-soft',min:4.5,use:'위험 띠 제목'},
  {fg:'text-2',bg:'bg-panel',min:4.5,use:'설명, 메타'},
  {fg:'text-2',bg:'bg-raised',min:4.5,use:'모달 설명'},
  {fg:'text-3',bg:'bg-raised',min:4.5,use:'끌고 있는 줄의 메타'},
  {fg:'text-2',bg:'bg-sunken',min:4.5,use:'입력 칸 안, 썸네일 바탕'},
  {fg:'text-2',bg:'bg-app',min:4.5,use:'사이드바'},
  {fg:'text-2',bg:'bg-hover',min:4.5,use:'마우스를 올린 줄의 메타, 눌린 세그먼트, 칩의 아이콘'},
  {fg:'text-2',bg:'bg-active',min:4.5,use:'현재 줄 · 눌린 줄의 메타와 꼬리표, 눌린 칩 · 줄의 아이콘'},
  {fg:'text-2',bg:'select-soft',min:4.5,use:'선택한 줄의 메타와 아이콘'},
  {fg:'text-2',bg:'ok-soft',min:4.5,use:'성공 띠 설명'},
  {fg:'text-2',bg:'warn-soft',min:4.5,use:'주의 띠 설명'},
  {fg:'text-2',bg:'danger-soft',min:4.5,use:'위험 띠 설명'},
  {fg:'text-2',bg:'agent-soft',min:4.5,use:'에이전트 띠 설명'},
  {fg:'text-3',bg:'bg-panel',min:4.5,use:'자리 표시, 되풀이하는 메타, 선택 상자 화살표 · 점 · 호버 테두리'},
  {fg:'text-3',bg:'bg-hover',min:4.5,use:'마우스를 올린 조용한 선택 상자의 화살표'},
  {fg:'text-3',bg:'bg-sunken',min:4.5,use:'알약 안의 점'},
  {fg:'text-3',bg:'ok-soft',min:3,use:'성공 알약 안의 점 (그래픽)'},
  {fg:'text-3',bg:'warn-soft',min:3,use:'주의 알약 안의 점 (그래픽)'},
  {fg:'text-3',bg:'danger-soft',min:3,use:'위험 알약 안의 점 (그래픽)'},
  {fg:'text-3',bg:'agent-soft',min:3,use:'에이전트 알약 안의 점 (그래픽)'},
  {fg:'text-3',bg:'select-soft',min:3,use:'선택 알약 안의 점 (그래픽)'},
  {fg:'text-3',bg:'accent-soft',min:3,use:'강조 알약 안의 점 (그래픽)'},
  {fg:'text-inverse',bg:'bg-inverse',min:4.5,use:'알림(토스트)'},
  {fg:'on-accent',bg:'accent',min:4.5,use:'주 버튼, 보내기'},
  {fg:'on-accent',bg:'accent-hover',min:4.5,use:'마우스를 올린 주 버튼, 보내기'},
  {fg:'on-accent',bg:'accent-pressed',min:4.5,use:'눌린 주 버튼, 보내기'},
  {fg:'accent-text',bg:'bg-panel',min:4.5,use:'강조 글자, 링크'},
  {fg:'accent-text',bg:'accent-soft',min:4.5,use:'현재 도구, 강조 알약'},
  {fg:'on-select',bg:'select',min:4.5,use:'선택 크기 표시'},
  {fg:'select',bg:'bg-canvas',min:3,use:'선택선 (그래픽)'},
  {fg:'select',bg:'bg-panel',min:3,use:'선택 점 (그래픽)'},
  {fg:'focus',bg:'bg-panel',min:3,use:'키보드 포커스 고리, 포커스 받은 입력 칸 테두리 (그래픽)'},
  ...['bg-app','bg-raised','bg-sunken','bg-field','bg-hover','bg-active','bg-thumb','bg-canvas','select-soft','agent-soft','ok-soft','warn-soft','danger-soft'].map(bg=>({fg:'focus',bg,min:3 as const,use:'키보드 포커스 고리가 놓이는 바탕 (그래픽, 손으로 적음)'})),
  {fg:'focus-inverse',bg:'bg-inverse',min:3,use:'알림 위의 키보드 포커스 고리 (그래픽, outline이라 손으로 적음)'},
  // The two soft fills a person may meet without a line (review of 0.3-TN2, M14): each says what it is a second way.
  {fg:'bg-field',bg:'bg-panel',min:3,use:'속성 카드의 작은 수 칸과 그 바탕 (그래픽, 손으로 적음)',short:{
    light:'옅은 채움이다. 글자표(W)와 수, 펼침 화살표가 바꿀 수 있는 칸임을 함께 알린다.',
    dark:'옅은 채움이다. 글자표(W)와 수, 펼침 화살표가 바꿀 수 있는 칸임을 함께 알린다.'}},
  {fg:'bg-active',bg:'bg-app',min:3,use:'고른 줄과 그 바탕 (그래픽, 손으로 적음)',short:{
    light:'옅은 채움이다. 고른 줄은 글자 굵기 500이 두 번째 표시다.',
    dark:'옅은 채움이다. 고른 줄은 글자 굵기 500이 두 번째 표시다.'}},
  {fg:'accent',bg:'bg-panel',min:3,use:'켜진 스위치, 연결된 카드 테두리, 강조 점 (그래픽)'},
  {fg:'on-agent',bg:'agent',min:4.5,use:'에이전트 이름표'},
  {fg:'agent',bg:'bg-panel',min:3,use:'에이전트 점 (그래픽)'},
  {fg:'agent-text',bg:'bg-panel',min:4.5,use:'에이전트 상태 글자'},
  {fg:'agent-text',bg:'agent-soft',min:4.5,use:'에이전트 알약'},
  {fg:'agent-text',bg:'bg-raised',min:4.5,use:'편집 허용 요청 창의 "에이전트 · MCP"'},
  {fg:'mark',bg:'bg-panel',min:4.5,use:'목록 머리의 수, 화면 머리의 수'},
  {fg:'accent',bg:'bg-sunken',min:3,use:'진행 막대의 채움 (그래픽)'},
  {fg:'text-1',bg:'bg-field',min:4.5,use:'입력 칸 · 글 상자 · 선택 상자의 글, 보조 버튼'},
  {fg:'text-2',bg:'bg-field',min:4.5,use:'고르지 않은 세그먼트 · 탭, 검색 줄의 글과 아이콘, 바꿀 수 있는 수의 글자표'},
  {fg:'text-3',bg:'bg-field',min:4.5,use:'입력 칸의 자리 표시와 아이콘, 비활성 입력'},
  {fg:'text-1',bg:'bg-thumb',min:4.5,use:'고른 세그먼트 · 탭'},
  {fg:'text-3',bg:'bg-app',min:4.5,use:'위 줄(띠)의 점'},
  {fg:'agent-text',bg:'bg-app',min:4.5,use:'위 줄(띠)의 "변경 N개"'},
  {fg:'agent',bg:'bg-app',min:3,use:'위 줄(띠)의 에이전트 점 (그래픽, 점의 색은 변형 클래스라 손으로 적음)'},
  {fg:'agent',bg:'agent-soft',min:3,use:'에이전트 알약 안의 에이전트 점 (그래픽, 손으로 적음)'},
  {fg:'agent-text',bg:'warn-soft',min:4.5,use:'주의 띠 안의 "변경 N개"'},
  {fg:'agent-text',bg:'danger-soft',min:4.5,use:'폴더 없음 띠 안의 "변경 N개"'},
  {fg:'danger-text',bg:'bg-raised',min:4.5,use:'메뉴의 위험 항목'},
  {fg:'edge-control',bg:'bg-panel',min:3,use:'입력 칸 테두리, 꺼진 스위치 막대, 칩 테두리, 선택지 카드의 동그라미, 체크 상자, 마우스를 올린 선택지 · 보드 카드 테두리 (그래픽)'},
  {fg:'edge-control',bg:'bg-app',min:3,use:'홈 옆 목록의 꺼진 스위치 막대 (그래픽, 손으로 적음)'},
  {fg:'edge-control',bg:'bg-field',min:3,use:'입력 칸 테두리와 그 안의 채움 (그래픽, 손으로 적음)'},
  {fg:'edge-control',bg:'bg-raised',min:3,use:'모달 위 선택지 카드 · 체크 상자 테두리 (그래픽, 시트가 바탕을 말하지 않아 손으로 적음)'},
  {fg:'edge-control',bg:'bg-sunken',min:3,use:'가라앉은 바탕 위 체크 상자 (그래픽)'},
  {fg:'text-1',bg:'bg-canvas',min:4.5,use:'보드 위 틀 이름'},
  {fg:'text-2',bg:'bg-canvas',min:4.5,use:'보드 위 틀 머리줄, 그 아이콘과 눈 단추'},
  {fg:'text-3',bg:'bg-canvas',min:4.5,use:'보드 위 틀 크기(되풀이하는 메타)'},
  {fg:'select-text',bg:'bg-canvas',min:4.5,use:'선택된 틀의 이름'},
  {fg:'select-text',bg:'bg-panel',min:4.5,use:'이름으로 고른 보드 페이지의 이름'},
  {fg:'select',bg:'bg-page',min:3,use:'선택 테두리와 손잡이, 페이지 위 (그래픽, 시트가 읽지 못해 손으로 적음)'},
  {fg:'agent',bg:'bg-canvas',min:3,use:'에이전트가 고친 틀의 짙은 테두리 (그래픽, outline이라 손으로 적음)'},  {fg:'ok-text',bg:'bg-panel',min:4.5,use:'성공 점, 성공 글자'},
  {fg:'ok-text',bg:'ok-soft',min:4.5,use:'성공 알약'},
  {fg:'ok-text',bg:'bg-raised',min:3,use:'성공 체크 (그래픽)'},
  {fg:'warn-text',bg:'bg-panel',min:4.5,use:'주의 점(저장 안 됨)'},
  {fg:'warn-text',bg:'warn-soft',min:4.5,use:'주의 알약'},
  {fg:'danger-text',bg:'danger-soft',min:4.5,use:'위험 알약, 오류 설명'},
  {fg:'danger-text',bg:'bg-panel',min:4.5,use:'입력 오류 설명'},
  {fg:'danger-text',bg:'bg-sunken',min:4.5,use:'에이전트 패널의 잠긴 권한'},
  {fg:'danger-line',bg:'bg-panel',min:3,use:'입력 오류 테두리 (그래픽)'},
  {fg:'on-danger',bg:'danger',min:4.5,use:'위험 버튼'},
];

const ref=(value:string)=>value.replace(/\{([\w-]+)\}/g,(_,name)=>`var(--ui-${name})`);

/** A role or primitive as the hex it ends at in one theme, or undefined when it is not a plain colour. */
export function resolve(theme:Theme,name:string):string|undefined{
  const roles:Roles=themes[theme];
  let value:string|undefined=name in roles?roles[name]:(primitives as Record<string,string>)[name];
  for(let i=0;i<8&&value;i++){
    const next:RegExpMatchArray|null=value.match(/^\{([\w-]+)\}$/);
    if(!next)break;
    value=next[1] in roles?roles[next[1]]:(primitives as Record<string,string>)[next[1]];
  }
  return value&&/^#[0-9a-f]{6}$/i.test(value)?value:undefined;
}

const block=(selector:string,entries:Record<string,string>,indent='')=>
  `${indent}${selector} {\n${Object.entries(entries).map(([name,value])=>`${indent}  --ui-${name}: ${ref(value)};`).join('\n')}\n${indent}}\n`;

export function tokensCss(){
  return [
    '/* Generated from src/ui/tokens.ts by scripts/build-ui-tokens.mjs. Do not edit: change the source and run the script. */\n',
    block(':root',{...primitives,...scale}),
    block(':root, [data-theme="light"]',light),
    block('[data-theme="dark"]',dark),
    `@media (prefers-color-scheme: dark) {\n${block(':root:not([data-theme="light"])',dark,'  ')}}\n`,
  ].join('\n');
}

/** The token table in docs/UI-SYSTEM.md, between its two markers. */
export function tokensDoc(){
  const cell=(value:string)=>`\`${value.replace(/\|/g,'\\|')}\``;
  const rows=[
    '| 토큰 | 밝은 판 | 어두운 판 |','|---|---|---|',
    ...Object.keys(light).map(name=>`| \`--ui-${name}\` | ${cell(light[name])}${resolve('light',name)&&light[name]!==resolve('light',name)?` ${resolve('light',name)}`:''} | ${cell(dark[name])}${resolve('dark',name)&&dark[name]!==resolve('dark',name)?` ${resolve('dark',name)}`:''} |`),
  ];
  const fixed=['| 토큰 | 값 |','|---|---|',...Object.entries({...primitives,...scale}).map(([name,value])=>`| \`--ui-${name}\` | ${cell(value)} |`)];
  return ['### 역할 (판마다 다름)','',...rows,'','### 원값과 단계 (두 판 공통)','',...fixed,''].join('\n');
}
