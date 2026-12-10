import {esc} from '../html';
import {icon} from '../design/icon';
import type {Language} from '../i18n';
import type {Project} from '../model';

/**
 * The bodies of the dialogs home opens: rename, delete, delete a workspace, where the work lives.
 * main.ts keeps the frame (showModal) and what each answer does; these say what the person sees and
 * reaches inside it, with the parts from src/ui. Ids, field names and data-action are what main.ts and
 * the gates read, so they stay as they were.
 */
const say=(language:Language,en:string,ko:string)=>language==='ko'?ko:en;
const foot=(...buttons:string[])=>`<div class="ui-home-form-foot">${buttons.join('')}</div>`;

export function renameDialogHtml(language:Language,project:Pick<Project,'id'|'name'>){
  return `<form id="hub-rename-form" class="ui-home-form"><input type="hidden" name="projectId" value="${esc(project.id)}"><label class="ui-label">${say(language,'Board name','보드 이름')}<input class="ui-input" name="name" autocomplete="off" required maxlength="100" value="${esc(project.name)}"></label>${foot(`<button class="ui-btn ui-btn-primary ui-btn-md" type="submit">${say(language,'Rename board','보드 이름 변경')}</button>`)}</form>`;
}

/** The answer that loses nothing comes first. */
export function deleteDialogHtml(language:Language,project:Pick<Project,'id'>){
  return `<div class="ui-home-form"><p class="ui-home-form-text">${say(language,'It disappears from Home. The files already kept for this board stay on disk, and exported files are untouched.','홈에서 사라집니다. 이 보드에 모아 둔 파일은 디스크에 남고, 내보낸 파일도 그대로입니다.')}</p>${foot(`<button class="ui-btn ui-btn-secondary ui-btn-md" type="button" data-action="close-modal">${say(language,'Keep it','그대로 두기')}</button>`,`<button class="ui-btn ui-btn-danger ui-btn-md" type="button" data-action="hub-delete-confirm" data-id="${esc(project.id)}">${icon('trash-2','ui-icon ui-icon-sm')}${say(language,'Delete board','보드 삭제')}</button>`)}</div>`;
}

export function workspaceDeleteDialogHtml(language:Language,id:string,count:number){
  return `<div class="ui-home-form"><p class="ui-home-form-text">${count?say(language,`Its ${count} board(s) move to the workspace you land in. Nothing is deleted.`,`보드 ${count}개는 이동한 작업 공간으로 옮겨집니다. 삭제되지 않습니다.`):say(language,'It holds no boards.','보드가 없습니다.')}</p>${foot(`<button class="ui-btn ui-btn-secondary ui-btn-md" type="button" data-action="close-modal">${say(language,'Keep it','그대로 두기')}</button>`,`<button class="ui-btn ui-btn-danger ui-btn-md" type="button" data-action="ws-delete-confirm" data-id="${esc(id)}">${icon('trash-2','ui-icon ui-icon-sm')}${say(language,'Delete workspace','작업 공간 삭제')}</button>`)}</div>`;
}

export function storageDialogHtml(language:Language,path:string){
  const fact=(glyph:string,file:string,what:string)=>`<li>${glyph}<span><b class="ui-mono">${file}</b> · ${what}</span></li>`;
  return `<div class="ui-home-form"><div class="ui-home-path"><code class="ui-mono">${esc(path)}</code><button class="ui-btn ui-btn-secondary" type="button" data-action="copy-storage-path">${icon('copy','ui-icon ui-icon-sm')}${say(language,'Copy path','경로 복사')}</button></div><ul class="ui-home-facts">${fact(icon('hard-drive','ui-icon ui-icon-sm'),'library.json',say(language,'your current boards','현재 보드 보관함'))}${fact(icon('history','ui-icon ui-icon-sm'),'library.previous.json',say(language,'the previous save, kept automatically','직전 저장본 · 자동 보관'))}${fact(icon('folder-open','ui-icon ui-icon-sm'),'project-vault-v1/',say(language,'per-board images and DESIGN.md snapshots (Files on a board card)','보드별 이미지·DESIGN.md 스냅샷 (보드 카드의 파일)'))}</ul><p class="ui-help">${say(language,'If another window changed the files, this one does not write over them. It stops saving and opens a dialog that offers a backup file and reloading.','다른 창이 파일을 바꾸면 이 창은 그 위에 덮어쓰지 않아요. 저장을 멈추고, 백업 파일과 다시 불러오기를 고를 수 있는 창을 띄워요.')}</p>${foot(`<button class="ui-btn ui-btn-secondary ui-btn-md" type="button" data-action="hub-backup">${icon('download','ui-icon ui-icon-sm')}${say(language,'Save a workspace backup','작업 공간 백업 저장')}</button>`,`<button class="ui-btn ui-btn-secondary ui-btn-md" type="button" data-action="hub-recovery">${icon('download','ui-icon ui-icon-sm')}${say(language,'Save raw recovery files','원본 복구 파일 저장')}</button>`)}</div>`;
}
