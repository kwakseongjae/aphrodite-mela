/** Parse agent calls from all transports before judging or executing them. */
import {missingField, MISSING_BASE_REVISION} from './errors';
import {MAX_REASON} from '../ledger/types';
import {clip} from '../text';
import {words} from '../ui/words';

export type AgentCommand=
  |{kind:'state'}
  |{kind:'contract';format?:'concise'|'detailed';pageId?:string}
  |{kind:'html';pageId:string;start?:number;end?:number}
  |{kind:'text';pageId:string}
  |{kind:'tokens'}
  |{kind:'render';pageId?:string;width?:number;height?:number}
  |{kind:'guide'}
  |{kind:'connect'}
  |{kind:'components'}
  |{kind:'apply';ops?:unknown[];patch?:unknown[];pageId?:unknown;reason?:unknown;baseRevision?:unknown}
  |{kind:'changes';since?:number|string;includeView?:boolean;limit?:number}
  |{kind:'act';action:string;data:Record<string,string>;blockId?:string;pageId?:string;reason?:string;baseRevision?:string}
  |{kind:'command';query:string;blockId?:string;pageId?:string;reason?:string;baseRevision?:string}
  |{kind:'edit';field:EditableField;text:string;blockId:string;reason:string;baseRevision:string}
  |{kind:'library';action:LibraryAction;id?:string;name?:string;base64?:string;scope?:'project'|'global'}
  |{kind:'references'}
  |{kind:'taste'}
  |{kind:'keep';url?:string;title?:string;note?:string;tags?:string[];scope?:'project'|'global'}
  |{kind:'unkeep';id:string}
  |{kind:'system';id?:string;markdown?:string;name?:string;tokens?:Record<string,unknown>;reason:string;baseRevision:string}
  |{kind:'export';format?:'contract'|'files';withoutHistory?:boolean}
  |{kind:'find';query:string;scope:'all'|'boards'|'pages'|'text';projectId?:string;includeArchived?:boolean;limit?:number;offset?:number}
  |{kind:'board';name:string;workspaceId?:string}
  |{kind:'rename';projectId?:string;name:string;reason:string;baseRevision:string}
  |{kind:'archive';projectId:string}
  |{kind:'restore';projectId:string}
  |{kind:'screenshot';scale:1|2}
;

export const libraryActions=['list','delete','import'] as const;
export type LibraryAction=typeof libraryActions[number];

export const editableFields=['title','text','label','eyebrow','description'] as const;
export type EditableField=typeof editableFields[number];

/** The reason the person is shown beside a change: one sentence, required where the table says so. */
export function reasonOf(raw:unknown,required:boolean):{reason?:string;baseRevision?:string}|{error:string}{
  if(raw!==undefined&&raw!==null&&typeof raw!=='string')return {error:'reason must be text: one sentence for the person on why.'};
  const reason=typeof raw==='string'?raw.trim():'';
  if(!reason)return required?{error:missingField('reason','"reason": "The first line now says what the shop sells, as the brief asks."')+' The reason is shown to the person beside the change, so write it for them: one sentence on why.'}:{};
  if(reason.length>MAX_REASON)return {error:`reason is ${reason.length} characters; keep it under ${MAX_REASON}.`};
  return {reason};
}
/** The revision the agent last read: required on every edit row, refused with what changed when stale. */
function revisionOf(p:Record<string,unknown>,required=false):{baseRevision?:string}|{error:string}{
  const raw=p.base_revision??p.baseRevision;
  if(raw===undefined||raw===null)return required?{error:MISSING_BASE_REVISION}:{};
  if(typeof raw!=='string'||!raw||raw.length>100)return {error:'base_revision must be the revision string from aphrodite_get_contract or aphrodite_get_changes.'};
  return {baseRevision:raw};
}
function targetIdsOf(p:Record<string,unknown>):{blockId?:string;pageId?:string}|{error:string}{
  const out:{blockId?:string;pageId?:string}={};
  const rawBlock=p.block_id??p.blockId;
  if(rawBlock!==undefined&&rawBlock!==null&&rawBlock!==''){
    if(typeof rawBlock!=='string'||rawBlock.length>200)return {error:'block_id must be a block_id from aphrodite_get_contract.'};
    if(rawBlock==='selection')return {error:words['agent.selectionRefused'].en};
    if(!/^[a-zA-Z0-9_-]{1,200}$/.test(rawBlock))return {error:'block_id must be a block_id from aphrodite_get_contract.'};
    out.blockId=rawBlock;
  }
  const rawPage=p.page_id??p.pageId;
  if(rawPage!==undefined&&rawPage!==null&&rawPage!==''){
    if(typeof rawPage!=='string'||rawPage.length>200||!/^[a-zA-Z0-9_-]{1,200}$/.test(rawPage))return {error:'page_id must be a page_id from aphrodite_get_contract.'};
    out.pageId=rawPage;
  }
  return out;
}

export const REMOVED_COMMAND = 'This command no longer exists, so use command or act instead.';
const SAFE_ACTION=/^[a-z][a-z0-9-]{0,60}$/;

/** Validates a raw command (from HTTP or JS). Returns the typed command or a human-readable error. */
export function parseAgentCommand(kind:unknown,payload:unknown):{command:AgentCommand}|{error:string}{
  const p=(payload&&typeof payload==='object'?payload:{}) as Record<string,unknown>;
  const str=(v:unknown,max=4000)=>typeof v==='string'&&v.length<=max?v:undefined;
  if(typeof kind==='string'&&['click','type','key','end'].includes(kind))return {error:REMOVED_COMMAND};
  switch(kind){
    case 'state':return {command:{kind:'state'}};
    case 'tokens':return {command:{kind:'tokens'}};
    case 'render':{
      const pageId=str(p.pageId,200);
      if(p.pageId!==undefined&&(!pageId||!/^[a-zA-Z0-9_-]{1,200}$/.test(pageId)))return {error:'render pageId must be a page id from the contract'};
      const raw=p.width===undefined?undefined:Number(p.width);
      if(raw!==undefined&&(!Number.isFinite(raw)||raw<240||raw>2000))return {error:'render width must be between 240 and 2000'};
      const tall=p.height===undefined?undefined:Number(p.height);
      if(tall!==undefined&&(!Number.isFinite(tall)||tall<320||tall>6000))return {error:'render height must be between 320 and 6000'};
      return {command:{kind:'render',...(pageId?{pageId}:{}),...(raw?{width:raw}:{}),...(tall?{height:tall}:{})}};
    }
    case 'guide':return {command:{kind:'guide'}};
    case 'connect':return {command:{kind:'connect'}};
    case 'ui':{
      if(p.action==='act')return parseAgentCommand('act',{...p,action:p.name});
      if(p.action==='command')return parseAgentCommand('command',p);
      if(typeof p.action==='string'&&['click','type','key','end'].includes(p.action))return {error:REMOVED_COMMAND};
      return {error:'ui action must be command or act'};
    }
    case 'components':return {command:{kind:'components'}};
    case 'contract':{
      const format=p.format===undefined||p.format==='concise'?'concise' as const:p.format==='detailed'?'detailed' as const:undefined;
      if(!format)return {error:'contract format must be "concise" or "detailed"'};
      const pageId=str(p.pageId,200);
      if(p.pageId!==undefined&&(!pageId||!/^[a-zA-Z0-9_-]{1,200}$/.test(pageId)))return {error:'contract pageId must be a page id from the contract'};
      return {command:{kind:'contract',format,...(pageId?{pageId}:{})}};
    }
    /* An html page, read as stored or as words. A query string sends numbers as text. */
    case 'html':case 'text':{
      const pageId=str(p.page_id??p.pageId,200);
      if(!pageId||!/^[a-zA-Z0-9_-]{1,200}$/.test(pageId))return {error:`${kind} needs "page_id": an html page id from aphrodite_get_contract`};
      if(kind==='text')return {command:{kind:'text',pageId}};
      const at=(v:unknown)=>v===undefined||v===''?undefined:typeof v==='number'?v:typeof v==='string'&&/^\d{1,9}$/.test(v)?Number(v):NaN;
      const start=at(p.start),end=at(p.end);
      for(const [name,n] of [['start',start],['end',end]] as const)if(n!==undefined&&!(Number.isInteger(n)&&n>=0))return {error:`html ${name} must be a whole number of characters, 0 or more`};
      if(start!==undefined&&end!==undefined&&end<start)return {error:'html end comes after start'};
      return {command:{kind:'html',pageId,...(start!==undefined?{start}:{}),...(end!==undefined?{end}:{})}};
    }
    case 'apply':{
      // The batch itself — ops, patch, reason, base_revision — is validated by parseBatch, which owns
      // the vocabulary and its error text. Here only the shape of the envelope is checked.
      if(p.ops!==undefined&&!Array.isArray(p.ops))return {error:'apply needs "ops": [{"op":"add","component_kind":"hero"}]'};
      if(p.patch!==undefined&&!Array.isArray(p.patch))return {error:'apply "patch" must be a list of ops, as aphrodite_get_changes returns them'};
      if(p.ops===undefined&&p.patch===undefined)return {error:'apply needs "ops": [{"op":"add","component_kind":"hero"}]'};
      // The target goes on as it was sent, for parseBatch to judge (0.3-R fix 3 #3): one that is not an id is refused there, never dropped.
      const pageId=p.page_id??p.pageId;
      return {command:{kind:'apply',...(p.ops!==undefined?{ops:p.ops as unknown[]}:{}),...(p.patch!==undefined?{patch:p.patch as unknown[]}:{}),...(pageId!==undefined?{pageId}:{}),reason:p.reason,baseRevision:p.base_revision??p.baseRevision}};
    }
    case 'changes':{
      // since: a sequence number from an earlier reply, or a revision string. Query strings arrive as text.
      const raw=p.since;
      let since:number|string|undefined;
      if(raw!==undefined&&raw!==''){
        const n=typeof raw==='number'?raw:typeof raw==='string'&&/^\d{1,9}$/.test(raw)?Number(raw):undefined;
        if(n!==undefined&&Number.isInteger(n)&&n>=0)since=n;
        else if(typeof raw==='string'&&raw.length<=100)since=raw;
        else return {error:'changes since must be a sequence number or a revision from an earlier reply'};
      }
      const view=p.include_view??p.includeView;
      const includeView=view===true||view==='true';
      const lim=p.limit===undefined?undefined:Number(p.limit);
      if(lim!==undefined&&(!Number.isInteger(lim)||lim<1||lim>200))return {error:'changes limit must be between 1 and 200'};
      return {command:{kind:'changes',...(since!==undefined?{since}:{}),...(includeView?{includeView}:{}),...(lim?{limit:lim}:{})}};
    }
    case 'act':{
      const action=str(p.action,80);
      if(!action||!SAFE_ACTION.test(action))return {error:'act needs "action" (kebab-case data-action name)'};
      const data:Record<string,string>={};
      if(p.data&&typeof p.data==='object')for(const [k,v] of Object.entries(p.data as Record<string,unknown>)){if(!/^[a-zA-Z][\w-]{0,40}$/.test(k))return {error:`bad data key "${k}"`};if(k.toLowerCase()==='action')return {error:'data may not name an action: the gate judges "action", so data cannot swap in another'};const s=str(v,2000);if(s===undefined)return {error:`data.${k} must be a string`};data[k]=s;}
      if(action==='delegation-return'||action==='editor-mode')return {error:REMOVED_COMMAND};
      const why=reasonOf(p.reason,false);if('error' in why)return why;
      const read=revisionOf(p);if('error' in read)return read;
      const target=targetIdsOf(p);if('error' in target)return target;
      return {command:{kind:'act',action,data,...target,...why,...read}};
    }
    case 'command':{
      const query=str(p.query,200);
      if(query&&['mode-agent','agent mode','에이전트 모드'].includes(query.trim().toLowerCase()))return {error:REMOVED_COMMAND};
      if(!query||!query.trim())return {error:'command needs "query" (palette search text)'};
      const why=reasonOf(p.reason,false);if('error' in why)return why;
      const read=revisionOf(p);if('error' in read)return read;
      const target=targetIdsOf(p);if('error' in target)return target;
      return {command:{kind:'command',query:query.trim(),...target,...why,...read}};
    }
    case 'references': return {command:{kind:'references'}};
    case 'taste': return {command:{kind:'taste'}};
    /* Keeping what an agent found is a write: the archive is the person's, and something arriving in
       it without their say-so is exactly what the door is for. */
    case 'keep':{
      const url=str(p.url,2000)??'';
      const title=str(p.title,300)??'';
      const note=str(p.note,4000)??'';
      if(url&&!/^https?:\/\//i.test(url))return {error:'keep needs an http or https "url", or no url at all'};
      if(!url&&!title&&!note)return {error:'keep needs a "url", a "title" or a "note" — something to keep'};
      const rawTags=Array.isArray(p.tags)?p.tags:[];
      const tags=rawTags.filter((t):t is string=>typeof t==='string').map(t=>clip(t.trim(),40)).filter(Boolean).slice(0,12);
      const scope=p.scope==='global'?'global' as const:'project' as const;
      return {command:{kind:'keep',url,title,note,tags,scope}};
    }
    /* Putting something in and never being able to take it out leaves an agent's mistakes in the
       person's archive forever. Removing is a write, like keeping. */
    case 'unkeep':{
      const id=str(p.id,64);
      if(!id||!/^[0-9a-f]{16}$/.test(id))return {error:'unkeep needs the 16-character reference "id" from /agent/references'};
      return {command:{kind:'unkeep',id}};
    }
    /* Changing the design system is the biggest single edit there is — every block on every page
       repaints — so it is one command with one undo, like `apply`. */
    case 'system':{
      const id=str(p.id,40),markdown=str(p.markdown,200_000),name=str(p.name,80);
      const tokens=p.tokens&&typeof p.tokens==='object'&&!Array.isArray(p.tokens)?p.tokens as Record<string,unknown>:undefined;
      /* Oversized strings are refused rather than clamped — half a DESIGN.md is not a design system —
         so say which it was. Answering "you sent nothing" to someone who sent 300 KB makes them
         send it again. */
      if(typeof p.markdown==='string'&&markdown===undefined)return {error:'that DESIGN.md is over 200KB; send a smaller one rather than a truncated one'};
      if(!id&&!markdown&&!tokens)return {error:'system needs a built-in "id", a DESIGN.md in "markdown", or "tokens" to change'};
      /* Name the token that is wrong. The app refuses the whole system if any value is malformed —
         which is right, half a palette is not a palette — but "the format is wrong" without saying
         which field sends the caller round the loop guessing. */
      if(tokens){
        const colours=['accent','background','foreground','surface','line','muted','danger','success','warning'];
        for(const [key,value] of Object.entries(tokens)){
          if(colours.includes(key)&&!(typeof value==='string'&&/^#[0-9a-fA-F]{6}$/.test(value)))
            return {error:`"${key}" has to be a six-digit hex colour like "#344e41", not ${JSON.stringify(value)}`};
          if(key==='radius'&&!(typeof value==='number'&&value>=0&&value<=64))
            return {error:'"radius" has to be a number of pixels between 0 and 64'};
          if(key==='font'&&value!=='serif'&&value!=='sans')
            return {error:'"font" has to be "serif" or "sans"'};
        }
      }
      if(id&&!/^[a-z0-9-]{1,40}$/.test(id))return {error:'a system id is lowercase letters, digits and hyphens'};
      const why=reasonOf(p.reason,true);if('error' in why)return why;
      const read=revisionOf(p,true);if('error' in read)return read;
      return {command:{kind:'system',id,markdown,name,tokens,reason:why.reason!,baseRevision:read.baseRevision!}};
    }
    /* The contract by default, because an agent reading it needs the words, not a zip it cannot
       open. `files` writes the bundle the person would have downloaded. */
    case 'export':{
      const format=p.format===undefined?'contract':p.format==='contract'||p.format==='files'?p.format:undefined;
      if(!format)return {error:'export format must be "contract" or "files"'};
      const rawHistory=p.without_history??p.withoutHistory;
      if(rawHistory!==undefined&&typeof rawHistory!=='boolean')return {error:'export without_history must be true or false'};
      if(rawHistory!==undefined&&format!=='files')return {error:'without_history belongs to format "files", not "contract".'};
      return {command:{kind:'export',format,...(rawHistory?{withoutHistory:true}:{})}};
    }
    case 'find':{
      const rawQuery=p.query===undefined?'':typeof p.query==='string'&&[...p.query].length<=200?p.query:undefined;
      if(rawQuery===undefined)return {error:'Find query must be text up to 200 characters.'};
      const rawScope=p.scope===undefined||p.scope===''?'all':p.scope;
      if(rawScope!=='all'&&rawScope!=='boards'&&rawScope!=='pages'&&rawScope!=='text')return {error:'find scope must be "all", "boards", "pages" or "text"'};
      const rawPid=p.project_id??p.projectId;
      const projectId=rawPid===undefined||rawPid===''?undefined:str(rawPid,200);
      if(rawPid!==undefined&&rawPid!==''&&(!projectId||!/^[a-zA-Z0-9_-]{1,200}$/.test(projectId)))return {error:'find project_id must be a board id from aphrodite_find or aphrodite_get_contract'};
      const rawArch=p.include_archived??p.includeArchived;
      let includeArchived:boolean|undefined;
      if(rawArch!==undefined&&rawArch!==''){
        if(rawArch===true||rawArch==='true')includeArchived=true;
        else if(rawArch===false||rawArch==='false')includeArchived=false;
        else return {error:'find include_archived must be true or false'};
      }
      const parseIntArg=(v:unknown)=>v===undefined||v===''?undefined:typeof v==='number'?v:typeof v==='string'&&/^\d{1,9}$/.test(v)?Number(v):NaN;
      const limit=parseIntArg(p.limit),offset=parseIntArg(p.offset);
      if(limit!==undefined&&(!Number.isInteger(limit)||limit<1||limit>50))return {error:'find limit must be a whole number between 1 and 50'};
      if(offset!==undefined&&(!Number.isInteger(offset)||offset<0))return {error:'find offset must be a whole number, 0 or more'};
      return {command:{kind:'find',query:rawQuery.trim(),scope:rawScope,...(projectId?{projectId}:{}),...(includeArchived?{includeArchived}:{}),...(limit!==undefined?{limit}:{}),...(offset!==undefined?{offset}:{})}};
    }
    case 'board':{
      const raw=str(p.name,100),name=raw?.trim();
      if(!name)return {error:'board needs a non-empty "name" (up to 100 characters)'};
      const rawWs=p.workspace_id??p.workspaceId;
      const workspaceId=rawWs===undefined||rawWs===''?undefined:str(rawWs,60);
      if(rawWs!==undefined&&rawWs!==''&&(!workspaceId||!/^[a-zA-Z0-9_-]{1,60}$/.test(workspaceId)))return {error:'board workspace_id must be a valid workspace id'};
      return {command:{kind:'board',name,...(workspaceId?{workspaceId}:{})}};
    }
    case 'rename':{
      const raw=str(p.name,100),name=raw?.trim();
      if(!name)return {error:'rename needs a non-empty "name" (up to 100 characters)'};
      const rawPid=p.project_id??p.projectId;
      const projectId=rawPid===undefined||rawPid===''?undefined:str(rawPid,200);
      if(rawPid!==undefined&&rawPid!==''&&(!projectId||!/^[a-zA-Z0-9_-]{1,200}$/.test(projectId)))return {error:'rename project_id must be a board id from aphrodite_find or aphrodite_get_contract'};
      const why=reasonOf(p.reason,true);if('error' in why)return why;
      const read=revisionOf(p,true);if('error' in read)return read;
      return {command:{kind:'rename',...(projectId?{projectId}:{}),name,reason:why.reason!,baseRevision:read.baseRevision!}};
    }
    case 'archive':case 'restore':{
      const rawPid=p.project_id??p.projectId;
      const projectId=str(rawPid,200);
      if(!projectId||!/^[a-zA-Z0-9_-]{1,200}$/.test(projectId))return {error:`${kind} needs "project_id": a board id from aphrodite_find or aphrodite_get_contract`};
      return {command:{kind,projectId}};
    }
    case 'screenshot':{
      const raw=p.scale;
      if(raw===undefined||raw==='')return {command:{kind:'screenshot',scale:1}};
      const n=typeof raw==='number'?raw:typeof raw==='string'&&/^\d+$/.test(raw)?Number(raw):NaN;
      if(n!==1&&n!==2)return {error:'screenshot scale must be 1 or 2.'};
      return {command:{kind:'screenshot',scale:n}};
    }
    case 'library':{
      const action=(str(p.action,10)??'list') as LibraryAction;
      if(!libraryActions.includes(action))return {error:`library action must be one of ${libraryActions.join('|')}`};
      const scope=p.scope==='project'?'project' as const:p.scope===undefined||p.scope==='global'?'global' as const:undefined;
      if(!scope)return {error:'library scope must be "project" or "global"'};
      if(action==='delete'){
        const id=str(p.id,64);
        if(!id||!/^[0-9a-f]{16}$/.test(id))return {error:'delete needs the 16-character image "id"'};
        return {command:{kind:'library',action,id,scope}};
      }
      if(action==='import'){
        const name=str(p.name,120),base64=str(p.base64,20_000_000);
        if(!name)return {error:'import needs a "name"'};
        if(!base64||!/^[A-Za-z0-9+/=\s]+$/.test(base64))return {error:'import needs base64 image bytes in "base64"'};
        return {command:{kind:'library',action,name,base64,scope}};
      }
      return {command:{kind:'library',action,scope}};
    }
    case 'edit':{
      const field=str(p.field,20) as EditableField|undefined,text=str(p.text,20000);
      if(!field||!editableFields.includes(field))return {error:`edit needs "field" (${editableFields.join('|')})`};
      if(text===undefined)return {error:'edit needs "text"'};
      const blockId=str(p.blockId,200);
      if(!blockId)return {error:words['agent.editBlockIdRequired'].en};
      if(blockId==='selection')return {error:words['agent.selectionRefused'].en};
      if(!/^[a-zA-Z0-9_-]{1,200}$/.test(blockId))return {error:'edit blockId must be a block_id from aphrodite_get_contract.'};
      const why=reasonOf(p.reason,true);if('error' in why)return why;
      const read=revisionOf(p,true);if('error' in read)return read;
      return {command:{kind:'edit',field,text,blockId,reason:why.reason!,baseRevision:read.baseRevision!}};
    }
    default:return {error:`unknown command kind "${String(kind)}"`};
  }
}

export type NamedControl={action:string;data?:Record<string,string>;off?:{en:string;ko:string}};
export function reachedControl(c:AgentCommand,palette:(query:string)=>NamedControl|undefined):NamedControl|undefined{
  if(c.kind==='act')return {action:c.action,data:c.data};
  if(c.kind==='command')return palette(c.query);
  return undefined;
}

/**
 * Copy-paste lines for the channel, written so the screen never holds the secret. The token rotates
 * every launch and is loopback-only, but it was rendered in full in the agent console — where a
 * demo, a stream or a screenshot carries it out of the room. These read it out of the endpoint file
 * at run time instead, which is what docs/AGENT-CHANNEL.md already told people to do.
 */
export function bridgeExamples(base:string,endpointFile:string):string{
  const auth="-H \"Authorization: Bearer $T\" -H 'Content-Type: application/json'";
  return [
    `E='${endpointFile}'`,
    `B=$(python3 -c "import json;print(json.load(open('$E'))['base'])")`,
    `T=$(python3 -c "import json;print(json.load(open('$E'))['token'])")`,
    '',
    `curl -s $B/agent/state ${auth}`,
    `curl -s -X POST $B/agent/command ${auth} -d '{"query":"zoom-fit"}'`,
    `curl -s -X POST $B/agent/act ${auth} -d '{"action":"add","data":{"kind":"cta"},"page_id":"<page_id>","reason":"Give the page a next step.","base_revision":"<revision>"}'`,
    `curl -s -X POST $B/agent/edit ${auth} -d '{"blockId":"<block_id>","field":"title","text":"빛으로 완성하는 공간","reason":"Use the heading from the brief.","base_revision":"<revision>"}'`,
    `curl -s -X POST $B/agent/library ${auth} -d '{"action":"list"}'`,
    `curl -s -X POST $B/agent/library ${auth} -d '{"action":"import","scope":"project","name":"hero","base64":"<png bytes>"}'`,
    `curl -s -X POST $B/agent/library ${auth} -d '{"action":"delete","id":"0123456789abcdef"}'`,
  ].join('\n');
}
