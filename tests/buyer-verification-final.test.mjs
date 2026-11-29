import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import buyer from '../api/buyer.js';
import authOnly, {authOnlyConfig} from '../lib/preview-auth-only.mjs';
import {environment, host, email, subject, token as authToken} from './auth-only-fixtures.mjs';

const origin='https://buyer.example', stage='abcdefghijklmnopqrst';
const confirmed={id:'synthetic-user',email:'test@example.test',email_confirmed_at:'2026-01-01',user_metadata:{pending_activation:{card_code:'SYNTHETIC'}}};
function run(handler, action, body={}, cookie='', method='POST', base=origin) {
 const req={method,query:{action},body:{action,...body},headers:{host:host,origin:base,'content-type':'application/json','x-buyer-request':'1','x-auth-test-request':'1',cookie}};
 if(handler===authOnly)req.body=body;
 const res={code:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(d){this.data=d;return this;}};
 return handler(req,res).then(()=>res);
}
const jar=r=>[].concat(r.headers['Set-Cookie']||[]).filter(x=>!x.includes('Max-Age=0')).map(x=>x.split(';')[0]).join('; ');
async function isolated(fn){const env={...process.env},fetch=globalThis.fetch;try{for(const k of Object.keys(process.env))if(/^(SUPABASE_|BUYER_|RR_|VERCEL_)/.test(k))delete process.env[k];await fn();}finally{globalThis.fetch=fetch;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}}
function setup(){Object.assign(process.env,{BUYER_INTEGRATION_ENABLED:'true',BUYER_APP_ORIGIN:origin,SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'});}

test('PKCE signup challenge, verified exchange, cookie persistence and refresh rotation (mock Auth)',()=>isolated(async()=>{
 setup();const calls=[];
 globalThis.fetch=async(url,o)=>{assert.ok(url.startsWith('https://fixture.supabase.co/auth/v1/'));assert.equal(o.redirect,'error');assert.equal(o.headers.apikey,'sb_publishable_fixture');const body=o.body?JSON.parse(o.body):null;calls.push({url,body});return {ok:true,json:async()=>url.includes('/signup?')?{user:{id:'pending'}}:url.endsWith('/user')?confirmed:{access_token:url.includes('grant_type=refresh_token')?'rotated-access':'fixture-access',refresh_token:url.includes('grant_type=refresh_token')?'rotated-refresh':'fixture-refresh',expires_in:3600,user:confirmed}};};
 const signup=await run(buyer,'signup',{email:confirmed.email,password:'synthetic-pass',auth_flow:'pkce'});assert.equal(signup.code,200);
 const flow=jar(signup),verifier=flow.split('=')[1];assert.match(flow,/__Host-rr_buyer_pkce=/);assert.equal(calls[0].body.code_challenge,createHash('sha256').update(verifier).digest('base64url'));assert.equal(calls[0].body.code_challenge_method,'s256');
 const r=await run(buyer,'complete-verification',{code:'fixture-code'},flow);assert.equal(r.code,200);assert.equal(r.data.user.id,confirmed.id);assert.deepEqual(calls[1].body,{auth_code:'fixture-code',code_verifier:verifier});
 assert.ok(!JSON.stringify(r.data).includes('fixture-access'));for(const c of r.headers['Set-Cookie'])assert.match(c,/HttpOnly; SameSite=Lax;.*Secure/);
 const cookie=jar(r);assert.equal((await run(buyer,'session',{},cookie,'GET')).data.user.id,confirmed.id);
 const refreshed=await run(buyer,'refresh',{},cookie);assert.equal(refreshed.code,200);assert.equal(calls.at(-1).body.refresh_token,'fixture-refresh');assert.match(jar(refreshed),/rotated-refresh/);assert.equal((await run(buyer,'session',{},jar(refreshed),'GET')).data.user.id,confirmed.id);
 assert.equal((await run(buyer,'complete-verification',{code:'fixture-code'})).code,401);
 const n=calls.length;assert.equal((await run(buyer,'complete-verification',{code:'fixture-code'},flow+'; '+flow)).code,401);assert.equal(calls.length,n);
}));

test('token_hash verifies email/signup only, validates user before cookie, rejects malformed responses (mock Auth)',()=>isolated(async()=>{
 setup();let user=confirmed,session={access_token:'access',refresh_token:'refresh',expires_in:3600,user:confirmed},calls=[];
 globalThis.fetch=async(url,o)=>{calls.push({url,body:o.body&&JSON.parse(o.body)});return{ok:true,json:async()=>url.endsWith('/user')?user:session};};
 for(const type of ['email','signup']){const r=await run(buyer,'complete-verification',{token_hash:'a'.repeat(64),type});assert.equal(r.code,200);assert.deepEqual(calls.at(-2).body,{token_hash:'a'.repeat(64),type});}
 for(const body of [{token_hash:'a'.repeat(64),type:'recovery'},{token_hash:'bad',type:'email'},{code:'x',token_hash:'a'.repeat(64)},{}]){const n=calls.length;assert.equal((await run(buyer,'complete-verification',body)).code,400);assert.equal(calls.length,n);}
 user={...confirmed,email_confirmed_at:null};let r=await run(buyer,'complete-verification',{token_hash:'a'.repeat(64),type:'email'});assert.equal(r.code,401);assert.equal(r.headers['Set-Cookie'],undefined);
 user={...confirmed,id:'different-user'};assert.equal((await run(buyer,'complete-verification',{token_hash:'a'.repeat(64),type:'email'})).code,401);
 session={access_token:'access'};assert.equal((await run(buyer,'complete-verification',{token_hash:'a'.repeat(64),type:'email'})).code,502);
}));

test('staging Auth-only pins nonproduction issuer; denies inherited keys and production substitution (mock Auth)',()=>isolated(async()=>{
 Object.assign(process.env,environment,{RR_AUTH_ONLY_PROFILE:'staging',RR_AUTH_ONLY_STAGING_REF:stage,RR_AUTH_ONLY_SUPABASE_URL:`https://${stage}.supabase.co`,RR_AUTH_ONLY_SEND_EMAIL:'0'});
 let calls=0;globalThis.fetch=async(url)=>{calls++;assert.equal(url,`https://${stage}.supabase.co/auth/v1/user`);return{ok:true,json:async()=>({id:subject,email,email_confirmed_at:'2026-01-01'})};};
 const t=authToken({iss:`https://${stage}.supabase.co/auth/v1`,role:'authenticated'});
 let r=await run(authOnly,'exchange',{access_token:t,refresh_token:'fixture-refresh'},'','POST','https://'+host);assert.equal(r.code,200);assert.equal(calls,1);
 assert.equal((await run(authOnly,'session',{},jar(r),'GET','https://'+host)).code,200);
 assert.equal((await run(authOnly,'signup',{email,password:'synthetic-pass'},'','POST','https://'+host)).code,503);
 r=await run(authOnly,'exchange',{access_token:authToken({role:'authenticated'}),refresh_token:'r'},'','POST','https://'+host);assert.equal(r.code,403);
 process.env.RR_AUTH_ONLY_STAGING_REF='svuagnobufhfpgzmsyxx';assert.throws(()=>authOnlyConfig({headers:{host}}),/ISOLATED_STAGING_REQUIRED/);
 process.env.RR_AUTH_ONLY_STAGING_REF=stage;process.env.SUPABASE_URL='https://production.invalid';assert.throws(()=>authOnlyConfig({headers:{host}}),/ISOLATED_STAGING_REQUIRED/);
 delete process.env.SUPABASE_URL;process.env.RR_AUTH_ONLY_SUPABASE_URL='https://svuagnobufhfpgzmsyxx.supabase.co';assert.throws(()=>authOnlyConfig({headers:{host}}),/TEST_IDENTITY_REQUIRED/);
}));

test('implicit buyer confirmation requires verified GoTrue email before creating cookies',()=>isolated(async()=>{
 setup();let user={...confirmed,email_confirmed_at:null};
 globalThis.fetch=async(url)=>{assert.equal(url,'https://fixture.supabase.co/auth/v1/user');return{ok:true,json:async()=>user};};
 let r=await run(buyer,'exchange-session',{access_token:'fixture-access',refresh_token:'fixture-refresh'});assert.equal(r.code,401);assert.equal(r.headers['Set-Cookie'],undefined);
 user=confirmed;r=await run(buyer,'exchange-session',{access_token:'fixture-access',refresh_token:'fixture-refresh'});assert.equal(r.code,200);assert.equal(r.data.user.email_verified,true);
 assert.equal((await run(buyer,'session',{},jar(r),'GET')).data.user.email_verified,true);
}));

test('first claim denies missing/unverified sessions, forwards caller JWT only, honors RPC ownership/status and fails closed',()=>isolated(async()=>{
 setup();process.env.BUYER_FIRST_CLAIM_ENABLED='true';let user=confirmed,result={success:true},down=false;const calls=[];
 globalThis.fetch=async(url,o)=>{assert.ok(url.startsWith('https://fixture.supabase.co/'));assert.equal(o.headers.apikey,'sb_publishable_fixture');calls.push({url,o});if(url.endsWith('/user'))return{ok:true,json:async()=>user};assert.equal(url,'https://fixture.supabase.co/rest/v1/rpc/buyer_claim_v2_direct');return{ok:!down,status:down?503:200,json:async()=>result};};
 const body={card_code:'SYNTHETIC',business_name:'Synthetic business',review_url:'https://search.google.com/local/writereview?placeid=ChITestOnly',user_id:'spoofed',owner_id:'spoofed'},cookie='__Host-rr_buyer_a=verified-caller';
 assert.equal((await run(buyer,'first-claim',body)).code,401);assert.equal(calls.length,0);
 user={...confirmed,email_confirmed_at:null};assert.equal((await run(buyer,'first-claim',body,cookie)).code,403);assert.equal(calls.filter(c=>c.url.includes('/rpc/')).length,0);
 user=confirmed;let r=await run(buyer,'first-claim',body,cookie);assert.equal(r.code,200);assert.equal(calls.at(-1).o.headers.Authorization,'Bearer verified-caller');assert.deepEqual(JSON.parse(calls.at(-1).o.body),{p_card_code:body.card_code,p_business_name:body.business_name,p_review_url:body.review_url});
 for(const code of ['already_claimed','not_ready']){result={success:false,code};assert.equal((await run(buyer,'first-claim',body,cookie)).code,409);}
 down=true;assert.equal((await run(buyer,'first-claim',body,cookie)).code,503);
}));
