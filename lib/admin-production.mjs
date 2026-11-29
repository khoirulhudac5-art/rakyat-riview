import {archiveCard,restoreArchivedCard,readArchive} from './admin-archive.mjs';
import {businessSupabaseTarget} from './v2-staging-target.mjs';
import {serverApiHeaders} from './supabase-server-headers.mjs';
// Production admin facade with read and write capabilities.
import {createHmac,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {createAdminReadonly,supabaseAdminReadPage} from './admin-readonly.mjs';
import {passwordsMatch} from './admin-session.mjs';
import {generateUniqueCardCodes} from './card-code.mjs';
import {assertServiceRoleRequest} from './service-role-boundary.mjs';
import {hashPassword} from './buyer-username.mjs';
const origin='https://rakyat-riview.vercel.app',cookieName='__Host-rr_admin_v2',seconds=1800;
const productionTarget='https://svuagnobufhfpgzmsyxx.supabase.co';
const target=()=>businessSupabaseTarget(productionTarget);
const fail=(status,message)=>Object.assign(Error(message),{status});
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

export function normalizeAdminSupabaseUrl(value){
 if(typeof value!=='string')return null;
 try{const u=new URL(value);return u.protocol==='https:'&&u.origin===target()&&u.pathname==='/'&&!u.username&&!u.password&&!u.search&&!u.hash&&(value===target()||value===target()+'/')?u.origin:null;}catch{return null;}
}

export function getAdminV2Password(env=process.env){
 if(typeof env.ADMIN_V2_PASSWORD==='string'&&!!env.ADMIN_V2_PASSWORD)return env.ADMIN_V2_PASSWORD;
 if(typeof env.ADMIN_PASSWORD==='string'&&!!env.ADMIN_PASSWORD)return env.ADMIN_PASSWORD;
 return '';
}

export function getAdminV2SigningSecret(env=process.env){
 if(typeof env.ADMIN_V2_SESSION_SECRET==='string'&&!!env.ADMIN_V2_SESSION_SECRET)return env.ADMIN_V2_SESSION_SECRET;
 if(typeof env.ADMIN_SESSION_SECRET==='string'&&!!env.ADMIN_SESSION_SECRET)return env.ADMIN_SESSION_SECRET;
 return '';
}

export function isAllowedAdminOrigin(value){
 if(!value||typeof value!=='string')return false;
 if(process.env.RR_V2_STAGING==='1'){
  try{businessSupabaseTarget(process.env.SUPABASE_URL);const expected=new URL(process.env.ADMIN_V2_ORIGIN);return value===expected.origin||value===expected.host;}catch{return false;}
 }
 let parsed;
 try{parsed=new URL(value).host;}catch{parsed=value;}
 if(value==='rakyat.reviews'||value==='https://rakyat.reviews')return true;
 if(parsed==='rakyat-riview.vercel.app')return true;
 if(/^rakyat-riview(-[a-z0-9_-]+)?\.vercel\.app$/i.test(parsed))return true;
 if(process.env.ADMIN_V2_READONLY_LOCAL==='true'&&(['localhost','127.0.0.1'].includes(parsed.split(':')[0])||/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(value)))return true;
 return false;
}

export function adminConfigurationChecks(env=process.env){
 const password=getAdminV2Password(env);
 const sessionSecret=getAdminV2SigningSecret(env);
 return {
  production_enabled:env.ADMIN_V2_PRODUCTION_ENABLED==='true'||env.ADMIN_V2_READONLY_PRODUCTION==='true',
  origin_matches:isAllowedAdminOrigin(env.ADMIN_V2_ORIGIN),
  read_contract_enabled:env.ADMIN_V2_READ_CONTRACT_READY==='true',
  supabase_target_valid:normalizeAdminSupabaseUrl(env.SUPABASE_URL)!==null,
  server_key_present:typeof env.SUPABASE_SECRET_KEY==='string'&&!!env.SUPABASE_SECRET_KEY&&!env.SUPABASE_SECRET_KEY.startsWith('sb_publishable_'),
  admin_password_present:!!password,
  admin_password_policy:typeof password==='string'&&password.length>=16&&!/^(demo-admin|test-only-password|password|changeme)$/i.test(password),
  signing_secret_present:typeof sessionSecret==='string'&&!!sessionSecret,
  signing_secret_policy:typeof sessionSecret==='string'&&Buffer.byteLength(sessionSecret)>=32&&!/^(demo|test|example|changeme)/i.test(sessionSecret)
 };
}

let lastGuardFailure='';
function configuration(){
 const env=process.env,checks=adminConfigurationChecks(env);
 if(!Object.values(checks).every(Boolean)){
  const signature=JSON.stringify(checks);
  if(signature!==lastGuardFailure){console.error(JSON.stringify({event:'admin_v2_configuration_guard_failed',category:'ADMIN_CONFIG_UNAVAILABLE',checks}));lastGuardFailure=signature;}
  throw fail(503,'Admin V2 production belum dikonfigurasi. Akses tetap tertutup.');
 }
 lastGuardFailure='';
 return env;
}

function validateRequest(req){
 configuration();
 const host=req.headers.host;
 const reqOrigin=req.headers.origin;
 if(!host||!isAllowedAdminOrigin(host)||(reqOrigin&&!isAllowedAdminOrigin(reqOrigin))||(req.headers['sec-fetch-site']&&!['same-origin','none'].includes(req.headers['sec-fetch-site'])))throw fail(403,'Permintaan Admin harus berasal dari website yang sama.');
 if(!['GET','POST'].includes(req.method))throw fail(405,'Metode tidak diizinkan.');
 if(req.method==='POST'){
  let trustedSource=false;
  try{
   const officialHosts=['rakyat.reviews','rakyat-riview.vercel.app'];
   const expected=process.env.RR_V2_STAGING!=='1'&&officialHosts.includes(host)
    ?'https://'+host:new URL(process.env.ADMIN_V2_ORIGIN).origin;
   if(reqOrigin!==undefined&&reqOrigin!=='')trustedSource=typeof reqOrigin==='string'&&reqOrigin===expected;
   else if(typeof req.headers.referer==='string'){
    const referer=new URL(req.headers.referer);
    trustedSource=!referer.username&&!referer.password&&referer.origin===expected;
   }
  }catch{ /* Missing/malformed source is rejected; never inferred from Host. */ }
  if(!trustedSource||req.headers['x-admin-request']!=='1'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw fail(403,'Permintaan tidak diizinkan.');
 }
 if(req.method==='POST'&&Buffer.byteLength(JSON.stringify(req.body||{}))>4096)throw fail(413,'Permintaan terlalu besar.');
}

const sign=payload=>createHmac('sha256',getAdminV2SigningSecret(configuration())).update(payload).digest('base64url');

function cookie(clear=false,now=Date.now()){
 let value='';if(!clear){const iat=Math.floor(now/1000),payload=Buffer.from(JSON.stringify({aud:'rr-admin-v2-readonly',iat,exp:iat+seconds,nonce:randomBytes(24).toString('base64url')})).toString('base64url');value=payload+'.'+sign(payload);}
 return `${cookieName}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${clear?0:seconds}`;
}

function requireSession(req,res,meta){
 try{
  const entries=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(cookieName+'='));if(entries.length!==1)throw Error();
  const token=entries[0].slice(cookieName.length+1);if(token.length>1024)throw Error();const [payload,sig,...extra]=token.split('.');if(extra.length||!payload||!sig)throw Error();const expected=sign(payload);
  if(sig.length!==expected.length||!timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))throw Error();
  const session=JSON.parse(Buffer.from(payload,'base64url')),now=Math.floor(Date.now()/1000);
  if(session.aud!=='rr-admin-v2-readonly'||!Number.isInteger(session.iat)||!Number.isInteger(session.exp)||session.iat>now||session.exp<=now||session.exp-session.iat!==seconds||!/^[A-Za-z0-9_-]{32}$/.test(session.nonce))throw Error();return true;
 }catch{res.setHeader('Set-Cookie',cookie(true));res.status(401).json({error:'Silakan masuk sebagai Admin.',...(meta||{})});return false;}
}

export async function supabaseAdminRpc(fnName,args,req){
 await assertServiceRoleRequest(req);
 const key=process.env.SUPABASE_SECRET_KEY;
 if(!key)throw Object.assign(Error('Layanan database belum dikonfigurasi.'),{status:503});
 const headers={apikey:key,'Content-Type':'application/json'};
 if(!key.startsWith('sb_secret_')){
  let role;try{role=JSON.parse(Buffer.from(key.split('.')[1]||'','base64url')).role;}catch{}
  if(role!=='service_role')throw Object.assign(Error('Kunci otorisasi database tidak valid.'),{status:503});
  headers.Authorization='Bearer '+key;
 }
 const url=new URL(`${target()}/rest/v1/rpc/${fnName}`);
 let response;
 try{
  response=await fetch(url,{method:'POST',headers,body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(20000)});
 }catch{
  throw Object.assign(Error('Layanan database belum dapat dihubungi.'),{status:502});
 }
 if(!response.ok){
  let errBody=null;try{errBody=await response.json();}catch{}
  throw Object.assign(Error(errBody?.message||'Operasi database belum dapat diselesaikan.'),{status:response.status===400?409:503,details:errBody});
 }
 return await response.json();
}

export function createProductionAdmin({readPage=supabaseAdminReadPage,invokeRpc=supabaseAdminRpc,now=Date.now}={}){
 const attempts=new Map();
 function verifyAdminPassword(req,res){
  const time=now();for(const [k,v] of attempts)if(v.until<=time)attempts.delete(k);
  const ip=req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'unknown';
  const key=createHmac('sha256',getAdminV2SigningSecret(configuration())).update(String(ip)).digest('hex'),entry=attempts.get(key);
  if((entry?.count||0)>=5||attempts.size>=2048){res.setHeader('Retry-After','900');res.status(429).json({error:'Terlalu banyak percobaan. Coba lagi setelah 15 menit.'});return null;}
  const password=req.body?.password;
  if(typeof password!=='string'||password.length>256||!passwordsMatch(password,getAdminV2Password(configuration()))){
   attempts.set(key,{count:(entry?.count||0)+1,until:entry?.until||time+900000});res.status(401).json({error:'Password salah.'});return null;
  }
  attempts.delete(key);return {time};
 }
 async function login(req,res){
  const verified=verifyAdminPassword(req,res);if(!verified)return;
  res.setHeader('Set-Cookie',cookie(false,verified.time));return res.status(200).json({success:true});
 }
 function logout(req,res){res.setHeader('Set-Cookie',cookie(true));return res.status(200).json({success:true});}

 async function handleCreate(req,res){
  const {quantity,request_id}=req.body||{};
  if(!Number.isInteger(quantity)||(quantity<1||quantity>1000)||!uuid(request_id)){
   return res.status(400).json({error:'Jumlah kartu harus integer 1 sampai 1000 dengan UUID batch yang valid.',request_id,creation_state:'not_started'});
  }
  const codes=generateUniqueCardCodes(quantity);
  const cardsData=codes.map(card_code=>{
    const activation_code=String(Math.floor(100000+Math.random()*900000));
    const activation_hash=createHash('sha256').update(activation_code).digest('hex');
    return {card_code,activation_code,activation_hash};
  });
  const cardsPayload=cardsData.map(c=>({card_code:c.card_code}));
  const actor=process.env.ADMIN_OPERATOR_ID||'admin:production-operator';
  try{
   const result=await invokeRpc('admin_generate_v2_cards_direct',{
    p_request_id:request_id,
    p_quantity:quantity,
    p_cards:cardsPayload,
    p_actor:actor
   },req);
   if(result?.success===false&&result.batch_id===request_id&&result.creation_state==='not_started'&&['BATCH_SYSTEM_LIMIT','INVENTORY_CAPACITY_REACHED','CARD_CODE_COLLISION'].includes(result.code)){
    return res.status(409).json({success:false,request_id,creation_state:'not_started',code:result.code,error:result.code==='CARD_CODE_COLLISION'?'Kode kartu bertabrakan. Tidak ada kartu baru disimpan; coba lagi.':'Jumlah kartu melebihi kapasitas inventaris atau batas batch yang berlaku. Tidak ada kartu baru disimpan.'});
   }
   if(result?.success!==true||result.batch_id!==request_id||!Array.isArray(result.cards)||result.cards.length!==quantity){
    throw Error('Hasil pembuatan belum dapat dikonfirmasi.');
   }
   const returnedCodes=result.cards.map(c=>c?.card_code);
   if(new Set(returnedCodes).size!==quantity||returnedCodes.some(c=>typeof c!=='string'||!/^[A-Za-z0-9_-]{8,30}$/.test(c)))throw Error('Identitas batch belum dapat dikonfirmasi.');
   const replay=result.idempotent===true||returnedCodes.some((c,i)=>c!==cardsData[i].card_code);
   const confirmedCards=replay?returnedCodes.map(card_code=>({card_code})):cardsData;
   const key=process.env.SUPABASE_SECRET_KEY;
   if(key&&!replay){
    const headers=serverApiHeaders(key,{'Content-Type':'application/json'});
    try{
     await fetch(`${target()}/rest/v1/buyer_card_activation`,{
      method:'POST',
      headers:{...headers,Prefer:'resolution=merge-duplicates'},
      body:JSON.stringify(cardsData.map(c=>({card_code:c.card_code,token_hash:c.activation_hash})))
     });
    }catch{}
    try{
     await fetch(`${target()}/rest/v1/card_activation`,{
      method:'POST',
      headers:{...headers,Prefer:'resolution=ignore-duplicates'},
      body:JSON.stringify(cardsData.map(c=>({card_code:c.card_code,activation_code_hash:c.activation_hash})))
     });
    }catch{}
   }
   const host=(req.headers&&(req.headers['x-forwarded-host']||req.headers.host))||'';
   const proto=(req.headers&&req.headers['x-forwarded-proto'])||'https';
   const reqOrigin=host?`${proto}://${host}`:(process.env.CARD_PUBLIC_ORIGIN||origin);
   const publicOrigin=process.env.RR_V2_STAGING==='1'?reqOrigin:'https://rakyat.reviews';
   const cards=confirmedCards.map((c)=>{
    const url=`${publicOrigin}/r/${c.card_code}`;
    return {
     card_code:c.card_code,
     activation_code:c.activation_code,
     card_url:url,
     qr_url:url,
     nfc_url:url
    };
   });
   return res.status(200).json({success:true,batch_id:request_id,cards,recovered:replay,activation_codes_available:!replay});
  }catch(e){
   return res.status(e?.status||503).json({
    success:false,
    request_id,
    error:e?.message||'Pembuatan kartu V2 belum dapat diproses.'
   });
  }
 }

 async function handleReissue(req,res){
  const {card_code}=req.body||{};
  if(!card_code||!/^[A-Za-z0-9_-]{24}$/.test(card_code)){
   return res.status(400).json({error:'Kode kartu tidak valid.'});
  }
  const secret=randomBytes(24).toString('base64url');
  const hash=createHash('sha256').update(secret).digest('hex');
  const actor=process.env.ADMIN_OPERATOR_ID||'admin:production-operator';
  try{
   const ok=await invokeRpc('admin_reissue_v2_activation_token',{
    p_card_code:card_code,
    p_new_token_hash:hash,
    p_actor:actor
   },req);
   if(ok!==true){
    return res.status(409).json({error:'Token aktivasi tidak dapat diterbitkan ulang. Pastikan kartu ada dan belum pernah diaktivasi.'});
   }
   const host=(req.headers&&(req.headers['x-forwarded-host']||req.headers.host))||'';
   const proto=(req.headers&&req.headers['x-forwarded-proto'])||'https';
   const reqOrigin=host?`${proto}://${host}`:(process.env.CARD_PUBLIC_ORIGIN||origin);
   const publicOrigin=process.env.RR_V2_STAGING==='1'?reqOrigin:'https://rakyat.reviews';
   const actUrl=`${publicOrigin}/pembeli/mulai.html?card=${encodeURIComponent(card_code)}&token=${encodeURIComponent(secret)}`;
   return res.status(200).json({
    success:true,
    card_code,
    activation_token:secret,
    activation_url:actUrl
   });
  }catch(e){
   return res.status(e?.status||503).json({error:e?.message||'Penerbitan ulang token aktivasi gagal.'});
  }
 }

 async function handleArchive(req,res){
  await assertServiceRoleRequest(req);
  await archiveCard({url:target(),key:process.env.SUPABASE_SECRET_KEY},req.body?.card_code);
  return res.status(200).json({success:true,card_code:req.body.card_code,is_archived:true});
 }
 async function handleRestore(req,res){
  await assertServiceRoleRequest(req);
  await restoreArchivedCard({url:target(),key:process.env.SUPABASE_SECRET_KEY},req.body?.card_code);
  return res.status(200).json({success:true,card_code:req.body.card_code,is_archived:false});
 }

 async function handlePermanentDelete(req,res){
  await assertServiceRoleRequest(req);
  const {card_code,confirm_card_code,request_id}=req.body||{};
  if(typeof card_code!=='string'||!/^[A-Za-z0-9_-]{1,30}$/.test(card_code)||confirm_card_code!==card_code||!uuid(request_id))return res.status(400).json({error:'Identitas dan konfirmasi kartu tidak valid.'});
  if(!verifyAdminPassword(req,res))return;
  const archived=await readArchive({url:target(),key:process.env.SUPABASE_SECRET_KEY});
  if(!archived.some(row=>row.card_code===card_code))return res.status(409).json({error:'Hanya kartu berstatus Arsip yang dapat dihapus permanen.'});
  let result;
  try{
   // Password is checked here, never forwarded to SQL, audit, or logging.
   // The reviewed RPC must lock/recheck archive state and own the whole deletion.
   result=await invokeRpc('admin_delete_archived_v2_card',{p_card_code:card_code,p_request_id:request_id,p_actor:process.env.ADMIN_OPERATOR_ID||'admin:production-operator'},req);
  }catch(error){
   if(error.details?.code==='P4A01')return res.status(409).json({error:'Kartu memiliki referensi historis/control yang dilindungi. Gunakan Arsip.'});
   if(error.details?.code==='42501')return res.status(403).json({error:'Operasi Hapus Permanen tidak diizinkan.'});
   if(error.details?.code==='P4C01')return res.status(503).json({error:'Checkpoint keamanan Admin belum valid. Penghapusan diblokir.'});
   if(error.details?.code==='55000')return res.status(409).json({error:'Status atau dependensi kartu berubah. Muat ulang sebelum mencoba lagi.'});
   return res.status(503).json({error:'Hapus Permanen belum tersedia atau belum dapat diverifikasi. RPC database harus ditinjau dan dipasang terlebih dahulu.'});
  }
  if(result?.success!==true||result.deleted!==true||result.card_code!==card_code||result.request_id!==request_id)return res.status(503).json({error:'Hasil penghapusan belum dapat diverifikasi. Muat ulang inventaris; jangan mengulangi penghapusan otomatis.'});
  return res.status(200).json({success:true,deleted:true,card_code,request_id});
 }


 function resetProof(payload){return createHmac('sha256',getAdminV2SigningSecret(configuration())).update('rr-card-password\0'+payload).digest('base64url');}
 function adminCookieBinding(req){const value=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='));return createHash('sha256').update(value||'').digest('hex');}
 async function handleBuyerPassword(req,res){
  await assertServiceRoleRequest(req);
  const lookup=req.method==='GET',code=lookup?req.query?.card_code:req.body?.card_code;
  if(typeof code!=='string'||!/^[A-Za-z0-9_-]{1,30}$/.test(code))return res.status(400).json({error:'Kode kartu tidak valid.'});
  let expected=null,hash=null;
  if(!lookup){
   if(!verifyAdminPassword(req,res))return;
   try{
    const token=req.body?.reset_context;if(typeof token!=='string'||token.length>2048)throw Error();
    const [payload,sig,...rest]=token.split('.'),want=resetProof(payload);if(rest.length||sig?.length!==want.length||!timingSafeEqual(Buffer.from(sig),Buffer.from(want)))throw Error();
    const ctx=JSON.parse(Buffer.from(payload,'base64url'));const now=Math.floor(Date.now()/1000);
    if(ctx.card!==code||!uuid(ctx.owner)||ctx.session!==adminCookieBinding(req)||!Number.isInteger(ctx.exp)||ctx.exp<=now||ctx.exp>now+300)throw Error();expected=ctx.owner;
   }catch{return res.status(409).json({error:'Identitas pemilik berubah atau konfirmasi kedaluwarsa. Buka ulang Detail Kartu.'});}
   try{hash=await hashPassword(req.body?.new_password);}catch{return res.status(400).json({error:'Password baru harus 8?256 karakter.'});}
  }
  let result;
  try{result=await invokeRpc('admin_card_buyer_password',{p_card_code:code,p_password_hash:hash,p_expected_owner:expected,p_actor:lookup?null:process.env.ADMIN_OPERATOR_ID||'admin:production-operator'},req);}
  catch{return res.status(503).json({error:'Layanan akun kartu belum tersedia. Jangan mengulangi reset otomatis.'});}
  if(result?.conflict)return res.status(409).json({error:'Pemilik kartu berubah. Buka ulang Detail Kartu.'});
  if(result?.found===false)return res.status(200).json({success:true,available:false,card_code:code,reason:'NO_ACTIVE_USERNAME_ACCOUNT',message:'Kartu belum terhubung ke akun username aktif. Reset Password tidak tersedia untuk kartu ini.'});
  if(result?.card_code!==code||!uuid(result?.owner_id)||!/^[a-z0-9_.-]{4,32}$/.test(result?.username)||(!lookup&&(result.reset!==true||result.owner_id!==expected)))return res.status(503).json({error:'Identitas pemilik belum dapat diverifikasi.'});
  const context=lookup?Buffer.from(JSON.stringify({card:code,owner:result.owner_id,session:adminCookieBinding(req),exp:Math.floor(Date.now()/1000)+300})).toString('base64url'):null;
  return res.status(200).json({success:true,available:true,card_code:code,owner_id:result.owner_id,username:result.username,...(lookup?{reset_context:context+'.'+resetProof(context)}:{reset:true})});
 }

 const readonly=createAdminReadonly({
  readPage,
  validateRequest,
  loginHandler:login,
  logoutHandler:logout,
  requireSession,
  generateEnabled:process.env.ADMIN_V2_GENERATE_ENABLED==='true',
  createHandler:handleCreate,
  reissueHandler:handleReissue,
  archiveHandler:handleArchive,
  restoreHandler:handleRestore,
  deleteHandler:handlePermanentDelete,
  buyerPasswordHandler:handleBuyerPassword
 });

 return async(req,res)=>{
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
  return readonly(req,res);
 };
}

export default createProductionAdmin();
