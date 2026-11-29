import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createProductionAdmin} from '../lib/admin-production.mjs';
import {guard,isAllowedUsernameSource,cookies} from '../lib/buyer-service.mjs';
import {usernameCookie} from '../lib/buyer-username.mjs';

const origins=['https://rakyat.reviews','https://rakyat-riview.vercel.app'];
const response=()=>({headers:{},code:200,setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(v){this.data=v;return this;}});
const headers=origin=>({host:new URL(origin).host,origin,'sec-fetch-site':'same-origin','content-type':'application/json','x-admin-request':'1','x-buyer-request':'1'});

test('official domains preserve Admin login/session/logout and CSRF boundaries without upstream calls',async()=>{
 const saved={...process.env};
 try{
  delete process.env.RR_V2_STAGING;
  Object.assign(process.env,{ADMIN_V2_PRODUCTION_ENABLED:'true',ADMIN_V2_READ_CONTRACT_READY:'true',ADMIN_V2_ORIGIN:origins[1],ADMIN_V2_PASSWORD:randomBytes(24).toString('hex'),ADMIN_V2_SESSION_SECRET:randomBytes(40).toString('hex'),SUPABASE_URL:'https://svuagnobufhfpgzmsyxx.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_'+randomBytes(24).toString('hex')});
  const handler=createProductionAdmin({readPage:()=>{throw Error('Unexpected database call');},invokeRpc:()=>{throw Error('Unexpected database call');}});
  const call=async(method,h,action,body={})=>{const res=response();await handler({method,headers:h,query:{action},body:{action,...body}},res);return res;};
  for(const origin of origins){
   const h=headers(origin),login=await call('POST',h,'login',{password:process.env.ADMIN_V2_PASSWORD});assert.equal(login.code,200);
   const cookie=login.headers['Set-Cookie'];assert.match(cookie,/HttpOnly; Secure; SameSite=Strict/);assert.doesNotMatch(cookie,/Domain=/);
   assert.equal((await call('GET',{...h,cookie:cookie.split(';')[0]},'session')).code,200);
   assert.equal((await call('GET',h,'cards')).code,401);
   assert.equal((await call('GET',{...h,cookie:'__Host-rr_admin_v2=forged'},'cards')).code,401);
   const logout=await call('POST',h,'logout');assert.equal(logout.code,200);assert.match(logout.headers['Set-Cookie'],/Max-Age=0/);
   for(const override of [{origin:'https://foreign.invalid'},{origin:origins.find(o=>o!==origin)},{'x-admin-request':''},{'content-type':'text/plain'},{'sec-fetch-site':'cross-site'},{origin:'',referer:''}]){
    for(const action of ['login','logout','reset','archive','delete'])assert.equal((await call('POST',{...h,...override},action)).code,403);
   }
   assert.equal((await call('POST',{...h,origin:undefined,referer:origin+'/admin-v2'},'login',{password:process.env.ADMIN_V2_PASSWORD})).code,200);
  }
 }finally{for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);}
});

test('buyer official sources retain CSRF, host matching, staging isolation and cookie scope',()=>{
 const saved=process.env.RR_V2_STAGING;delete process.env.RR_V2_STAGING;
 const cfg={origin:origins[1],local:false};
 try{
  for(const origin of origins){
   const h=headers(origin);assert.doesNotThrow(()=>guard({method:'POST',headers:h},cfg));assert.equal(isAllowedUsernameSource({headers:h},cfg),true);
   assert.equal(isAllowedUsernameSource({headers:{...h,origin:undefined,referer:origin+'/dashboard'}},cfg),true);
   assert.equal(isAllowedUsernameSource({headers:{...h,host:'foreign.invalid'}},cfg),false);
   for(const override of [{origin:'https://foreign.invalid'},{'x-buyer-request':''},{'content-type':'text/plain'},{'sec-fetch-site':'cross-site'}])assert.throws(()=>guard({method:'POST',headers:{...h,...override}},cfg),{status:403});
  }
  for(const cookie of [...cookies(null,cfg),usernameCookie(null,cfg)]){assert.match(cookie,/__Host-/);assert.match(cookie,/HttpOnly/);assert.match(cookie,/Secure/);assert.match(cookie,/SameSite=Lax/);assert.match(cookie,/Max-Age=0/);assert.doesNotMatch(cookie,/Domain=/);}
  process.env.RR_V2_STAGING='1';assert.throws(()=>guard({method:'POST',headers:headers(origins[0])},cfg),{status:403});assert.equal(isAllowedUsernameSource({headers:headers(origins[0])},cfg),false);
 }finally{if(saved===undefined)delete process.env.RR_V2_STAGING;else process.env.RR_V2_STAGING=saved;}
});
