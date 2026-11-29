import {createHash}from'node:crypto';
export const stagingFixture=process.env.RR_TEST_AUTH_ONLY_STAGING==='1';
export const project=stagingFixture?'https://tzjymntivwzxdhrxveoq.supabase.co':'https://svuagnobufhfpgzmsyxx.supabase.co';
export const host='rakyat-riview-authfixture-rakprem.vercel.app';
export const email='fixture@gmail.com',subject='00000000-0000-4000-8000-000000000099';
export const environment={VERCEL_ENV:'preview',VERCEL_URL:host,VERCEL_PROJECT_ID:'prj_BdqElWlwjelD7zwY6pPZiABHYX9E',RR_AUTH_ONLY_PREVIEW:'1',RR_PREVIEW_SIMULATION:'0',RR_AUTH_ONLY_DB_GUARD_REVISION:'auth-only-deny-data-v1',RR_AUTH_ONLY_SIGNING_KEY:'fixture-auth-only-key-not-a-real-credential-123456',RR_AUTH_ONLY_TEST_EMAIL:email,RR_AUTH_ONLY_SUPABASE_URL:project,RR_AUTH_ONLY_PUBLISHABLE_KEY:'sb_publishable_fixture_not_real',RR_AUTH_ONLY_SEND_EMAIL:'1'};
if(stagingFixture)Object.assign(environment,{RR_AUTH_ONLY_PROFILE:'staging',RR_AUTH_ONLY_STAGING_REF:'tzjymntivwzxdhrxveoq',RR_AUTH_ONLY_DB_GUARD_REVISION:''});
export function resetEnvironment(){for(const k of Object.keys(process.env))if(k.startsWith('RR_')||k.startsWith('SUPABASE_')||k.startsWith('ADMIN_')||k.startsWith('VERCEL_'))delete process.env[k];Object.assign(process.env,environment);}
export function token(claims={}){const data={sub:subject,email,iss:project+'/auth/v1',aud:'authenticated',role:stagingFixture?'authenticated':'rr_auth_only_tester',exp:Math.floor(Date.now()/1000)+3600,...claims};return Buffer.from('{"alg":"fixture"}').toString('base64url')+'.'+Buffer.from(JSON.stringify(data)).toString('base64url')+'.fixture_signature';}
export function mockAuth(){const state={calls:[],nextClaims:{},confirm:true,failStatus:0,userFailureOnce:false,challenge:null,pkceCode:'fixture-code',nativeAttempts:0};globalThis.fetch=async(url,options={})=>{
 const u=new URL(url);if(u.origin!==project||!u.pathname.startsWith('/auth/v1/'))throw Error('Forbidden non-Auth upstream');const method=options.method||'GET',body=options.body?JSON.parse(options.body):undefined;
 state.calls.push({path:u.pathname,search:u.search,method,body});let data,status=state.failStatus||200;
 if(u.pathname==='/auth/v1/signup'&&method==='POST'){if(u.searchParams.get('redirect_to')!=='https://'+host+'/auth-test/callback'||Object.keys(body).some(k=>!['email','password','code_challenge','code_challenge_method'].includes(k)))throw Error('Signup forwarded unsafe context');state.challenge=body.code_challenge;data={user:{id:subject}};}
 else if(u.pathname==='/auth/v1/user'&&method==='GET'){
  let claims;try{claims=JSON.parse(Buffer.from(String(options.headers.Authorization).split('Bearer ')[1].split('.')[1],'base64url'));}catch{status=401;}
  if(state.userFailureOnce){state.userFailureOnce=false;status=401;}
  data=claims?{id:claims.sub,email:claims.email,email_confirmed_at:state.confirm?'2026-11-01T00:00:00Z':null}:{};
 }
 else if(u.pathname==='/auth/v1/token'&&method==='POST'){
  const grant=u.searchParams.get('grant_type');if(grant==='pkce'&&(!state.challenge||createHash('sha256').update(body.code_verifier||'').digest('base64url')!==state.challenge||body.auth_code!==state.pkceCode))status=401;
  if(!['pkce','refresh_token'].includes(grant))throw Error('Forbidden Auth grant');data={access_token:token(state.nextClaims),refresh_token:'fixture_refresh_only'};
 }
 else if(u.pathname==='/auth/v1/verify'&&method==='POST')data={access_token:token(state.nextClaims),refresh_token:'fixture_refresh_only'};
 else if(u.pathname==='/auth/v1/logout'&&u.searchParams.get('scope')==='local'&&method==='POST')data={};
 else throw Error('Forbidden Auth endpoint/method');return{ok:status>=200&&status<300,status,json:async()=>data};
 };return state;}
export function apiClient(handler){const jar=new Map();return{jar,async call(action,method='POST',body={},headers={},query={}){
 const req={method,query:{...query,action},body,headers:{host,origin:'https://'+host,'content-type':'application/json','x-auth-test-request':'1',cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),...headers}};
 const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},status(n){this.statusCode=n;return this;},json(data){this.body=data;return this;}};
 await handler(req,res);for(const cookie of [res.headers['set-cookie']||[]].flat()){const [name,value]=cookie.split(';')[0].split('=');if(cookie.includes('Max-Age=0'))jar.delete(name);else jar.set(name,value);}return res;
 }};}
