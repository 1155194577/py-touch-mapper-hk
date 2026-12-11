import test from 'node:test';
import assert from 'node:assert/strict';
import {places} from '../worker/places.js';

test('Hong Kong address search uses a bounded viewbox, not the unsupported hk country filter',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url.searchParams.get('q'),'Hong Kong Science Park');
    assert.equal(url.searchParams.get('countrycodes'),null);
    assert.equal(url.searchParams.get('bounded'),'1');
    assert.equal(url.searchParams.get('viewbox'),'113.8,22.6,114.5,22.1');
    return Response.json([{display_name:'香港科學園 Hong Kong Science Park',lat:'22.4262461',lon:'114.2112753'}]);
  });
  const request=new Request('https://studio.test/api/places?q=Hong%20Kong%20Science%20Park');
  const result=await places(request,new URL(request.url),{CREATION_LIMIT:{limit:async()=>({success:true})}});
  assert.equal(result.status,200);assert.deepEqual(await result.json(),[{name:'香港科學園 Hong Kong Science Park',lat:22.4262461,lon:114.2112753}]);
});
