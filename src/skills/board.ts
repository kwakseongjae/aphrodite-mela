/** This store belongs to the local person. Board files and agent commands never supply it. */
type Store=Pick<Storage,'getItem'|'setItem'>;
export const skillName=/^[a-z0-9][a-z0-9-]{0,63}$/;
export function boardChoices(store:Store){
  const last=new Map<string,string[]>(),unsaved=new Set<string>();
  const key=(id:string)=>'aphrodite-board-skills-v1:'+id;
  function load(id:string){
    try{
      const saved:unknown=JSON.parse(store.getItem(key(id))??'[]');
      if(!Array.isArray(saved)||saved.length>3||new Set(saved).size!==saved.length||!saved.every(n=>typeof n==='string'&&skillName.test(n)))throw Error();
      if(!unsaved.has(id))last.set(id,saved);
      return {names:last.get(id)??[],read:true};
    }catch{return {names:last.get(id)??[],read:false};}
  }
  function change(id:string,name:string,on:boolean,usable?:Set<string>,canSave=true){
    const current=load(id);
    const names=current.names.filter(n=>!usable||usable.has(n));
    if(on&&!names.includes(name)&&names.length>=3)return {code:'three',saved:!unsaved.has(id)&&current.read} as const;
    const next=on?[...new Set([...names,name])]:names.filter(n=>n!==name);
    last.set(id,next);
    try{
      if(!current.read||!canSave)throw Error();
      store.setItem(key(id),JSON.stringify(next));
      unsaved.delete(id);
      return {code:on?'on':'off',saved:true} as const;
    }catch{
      unsaved.add(id);
      return {code:'unsaved',saved:false} as const;
    }
  }
  return {
    names:(id:string)=>[...load(id).names],
    async change(id:string,name:string,on:boolean,usable?:Set<string>){
      try {
        const locks=globalThis.navigator?.locks;
        if(locks)return await locks.request(key(id),()=>change(id,name,on,usable));
      } catch {
        // An opaque or locked-down window can refuse even the navigator.locks getter.
        return change(id,name,on,usable,false);
      }
      return change(id,name,on,usable);
    },
  };
}
