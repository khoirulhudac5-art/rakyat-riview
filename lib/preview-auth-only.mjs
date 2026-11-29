// Dedicated Preview Auth proxy. No business API, database, admin or scan imports.
import {randomBytes,createHash,createCipheriv,createDecipheriv} from 'node:crypto';
export const AUTH_ONLY_GUARD_REVISION='auth-only-deny-data-v1';
export const AUTH_ONLY_ROLE='rr_auth_only_tester';
export const AUTH_ONLY_CALLBACK_PATTERN='https://rakyat-riview-*-rakprem.vercel.app/auth-test/callback';
const project='https://svuagnobufhfpgzmsyxx.supabase.co';
const sessionName='__Host-rr_auth_test',flowName='__Host-rr_auth_flow';
const fail=(status,code)=>Object.assign(Error(code),{status,code});
export function authOnlyConfig(req){
 const e=process.env,host=e.VERCEL_URL;
 if(e.VERCEL_ENV!=='preview'||(e.VERCEL_TARGET_ENV&&e.VERCEL_TARGET_ENV!=='preview')||e.VERCEL_PROJECT_ID!=='prj_BdqElWlwjelD7zwY6pPZiABHYX9E'||e.RR_AUTH_ONLY_PREVIEW!=='1'||e.RR_PREVIEW_SIMULATION==='1'||!/^rakyat-riview-[a-z0-9-]+-rakprem\.vercel\.app$/.test(host||'')||req.headers?.host!==host||(e.RR_AUTH_ONLY_ORIGIN&&e.RR_AUTH_ONLY_ORIGIN!=='https://'+host))throw fail(503,'PREVIEW_CONFIGURATION_REQUIRED');
 if(e.SUPABASE_SECRET_KEY||e.SUPABASE_SERVICE_ROLE_KEY||e.ADMIN_PASSWORD||e.ADMIN_V2_PASSWORD)throw fail(503,'PRODUCTION_CREDENTIALS_FORBIDDEN');
 const staging=e.RR_AUTH_ONLY_PROFILE==='staging';
 if(e.RR_AUTH_ONLY_PROFILE&&!staging)throw fail(503,'AUTH_PROFILE_INVALID');
 const ref=e.RR_AUTH_ONLY_STAGING_REF;
 if(staging&&(!/^[a-z]{20}$/.test(ref||'')||ref==='svuagnobufhfpgzmsyxx'||e.SUPABASE_URL||e.SUPABASE_ANON_KEY||e.SUPABASE_PUBLISHABLE_KEY))throw fail(503,'ISOLATED_STAGING_REQUIRED');
 const authProject=staging?'https://'+ref+'.supabase.co':project;
 if(!staging&&e.RR_AUTH_ONLY_DB_GUARD_REVISION!==AUTH_ONLY_GUARD_REVISION)throw fail(503,'DATABASE_GUARD_APPROVAL_REQUIRED');
 const secret=e.RR_AUTH_ONLY_SIGNING_KEY;
 if(typeof secret!=='string'||secret.length<32||secret===e.RR_SIMULATION_SIGNING_KEY)throw fail(503,'DEDICATED_SESSION_KEY_REQUIRED');
 const email=e.RR_AUTH_ONLY_TEST_EMAIL?.trim().toLowerCase(),publicKey=e.RR_AUTH_ONLY_PUBLISHABLE_KEY;
 if(!/^[^\s@]+@gmail\.com$/.test(email||'')||e.RR_AUTH_ONLY_SUPABASE_URL!==authProject||typeof publicKey!=='string')throw fail(503,'TEST_IDENTITY_REQUIRED');
 let legacyRole;try{legacyRole=JSON.parse(Buffer.from(publicKey.split('.')[1],'base64url')).role;}catch{}
 if(publicKey.startsWith('sb_secret_')||(!publicKey.startsWith('sb_publishable_')&&legacyRole!=='anon'))throw fail(503,'PUBLISHABLE_KEY_REQUIRED');
 if(staging&&!publicKey.startsWith('sb_publishable_'))throw fail(503,'STAGING_PUBLISHABLE_KEY_REQUIRED');
 return{origin:'https://'+host,url:authProject,role:staging?'authenticated':AUTH_ONLY_ROLE,email,publicKey,secret,subject:e.RR_AUTH_ONLY_TEST_SUBJECT||null};
}
function seal(data,cfg){const iv=randomBytes(12),key=createHash('sha256').update(cfg.secret).digest(),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(cfg.origin+'|'+AUTH_ONLY_GUARD_REVISION));const encoded=Buffer.concat([iv,c.update(JSON.stringify({...data,expires:Date.now()+7200000})),c.final(),c.getAuthTag()]).toString('base64url');if(encoded.length>3700)throw fail(400,'SESSION_TOO_LARGE');return encoded;}
function unseal(value,cfg){try{if(typeof value!=='string'||value.length>5000||!/^[A-Za-z0-9_-]+$/.test(value))throw Error();const b=Buffer.from(value,'base64url'),c=createDecipheriv('aes-256-gcm',createHash('sha256').update(cfg.secret).digest(),b.subarray(0,12));c.setAAD(Buffer.from(cfg.origin+'|'+AUTH_ONLY_GUARD_REVISION));c.setAuthTag(b.subarray(-16));const d=JSON.parse(Buffer.concat([c.update(b.subarray(12,-16)),c.final()]).toString());if(d.expires<Date.now())throw Error();return d;}catch{throw fail(401,'SESSION_OR_FLOW_EXPIRED');}}
function readCookie(req,name,cfg){const matches=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));if(matches.length!==1)throw fail(401,'SESSION_OR_FLOW_REQUIRED');return unseal(matches[0].slice(name.length+1),cfg);}
const cookie=(name,value,age=7200)=>`${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const token=value=>typeof value==='string'&&/^[A-Za-z0-9._~-]{1,8192}$/.test(value);
const emailMask=email=>email.slice(0,1)+'***@gmail.com';
async function callAuth(cfg,operation,body,access){
 const routes={signup:['POST','/auth/v1/signup?redirect_to='+encodeURIComponent(cfg.origin+'/auth-test/callback')],user:['GET','/auth/v1/user'],pkce:['POST','/auth/v1/token?grant_type=pkce'],verify:['POST','/auth/v1/verify'],refresh:['POST','/auth/v1/token?grant_type=refresh_token'],logout:['POST','/auth/v1/logout?scope=local']};
 if(!Object.hasOwn(routes,operation))throw fail(403,'AUTH_OPERATION_FORBIDDEN');
 const[method,route]=routes[operation];let r;
 try{r=await fetch(cfg.url+route,{method,redirect:'error',headers:{apikey:cfg.publicKey,'Content-Type':'application/json',...(access?{Authorization:'Bearer '+access}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});}catch{throw fail(502,'AUTH_SERVICE_UNAVAILABLE');}
 if(!r.ok)throw fail(r.status===429?429:[400,401,403].includes(r.status)?401:502,r.status===429?'EMAIL_OR_AUTH_RATE_LIMIT':'AUTH_REQUEST_REJECTED');
 if(operation==='logout')return{};try{return await r.json();}catch{throw fail(502,'AUTH_RESPONSE_INVALID');}
}
async function validateSession(cfg,access,refresh=''){
 if(!token(access)||(refresh&&!token(refresh)))throw fail(400,'TOKEN_INVALID');
 // Supabase verifies the token first; decoded claims are not trusted beforehand.
 const user=await callAuth(cfg,'user',undefined,access);let claims;
 try{claims=JSON.parse(Buffer.from(access.split('.')[1],'base64url'));}catch{throw fail(401,'TOKEN_INVALID');}
 if(!user?.id||claims.sub!==user.id||claims.iss!==cfg.url+'/auth/v1'||claims.role!==cfg.role||!Number.isSafeInteger(claims.exp)||claims.exp<=Math.floor(Date.now()/1000)||!(claims.aud==='authenticated'||Array.isArray(claims.aud)&&claims.aud.includes('authenticated'))||user.email?.toLowerCase()!==cfg.email||!user.email_confirmed_at||(cfg.subject&&user.id!==cfg.subject))throw fail(403,'RESTRICTED_TEST_IDENTITY_REQUIRED');
 return{access,refresh,subject:user.id,maskedEmail:emailMask(cfg.email)};
}
export default async function authOnly(req,res){
 res.setHeader('Cache-Control','private, no-store');res.setHeader('X-RR-Auth-Only','1');
 const send=(n,data)=>res.status(n).json({auth_only:true,database_access:'blocked',...data});
 try{
  const cfg=authOnlyConfig(req),action=req.query?.action;
  const methods={signup:'POST',exchange:'POST',verify:'POST',pkce:'POST',session:'GET',signout:'POST'};
  if(typeof action!=='string'||!Object.hasOwn(methods,action))throw fail(404,'AUTH_ENDPOINT_NOT_FOUND');
  if(req.method!==methods[action])throw fail(405,'METHOD_NOT_ALLOWED');
  if(req.method==='POST'&&(req.headers.origin!==cfg.origin||req.headers['x-auth-test-request']!=='1'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')||!['same-origin','same-site'].includes(req.headers['sec-fetch-site']||'same-origin')))throw fail(403,'ORIGIN_OR_CSRF_REJECTED');
  const body=req.body||{};
  if(typeof body!=='object'||Array.isArray(body)||JSON.stringify(body).length>18000)throw fail(400,'INPUT_INVALID');
  const allowed={signup:['email','password','flow'],exchange:['access_token','refresh_token'],verify:['token_hash','type'],pkce:['code'],session:[],signout:[]};
  if(Object.keys(body).some(key=>!allowed[action].includes(key)))throw fail(400,'UNEXPECTED_INPUT');
  if(action==='signup'){
   if(process.env.RR_AUTH_ONLY_SEND_EMAIL!=='1')throw fail(503,'REAL_EMAIL_APPROVAL_REQUIRED');
   if(typeof body.email!=='string'||body.email.trim().toLowerCase()!==cfg.email||typeof body.password!=='string'||body.password.length<8||body.password.length>128||!['implicit','pkce',undefined].includes(body.flow))throw fail(400,'TEST_EMAIL_OR_PASSWORD_INVALID');
   const verifier=randomBytes(32).toString('base64url'),pkce=body.flow==='pkce';
   const payload={email:cfg.email,password:body.password,...(pkce?{code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'s256'}:{})};
   const data=await callAuth(cfg,'signup',payload);
   if(data.access_token||data.session?.access_token)throw fail(503,'EMAIL_CONFIRMATION_MUST_BE_ENABLED');
   res.setHeader('Set-Cookie',cookie(flowName,seal({verifier,pkce},cfg)));
   return send(200,{verification_pending:true,message:'Jika permintaan diterima, periksa satu email konfirmasi. Jangan mengulang pengiriman.'});
  }
  let session;
  if(action==='exchange')session=await validateSession(cfg,body.access_token,body.refresh_token||'');
  if(action==='verify'){
   if(typeof body.token_hash!=='string'||!/^[A-Za-z0-9_-]{20,512}$/.test(body.token_hash)||!['email','signup'].includes(body.type))throw fail(400,'VERIFICATION_TOKEN_INVALID');
   const data=await callAuth(cfg,'verify',{token_hash:body.token_hash,type:body.type});session=await validateSession(cfg,data.access_token,data.refresh_token||'');
  }
  if(action==='pkce'){
   if(typeof body.code!=='string'||!/^[A-Za-z0-9._~-]{1,2048}$/.test(body.code))throw fail(400,'CODE_INVALID');
   const flow=readCookie(req,flowName,cfg);if(!flow.pkce)throw fail(401,'PKCE_ORIGINAL_BROWSER_REQUIRED');
   const data=await callAuth(cfg,'pkce',{auth_code:body.code,code_verifier:flow.verifier});session=await validateSession(cfg,data.access_token,data.refresh_token||'');
  }
  if(action==='signout'){
   let stored;try{stored=readCookie(req,sessionName,cfg);}catch{res.setHeader('Set-Cookie',cookie(sessionName,'',0));return send(200,{success:true});}
   try{await callAuth(cfg,'logout',undefined,stored.access);}catch(error){if(error.status!==401)throw error;}
   res.setHeader('Set-Cookie',[cookie(sessionName,'',0),cookie(flowName,'',0)]);return send(200,{success:true});
  }
  if(action==='session'){
   const stored=readCookie(req,sessionName,cfg);
   try{session=await validateSession(cfg,stored.access,stored.refresh);}catch(error){
    if(error.status!==401||!stored.refresh)throw error;const data=await callAuth(cfg,'refresh',{refresh_token:stored.refresh});session=await validateSession(cfg,data.access_token,data.refresh_token||'');if(session.subject!==stored.subject)throw fail(403,'SESSION_SUBJECT_CHANGED');
   }
  }
  res.setHeader('Set-Cookie',[cookie(sessionName,seal(session,cfg)),cookie(flowName,'',0)]);
  return send(200,{success:true,user:{id:session.subject,email_label:session.maskedEmail,email_verified:true},next:'/auth-test/success'});
 }catch(error){return send(error.status||500,{error:error.code||'AUTH_ONLY_FAILED'});}
}
