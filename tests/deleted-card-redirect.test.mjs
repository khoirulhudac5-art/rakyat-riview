import test from 'node:test';import assert from 'node:assert/strict';import handler from '../api/card-redirect.js';
test('deleted/missing V2 codes terminate; resolver failure cannot enter legacy/activation fallback',async()=>{
 const saved={...process.env},native=globalThis.fetch;let state='deleted',calls=0;
 Object.assign(process.env,{RR_V2_STAGING:'1',SUPABASE_URL:'https://tzjymntivwzxdhrxveoq.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture_only',SUPABASE_SECRET_KEY:'sb_secret_fixture_only',SUPABASE_SERVICE_ROLE_KEY:'',BUYER_APP_ORIGIN:'https://rakyat-riview-unit-rakprem.vercel.app',BUYER_INTEGRATION_ENABLED:'true',BUYER_USERNAME_ENABLED:'true'});
 globalThis.fetch=async url=>{calls++;assert.equal(new URL(url).origin,process.env.SUPABASE_URL);if(state==='error')throw Error('network unavailable');return new Response(JSON.stringify({status:state}),{headers:{'content-type':'application/json'}});};
 try{for(const [status,expected] of [['deleted',410],['not_found',404],['error',503]]){state=status;calls=0;const headers={};let response;await handler({method:'GET',query:{code:'RETIRED01'},headers:{},socket:{remoteAddress:'127.0.0.1'}},{setHeader:(k,v)=>headers[k]=v,status(n){this.code=n;return this;},json(body){response={status:this.code,body};},end(){response={status:this.code};}});assert.equal(response.status,expected);assert.equal(headers.Location,undefined);assert.equal(calls,1);}}
 finally{globalThis.fetch=native;for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);}
});
