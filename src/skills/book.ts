import catalogue from './catalogue.json';
import {boardChoices,skillName,type ChoiceStore} from './board';
import {refusal,type Dispatch} from '../agent/dispatch';
import {words,type WordKey} from '../ui/words';
import {htmlWindow} from '../free-page';

export {catalogue};
type SkillKey=Extract<WordKey,`skill.${string}`>;
export type Code=SkillKey extends `skill.${infer C}`?C:never;
export type Reason={code:Code;file:string;key?:string};
export type Edits=Record<string,string|null>;
export type DiskSkill={
  name:string;copyId?:string|null;state:'installed'|'personal'|'recovery';recovery?:{folder:string;original:string|null;restored:boolean};description:string|null;kind:string|null;
  licence:{spdx:string;location:string;file:string|null;evidence?:string;statement?:string}|string|null;bytes:number;
  integrity:'intact'|'edited'|'unreadable'|null;edits:Edits;reasons:Reason[];commit:string|null;installedAt:number|null;
};
type FileReceipt={code:'installed'|'exists'|'removed';indexSaved:boolean};
export interface SkillDisk {
  status():Promise<DiskSkill[]>;
  install(name:string):Promise<FileReceipt>;
  remove(name:string,knownEdits:Edits):Promise<FileReceipt>;
  read(name:string,file:string):Promise<{text:string;licence:DiskSkill['licence']}>;
}
export function skillWords(code:Code){return words[`skill.${code}`];}
function reject(code:Code,file=''):never {throw [{code,file}] satisfies Reason[];}
function person(d:Dispatch|undefined,verb:string){if(refusal(d,'human.skill-'+verb))reject('person_only');}
export function skillReasonText(reason:Reason){
  const message=skillWords(reason.code);
  const context=[reason.file,reason.key].filter(Boolean).join(', ');
  return context?{en:`${message.en} (${context})`,ko:`${message.ko} (${context})`}:message;
}
export function explainSkillError(err:unknown){
  const reasons:Reason[]=Array.isArray(err)&&err.length&&err.every(r=>r&&Object.hasOwn(words,'skill.'+r.code)&&typeof r.file==='string')?err:[{code:'io',file:''}];
  const {code}=reasons[0];
  const error=reasons.map(r=>skillReasonText(r).en).join(' ');
  return {error,code,reasons,status:code==='person_only'?403:409};
}
export function createSkillBook(store:ChoiceStore,disk:SkillDisk){
  const choices=boardChoices(store);
  const copies=(rows:DiskSkill[])=>new Map(rows.filter(r=>!r.reasons.length).map(r=>[r.name,r.copyId??undefined]));
  async function list(board:string){
    const rows=(await disk.status()).filter(r=>r.state!=='recovery');
    const order=choices.names(board,copies(rows));
    const sorted=[...order.map(n=>rows.find(r=>r.name===n)!),...rows.filter(r=>!order.includes(r.name))];
    return {ok:true,skills:sorted.map(({name,description,kind,licence,bytes,state,reasons})=>({name,description,kind,licence,bytes,state,on:order.includes(name),readable:!reasons.length,reasons})),
      ...(!order.length?{note:skillWords('none').en}:{})};
  }
  return {
    async status(board:string){
      const diskSkills=await disk.status();
      const on=choices.names(board,copies(diskSkills));
      const present=diskSkills.map(s=>({...s,on:on.includes(s.name)&&!s.reasons.length}));
      const occupied=new Set(present.map(p=>p.name.normalize('NFD').toUpperCase().toLowerCase()));
      const missing=catalogue.skills.filter(s=>!occupied.has(s.name)).map(s=>({name:s.name,state:'missing' as const,on:false}));
      return {catalogue,skills:[...present,...missing]};
    },
    async switch(board:string,name:string,on:boolean,d:Dispatch|undefined){
      person(d,on?'on':'off');
      if(!skillName.test(name))reject('name',name);
      return choices.locked(async canSave=>{
        let usable:ReturnType<typeof copies>|undefined;
        if(on){
          const rows=await disk.status(),skill=rows.find(s=>s.name===name);
          if(!skill)reject('missing',name);
          if(skill.reasons.length)throw skill.reasons;
          usable=copies(rows);
        }
        const result=choices.change(board,name,on,usable,canSave);
        return {...result,message:skillWords(result.code)};
      });
    },
    async install(name:string,d:Dispatch|undefined){
      person(d,'install');
      const scripted=catalogue.scripted.find(s=>s.repository===name);
      if(scripted)throw [{code:'scripted',file:name,link:scripted.link,installCommand:scripted.installCommand}];
      try{const r=await disk.install(name);return {...r,message:skillWords(r.code)};}
      catch(e){
        const s=catalogue.skills.find(s=>s.name===name);
        if(!s||!Array.isArray(e))throw e;
        throw e.map(r=>({...r,link:s.links[0],installCommand:s.installCommand}));
      }
    },
    async remove(name:string,d:Dispatch|undefined,knownEdits:Edits={}){
      person(d,'remove');
      return choices.locked(async canSave=>{
        const r=await disk.remove(name,knownEdits);
        return {...r,choicesSaved:choices.forgetName(name,canSave),message:skillWords(r.code)};
      });
    },
    forgetBoard:choices.forgetBoard,
    list,
    async read(name:string,file='SKILL.md',range:{start?:number;end?:number}={}){
      const {text,licence}=await disk.read(name,file);
      const {html,...page}=htmlWindow(text,range);
      return {ok:true,note:skillWords('note').en,name,file,licence,...page,text:html};
    },
  };
}
