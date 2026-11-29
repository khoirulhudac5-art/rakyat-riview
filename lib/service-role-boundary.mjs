// Service credentials never authenticate a caller. Capture BEFORE delegation,
// verify the caller with their OWN JWT, then require an independent admin session.
import {businessSupabaseTarget} from './v2-staging-target.mjs';
const requests=new WeakMap();
const publicOperations=new Set(['legacy-activate','legacy-pin-update','public-scan','pilot-scan']);
const denied=(status=403)=>Object.assign(Error('Akses data aplikasi ditolak.'),{status});
export function captureBusinessRequest(req){
 if(!req||typeof req!=='object'||!req.headers)throw denied(401);
 if(Array.isArray(req.rawHeaders)&&req.rawHeaders.filter((v,i)=>i%2===0&&String(v).toLowerCase()==='authorization').length>1)throw denied(401);
 if(!requests.has(req))requests.set(req,{headers:Object.freeze({...req.headers}),admin:false,checked:null});
}
// Called only AFTER an existing signed admin session has been verified.
export function markVerifiedAdminRequest(req){captureBusinessRequest(req);requests.get(req).admin=true;}
function callerToken(headers){
 const raw=headers.cookie||'';if(typeof raw!=='string'||raw.length>24000)throw denied(401);
 const cookies=raw.split(';').map(x=>x.trim()).filter(Boolean).map(x=>{const p=x.indexOf('=');return[p<0?x:x.slice(0,p),p<0?'':x.slice(p+1)];});
 if(cookies.some(([name])=>['__Host-rr_auth_test','__Host-rr_auth_flow','rr_auth_test'].includes(name)))throw denied();
 const access=cookies.filter(([n])=>['__Host-rr_buyer_a','rr_buyer_a'].includes(n));
 if(access.length>1)throw denied(401);
 let bearer;
 if(headers.authorization!==undefined){if(typeof headers.authorization!=='string'||!/^Bearer [A-Za-z0-9._~-]{1,8192}$/.test(headers.authorization))throw denied(401);bearer=headers.authorization.slice(7);}
 const cookie=access[0]?.[1];
 if(access.length===1&&!cookie)throw denied(401);
 if(cookie&&!/^[A-Za-z0-9._~-]{1,8192}$/.test(cookie))throw denied(401);
 if(bearer&&cookie&&bearer!==cookie)throw denied(401);
 const token=bearer||cookie;
 if(!token&&cookies.some(([n])=>['__Host-rr_buyer_r','rr_buyer_r'].includes(n)))throw denied(401);
 return token||null;
}
async function verifyBusinessCaller(access){
 businessSupabaseTarget(process.env.SUPABASE_URL);
 const key=process.env.SUPABASE_PUBLISHABLE_KEY||process.env.SUPABASE_ANON_KEY;
 let role;try{role=JSON.parse(Buffer.from(key.split('.')[1],'base64url')).role;}catch{}
 if(!key||key.startsWith('sb_secret_')||role==='service_role')throw denied(503);
 let base;try{base=new URL(process.env.SUPABASE_URL);}catch{throw denied(503);}
 if(base.protocol!=='https:'||base.username||base.password||base.pathname!=='/'||base.search||base.hash)throw denied(503);
 // PostgREST validates signature/expiry; the DB checks permanent registry UID,
 // not editable metadata or a decoded JWT role. No service key in this probe.
 let r;try{r=await fetch(base.origin+'/rest/v1/rpc/rr_auth_only_business_allowed',{method:'POST',headers:{apikey:key,Authorization:'Bearer '+access,'Content-Type':'application/json'},body:'{}',redirect:'error',signal:AbortSignal.timeout(8000)});}catch{throw denied(503);}
 if(!r.ok)throw denied(r.status===401?401:r.status===403?403:503);
 if(await r.json().catch(()=>null)!==true)throw denied();
}
export async function assertServiceRoleRequest(req,{publicOperation}={}){
 const state=req&&requests.get(req);
 if(!state)throw denied(401); // Lost/cloned request context NEVER becomes system/admin.
 if(!state.admin&&!publicOperations.has(publicOperation))throw denied(401);
 if(!state.checked){state.checked=(async()=>{const access=callerToken(state.headers);if(access)await verifyBusinessCaller(access);})();}
 await state.checked;
}
export async function guardPublicServiceRequest(req,res,publicOperation){
 try{captureBusinessRequest(req);await assertServiceRoleRequest(req,{publicOperation});return true;}
 catch(e){res.setHeader('Cache-Control','no-store');res.status(e.status||503).json({error:'Akses data aplikasi ditolak.'});return false;}
}
