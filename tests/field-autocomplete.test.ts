import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import ts from 'typescript';

/**
 * 0.3-N7d: every text field the app draws says autocomplete="off". Chrome keeps what a person submits in a field
 * under the field's name and offers it back under the next field of that name, so a board's name came up under
 * "Page name" (tests/field-history-browser.test.ts measures that in Chrome itself). This reads the templates
 * rather than the drawn dialogs, so a field no test opens is read too: every <input> and <textarea> written in a
 * string or template of src/, and every createElement('input'|'textarea').
 *
 * What it cannot see, so do not write a field that way: JSX (no .tsx outside src/vendor today, and the first test
 * fails if one appears), createElement with a tag that is not a string literal, a tag cut into pieces ('<inp'+'ut>'),
 * and two createElement variables of one name in nested blocks (an autocomplete set on the inner one counts for both).
 * A tag cut at a quote ('<input name="'+n+'">') and a createElement not kept in a variable are reported as unreadable.
 *
 * A text field is a textarea or any input whose type is not one of untyped. A missing or unknown type is the Text
 * state in HTML (type="", type="txt", type=" text "), so the list names what takes no typed text rather than what
 * does: checkbox and radio are a choice, file a picker, range and color are set by pointer or picker, button, submit,
 * reset and image are buttons, hidden is never drawn. date, time, datetime-local, month and week are typed in parts
 * from the keyboard and count as text fields. A type written as an expression counts as one too.
 *
 * src/generated is built and src/vendor is copied from elsewhere, as in tests/ui-ratchet.test.ts. The files in
 * design draw the person's design, on the canvas and in the page it exports: whether a design's own field asks for
 * suggestions is the design's to say, not the app's. They are walked like the rest, and each field they draw without
 * autocomplete="off" is pinned below with its reason, so a field added there (an app field put in the wrong file, or
 * a new design field) fails until it says autocomplete="off" or is pinned here with why. There is no other exception.
 */
const untyped=new Set(['checkbox','radio','file','range','color','button','submit','reset','image','hidden']);
const design:Record<string,[field:string,why:string][]>={
  'pattern-render.ts':[
    ['input#${…} type=${…}','the input pattern, a text or search field of the design'],
    ['input[data-kit-search] type=search','the table pattern\'s search, a field of the design'],
    ['textarea#${…}','the textarea pattern, a field of the design'],
    ['input#${…}-${…} type=radio','the tabs pattern\'s switches'],
    ['input#${…}-${…} type=radio','the toggle pattern\'s choices'],
    ['input#${…}-${…} type=checkbox','the checkbox pattern\'s boxes'],
    ['input#${…}-${…} type=checkbox','the switch pattern\'s switches'],
    ['input type=checkbox','the chips pattern\'s choices'],
    ['input type=range','the slider pattern\'s sliders'],
  ],
  'moa-render.ts':[['input[data-moa-search] type=search','the work board sample\'s search, a field of the design']],
  'moa-runtime.ts':[["createElement('input') input type=checkbox",'the work board sample\'s checklist']],
};
const hole='\u0000';

type Field={file:string;line:number;mark:string;type:string;text:boolean;autocomplete:string|null;unreadable?:true};

function attrs(tag:string){
  const out=new Map<string,string>();
  for(const m of tag.matchAll(/\s([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g))if(!out.has(m[1].toLowerCase()))out.set(m[1].toLowerCase(),m[2]??m[3]??m[4]??'');
  return out;
}
const markOf=(name:string,a:Map<string,string>)=>(a.has('id')?`${name}#${a.get('id')}`:`${name}${[...a].filter(([k])=>k==='name'||k.startsWith('data-')).map(([k,v])=>v?`[${k}=${v}]`:`[${k}]`).join('')}`).replaceAll(hole,'${…}');

export function fieldsIn(file:string,source:string):Field[]{
  const sf=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,file.endsWith('x')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
  const out:Field[]=[];
  const line=(pos:number)=>sf.getLineAndCharacterOfPosition(pos).line+1;
  const read=(text:string,at:number)=>{
    const tags=[...text.matchAll(/<(input|textarea)\b([^>]*)>/gi)];
    for(const m of tags){
      const name=m[1].toLowerCase(),a=attrs(m[2]),type=(a.get('type')??'text').toLowerCase();
      out.push({file,line:at+text.slice(0,m.index).split('\n').length-1,mark:markOf(name,a),type:name==='textarea'?'':(a.get('type')??'(none)').toLowerCase().replaceAll(hole,'${…}'),text:name==='textarea'||!untyped.has(type),autocomplete:a.get('autocomplete')??null});
    }
    if([...text.matchAll(/<(input|textarea)\b/gi)].length!==tags.length)out.push({file,line:at,mark:'a tag split across strings',type:'',text:true,autocomplete:null,unreadable:true});
  };
  const visit=(node:ts.Node)=>{
    if(ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node))read(node.text,line(node.getStart(sf)));
    else if(ts.isTemplateExpression(node))read(node.head.text+node.templateSpans.map(s=>hole+s.literal.text).join(''),line(node.getStart(sf)));
    else if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&node.expression.name.text==='createElement'&&node.arguments[0]&&ts.isStringLiteralLike(node.arguments[0])&&['input','textarea'].includes(node.arguments[0].text.toLowerCase())){
      const tag=node.arguments[0].text.toLowerCase(),decl=node.parent;
      if(!ts.isVariableDeclaration(decl)||!ts.isIdentifier(decl.name)){out.push({file,line:line(node.getStart(sf)),mark:`createElement('${tag}')`,type:'',text:true,autocomplete:null,unreadable:true});return;}
      const v=decl.name.text;let scope:ts.Node=decl;while(scope.parent&&!ts.isBlock(scope)&&!ts.isSourceFile(scope))scope=scope.parent;
      const body=scope.getText(sf),esc=v.replace(/[$]/g,'\\$');
      const set=body.match(new RegExp(`\\b${esc}\\.type\\s*=\\s*['"]([^'"]*)['"]`))?.[1],type=set??'text';
      const auto=body.match(new RegExp(`\\b${esc}\\.(?:autocomplete\\s*=|setAttribute\\(\\s*['"]autocomplete['"]\\s*,)\\s*['"]([^'"]*)['"]`))?.[1]??null;
      out.push({file,line:line(node.getStart(sf)),mark:`createElement('${tag}') ${v}`,type:tag==='textarea'?'':(set??'(none)').toLowerCase(),text:tag==='textarea'||!untyped.has(type.toLowerCase()),autocomplete:auto});
    }
    ts.forEachChild(node,visit);
  };
  visit(sf);
  return out;
}

const src=new URL('../src/',import.meta.url);
const files=readdirSync(src,{recursive:true}).map(String).filter(f=>/\.(ts|tsx|mts|mjs|js)$/.test(f)&&!/\.d\.m?ts$/.test(f)&&!/^(generated|vendor)\//.test(f)).sort();
const sources=()=>files.map(f=>[`src/${f}`,readFileSync(new URL(f,src),'utf8')]).concat([['index.html',JSON.stringify(readFileSync(new URL('../index.html',import.meta.url),'utf8'))]]);
const said=(f:Field)=>`${f.file}:${f.line} ${f.mark} autocomplete=${f.autocomplete??'(none)'}`;
const asking=(fields:Field[])=>fields.filter(f=>f.text&&f.autocomplete!=='off').map(said);
const pinOf=(f:Field)=>f.type?`${f.mark} type=${f.type}`:f.mark;
/** What the rule has against one file of src/, and the pins of a design file that no field takes up any more. */
function complaints(file:string,source:string){
  const fields=fieldsIn(file,source),pins=design[file.replace(/^src\//,'')];
  if(!pins)return asking(fields);
  const left=pins.map(([field])=>field),out:string[]=[];
  for(const f of fields.filter(f=>f.autocomplete!=='off')){const i=left.indexOf(pinOf(f));if(i<0)out.push(said(f));else left.splice(i,1);}
  return out.concat(left.map(p=>`${file} ${p} is pinned but no longer drawn: take it off the list`));
}

test('every text field the app draws asks the browser for no suggestions of earlier values',()=>{
  const fields=sources().flatMap(([f,s])=>fieldsIn(f,s));
  assert.deepEqual(files.filter(f=>f.endsWith('.tsx')),[],'the walk cannot read JSX: draw the field in a template, or teach the walk JSX first');
  assert.ok(fields.filter(f=>f.text).length>=30,`the walk found only ${fields.filter(f=>f.text).length} text fields; it no longer reads the templates`);
  assert.deepEqual(fields.filter(f=>f.unreadable).map(f=>`${f.file}:${f.line} ${f.mark}`),[],'write each field as one whole tag, or give createElement a variable, so the walk can read it');
  assert.deepEqual(sources().flatMap(([f,s])=>complaints(f,s)),[]);
});

test('the walk flags a field whose autocomplete is taken away, and only that one',()=>{
  const main=readFileSync(new URL('main.ts',src),'utf8');
  const at=main.indexOf('id="frame-form"'),start=main.indexOf('<input',at),end=main.indexOf('>',start)+1;
  const tag=main.slice(start,end).replace(/\sautocomplete="[^"]*"/,'');
  const withOff=main.slice(0,start)+tag.replace('<input','<input autocomplete="off"')+main.slice(end);
  const without=main.slice(0,start)+tag+main.slice(end);
  const before=asking(fieldsIn('src/main.ts',withOff)),after=asking(fieldsIn('src/main.ts',without));
  assert.deepEqual(after.filter(f=>!before.includes(f)),[`src/main.ts:${withOff.slice(0,start).split('\n').length} input[name=name] autocomplete=(none)`]);
  assert.deepEqual(before.filter(f=>!after.includes(f)),[]);
  const read=(code:string)=>asking(fieldsIn('x.ts',code));
  assert.deepEqual(read('const a=`<textarea rows="2"></textarea><input type="${t}"><input type="checkbox"><input type="color">`;'),['x.ts:1 textarea autocomplete=(none)',`x.ts:1 input autocomplete=(none)`]);
  assert.deepEqual(read('const a=`<textarea autocomplete="off"></textarea><input autocomplete="on" name="q">`;'),['x.ts:1 input[name=q] autocomplete=on']);
  assert.deepEqual(read("function f(){const box=document.createElement('textarea');const up=document.createElement('input');up.type='file';}"),["x.ts:1 createElement('textarea') box autocomplete=(none)"]);
  assert.deepEqual(read("function f(){const box=document.createElement('input');box.autocomplete='off';}"),[]);
  assert.deepEqual(read("function f(){const box=document.createElement('TEXTAREA');}"),["x.ts:1 createElement('textarea') box autocomplete=(none)"],'createElement takes the tag name in any case');
  assert.deepEqual(fieldsIn('x.ts',"const a='<input name=\"'+n+'\">';").filter(f=>f.unreadable).length,1);
  assert.deepEqual(read('const a=`<input autocomplete="on" autocomplete="off" name="d"><input autocomplete="off" autocomplete="on" name="e">`;'),['x.ts:1 input[name=d] autocomplete=on'],'a repeated attribute is read as the browser reads it: the first one counts');
});

test('the files that draw the person\'s design draw only the fields pinned for them, each with its reason',()=>{
  const render=readFileSync(new URL('render.ts',src),'utf8');
  for(const [f,pins] of Object.entries(design)){
    assert.match(render,new RegExp(`from '\\./${f.replace(/\.ts$/,'')}'`),`${f} is not drawn by src/render.ts, so it is the app's: take it off the list`);
    assert.ok(pins.every(([,why])=>why.trim()),`${f}: every pinned field says why`);
  }
  assert.deepEqual(complaints('src/pattern-render.ts',readFileSync(new URL('pattern-render.ts',src),'utf8').replace(/<input type="range"[^>]*>/,'')),['src/pattern-render.ts input type=range is pinned but no longer drawn: take it off the list']);
});

test('an input whose type takes typed text, or that the browser does not know, is read as a text field',()=>{
  const main=readFileSync(new URL('main.ts',src),'utf8');
  const at=main.indexOf('id="rename-form"'),start=main.indexOf('<input',at),end=main.indexOf('>',start)+1;
  const tag=main.slice(start,end).replace(/\sautocomplete="[^"]*"/,''),line=main.slice(0,start).split('\n').length;
  for(const type of ['txt','',' text ','TEXT','date','time','datetime-local','month','week']){
    const changed=main.slice(0,start)+tag.replace('<input',`<input type="${type}"`)+main.slice(end);
    assert.deepEqual(asking(fieldsIn('src/main.ts',changed)),[`src/main.ts:${line} input[name=name] autocomplete=(none)`],`type="${type}"`);
  }
  const untyped=['checkbox','radio','file','range','color','button','submit','reset','image','hidden'];
  assert.deepEqual(asking(fieldsIn('x.ts',`const a=\`${untyped.map(t=>`<input type="${t}">`).join('')}\`;`)),[]);
  assert.deepEqual(asking(fieldsIn('x.ts',"function f(){const a=document.createElement('input');a.type='txt';const b=document.createElement('input');b.type='checkbox';}")),["x.ts:1 createElement('input') a autocomplete=(none)"]);
});

test('a field added to a file that draws the person\'s design is flagged like any other',()=>{
  const name='src/pattern-render.ts',source=readFileSync(new URL('pattern-render.ts',src),'utf8');
  assert.deepEqual(complaints(name,source),[]);
  const added=source+'\nexport const appField=`<input name="name">`;\n',line=added.slice(0,added.indexOf('export const appField')).split('\n').length;
  assert.deepEqual(complaints(name,added),[`${name}:${line} input[name=name] autocomplete=(none)`]);
  assert.deepEqual(complaints(name,source+'\nexport const appField=`<input name="name" autocomplete="off">`;\n'),[]);
});
