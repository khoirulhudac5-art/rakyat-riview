import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import http from 'node:http';import https from 'node:https';import net from 'node:net';
const root=path.resolve(process.argv[2]),source=path.resolve(process.argv[3]);
const manifest=JSON.parse(fs.readFileSync(path.join(root,'BUILD-MANIFEST.json')));
let network=0;const forbid=()=>{network++;throw Error('Simulation network forbidden');};globalThis.fetch=forbid;http.request=https.request=http.get=https.get=net.connect=net.createConnection=forbid;
const fixture={NODE_ENV:'production',VERCEL:'1',VERCEL_ENV:'preview',VERCEL_URL:'rr-synthetic-fixture.vercel.app',RR_PREVIEW_SIMULATION:'1',RR_SIMULATION_SIGNING_KEY:'synthetic-signing-key-only-for-local-tests-123'};
Object.assign(process.env,fixture);
const sourceHandler=(await import(pathToFileURL(path.join(source,'lib/preview-simulation.mjs')).href)).simulate;
const dispatchers=new Map();for(const g of manifest.functions)dispatchers.set(g.name,(await import(pathToFileURL(path.join(root,'.vercel/output',g.directory,'dispatch.mjs')).href)).default);
let cases=0;
function client(artifact){let cookie='';return async(entry,method='GET',action,body={},extra={})=>{
 const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},status(n){this.statusCode=n;return this;},json(data){this.body=data;return this;},end(){return this;}};
 const query={action,code:'SIMTEST1',card:'SIMTEST1',...extra};
 const req={method,query,body:{...body,...(action?{action}:{})},headers:{host:fixture.VERCEL_URL,origin:'https://'+fixture.VERCEL_URL,'content-type':'application/json',cookie},socket:{remoteAddress:'127.0.0.1'}};
 if(artifact){const group=manifest.functions.find(g=>g.entries.includes('api/'+entry+'.js'));query.__rr_endpoint=entry;await dispatchers.get(group.name)(req,res);}else await sourceHandler(entry,req,res);
 if(res.headers['set-cookie'])cookie=res.headers['set-cookie'].split(';')[0];cases++;return res;
};}
try{
 for(const artifact of [false,true]){
  const call=client(artifact);
  for(const entry of manifest.apiFiles.map(e=>e.slice(4,-3)))for(const method of ['GET','POST']){const r=await call(entry,method,'session');assert.ok(r.statusCode>=200&&r.statusCode<=503);}
  for(const override of [{VERCEL_ENV:'production'},{VERCEL_ENV:'development'},{VERCEL_ENV:''},{VERCEL_TARGET_ENV:'production'},{RR_PREVIEW_SIMULATION:''},{RR_SIMULATION_SIGNING_KEY:''},{SUPABASE_URL:'https://production.invalid'},{SUPABASE_SECRET_KEY:'fixture-not-real'},{ADMIN_PASSWORD:'fixture-not-real'},{VERCEL_URL:'rakyat-riview.vercel.app'}]){
   Object.assign(process.env,override);
   for(const entry of manifest.apiFiles.map(e=>e.slice(4,-3))){const r=await call(entry);assert.equal(r.statusCode,503,'Simulation production/env guard: '+entry);}
   for(const key of Object.keys(override))delete process.env[key];Object.assign(process.env,fixture);
  }
  assert.equal((await call('buyer','POST','exchange-session',{access_token:'production-token'})).statusCode,401);
  assert.equal((await call('v2-admin','POST','archive',{card_code:'SIMTEST1'})).statusCode,401);
  assert.equal((await call('buyer','POST','signup',{email:'real@gmail.com',password:'fixture-password'})).statusCode,400);
  const registered=await call('buyer','POST','signup',{email:'penguji@example.test',password:'Fixture123!',card_code:'SIMTEST1',business_name:'Usaha Sintetis'});assert.equal(registered.statusCode,200);assert.equal(registered.body.signed_in,false);
  assert.equal((await call('buyer','POST','signin',{email:'penguji@example.test',password:'Fixture123!'})).statusCode,403);
  const mail=await call('buyer','GET','simulation-mail');assert.equal(mail.statusCode,200);const token=new URL('https://fixture.test'+mail.body.callback_url).hash.slice(1);const access=new URLSearchParams(token).get('access_token');
  assert.equal((await call('buyer','POST','exchange-session',{access_token:access})).statusCode,200);
  const converted=await call('convert-review','POST',undefined,{maps_url:'https://maps.app.goo.gl/synthetic'});assert.equal(converted.statusCode,200);
  assert.equal((await call('buyer','POST','first-claim',{card_code:'REALCARD',business_name:'Fixture',review_url:converted.body.review_url})).statusCode,403);
  assert.equal((await call('buyer','POST','first-claim',{card_code:'SIMTEST1',business_name:'Fixture',review_url:converted.body.review_url})).statusCode,200);
  const dash=await call('buyer','GET','dashboard');assert.equal(dash.body.cards.length,1);assert.equal(dash.body.cards[0].card_code,'SIMTEST1');
  assert.equal((await call('card-redirect','GET')).headers.location,'/simulation-scan?card=SIMTEST1');
  assert.equal((await call('buyer','GET','dashboard')).body.analytics.total_scans,1);
  const stats=await call('buyer','POST','analytics',{days:30,card:'SIMTEST1'});assert.equal(stats.statusCode,200);assert.equal(stats.body.total_scans,1);assert.equal(stats.body.period_days,30);
  assert.equal((await call('buyer','POST','analytics',{days:90,card:'REALCARD'})).body.total_scans,0);
  assert.equal((await call('v2-admin','POST','login',{password:'wrong'})).statusCode,401);
  assert.equal((await call('v2-admin','POST','login',{password:'demo-admin'})).statusCode,200);
  assert.equal((await call('v2-admin','POST','archive',{card_code:'REALCARD'})).statusCode,404);
  assert.equal((await call('v2-admin','POST','archive',{card_code:'SIMTEST1'})).statusCode,200);
  assert.equal((await call('v2-admin','GET','cards')).body.cards[0].is_archived,true);
  assert.equal((await call('buyer','POST','signout')).statusCode,200);
  assert.equal((await call('buyer','GET','session')).statusCode,401);
  assert.equal((await call('buyer','POST','signin',{email:'penguji@example.test',password:'Fixture123!'})).statusCode,200);
 }
 for(const g of manifest.functions){
  const files=fs.readdirSync(path.join(root,'.vercel/output',g.directory));assert.ok(!files.includes('api'),'Production API source must not exist in simulation function');
 }
 assert.equal(network,0,'A simulation request attempted network access');
 process.stdout.write(JSON.stringify({passed:true,functionCount:4,handlersLoaded:20,cases,networkAttempts:network,network:'forbidden',sourceArtifactParity:true}));
}catch(e){process.stdout.write(JSON.stringify({passed:false,reason:e.message,networkAttempts:network}));process.exitCode=1;}
