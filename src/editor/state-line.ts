import {word} from '../ui/words';
import {esc} from '../html';
import type {Language} from '../i18n';

/** One-line editor status for the status bar and for screenshot-reading agents. */
export function stateLine(s:{page:string;blocks:number;selectedKind?:string;selectedName?:string;selectedPage?:string;system:string;approved:boolean;viewport:'desktop'|'mobile';saved:boolean;language:Language}){
  const {language}=s;
  const parts=[
    `${word('status.page',language)} ${s.page}`,
    `${s.blocks} ${word('status.components',language)}`,
    s.selectedKind?`${word('status.selected',language)} ${s.selectedName||s.selectedKind}`:s.selectedPage!==undefined?word('status.selectedPage',language,{name:s.selectedPage}):(word('status.noSelection',language)),
    s.system,
    s.approved?(word('status.approved',language)):(word('status.draft',language)),
    s.viewport==='mobile'?(word('status.mobile',language)):(word('status.desktop',language)),
    s.saved?(word('status.saved',language)):(word('status.unsaved',language)),
  ];
  return parts.map(p=>esc(p)).join(' <span class="status-divider">/</span> ');
}
