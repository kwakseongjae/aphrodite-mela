import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {words} from '../src/ui/words';
import {controlText} from '../src/i18n';

const main=readFileSync(new URL('../src/main.ts',import.meta.url),'utf8');
const i18n=readFileSync(new URL('../src/i18n.ts',import.meta.url),'utf8');

const chrome=[
  'Look & feel','Block properties','Layout & nesting','Preview','Export',
  'Approve direction','Keyboard shortcuts','Quick actions','Agent connection',
  'Get Vibe','Choose design system',
  'Selected block','Color palette','Ready to export','Import your DESIGN.md',
  'Add a block','Click to edit · Drag to move the page',
  'Direction, decided.','Like where this is going?','Reference','Manage board',
  'Page options','Block variation','Parent frame','Page root',
];

function escapeRe(value:string){return value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
function wrapped(phrase:string){
  const q=escapeRe(phrase);
  if(Object.entries(words).some(([key,w])=>w.en===phrase&&main.includes("word(\x27"+key+"\x27,")))return true;
  return new RegExp(`(?:ui|control)\\(\\s*['"\`]${q}['"\`]`).test(main)
    || new RegExp(`['"\`]${q}['"\`]\\s*:`).test(i18n);
}

test('controlText maps representative editor chrome labels to Korean and leaves English unchanged',()=>{
  assert.equal(controlText('Preview','ko'),'미리보기');
  assert.equal(controlText('Export','ko'),'내보내기');
  assert.equal(controlText('Approve direction','ko'),'방향 승인');
  assert.equal(controlText('Start from a brief','ko'),'브리프로 시작');
  assert.equal(controlText('Choose design system','ko'),'디자인 시스템 선택');
  assert.equal(controlText('Get Vibe','ko'),'Get Vibe');
  assert.equal(controlText('Draft','ko'),'초안');
  assert.equal(controlText('Filled','ko'),'채움');
  assert.equal(controlText('Preview','en'),'Preview');
  assert.equal(controlText('Approve direction','en'),'Approve direction');
});

test('editor chrome strings are wrapped in ui/control or listed in controls, not bare template text',()=>{
  assert.ok(chrome.length>=25);
  for(const phrase of chrome){
    assert.ok(wrapped(phrase),`expected ${phrase} inside ui(/control( or controls`);
    assert.equal(main.includes(`>${phrase}<`),false,`bare HTML text ${phrase}`);
  }
  for(const gone of ['Assembly console','Pin selected frame','Insert at page root']){
    assert.equal(main.includes(gone),false,`removed assembly chrome ${gone}`);
    assert.equal(i18n.includes(gone),false,`removed assembly control ${gone}`);
  }
});

/** 0.3-N7c: the sentences written outside the catalogue no longer call a page a frame or a picked block a component. */
const retiredPhrases:Record<string,readonly string[]>={
  'src/main.ts':['New frame','A frame is a page','Frame name','Create frame','The frames were tidied','Selected component','Component properties','Component variation','Component state','Component density','Component primary color','Add your first component','Select a component, then','The component was removed','The image was put on the component','Any component still using it','Pick any component','\'새 프레임\'','프레임은 곧 페이지','프레임 이름','프레임 만들기','프레임을 한 줄로','선택한 컴포넌트','컴포넌트 속성','컴포넌트 변형','컴포넌트 상태','컴포넌트 밀도','컴포넌트 메인 색상','첫 컴포넌트','컴포넌트를 선택한 뒤','컴포넌트를 ${parentName}','컴포넌트를 지웠어요','이미지를 컴포넌트에','사진을 쓰던 컴포넌트','컴포넌트를 골라','The component was moved','컴포넌트를 옮겼어요','placed below the frame','its frame label','프레임 아래에','프레임 이름표','source frame','원본 프레임','Collection component','Collection 컴포넌트','no component that uses','쓰는 컴포넌트','Component catalog','컴포넌트 카탈로그','Compare components across','디자인 시스템별 컴포넌트','Component preview','컴포넌트 크게 보기','whole component','전체 컴포넌트를','자식 컴포넌트','Full component preview','mapped components','매핑된 컴포넌트','No matching components','일치하는 컴포넌트','DS별 컴포넌트','Search components','Find a component','컴포넌트 찾기','real components','실제 컴포넌트',"ui('Frame','프레임')",'control(t[0].toUpperCase()'],
  'src/design/catalog-view.ts':['Every layout of this component','이 컴포넌트의','Find a component','컴포넌트 찾기','Component index','컴포넌트 인덱스','No matching components','일치하는 컴포넌트'],
  'src/i18n.ts':['Move component up','Move component down','Duplicate component','Delete component'],
  'src/editor/pointer-editor.ts':['The component was moved','컴포넌트를 옮겼어요'],
  'src/editor/dev-panel.ts':["'Blocks', '컴포넌트'"],
  'src/design/vibe-language-form.ts':['no components yet','into components that are already','unsupported components','Components this pack','Add components from the catalog','카탈로그에서 컴포넌트 추가','아직 컴포넌트가','놓인 컴포넌트에','미지원 컴포넌트','샘플이 없는 컴포넌트'],
};
test('the sentences outside the catalogue name pages and blocks with the same words (0.3-N7c)',()=>{
  for(const [file,phrases] of Object.entries(retiredPhrases)){
    const source=readFileSync(new URL('../'+file,import.meta.url),'utf8');
    for(const phrase of phrases)assert.equal(source.includes(phrase),false,file+' still says '+phrase);
  }
});

/** What still says frame or component outside the catalogue names a different thing, and says which here (0.3-N7c). */
const keptWords:Record<string,string>={
  'Parent frame':'the Frame block, a container block from the library','Frame layout':'the Frame block\'s own setting','Frame columns':'the Frame block\'s own setting',
  'Frame gap':'the Frame block\'s own setting','Frame padding':'the Frame block\'s own setting','Frame recipe':'the Frame block\'s own setting',
  'The tokens and component contract of this work. Checking against the full OmD spec is not connected yet.':'the component contract, a section of the DESIGN.md format',
  'Only the current page changes. Layout, component IDs and company tokens are preserved. One Undo restores the previous state.':'component IDs are the contract\'s identifiers (aphrodite.hero · v1)',
  'Component':'the Code tab\'s column of contract identifiers',
};
test('every pair written outside the catalogue that still says frame or component names a different thing (0.3-N7c)',()=>{
  const left:string[]=[];
  for(const file of ['src/main.ts','src/design/catalog-view.ts','src/design/vibe-language-form.ts','src/editor/dev-panel.ts','src/editor/pointer-editor.ts']){
    const source=readFileSync(new URL('../'+file,import.meta.url),'utf8');
    const pair=/ui\((?:language,\s*)?(['"`])((?:(?!\1)[^\\\n])*)\1\s*,\s*(['"`])((?:(?!\3)[^\\\n])*)\3\)|ko\?(['"`])((?:(?!\5)[^\\\n])*)\5:(['"`])((?:(?!\7)[^\\\n])*)\7/g;
    for(const m of source.matchAll(pair)){
      const en=m[2]??m[8],ko=m[4]??m[6];
      if((/\bframes?\b|\bcomponents?\b/i.test(en)||/프레임|컴포넌트/.test(ko))&&!(en in keptWords))left.push(file+': '+en);
    }
  }
  assert.deepEqual(left,[]);
});

