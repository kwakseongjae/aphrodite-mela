/**
 * The reference archive, held at arm's length from the editor.
 *
 * The dependencies are a parameter: `ArchiveHost` is the whole of what this needs from the app
 * around it, so it never reaches into module state in `main.ts`.
 */
import {invoke} from '@tauri-apps/api/core';
import type {Project} from '../model';
import {POSTER_PREFIX, type Reference, type ReferenceScope} from '../design/references';
import {shrinkToPoster} from '../design/downscale';

/** Everything the archive needs from the app around it, and nothing else. */
export type ArchiveHost = {
  /** Read live: the person changes project underneath us. */
  project: () => Project;
  desktop: boolean;
  ui: (en: string, ko: string) => string;
  toast: (text: string) => void;
  showModal: (title: string, subtitle: string, body: string) => void;
  /** Redraw the left panel, when what it lists has changed. */
  refreshPanel: () => void;
  /** Whether the board is a record, which takes and gives up nothing kept for it (src/workspace/kinds.ts); says so when it is. Asked again after every wait, just before the write. */
  held: (row: 'outside.keep' | 'outside.unkeep', board: string) => boolean;
  /** Whether the archive tab is the one on screen. */
  onArchiveTab: () => boolean;
};

export type Archive = ReturnType<typeof createArchive>;

export const lookupMessages = {
  https_only: ['Only HTTPS addresses are looked up.', 'HTTPS로 시작하는 주소만 조회합니다.'],
  not_public: ['This address is not a public web page, so it was not looked up. The card is kept as it was.', '공개 웹페이지 주소가 아니어서 조회하지 않고 카드는 그대로 두었습니다.'],
  unavailable: ['That address did not answer. The card is kept and marked.', '주소가 답하지 않습니다. 카드는 남기고 표시해 둡니다.'],
} as const;

export function createArchive(host: ArchiveHost) {
  /* The reference archive. Held in memory only as a cache of what Rust has on disk; the folder is the
     truth, so every change reloads rather than patching this list. */
  let references:Reference[]=[];
  /** Which project the list above belongs to. Without this, opening a second project showed the
      first one's archive until something happened to force a reload. */
  let referencesFor='';
  let referenceScope:ReferenceScope='all';
  const posterCache=new Map<string,string>();

  async function loadReferences(force=false){
    if(!host.desktop)return;
    if(referencesFor===host.project().id&&!force)return;
    try{
      const got=await invoke<{entries:Reference[]}>('references_list',{project:host.project().id});
      references=got.entries??[];referencesFor=host.project().id;
    }catch{/* the folder is the person's; an unreadable one is an empty archive, not an error */}
  }
  /** Posters come back as data URLs one at a time, the way local pictures do. */
  function hydratePosters(root:ParentNode){
    for(const img of Array.from(root.querySelectorAll<HTMLImageElement>(`img[src^="${POSTER_PREFIX}"]`))){
      const id=(img.getAttribute('src')??'').slice(POSTER_PREFIX.length);
      const hit=posterCache.get(id);
      if(hit){img.src=hit;continue;}
      img.removeAttribute('src');
      invoke<{src:string}>('references_poster',{id,project:host.project().id})
        .then(got=>{posterCache.set(id,got.src);img.src=got.src;})
        .catch(()=>{img.closest('.reference-poster')?.classList.add('reference-poster-missing');});
    }
  }
  /**
   * A picture on its way into the archive, cut down to what a card and the analysis actually need.
   * A phone photograph stored whole crossed the bridge as eleven megabytes of base64 the first time
   * its card was drawn; capped at a 1600px long edge it is a few hundred kilobytes and still carries
   * legible text for the on-device reader.
   */
  async function posterFrom(file: File): Promise<string> {
    return shrinkToPoster(new Uint8Array(await file.arrayBuffer()), file.type);
  }

  /** The `reference-*` actions. Returns false for anything that is not ours. */
  async function handle(action: string, el: HTMLElement, pickFile: (accept: string, run: (file: File) => Promise<void>) => void, onPromote: (src: string) => void, fail?: (error: string, status?: number) => void): Promise<boolean> {
    switch(action){
          case 'reference-scope': {
            const next=el.dataset.scope;
            if(fail&&next!=='all'&&next!=='project'&&next!=='global'){fail('reference-scope requires data.scope ("all", "project", or "global").',400);break;}
            referenceScope=(next as ReferenceScope)??'all'; host.refreshPanel(); break;
          }
          case 'reference-add-image': if(el.dataset.scope==='project'&&host.held('outside.keep',host.project().id))break;pickFile('image/png,image/jpeg,image/webp',async file=>{
            if(file.size>16_000_000)throw new Error(host.ui('Pick an image under 16 MB.','16MB 이하 이미지를 골라주세요.'));
            const scope=el.dataset.scope==='project'?host.project().id:undefined;
            const poster=await posterFrom(file);if(scope&&host.held('outside.keep',scope))return;
            await invoke('references_add',{item:{kind:'image',title:file.name.replace(/\.[^.]+$/,''),poster,addedBy:'human'},project:scope});
            await loadReferences(true);host.refreshPanel();
            host.toast(host.ui('Kept in the archive','아카이브에 넣었습니다'));
          });break;
          case 'reference-add-link': {
            host.showModal(host.ui('Keep a reference','레퍼런스 넣기'),host.ui('The address, and a line about why it is here. Nothing is fetched yet — this saves what you typed.','주소와, 왜 넣는지 한 줄. 아직 아무것도 가져오지 않습니다 — 적은 것만 저장합니다.'),
              `<form id="reference-form"><label class="form-label">${host.ui('Address','주소')}<input name="url" type="url" autocomplete="off" placeholder="https://" required></label><label class="form-label">${host.ui('Title','제목')}<input name="title" type="text" autocomplete="off"></label><label class="form-label">${host.ui('Why it is here','왜 넣는지')}<textarea name="note" rows="3" autocomplete="off"></textarea></label><label class="form-label">${host.ui('Tags, separated by commas','태그, 쉼표로 구분')}<input name="tags" type="text" autocomplete="off"></label><div class="modal-actions"><button type="submit" class="primary-button">${host.ui('Keep it','넣기')}</button></div></form>`);
            break;
          }
          case 'reference-promote': {
            if(fail&&!host.desktop){fail('The reference archive is desktop only.');break;}
            if(fail&&!el.dataset.id){fail('reference-promote requires data.id.',400);break;}
            const hit=references.find(r=>r.id===el.dataset.id);
            if(!hit){fail?.(`No reference "${el.dataset.id}".`,404);break;}
            if(!hit.poster){fail?.('That reference has no picture to analyse yet.',409);host.toast(host.ui('That reference has no picture to analyse yet.','그 레퍼런스에는 아직 분석할 그림이 없습니다.'));break;}
            try{
              const got=await invoke<{src:string}>('references_poster',{id:hit.poster,project:host.project().id});
              // Keeping and using are separate. The archive found the picture; putting it on the
              // analysis slot is the editor's business, so hand it back rather than reach in.
              onPromote(got.src);
            }catch(error){fail?.(String(error));host.toast(String(error));}
            break;
          }
          case 'reference-lookup': {
            const hit=references.find(r=>r.id===el.dataset.id);
            if(!hit?.url)break;
            const scope=hit.scope==='project'?host.project().id:undefined;
            if(scope&&host.held('outside.keep',scope))break;
            host.toast(host.ui('Looking it up…','가져오는 중…'));
            try{
              const got=await invoke<{url:string;title:string;poster:string}>('references_fetch',{url:hit.url});
              if(scope&&host.held('outside.keep',scope))break;
              await invoke('references_add',{item:{kind:hit.kind,url:hit.url,title:got.title||hit.title,note:hit.note,tags:hit.tags,poster:got.poster||undefined,addedBy:hit.addedBy,alive:true},project:scope});
              host.toast(got.poster?host.ui('Got the title and a picture','제목과 그림을 가져왔습니다'):host.ui('Got the title without a picture','그림 없이 제목만 가져왔습니다'));
            }catch(error){
              const code=typeof error==='string' && Object.hasOwn(lookupMessages,error)
                ? error as keyof typeof lookupMessages : 'unavailable';
              const [en,ko]=lookupMessages[code];
              if(code!=='unavailable'){host.toast(host.ui(en,ko));break;}
              if(scope&&host.held('outside.keep',scope))break;
              // The card stays: the point of keeping bytes is that a dead link still shows something.
              await invoke('references_add',{item:{kind:hit.kind,url:hit.url,title:hit.title,note:hit.note,tags:hit.tags,addedBy:hit.addedBy,alive:false},project:scope}).catch(()=>{});
              host.toast(host.ui(en,ko));
            }
            await loadReferences(true);host.refreshPanel();
            break;
          }
          case 'reference-open': {
            if(fail&&!host.desktop){fail('The reference archive is desktop only.');break;}
            if(fail&&!el.dataset.id){fail('reference-open requires data.id.',400);break;}
            const hit=references.find(r=>r.id===el.dataset.id);
            if(!hit?.url){fail?.(`No reference URL for "${el.dataset.id}".`,404);break;}
            try{await invoke('open_external',{url:hit.url});}catch(error){fail?.(String(error));host.toast(String(error));}
            break;
          }
          case 'reference-delete': {
            const id=el.dataset.id;if(!id)break;
            const hit=references.find(r=>r.id===id);
            const scope=hit?.scope==='project'?host.project().id:undefined;
            if(scope&&host.held('outside.unkeep',scope))break;
            try{await invoke('references_delete',{id,project:scope});}catch(error){host.toast(String(error));break;}
            await loadReferences(true);host.refreshPanel();
            host.toast(host.ui('Removed from the archive','아카이브에서 뺐습니다'));
            break;
          }
      default: return false;
    }
    return true;
  }

  return {
    /** What the panel lists, and which chip is lit. */
    entries: () => references,
    scope: () => referenceScope,
    setScope: (next: ReferenceScope) => {referenceScope = next;},
    load: loadReferences,
    hydratePosters,
    posterFrom,
    handle,
  };
}
