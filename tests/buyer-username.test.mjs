import test from 'node:test';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';import buyer from '../api/buyer.js';
import {username,hashPassword,verifyPassword,usernameCookie,createUsernameHandler} from '../lib/buyer-username.mjs';
test('username normalized without case or Unicode ambiguity',()=>{
 assert.equal(username(' Abcd_12 '),'abcd_12');for(const v of ['abc','a@bc','a b c','Ａbcd','x'.repeat(33),null])assert.throws(()=>username(v),{status:400});
});
test('salted bounded scrypt verifies passwords and rejects malformed or hostile hash parameters',async()=>{
 const pw=randomBytes(20).toString('base64url'),a=await hashPassword(pw),b=await hashPassword(pw);assert.notEqual(a,b);assert.ok(!a.includes(pw));assert.ok(await verifyPassword(pw,a));assert.equal(await verifyPassword(pw+'wrong',a),false);assert.equal(await verifyPassword(pw,a.replace('32768','999999999')),false);assert.equal(await verifyPassword(pw,null),false);await assert.rejects(hashPassword('short'),{status:400});
});
test('production-style session cookie is host-bound HttpOnly Secure and never a JWT',()=>{
 const c=usernameCookie(randomBytes(32).toString('base64url'),{local:false});assert.match(c,/^__Host-rr_buyer_u=/);assert.match(c,/HttpOnly/);assert.match(c,/Secure/);assert.match(c,/SameSite=Lax/);assert.doesNotMatch(c,/Domain=/);assert.match(usernameCookie(null,{local:false}),/Max-Age=0/);
});
test('missing identity, duplicate cookies and forged sessions never reach business operation',async()=>{
 const old=process.env.BUYER_USERNAME_SECRET;process.env.BUYER_USERNAME_SECRET='x'.repeat(32);
 try{let operations=[];const handler=createUsernameHandler({rpc:async args=>{operations.push(args.p_action);return{error:'invalid session',status:401};}}),res={status(){return this;},json(){},setHeader(){}};
 for(const cookie of ['', 'rr_buyer_u='+randomBytes(32).toString('base64url'),'rr_buyer_u=a; rr_buyer_u=b'])await assert.rejects(handler({method:'POST',headers:{cookie},body:{action:'first-claim',user_id:'spoofed'}},res,{local:true}),{status:401});assert.deepEqual(operations,['session']);
 }finally{if(old===undefined)delete process.env.BUYER_USERNAME_SECRET;else process.env.BUYER_USERNAME_SECRET=old;}
});
test('username profile rejects incompatible legacy adapters before any Auth request',async()=>{
 const env={...process.env},fetch=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('No external request allowed');};
 try{process.env.BUYER_USERNAME_ENABLED='true';process.env.BUYER_PILOT_ENABLED='true';process.env.BUYER_RESTRICTED_APP='true';const res={code:200,setHeader(){},status(n){this.code=n;return this;},json(){}};await buyer({method:'POST',headers:{},body:{action:'signup'}},res);assert.equal(res.code,503);assert.equal(calls,0);
 }finally{globalThis.fetch=fetch;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});
const profile={id:'11111111-1111-4111-8111-111111111111',username:'auditor',authentication:'username',email:null};
const cookie='rr_buyer_u='+randomBytes(32).toString('base64url');
const response=()=>({headers:{},data:null,status(n){this.code=n;return this;},setHeader(k,v){this.headers[k]=v;},json(d){this.data=d;return this;}});

test('privileged gateway boundary: signup never forwards caller-selected legacy UID',async()=>{
 const before=process.env.BUYER_USERNAME_SECRET;process.env.BUYER_USERNAME_SECRET='s'.repeat(32);
 try{const calls=[],h=createUsernameHandler({rpc:async args=>{calls.push(args);return args.p_action==='register'?{user:profile}:{};}}),res=response();
 await h({method:'POST',headers:{},socket:{remoteAddress:'127.0.0.1'},body:{action:'signup',username:'auditor',password:randomBytes(18).toString('base64url'),existing_uid:'22222222-2222-4222-8222-222222222222',user_id:'22222222-2222-4222-8222-222222222222'}},res,{local:true});
 const register=calls.find(x=>x.p_action==='register');assert.equal(register.p_args.existing_uid,null);assert.equal(register.p_args.user_id,undefined);assert.equal(res.code,200);
 }finally{if(before===undefined)delete process.env.BUYER_USERNAME_SECRET;else process.env.BUYER_USERNAME_SECRET=before;}
});

test('privileged gateway boundary: buyer edit strips injected identity before backend RPC',async()=>{
 const before=process.env.BUYER_USERNAME_SECRET;process.env.BUYER_USERNAME_SECRET='s'.repeat(32);
 try{const calls=[],h=createUsernameHandler({rpc:async args=>{calls.push(args);return args.p_action==='session'?{user:profile}:true;}}),res=response();
 await h({method:'POST',headers:{cookie},body:{action:'update',card_code:'Aa12Bb34',business_name:'Local fixture',review_url:'https://search.google.com/local/writereview?placeid=ChILocalFixture',user_id:'22222222-2222-4222-8222-222222222222',session_hash:'f'.repeat(64),claims:{role:'service_role'}}},res,{local:true});
 const business=calls.find(x=>x.p_action==='business').p_args;assert.deepEqual(Object.keys(business).sort(),['operation','payload','session_hash']);assert.deepEqual(Object.keys(business.payload).sort(),['business_name','card_code','review_url']);assert.notEqual(business.session_hash,'f'.repeat(64));assert.equal(res.code,200);
 }finally{if(before===undefined)delete process.env.BUYER_USERNAME_SECRET;else process.env.BUYER_USERNAME_SECRET=before;}
});
test('malformed session replies fail closed, never report refresh success',async()=>{
 const before=process.env.BUYER_USERNAME_SECRET;process.env.BUYER_USERNAME_SECRET='s'.repeat(32);
 try{for(const data of [null,{},true,{user:{...profile,id:'forged'}},{user:{...profile,email:'fake@example.invalid'}}]){const h=createUsernameHandler({rpc:async()=>data});await assert.rejects(h({method:'POST',headers:{cookie},body:{action:'refresh'}},response(),{local:true}),{status:503});}}
 finally{if(before===undefined)delete process.env.BUYER_USERNAME_SECRET;else process.env.BUYER_USERNAME_SECRET=before;}
});
test('session JSON strips unexpected password/token fields',async()=>{
 const before=process.env.BUYER_USERNAME_SECRET;process.env.BUYER_USERNAME_SECRET='s'.repeat(32);
 try{const res=response(),h=createUsernameHandler({rpc:async()=>({user:{...profile,password_hash:'do-not-expose',token:'do-not-expose'},password_hash:'do-not-expose'})});await h({method:'GET',query:{action:'session'},headers:{cookie}},res,{local:true});assert.equal(res.data.user.username,'auditor');assert.ok(!JSON.stringify(res.data).includes('do-not-expose'));}
 finally{if(before===undefined)delete process.env.BUYER_USERNAME_SECRET;else process.env.BUYER_USERNAME_SECRET=before;}
});
test('wrong login password is throttled and never issues a session; non-Vercel IP spoofing ignored',async()=>{
 const env={...process.env};process.env.BUYER_USERNAME_SECRET='s'.repeat(32);delete process.env.VERCEL;
 const password=randomBytes(18).toString('base64url'),digest=await hashPassword(password),calls=[];
 try{const h=createUsernameHandler({rpc:async args=>{calls.push(args);return args.p_action==='lookup'?{password_hash:digest}:{};}});
 for(const fakeIP of ['1.1.1.1','8.8.8.8']){const res=response();await assert.rejects(h({method:'POST',headers:{'x-vercel-forwarded-for':fakeIP},socket:{remoteAddress:'127.0.0.1'},body:{action:'signin',username:'auditor',password:password+'wrong'}},res,{local:true}),{status:401});assert.equal(res.headers['Set-Cookie'],undefined);}
 assert.deepEqual(calls.filter(x=>x.p_action==='throttle')[0].p_args.keys,calls.filter(x=>x.p_action==='throttle')[1].p_args.keys);assert.equal(calls.filter(x=>x.p_action==='login').length,0);
 }finally{for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});
test('username auth rejects other Preview origins before privileged RPC',async()=>{
 const env={...process.env},fetch=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('Unexpected external access');};
 try{Object.assign(process.env,{BUYER_USERNAME_ENABLED:'true',BUYER_PILOT_ENABLED:'false',BUYER_RESTRICTED_APP:'false',BUYER_INTEGRATION_ENABLED:'true',SUPABASE_URL:'https://tzjymntivwzxdhrxveoq.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_local_fixture',BUYER_APP_ORIGIN:'https://rakyat-riview-trusted.vercel.app'});delete process.env.RR_V2_STAGING;
 const res=response();await buyer({method:'POST',headers:{origin:'https://rakyat-riview-untrusted.vercel.app','content-type':'application/json','x-buyer-request':'1'},body:{action:'signup'}},res);assert.equal(res.code,403);assert.equal(calls,0);
 }finally{globalThis.fetch=fetch;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});
test('logout never claims revocation success on malformed database acknowledgement',async()=>{
 const before=process.env.BUYER_USERNAME_SECRET;process.env.BUYER_USERNAME_SECRET='s'.repeat(32);
 try{for(const data of [false,true,{success:false},{unrelated:'reply'}]){const res=response(),h=createUsernameHandler({rpc:async()=>data});await assert.rejects(h({method:'POST',headers:{cookie},body:{action:'signout'}},res,{local:true}),{status:503});assert.equal(res.data,null);}}
 finally{if(before===undefined)delete process.env.BUYER_USERNAME_SECRET;else process.env.BUYER_USERNAME_SECRET=before;}
});
