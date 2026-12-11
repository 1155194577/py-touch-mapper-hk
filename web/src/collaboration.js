import { useEffect, useRef, useState } from 'react';
import { sampleProject } from './model';
export function useProject() {
  const [project,setProject]=useState(sampleProject),[id,setId]=useState(new URLSearchParams(location.search).get('project'));
  const [status,setStatus]=useState('connecting'),[peers,setPeers]=useState([]),[error,setError]=useState('');
  const wsRef=useRef(null);
  const [name,setName]=useState(()=>localStorage.getItem('touch-mapper-name')||'Designer');
  useEffect(()=>{
    if(id)return;
    let cancelled=false;
    fetch('/api/projects',{method:'POST'}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);return d;}).then(d=>{
      if(cancelled)return;history.replaceState(null,'',`?project=${d.id}`);setProject(d.project);setId(d.id);
    }).catch(e=>{setError(e.message);setStatus('offline');});
    return()=>{cancelled=true;};
  },[id]);
  useEffect(()=>{
    if(!id)return;let stopped=false,timer,attempt=0;
    const connect=()=>{
      setStatus('connecting');const ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/api/projects/${id}/socket?name=${encodeURIComponent(name)}`);wsRef.current=ws;
      ws.onmessage=event=>{const d=JSON.parse(event.data);if(d.type==='state'){setProject(d.project);setPeers(d.peers);setStatus('saved');attempt=0;}else if(d.type==='error'){setError(d.message);setStatus('saved');}};
      ws.onclose=()=>{if(!stopped){setStatus('offline');timer=setTimeout(connect,Math.min(15000,1000*2**attempt++));}};
      ws.onerror=()=>ws.close();
    };connect();return()=>{stopped=true;clearTimeout(timer);wsRef.current?.close();};
  },[id,name]);
  const send=op=>{if(wsRef.current?.readyState!==1){setError('Reconnect before editing. Unsaved edits are not queued.');return;}setStatus('saving');wsRef.current.send(JSON.stringify(op));};
  return {project,id,status,peers,error,setError,send,name,setName:value=>{localStorage.setItem('touch-mapper-name',value);setName(value);}};
}
