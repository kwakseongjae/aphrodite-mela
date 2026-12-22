import {railHtml,clusterLeftHtml,clusterRightHtml,panelHeadHtml,cardToolsHtml,frameMenus,type FrameState} from '../../src/editor/frame';
import {helpMenuHtml} from '../../src/editor/help-menu';
import {commandPaletteHtml,commandTable} from '../../src/editor/command-palette';
import {toastHtml} from '../../src/design/toasts';
import {updateNoticeHtml,type UpdateInfo} from '../../src/update-notice';
import {welcomeHtml,tourCardHtml,tourSteps} from '../../src/workspace/onboarding';
import {vaultHtml} from '../../src/workspace/vault';
import {troubleDialog} from '../../src/ui/notices';
import {languageSettingsHtml} from '../../src/i18n';
import {initialProject} from '../../src/model';

/**
 * Everything a person can reach on one surface, read off its markup: each data-action with its arguments,
 * the bare data- marks main.ts finds things by, the forms and their fields, ids, links out and menus that
 * open in place. The same reading as tests/home-actions.test.ts, widened to selects and bare marks.
 */
/** What a control's tooltip says (0.3-N4) is how it reads, not what it reaches. */
const tipMarks=new Set(['data-tip','data-keys','data-why','data-tip-side']);
export function reachable(html:string){
  const out=new Set<string>();
  for(const m of html.matchAll(/<(\w+)\b([^>]*)>/g)){
    const attrs=[...m[2].matchAll(/\s(data-[\w-]+|id|class|name|href)(?:="([^"]*)")?/g)].map(a=>[a[1],a[2]??''] as const);
    const get=(k:string)=>attrs.find(a=>a[0]===k)?.[1];
    const act=get('data-action');
    if(act!==undefined){const extra=attrs.filter(a=>a[0].startsWith('data-')&&a[0]!=='data-action'&&!tipMarks.has(a[0])).map(a=>a[0].slice(5)+(a[1]?'='+a[1]:'')).sort();out.add(act+(extra.length?'['+extra.join(',')+']':''));}
    else for(const [k] of attrs)if(k==='data-palette'||k==='data-toast')out.add('mark:'+k);
    const pop=get('data-pop');if(pop)out.add('pop:'+pop);
    const id=get('id');if(id&&['form','input','ul','select','textarea'].includes(m[1]))out.add(m[1]+'#'+id);
    if(m[1]==='a'){const h=get('href');if(h&&!h.startsWith('#'))out.add('link:'+h);}
    if(['input','textarea','select'].includes(m[1])){const nm=get('name');if(nm)out.add('field:'+nm);}
    if(m[1]==='details')out.add('details');
  }
  return [...out].sort();
}

const project=initialProject();
const info:UpdateInfo={current:'0.2.9',latest:'0.3.0',newer:true,name:'Aphrodite_0.3.0.dmg',url:'https://example.test/a.dmg',size:9_000_000,notes:'https://example.test/notes',summary:['One','Two']};
const ctx={hasSelection:true,canUndo:true,canRedo:true,approved:false,viewport:'desktop' as const,pages:[{id:'p1',name:'Home',active:true},{id:'p2',name:'Mobile',active:false}]};

const frame:FrameState={language:'en',panelOpen:true,boardName:'Board',saveBadge:'',viewOnly:false,marks:'',zoom:100,sections:true,empty:false,emptyWhy:'',view:'chat',panelPin:false,cardPin:false};
const menus=()=>frameMenus({language:'en',panelOpen:true,viewOnly:false,media:false,theme:'system'},'');

export const states:Record<string,()=>string>={
  clusterLeft:()=>clusterLeftHtml({...frame,viewOnly:true}),
  clusterRight:()=>clusterRightHtml(frame),
  rail:()=>railHtml(frame),
  panelHead:()=>panelHeadHtml(frame),
  cardTools:()=>cardToolsHtml('en',false,true),
  railNew:()=>menus()['rail-new'],
  railFile:()=>menus()['rail-file'],
  railBlock:()=>menus()['rail-block'],
  railMore:()=>menus()['rail-more'],
  boardMenu:()=>menus().board,
  zoomMenu:()=>menus().zoom,
  cardMore:()=>menus()['card-more'],
  helpEn:()=>helpMenuHtml('en'),
  helpKo:()=>helpMenuHtml('ko'),
  palette:()=>commandPaletteHtml(commandTable(ctx),'','en'),
  paletteQuery:()=>commandPaletteHtml(commandTable(ctx),'frame','en'),
  paletteTyped:()=>['Moa','Pointer lab','Archive'].map(q=>commandPaletteHtml(commandTable(ctx),q,'en')).join(''),
  paletteNone:()=>commandPaletteHtml(commandTable(ctx),'zzzzqqq','ko'),
  toasts:()=>toastHtml([{id:1,message:'Saved',count:1,at:0},{id:2,message:'Deleted',count:3,at:0},{id:3,message:'Page removed.',count:1,at:0,undo:'p:1'}],{undo:'p:1'}),
  updateOffer:()=>updateNoticeHtml(info,'offer','en'),
  updateWorking:()=>updateNoticeHtml(info,'working','en','42%'),
  updateInstalling:()=>updateNoticeHtml(info,'installing','ko'),
  updateRestart:()=>updateNoticeHtml(info,'restart','en'),
  updateReady:()=>updateNoticeHtml(info,'ready','ko'),
  updateFailed:()=>updateNoticeHtml(info,'failed','en','No network'),
  welcomeEn:()=>welcomeHtml('en'),
  welcomeKo:()=>welcomeHtml('ko'),
  tourFirst:()=>tourCardHtml(tourSteps('en')[0],0,tourSteps('en').length,'en'),
  tourLast:()=>{const s=tourSteps('ko');return tourCardHtml(s[s.length-1],s.length-1,s.length,'ko');},
  vault:()=>vaultHtml({path:'/Users/someone/Aphrodite/project-vault-v1/p1',snapshot:'DESIGN.md',files:[{name:'DESIGN.md',kind:'snapshot',bytes:2048},{name:'notes.md',kind:'document',bytes:900,source:'import'},{name:'hero.png',kind:'image',bytes:40000}],externalReferences:[1]},'ko'),
  vanished:()=>troubleDialog({kind:'vanished',path:'/Users/someone/Aphrodite',boards:2},'home',false).body,
  languageEditor:()=>languageSettingsHtml('en','ko'),
  languageHome:()=>languageSettingsHtml('ko'),
};
