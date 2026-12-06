import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  pushToast,expireToasts,dismissToast,nextExpiry,toastHtml,toastLife,settleUndo,
  emptyNoticeQueue,addPersonToast,addNotice,flushNotices,pauseForAsk,
  TOAST_LIFE,TOAST_LIFE_MAX,TOAST_MAX,type Toast,
} from '../src/design/toasts';

const NOW=1_700_000_000_000;
const build=(...messages:string[])=>messages.reduce((list,m,i)=>pushToast(list,m,NOW+i,i+1),[] as Toast[]);

test('messages stack newest last',()=>{
  const list=build('저장했습니다','삭제했습니다');
  assert.deepEqual(list.map(t=>t.message),['저장했습니다','삭제했습니다']);
  assert.deepEqual(list.map(t=>t.count),[1,1]);
});

test('the same message twice is one line with a count, moved to the end',()=>{
  let list=build('삭제했습니다','저장했습니다');
  list=pushToast(list,'삭제했습니다',NOW+10,3);
  assert.deepEqual(list.map(t=>t.message),['저장했습니다','삭제했습니다']);
  assert.deepEqual(list.map(t=>t.count),[1,2]);
  assert.equal(list[1].at,NOW+10,'and its time starts again');
  assert.equal(list[1].id,1,'it keeps its identity rather than becoming a new toast');
});

test('only the last few are kept',()=>{
  const list=build('하나','둘','셋','넷','다섯');
  assert.equal(list.length,TOAST_MAX);
  assert.deepEqual(list.map(t=>t.message),['셋','넷','다섯']);
});

test('a message leaves after its time, and a bumped one gets more',()=>{
  const list=build('저장했습니다');
  assert.equal(expireToasts(list,NOW+TOAST_LIFE-1).length,1);
  assert.equal(expireToasts(list,NOW+TOAST_LIFE+1).length,0);
  const bumped=pushToast(list,'저장했습니다',NOW+TOAST_LIFE-100,2);
  assert.equal(expireToasts(bumped,NOW+TOAST_LIFE+1).length,1,'it is still on screen');
});

test('a person can dismiss one, and the sweep knows when to run next',()=>{
  const list=build('하나','둘');
  assert.deepEqual(dismissToast(list,list[0].id).map(t=>t.message),['둘']);
  assert.equal(nextExpiry([],NOW),0,'nothing waiting means no timer');
  assert.equal(nextExpiry(list,NOW),TOAST_LIFE,'the oldest decides');
  assert.equal(nextExpiry(list,NOW+TOAST_LIFE+5),0,'never negative');
});

test('an empty message is not a toast',()=>{
  assert.equal(pushToast([],'',NOW,1).length,0);
  assert.equal(pushToast([],'   ',NOW,1).length,0);
});

test('a message is escaped rather than pasted into the page',()=>{
  const list=pushToast([],'<img src=x onerror="alert(1)">',NOW,1);
  const html=toastHtml(list);
  assert.doesNotMatch(html,/<img/);
  assert.match(html,/&lt;img/);
  assert.match(toastHtml(build('삭제','삭제')),/×2/);
  assert.match(html,/data-toast="1"/);
});

test('a longer line stays longer, so it can be read to the end, and none stays for good',()=>{
  const short='삭제했습니다',long='보드를 디스크에 쓰지 못했습니다. 백업 파일로 저장한 뒤 그 보드를 고치거나 지워 주세요. 이 창은 그대로 둡니다.';
  assert.equal(toastLife(short),TOAST_LIFE,'a short line keeps the time it always had');
  assert.ok(toastLife(long)>TOAST_LIFE);
  assert.ok(toastLife('가'.repeat(2000))<=TOAST_LIFE_MAX);
  const list=pushToast([],long,NOW,1);
  assert.equal(expireToasts(list,NOW+TOAST_LIFE+1).length,1,'it is still there when a short one would have gone');
  assert.equal(nextExpiry(list,NOW),toastLife(long));
});

test('a change that can be undone carries Undo, the same single step as the shortcut, while it is still the last change',()=>{
  const list=pushToast([],'컴포넌트를 삭제했습니다',NOW,1,{undo:'p1:7'});
  assert.equal(list[0].undo,'p1:7');
  const live=toastHtml(list,{undo:'p1:7',ko:true});
  assert.deepEqual([...live.matchAll(/data-action="([^"]+)"/g)].map(m=>m[1]),['undo'],'the button is the undo the shortcut runs');
  assert.match(live,/>되돌리기</);
  assert.doesNotMatch(toastHtml(list,{undo:'p1:8',ko:true}),/data-action/,'once another change lands, pressing it would undo that one instead, so it goes');
  assert.doesNotMatch(toastHtml(list),/data-action/);
  assert.doesNotMatch(live,/<button[^>]*data-toast=/,'a button is never put inside a button');
  assert.match(live,/<button type="button" class="ui-toast-text toast-dismiss"[^>]*>컴포넌트를 삭제했습니다<\/button>[^]*<button[^>]*data-action="undo"/,'putting it away and Undo are two buttons side by side, both reached by the keyboard');
  assert.match(toastHtml(list),/<button type="button" class="ui-toast-text toast-dismiss"/,'a toast without Undo is put away from the keyboard too');
  assert.match(live,/data-undo-for="p1:7"/,'and it names its change, so a press that comes after another change does nothing');
  assert.ok(toastLife('컴포넌트를 삭제했습니다',true)>toastLife('컴포넌트를 삭제했습니다'),'and stays a little longer, to be reached');
});

test('a repeated line takes the newest Undo or none, and a settled list keeps only the last change\'s',()=>{
  let list=pushToast([],'Moved.',NOW,1,{undo:'s:b:1'});
  list=pushToast(list,'Moved.',NOW+1,2);
  assert.equal(list.length,1);assert.equal(list[0].count,2);
  assert.equal(list[0].undo,undefined,'the newest move recorded nothing, so the line offers nothing');
  list=pushToast(list,'Moved.',NOW+2,3,{undo:'s:b:2'});
  assert.equal(list[0].undo,'s:b:2','and the newest change is the one it offers');
  const two=pushToast(list,'Renamed.',NOW+3,4,{undo:'s:b:3'});
  assert.deepEqual(settleUndo(two,'s:b:3').map(t=>t.undo),[undefined,'s:b:3']);
  assert.deepEqual(settleUndo(two,'s:b:2').map(t=>t.undo),['s:b:2',undefined]);
});

test('notices wait while the allow dialog is open, collapse overflow beyond 3 into one count line, and start their full life on reveal (Sec 4)',()=>{
  let id=0;
  const alloc=()=>++id;
  const more=(n:number)=>n===1?'Agents changed boards 1 more time.':`Agents changed boards ${n} more times.`;
  let state={toasts:[] as Toast[],queue:emptyNoticeQueue()};

  // One notice arrives before allow dialog opens, then pauses when dialog opens.
  state=addNotice(state.toasts,state.queue,'Notice 1','agent',NOW,alloc(),false);
  assert.deepEqual(state.toasts.map(t=>t.message),['Notice 1']);
  state=pauseForAsk(state.toasts,state.queue);
  assert.equal(state.toasts.length,0,'nothing sits on screen while the allow dialog is open');

  // Four more arrive during the dialog -> 5 total pending (3 queued + 2 overflow).
  for(const msg of ['Notice 2','Notice 3','Notice 4','Notice 5']){
    state=addNotice(state.toasts,state.queue,msg,'agent',NOW+500,alloc(),true);
    assert.equal(state.toasts.length,0,'notices wait while allow dialog is open');
  }
  assert.equal(state.queue.agent.length,TOAST_MAX);
  assert.equal(state.queue.overflow,2);

  // Dialog closes at NOW + 10_000: first 3 appear with fresh at = NOW + 10_000.
  const reveal=NOW+10_000;
  state=flushNotices(state.toasts,state.queue,reveal,alloc,more,false);
  assert.deepEqual(state.toasts.map(t=>t.message),['Notice 1','Notice 2','Notice 3']);
  assert.ok(state.toasts.every(t=>t.at===reveal),'every waiting notice gets its full life starting when shown');

  // Dismissing Notice 1 frees a slot for the count line covering Notices 4 and 5.
  state.toasts=dismissToast(state.toasts,state.toasts[0].id);
  state=flushNotices(state.toasts,state.queue,reveal+100,alloc,more,false);
  assert.deepEqual(state.toasts.map(t=>t.message),['Notice 2','Notice 3','Agents changed boards 2 more times.']);
  assert.equal(state.toasts[2].at,reveal+100);
  assert.equal(state.queue.overflow,0);
});

test('a person toast with Undo never yields to agent notices, bumps the newest agent notice back to wait, and save-failure notices are never pushed out or collapsed (Sec 4)',()=>{
  let id=0;
  const alloc=()=>++id;
  const more=(n:number)=>`Agents changed boards ${n} more times.`;
  let state={toasts:[] as Toast[],queue:emptyNoticeQueue()};

  // Fill all 3 slots with agent notices.
  for(const msg of ['Agent A','Agent B','Agent C']){
    state=addNotice(state.toasts,state.queue,msg,'agent',NOW,alloc(),false);
  }
  assert.deepEqual(state.toasts.map(t=>t.message),['Agent A','Agent B','Agent C']);

  // Person deletes a block -> toast with Undo takes a slot and bumps newest agent notice (Agent C) back to wait.
  state=addPersonToast(state.toasts,state.queue,'Deleted Hero.',NOW+100,alloc(),{undo:'s:1:p:5'});
  assert.deepEqual(state.toasts.map(t=>t.message),['Agent A','Agent B','Deleted Hero.']);
  assert.equal(state.toasts[2].undo,'s:1:p:5');

  // Three more agent notices arrive -> person toast stays on screen; all wait behind it.
  for(const msg of ['Agent D','Agent E','Agent F']){
    state=addNotice(state.toasts,state.queue,msg,'agent',NOW+200,alloc(),false);
  }
  assert.ok(state.toasts.some(t=>t.message==='Deleted Hero.'&&t.undo==='s:1:p:5'),'person toast with Undo survives 3 pending agent notices');

  // Save-failure (system) notice arrives -> bumps newest visible agent notice (Agent B), never pushed out or collapsed.
  state=addNotice(state.toasts,state.queue,'Save did not finish.','system',NOW+300,alloc(),false);
  assert.deepEqual(state.toasts.map(t=>t.message),['Agent A','Deleted Hero.','Save did not finish.']);

  // More agent notices arrive -> neither person toast nor save-failure notice is pushed out.
  state=addNotice(state.toasts,state.queue,'Agent G','agent',NOW+400,alloc(),false);
  assert.ok(state.toasts.some(t=>t.message==='Save did not finish.'),'save-failure notice is never pushed out by agent notices');
  assert.ok(state.toasts.some(t=>t.message==='Deleted Hero.'),'person toast stays');

  // When slots free up, Agent B and Agent C reappear in full before the overflow count.
  state.toasts=dismissToast(state.toasts,state.toasts[0].id);
  state=flushNotices(state.toasts,state.queue,NOW+500,alloc,more,false);
  assert.ok(state.toasts.some(t=>t.message==='Agent B'),'bumped agent notice returns for its full life');
  assert.equal(state.toasts.find(t=>t.message==='Agent B')!.at,NOW+500);
});

test('a person toast is never dropped when three system notices are already visible, and the bumped notice returns later',()=>{
  let id=0;
  const alloc=()=>++id;
  const more=(n:number)=>`Agents changed boards ${n} more times.`;
  let state={toasts:[] as Toast[],queue:emptyNoticeQueue()};

  for(const msg of ['Save failed 1.','Save failed 2.','Save failed 3.']){
    state=addNotice(state.toasts,state.queue,msg,'system',NOW,alloc(),false);
  }
  assert.deepEqual(state.toasts.map(t=>t.message),['Save failed 1.','Save failed 2.','Save failed 3.']);

  state=addPersonToast(state.toasts,state.queue,'Page exported with its scripts',NOW+100,alloc());
  assert.ok(state.toasts.some(t=>t.message==='Page exported with its scripts'),`person toast must appear on screen: ${JSON.stringify(state.toasts.map(t=>t.message))}`);
  assert.equal(state.toasts.length,TOAST_MAX);
  assert.equal(state.queue.system.length,1,'bumped system notice waits instead of being lost');

  state.toasts=dismissToast(state.toasts,state.toasts.find(t=>t.message==='Page exported with its scripts')!.id);
  state=flushNotices(state.toasts,state.queue,NOW+200,alloc,more,false);
  assert.deepEqual(state.toasts.map(t=>t.message),['Save failed 1.','Save failed 2.','Save failed 3.']);
});
