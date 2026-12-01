/** Board choices live in this person's storage, outside the shared board document. */
export type ChoiceStore = Pick<Storage,'length'|'key'|'getItem'|'setItem'|'removeItem'>;
export const skillName=/^[a-z0-9][a-z0-9-]{0,63}$/;
const prefix='aphrodite-board-skills-v1:';
type Choice={name:string;copyId?:string};
type Copies=Map<string,string|undefined>;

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
  function matches(c:Choice,copies:Copies){
    return copies.has(c.name)&&copies.get(c.name)===c.copyId;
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
    names(id:string,copies:Copies){return load(id).choices.filter(c=>matches(c,copies)).map(c=>c.name);},
    locked,
    change(id:string,name:string,on:boolean,copies:Copies|undefined,canSave:boolean){
      const current=load(id);
      const choices=current.choices.filter(c=>!copies||matches(c,copies));
      const chosen=choices.some(c=>c.name===name);
      if(on&&!chosen&&choices.length>=3)return {code:'three',saved:!unsaved.has(id)&&current.read} as const;
      const next=on?(chosen?choices:[...choices,{name,copyId:copies?.get(name)}]):choices.filter(c=>c.name!==name);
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
