import test from 'node:test';
import assert from 'node:assert/strict';
import {createReviewConverter} from '../api/convert-review.js';
const input='https://goo.gl/maps/Example',review='https://search.google.com/local/writereview?placeid=ChIConverterFixture';
async function run(options,maps_url=input){
 const res={statusCode:200,setHeader(){},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;}};
 await createReviewConverter(options)({method:'POST',body:{maps_url}},res);return res;
}
test('primary success does not call fallback',async()=>{
 const r=await run({primary:async()=>({review_url:review}),fallback:async()=>{throw Error('Unexpected fallback');}});
 assert.equal(r.body.review_url,review);
});
for(const code of ['MAPS_TIMEOUT','MAPS_NETWORK_ERROR','MAPS_REVIEW_LINK_REQUIRED'])test('automatic fallback after '+code,async()=>{
 let calls=0;const r=await run({primary:async()=>{throw Object.assign(Error('primary failed'),{code});},fallback:async value=>{calls++;assert.equal(value,input);return {review_url:review};}});
 assert.equal(r.statusCode,200);assert.equal(calls,1);assert.equal(r.body.review_url,review);
});
test('blocked egress never bypassed by fallback',async()=>{
 let calls=0;const r=await run({primary:async()=>{throw Object.assign(Error('blocked'),{code:'MAPS_EGRESS_BLOCKED'});},fallback:async()=>{calls++;}});
 assert.equal(r.statusCode,503);assert.equal(calls,0);
});
test('invalid input does not call transports',async()=>{
 const bad=async()=>{throw Error('Unexpected transport');};const r=await run({primary:bad,fallback:bad},'https://127.0.0.1/maps');assert.equal(r.statusCode,400);
});
test('invalid fallback output is not returned as usable',async()=>{
 const r=await run({primary:async()=>{throw Error('network');},fallback:async()=>({review_url:'https://evil.test'})});assert.equal(r.statusCode,503);assert.equal(r.body.code,'MAPS_RESOLVER_INVALID_RESULT');
});
test('both transports failing returns explicit error',async()=>{
 const r=await run({primary:async()=>{throw Error('network');},fallback:async()=>{throw Object.assign(Error('timeout'),{code:'MAPS_TIMEOUT'});}});assert.equal(r.statusCode,504);
});
