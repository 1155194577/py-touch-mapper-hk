import { DurableObject } from 'cloudflare:workers';
import { sampleProject, validateProject, applyOperation } from '../src/model.js';

const json = (body, status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
const MAX_ASSET=5*1024*1024;
export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    try {
      if (url.pathname==='/api/projects' && request.method==='POST') {
        const origin=request.headers.get('Origin');
        if(origin && origin!==url.origin)return json({error:'Origin not allowed'},403);
        const ip=request.headers.get('CF-Connecting-IP')||'local';
        const allowed=await env.CREATION_LIMIT.limit({key:`touch-studio-create:${ip}`});
        if(!allowed.success)return json({error:'Too many new projects. Please wait one minute.'},429);
        const id=crypto.randomUUID().replaceAll('-','');
        return env.PROJECTS.getByName(id).fetch(new Request('https://project/init',{method:'POST',body:JSON.stringify({id})}));
      }
      // /init is internal only: forwarding it would bypass the creation quota.
      const match=url.pathname.match(/^\/api\/projects\/([a-f0-9]{32})(\/(?:socket|assets\/[a-f0-9-]{36})|\/)?$/);
      if (match) {
        if (request.headers.get('Upgrade')==='websocket' && request.headers.get('Origin')!==url.origin) return json({error:'Origin not allowed'},403);
        const forwarded=new URL(request.url);forwarded.pathname=match[2]||'/';
        return env.PROJECTS.getByName(match[1]).fetch(new Request(forwarded,request));
      }
      if (url.pathname.startsWith('/api/')) return json({error:'Not found'},404);
      const response=await env.ASSETS.fetch(request);
      const headers=new Headers(response.headers);headers.set('Referrer-Policy','no-referrer');headers.set('X-Content-Type-Options','nosniff');
      return new Response(response.body,{status:response.status,headers});
    } catch(error) { return json({error:error.message || 'Request failed'},400); }
  }
};
export class MapProject extends DurableObject {
  constructor(ctx,env) {super(ctx,env);this.ctx=ctx;ctx.blockConcurrencyWhile(async()=>{
    const count=await ctx.storage.get('documentCount');
    if(count){const keys=Array.from({length:count},(_,i)=>`document:${i}`),chunks=await ctx.storage.get(keys);this.data=JSON.parse(keys.map(k=>chunks.get(k)).join(''));}
    else this.data=await ctx.storage.get('project');
  });}
  async persist(data) {
    const text=JSON.stringify(data),count=Math.ceil(text.length/16000),entries={documentCount:count};
    for(let i=0;i<count;i++)entries[`document:${i}`]=text.slice(i*16000,(i+1)*16000);
    await this.ctx.storage.put(entries);
  }
  broadcast(exclude) {
    const sockets=this.ctx.getWebSockets().filter(ws=>ws!==exclude&&ws.readyState===1);
    const peers=sockets.map(ws=>ws.deserializeAttachment()).filter(Boolean);
    const message=JSON.stringify({type:'state',...this.data,peers});
    for(const ws of sockets) {try{ws.send(message);}catch{}}
  }
  async fetch(request) {
    const url=new URL(request.url);
    if(url.pathname==='/init' && request.method==='POST') {
      if(this.data) return json({error:'Already exists'},409);
      const {id}=await request.json();this.data={id,revision:0,project:sampleProject(),updatedAt:Date.now()};
      await this.persist(this.data);return json(this.data,201);
    }
    if(!this.data) return json({error:'Project not found. Create a new project to begin.'},404);
    if(url.pathname==='/socket' && request.headers.get('Upgrade')==='websocket') {
      const pair=new WebSocketPair();this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({id:crypto.randomUUID(),name:(url.searchParams.get('name')||'Designer').slice(0,30)});
      this.broadcast();return new Response(null,{status:101,webSocket:pair[0]});
    }
    if(url.pathname==='/' && request.method==='GET') return json(this.data);
    const asset=url.pathname.match(/^\/assets\/([a-f0-9-]{36})$/);
    if(asset && request.method==='PUT') {
      const size=Number(request.headers.get('Content-Length'));
      if(size>MAX_ASSET) return json({error:'STL limit is 5 MB'},413);
      const buffer=await request.arrayBuffer();if(buffer.byteLength>MAX_ASSET)return json({error:'STL limit is 5 MB'},413);
      const previous=await this.ctx.storage.get(`asset:${asset[1]}:count`);
      if(previous) return json({error:'Asset already exists'},409);
      const count=await this.ctx.storage.get('assetCount')||0;
      if(count>=10) return json({error:'Up to 10 STL imports per project'},400);
      const chunks=Math.ceil(buffer.byteLength/64000);
      const entries={assetCount:count+1,[`asset:${asset[1]}:count`]:chunks};
      for(let i=0;i<chunks;i++)entries[`asset:${asset[1]}:${i}`]=buffer.slice(i*64000,(i+1)*64000);
      await this.ctx.storage.put(entries);return json({ok:true});
    }
    if(asset && request.method==='GET') {
      const n=await this.ctx.storage.get(`asset:${asset[1]}:count`);if(!n)return json({error:'STL not found'},404);
      const values=await this.ctx.storage.get(Array.from({length:n},(_,i)=>`asset:${asset[1]}:${i}`));
      return new Response(new Blob(Array.from({length:n},(_,i)=>values.get(`asset:${asset[1]}:${i}`))),{headers:{'Content-Type':'application/octet-stream','Cache-Control':'private, max-age=3600'}});
    }
    return json({error:'Not found'},404);
  }
  async webSocketMessage(ws,message) {
    try {
      if(typeof message!=='string' || message.length>64000)throw Error('Edit is too large.');
      const op=JSON.parse(message);
      if(op.type==='presence') {
        if(typeof op.name!=='string'||op.name.length>30)throw Error('Display name must be at most 30 characters.');
        ws.serializeAttachment({...ws.deserializeAttachment(),name:op.name.trim()||'Designer'});this.broadcast();return;
      }
      // Each field/object operation is serialized by the Durable Object; independent edits never replace the whole document.
      // Catch invalid edits inside the gate: a rejected gate resets the object
      // and disconnects every collaborator. Keep validation serialized with edits.
      const invalid=await this.ctx.blockConcurrencyWhile(async()=>{
        let project;
        try{project=validateProject(applyOperation(this.data.project,op));}catch(error){return error.message;}
        const next={...this.data,project,revision:this.data.revision+1,updatedAt:Date.now()};
        await this.persist(next);this.data=next;
      });
      if(invalid){ws.send(JSON.stringify({type:'error',message:invalid}));return;}
      this.broadcast();
    } catch(error) {ws.send(JSON.stringify({type:'error',message:error.message}));}
  }
  webSocketClose(ws,code,reason) {try{ws.close(code===1006?1000:code,reason);}catch{}this.broadcast(ws);}
  webSocketError(ws) {try{ws.close(1011,'Connection error');}catch{}this.broadcast(ws);}
}
