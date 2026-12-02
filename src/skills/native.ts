import {invoke} from '@tauri-apps/api/core';
import {credential} from '../import/native';
import {pageStorage} from '../storage';
import {createSkillBook,type DiskSkill,type SkillDisk} from './book';

function shell(){
  try{return credential();}catch{throw [{code:'desktop',file:''}];}
}
const disk:SkillDisk={
  status:selected=>invoke<DiskSkill[]>('skills_status',{shell:shell(),selected}),
  read:(name,file,expectedCopyId)=>invoke('skills_read',{shell:shell(),name,file,expectedCopyId}),
  install:name=>invoke('skills_install',{shell:shell(),name}),
  remove:(name,knownEdits)=>invoke('skills_remove',{shell:shell(),name,knownEdits}),
};
export const skillBook=createSkillBook(pageStorage(()=>window.localStorage),disk);
