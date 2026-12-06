import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {keyboardBrowser} from './support/keyboard-browser';

let rig: Awaited<ReturnType<typeof keyboardBrowser>>;

before(async () => {
  rig = await keyboardBrowser();
  await rig.page.goto('http://127.0.0.1/');
});

after(async () => {
  await rig?.browser.close();
});

async function personPresses(action: string, data: Record<string, string> = {}) {
  await rig.page.evaluate(([a, d]) => {
    const b = document.createElement('button');
    b.id = 'person-press';
    b.dataset.action = a;
    Object.assign(b.dataset, d);
    b.dataset.action = a;
    Object.assign(b.style, {position: 'fixed', left: '0', top: '0', width: '24px', height: '24px', zIndex: '2147483647'});
    document.body.append(b);
  }, [action, data] as const);
  await rig.page.mouse.move(12, 12);
  await rig.page.mouse.down();
  await rig.page.mouse.up();
  await rig.page.waitForTimeout(150);
  await rig.page.evaluate(() => document.querySelector('#person-press')?.remove());
}

async function installDownloadHook() {
  await rig.page.evaluate(() => {
    const w = window as unknown as {__downloads?: {name: string; b64: string}[]; __toggleOnSave?: boolean};
    if (w.__downloads) return;
    w.__downloads = [];
    const blobs = new Map<string, Blob>();
    const make = URL.createObjectURL;
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      const url = make.call(URL, blob);
      if (blob instanceof Blob) blobs.set(url, blob);
      return url;
    };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      const blob = this.download && blobs.get(this.href);
      if (blob) {
        const name = this.download;
        if (w.__toggleOnSave) {
          w.__toggleOnSave = false;
          document.querySelector<HTMLElement>('[data-export-scripts]')?.click();
        }
        blob.arrayBuffer().then(b => {
          const s = new Uint8Array(b);
          let out = '';
          for (let i = 0; i < s.length; i += 32768) out += String.fromCharCode(...s.subarray(i, i + 32768));
          w.__downloads!.push({name, b64: btoa(out)});
        });
        return;
      }
      return click.call(this);
    };
  });
}

test('exporting an HTML page with the scripts box toggled mid-save still shows the person toast in #toast, even behind three system notices', async () => {
  const {page} = rig;
  const hostile = '<!doctype html><html><head><title>kept</title></head><body><h1>Exported</h1><script>document.title="ran"</script></body></html>';
  await page.evaluate(html => {
    const scene = (window as unknown as {scene: Record<string, (...args: unknown[]) => unknown>}).scene;
    scene.board('Export Toast');
    scene.item('html', html);
  }, hostile);
  await installDownloadHook();

  await personPresses('export');
  await page.waitForSelector('[data-export-scripts]');
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-export-scripts]')?.click());
  await page.waitForSelector('.export-page-note');

  // First export with scripts -> wait for its toast to leave, matching verify-pages.mjs:1045-1048.
  const n0 = await page.evaluate(() => (window as unknown as {__downloads: unknown[]}).__downloads.length);
  await personPresses('download-page-html');
  await page.waitForFunction(n => (window as unknown as {__downloads: unknown[]}).__downloads.length > n, n0);
  await page.waitForFunction(() => /Page exported with its scripts|스크립트를 포함해 페이지를 내보냈습니다/.test(document.querySelector('#toast')?.textContent ?? ''));
  await page.waitForFunction(() => !/Page exported|페이지를 내보냈습니다/.test(document.querySelector('#toast')?.textContent ?? ''), {timeout: 15_000});

  // Second export with __toggleOnSave = true -> #toast must show the scripts-included export toast.
  const n1 = await page.evaluate(() => (window as unknown as {__downloads: unknown[]}).__downloads.length);
  await page.evaluate(() => { (window as unknown as {__toggleOnSave: boolean}).__toggleOnSave = true; });
  await personPresses('download-page-html');
  await page.waitForFunction(n => (window as unknown as {__downloads: unknown[]}).__downloads.length > n, n1);
  await page.waitForFunction(() => /Page exported|페이지를 내보냈습니다/.test(document.querySelector('#toast')?.textContent ?? ''), {timeout: 5_000});
  const text1 = await page.evaluate(() => document.querySelector('#toast')?.textContent ?? '');
  assert.match(text1, /Page exported with its scripts|스크립트를 포함해 페이지를 내보냈습니다/);

  // Re-check scripts box, wait for export toast to clear, fill all 3 lines with system notices, then export with toggle mid-save.
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-export-scripts]')?.click());
  await page.waitForSelector('.export-page-note');
  await page.waitForFunction(() => !/Page exported|페이지를 내보냈습니다/.test(document.querySelector('#toast')?.textContent ?? ''), {timeout: 15_000});
  await page.evaluate(() => {
    const scene = (window as unknown as {scene: {toast: (m: string) => void}}).scene;
    scene.toast('System notice one.');
    scene.toast('System notice two.');
    scene.toast('System notice three.');
  });
  assert.equal(await page.locator('#toast [data-toast]').count(), 3);

  const n2 = await page.evaluate(() => (window as unknown as {__downloads: unknown[]}).__downloads.length);
  await page.evaluate(() => { (window as unknown as {__toggleOnSave: boolean}).__toggleOnSave = true; });
  await personPresses('download-page-html');
  await page.waitForFunction(n => (window as unknown as {__downloads: unknown[]}).__downloads.length > n, n2);
  const text2 = await page.evaluate(() => document.querySelector('#toast')?.textContent ?? '');
  assert.match(text2, /Page exported with its scripts|스크립트를 포함해 페이지를 내보냈습니다/, `expected export toast in #toast, got ${JSON.stringify(text2)}`);
});
