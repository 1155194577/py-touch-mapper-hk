import { DurableObject } from 'cloudflare:workers';
import { sampleProject, validateProject, applyOperation } from '../src/model.js';
import { audioHTML, audioPayload } from './audio.js';
import { places } from './places.js';

const json = (body, status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
const MAX_ASSET=5*1024*1024;
export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    try {
      const audio=url.pathname.match(/^\/n\/([a-f0-9]{24})$/);
      if(audio&&request.method==='GET')return env.AUDIO_PAGES.getByName(audio[1]).fetch('https://audio/read');
      if(url.pathname.startsWith('/n/'))return new Response('Audio guide not found.',{status:404});
      if(['/api/places','/api/map-data'].includes(url.pathname)&&request.method==='GET')return places(request,url,env);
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
    // Backfill once while requests and WebSocket edits are still gated. An
    // awaited fetch-time migration can otherwise restore an older document.
    if(this.data&&!this.data.audioPages){this.data=await this.syncAudio(this.data);await this.persist(this.data);}
  });}
  async persist(data) {
    const text=JSON.stringify(data),count=Math.ceil(text.length/16000),entries={documentCount:count};
    for(let i=0;i<count;i++)entries[`document:${i}`]=text.slice(i*16000,(i+1)*16000);
    await this.ctx.storage.put(entries);
  }
  async syncAudio(data) {
    const previous=data.audioPages||{},audioPages={};
    for(const spot of data.project.objects.filter(o=>o.kind==='nfc')) {
      const token=previous[spot.id]||crypto.randomUUID().replaceAll('-','').slice(0,24);
      audioPages[spot.id]=token;
      const old=this.data?.project.objects.find(o=>o.id===spot.id);
      if(!previous[spot.id]||!old||old.name!==spot.name||old.description!==spot.description||old.descriptionEn!==spot.descriptionEn||this.data.project.title!==data.project.title)
        await this.env.AUDIO_PAGES.getByName(token).fetch(new Request('https://audio/write',{method:'PUT',body:JSON.stringify(audioPayload(data.project,spot))}));
    }
    for(const [id,token] of Object.entries(previous))if(!audioPages[id])await this.env.AUDIO_PAGES.getByName(token).fetch(new Request('https://audio/write',{method:'DELETE'}));
    return {...data,audioPages};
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
      const {id}=await request.json();this.data=await this.syncAudio({id,revision:0,project:sampleProject(),updatedAt:Date.now()});
      await this.persist(this.data);return json(this.data,201);
    }
    if(!this.data) return json({error:'Project not found. Create a new project to begin.'},404);
    if(url.pathname==='/socket' && request.headers.get('Upgrade')==='websocket') {
      const pair=new WebSocketPair();this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({id:crypto.randomUUID(),name:(url.searchParams.get('name')||'Designer').slice(0,30)});
      this.broadcast();return new Response(null,{status:101,webSocket:pair[0]});
    }
    if(url.pathname==='/' && request.method==='GET') {
      return json(this.data);
    }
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
      const mime=['image/png','image/jpeg'].includes(request.headers.get('Content-Type'))?request.headers.get('Content-Type'):'application/octet-stream';
      const entries={assetCount:count+1,[`asset:${asset[1]}:count`]:chunks,[`asset:${asset[1]}:mime`]:mime};
      for(let i=0;i<chunks;i++)entries[`asset:${asset[1]}:${i}`]=buffer.slice(i*64000,(i+1)*64000);
      await this.ctx.storage.put(entries);return json({ok:true});
    }
    if(asset && request.method==='GET') {
      const n=await this.ctx.storage.get(`asset:${asset[1]}:count`);if(!n)return json({error:'STL not found'},404);
      const values=await this.ctx.storage.get(Array.from({length:n},(_,i)=>`asset:${asset[1]}:${i}`));
      const mime=await this.ctx.storage.get(`asset:${asset[1]}:mime`)||'application/octet-stream';
      return new Response(new Blob(Array.from({length:n},(_,i)=>values.get(`asset:${asset[1]}:${i}`))),{headers:{'Content-Type':mime,'X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=3600'}});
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
        const next=await this.syncAudio({...this.data,project,revision:this.data.revision+1,updatedAt:Date.now()});
        await this.persist(next);this.data=next;
      });
      if(invalid){ws.send(JSON.stringify({type:'error',message:invalid}));return;}
      this.broadcast();
    } catch(error) {ws.send(JSON.stringify({type:'error',message:error.message}));}
  }
  webSocketClose(ws,code,reason) {try{ws.close(code===1006?1000:code,reason);}catch{}this.broadcast(ws);}
  webSocketError(ws) {try{ws.close(1011,'Connection error');}catch{}this.broadcast(ws);}
}
export class AudioPage extends DurableObject {
  async fetch(request) {
    if(request.method==='PUT'){await this.ctx.storage.put('audio',await request.json());return json({ok:true});}
    if(request.method==='DELETE'){await this.ctx.storage.delete('audio');return json({ok:true});}
    const data=await this.ctx.storage.get('audio');
    if(!data)return new Response('Audio guide not found. This spot may have been removed.',{status:404,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
    return new Response(audioHTML(data),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"}});
  }
}
