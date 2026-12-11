import Module from 'manifold-3d';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { printIssues, printWarnings, touchCover } from './model.js';
import { brailleLayout } from './braille.js';
let modulePromise,wasmUrl;
export const configureManifold=url=>{wasmUrl=url;};
export const getManifold=()=>modulePromise ||= Module(wasmUrl?{locateFile:()=>wasmUrl}:{}).then(m=>{m.setup();return m;});
export async function makeSolid(project,loadAsset) {
  const issues=printIssues(project);if(issues.length)throw Error(issues.join('\n'));
  const m=await getManifold(),M=m.Manifold,all=[];
  const keep=s=>{all.push(s);return s;};
  try {
    let solid=keep(M.cube([project.width,project.depth,project.base]));
    const parts=[solid],cuts=[];
    for (const o of project.objects) {
      let shape;
      if(o.kind==='braille') {
        const layout=brailleLayout(o.brailleText,o.jyutping||''),a=o.rotation*Math.PI/180;
        for(const [x,y] of layout.dots)parts.push(keep(keep(keep(M.sphere(0.75,16)).scale([1,1,0.7/0.75])).translate([o.x+x*Math.cos(a)-y*Math.sin(a),o.y+x*Math.sin(a)+y*Math.cos(a),project.base])));
        continue;
      }
      if(o.kind==='nfc') {
        const z=o.embedded?o.floor:o.opening==='bottom'?-0.2:project.base-o.height;
        shape=keep(M.cylinder(o.height+(o.embedded?0:0.2),o.width/2,o.width/2,64)).translate([o.x,o.y,z]);
        cuts.push(keep(shape));continue;
      }
      if(o.kind==='touch' && o.pocket) {
        cuts.push(keep(keep(M.cylinder(project.base-o.roof+0.1,o.width/2,o.width/2,64)).translate([o.x,o.y,-0.1])));
        // Route straight to the south edge in world coordinates. Underside channels stay open for wiring after printing.
        cuts.push(keep(keep(M.cube([o.wireWidth,o.y+0.2,Math.min(0.9,project.base-o.roof)+0.1])).translate([o.x-o.wireWidth/2,-0.1,-0.1])));
        continue;
      }
      if(o.kind==='outline') {
        const section=new m.CrossSection([o.points],'EvenOdd');
        try{shape=keep(section.extrude(o.height+0.05));}finally{section.delete();}
      } else if(o.kind==='imported') {
        if(!loadAsset)throw Error('STL asset loader missing.');
        let g=new STLLoader().parse(await loadAsset(o.asset));g.deleteAttribute('normal');g=mergeVertices(g,0.00001);g.computeBoundingBox();
        const b=g.boundingBox,s={x:b.max.x-b.min.x,y:b.max.y-b.min.y,z:b.max.z-b.min.z};
        const pos=g.getAttribute('position').array,verts=new Float32Array(pos.length);
        for(let i=0;i<pos.length;i+=3){verts[i]=(pos[i]-(b.min.x+b.max.x)/2)*o.width/s.x;verts[i+1]=(pos[i+1]-(b.min.y+b.max.y)/2)*o.depth/s.y;verts[i+2]=(pos[i+2]-b.min.z)*o.height/s.z;}
        const mesh=new m.Mesh({numProp:3,vertProperties:verts,triVerts:new Uint32Array(g.index.array)});mesh.merge();shape=keep(M.ofMesh(mesh));g.dispose();
      } else if(o.kind==='touch'||o.kind==='landmark') shape=keep(M.cylinder(o.height+0.05,o.width/2,o.width/2,64));
      else shape=keep(M.cube([o.width,o.depth,o.height+0.05])).translate([-o.width/2,-o.depth/2,0]);
      shape=keep(shape);shape=keep(shape.rotate([0,0,o.rotation]));shape=keep(shape.translate([o.x,o.y,project.base-0.05]));parts.push(shape);
    }
    solid=keep(M.union(parts));if(cuts.length)solid=keep(solid.subtract(keep(M.union(cuts))));
    if(solid.status()!=='NoError')throw Error('Geometry could not be fused. Check imported STL for a closed solid.');
    const mesh=solid.getMesh();return {mesh,volume:solid.volume(),triangles:mesh.triVerts.length/3};
  } finally {for(const s of new Set(all))s.delete();}
}
export function binarySTL(mesh) {
  const triangles=mesh.triVerts.length/3,buffer=new ArrayBuffer(84+triangles*50),v=new DataView(buffer);v.setUint32(80,triangles,true);
  for(let t=0;t<triangles;t++)for(let corner=0;corner<3;corner++)for(let axis=0;axis<3;axis++)v.setFloat32(84+t*50+12+corner*12+axis*4,mesh.vertProperties[mesh.triVerts[t*3+corner]*mesh.numProp+axis],true);
  return buffer;
}
export async function makeCovers(project) {
  const m=await getManifold(),parts=[];
  try {
    let offset=0;
    for(const o of project.objects.filter(o=>o.kind==='nfc'&&!o.embedded)){
      const disc=m.Manifold.cylinder(o.capThickness,(o.width-o.clearance)/2,(o.width-o.clearance)/2,64);
      const positioned=disc.translate([offset+o.width/2,o.width/2,0]);disc.delete();parts.push(positioned);offset+=o.width+6;
    }
    if(!parts.length)throw Error('No post-assembly NFC covers needed.');
    const solid=m.Manifold.union(parts),mesh=solid.getMesh();solid.delete();return mesh;
  } finally {parts.forEach(s=>s.delete());}
}
export function download(data,filename,type='application/octet-stream') {
  const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export function brailleLegend(project) {
  let top=4;
  const objects=project.objects.filter(o=>o.kind==='braille').map(o=>{const result={...o,x:80,y:top+o.depth/2,rotation:0};top+=o.depth+5;return result;});
  if(!objects.length)throw Error('Add Braille labels before downloading a legend.');
  if(top>396)throw Error('The legend is too long for one print. Use fewer or shorter labels.');
  return {schema:1,title:`${project.title} — Braille legend`.slice(0,100),width:160,depth:Math.max(40,top+4),base:2,objects};
}
export function hardwareManifest(project,layerHeight=0.2,audioUrls={}) {
  const hardware=project.objects.filter(o=>['nfc','touch'].includes(o.kind));
  const duplicatePins=[...new Set(hardware.filter(o=>o.kind==='touch'&&o.channel&&hardware.some(t=>t.id!==o.id&&t.kind==='touch'&&t.channel===o.channel)).map(o=>o.channel))];
  return {schema:1,title:project.title,units:'mm',layerHeight,attribution:project.attribution||'',braille:project.objects.filter(o=>o.kind==='braille').map(o=>({text:o.brailleText,...brailleLayout(o.brailleText,o.jyutping||'')})),printIssues:printIssues(project),warnings:printWarnings(project),duplicatePins,notes:['STL does not contain pause commands. Add pauses in your slicer and inspect the toolpath preview.','Pause after completing the cavity, before the first roof extrusion. Adaptive layers and first-layer height change layer numbers.','Glue each cover with its outer face seated flush to the map surface; do not push it into the tag space.','NFC and touch areas are geometry only. Use suitable tags, conductive material/wiring, firmware and audio content; validate with blind users.'],features:hardware.map(o=>({...o,...(o.kind==='nfc'?{url:audioUrls[o.id]||o.url||'',hostedAudioUrl:audioUrls[o.id]||null}:{}),roof:o.kind==='nfc'?Number((o.embedded?project.base-o.floor-o.height:o.opening==='bottom'?project.base-o.height:0).toFixed(6)):o.roof,pinStatus:o.kind==='touch'?(o.channel?(duplicatePins.includes(o.channel)?'Duplicate GPIO':'Assigned'):'Not assigned'):null,effectivePlastic:o.kind==='touch'?touchCover(project,o):null,cavityTop:o.kind==='nfc'&&o.embedded?o.floor+o.height:null,pauseBeforeLayer:o.kind==='nfc'&&o.embedded?Math.floor((o.floor+o.height+0.00001)/layerHeight)+1:null}))};
}
