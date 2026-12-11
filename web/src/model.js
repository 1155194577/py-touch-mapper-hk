import { brailleLayout } from './braille.js';
export const COLORS = { building: '#e9dfc9', path: '#8ba797', nfc: '#da925a', touch: '#729cae', landmark: '#d5b57b', imported: '#cbbda4', braille:'#806449', outline:'#e9dfc9' };
export const KINDS = { building: 'Building', path: 'Raised path', nfc: 'NFC pocket', touch: 'Touch pad', landmark: 'Landmark', braille:'Cantonese Braille', outline:'Map outline' };
export const uid = () => crypto.randomUUID();
export function feature(kind, x = 100, y = 80) {
  const sizes = { building: [26, 20, 7], path: [60, 3, 1], nfc: [25.4, 25.4, 2], touch: [18, 18, 0.8], landmark: [10, 10, 4] };
  const [width, depth, height] = sizes[kind] || sizes.building;
  return { id: uid(), kind, name: KINDS[kind] || 'Feature', x, y, width, depth, height, rotation: 0, description: '', url: '', channel: '', embedded: false, floor: 0.8, pocket: true, roof: 1, wireWidth: 2, opening:'bottom',capThickness:0.6,clearance:0.3 };
}
export function sampleProject() {
  const f = (kind, name, x, y, width, depth, height, extra={}) => ({...feature(kind,x,y),name,width,depth,height,...extra});
  return { schema: 1, title: 'A more accessible campus', width: 200, depth: 160, base: 3, objects: [
    f('path','Main walkway',100,80,176,5,1), f('path','North–south walkway',100,80,5,136,1),
    f('path','Garden approach',150,115,70,3,1),
    f('building','Learning centre',47,42,43,31,9), f('building','Library',143,42,50,29,12),
    f('building','Community hall',45,119,40,30,7), f('building','Student services',141,131,43,18,6),
    f('landmark','You are here',100,19,8,8,4,{description:'Main entrance. The library is ahead on your right.'}),
    f('nfc','Library audio guide',169,94,25.4,25.4,2,{description:'圖書館入口。請沿凸起路徑前行。',descriptionEn:'Library entrance. Follow the raised path.'}),
    f('touch','Entrance touch point',80,139,18,18,0.8,{channel:'4',description:'Welcome. Follow the raised path to the learning centre.'}),
  ]};
}
const finite = (n,min,max) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
export function validateProject(p) {
  if(new TextEncoder().encode(JSON.stringify(p)).byteLength>900000)throw Error('Project data limit is 900 KB.');
  if (!p || p.schema !== 1 || typeof p.title !== 'string' || !p.title.trim() || p.title.length > 100) throw Error('Enter a project title (1–100 characters).');
  if (!finite(p.width,40,400) || !finite(p.depth,40,400) || !finite(p.base,1,10)) throw Error('Map size must be 40–400 mm, with a 1–10 mm base.');
  if (!Array.isArray(p.objects) || p.objects.length > 150) throw Error('A project supports up to 150 features.');
  if(p.backgroundAsset!=null&&!/^[a-f0-9-]{36}$/.test(p.backgroundAsset))throw Error('Invalid reference image.');
  if(p.attribution!=null&&(typeof p.attribution!=='string'||p.attribution.length>1000))throw Error('Invalid map attribution.');
  const ids=new Set();
  for (const o of p.objects) {
    if (!o || typeof o.id !== 'string' || o.id.length > 80 || ids.has(o.id)) throw Error('Invalid or duplicate feature id.');
    ids.add(o.id);
    if (!Object.hasOwn(KINDS,o.kind) && o.kind !== 'imported') throw Error('Unknown feature type.');
    for (const field of ['name','description','descriptionEn','url','channel','brailleText','jyutping']) if (o[field] != null && (typeof o[field] !== 'string' || o[field].length > (field.startsWith('description')?2000:500))) throw Error('Feature text is too long.');
    if (!finite(o.x,-400,800) || !finite(o.y,-400,800) || !finite(o.width,0.8,400) || !finite(o.depth,0.8,400) || !finite(o.height,0.2,100) || !finite(o.rotation,-360,360)) throw Error('Invalid feature dimensions.');
    if (o.kind==='imported' && !/^[a-f0-9-]{36}$/.test(o.asset || '')) throw Error('Invalid STL reference.');
    if (o.kind==='nfc' && (typeof o.embedded!=='boolean' || !finite(o.floor,0.4,10))) throw Error('Invalid NFC cavity settings.');
    if (o.kind==='nfc' && (!['top','bottom'].includes(o.opening) || !finite(o.capThickness,0.4,2) || !finite(o.clearance,0.1,1))) throw Error('Invalid NFC cover settings.');
    if (o.kind==='touch' && (typeof o.pocket!=='boolean' || !finite(o.roof,0.4,2) || !finite(o.wireWidth,1,5))) throw Error('Invalid touch pocket settings.');
    if(o.kind==='braille') {
      const layout=brailleLayout(o.brailleText||'',o.jyutping||'');
      if(Math.abs(o.width-layout.width)>0.01||Math.abs(o.depth-layout.depth)>0.01||o.height!==0.7)throw Error('Braille dimensions must match its fixed-size dots.');
    }
    if(o.kind==='outline'&&(!Array.isArray(o.points)||o.points.length<3||o.points.length>500||o.points.some(p=>!Array.isArray(p)||p.length!==2||!finite(p[0],-o.width/2,o.width/2)||!finite(p[1],-o.depth/2,o.depth/2))))throw Error('Invalid map outline.');
  }
  return p;
}
export function applyOperation(p, op) {
  let next;
  if (op.type==='add') { if (p.objects.some(o=>o.id===op.object.id)) return p; next={...p,objects:[...p.objects,op.object]}; }
  else if (op.type==='patch') next={...p,objects:p.objects.map(o=>o.id===op.id?{...o,...op.patch,id:o.id,kind:o.kind}:o)};
  else if (op.type==='delete') next={...p,objects:p.objects.filter(o=>o.id!==op.id)};
  else if (op.type==='settings') next={...p,...Object.fromEntries(Object.entries(op.patch).filter(([k])=>['title','width','depth','base','backgroundAsset','attribution'].includes(k)))};
  else if (op.type==='layout') next={...p,...op.project,schema:1};
  else throw Error('Unknown edit.');
  return validateProject(next);
}
// Electronics use circular footprints even when their annotation depth differs.
export function overlapsRelief(circle, relief) {
  const dx=circle.x-relief.x,dy=circle.y-relief.y;
  if(['landmark','touch'].includes(relief.kind))return Math.hypot(dx,dy)<(circle.width+relief.width)/2;
  const a=relief.rotation*Math.PI/180,x=dx*Math.cos(a)+dy*Math.sin(a),y=-dx*Math.sin(a)+dy*Math.cos(a);
  return Math.hypot(Math.max(0,Math.abs(x)-relief.width/2),Math.max(0,Math.abs(y)-relief.depth/2))<circle.width/2;
}
const raised=p=>p.objects.filter(o=>o.kind!=='nfc'&&!(o.kind==='touch'&&o.pocket));
export function touchCover(p,o) {
  // Conservative for overlapping/stacked relief and imported bounding boxes.
  return (o.pocket?o.roof:p.base)+Math.max(0,...raised(p).filter(r=>r.id!==o.id&&overlapsRelief(o,r)).map(r=>r.height))+(o.pocket?0:o.height);
}
export function printWarnings(p) {
  return p.objects.filter(o=>o.kind==='nfc').flatMap(n=>raised(p).filter(r=>overlapsRelief(n,r)).map(r=>`${n.name}: NFC pocket overlaps raised feature ${r.name}. Relief adds plastic above the tag; test read range and move it clear if needed.`));
}
export function printIssues(p) {
  const issues=[];
  for(const label of p.objects.filter(o=>o.kind==='braille')) {
    // Conservative bounding circles avoid raised map features obscuring dots.
    for(const relief of p.objects.filter(o=>o.id!==label.id&&o.kind!=='nfc'&&!(o.kind==='touch'&&o.pocket))) {
      const a=label.rotation*Math.PI/180,b=relief.rotation*Math.PI/180;
      const corners=o=>{const angle=o.rotation*Math.PI/180;return [[-1,-1],[-1,1],[1,-1],[1,1]].map(([x,y])=>[o.x+x*o.width/2*Math.cos(angle)-y*o.depth/2*Math.sin(angle),o.y+x*o.width/2*Math.sin(angle)+y*o.depth/2*Math.cos(angle)]);};
      const left=corners(label),right=corners(relief);
      const separate=[a,a+Math.PI/2,b,b+Math.PI/2].some(angle=>{const project=pts=>pts.map(([x,y])=>x*Math.cos(angle)+y*Math.sin(angle)),l=project(left),r=project(right);return Math.max(...l)+1<Math.min(...r)||Math.max(...r)+1<Math.min(...l);});
      if(!separate){issues.push(`${label.name}: Braille is too close to ${relief.name}. Move the label to a clear area so its dots can be read.`);break;}
    }
  }
  for (const o of p.objects) {
    const a=o.rotation*Math.PI/180, w=Math.abs(Math.cos(a))*o.width+Math.abs(Math.sin(a))*o.depth, d=Math.abs(Math.sin(a))*o.width+Math.abs(Math.cos(a))*o.depth;
    if (o.x-w/2<0 || o.y-d/2<0 || o.x+w/2>p.width || o.y+d/2>p.depth) issues.push(`${o.name}: extends past the base.`);
    if (o.kind==='nfc' && !o.embedded && o.height>p.base-0.6+1e-8) issues.push(`${o.name}: leave at least 0.6 mm of plastic ${o.opening==='bottom'?'above':'beneath'} the pocket.`);
    if (o.kind==='nfc' && o.embedded && o.floor+o.height>p.base-0.4+1e-8) issues.push(`${o.name}: embedded cavity needs at least 0.4 mm of roof.`);
    if (o.kind==='nfc' && !o.embedded && o.capThickness>=o.height-0.2) issues.push(`${o.name}: leave room for the tag behind the cover.`);
    if (o.kind==='nfc' && !o.embedded && o.width-o.clearance<0.8) issues.push(`${o.name}: cover diameter must be at least 0.8 mm.`);
    if (o.kind==='touch' && o.pocket && o.roof>=p.base-0.4) issues.push(`${o.name}: increase the base to leave a usable underside pocket.`);
    if (o.kind==='touch' && touchCover(p,o)>2+1e-8) issues.push(`${o.name}: effective plastic over pad is ${Number(touchCover(p,o).toFixed(2))} mm (maximum 2 mm), including raised features. Move it clear of relief or reduce thickness.`);
  }
  const pins=p.objects.filter(o=>o.kind==='touch'&&o.channel).map(o=>o.channel);
  if(new Set(pins).size!==pins.length)issues.push('Touch pads share a GPIO. Assign a separate pin to each pad.');
  const circleRect=(o,x0,y0,x1,y1)=>Math.hypot(o.x-Math.max(x0,Math.min(x1,o.x)),o.y-Math.max(y0,Math.min(y1,o.y)))<o.width/2;
  for(const n of p.objects.filter(o=>o.kind==='nfc'&&!o.embedded&&o.opening==='top')) {
    for(const r of p.objects.filter(o=>!['nfc'].includes(o.kind)&&!(o.kind==='touch'&&o.pocket))) {
      const a=r.rotation*Math.PI/180,dx=n.x-r.x,dy=n.y-r.y;
      const local={x:dx*Math.cos(a)+dy*Math.sin(a),y:-dx*Math.sin(a)+dy*Math.cos(a),width:n.width};
      const overlaps=['landmark','touch'].includes(r.kind)
        ? Math.hypot(dx,dy)<(n.width+r.width)/2
        : circleRect(local,-r.width/2,-r.depth/2,r.width/2,r.depth/2);
      if(overlaps) {issues.push(`${n.name}: top opening overlaps ${r.name}. Move it clear of relief or use an underside pocket.`);break;}
    }
  }
  for(const n of p.objects.filter(o=>o.kind==='nfc'&&o.embedded)) {
    for(const t of p.objects.filter(o=>o.kind==='touch'&&o.pocket)) {
      const padOverlap=Math.hypot(n.x-t.x,n.y-t.y)<(n.width+t.width)/2;
      const wireOverlap=circleRect(n,t.x-t.wireWidth/2,0,t.x+t.wireWidth/2,t.y);
      if((padOverlap&&n.floor< p.base-t.roof+0.4)||(wireOverlap&&n.floor<Math.min(0.9,p.base-t.roof)+0.4)) {issues.push(`${n.name}: touch pocket or wire channel for ${t.name} breaches its floor. Separate them or raise the cavity floor.`);break;}
    }
  }
  return issues;
}
