import {test} from 'node:test';
import assert from 'node:assert/strict';
import {personAt, sourceFor} from '../src/agent/dispatch';
import {begin, end, newHistory, step} from '../src/ledger/session';
import {newBoard} from '../src/editor/starter';
import {parseProject} from '../src/model';
import {upsertProject, type Library} from '../src/workspace/library';
import {applyHtmlPlan, planHtmlImport, type HtmlPlan, type PlanTarget, type ProjectFolder} from '../src/import/plan';
import {
  ALL_ENGINE_CODES,
  buildBringInView,
  bringInSheetHtml,
  dropOverlayHtml,
  formatBytes,
  pageOriginHtml,
  reasonSentence,
  summarizeFiles,
} from '../src/import/view';

const person = personAt({isTrusted: true})!;

function folder(name: string, files: Record<string, string>, extra: Partial<ProjectFolder> = {}): ProjectFolder {
  return {
    name,
    names: Object.keys(files),
    issues: [],
    overflow: 0,
    read: async file => {
      if (!(file in files)) throw 'missing';
      return new TextEncoder().encode(files[file]);
    },
    inspect: async file => ({
      sha: (file.charCodeAt(0).toString(16).padStart(2, '0')).repeat(32).slice(0, 64),
      bytes: 120_000,
      mime: file.endsWith('.woff2') ? 'font/woff2' : 'image/png',
    }),
    publish: async () => {},
    check: async () => {},
    ...extra,
  };
}

function env(currentName = '빛공방 가을 주문') {
  const current = newBoard(currentName);
  let library: Library = upsertProject({version: 1, entries: []}, current);
  const history = newHistory(current);
  const target: PlanTarget = {
    current: () => current,
    storage: () => ({library, limit: {limit: 40_000_000, unit: 'bytes'}, workspaceId: 'personal'}),
    defaultName: n => `Page ${n}`,
    commit: (change, d, row) => {
      const before = begin(current, history);
      change();
      end(current, before, {author: d.author, source: sourceFor(row)}, history);
    },
    saveNew: update => { library = update(library); },
  };
  return {current, history, target, library: () => library};
}

test('single folder look view lists pages, sibling file summary, stays-out reasons, won’t-move network scripts, and destination CTA', async () => {
  const {target} = env();
  const src = folder('봄 시즌 아티팩트', {
    'spring-new.html': '<title>봄 신제품 소개</title><img src="hero.png"><script src="https://cdn.jsdelivr.net/npm/gsap/gsap.min.js"></script>',
    'event.html': '<title>매장 이벤트 안내</title><link rel="stylesheet" href="../shared/brand.css">',
    'launch.jsx': '<main/>',
    'notes.pdf': 'pdf',
  }, {
    issues: [{name: 'launch.jsx', code: 'not_html'}, {name: 'notes.pdf', code: 'not_html'}],
    names: ['spring-new.html', 'event.html'],
  });
  const onBoard = await planHtmlImport({folders: [src], issues: []}, 'current', target, {via: 'pick'});
  const vmKo = buildBringInView(onBoard, {language: 'ko', onBoard: true, destination: 'current', boardName: ''});
  assert.equal(vmKo.kind, 'look');
  assert.equal(vmKo.pages.length, 2);
  assert.deepEqual(vmKo.pages.map(p => p.name), ['매장 이벤트 안내', '봄 신제품 소개']);
  assert.equal(vmKo.pages.find(p => p.name === '봄 신제품 소개')?.hasRemoteScript, true);
  assert.equal(vmKo.canChooseDestination, true);
  assert.equal(vmKo.destination, 'current');
  assert.equal(vmKo.primaryLabel, '이 보드에 넣기');
  assert.ok(vmKo.staysOut.some(x => x.name === '../shared/brand.css' && /폴더 밖에/.test(x.sentence)));
  assert.ok(vmKo.staysOut.some(x => x.name === 'launch.jsx' && /React/.test(x.sentence)));
  assert.ok(vmKo.staysOut.some(x => x.name === 'notes.pdf' && /HTML 페이지/.test(x.sentence)));
  assert.ok(vmKo.wontMove.some(x => x.url.includes('gsap.min.js')));
  assert.ok(vmKo.filesSummary && /그림 1/.test(vmKo.filesSummary));

  const onHome = await planHtmlImport({folders: [src], issues: []}, 'new', target, {via: 'pick'});
  const vmEn = buildBringInView(onHome, {language: 'en', onBoard: false, destination: 'new', boardName: ''});
  assert.equal(vmEn.kind, 'look');
  assert.equal(vmEn.canChooseDestination, false);
  assert.equal(vmEn.destination, 'new');
  assert.equal(vmEn.primaryLabel, 'Make the board');
  assert.equal(vmEn.boardName, '봄 시즌 아티팩트');
});

test('split plan (>30 pages) describes how pages divide and sets the multi-board primary label on new and current boards', async () => {
  const {target} = env();
  const docs = Object.fromEntries(Array.from({length: 41}, (_, i) => [`p${String(i + 1).padStart(2, '0')}.html`, `<title>P${i + 1}</title><p>ok</p>`]));
  const src = folder('랜딩 시안 모음', docs);

  const asNew = await planHtmlImport({folders: [src], issues: []}, 'new', target);
  const vmNewKo = buildBringInView(asNew, {language: 'ko', onBoard: false, destination: 'new', boardName: ''});
  assert.equal(vmNewKo.kind, 'look');
  assert.equal(vmNewKo.needsSplitConfirm, true);
  assert.equal(vmNewKo.primaryLabel, '새 보드 2개 만들기');
  assert.ok(vmNewKo.splitNotice && /30/.test(vmNewKo.splitNotice) && /11/.test(vmNewKo.splitNotice));

  const vmNewEn = buildBringInView(asNew, {language: 'en', onBoard: false, destination: 'new', boardName: ''});
  assert.equal(vmNewEn.kind, 'look');
  assert.equal(vmNewEn.primaryLabel, 'Make 2 boards');

  const asCurrent = await planHtmlImport({folders: [src], issues: []}, 'current', target);
  const vmCurKo = buildBringInView(asCurrent, {language: 'ko', onBoard: true, destination: 'current', boardName: ''});
  assert.equal(vmCurKo.kind, 'look');
  assert.equal(vmCurKo.needsSplitConfirm, true);
  assert.ok(vmCurKo.splitNotice && /29/.test(vmCurKo.splitNotice) && /12/.test(vmCurKo.splitNotice));
  assert.match(vmCurKo.primaryLabel, /보드/);
});

test('tree plan builds one row per folder with top-level, split, deeper-folder, and empty rows, and counts checked boards', async () => {
  const {target} = env();
  const bigDocs = Object.fromEntries(Array.from({length: 35}, (_, i) => [`d${String(i).padStart(2, '0')}.html`, `<p>${i}</p>`]));
  const selection = {
    issues: [],
    folders: [
      folder('내 아티팩트', {'top1.html': '<p>1</p>', 'top2.html': '<p>2</p>'}),
      folder('봄 시즌 아티팩트', {'a.html': '<p>a</p>'}, {directory: '봄 시즌 아티팩트'}),
      folder('랜딩 시안 모음', bigDocs, {directory: '랜딩 시안 모음'}),
      folder('리서치 노트', {'r.html': '<p>r</p>'}, {directory: '리서치 노트', issues: [{name: 'old', code: 'depth_limit'}]}),
      folder('보관', {}, {directory: '보관'}),
    ],
  };
  const plan = await planHtmlImport(selection, 'new', target);
  const allOn = buildBringInView(plan, {language: 'ko', onBoard: false, destination: 'new', boardName: ''});
  assert.equal(allOn.kind, 'tree');
  assert.equal(allOn.rows.length, 5);
  assert.equal(allOn.rows[0].isTopLevel, true);
  assert.equal(allOn.rows[2].boardIds.length, 2); // 30 + 5 split
  assert.ok(allOn.rows[2].note && /30/.test(allOn.rows[2].note) && /5/.test(allOn.rows[2].note));
  assert.ok(allOn.rows[3].note && /old/.test(allOn.rows[3].note));
  assert.doesNotMatch(allOn.rows[3].note!, /\d+개/, 'depth_limit must not invent a page count');
  assert.equal(allOn.rows[4].disabled, true);
  assert.equal(allOn.checkedBoardCount, 5); // top(1) + spring(1) + landing(2) + research(1)
  assert.equal(allOn.primaryLabel, '보드 5개 만들기');

  const unchecked = new Set([allOn.rows[1].key, allOn.rows[2].key]);
  const subset = buildBringInView(plan, {language: 'en', onBoard: false, destination: 'new', boardName: '', uncheckedFolders: unchecked});
  assert.equal(subset.kind, 'tree');
  assert.equal(subset.checkedBoardCount, 2); // top(1) + research(1)
  assert.equal(subset.primaryLabel, 'Make 2 boards');
});

test('zero-board plans render compact refusal or drop-picker fallback sheets with one clear action', async () => {
  const {target} = env();
  const tooMany = await planHtmlImport({folders: [], issues: [{name: 'big-repo', code: 'folder_limit'}]}, 'new', target);
  const vmBig = buildBringInView(tooMany, {language: 'ko', onBoard: true, destination: 'new', boardName: ''});
  assert.equal(vmBig.kind, 'refusal');
  assert.equal(vmBig.title, '이 폴더는 열지 않았어요.');
  assert.match(vmBig.message, /4,096/);
  assert.equal(vmBig.pickerAction, undefined);

  const dropFolder = await planHtmlImport({folders: [], issues: [{name: '봄 시즌', code: 'folder_picker_required'}]}, 'new', target);
  const vmDrop = buildBringInView(dropFolder, {language: 'en', onBoard: false, destination: 'new', boardName: ''});
  assert.equal(vmDrop.kind, 'refusal');
  assert.equal(vmDrop.pickerAction, 'pick-folder');
  assert.match(vmDrop.message, /drop/i);

  const pdfDrop = await planHtmlImport(new File(['%PDF'], 'memo.pdf', {type: 'application/pdf'}), 'current', target);
  const vmPdf = buildBringInView(pdfDrop, {language: 'ko', onBoard: true, destination: 'current', boardName: ''});
  assert.equal(vmPdf.kind, 'refusal');
  assert.equal(vmPdf.pickerAction, undefined);
  assert.match(vmPdf.message, /PDF/);
});

test('every engine reason and limit code produces a complete sentence in Korean and English with no raw codes or blanks', () => {
  assert.ok(ALL_ENGINE_CODES.length >= 50, `expected >= 50 codes, got ${ALL_ENGINE_CODES.length}`);
  for (const code of ALL_ENGINE_CODES) {
    for (const language of ['ko', 'en'] as const) {
      const text = reasonSentence(code, language, {name: 'example.file', fileKind: code === 'not_html' ? 'jsx' : undefined, count: 4});
      assert.ok(text.trim().length > 8, `${code} (${language}) is too short: ${text}`);
      assert.doesNotMatch(text, /\{\w+\}/, `${code} (${language}) has unfilled placeholder: ${text}`);
      assert.notEqual(text, code, `${code} (${language}) leaked raw code`);
    }
  }
  assert.match(reasonSentence('not_html', 'ko', {fileKind: 'jsx'}), /React/);
  assert.match(reasonSentence('not_html', 'en', {fileKind: 'tsx'}), /React/);
  assert.match(reasonSentence('not_html', 'ko', {fileKind: 'pdf'}), /PDF/);
  assert.match(reasonSentence('not_html', 'en', {fileKind: 'pdf'}), /PDF/);
});

test('planHtmlImport records importOrigin on pages and applyHtmlPlan supports boardIds subset and custom board names', async () => {
  const {current, history, target, library} = env();
  const src = folder('봄 시즌', {'hero.html': '<title>Hero</title><img src="a.png">'});
  const onCur = await planHtmlImport({folders: [src], issues: []}, 'current', target, {via: 'pick', at: '2026-12-09T10:00:00Z'});
  const outCur = await applyHtmlPlan(onCur, person, target);
  assert.equal(outCur.boards[0].code, 'made');
  const imported = current.pages.find(p => p.name === 'Hero')!;
  assert.deepEqual(imported.importOrigin, {
    file: 'hero.html',
    folder: '봄 시즌',
    via: 'pick',
    at: '2026-12-09T10:00:00Z',
    files: ['a.png'],
  });
  // Round-trips through parseProject and one-step undo
  const parsed = parseProject(JSON.stringify(current));
  assert.deepEqual(parsed.pages.find(p => p.name === 'Hero')?.importOrigin, imported.importOrigin);
  assert.equal(step(current, 'undo', history, person.author)?.project.pages.length, 1);

  // Tree subset + custom name
  const treeSel = {
    issues: [],
    folders: [
      folder('Root', {}, {}),
      folder('Alpha', {'a.html': '<title>A</title><p>a</p>'}, {directory: 'Alpha'}),
      folder('Beta', {'b.html': '<title>B</title><p>b</p>'}, {directory: 'Beta'}),
    ],
  };
  const treePlan = await planHtmlImport(treeSel, 'new', target);
  assert.equal(treePlan.boards.length, 2);
  const keepId = treePlan.boards[0].id;
  const outTree = await applyHtmlPlan(treePlan, person, target, {
    boardIds: [keepId],
    names: {[keepId]: 'Renamed Alpha'},
  });
  assert.equal(outTree.boards[0].code, 'made');
  assert.equal(outTree.boards[1].code, 'cancelled');
  assert.ok(library().entries.some(e => e.project.name === 'Renamed Alpha'));
  assert.ok(!library().entries.some(e => e.project.name === 'Beta'));
});

test('helpers render sheet HTML, drop overlays, byte formatting, file summaries, and origin cards cleanly', async () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(2_900_000), '2.8 MB');
  assert.match(summarizeFiles(['a.png', 'b.jpg', 'type.woff2'], 2_900_000, 'ko'), /그림 2.*글꼴 1/);
  assert.match(summarizeFiles(['a.png', 'type.woff2'], 2_900_000, 'en'), /Pictures 1.*font 1/i);

  const originKo = pageOriginHtml({file: 'spring-new.html', folder: '봄 시즌', via: 'drop', at: '2026-12-09T10:00:00Z', files: ['a.png', 'type.woff2']}, 'ko');
  assert.match(originKo, /들어온 곳/);
  assert.match(originKo, /spring-new\.html/);
  assert.match(originKo, /봄 시즌/);

  const overlay = dropOverlayHtml('board', 'valid', 'ko');
  assert.match(overlay, /놓으면 들어올 것을 먼저 보여 드려요/);
  const refusedOverlay = dropOverlayHtml('board', 'refused', 'en', 'A PDF can’t go on a board.');
  assert.match(refusedOverlay, /is-no/);

  const emptyPlan: HtmlPlan = {boards: [], folders: [], issues: [{name: 'big', code: 'folder_limit'}], omitted: 0, omittedByCode: {}, limits: ['folder_limit'], splits: []};
  const html = bringInSheetHtml(buildBringInView(emptyPlan, {language: 'en', onBoard: false, destination: 'new', boardName: ''}), 'en');
  assert.match(html, /This folder wasn’t opened/);
});
