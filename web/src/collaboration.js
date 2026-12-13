import { useEffect, useRef, useState } from 'react';
import { applyOperation } from './model';
export function useProject() {
  const [project,setProject]=useState(null),[id,setId]=useState(new URLSearchParams(location.search).get('project'));
  const [status,setStatus]=useState('connecting'),[peers,setPeers]=useState([]),[error,setError]=useState('');
  const [audioPages,setAudioPages]=useState({});
  const wsRef=useRef(null),projectRef=useRef(null);
  const [name,setName]=useState(()=>localStorage.getItem('touch-mapper-name')||'Designer');
  const nameRef=useRef(name);nameRef.current=name;
  useEffect(()=>{
    if(id)return;
    let cancelled=false;
    fetch('/api/projects',{method:'POST'}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);return d;}).then(d=>{
      if(cancelled)return;history.replaceState(null,'',`?project=${d.id}`);projectRef.current=d.project;setProject(d.project);setId(d.id);
    }).catch(e=>{setError(e.message);setStatus('offline');});
    return()=>{cancelled=true;};
  },[id]);
  useEffect(()=>{
    if(!id)return;let stopped=false,timer,attempt=0;
    const connect=async()=>{
      setStatus('connecting');
      try {
        // WebSocket errors hide HTTP status: check the project over HTTP first.
        const r=await fetch(`/api/projects/${encodeURIComponent(id)}`);
        if(stopped)return;
        if(r.status===404){setProject(null);projectRef.current=null;setPeers([]);setStatus('not-found');return;}
        if(!r.ok)throw Error('Cannot load project. Retrying…');
        const d=await r.json();if(stopped)return;projectRef.current=d.project;setProject(d.project);setAudioPages(d.audioPages||{});
        const ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/api/projects/${id}/socket?name=${encodeURIComponent(nameRef.current)}`);wsRef.current=ws;
        ws.onmessage=event=>{if(stopped)return;const d=JSON.parse(event.data);if(d.type==='state'){projectRef.current=d.project;setProject(d.project);setAudioPages(d.audioPages||{});setPeers(d.peers);setStatus('saved');attempt=0;}else if(d.type==='error'){setError(d.message);setStatus('saved');}};
        ws.onclose=()=>{if(!stopped){setPeers([]);setStatus('offline');timer=setTimeout(connect,Math.min(15000,1000*2**attempt++));}};
        ws.onerror=()=>ws.close();
      } catch(e) {if(!stopped){setPeers([]);setStatus('offline');timer=setTimeout(connect,Math.min(15000,1000*2**attempt++));}}
    };connect();return()=>{stopped=true;clearTimeout(timer);wsRef.current?.close();};
  },[id]);
  useEffect(()=>{
    const timer=setTimeout(()=>{
      localStorage.setItem('touch-mapper-name',name);
      if(wsRef.current?.readyState===1)wsRef.current.send(JSON.stringify({type:'presence',name}));
    },400);return()=>clearTimeout(timer);
  },[name]);
  const send=op=>{
    if(wsRef.current?.readyState!==1){setError('Reconnect before editing. Unsaved edits are not queued.');return false;}
    if(JSON.stringify(op).length>63000){setError('This edit contains too much detail. Use a smaller map or fewer outlines.');return false;}
    try{projectRef.current=applyOperation(projectRef.current,op);}catch(e){setError(e.message);return false;}
    setStatus('saving');wsRef.current.send(JSON.stringify(op));return true;
  };
  return {project,id,status,peers,error,setError,send,name,setName,audioPages};
}
