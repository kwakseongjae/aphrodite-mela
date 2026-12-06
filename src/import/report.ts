import type {ImportResult} from './html';
import type {Language} from '../i18n';
import {word,words,type WordKey} from '../ui/words';

export function importReport(report:ImportResult,language:Language){
  const reason=(code:string)=>{
    const key=`import.${code}` as WordKey;
    return Object.hasOwn(words,key)?word(key,language):code;
  };
  const lines:string[]=[];
  if(report.pages.length)lines.push(word('import.done',language,{n:String(report.pages.length)}));
  for(const {name,code} of [...report.documents,...report.skipped]){
    lines.push(word('import.issue',language,{name,reason:reason(code)}));
  }
  if(report.remote)lines.push(word('import.remote',language,{n:String(report.remote)}));
  if(report.overflow.documents||report.overflow.skipped)lines.push(word('import.overflow',language,{
    documents:String(report.overflow.documents),files:String(report.overflow.skipped),
  }));
  if(report.finishIssue)lines.push(word('import.finish',language,{reason:reason(report.finishIssue.code)}));
  return lines.join(' ')||word('import.none',language);
}
