import catalogue from './catalogue.json';
import {boardChoices,needsCopyMigration,skillName,type Choice,type ChoiceStore} from './board';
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
  status(selected?:string[]):Promise<DiskSkill[]>;
  install(name:string):Promise<FileReceipt>;
  remove(name:string,knownEdits:Edits):Promise<FileReceipt>;
  read(name:string,file:string,expectedCopyId?:string):Promise<{text:string;licence:DiskSkill['licence']}>;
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
  return {error,code,reasons,...(code==='desktop'?{}:{status:code==='person_only'?403:409})};
}
export function createSkillBook(store:ChoiceStore,disk:SkillDisk){
  const choices=boardChoices(store);
  function projectChoice(name:string,skill:DiskSkill|undefined,choice?:Choice){
    let issue:'missing'|'replaced'|'unreadable'|'needs_choice'|null=null;
    if(choice){
      if(!skill)issue='missing';
      else if(choice.copyId && skill.copyId && choice.copyId!==skill.copyId)issue='replaced';
      else if(skill.reasons.length || !skill.copyId)issue='unreadable';
      else if(!choice.copyId)issue='needs_choice';
    }
    let reasons=skill?.reasons??[];
    if(issue && issue!=='unreadable')reasons=[{code:issue,file:name}];
    else if(issue==='unreadable'&&!reasons.length)reasons=[{code:'io',file:name}];
    const row=skill??{name,state:'missing' as const,description:null,kind:null,licence:null,bytes:0};
    return {...row,chosen:!!choice,on:!!choice&&!issue,choiceIssue:issue,readable:!!skill&&!reasons.length,reasons};
  }
  async function boardRows(board:string,canSave:boolean,current=choices.load(board)){
    const diskRows=await disk.status(current.choices.map(c=>c.name));
    const selected=choices.migrate(board,current,diskRows,canSave);
    const chosen=selected.choices.map(c=>projectChoice(c.name,diskRows.find(r=>r.name===c.name),c));
    const rows=[
      ...chosen.filter(r=>r.on),...chosen.filter(r=>!r.on),
      ...diskRows.filter(r=>!selected.choices.some(c=>c.name===r.name)).map(r=>projectChoice(r.name,r)),
    ];
    return {rows,choicesSaved:selected.saved};
  }
  async function list(board:string){
    const {rows,choicesSaved}=await choices.locked(canSave=>boardRows(board,canSave));
    const skills=rows.filter(r=>r.state!=='recovery').map(({name,description,kind,licence,bytes,state,on,chosen,choiceIssue,readable,reasons})=>
      ({name,description,kind,licence,bytes,state,on,chosen,choiceIssue,readable,reasons}));
    return {ok:true,skills,choicesSaved,...(!skills.some(s=>s.chosen)?{note:skillWords('none').en}:{})};
  }
  return {
    async status(board:string){
      const {rows,choicesSaved}=await choices.locked(canSave=>boardRows(board,canSave));
      const occupied=new Set(rows.map(p=>p.name.normalize('NFD').toUpperCase().toLowerCase()));
      const missing=catalogue.skills.filter(s=>!occupied.has(s.name)).map(s=>projectChoice(s.name,undefined));
      return {catalogue,skills:[...rows,...missing],choicesSaved};
    },
    async switch(board:string,name:string,on:boolean,d:Dispatch|undefined){
      person(d,on?'on':'off');
      if(!skillName.test(name))reject('name',name);
      return choices.locked(async canSave=>{
        let copyId:string|undefined;
        if(on){
          const rows=await disk.status(),skill=rows.find(s=>s.name===name);
          if(!skill)reject('missing',name);
          if(skill.reasons.length)throw skill.reasons;
          if(!skill.copyId)reject('io',name);
          copyId=skill.copyId;
        }
        const result=choices.change(board,name,on,copyId,canSave);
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
    async read(board:string,name:string,file='SKILL.md',range:{start?:number;end?:number}={}){
      const {text,licence}=await choices.locked(async canSave=>{
        const current=choices.load(board);
        const choice=current.choices.find(c=>c.name===name);
        if(!choice){
          if(!current.read)reject('io',name);
          return disk.read(name,file,undefined);
        }
        if(!needsCopyMigration(choice))return disk.read(name,file,choice.copyId);
        const {rows}=await boardRows(board,canSave,current);
        const row=rows.find(r=>r.name===name)!;
        if(!row.readable)throw row.reasons;
        if(!('copyId' in row) || !row.copyId)reject('io',name);
        return disk.read(name,file,row.copyId);
      });
      const {html,...page}=htmlWindow(text,range);
      return {ok:true,note:skillWords('note').en,name,file,licence,...page,text:html};
    },
  };
}
