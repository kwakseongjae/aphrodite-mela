import {skillBook} from './skills/native';
import {explainSkillError} from './skills/book';
import { createIcons, createElement } from 'lucide';
import {message as nativeQuestion} from '@tauri-apps/plugin-dialog';
/** Last-resort crash surface: a blank webview hides everything, so what stopped is said in one sheet over the page (src/ui/notices.ts). */
// An edit 보기 전용 held back (class Held below) has been told to the person already; it is not a failure.
window.addEventListener('error',e=>{if((e.error as Error|undefined)?.name==='Held'){e.preventDefault();return;}showFatal(`${e.message}\n${e.filename??''}:${e.lineno??''}:${e.colno??''}`);});
window.addEventListener('unhandledrejection',e=>((e as PromiseRejectionEvent).reason as Error|undefined)?.name==='Held'?e.preventDefault():showFatal(`Unhandled promise rejection: ${String((e as PromiseRejectionEvent).reason).slice(0,600)}`));
 import { icons } from './icons';
import { assemble, canonicalSystem, catalog, currentPage, agentRevision, approvalPrint, fingerprint, importDesignMarkdown, initialProject, isApproved, makeBlock, parseProject, systems, uid, type Block, type BlockKind, type Project,safeImage,MAX_PAGES} from './model';
import { blockHtml, esc, pageHtml, themeVars, renderTree } from './render';
import {catalogView} from './design/catalog-view';
import {filteredKinds,normalizeCatalogFilter,emptyCatalogFilter} from './design/catalog-filter';
import { providers, supportsProvider } from './providers';
import {implementations,explorerBlock,catalogMime,parseCatalogChoice,catalogGroup,type CatalogChoice} from './design/component-explorer';
import './design/component-explorer.css';
import {pinShelf,shelfPage} from './design/shelf';
import {begin,end,newHistory,stepForScreen,changeAside,HumanOnlyStep,StepDoesNotFit} from './ledger/session';
import {screenRefuses} from './editor/screens';
import {supportsComponentTheme,componentAccent,primaryEffect,type ComponentTheme} from './design/component-theme';
import {hydrateNativeLibraries} from './design/native-library';
import {mountNativePreview} from './design/native-preview';
import {themeProposal,applyThemeProposal} from './design/theme-proposal';
import { canParent, frameStyle, layoutStyle, validLayout } from './layout';
import {mountPointerEditor} from './editor/pointer-editor';
import {applyEditorCommand,type EditorCommand} from './editor/commands';
import {mountLayerReorder} from './editor/layer-reorder';
import {rerenderPreservingScroll} from './editor/scroll-continuity';
import {collectionRows} from './design/collection';
import {pointerLabPage} from './editor/pointer-lab';
import {moaPage} from './moa';
import './moa.css';
import { buildPrompt, designMarkdown, exportBundle, fileName, saveFile } from './export';
import { tokensJson } from './design/tokens';
import { sceneManifest } from './components';
import type { DesignSystem } from './model';
import './style.css';
import './page.css';
import './reference.css';
import { analyzeReference, composeDirections, directions, suggestCopy, type ReferenceAnalysis } from './reference';
import { componentIdentity } from './components';
import type { Page } from './model';
import {cloneBlocks} from './model';
import { isPattern, patternSpecs, patternVariants, patternStates, type PatternOptions } from './patterns';
import { defaultPlanningText } from './pattern-render';
import { installPatternRuntime } from './pattern-runtime';
import './patterns.css';
import {changeReceipt} from './agent/run';
import {nodePath} from './agent/context';
import {planVibe,applyVibe,type VibePlan} from './design/vibe';
import {bridgeHtml,brandHtml} from './design/studio';
import {vibeLanguageFormHtml as vibeFormHtml,localizedVibePreviewHtml as vibePreviewHtml,emptyPageVibeHtml} from './design/vibe-language-form';
import {readUiLanguage,detectUiLanguage,saveUiLanguage,isLanguage,setContentLanguage,languageSettingsHtml,controlText,type Language} from './i18n';
import {verifyReference,referenceIssue,referenceSources} from './design/bridge';
import './design/studio.css';
import {readLibrary,upsertProject,cloneProject,importedProject,visibleEntries,moveEntries,moveEntry,workspaceCounts,LIBRARY_KEY,LEGACY_KEY,type Library,type LibraryFilter,markOpened,libraryRefusal,rememberSaved,writeLibraryText,LIBRARY_LIMIT_BYTES,BROWSER_LIBRARY_ESTIMATE,boardToOpen,readTidied,libraryText,type LibraryLimit} from './workspace/library';
import {clip,halfPairIn,wholeText} from './text';
import {readWorkspaces,writeWorkspaces,createWorkspace,renameWorkspace,setWorkspaceAvatar,setActiveWorkspace,deleteWorkspace,avatarStyle,avatarContent,DEFAULT_WORKSPACE_ID,WORKSPACE_COLORS,type Workspace,type WorkspaceAvatar,type WorkspaceBook} from './workspace/workspaces';
import {workspaceFormHtml} from './workspace/workspace-ui';
import {semanticTokens,resolveTokens,type SemanticToken} from './design/tokens';
import {importDesignGraph,importSummary,graphSystem} from './design/omd';
import {createUpdates} from './editor/updates';
import {isWrite,judge,judgeScreenVerb,screenVerbCall,gateFor,personalSkillRefusal,normalizeCaller,HUMAN,type Authority,type Holder,type Mode,type Verdict,connectionState,humanOnlyBlocked,isDoorAction,mayWrite,readAllowed,allowAgent,forgetAgent,ANYONE} from './agent/authority';
import {unknownValue, MISSING_BASE_REVISION} from './agent/errors';
import {findInLibrary} from './agent/find';
import {sendBridgeReply,takeWindowScreenshot} from './agent/screenshot';
import {actionRow,commandById,commands,filePickerNotice,gradeOfKind,personalSkillRow,personRefusal} from './agent/commands.mjs';
import {serial} from './serial';
import {hopLimit} from './page-hops';
import {localLookups} from './local-lookups';
import {pushToast,expireToasts,dismissToast,nextExpiry,toastHtml,settleUndo,type Toast} from './design/toasts';
import {focusOnSurface,installPress,pressOrigin,rememberFocus,restoreFocus,takeReturnFocus,topSurface} from './ui/press';
import {troubleKind,troubleDialog,backupFormat,troubleMarkHtml,connectMarkHtml,connectionMenuHtml,renderFailedHtml,reloadConfirm,type Trouble} from './ui/notices';
import {designContract,designTokens,componentVocabulary,closedCanvas,closedRender,HOME_CANVAS_HINT,pageHtmlRead,pageTextRead,renderRefusal,changesForReply,screenPage,screenSelectedBlock} from './agent/contract';
import {parseBatch,type Batch,type Op} from './agent/ops';
import {preflightBatch,runBatch,importMedia,heldBatch,type BatchResult} from './agent/apply';
import {filesNamed,isFreePage,loadFreePage,renderDocument,linkOut,FRAME_ALLOW,mediaRefusal,mediaFrame,mediaNamed,mediaMimes,type PageMedia,browserFrameHost,desktopFrameHost,type FrameHost} from './free-page';
import {morph,frameKey} from './editor/board';
import {isStarterPage,visiblePages,hasSectionPage,newBoard,shownPage,firstShown,placeFrame,placeNewFrames,revealStarter,fullBoard} from './editor/starter';
import {callerMarkHtml} from './agent/caller-mark';
import {saveBadgeHtml,type SaveState} from './editor/save-badge';
import {exportBodyHtml} from './editor/export-view';
import {exportPage,pageSource,pageDownload,type ExportChoice,base64} from './page-export';
import {readBoardFile,boardFileBytes,writeBoardFile,outgoing,outgoingCount,carriedNow,heldFromAgent,contentId,readOpenLink,openLink,isBoardFileName,MAX_BOARD_FILE,BOARD_FILE,type OpenLink,type ReadBoard} from './board-file';
import {changesSince,designOf,LEDGER_RESERVE,type Change} from './ledger/ledger';
import {guideFor,considerAsk,ASK_COOLDOWN_MS,ALLOWED_KEY,LEGACY_CONNECT_KEY,type AskState} from './agent/guide';
import {describeCaller} from './agent/callers';
import {homeStorageContents,workspaceHome,projectCards,type HubView} from './workspace/home';
import {renameDialogHtml,deleteDialogHtml,workspaceDeleteDialogHtml,storageDialogHtml} from './workspace/home-dialogs';
import {homeCopy} from './workspace/home-copy';
import {sampleCategories,samplesIn,sampleSrc,sampleImages,type SampleCategory} from './design/sample-images';
import {sanitizeFamily,fontStack,freeFonts,fontsFor,licenseNote,type FreeFont} from './design/fonts';
import {localRef,parseLocalRef,localRefsIn,dataUrl,cachedLocal,cacheLocal,forgetLocal,hydrateLocalImages,readableImages,isWide,inScope,type LocalLibrary,type LocalImage,type LocalScope} from './design/local-images';
import {syncKeyedChildren} from './workspace/grid-sync';
const hubCardCache=new Map<string,Element>();
import {nothingToPreview,dockShortcut} from './editor/dock';
import {cardTabsHtml,isCardTab,clusterLeftHtml,clusterRightHtml,railHtml,panelHeadHtml,cardToolsHtml,bareHintHtml,frameMenus,isPanelView,type CardTab,type FrameState,type PanelView} from './editor/frame';
import {isViewOnly,setViewOnly,heldRow,lockStorageChanged,followStoredLock} from './workspace/view-only';
import {helpMenuItems,themeRows} from './editor/help-menu';
import {shortcutsBodyHtml,shortcutKeys,shortcutLabel,shortcutWord} from './editor/shortcuts';
import {readTheme,saveTheme,shownTheme,applyTheme,isThemeChoice,nativeLook,themeKey,type ThemeChoice} from './theme';
import {importReport} from './import/report';
import {pageStorage} from './storage';
import {boardWords} from './workspace/board-words';
/** Everything the app keeps in the browser goes through this: a browser that refuses storage starts the app on its defaults (src/storage.ts). */
const store=pageStorage(()=>window.localStorage);
import {placeProposals,resolveProposal} from './agent/proposals';
import {installMenuSelects} from './design/menu-select';
import {parseAgentCommand,bridgeExamples,reasonOf,REMOVED_COMMAND,type AgentCommand} from './agent/bridge';
import {agentDispatch,dispatchOf,send,isAgentSurface,refusal,sourceFor,typedInto,watchTyping,NOBODY,type AgentSurface,type Dispatch} from './agent/dispatch';
import {listen as tauriListen} from '@tauri-apps/api/event';
import {readOnboarding,writeOnboarding,welcomeHtml,sampleProject,tourSteps,tourCardHtml} from './workspace/onboarding';
import {readBreadcrumb,writeBreadcrumb,storeVanished,crumbFor} from './workspace/breadcrumb';
import {ensureSpace,frameWidth,framePresets,tidyFrames,moveFrame,zoomAt,panBy,fitCamera,unionBox,stepZoom,readCamera,writeCamera,openingCamera,cameraLabel,isFramePreset,clampWidth,screenToWorld,FRAME_GAP,type Camera,type FramePreset,type FrameLayout} from './editor/space';
import {devPanelHtml,devPanelCopyPayload} from './editor/dev-panel';
import {commandTable,commandPaletteHtml,stateLine,filterCommands,sectionOnly,quickKey} from './editor/command-palette';
import {word} from './ui/words';
import {installTips} from './ui/tooltip';
import {installPops,registerPop,escapePop,closePops,dismissMenus,openPops} from './ui/popover';
import {libraryRuntimeReady,loadLibraryRuntime,needsLibraryRuntime} from './library-render';
import {referencesPanelHtml,type ReferenceScope} from './design/references';
import {createArchive} from './workspace/archive';
import {fitWithin,worthShrinking,base64Of} from './design/downscale';
import './ui/screens/home.css';
import './ui/screens/surfaces.css';
import './ui/screens/shell.css';
import './ui/screens/frame.css';
import {invoke,isTauri,convertFileSrc} from '@tauri-apps/api/core';
import {brandLockup} from './design/logo';
import {vaultHtml,type Vault} from './workspace/vault';
import './workspace/vault.css';
let vaultProjectId='',vaultState:Vault|undefined,vaultReading:{name:string;text?:string;image?:string}|undefined;
import {WindowSaves} from './workspace/save-state';
import {bringIn} from './workspace/bring-in';
import {windowCloser,closeRequests,SAVE_LIMIT,StillSaving,WindowRefused,type CloseAnswer} from './workspace/closing';
let storagePath='Browser local storage';
const saves=new WindowSaves(text=>writeLibraryText(store,text),saveChanged,
  (revision,boards)=>writeBreadcrumb(store,crumbFor(storagePath,revision,boards,new Date())));
const nativeDesktop=isTauri();
document.documentElement.classList.toggle('native-desktop',nativeDesktop);
/** Free pages and media on the board: how frames get their documents here (src/free-page.ts decides), and the board layer that keeps them (src/editor/board.ts). */
// `?page-wall=off` makes the browser build answer as a Mac without the page wall does, to see and check the placeholder there.
const frameHost:FrameHost=nativeDesktop?desktopFrameHost({invoke,fileSrc:convertFileSrc}):browserFrameHost({pageWall:new URLSearchParams(location.search).get('page-wall')==='off'?false:undefined});
/** What the page wall last said (src/free-page.ts pageWall): undefined until asked. A free page's frame is made only after a yes; after a no the board shows a placeholder. */
let pageWallKnown:boolean|undefined;
function pageWall(d?:Dispatch){return frameHost.pageWall().catch(()=>false).then(on=>{const was=pageWallKnown;pageWallKnown=on;if(on!==(was??true)&&screen==='editor')render(d);return on;});}
type FramePlace=(frame:HTMLIFrameElement)=>void;
/** The one place a free page's frame is made, with its scripts, and only once the page wall says yes. */
async function freePageFrame(page:Page,className:string,place?:FramePlace,d?:Dispatch):Promise<HTMLIFrameElement|undefined>{if(!await pageWall(d))return undefined;const frame=document.createElement('iframe');frame.setAttribute('sandbox','allow-scripts');frame.setAttribute('allow',FRAME_ALLOW);frame.className=className;frame.dataset.framePage=page.id;frame.title=page.name;place?.(frame);return frame;}
/** What stands where a free page would be when the page wall does not hold: its name, and why it is not drawn. */
/** The small tag after a page's name in the list: what kind of file it is, or how long a video runs. */
function pageKindTag(p:Page){const m=p.media;if(m){if(m.mime.startsWith('video/')&&m.duration)return `${Math.floor(m.duration/60)}:${String(Math.round(m.duration%60)).padStart(2,'0')}`;const sub=m.mime.split('/')[1]??'';return esc(sub==='jpeg'?'JPG':sub.toUpperCase());}return p.kind==='html'?'HTML':word('frame.sections',uiLanguage);}
function unframedHtml(p:Page){return `<div class="board-unframed" data-unframed-page="${esc(p.id)}" role="note"><strong>${esc(p.name)}</strong><span>${word('frame.cannotDraw',uiLanguage)}</span></div>`;}
const FREE_PAGE_HEIGHT=900;
function freePageItem(p:Page&{html:string},f:FrameLayout){const id=esc(p.id),unframed=pageWallKnown===false;return `<div class="board-item" data-keep="item:${esc(project.id)}:${id}:${frameKey(p.id,p.html)}${unframed?`:unframed:${esc(p.name)}`:''}" data-keep-whole data-free-page="${id}" style="height:${f.height??FREE_PAGE_HEIGHT}px">${unframed?unframedHtml(p):''}<div class="board-shield" data-action="page" data-id="${id}" data-frame-handle="${id}" data-board-shield="${id}"></div></div>`;}
/** A picture or a video on the board. Its file is found once the item is on the board (mountBoard); a video waits for a press on its play button. */
function mediaItem(p:Page,m:PageMedia,f:FrameLayout){const id=esc(p.id),video=m.mime.startsWith('video/');return `<div class="board-item board-media" data-keep="media:${esc(project.id)}:${id}:${esc(m.src)}" data-keep-whole style="height:${f.height??FREE_PAGE_HEIGHT}px">${video?`<video data-board-media="${id}" preload="metadata" playsinline></video>`:`<img data-board-media="${id}" alt="${esc(p.name)}" draggable="false">`}<span class="board-missing" hidden>${word('frame.missingFile',uiLanguage)}</span><div class="board-shield" data-action="page" data-id="${id}" data-frame-handle="${id}" data-board-shield="${id}"></div>${video?`<button type="button" class="ui-icon-btn ui-icon-btn-md board-play" data-board-play="${id}" aria-label="${word('frame.play',uiLanguage)} ${esc(p.name)}">${icon('play')}</button>`:''}</div>`;}
/** The editor drawn again around what the board holds: a frame already on it stays, and keeps running. */
function paintApp(html:string){if(!app.querySelector('#space-world')){app.innerHTML=html;return;}const fresh=document.createElement('template');fresh.innerHTML=html;morph(app,fresh.content);}
/** Gives each new frame on the board its page. A frame that was kept already has it. */
/** Board items whose frame is being made: kept here, since the board item's own attributes are brought back to the template's on every paint (morph). */
const framing=new WeakSet<HTMLElement>();
function mountBoard(d?:Dispatch){mountMedia();for(const item of app.querySelectorAll<HTMLElement>('.board-item[data-free-page]')){const page=project.pages.find(p=>p.id===item.dataset.freePage);if(!page||!isFreePage(page)||item.querySelector('.board-unframed'))continue;const frame=item.querySelector<HTMLIFrameElement>('iframe[data-frame-page]');if(frame){frame.title=page.name;frame.inert=enteredPage!==page.id;if(frame.dataset.mounted==='busy'||frame.dataset.mounted&&!frame.dataset.missing)continue;}else if(framing.has(item))continue;void (async()=>{
  // A frame that named a file this board did not have is loaded again once the file is here; one that has all it names is left running.
  // Asked the way the frame is given its files (frameCost): a file the board has but cannot put in a frame changes nothing.
  if(frame?.dataset.mounted&&!(await Promise.all(frame.dataset.missing!.split(' ').map(sha=>frameHost.frameCost(sha)))).some(cost=>cost!==undefined))return;
  // No frame is made before the page wall answers, and none after a no: the board is drawn again with the placeholder.
  if(!frame)framing.add(item);
  const target=frame??await freePageFrame(page,'board-frame',made=>{made.tabIndex=-1;made.inert=enteredPage!==page.id;made.dataset.mounted='busy';item.prepend(made);},d).finally(()=>framing.delete(item));
  if(!target)return;
  target.dataset.mounted='busy';
  try{const missing=await loadFreePage(target,page,frameKey(page.id,page.html),frameHost);if(missing.length)target.dataset.missing=missing.join(' ');else delete target.dataset.missing;}
  finally{target.dataset.mounted='1';}
})().catch(error=>toast(word('frame.drawFailed',uiLanguage,{error:String(error)})));}}
/**
 * Going into a free page. Shut, a shield lies over the frame: one press selects the page, the wheel moves
 * the board, and the frame takes no input at all (it is inert). Two presses take the shield away and the
 * page has the mouse and the keys until a press outside it or Esc. Neither is an edit.
 */
let enteredPage='',boardProject='';
function boardSection(id:string){return app.querySelector<HTMLElement>(`.space-frame[data-page-id="${CSS.escape(id)}"]`);}
function enterPage(id:string){leavePage();const section=boardSection(id),frame=section?.querySelector<HTMLIFrameElement>('iframe[data-frame-page]');if(!section||!frame)return;enteredPage=id;section.classList.add('entered');frame.inert=false;frame.focus();}
function leavePage(){if(!enteredPage)return;const section=boardSection(enteredPage),frame=section?.querySelector<HTMLIFrameElement>('iframe[data-frame-page]');enteredPage='';section?.classList.remove('entered');if(frame){if(document.activeElement===frame)frame.blur();frame.inert=true;}}
document.addEventListener('dblclick',e=>{const shield=(e.target as HTMLElement).closest?.<HTMLElement>('[data-board-shield]');if(shield&&e.isTrusted)enterPage(shield.dataset.boardShield!);});
document.addEventListener('pointerdown',e=>{if(enteredPage&&!(e.target as HTMLElement).closest?.('.space-frame.entered .board-item'))leavePage();},true);
/**
 * What a page's frame may ask of the host, and only while the person is in it: Esc, a look at another
 * page, a link out shown to the person. Read by which frame sent it, not by what it says it is; no
 * message changes the design, the door or an approval.
 */
addEventListener('message',e=>{
  const frame=Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[data-frame-page]')).find(f=>f.contentWindow===e.source);
  const m=e.data as {aphrodite?:unknown;kind?:unknown;id?:unknown;href?:unknown}|null;
  if(!frame||!m||m.aphrodite!=='frame'||!frame.closest('.space-frame.entered,.preview-modal,.page-view'))return;
  if(m.kind==='escape'){if(frame.closest('.preview-modal'))closeModal();else if(frame.closest('.page-view'))closePageView();else leavePage();}
  else if(m.kind==='page'&&typeof m.id==='string'&&project.pages.some(p=>p.id===m.id)){if(frame.closest('.page-view')){if(!pageViewEntered||pageViewStopped)return;if(!pageViewHops.allow(Date.now())){if(!pageViewStopped){pageViewStopped=true;toast(ui('This page kept showing other pages by itself, so that stopped. Choose a page on the board to go on.','이 페이지가 스스로 다른 페이지를 계속 열어서 멈췄습니다. 보드에서 페이지를 고르면 다시 됩니다.'));}return;}openPageView(m.id,true);}else if(project.starter===m.id){if(frame.closest('.preview-modal')){if(askOpen())return;closeModal();}openPageView(m.id);}else{leavePage();fitFrame(m.id);}}
  else if(m.kind==='link'&&typeof m.href==='string')offerLink(m.href);
});
/** A link out of a free page: shown with its address, opened only by the person's own press on Open. */
function offerLink(href:string){if(modalRoot.children.length)return;const link=linkOut(href);if('refused' in link){toast(ui('This link was not opened: ','이 링크는 열지 않았습니다: ')+link.refused);return;}leavePage();showModal(ui('Open a link','링크 열기'),ui('Nothing opens until you press Open.','열기를 누르기 전에는 아무것도 열리지 않습니다.'),`<p class="link-host ui-text-20" dir="ltr"><strong>${esc(link.host)}</strong></p><p class="link-address"><code dir="ltr" data-tip="${esc(link.href)}">${esc(link.shown)}</code></p><div class="ui-modal-foot ui-modal-foot-plain"><button class="ui-btn ui-btn-secondary ui-btn-md" data-action="close-modal">${ui('Cancel','취소')}</button><button class="ui-btn ui-btn-primary ui-btn-md" data-action="open-link" data-href="${esc(link.href)}">${icon('arrow-up-right','ui-icon ui-icon-sm')}${ui('Open in the browser','브라우저에서 열기')}</button></div>`,'confirm');}
/**
 * One page on its own, filling the window (0.3-P3): back to the board, its name, and Edit in the app. A free
 * page's frame is made by freePageFrame, as everywhere, or the placeholder stands in; the page takes the keys once
 * the person presses into it, and only then can a link in it show another page (0.3-P3-fix1). Opening it, following a page link in it and leaving it change nothing in the design:
 * the board's open page stays what it was. Only Edit in the app opens the page on the board, as the person's own step.
 */
let pageView:{project:string;page:string;key:string}|undefined;
/**
 * Whether the person has pressed into the page seen on its own: the window lost the keys to its frame itself, not to
 * a button of the bar (0.3-P3-fix2 #9); each page shown asks it again (0.3-P3-fix1). And how often its links have
 * shown another page lately: a press inside the frame never reaches the app, so the count goes by time
 * (src/page-hops.ts), and opening a page anew starts it again.
 */
let pageViewEntered=false,pageViewStopped=false;
const pageViewHops=hopLimit();
// Read once the blur is over: a press into the frame moves the keys to it after the window has lost them.
addEventListener('blur',()=>setTimeout(()=>{const on=document.activeElement;if(pageView&&on instanceof HTMLIFrameElement&&pageViewRoot.contains(on))pageViewEntered=true;},0));
const pageViewRoot=document.createElement('div');pageViewRoot.id='page-view-root';document.body.append(pageViewRoot);
const pageViewKey=(p:Page)=>frameKey(p.id,p.html??JSON.stringify(p.media??p.blocks));
/** 보기 전용 beside the board's name wherever the board is seen without the frame (one page on its own, Preview, Home): the cluster chip's icon, gap and line, as a quiet tag. */
function pageLockHtml(says:'lock.says'|'lock.homeSays'='lock.says'){return `<span class="ui-lock-tag view-only-mark" data-tip="${esc(word(says,uiLanguage))}">${icon('lock-keyhole','ui-icon ui-icon-sm')}<span>${esc(word('lock.name',uiLanguage))}</span></span>`;}
function paintBoardLock(anchor:HTMLElement,id:string,says:'lock.says'|'lock.homeSays'='lock.says'){
  const next=anchor.nextElementSibling,mark=next?.matches('.view-only-mark')?next:null;
  const held=boardLocked(id);
  if(held&&!mark){anchor.insertAdjacentHTML('afterend',pageLockHtml(says));hydrateIconsIn(anchor.parentElement!);}
  else if(!held&&mark)mark.remove();
}
function paintHomeLocks(key?:string|null){
  for(const card of app.querySelectorAll<HTMLElement>('[data-project-id]')){
    const id=card.dataset.projectId!,name=card.querySelector<HTMLElement>('.ui-board-card-name,.ui-row-name');
    if(name&&(key===undefined||lockStorageChanged(key,id)))paintBoardLock(name,id,'lock.homeSays');
  }
}
function openPageView(id:string,hop=false,d?:Dispatch){
  const page=project.pages.find(p=>p.id===id);if(!page||screen!=='editor')return;
  dismissMenus();leavePage();pageView={project:project.id,page:id,key:pageViewKey(page)};pageViewEntered=false;if(!hop){pageViewStopped=false;pageViewHops.reset();}
  const kind=page.kind==='html'?word('pageView.page',uiLanguage):page.media?(page.media.mime.startsWith('video/')?word('pageView.video',uiLanguage):word('pageView.picture',uiLanguage)):word('pageView.section',uiLanguage);
  pageViewRoot.innerHTML=`<div class="page-view" data-page-view="${esc(id)}" role="dialog" aria-modal="true" aria-label="${esc(page.name)}"><header class="page-view-bar ui-pagebar"><button type="button" class="page-view-back ui-icon-btn" data-action="page-view-close" aria-label="${word('pageView.backKey',uiLanguage,{key:shortcutWord('close')})}" data-tip="${word('pageView.back',uiLanguage)}" data-keys="${esc(shortcutKeys('close'))}">${icon('chevron-left','ui-icon')}</button><span class="ui-pagebar-from" data-page-lock>${esc(project.name)}</span>${viewOnlyNow()?pageLockHtml():''}<span class="ui-pagebar-slash">/</span><strong class="page-view-title ui-pagebar-title">${esc(page.name)}</strong><span class="page-view-kind ui-pagebar-size">${kind}</span><span class="ui-pagebar-push"></span><span class="ui-notice-marks" data-notice-marks>${marksHtml()}</span><button type="button" class="page-view-edit ui-btn ui-btn-primary ui-btn-md" data-action="page-view-edit">${icon('mouse-pointer-2','ui-icon ui-icon-sm')}<span>${word('pageView.edit',uiLanguage)}</span></button></header><div class="page-view-body" data-page-view-body>${page.kind||page.media?'':`<iframe class="page-view-frame" title="${esc(page.name)}" sandbox="allow-scripts"></iframe>`}</div></div>`;
  hydrateIconsIn(pageViewRoot);syncStateAttributes();
  const body=pageViewRoot.querySelector<HTMLElement>('[data-page-view-body]')!;
  if(isFreePage(page)){
    void freePageFrame(page,'page-view-frame',undefined,d).then(async frame=>{
      if(!body.isConnected)return;
      if(!frame){body.innerHTML=unframedHtml(page);return;}
      // Set the page as the frame's first navigation, before it can take a press.
      await loadFreePage(frame,page,frameKey(page.id,page.html),frameHost);
      if(body.isConnected)body.append(frame);
    }).catch(error=>toast(word('frame.drawFailed',uiLanguage,{error:String(error)})));
  }
  else if(page.media){const video=page.media.mime.startsWith('video/'),el=document.createElement(video?'video':'img');el.className='page-view-media';if(el instanceof HTMLVideoElement){el.controls=true;el.playsInline=true;}else el.alt=page.name;body.append(el);void frameHost.mediaUrl(page.media.src.slice('media:'.length)).then(url=>{if(url)el.src=url;else if(body.isConnected)body.innerHTML=`<p class="board-missing">${word('frame.missingFile',uiLanguage)}</p>`;});}
  else mountPagePreview(body.querySelector<HTMLIFrameElement>('iframe')!,project,page);
}
function closePageView(){if(!pageView)return;pageView=undefined;pageViewRoot.innerHTML='';syncStateAttributes();}
/**
 * What comes in from outside, links and board files, one at a time (0.3-P3-fix2 #8). Each waits for every dialog to
 * close (the request to edit or any other) and never closes one; it waits again after each wait of its own, and looks
 * up what it opens only then. A newer link makes an older one, waiting or on its way, open nothing.
 */
const opening=serial();
/** A dialog is open, the request to edit or any other. */
const linkWaits=()=>askOpen()||modalRoot.children.length>0;
/** Resolves once no dialog is open. */
const noDialog=()=>new Promise<void>(resolve=>{if(!linkWaits()){resolve();return;}const o=new MutationObserver(()=>{if(!linkWaits()){o.disconnect();resolve();}});o.observe(modalRoot,{childList:true,subtree:true});});
let linkSeq=0;
/**
 * Following an aphrodite:// link (src/board-file.ts reads it, here and from macOS): the board it names is opened and
 * the page it names shown on its own. It opens and never edits. A link to a board this Mac does not have changes
 * nothing on screen and says so (any app or page can send one); a link to a page the board no longer has, or to no
 * page, shows the board.
 */
function followOpenLink(link:OpenLink|undefined){const seq=++linkSeq;return opening(()=>followOpenLinkNow(link,seq));}
async function followOpenLinkNow(link:OpenLink|undefined,seq:number){
  const stale=()=>seq!==linkSeq;
  const notHere=()=>toast(ui('That link is to a board this Mac does not have.','이 Mac에 없는 보드를 가리키는 링크입니다.'));
  // It waits for dialogs outside the line of leavings, never in its turn: a turn that waited there would hold up the
  // person's own leaving, from that very dialog (0.3-P3-fix3 #10). A dialog that came up meanwhile sends it back to wait.
  for(;;){
    await noDialog();if(stale())return;
    if(!link||!library.entries.some(e=>e.project.id===link.board)){notHere();return;}
    const done=await leave(async()=>{
      if(linkWaits())return false;
      if(stale())return true;
      const entry=library.entries.find(e=>e.project.id===link.board);
      if(!entry){notHere();return true;}
      if(screen!=='editor'||project.id!==entry.project.id){
        // A board in another workspace opens there, after the board left is written, so saving it moves nothing.
        const ws=entry.workspaceId??DE