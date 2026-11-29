import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {createProductionAdmin} from '../lib/admin-production.mjs';
import {hashPassword,verifyPassword} from '../lib/buyer-username.mjs';

test('Admin reset uses existing session, password and scrypt; upstream is mocked',async t=>{
 const saved={...process.env},origin='https://rakyat-riview-password-test-rakprem.vercel.app';
 const admin='fixture-existing-admin-password',old='old-fixture-password',next='new-fixture-password';
 Object.assign(process.env,{RR_V2_STAGING:'1',SUPABASE_URL:'https://tzjymntivwzxdhrxveoq.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_fixture',ADMIN_V2_ORIGIN:origin,CARD_PUBLIC_ORIGIN:origin,ADMIN_V2_PRODUCTION_ENABLED:'true',ADMIN_V2_READ_CONTRACT_READY:'true',ADMIN_V2_PASSWORD:admin,ADMIN_V2_SESSION_SECRET:'fixture-independent-session-secret-long-enough'});
 let hash=await hashPassword(old),cookie='',context='',calls=[],missing=false;const code='CARD01',uid='11111111-2222-4333-8444-555555555555';
 const ownership=JSON.stringify({cards:['ONE','TWO'],owner:'existing-owner'});
 const handler=createProductionAdmin({invokeRpc:async(name,args)=>{
  assert.equal(name,'admin_card_buyer_password');calls.push(args);
  assert.deepEqual(Object.keys(args).sort(),['p_actor','p_card_code','p_expected_owner','p_password_hash']);
  assert.equal(JSON.stringify(args).includes(admin),false);
  assert.equal(JSON.stringify(args).includes(next),false);
  if(missing)throw Error('PRIVATE_INTERNAL_ERROR');
  if(args.p_card_code!==code)return {found:false};
  if(args.p_password_hash)hash=args.p_password_hash;
  return {found:true,username:'buyer.test',card_code:code,owner_id:uid,...(args.p_password_hash?{reset:true}:{})};
 }});
 const server=http.createServer(async(req,res)=>{let raw='';for await(const x of req)raw+=x;req.body=raw?JSON.parse(raw):{};req.query=Object.fromEntries(new URL(req.url,'http://local').searchParams);await handler(req,{setHeader:(...a)=>res.setHeader(...a),status(n){this.code=n;return this;},json(d){res.writeHead(this.code||200,{'Content-Type':'application/json'});res.end(JSON.stringify(d));}});});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const request=(action,body,headers={})=>new Promise((resolve,reject)=>{const req=http.request('http://127.0.0.1:'+server.address().port+'/?action='+action,{method:body?'POST':'GET',headers:{host:new URL(origin).host,origin,'content-type':'application/json','x-admin-request':'1',cookie,...headers}},res=>{let text='';res.on('data',b=>text+=b);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(text),headers:res.headers,text}));});req.on('error',reject);req.end(body?JSON.stringify({action,...body}):undefined);});
 const payload=extra=>({card_code:code,reset_context:context,password:admin,new_password:next,...extra});
 try{
  await t.test('missing or forged Admin session denied before RPC',async()=>{for(const value of ['', '__Host-rr_admin_v2=forged'])assert.equal((await request('buyer-password-reset',payload(),{cookie:value})).status,401);assert.equal(calls.length,0);});
  const login=await request('login',{password:admin});assert.equal(login.status,200);cookie=login.headers['set-cookie'][0].split(';')[0];
  await t.test('wrong Admin password, origin and missing request header denied',async()=>{assert.equal((await request('buyer-password-reset',payload({password:'wrong'}))).status,401);assert.equal((await request('buyer-password-reset',payload(),{origin:'https://evil.example'})).status,403);assert.equal((await request('buyer-password-reset',payload(),{'x-admin-request':'0'})).status,403);assert.equal(calls.length,0);});
  const owner=await request('buyer-card-owner&card_code='+code);assert.equal(owner.status,200);context=owner.data.reset_context;calls=[];
  await t.test('invalid card code or password rejected before RPC',async()=>{for(const extra of [{card_code:'bad/uid'},{new_password:'short'},{new_password:123}])assert.equal((await request('buyer-password-reset',payload(extra))).status,400);assert.equal(calls.length,0);});
  await t.test('card ownership lookup exposes no hash',async()=>{const r=await request('buyer-card-owner&card_code='+code);assert.equal(r.status,200);assert.equal(r.data.username,'buyer.test');assert.equal(calls.at(-1).p_password_hash,null);assert.equal(r.text.includes(hash),false);assert.equal(await verifyPassword(old,hash),true);});
  await t.test('reset hashes new password; old rejected and new accepted by real scrypt',async()=>{const r=await request('buyer-password-reset',payload({user_id:'forged',actor:'forged'}));assert.equal(r.status,200);assert.equal(r.data.reset,true);assert.equal(calls.at(-1).p_actor,'admin:production-operator');assert.equal(await verifyPassword(old,hash),false);assert.equal(await verifyPassword(next,hash),true);assert.equal(r.text.includes(next),false);assert.equal(r.text.includes(hash),false);assert.equal(ownership,JSON.stringify({cards:['ONE','TWO'],owner:'existing-owner'}));});
  await t.test('missing account and missing RPC fail closed',async()=>{const absent=await request('buyer-card-owner&card_code=MISSING');assert.equal(absent.data.available,false);assert.equal(absent.data.reason,'NO_ACTIVE_USERNAME_ACCOUNT');assert.ok(absent.data.message.includes('akun username aktif'));missing=true;const r=await request('buyer-password-reset',payload());assert.equal(r.status,503);assert.equal(r.text.includes('PRIVATE_INTERNAL_ERROR'),false);});
 }finally{await new Promise(r=>server.close(r));for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);}
});

test('WhatsApp template encoded exactly; SQL scope and rollback preserve business data',async()=>{
 const ui=await readFile(new URL('../pembeli/username-ui.mjs',import.meta.url),'utf8');
 const match=ui.match(/link.href='(https:\/\/wa.me\/6281249242714\?text=)'\+encodeURIComponent\('([^']+)'\)/);
 assert.ok(match);const url=new URL(match[1]+encodeURIComponent(match[2]));
 assert.equal(url.searchParams.get('text'),'Halo Admin Rakyat Review, saya ingin meminta bantuan reset password akun saya.');
 const sql=await readFile(new URL('../design/admin-buyer-password-candidate.sql',import.meta.url),'utf8');
 assert.match(sql,/SECURITY DEFINER SET search_path=''/);assert.match(sql,/FOR UPDATE/);assert.match(sql,/current_setting\('role',true\).*'service_role'/);assert.match(sql,/revoked_at=now\(\)/);assert.match(sql,/REVOKE ALL ON FUNCTION.*PUBLIC,anon,authenticated/);
 assert.doesNotMatch(sql,/UPDATE\s+(?:public\.)?(?:card|buyer_card|ownership)\b|DELETE FROM/i);
 const rollback=await readFile(new URL('../design/admin-buyer-password-rollback.sql',import.meta.url),'utf8');assert.doesNotMatch(rollback,/DROP TABLE|DELETE FROM|UPDATE /i);
});
