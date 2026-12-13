const headers={'User-Agent':'TouchMapperStudio/1.0 (https://github.com/1155194577/py-touch-mapper-hk)','Accept':'application/json'};
export async function places(request,url,env) {
  const limited=await env.CREATION_LIMIT.limit({key:`places:${request.headers.get('CF-Connecting-IP')||'local'}`});
  if(!limited.success)return Response.json({error:'Please wait a minute before searching again.'},{status:429});
  try {
    if(url.pathname==='/api/places') {
      const query=(url.searchParams.get('q')||'').trim();if(query.length<2||query.length>200)throw Error('Enter an address or place name.');
      const upstream=new URL('https://nominatim.openstreetmap.org/search');
      // Nominatim indexes Hong Kong places under China; countrycodes=hk
      // incorrectly returns no matches. Use the viewbox as a coarse bound,
      // then retain only results whose administrative address is Hong Kong.
      upstream.search=new URLSearchParams({q:query,format:'jsonv2',limit:'40',addressdetails:'1',viewbox:'113.8,22.6,114.5,22.1',bounded:'1','accept-language':'zh-HK,en'});
      const r=await fetch(upstream,{headers,signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error('Address search is busy. Try again or upload a floor plan.');
      const data=await r.json();
      const hongKong=data.filter(p=>p.address?.country_code==='hk'||Object.entries(p.address||{}).some(([key,value])=>/^ISO3166-2-lvl\d+$/.test(key)&&value==='CN-HK'));
      return Response.json(hongKong.slice(0,5).map(p=>({name:p.display_name,lat:Number(p.lat),lon:Number(p.lon)})));
    }
    const lat=Number(url.searchParams.get('lat')),lon=Number(url.searchParams.get('lon'));
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<22.1||lat>22.6||lon<113.8||lon>114.5)throw Error('Choose a location in Hong Kong.');
    const dy=120/111320,dx=150/(111320*Math.cos(lat*Math.PI/180));
    const bbox=[lat-dy,lon-dx,lat+dy,lon+dx].join(',');
    const query=`[out:json][timeout:12];(way[building](${bbox});way[highway](${bbox}););out geom;`;
    // This public instance permits interactive apps; the FOSSGIS default
    // discourages them and can queue even small imports beyond our timeout.
    try {
      const r=await fetch('https://overpass.private.coffee/api/interpreter',{method:'POST',headers:{...headers,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({data:query}),signal:AbortSignal.timeout(8000)});
      if(!r.ok||!r.headers.get('Content-Type')?.includes('application/json'))throw Error('Overpass unavailable');
      const data=await r.json();
      if(data.remark||!Array.isArray(data.elements))throw Error('Overpass incomplete');
      return Response.json({elements:data.elements});
    } catch {
      // OSM map is a best-effort backup: it selects ways through nodes inside
      // the box, so long crossing segments without a node inside can be absent.
      const bounds=[lon-dx,lat-dy,lon+dx,lat+dy].map(n=>n.toFixed(6)).join(',');
      const r=await fetch(`https://www.openstreetmap.org/api/0.6/map.json?bbox=${bounds}`,{headers,signal:AbortSignal.timeout(12000)});
      if(!r.ok)throw Error('Map data is busy. Try again or use a floor plan.');
      const data=await r.json();
      if(!Array.isArray(data.elements))throw Error('Map data is incomplete. Try again or use a floor plan.');
      const nodes=new Map(data.elements.filter(e=>e.type==='node').map(n=>[n.id,{lat:n.lat,lon:n.lon}]));
      const elements=data.elements.filter(e=>e.type==='way'&&(e.tags?.building||e.tags?.highway)&&e.nodes?.every(id=>nodes.has(id))).map(way=>({...way,geometry:way.nodes.map(id=>nodes.get(id))}));
      return Response.json({elements,warning:'Backup map: some paths crossing this area may be missing. Check against your floor plan and trace any missing paths before printing.'});
    }
  } catch(e){return Response.json({error:e.name==='TimeoutError'?'Map service timed out. Try again or upload a floor plan.':e.message},{status:502});}
}
