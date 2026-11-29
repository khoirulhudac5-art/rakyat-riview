import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createGoogleMapsResolver,googleMapsURL,publicIPv4,explicitReview} from '../lib/google-maps-resolver.mjs';
import handler from '../api/convert-review.js';
const short='https://maps.app.goo.gl/SyntheticFixture';
const id='ChISyntheticResolverFixture';
const review='https://search.google.com/local/writereview?placeid='+id;
function fixture(responses,{addresses=[{address:'142.250.1.1',family:4}],lookupError,requestError,timeout=1000}={}){
  const calls=[],lookups=[];
  const resolve=createGoogleMapsResolver({timeout,lookup:async(host,options)=>{
    lookups.push(host);assert.deepEqual(options,{all:true,family:4});if(lookupError)throw lookupError;return addresses;
  },request:(url,options,callback)=>{
    calls.push(url.href);assert.equal(options.agent,false);assert.equal(options.method,'GET');assert.ok(options.signal);
    assert.deepEqual(Object.keys(options.headers).sort(),['Accept','User-Agent']);
    options.lookup(url.hostname,{all:true},(e,a)=>{assert.equal(e,null);assert.deepEqual(a,[{address:addresses[0].address,family:4}]);});
    const req=new EventEmitter();req.end=()=>queueMicrotask(()=>{
      if(requestError)return req.emit('error',requestError);
      const data=responses.shift();assert.ok(data,'Unexpected outgoing request');
      callback({statusCode:data.status,headers:{location:data.location},destroy(){}});
    });return req;
  }});
  return {resolve,calls,lookups};
}
test('strict Google HTTPS host and path allowlist rejects SSRF URL variants',()=>{
  for(const u of ['http://maps.app.goo.gl/id','https://maps.app.goo.gl.evil.test/id','https://www.google.com@127.0.0.1/maps','https://www.google.com:444/maps','https://www.google.com/url?q=https://evil.test','https://www.google.com/maps/../../url','https://productmate.com/api','https://169.254.169.254/','https://maps.app.goo.gl/a/b','https://goo.gl/other/id','https://maps.google.com/other'])assert.equal(googleMapsURL(u),null,u);
});
test('short link expands to explicit primary Place ID, canonical only',async()=>{
  const f=fixture([{status:302,location:'https://www.google.com/maps/place/Test/data=!4m2!3m1!1s'+id+'!18m1!1e1'}]);
  assert.deepEqual(await f.resolve(short),{review_url:review,verification:'not_verified'});assert.deepEqual(f.calls,[short]);
});
test('Google explicit query_place_id is supported',async()=>{
  const f=fixture([{status:302,location:'https://www.google.com/maps/search/?api=1&query=Test&query_place_id='+id}]);assert.equal((await f.resolve(short)).review_url,review);
});
test('short-link query does not manufacture an identity',async()=>{
  const f=fixture([{status:200}]);await assert.rejects(f.resolve(short+'?place_id='+id),{code:'MAPS_REVIEW_LINK_REQUIRED'});assert.equal(f.calls.length,1);
});
test('hex CID and location HTML never become invented Place IDs',async()=>{
  const f=fixture([{status:302,location:'https://www.google.com/maps/place/Test/data=!1s0x2dd65d652c9ae251:0x4c8d5e27a3dda9a7'},{status:200}]);
  await assert.rejects(f.resolve(short),{code:'MAPS_REVIEW_LINK_REQUIRED'});assert.equal(f.calls.length,2);
});
for(const destination of ['http://www.google.com/maps','https://productmate.com/api','https://127.0.0.1/maps','https://www.google.com/url?q=bad','https://consent.google.com/m','https://www.google.com.evil.test/maps'])test('blocked redirect: '+destination,async()=>{
  const f=fixture([{status:302,location:destination}]);await assert.rejects(f.resolve(short),{code:'MAPS_EGRESS_BLOCKED'});assert.equal(f.calls.length,1);assert.equal(f.lookups.length,1);
});
test('relative Google Maps redirect is validated at every hop',async()=>{
  const f=fixture([{status:302,location:'https://www.google.com/maps/place/test'},{status:302,location:'/maps/search/?query_place_id='+id}]);assert.equal((await f.resolve(short)).review_url,review);assert.equal(f.calls.length,2);
});
for(const ip of ['127.0.0.1','10.0.0.1','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1','0.0.0.0','224.0.0.1','::1','::ffff:127.0.0.1'])test('DNS private/non-IPv4 blocked: '+ip,async()=>{
  assert.equal(publicIPv4(ip),false);const f=fixture([],{addresses:[{address:ip,family:4}]});await assert.rejects(f.resolve(short),{code:'MAPS_EGRESS_BLOCKED'});assert.equal(f.calls.length,0);
});
test('mixed public/private DNS result blocked before connection',async()=>{
  const f=fixture([],{addresses:[{address:'142.250.1.1',family:4},{address:'127.0.0.1',family:4}]});await assert.rejects(f.resolve(short),{code:'MAPS_EGRESS_BLOCKED'});assert.equal(f.calls.length,0);
});
test('redirect loop bounded',async()=>{
  const f=fixture([{status:302,location:short}]);await assert.rejects(f.resolve(short),{code:'MAPS_REDIRECT_LIMIT'});assert.equal(f.calls.length,1);
});
test('long redirect chain bounded',async()=>{
  const f=fixture(Array.from({length:5},(_,i)=>({status:302,location:'https://maps.app.goo.gl/Hop'+i})));await assert.rejects(f.resolve(short),{code:'MAPS_REDIRECT_LIMIT'});assert.equal(f.calls.length,5);
});
test('network errors fail safely without fallback',async()=>{
  const f=fixture([],{requestError:Object.assign(Error('Synthetic reset'),{code:'ECONNRESET'})});await assert.rejects(f.resolve(short),{code:'MAPS_NETWORK_ERROR'});assert.equal(f.calls.length,1);
});
test('total deadline includes stalled DNS',async()=>{
  const keepAlive=setTimeout(()=>{},1000);
  try{await assert.rejects(createGoogleMapsResolver({timeout:20,lookup:()=>new Promise(()=>{})})(short),{code:'MAPS_TIMEOUT'});}finally{clearTimeout(keepAlive);}
});
test('Google HTTP error fails safely',async()=>{
  const f=fixture([{status:429}]);await assert.rejects(f.resolve(short),{code:'MAPS_GOOGLE_UNAVAILABLE'});
});
test('conflicting primary IDs rejected rather than selecting related location',()=>{
  assert.throws(()=>explicitReview(new URL('https://www.google.com/maps/?query_place_id='+id+'&place_id=ChIOtherFixture')),{code:'MAPS_IDENTITY_CONFLICT'});
});
test('staging handler preserves canonical, supports explicit Google ID, blocks invalid path, no third-party fetch',async()=>{
  const env={...process.env},fetch=globalThis.fetch;let attempts=0;
  globalThis.fetch=async()=>{attempts++;throw Error('Unexpected third-party transport');};
  const run=async(method,maps_url)=>{const res={code:200,setHeader(){},status(n){this.code=n;return this;},json(data){this.data=data;return this;}};await handler({method,body:{maps_url}},res);return res;};
  try{for(const flag of ['1','']){
    process.env.RR_V2_STAGING=flag;process.env.SUPABASE_URL='https://tzjymntivwzxdhrxveoq.supabase.co';
    const direct=await run('POST',review);assert.equal(direct.code,200);assert.equal(direct.data.review_url,review);
    const explicit=await run('POST','https://www.google.com/maps/?query_place_id='+id);assert.equal(explicit.code,200);assert.equal(explicit.data.review_url,review);
    assert.equal((await run('POST','https://www.google.com/mapsEvil')).data.code,'INVALID_MAPS_URL');
  }assert.equal((await run('GET',review)).code,405);assert.equal((await run('POST','https://evil.test')).code,400);assert.equal(attempts,0);
  }finally{globalThis.fetch=fetch;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});
