import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleProject,feature,validateProject,applyOperation,printIssues,printWarnings,touchCover } from '../src/model.js';
import { makeSolid,binarySTL,makeCovers,hardwareManifest } from '../src/export.js';

test('sample validates and fits the print canvas',()=>{const p=sampleProject();assert.equal(validateProject(p),p);assert.deepEqual(printIssues(p),[]);});
test('independent collaborative edits merge without overwriting another object or field',()=>{
  const p=sampleProject(),a=p.objects[0].id,b=p.objects[1].id;
  const next=applyOperation(applyOperation(applyOperation(p,{type:'patch',id:a,patch:{name:'New path'}}),{type:'patch',id:b,patch:{height:2}}),{type:'patch',id:a,patch:{x:40}});
  assert.equal(next.objects[0].name,'New path');assert.equal(next.objects[0].x,40);assert.equal(next.objects[1].height,2);
});
test('invalid dimensions and overflowing/unsupported edits are rejected',()=>{
  const p=sampleProject();assert.throws(()=>applyOperation(p,{type:'settings',patch:{width:NaN}}));
  assert.throws(()=>applyOperation(p,{type:'add',object:{...feature('building'),kind:'constructor'}}));
  assert.throws(()=>applyOperation(p,{type:'add',object:{...feature('touch'),roof:-1}}));
  p.objects[0].rotation=90;p.objects[0].x=0;assert.ok(printIssues(p).length);
});
test('duplicate touch GPIO and unusable tag covers are flagged',()=>{
  const p=sampleProject();p.objects.push({...feature('touch',40,60),channel:'4'});assert.ok(printIssues(p).some(i=>i.includes('GPIO')));
  const n=p.objects.find(o=>o.kind==='nfc');n.capThickness=n.height;assert.ok(printIssues(p).some(i=>i.includes('tag behind')));
});
test('top openings cannot be sealed by relief and embedded floors cannot meet wire cuts',()=>{
  const n={...feature('nfc',50,40),embedded:false,opening:'top'},b=feature('building',50,40);
  assert.ok(printIssues(blank([n,b])).some(i=>i.includes('top opening')));
  const e={...n,embedded:true,height:1.2,floor:0.8},t=feature('touch',50,65);
  assert.ok(printIssues(blank([e,t])).some(i=>i.includes('breaches')));
});
function blank(objects=[]) {return {schema:1,title:'Geometry',width:100,depth:80,base:3,objects};}
test('top NFC checks use rotated relief and round landmark footprints, not bounding-box corners',()=>{
  const n={...feature('nfc',30,60),opening:'top'},path={...feature('path',50,40),rotation:45};
  assert.deepEqual(printIssues(blank([n,path])),[]);
  n.x=50;n.y=40;assert.ok(printIssues(blank([n,path])).some(i=>i.includes('top opening')));
  const landmark={...feature('landmark',40,40),width:20,depth:20};
  n.x=58;n.y=58;assert.deepEqual(printIssues(blank([n,landmark])),[]);
  n.x=55;n.y=55;assert.ok(printIssues(blank([n,landmark])).some(i=>i.includes('top opening')));
});
test('STL fusion subtracts a real open underside NFC cavity and emits binary triangles',async()=>{
  const o=feature('nfc',40,40);o.width=o.depth=20;o.height=2;
  const {mesh,volume}=await makeSolid(blank([o]));
  assert.ok(Math.abs(volume-(100*80*3-Math.PI*100*2))<2);
  const stl=binarySTL(mesh);assert.equal(stl.byteLength,84+mesh.triVerts.length/3*50);
});
test('embedded NFC keeps both floor and roof and computes slicer pause guidance',async()=>{
  const o={...feature('nfc',40,40),width:20,depth:20,height:1.2,embedded:true,floor:0.8};
  const p=blank([o]),{volume}=await makeSolid(p);
  assert.ok(Math.abs(volume-(24000-Math.PI*100*1.2))<2);
  const plan=hardwareManifest(p,0.2).features[0];assert.equal(plan.cavityTop,2);assert.equal(plan.pauseBeforeLayer,11);
});
test('touch pads cut underside pockets and channels without adding a raised pad',async()=>{
  const o={...feature('touch',50,40),width:20,depth:20,channel:'4'};
  const {mesh,volume}=await makeSolid(blank([o]));assert.ok(volume<24000-Math.PI*100*1.9);
  let maxZ=0;for(let i=2;i<mesh.vertProperties.length;i+=mesh.numProp)maxZ=Math.max(maxZ,mesh.vertProperties[i]);assert.equal(maxZ,3);
});
test('glue-in covers are separate printable solids with diametral clearance',async()=>{
  const o={...feature('nfc',40,40),width:20,depth:20},mesh=await makeCovers(blank([o]));
  let xMin=Infinity,xMax=-Infinity,maxZ=0;for(let i=0;i<mesh.vertProperties.length;i+=mesh.numProp){xMin=Math.min(xMin,mesh.vertProperties[i]);xMax=Math.max(xMax,mesh.vertProperties[i]);maxZ=Math.max(maxZ,mesh.vertProperties[i+2]);}
  assert.ok(Math.abs(xMax-xMin-19.7)<0.001);assert.ok(Math.abs(maxZ-0.6)<0.001);
});
test('full sample fuses to a valid positive-volume solid',async()=>{const result=await makeSolid(sampleProject());assert.ok(result.volume>200*160*2);assert.ok(result.triangles>100);});

test('preflight rejects thick plastic over a touch pad, including rotated relief',async()=>{
  const t=feature('touch',50,40),b={...feature('building',50,40),height:9,rotation:45};
  assert.equal(touchCover(blank([t,b]),t),10);
  assert.ok(printIssues(blank([t,b])).some(i=>i.includes('10 mm')));
  await assert.rejects(makeSolid(blank([t,b])),/effective plastic/);
  b.x=90;b.y=70;assert.equal(touchCover(blank([t,b]),t),1);
});
test('NFC fit slack and plan roof agree with the exported solid',async()=>{
  const n={...feature('nfc',40,40),height:2.4};assert.equal(n.width,25.4);
  const p=blank([n]),plan=hardwareManifest(p).features[0];assert.equal(plan.roof,0.6);
  const {volume}=await makeSolid(p);assert.ok(Math.abs(volume-(24000-Math.PI*(25.4/2)**2*2.4))<4);
  n.embedded=true;n.floor=0.8;n.height=1.6;assert.equal(hardwareManifest(p).features[0].roof,0.6);
  n.height=2;assert.ok(printIssues(p).some(i=>i.includes('0.4 mm of roof')));
});

test('a 0.4 mm embedded roof on a 2.8 mm base is printable despite floating point rounding',async()=>{
  const n={...feature('nfc',40,40),embedded:true,floor:0.8,height:1.6},p={...blank([n]),base:2.8};
  assert.deepEqual(printIssues(p),[]);assert.equal(hardwareManifest(p).features[0].roof,0.4);
  const {volume}=await makeSolid(p);assert.ok(volume>0);
  n.height=1.61;assert.ok(printIssues(p).some(i=>i.includes('0.4 mm of roof')));
});
test('underside NFC overlap warns without blocking a valid cut, and pin conflicts are explicit in JSON',()=>{
  const n=feature('nfc',40,40),b=feature('building',40,40),t=feature('touch',75,40);
  const p=blank([n,b,t]);assert.ok(printWarnings(p).some(i=>i.includes('overlaps raised feature')));assert.deepEqual(printIssues(p),[]);
  assert.equal(hardwareManifest(p).features[1].pinStatus,'Not assigned');
  t.channel='4';p.objects.push({...feature('touch',75,65),channel:'4'});
  const plan=hardwareManifest(p);assert.deepEqual(plan.duplicatePins,['4']);assert.equal(plan.features[1].pinStatus,'Duplicate GPIO');
});
