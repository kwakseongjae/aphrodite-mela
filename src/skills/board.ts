/** Board choices live in this person's storage, outside the shared board document. */
export type ChoiceStore = Pick<Storage,'length'|'key'|'getItem'|'setItem'|'removeItem'>;
export const skillName=/^[a-z0-9][a-z0-9-]{0,63}$/;
const prefix='aphrodite-board-skills-v1:';
export type Choice={name:string;copyId?:string};
// v1 stored a decimal mount number. Only this old format can match by inode
// and nanosecond birth time during the one-time upgrade on the same board.
const mountId=/^\d+(:\d+:\d+)$/;
export function needsCopyMigration(choice:Choice){return !choice.copyId||mountId.test(choice.copyId);}
function legacyMatch(saved:string|undefined,current:string|undefined|null){
  const old=saved?.match(mountId);
  const stable=current?.match(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}(:\d+:\d+)$/i);
  return !!old && old[1]===stable?.[1];
}

function parse(value:string|null):Choice[]{
  const items:unknown=JSON.parse(value??'[]');
  if(!Array.isArray(items)||items.length>3)throw Error('Invalid board choices');
  // Older records contain names alone. They cannot identify a replacement directory.
  const choices=items.map(item=>typeof item==='string'?{name:item}:item);
  if(!choices.every(c=>c&&typeof c.name==='string'&&skillName.test(c.name)
    &&(c.copyId===undefined||typeof c.copyId==='string'))
    ||new Set(choices.map(c=>c.name)).size!==choices.length)throw Error('Invalid board choice');
  return choices;
}
export function boardChoices(store:ChoiceStore){
  const last=new Map<string,Choice[]>(),unsaved=new Set<string>();
  function load(id:string){
    try{
      const saved=parse(store.getItem(prefix+id));
      if(!unsaved.has(id))last.set(id,saved);
      return {choices:last.get(id)??[],read:true};
    }catch{return {choices:last.get(id)??[],read:false};}
  }
  function save(id:string,choices:Choice[],canSave:boolean){
    last.set(id,choices);
    try{
      if(!canSave)throw Error();
      if(choices.length)store.setItem(prefix+id,JSON.stringify(choices));
      else store.removeItem(prefix+id);
      unsaved.delete(id);
      return true;
    }catch{unsaved.add(id);return false;}
  }
  // Switching and forgetting across boards share a lock across windows.
  async function locked<T>(act:(canSave:boolean)=>T|Promise<T>):Promise<T>{
    let locks:LockManager|undefined;
    try{locks=globalThis.navigator?.locks;}catch{return act(false);}
    if(!locks)return act(true);
    let started=false;
    try{return await locks.request(prefix,()=>{started=true;return act(true);});}
    catch(error){if(started)throw error;return act(false);}
  }
  return {
    load,
    locked,
    migrate(id:string,current:ReturnType<typeof load>,rows:{name:string;copyId?:string|null}[],canSave:boolean){
      let changed=false;
      const choices=current.choices.map(choice=>{
        const copyId=rows.find(r=>r.name===choice.name)?.copyId;
        if(!copyId||!legacyMatch(choice.copyId,copyId))return choice;
        changed=true;
        return {name:choice.name,copyId};
      });
      const saved=changed?save(id,choices,canSave&&current.read):current.read&&!unsaved.has(id);
      return {choices,saved};
    },
    change(id:string,name:string,on:boolean,copyId:string|undefined,canSave:boolean){
      const current=load(id);
      const choices=current.choices;
      const chosen=choices.some(c=>c.name===name);
      if(on&&!chosen&&choices.length>=3)return {code:'three',saved:!unsaved.has(id)&&current.read} as const;
      let next:Choice[];
      if(!on)next=choices.filter(c=>c.name!==name);
      else if(chosen)next=choices.map(c=>c.name===name?{name,copyId}:c);
      else next=[...choices,{name,copyId}];
      const saved=save(id,next,canSave&&current.read);
      return {code:saved?(on?'on':'off'):'unsaved',saved} as const;
    },
    forgetName(name:string,canSave:boolean){
      const boards=new Set(last.keys());
      let saved=canSave;
      try{
        for(let i=0;i<store.length;i++){
          const key=store.key(i);
          if(key?.startsWith(prefix))boards.add(key.slice(prefix.length));
        }
      }catch{saved=false;}
      for(const id of boards){
        const current=load(id);
        if(current.choices.some(c=>c.name===name)){
          if(!save(id,current.choices.filter(c=>c.name!==name),canSave&&current.read))saved=false;
        }
        if(!current.read)saved=false;
      }
      return saved;
    },
    forgetBoard(id:string){return locked(canSave=>save(id,[],canSave));},
  };
}
