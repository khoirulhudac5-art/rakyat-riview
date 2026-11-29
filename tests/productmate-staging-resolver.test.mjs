import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter} from 'node:events';
import {createProductmateResolver} from '../lib/productmate-maps-resolver.mjs';
const short='https://maps.app.goo.gl/SyntheticFixture',id='ChISyntheticProductmateFixture',review='https://search.google.com/local/writereview?placeid='+id;
function fixture({status=200,type='application/json',data={place_id:id,review_url:review},raw,addresses=[{address:'104.21.1.1',family:4}],requestError,maxBytes}={}){
  const calls=[];const resolve=createProductmateResolver({maxBytes,lookup:async(host,opts)=>{
    assert.equal(host,'productmate.com');assert.deepEqual(opts,{all:true,family:4});return addresses;
  },request:(url,opts,callback)=>{
    assert.equal(url.href,'https://productmate.com/api/v1/google-review-link');assert.equal(opts.method,'POST');assert.equal(opts.agent,false);assert.ok(opts.signal);
    assert.deepEqual(Object.keys(opts.headers).sort(),['Accept','Content-Length','Content-Type']);
    opts.lookup(url.hostname,{all:true},(err,items)=>{assert.equal(err,null);assert.deepEqual(items,[{address:addresses[0].address,family:4}]);});
    const req=new EventEmitter();req.end=body=>queueMicrotask(()=>{
      calls.push(JSON.parse(body));if(requestError)return req.emit('error',requestError);
      const res=new EventEmitter();res.statusCode=status;res.headers={'content-type':type,location:'https://evil.test/'};res.destroy=()=>{};callback(res);
      if(status===200&&type.startsWith('application/json')){res.emit('data',Buffer.from(raw??JSON.stringify(data)));res.emit('end');}
    });return req;
  }});return {resolve,calls};
}
test('fixed Productmate endpoint receives only Maps URL; response is canonical and unverified',async()=>{
  const f=fixture({data:{place_id:id,review_url:review,verification:'verified',extra:'discard'}});
  assert.deepEqual(await f.resolve(short),{place_id:id,review_url:review,verification:'not_verified'});assert.deepEqual(f.calls,[{maps_url:short}]);
});
test('canonical bypasses external network',async()=>{const f=fixture();assert.equal((await f.resolve(review)).review_url,review);assert.equal(f.calls.length,0);});
test('invalid input cannot become SSRF through resolver',async()=>{const f=fixture();for(const u of ['https://evil.test/','http://maps.app.goo.gl/test','https://www.google.com/url?q=bad','https://www.google.com:444/maps','https://127.0.0.1/'])await assert.rejects(f.resolve(u),{code:'MAPS_EGRESS_BLOCKED'});assert.equal(f.calls.length,0);});
test('private or mixed DNS blocked before transport',async()=>{const f=fixture({addresses:[{address:'104.21.1.1',family:4},{address:'169.254.169.254',family:4}]});await assert.rejects(f.resolve(short),{code:'MAPS_EGRESS_BLOCKED'});assert.equal(f.calls.length,0);});
for(const status of [301,302,307,308,401,403,500])test('HTTP '+status+' rejected without following redirects',async()=>{const f=fixture({status});await assert.rejects(f.resolve(short),{code:'MAPS_RESOLVER_UNAVAILABLE'});assert.equal(f.calls.length,1);});
test('rate limiting fails clearly',async()=>{await assert.rejects(fixture({status:429}).resolve(short),{code:'MAPS_RESOLVER_RATE_LIMIT'});});
for(const data of [{place_id:id,review_url:'https://www.google.com/maps/place/test'},{place_id:'ChIDifferentFixture',review_url:review},{review_url:review},{place_id:id,review_url:'https://evil.test/'+id},null])test('invalid/mismatched review output rejected: '+JSON.stringify(data),async()=>{await assert.rejects(fixture({data}).resolve(short),{code:'MAPS_RESOLVER_INVALID_RESULT'});});
test('non-JSON content rejected',async()=>{await assert.rejects(fixture({type:'text/html'}).resolve(short),{code:'MAPS_RESOLVER_BAD_RESPONSE'});});
test('malformed JSON rejected',async()=>{await assert.rejects(fixture({raw:'<html>'}).resolve(short),{code:'MAPS_RESOLVER_BAD_RESPONSE'});});
test('oversized response rejected',async()=>{await assert.rejects(fixture({maxBytes:10}).resolve(short),{code:'MAPS_RESOLVER_BAD_RESPONSE'});});
test('network failure does not fall back to arbitrary transport',async()=>{const f=fixture({requestError:Error('synthetic network failure')});await assert.rejects(f.resolve(short),{code:'MAPS_NETWORK_ERROR'});assert.equal(f.calls.length,1);});
test('total timeout bounds stalled DNS',async()=>{const timer=setTimeout(()=>{},1000);try{await assert.rejects(createProductmateResolver({timeout:20,lookup:()=>new Promise(()=>{})})(short),{code:'MAPS_TIMEOUT'});}finally{clearTimeout(timer);}});
