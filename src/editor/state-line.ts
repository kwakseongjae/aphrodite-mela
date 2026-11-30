import {esc} from '../html';
import type {Language} from '../i18n';

/** One-line editor status for the status bar and for screenshot-reading agents. */
export function stateLine(s:{page:string;blocks:number;selectedKind?:string;selectedName?:string;system:string;approved:boolean;viewport:'desktop'|'mobile';saved:boolean;language:Language}){
  const ko=s.language==='ko';
  const parts=[
    `${ko?'페이지':'Page'} ${s.page}`,
    `${s.blocks} ${ko?'컴포넌트':'components'}`,
    s.selectedKind?`${ko?'선택':'Selected'} ${s.selectedName||s.selectedKind}`:(ko?'선택 없음':'No selection'),
    s.system,
    s.approved?(ko?'승인됨':'Approved'):(ko?'초안':'Draft'),
    s.viewport==='mobile'?(ko?'모바일 390px':'Mobile 390px'):(ko?'데스크톱':'Desktop'),
    s.saved?(ko?'저장됨':'Saved'):(ko?'저장 안 됨':'Unsaved'),
  ];
  return parts.map(p=>esc(p)).join(' <span class="status-divider">/</span> ');
}
