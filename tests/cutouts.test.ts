import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import {brandLockup,brandWordmark} from '../src/design/logo';
test('six cutouts contain actual transparent and near-opaque pixels, not painted backgrounds',()=>{
 for(const id of ['aphrodite','apple-hand','paper-dove','review','recovery','night']){
  const png=readFileSync([`public/brand/cutouts/${id}.png`,`brand/cutouts/${id}.png`].find(p=>existsSync(p))!);assert.equal(png[24],8);assert.equal(png[25],6);assert.equal(png[28],0);
  const w=png.readUInt32BE(16),h=png.readUInt32BE(20),chunks:Buffer[]=[];
  for(let p=8;p<png.length;){const n=png.readUInt32BE(p);if(png.toString('ascii',p+4,p+8)==='IDAT')chunks.push(png.subarray(p+8,p+8+n));p+=12+n;}
  const raw=inflateSync(Buffer.concat(chunks)),stride=w*4;let prev=Buffer.alloc(stride),transparent=0,opaque=0;
  for(let y=0;y<h;y++){const filter=raw[y*(stride+1)],row=Buffer.alloc(stride);for(let x=0;x<stride;x++){const a=x>=4?row[x-4]:0,b=prev[x],c=x>=4?prev[x-4]:0,p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);const predict=filter===0?0:filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):pa<=pb&&pa<=pc?a:pb<=pc?b:c;row[x]=(raw[y*(stride+1)+1+x]+predict)&255;}for(let x=3;x<stride;x+=4){if(row[x]===0)transparent++;if(row[x]>=240)opaque++;}prev=row;}
  assert.ok(transparent>w*h*.2,`${id}: transparent canvas`);assert.ok(opaque>w*h*.1,`${id}: near-opaque subjects`);
 }
});
test('the app carries only the cut-out pictures a screen shows; the rest are kept in brand/, which is not built into it',()=>{
 const shown=readFileSync('src/main.ts','utf8')+readFileSync('src/workspace/home.ts','utf8');
 for(const file of readdirSync('public/brand/cutouts'))assert.ok(shown.includes(file),`${file} is in the app and no screen shows it`);
 assert.ok(!existsSync('public/brand/sculpture-v2'));
 for(const {file} of JSON.parse(readFileSync('brand/cutouts/manifest.json','utf8')).assets)assert.ok(existsSync('public/brand/cutouts/'+file)!==existsSync('brand/cutouts/'+file),`${file} is kept in one place`);
});
test('the Venus is in the app once, in the first-run window',()=>{
 const main=readFileSync('src/main.ts','utf8'),home=readFileSync('src/workspace/home.ts','utf8');
 assert.equal(main.split('cutouts/').length-1,1);assert.match(main,/function welcomeModal\(\)\{[^\n]*\/brand\/cutouts\/aphrodite\.png/);assert.doesNotMatch(home,/cutouts/);
 assert.deepEqual(readdirSync('public/brand/cutouts'),['aphrodite.png']);
});
test('custom logo is font-independent vector artwork',()=>{
 assert.match(brandLockup,/fill-rule="evenodd"/);assert.match(brandLockup,/fill="#B48A32"/);
 for(const svg of [brandLockup,brandWordmark])assert.doesNotMatch(svg,/<text|font-family|stroke|✳/);
 assert.match(brandWordmark,/<path fill="currentColor" d="/);
});
