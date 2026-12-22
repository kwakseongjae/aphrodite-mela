import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {readOnboarding,writeOnboarding,welcomeHtml} from '../src/workspace/onboarding';
import {word} from '../src/ui/words';
import {reachable} from './support/surfaces';
import {keyboardBrowser} from './support/keyboard-browser';

test('onboarding state is tolerant of garbage, reads what an older app kept, and round-trips',()=>{
  const store=new Map<string,string>();
  const storage={getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>{store.set(k,v);}};
  assert.deepEqual(readOnboarding(storage),{welcomed:false});
  for(const [kept,welcomed] of [['{nope',false],['null',false],['{"welcomed":true,"toured":false}',true]] as const){
    store.set('aphrodite-onboarding-v1',kept);
    assert.deepEqual(readOnboarding(storage),{welcomed},kept);
  }
  store.clear();writeOnboarding(storage,{welcomed:true});
  assert.deepEqual(readOnboarding(storage),{welcomed:true});
});

test('the first run asks for the language and offers one way on',()=>{
  for(const language of ['en','ko'] as const){
    assert.deepEqual(reachable(welcomeHtml(language)),['set-language[lang=en]','set-language[lang=ko]','welcome-dismiss']);
    assert.match(word('welcome.what',language),/^[^.]+[.]$/,'one sentence');
  }
});

let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});
test('the first run leads to Home and does not come back, and no board or tour is made on the way',async()=>{
  const {page}=rig;
  await page.goto('http://localhost/');
  await page.locator('.ui-modal .welcome').waitFor();
  await page.locator('.welcome [data-lang="ko"]').click();
  assert.equal(await page.locator('.ui-modal-title').innerText(),word('welcome.title','ko'));
  await page.locator('[data-action="welcome-dismiss"]').click();
  assert.equal(await page.locator('#modal-root .modal').count(),0);
  assert.equal(await page.locator('#app').getAttribute('data-screen'),'home');
  assert.equal(await page.locator('#app').getAttribute('data-onboarding'),'done');
  assert.equal(await page.locator('[data-project-id]').count(),0);
  await page.reload();await page.locator('#app[data-screen="home"]').waitFor();
  assert.equal(await page.locator('#modal-root .modal').count(),0,'once');
  await page.evaluate('scene.board()');await page.waitForTimeout(700);
  assert.equal(await page.locator('[class*="tour"]').count(),0);
});
