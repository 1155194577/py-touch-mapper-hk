import { feature } from './model.js';

export const OSM_ATTRIBUTION='© OpenStreetMap contributors · https://www.openstreetmap.org/copyright';
function clipPolygon(points,w,d,pad=2) {
  let output=points;
  for(const [axis,edge,sign] of [[0,pad,1],[0,w-pad,-1],[1,pad,1],[1,d-pad,-1]]) {
    const input=output;output=[];
    for(let i=0;i<input.length;i++) {
      const a=input[i],b=input[(i+1)%input.length],inside=p=>(p[axis]-edge)*sign>=0;
      if(inside(a))output.push(a);
      if(inside(a)!==inside(b)){const t=(edge-a[axis])/(b[axis]-a[axis]);output.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);}
    }
  }
  return output;
}
function clipSegment(a,b,w,d,pad=2) {
  let lo=0,hi=1;const delta=[b[0]-a[0],b[1]-a[1]];
  for(const [p,q] of [[-delta[0],a[0]-pad],[delta[0],w-pad-a[0]],[-delta[1],a[1]-pad],[delta[1],d-pad-a[1]]]) {
    if(p===0){if(q<0)return null;continue;}
    const t=q/p;if(p<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);if(lo>hi)return null;
  }
  return [lo,hi].map(t=>[a[0]+t*delta[0],a[1]+t*delta[1]]);
}
export function mapObjects(elements,lat,lon,width=200,depth=160) {
  const latitudeScale=111320,longitudeScale=latitudeScale*Math.cos(lat*Math.PI/180),mmPerMetre=width/300;
  const xy=p=>[width/2+(p.lon-lon)*longitudeScale*mmPerMetre,depth/2+(p.lat-lat)*latitudeScale*mmPerMetre];
  const objects=[];let omitted=0;
  for(const way of elements) {
    if(!way.geometry||!way.tags)continue;
    if(way.tags.building) {
      const points=clipPolygon(way.geometry.map(xy),width,depth);
      if(points.length<3||points.length>500)continue;
      const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),w=Math.max(...xs)-Math.min(...xs),d=Math.max(...ys)-Math.min(...ys);
      if(w<0.8||d<0.8)continue;
      const x=(Math.min(...xs)+Math.max(...xs))/2,y=(Math.min(...ys)+Math.max(...ys))/2;
      if(objects.length>=130){omitted++;continue;}
      objects.push({...feature('building',x,y),kind:'outline',name:way.tags['name:zh']||way.tags.name||'Building',width:w+0.00001,depth:d+0.00001,height:3,points:points.map(p=>[p[0]-x,p[1]-y])});
    } else if(way.tags.highway) {
      for(let i=1;i<way.geometry.length;i++) {
        const segment=clipSegment(xy(way.geometry[i-1]),xy(way.geometry[i]),width,depth);if(!segment)continue;
        const [a,b]=segment,dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);if(length<0.8)continue;
        if(objects.length>=130){omitted++;continue;}
        objects.push({...feature('path',(a[0]+b[0])/2,(a[1]+b[1])/2),name:way.tags['name:zh']||way.tags.name||'Path / road',width:length,depth:1.5,height:0.8,rotation:Math.atan2(dy,dx)*180/Math.PI});
      }
    }
  }
  while(JSON.stringify(objects).length>58000){objects.pop();omitted++;}
  return {objects,omitted};
}
