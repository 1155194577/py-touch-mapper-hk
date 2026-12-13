import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { COLORS } from './model';
import { makeSolid } from './export';
import { brailleLayout } from './braille';

function PocketBase({project,onSelect}) {
  const [geometry,setGeometry]=useState(null);
  useEffect(()=>{
    let active=true,g;
    // The base preview has the same Boolean pocket/channel cuts as the STL.
    // Relief remains separate so features can still be selected independently.
    setGeometry(null);
    // GPIO assignments do not change geometry or invalidate the cavity preview.
    const timer=setTimeout(()=>makeSolid({...project,objects:project.objects.filter(o=>o.kind==='nfc'||(o.kind==='touch'&&o.pocket)).map(o=>({...o,channel:''}))}).then(({mesh})=>{
      g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(mesh.vertProperties),mesh.numProp));g.setIndex(new THREE.BufferAttribute(new Uint32Array(mesh.triVerts),1));g.computeVertexNormals();
      if(active)setGeometry(g);else g.dispose();
    }).catch(()=>{}),200);
    return()=>{active=false;clearTimeout(timer);g?.dispose();};
  },[project]);
  return geometry?<mesh geometry={geometry} castShadow receiveShadow onClick={e=>{e.stopPropagation();onSelect(null);}}><meshStandardMaterial color="#f6f0df" roughness={0.9} flatShading/></mesh>:<mesh position={[project.width/2,project.depth/2,project.base/2]} onClick={()=>onSelect(null)}><boxGeometry args={[project.width,project.depth,project.base]}/><meshStandardMaterial color="#f6f0df"/></mesh>;
}

function Imported({object,projectId}) {
  const [geometry,setGeometry]=useState(null);
  useEffect(()=>{let active=true,g;fetch(`/api/projects/${projectId}/assets/${object.asset}`).then(r=>{if(!r.ok)throw Error('STL unavailable');return r.arrayBuffer();}).then(b=>{
    g=new STLLoader().parse(b);g.computeBoundingBox();const bounds=g.boundingBox,size=new THREE.Vector3();bounds.getSize(size);
    g.translate(-(bounds.min.x+size.x/2),-(bounds.min.y+size.y/2),-bounds.min.z);g.scale(object.width/size.x,object.depth/size.y,object.height/size.z);if(active)setGeometry(g);else g.dispose();
  }).catch(()=>{});return()=>{active=false;g?.dispose();};},[object.asset,object.width,object.depth,object.height,projectId]);
  return geometry?<mesh geometry={geometry}><meshStandardMaterial color={COLORS.imported} roughness={0.82}/></mesh>:null;
}
function Outline({o,color}) {
  const geometry=useMemo(()=>{const s=new THREE.Shape(o.points.map(p=>new THREE.Vector2(...p)));return new THREE.ExtrudeGeometry(s,{depth:o.height,bevelEnabled:false});},[o.points,o.height]);
  useEffect(()=>()=>geometry.dispose(),[geometry]);
  return <mesh geometry={geometry} castShadow receiveShadow><meshStandardMaterial color={color}/></mesh>;
}
function ObjectMesh({o,base,selected,onSelect,onHover,projectId,showLabels,labelPortal}) {
  const color=selected?'#1b806b':COLORS[o.kind];
  return <group position={[o.x,o.y,base]} rotation={[0,0,o.rotation*Math.PI/180]} onPointerEnter={e=>{e.stopPropagation();onHover?.(o.id);}} onClick={e=>{e.stopPropagation();onSelect(o.id);}}>
    {o.kind==='braille'?<group>{brailleLayout(o.brailleText,o.jyutping||'').dots.map(([x,y],i)=><mesh key={i} position={[x,y,0]} scale={[1,1,0.7/0.75]} castShadow><sphereGeometry args={[0.75,16,12]}/><meshStandardMaterial color={color}/></mesh>)}</group>:o.kind==='outline'?<Outline o={o} color={color}/>:o.kind==='nfc'?<>
      <mesh position={[0,0,0.13]}><ringGeometry args={[o.width/2-0.7,o.width/2,64]}/><meshStandardMaterial color={color} side={THREE.DoubleSide}/></mesh>
      <mesh position={[0,0,0.08]}><circleGeometry args={[o.width/2-0.8,64]}/><meshStandardMaterial color={color} transparent opacity={o.embedded?0.12:0.4} side={THREE.DoubleSide}/></mesh>
      <Html portal={labelPortal} center position={[0,0,0.5]} pointerEvents="none"><span className="nfc-symbol">N</span></Html>
    </>:o.kind==='touch'||o.kind==='landmark'?<mesh castShadow receiveShadow position={[0,0,o.kind==='touch'&&o.pocket?0.1:o.height/2]} rotation={[Math.PI/2,0,0]}>
      <cylinderGeometry args={[o.width/2,o.width/2,o.kind==='touch'&&o.pocket?0.2:o.height,64]}/><meshStandardMaterial color={color} roughness={0.7}/>
    </mesh>:o.kind==='imported'?<Imported object={o} projectId={projectId}/>:<mesh castShadow receiveShadow position={[0,0,o.height/2]}>
      <boxGeometry args={[o.width,o.depth,o.height]}/><meshStandardMaterial color={color} roughness={0.85}/>
    </mesh>}
    {selected && <Line points={[[-o.width/2-1,-o.depth/2-1,0.4],[o.width/2+1,-o.depth/2-1,0.4],[o.width/2+1,o.depth/2+1,0.4],[-o.width/2-1,o.depth/2+1,0.4],[-o.width/2-1,-o.depth/2-1,0.4]]} color="#156b59" lineWidth={1.5} dashed dashSize={2} gapSize={1}/>}
    {showLabels && o.kind!=='path' && <Html portal={labelPortal} center position={[0,0,(o.kind==='nfc'?1:o.height)+3]} pointerEvents="none"><div className={`map-label ${selected?'selected':''}`}>{o.name}</div></Html>}
  </group>;
}
function World({project,selected,onSelect,onHover,projectId,showLabels,topView,resetKey,labelPortal,simple=false}) {
  const controls=useRef(),ground=useRef(),{size}=useThree();const {width:w,depth:d,base}=project;
  const lowerTarget=useMemo(()=>{const target=new THREE.Object3D();target.position.set(w/2,d/2,0);return target;},[w,d]);
  useFrame(({camera})=>{
    if(ground.current)ground.current.visible=camera.position.z>=0;
    // These are top-surface annotations, not geometry. Hide them as a group
    // underneath without per-label raycasts through potentially large STLs or
    // cached occlusion that becomes stale when another feature moves.
    if(labelPortal.current)labelPortal.current.style.visibility=camera.position.z>=base?'visible':'hidden';
  });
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
    <color attach="background" args={['#eeeee8']}/><ambientLight intensity={0.7}/><directionalLight castShadow position={[50,-80,250]} intensity={3} shadow-mapSize={[1024,1024]} shadow-camera-left={-250} shadow-camera-right={250} shadow-camera-top={250} shadow-camera-bottom={-250} shadow-bias={-0.001}/>
    <primitive object={lowerTarget}/>
    <directionalLight castShadow target={lowerTarget} position={[w/2+100,d/2-160,-150]} intensity={2.5} shadow-mapSize={[1024,1024]} shadow-camera-left={-250} shadow-camera-right={250} shadow-camera-top={250} shadow-camera-bottom={-250} shadow-camera-near={0.1} shadow-camera-far={700} shadow-bias={-0.0001} shadow-normalBias={0.02}/>
    <group>
      <PocketBase project={project} onSelect={onSelect}/>
      <group ref={ground}><mesh rotation={[0,0,0]} position={[w/2,d/2,-0.2]} receiveShadow><planeGeometry args={[2000,2000]}/><shadowMaterial transparent opacity={0.12}/></mesh>
      <gridHelper args={[600,60,'#c9cec7','#dce0d9']} rotation={[Math.PI/2,0,0]} position={[w/2,d/2,-0.4]}/></group>
      {project.objects.map(o=><ObjectMesh key={o.id} o={o} base={base} selected={selected===o.id} onSelect={onSelect} onHover={onHover} projectId={projectId} showLabels={showLabels} labelPortal={labelPortal}/>)}
      <Html portal={labelPortal} position={[w+12,d-4,base]} center><div className="north-arrow">↑<small>N</small></div></Html>
      {!simple&&<><Line points={[[0,-12,0],[w,-12,0]]} color="#8c958c" lineWidth={1}/><Html portal={labelPortal} position={[w/2,-14,0]} center><div className="dimension">{w} mm</div></Html>
      <Line points={[[-12,0,0],[-12,d,0]]} color="#8c958c" lineWidth={1}/><Html portal={labelPortal} position={[-16,d/2,0]} center><div className="dimension">{d} mm</div></Html></>}
    </group>
    <OrbitControls ref={controls} makeDefault enableRotate={!topView} minDistance={70} maxDistance={800} maxPolarAngle={Math.PI-0.02}/>
  </>;
}
class PreviewBoundary extends React.Component {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?this.props.fallback:this.props.children;}
}
function ContextMonitor({onLost}) {
  const {gl}=useThree();
  useEffect(()=>{
    const canvas=gl.domElement,lost=e=>{e.preventDefault();onLost(true);},restored=()=>onLost(false);
    canvas.addEventListener('webglcontextlost',lost);canvas.addEventListener('webglcontextrestored',restored);
    return()=>{canvas.removeEventListener('webglcontextlost',lost);canvas.removeEventListener('webglcontextrestored',restored);};
  },[gl,onLost]);return null;
}
export default function Scene(props) {
  const [attempt,setAttempt]=useState(0),[lost,setLost]=useState(false),labelPortal=useRef();
  const retry=()=>{setLost(false);setAttempt(n=>n+1);};
  const fallback=<div className="canvas-fallback" role="alert"><strong>3D preview unavailable</strong><p>WebGL could not start. You can still select features in the list, edit settings, and export when print checks pass.</p><button onClick={retry}>Retry 3D preview</button></div>;
  // Drei's labels append DOM nodes imperatively. Keep their portal outside the
  // remounted Canvas so React never removes their parent before Html cleans up.
  return <><div ref={labelPortal} className="scene-labels"/><PreviewBoundary key={attempt} fallback={fallback}><Canvas shadows camera={{position:[280,-200,260],up:[0,0,1],fov:42,near:1,far:2500}} dpr={[1,1.5]}><ContextMonitor onLost={setLost}/><Suspense fallback={null}><World {...props} labelPortal={labelPortal}/></Suspense></Canvas>{lost&&<div className="canvas-fallback" role="alert"><strong>3D preview paused — WebGL connection lost</strong><p>Your map is safe. The preview will resume when graphics recover; editing remains available.</p><button onClick={retry}>Restart 3D preview</button></div>}</PreviewBoundary></>;
}
