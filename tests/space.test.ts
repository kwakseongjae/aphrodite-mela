import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureSpace,nextFramePosition,tidyFrames,moveFrame,zoomAt,screenToWorld,fitCamera,unionBox,stepZoom,sanitizeSpace,frameWidth,readCamera,writeCamera,dotGap,MIN_ZOOM,MAX_ZOOM,type Space} from '../src/editor/space';
import {editorCalls,noop} from './support/editor-calls';

test('ensureSpace gives every page a frame in a row and drops frames of deleted pages',()=>{
  const project:{pages:{id:string}[];space?:Space}={pages:[{id:'a'},{id:'b'}],space:{frames:{zombie:{x:0,y:0,preset:'desktop'}}}};
  assert.equal(ensureSpace(project),true);
  assert.deepEqual(Object.keys(project.space!.frames),['a','b']);
  assert.equal(project.space!.frames.a.x,0);
  assert.equal(project.space!.frames.b.x,1440+160);
  assert.equal(ensureSpace(project),false,'stable on a second pass');
});

test('nextFramePosition lands right of the rightmost frame, on the top row',()=>{
  const space:Space={frames:{a:{x:0,y:200,preset:'mobile'},b:{x:-1000,y:40,preset:'desktop'}}};
  const next=nextFramePosition(space,'custom',900);
  assert.deepEqual(next,{x:440+160,y:40,preset:'custom',width:900});
  assert.equal(frameWidth(next),900);
});

test('tidyFrames lines frames up in page order and keeps unknown frames',()=>{
  const space:Space={frames:{b:{x:99,y:99,preset:'mobile'},a:{x:5,y:5,preset:'desktop'},extra:{x:1,y:1,preset:'tablet'}}};
  const tidy=tidyFrames(space,['a','b']);
  assert.deepEqual(tidy.frames.a,{x:0,y:0,preset:'desktop'});
  assert.deepEqual(tidy.frames.b,{x:1600,y:0,preset:'mobile'});
  assert.deepEqual(tidy.frames.extra,{x:1,y:1,preset:'tablet'});
});

test('moveFrame snaps to the grid and leaves unknown ids alone',()=>{
  const space:Space={frames:{a:{x:0,y:0,preset:'desktop'}}};
  assert.deepEqual(moveFrame(space,'a',13,-21).frames.a,{x:16,y:-24,preset:'desktop'});
  assert.equal(moveFrame(space,'nope',1,1),space);
});

test('zoomAt keeps the world point under the cursor fixed',()=>{
  const camera={x:100,y:50,zoom:1};
  const anchor={x:300,y:200};
  const before=screenToWorld(camera,anchor);
  const after=zoomAt(camera,anchor,2);
  assert.equal(after.zoom,2);
  assert.deepEqual(screenToWorld(after,anchor),before);
  assert.equal(zoomAt(camera,anchor,99).zoom,4,'clamped');
});

test('fitCamera centres the union of frames without enlarging past 100%',()=>{
  const box=unionBox([{x:0,y:0,width:1440,height:900},{x:1600,y:0,width:390,height:700}])!;
  assert.deepEqual(box,{x:0,y:0,width:1990,height:900});
  const cam=fitCamera(box,{width:1000,height:700},50);
  assert.ok(cam.zoom<1&&cam.zoom>0.4);
  const centre=screenToWorld(cam,{x:500,y:350});
  assert.ok(Math.abs(centre.x-995)<2&&Math.abs(centre.y-450)<2);
  assert.equal(fitCamera({x:0,y:0,width:200,height:100},{width:2000,height:2000}).zoom,1);
});

test('stepZoom walks the preset ladder',()=>{
  assert.equal(stepZoom(1,1),1.5);
  assert.equal(stepZoom(1,-1),0.75);
  assert.equal(stepZoom(0.8,1),1);
  assert.equal(stepZoom(4,1),4);
});

test('sanitizeSpace drops broken entries instead of throwing',()=>{
  const s=sanitizeSpace({frames:{ok:{x:10.4,y:2,preset:'tablet'},bad:{x:'a',y:0,preset:'desktop'},huge:{x:1e9,y:0,preset:'desktop'},custom:{x:0,y:0,preset:'custom',width:5000}}});
  assert.deepEqual(s,{frames:{ok:{x:10,y:2,preset:'tablet'}}});
  assert.equal(sanitizeSpace('nope'),undefined);
  assert.equal(sanitizeSpace({frames:[]}),undefined);
});

test('camera persists per project and rejects garbage',()=>{
  const store=new Map<string,string>();
  const storage={getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>{store.set(k,v);}};
  writeCamera(storage,'p1',{x:1,y:2,zoom:9});
  assert.deepEqual(readCamera(storage,'p1'),{x:1,y:2,zoom:4});
  assert.equal(readCamera(storage,'p2'),undefined);
  store.set('aphrodite-camera-v1:p3','{bad');
  assert.equal(readCamera(storage,'p3'),undefined);
});

test('parseProject keeps a valid space layout and drops a broken one',async()=>{
  const {parseProject,initialProject}=await import('../src/model');
  const p=initialProject() as {pages:{id:string}[];space?:Space};
  p.space={frames:{[p.pages[0].id]:{x:24,y:0,preset:'mobile'}}};
  const parsed=parseProject(JSON.stringify(p));
  assert.deepEqual(parsed.space,{frames:{[p.pages[0].id]:{x:24,y:0,preset:'mobile'}}});
  p.space={frames:{[p.pages[0].id]:{x:Number.NaN,y:0,preset:'mobile'}}};
  assert.deepEqual(parseProject(JSON.stringify(p)).space,{frames:{}});
});

test('the floor\'s dots stay 12 to 24px apart on screen at every zoom, the 16px grid stepped by doubling and halving',()=>{
  for(let zoom=MIN_ZOOM;zoom<=MAX_ZOOM;zoom+=0.005){
    const gap=dotGap(zoom),step=gap/zoom;
    assert.ok(gap>=12&&gap<=24,`${zoom}: ${gap}px`);
    assert.ok(Math.abs(Math.log2(step/16)-Math.round(Math.log2(step/16)))<1e-9,`${zoom}: a ${step}px step on the board`);
  }
  assert.equal(dotGap(1),16,'100% keeps its 16px grid');
  assert.deepEqual([0.75,0.5,0.25,0.16].map(z=>Math.round(dotGap(z)/z)),[16,32,64,128]);
  assert.deepEqual([Number.NaN,0,-1].map(z=>dotGap(z)>=12&&dotGap(z)<=24),[true,true,true],'a zoom that is no zoom does not hang the board');
});

test('the camera draws the floor with that gap, and a dot that stays from one step to the next stays where it was',()=>{
  const style:Record<string,any>={setProperty:noop},space={style,dispatchEvent:noop};
  const screen={camera:{x:100,y:40,zoom:1},zoom:100,dotGap,spaceEl:()=>space,document:{getElementById:()=>({style:{}}),querySelector:()=>null},app:{dataset:{}},cameraLabel:()=>'',scheduleCameraWrite:noop,Event:class{}};
  editorCalls(['function applyCamera('],screen);
  const {applyCamera}=screen as typeof screen&{applyCamera:()=>void};
  for(const zoom of [0.1,0.16,0.37,0.76,1,1.6,4]){
    screen.camera={x:100,y:40,zoom};applyCamera();
    const [w,h]=style.backgroundSize.split(' ').map(parseFloat),[x,y]=style.backgroundPosition.split(' ').map(parseFloat);
    assert.ok(w>=12&&w<=24&&w===h,`${zoom}: ${style.backgroundSize}`);
    // A dot is drawn at the middle of its tile: one always sits on the board's own zero.
    assert.ok(Math.abs(x+w/2-100)<1e-3&&Math.abs(y+h/2-40)<1e-3,`${zoom}: ${style.backgroundPosition}`);
  }
});
