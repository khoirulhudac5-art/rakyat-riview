import test from 'node:test';import assert from 'node:assert/strict';import path from 'node:path';import {pathToFileURL} from 'node:url';
const artifact=process.env.RR_BUYER_STATUS_ARTIFACT_ROOT;
const {default:handler}=await import(artifact?pathToFileURL(path.resolve(artifact,'.vercel/output/functions/_functions/buyer.func/api/buyer-status.js')).href:'../api/buyer-status.js');
async function run(staging,responder){
 const saved={...process.env},fetch=globalThis.fetch,calls=[];
 try{
  for(const k of Object.keys(process.env))if(/^(SUPABASE_|RR_|BUYER_|VERCEL)/.test(k))delete process.env[k];
  Object.assign(process.env,{RR_V2_STAGING:staging?'1':'0',SUPABASE_URL:'https://tzjymntivwzxdhrxveoq.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_mock',BUYER_INTEGRATION_ENABLED:'true',BUYER_FIRST_CLAIM_ENABLED:'true',BUYER_APP_ORIGIN:'https://rakyat-riview-status-rakprem.vercel.app'});
  globalThis.fetch=async(url,options)=>{const u=new URL(url);assert.equal(u.origin,process.env.SUPABASE_URL);calls.push(u.pathname);return responder(u,options,calls);};
  const res={code:200,setHeader(){},status(n){this.code=n;return this;},json(data){this.data=data;return this;}};
  await handler({method:'GET',query:{card:'001'},headers:{}},res);return{...res,calls};
 }finally{globalThis.fetch=fetch;for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);}
}
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
test('V2 missing card returns 404 without legacy requests',async()=>{
 const r=await run(true,()=>response(null));assert.equal(r.code,404);assert.equal(r.data.error,'Kartu tidak ditemukan');assert.deepEqual(r.calls,['/rest/v1/rpc/buyer_v2_public_card_status']);
});
test('V2 valid card returns the unchanged public status',async()=>{
 const status={code:'001',activation_state:'inactive',claim_allowed:true,claim_mode:'google_first_claim'};const r=await run(true,()=>response(status));assert.equal(r.code,200);assert.deepEqual(r.data,status);assert.equal(r.calls.length,1);
});
for(const [name,status,body,expected]of [['server failure',500,{},503],['missing RPC',404,{code:'PGRST202'},503],['permission denied',403,{message:'Permission denied'},401],['rate limit',429,{},429]])test('V2 '+name+' retains upstream error without legacy fallback',async()=>{
 const r=await run(true,()=>response(body,status));assert.equal(r.code,expected);assert.equal(r.calls.length,1);assert.notEqual(r.data.error,'Kartu tidak ditemukan');
});
test('V2 transport failure remains 502 without fallback',async()=>{
 const r=await run(true,()=>{throw Error('Mock network failure');});assert.equal(r.code,502);assert.equal(r.calls.length,1);
});
test('V2 malformed/mismatched response fails closed without fallback',async()=>{
 for(const data of [false,{},[],{code:'OTHER'}]){const r=await run(true,()=>response(data));assert.equal(r.code,502);assert.equal(r.calls.length,1);}
});
test('legacy environment retains optional V2 probe and legacy status RPC',async()=>{
 const result={code:'001',activation_state:'inactive'};const r=await run(false,(u,o,c)=>c.length===1?response({code:'PGRST202'},404):response(result));assert.equal(r.code,200);assert.deepEqual(r.data,result);assert.deepEqual(r.calls,['/rest/v1/rpc/buyer_v2_public_card_status','/rest/v1/rpc/buyer_public_card_status']);
});
test('legacy environment retains card_public fallback and missing-card response',async()=>{
 for(const rows of [[{card_code:'001',review_url:'https://search.google.com/local/writereview?placeid=ChIMock'}],[]]){const r=await run(false,(u,o,c)=>response(c.length<3?null:rows));assert.equal(r.code,rows.length?200:404);assert.deepEqual(r.calls,['/rest/v1/rpc/buyer_v2_public_card_status','/rest/v1/rpc/buyer_public_card_status','/rest/v1/card_public']);}
});
