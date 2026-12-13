import test from 'node:test';
import assert from 'node:assert/strict';
import {places} from '../worker/places.js';

test('Hong Kong address search uses a bounded viewbox, not the unsupported hk country filter',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url.searchParams.get('q'),'Hong Kong Science Park');
    assert.equal(url.searchParams.get('countrycodes'),null);
    assert.equal(url.searchParams.get('bounded'),'1');
    assert.equal(url.searchParams.get('addressdetails'),'1');
    assert.equal(url.searchParams.get('limit'),'40');
    assert.equal(url.searchParams.get('viewbox'),'113.8,22.6,114.5,22.1');
    return Response.json([{display_name:'香港科學園 Hong Kong Science Park',lat:'22.4262461',lon:'114.2112753',address:{'ISO3166-2-lvl3':'CN-HK',country_code:'cn'}}]);
  });
  const request=new Request('https://studio.test/api/places?q=Hong%20Kong%20Science%20Park');
  const result=await places(request,new URL(request.url),{CREATION_LIMIT:{limit:async()=>({success:true})}});
  assert.equal(result.status,200);assert.deepEqual(await result.json(),[{name:'香港科學園 Hong Kong Science Park',lat:22.4262461,lon:114.2112753}]);
});
test('border searches exclude Shenzhen before taking five Hong Kong results',async t=>{
  const mainland={display_name:'沙头角, 深圳市',lat:'22.5572091',lon:'114.2181995',address:{'ISO3166-2-lvl4':'CN-GD',country_code:'cn'}};
  const local=Array.from({length:6},(_,i)=>({display_name:`沙頭角 ${i}`,lat:'22.5455302',lon:'114.2215839',address:{'ISO3166-2-lvl3':'CN-HK',country_code:'cn'}}));
  t.mock.method(globalThis,'fetch',async()=>Response.json([mainland,mainland,mainland,mainland,mainland,mainland,...local]));
  const request=new Request('https://studio.test/api/places?q=Sha%20Tau%20Kok');
  const response=await places(request,new URL(request.url),{CREATION_LIMIT:{limit:async()=>({success:true})}});
  const result=await response.json();assert.equal(result.length,5);assert.deepEqual(result.map(p=>p.name),local.slice(0,5).map(p=>p.display_name));
});
test('map imports use the app-friendly Overpass instance and preserve geometry',async t=>{
  const elements=[{type:'way',tags:{building:'yes'},geometry:[{lat:22.426,lon:114.211}]}];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://overpass.private.coffee/api/interpreter');assert.equal(options.method,'POST');
    const query=options.body.get('data');assert.match(query,/way\[building\]/);assert.match(query,/way\[highway\]/);assert.match(query,/out geom/);
    return Response.json({elements});
  });
  const request=new Request('https://studio.test/api/map-data?lat=22.4262461&lon=114.2112753');
  const response=await places(request,new URL(request.url),{CREATION_LIMIT:{limit:async()=>({success:true})}});
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{elements});
});
test('Overpass partial/error responses are not presented as a successful empty map',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({remark:'runtime error: Query timed out',elements:[]}));
  const request=new Request('https://studio.test/api/map-data?lat=22.4262461&lon=114.2112753');
  const response=await places(request,new URL(request.url),{CREATION_LIMIT:{limit:async()=>({success:true})}});
  assert.equal(response.status,502);assert.match((await response.json()).error,/incomplete/);
});
