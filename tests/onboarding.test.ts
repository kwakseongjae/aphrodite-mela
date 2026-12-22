import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readOnboarding,writeOnboarding,welcomeHtml,sampleProject,tourSteps,tourCardHtml} from '../src/workspace/onboarding';
import {personAt} from '../src/agent/dispatch';
import {newBoard,hasSectionPage} from '../src/editor/starter';
import {editorActions,editorCalls,noop} from './support/editor-calls';
import {parseProject} from '../src/model';
import {word} from '../src/ui/words';

test('onboarding state is tolerant of garbage and round-trips',()=>{
  const store=new Map<string,string>();
  const storage={getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>{store.set(k,v);}};
  assert.deepEqual(readOnboarding(storage),{welcomed:false,toured:false});
  store.set('aphrodite-onboarding-v1','{nope');
  assert.deepEqual(readOnboarding(storage),{welcomed:false,toured:false});
  writeOnboarding(storage,{welcomed:true,toured:false});
  assert.deepEqual(readOnboarding(storage),{welcomed:true,toured:false});
});

test('the welcome sheet offers a language choice, a sample and a blank start',()=>{
  const html=welcomeHtml('ko');
  assert.match(html,/data-action="set-language" data-lang="en"/);
  assert.match(html,/data-action="welcome-sample"/);
  assert.match(html,/data-action="welcome-blank"/);
  assert.match(html,/data-action="welcome-dismiss"/);
  assert.match(html,/샘플 보드로 시작하기/);
  assert.match(welcomeHtml('en'),/Start with a sample board/);
});

test('the sample project parses, has a desktop and a mobile frame, and keeps the content language',()=>{
  const p=parseProject(JSON.stringify(sampleProject('ko')));
  assert.equal(p.pages.length,2);
  assert.equal(p.contentLanguage,'ko');
  const frames=Object.values(p.space!.frames);
  assert.deepEqual(frames.map(f=>f.preset).sort(),['desktop','mobile']);
  assert.ok(p.pages[0].blocks.length>=4&&p.pages[1].blocks.length>=3);
  assert.notEqual(sampleProject('en').id,sampleProject('en').id,'fresh id each time');
});

test('the dock tour names no mode and no mode key, and says where the code went (0.3-N4)',()=>{
  for(const language of ['en','ko'] as const)for(const sections of [true,false]){
    const step=tourSteps(language,sections).find(s=>s.id==='dock')!;
    assert.doesNotMatch(step.body,/\(\d\)|모드|[Mm]ode\b|디자인\(|Design \(|개발|Dev\b/,language);
    assert.match(step.body,language==='ko'?/코드 탭/:/Code tab/);
  }
});

test('the tour has five anchored steps and the last card says start',()=>{
  const steps=tourSteps('en');
  assert.equal(steps.length,5);
  assert.ok(steps.every(s=>s.target&&s.title&&s.body));
  assert.match(tourCardHtml(steps[0],0,5,'ko'),/data-action="tour-next"/);
  assert.match(tourCardHtml(steps[4],4,5,'ko'),/시작하기/);
  assert.doesNotMatch(tourCardHtml(steps[4],4,5,'en'),/data-action="tour-next"/);
});

test('the first-run tour counts visible targets and names the shortcuts a new board offers',async()=>{
  for(const uiLanguage of ['en','ko'] as const){
    const project=newBoard('First board'),app={dataset:{tour:''}},tourRoot={hidden:true,innerHTML:'',querySelector:()=>({style:{},offsetWidth:320,offsetHeight:140})};
    let searchVisible=true;
    const connect='.board-empty [data-action="agent-connect"]';
    const targets=new Set(['.ui-rail','.ui-rail [data-action="commands"]',connect]);
    const document={querySelectorAll:()=>[],querySelector:(selector:string)=>{
      const visible=targets.has(selector),width=visible?100:0;
      return {classList:{add:noop},checkVisibility:()=>true,closest:()=>selector==='.ui-rail [data-action="commands"]'&&!searchVisible?{getBoundingClientRect:()=>({left:0,right:0,top:0,bottom:800})}:null,
        getBoundingClientRect:()=>({left:20,top:30,right:20+width,bottom:30+width,width,height:width})};
    }};
    const screen={...editorActions(project),app,document,uiLanguage,tourRoot,tourSteps,tourCardHtml,hasSectionPage,
      tourIndex:-1,tourPlan:[],fitAll:noop,hydrateIcons:noop,innerWidth:1000,innerHeight:800};
    editorCalls(['function startTour(','function tourTargetBox(','function positionTour(','function tourActive(','async function action('],screen);
    const {startTour,action}=screen as typeof screen & {startTour:Function;action:Function};
    const next=()=>action({dataset:{action:'tour-next'}},personAt({isTrusted:true}),true);
    startTour();assert.equal(app.dataset.tour,'dock');
    assert.doesNotMatch(tourRoot.innerHTML,/\b[ARG] |Get Vibe/);
    assert.match(tourRoot.innerHTML,/1 \/ 3/);
    await next();assert.equal(app.dataset.tour,'search');assert.match(tourRoot.innerHTML,/2 \/ 3/);
    assert.doesNotMatch(tourRoot.innerHTML,/a component|컴포넌트/);
    await next();assert.equal(app.dataset.tour,'agent');assert.match(tourRoot.innerHTML,/3 \/ 3/);
    assert.doesNotMatch(tourRoot.innerHTML,/data-action="tour-next"/);
    searchVisible=false;startTour();assert.match(tourRoot.innerHTML,/1 \/ 2/);
    await next();assert.equal(app.dataset.tour,'agent');
    // 0.3-L5 fix 1: the steps are taken once, when the tour starts. A panel folded on the way hides no step and ends nothing.
    searchVisible=true;startTour();assert.match(tourRoot.innerHTML,/1 \/ 3/);
    searchVisible=false;await next();assert.equal(app.dataset.tour,'search','its step stays, its target folded away');assert.match(tourRoot.innerHTML,/2 \/ 3/);
    await next();assert.equal(app.dataset.tour,'agent');assert.match(tourRoot.innerHTML,/3 \/ 3/);
    targets.delete(connect);searchVisible=true;startTour();assert.match(tourRoot.innerHTML,/1 \/ 2/);
    await next();assert.equal(app.dataset.tour,'search');assert.doesNotMatch(tourRoot.innerHTML,/data-action="tour-next"/);
  }
});

test('the tour calls pages, blocks and the zoom keys by the names the shortcuts table gives them (0.3-N7c)',()=>{
  for(const language of ['en','ko'] as const){
    const name=(key:Parameters<typeof word>[0])=>language==='ko'?word(key,'ko'):word(key,'en').toLowerCase();
    const frame=tourSteps(language,true).find(s=>s.id==='frame')!;
    assert.ok(frame.body.includes(name('qa.zoom-fit')),language+' ⇧1 is '+name('qa.zoom-fit'));
    assert.ok(frame.body.includes(name('qa.zoom-frame')),language+' ⇧2 is '+name('qa.zoom-frame'));
    const rail=tourSteps(language,true).find(s=>s.id==='dock')!;
    assert.ok(rail.body.includes(name('qa.explorer')),language+' A is '+name('qa.explorer'));
    assert.ok(rail.body.includes(name('qa.new-frame')),language+' F is '+name('qa.new-frame'));
    for(const sections of [true,false])for(const step of tourSteps(language,sections))
      assert.doesNotMatch(step.title+' '+step.body,/\bframes?\b|\bcomponents?\b|everything;|프레임|컴포넌트|선택(?! 도구)/i,language+' '+step.id);
  }
});

test('tour step 3 in Korean carries the two command names inside a full sentence that ends in a verb (0.3-N7c fix 1)',()=>{
  const body=tourSteps('ko',true).find(s=>s.id==='frame')!.body;
  const last=body.split(/(?<=요\.) /).at(-1)!;
  assert.ok(last.includes(word('qa.zoom-fit','ko'))&&last.includes(word('qa.zoom-frame','ko')),last);
  assert.match(last,/(?:어|아|여|져)요\.$/,'it ends in a verb');
  assert.doesNotMatch(last,/(?:보기|맞춤)이에요/,'not a list of names');
});
