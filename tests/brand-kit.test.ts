import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {keyboardBrowser} from './support/keyboard-browser';

/* The Brand Kit opens from both help menus, and every picture it names is one the app carries: each is loaded in the browser from public/, as the built app serves it. */
let rig:Awaited<ReturnType<typeof keyboardBrowser>>;
before(async()=>{rig=await keyboardBrowser();});
after(async()=>{await rig?.close();});

for(const [language,title] of [['ko','브랜드 키트'],['en','Brand kit']] as const)test(`the Brand Kit opens from the help menu on the board and on Home, and each of its pictures loads (${language})`,async()=>{
  const {page}=rig,missing:string[]=[];
  await page.route('**/brand/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    try{await route.fulfill({body:await readFile('public'+path),contentType:path.endsWith('.svg')?'image/svg+xml':'image/png'});}catch{missing.push(path);await route.fulfill({status:404});}
  });
  await page.goto('http://localhost/');await page.evaluate(l=>{localStorage.clear();localStorage.setItem('aphrodite-ui-language',l);},language);await page.goto('http://localhost/');
  await page.evaluate('scene.board()');
  const open=async(from:string,row:string)=>{
    await page.locator(from).click();await page.locator(row).click();
    assert.equal(await page.locator('#modal-title').innerText(),title);
    const pictures=page.locator('#modal-root .brand-kit img');assert.equal(await pictures.count(),9);
    for(const picture of await pictures.all()){
      await picture.scrollIntoViewIfNeeded();
      const seen=await picture.evaluate(async el=>{const img=el as HTMLImageElement;await img.decode().catch(()=>{});return {src:img.getAttribute('src'),width:img.naturalWidth,alt:img.alt};});
      assert.ok(seen.width>0,`${seen.src} does not load`);assert.ok(seen.alt,`${seen.src} says what it is`);
    }
    await page.keyboard.press('Escape');assert.equal(await page.locator('#modal-root .modal').count(),0);
  };
  await open('.help-fab > [data-pop="help"]','.ui-pop [data-action="brand-kit"]');
  await page.evaluate('scene.home()');
  assert.equal(await page.locator('[data-action="brand-kit"]').count(),1,'on Home it is in the help menu only');
  await open('details.folio-help > summary','details.folio-help [data-action="brand-kit"]');
  assert.deepEqual(missing,[]);
});
