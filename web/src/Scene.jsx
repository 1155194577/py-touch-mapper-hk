import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Html, ContactShadows, Line } from '@react-three/drei';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { COLORS } from './model';

function Imported({object,projectId}) {
  const [geometry,setGeometry]=useState(null);
  useEffect(()=>{let active=true,g;fetch(`/api/projects/${projectId}/assets/${object.asset}`).then(r=>{if(!r.ok)throw Error('STL unavailable');return r.arrayBuffer();}).then(b=>{
    g=new STLLoader().parse(b);g.computeBoundingBox();const bounds=g.boundingBox,size=new THREE.Vector3();bounds.getSize(size);
    g.translate(-(bounds.min.x+size.x/2),-(bounds.min.y+size.y/2),-bounds.min.z);g.scale(object.width/size.x,object.depth/size.y,object.height/size.z);if(active)setGeometry(g);else g.dispose();
  }).catch(()=>{});return()=>{active=false;g?.dispose();};},[object.asset,object.width,object.depth,object.height,projectId]);
  return geometry?<mesh geometry={geometry}><meshStandardMaterial color={COLORS.imported} roughness={0.82}/></mesh>:null;
}
function ObjectMesh({o,base,selected,onSelect,onHover,projectId,showLabels}) {
  const color=selected?'#1b806b':COLORS[o.kind];
  return <group position={[o.x,o.y,base]} rotation={[0,0,o.rotation*Math.PI/180]} onPointerEnter={e=>{e.stopPropagation();onHover?.(o.id);}} onClick={e=>{e.stopPropagation();onSelect(o.id);}}>
    {o.kind==='nfc'?<>
      <mesh position={[0,0,0.13]}><ringGeometry args={[o.width/2-0.7,o.width/2,64]}/><meshStandardMaterial color={color} side={THREE.DoubleSide}/></mesh>
      <mesh position={[0,0,0.08]}><circleGeometry args={[o.width/2-0.8,64]}/><meshStandardMaterial color={color} transparent opacity={o.embedded?0.12:0.4} side={THREE.DoubleSide}/></mesh>
      <Html center position={[0,0,0.5]} pointerEvents="none"><span className="nfc-symbol">N</span></Html>
    </>:o.kind==='touch'||o.kind==='landmark'?<mesh castShadow receiveShadow position={[0,0,o.kind==='touch'&&o.pocket?0.1:o.height/2]} rotation={[Math.PI/2,0,0]}>
      <cylinderGeometry args={[o.width/2,o.width/2,o.kind==='touch'&&o.pocket?0.2:o.height,64]}/><meshStandardMaterial color={color} roughness={0.7}/>
    </mesh>:o.kind==='imported'?<Imported object={o} projectId={projectId}/>:<mesh castShadow receiveShadow position={[0,0,o.height/2]}>
      <boxGeometry args={[o.width,o.depth,o.height]}/><meshStandardMaterial color={color} roughness={0.85}/>
    </mesh>}
    {selected && <Line points={[[-o.width/2-1,-o.depth/2-1,0.4],[o.width/2+1,-o.depth/2-1,0.4],[o.width/2+1,o.depth/2+1,0.4],[-o.width/2-1,o.depth/2+1,0.4],[-o.width/2-1,-o.depth/2-1,0.4]]} color="#156b59" lineWidth={1.5} dashed dashSize={2} gapSize={1}/>}
    {showLabels && o.kind!=='path' && <Html center position={[0,0,(o.kind==='nfc'?1:o.height)+3]} pointerEvents="none"><div className={`map-label ${selected?'selected':''}`}>{o.name}</div></Html>}
  </group>;
}
function World({project,selected,onSelect,onHover,projectId,showLabels,topView,resetKey}) {
  const controls=useRef(),{size}=useThree();const {width:w,depth:d,base}=project;
  useEffect(()=>{if(controls.current){
    // Sample current heights on a reframe; ordinary edits preserve pan and zoom.
    const relief=Math.max(0,...project.objects.map(o=>o.kind==='nfc'||(o.kind==='touch'&&o.pocket)?0:o.height));
    const c=controls.current,camera=c.object;
    const halfVertical=THREE.MathUtils.degToRad(camera.fov/2);
    const halfHorizontal=Math.atan(Math.tan(halfVertical)*size.width/Math.max(1,size.height));
    const radius=Math.hypot((w+40)/2,(d+40)/2,base+relief+10);
    const distance=radius/Math.sin(Math.min(halfVertical,halfHorizontal))*1.08;
    camera.up.set(0,0,1);c.target.set(w/2,d/2,0);
    const direction=topView?new THREE.Vector3(0,0,1):new THREE.Vector3(180,-240,240).normalize();
    camera.position.copy(c.target).addScaledVector(direction,distance);
    c.maxDistance=Math.max(800,distance*3);camera.far=Math.max(2500,distance*4);camera.updateProjectionMatrix();c.update();
  }},[topView,resetKey,w,d,size.width,size.height]);
  return <>
    <color attach="background" args={['#eeeee8']}/><ambientLight intensity={1.5}/><directionalLight castShadow position={[50,-80,250]} intensity={3} shadow-mapSize={[2048,2048]} shadow-camera-left={-250} shadow-camera-right={250} shadow-camera-top={250} shadow-camera-bottom={-250} shadow-bias={-0.001}/>
    <group>
      <mesh receiveShadow position={[w/2,d/2,base/2]} onClick={e=>{e.stopPropagation();onSelect(null);}}><boxGeometry args={[w,d,base]}/><meshStandardMaterial color="#f6f0df" roughness={0.9}/></mesh>
      <mesh rotation={[0,0,0]} position={[w/2,d/2,-0.2]} receiveShadow><planeGeometry args={[2000,2000]}/><shadowMaterial transparent opacity={0.12}/></mesh>
      <gridHelper args={[600,60,'#c9cec7','#dce0d9']} rotation={[Math.PI/2,0,0]} position={[w/2,d/2,-0.4]}/>
      {project.objects.map(o=><ObjectMesh key={o.id} o={o} base={base} selected={selected===o.id} onSelect={onSelect} onHover={onHover} projectId={projectId} showLabels={showLabels}/>)}
      <Html position={[w+12,d-4,base]} center><div className="north-arrow">↑<small>N</small></div></Html>
      <Line points={[[0,-12,0],[w,-12,0]]} color="#8c958c" lineWidth={1}/><Html position={[w/2,-14,0]} center><div className="dimension">{w} mm</div></Html>
      <Line points={[[-12,0,0],[-12,d,0]]} color="#8c958c" lineWidth={1}/><Html position={[-16,d/2,0]} center><div className="dimension">{d} mm</div></Html>
    </group>
    <OrbitControls ref={controls} makeDefault enableRotate={!topView} minDistance={70} maxDistance={800} maxPolarAngle={Math.PI/2-0.02}/>
  </>;
}
export default function Scene(props) {
  return <Canvas shadows camera={{position:[280,-200,260],up:[0,0,1],fov:42,near:1,far:2500}} dpr={[1,2]} fallback={<div className="canvas-fallback">WebGL is unavailable. You can still edit features and export the model.</div>}><Suspense fallback={null}><World {...props}/></Suspense></Canvas>;
}
