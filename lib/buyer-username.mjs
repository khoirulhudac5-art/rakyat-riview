// Backend-only username authentication. No fake email or GoTrue signup.
// No browser JWT credentials; business RPCs derive UID from a revocable session.
import {randomBytes,createHmac,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {isIP} from 'node:net';
import {BuyerError,cookies,user as legacyUser,upstream} from './buyer-service.mjs';
import {serverApiHeaders} from './supabase-server-headers.mjs';
import {directReview} from '../pembeli/maps.mjs';
const scrypt=promisify(scryptCallback),N=32768,r=8,p=1;
export function username(value){
 if(typeof value!=='string'||! /^[A-Za-z0-9_.-]{4,32}$/.test(value.trim()))throw new BuyerError(400,'Username 4–32 karakter: huruf, angka, titik, garis bawah atau tanda minus.');
 return value.trim().toLowerCase();
}
export function password(value){if(typeof value!=='string'||value.length<8||value.length>256)throw new BuyerError(400,'Password harus 8–256 karakter.');return value;}
export async function hashPassword(value){const salt=randomBytes(16).toString('base64url'),hash=await scrypt(password(value),salt,64,{N,r,p,maxmem:64*1024*1024});return `scrypt$${N}$${r}$${p}$${salt}$${hash.toString('base64url')}`;}
export async function verifyPassword(value,encoded){
 if(typeof value!=='string'||value.length>256)return false;
 const parts=typeof encoded==='string'?encoded.split('$'):[];
 const valid=parts.length===6&&parts[0]==='scrypt'&&parts[1]===String(N)&&parts[2]==='8'&&parts[3]==='1'&&/^[A-Za-z0-9_-]{22}$/.test(parts[4])&&/^[A-Za-z0-9_-]{86}$/.test(parts[5]);
 const salt=valid?parts[4]:'0000000000000000000000',actual=await scrypt(value,salt,64,{N,r,p,maxmem:64*1024*1024}),expected=valid?Buffer.from(parts[5],'base64url'):Buffer.alloc(64);
 return timingSafeEqual(actual,expected)&&valid;
}
const cookieName=cfg=>(cfg.local?'':'__Host-')+'rr_buyer_u';
export function usernameCookie(value,cfg){return `${cookieName(cfg)}=${value||''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${value?86400*7:0}${cfg.local?'':'; Secure'}`;}
function sessionToken(req,cfg){const header=req.headers.cookie||'';if(typeof header!=='string'||header.length>24000)throw new BuyerError(401,'Sesi tidak valid.');const xs=header.split(';').map(x=>x.trim()).filter(x=>x.startsWith(cookieName(cfg)+'='));if(xs.length>1)throw new BuyerError(401,'Sesi tidak valid.');const v=xs[0]?.slice(cookieName(cfg).length+1);if(v&&!/^[A-Za-z0-9_-]{43}$/.test(v))throw new BuyerError(401,'Sesi tidak valid.');return v||null;}
function clientIP(req){const edge=req.headers['x-vercel-forwarded-for'];return process.env.VERCEL==='1'&&typeof edge==='string'&&isIP(edge)?edge:req.socket?.remoteAddress||'unknown';}
function validProfile(user){return user&&typeof user.id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(user.id)&&typeof user.username==='string'&&/^[a-z0-9_.-]{4,32}$/.test(user.username)&&user.authentication==='username'&&user.email===null;}
function publicProfile(user){if(!validProfile(user))throw new BuyerError(503,'Respons identitas akun tidak valid.');return{id:user.id,username:user.username,name:user.username,authentication:'username',has_password:true,email:null,email_verified:false,google:false};}
export function createUsernameHandler({rpc:customRpc}={}){
 return async(req,res,cfg)=>{
  const action=req.method==='GET'?req.query?.action:req.body?.action,body=req.body||{},secret=process.env.BUYER_USERNAME_SECRET;
  if(typeof secret!=='string'||secret.length<32)throw new BuyerError(503,'Konfigurasi sesi username belum siap.');
  const digest=(purpose,value)=>createHmac('sha256',secret).update(purpose+'\0'+value).digest('hex');
  const rpc=customRpc|| (async args=>{
   let response;try{response=await fetch(cfg.url+'/rest/v1/rpc/buyer_username_gateway',{method:'POST',redirect:'error',headers:serverApiHeaders(process.env.SUPABASE_SECRET_KEY,{'Content-Type':'application/json'}),body:JSON.stringify(args),signal:AbortSignal.timeout(12000)});}catch{throw new BuyerError(503,'Layanan akun belum tersedia.');}
   const data=await response.json().catch(()=>null);if(!response.ok)throw new BuyerError(503,'Migration akun username belum siap.');return data;
  });
  const call=async(operation,args={})=>{const data=await rpc({p_action:operation,p_args:args});if(data===null||!['object','boolean'].includes(typeof data)||Array.isArray(data)||operation!=='business'&&typeof data!=='object')throw new BuyerError(503,'Respons layanan akun tidak valid.');if(data?.error)throw new BuyerError(Number.isInteger(data.status)&&data.status>=400&&data.status<=599?data.status:503,String(data.error).slice(0,512));if(['throttle','logout','password'].includes(operation)&&Object.keys(data).length!==0)throw new BuyerError(503,'Konfirmasi layanan akun tidak valid.');return data;};
  const raw=sessionToken(req,cfg),hash=raw?digest('session',raw):null;
  // Once username mode is explicitly enabled, no email signup/recovery or OAuth
  // token exchange is accepted by this buyer API. Existing legacy sessions can
  // only attach a username through the separately authenticated link action.
  if(req.method==='POST'&&['signup','signin','link-username'].includes(action)){
   const name=username(body.username);password(body.password);
   const ip=clientIP(req);
   await call('throttle',{keys:[digest('rate-ip',String(ip)),digest('rate-name',name)]});
   const newRaw=randomBytes(32).toString('base64url'),session_hash=digest('session',newRaw);let result;
   if(action==='signin'){
    const found=await call('lookup',{username:name});if(!await verifyPassword(body.password,found?.password_hash))throw new BuyerError(401,'Username atau password tidak sesuai.');
    result=await call('login',{username:name,expected_hash:found.password_hash,session_hash});
   }else{
    let existing_uid=null;
    if(action==='link-username'){const previous=await legacyUser(req,cfg);if(!previous.user.email_verified||await upstream(cfg,'/rest/v1/rpc/rr_auth_only_business_allowed',{method:'POST',body:{},access:previous.access})!==true)throw new BuyerError(403,'Akun lama belum memenuhi otorisasi pembeli.');existing_uid=previous.user.id;}
    result=await call('register',{username:name,password_hash:await hashPassword(body.password),session_hash,existing_uid});
   }
   const profile=publicProfile(result?.user);
   res.setHeader('Set-Cookie',[usernameCookie(newRaw,cfg),...cookies(null,cfg)]);
   return res.status(200).json({success:true,signed_in:true,user:profile});
  }
  if(req.method==='POST'&&action==='signout'){
   if(hash)await call('logout',{session_hash:hash});res.setHeader('Set-Cookie',[usernameCookie(null,cfg),...cookies(null,cfg)]);return res.status(200).json({success:true});
  }
  if(!hash)throw new BuyerError(401,'Silakan masuk menggunakan username dan password.');
  const session=await call('session',{session_hash:hash});
  session.user=publicProfile(session?.user);
  if(req.method==='GET'&&action==='session')return res.status(200).json({user:session.user});
  if(req.method==='POST'&&action==='refresh')return res.status(200).json({success:true}); // DB expiry is authoritative; never silently extended.
  if(req.method==='POST'&&['update-password','set-password'].includes(action)){
   await call('throttle',{keys:[digest('rate-ip',String(clientIP(req))),digest('rate-name',session.user.username)]});
   const credential=await call('lookup',{username:session.user.username});
   if(!await verifyPassword(body.current_password,credential.password_hash))throw new BuyerError(401,'Password saat ini tidak sesuai.');
   await call('password',{session_hash:hash,expected_hash:credential.password_hash,password_hash:await hashPassword(body.password)});res.setHeader('Set-Cookie',usernameCookie(null,cfg));return res.status(200).json({success:true,message:'Password diubah. Silakan masuk kembali.'});
  }
  let operation=action,payload={};
  if(req.method==='GET'&&['cards','dashboard'].includes(action))operation='dashboard';
  else if(action==='analytics'){payload={days:Number(req.query?.days||body.days)||7,card:req.query?.card||body.card||null};}
  else if(req.method==='POST'&&['first-claim','update'].includes(action)){
   if(action==='first-claim'&&process.env.BUYER_FIRST_CLAIM_ENABLED!=='true')throw new BuyerError(503,'Aktivasi kartu belum diaktifkan.');
   if(typeof body.card_code!=='string'||!/^[A-Za-z0-9_-]{1,30}$/.test(body.card_code)||typeof body.business_name!=='string'||!body.business_name.trim()||body.business_name.trim().length>150||directReview(body.review_url)!==body.review_url)throw new BuyerError(400,'Informasi usaha atau link Google Review tidak valid.');
   payload={card_code:body.card_code,business_name:body.business_name.trim(),review_url:body.review_url};
  }else throw new BuyerError(400,'Aksi akun username tidak didukung.');
  const result=await call('business',{session_hash:hash,operation,payload});
  if(operation==='first-claim'){
   if(result?.success!==true)throw new BuyerError(result?.code==='rate_limited'?429:409,'Kartu belum dapat dihubungkan. Periksa kepemilikan dan status kartu.');
   return res.status(200).json({success:true,card_code:body.card_code});
  }
  if(operation==='update'){if(result!==true)throw new BuyerError(403,'Kartu tidak dapat diubah.');return res.status(200).json({success:true});}
  if(operation==='analytics')return res.status(200).json(result);
  if(!Array.isArray(result?.cards))throw new BuyerError(503,'Respons daftar kartu tidak valid.');
  return res.status(200).json({cards:result.cards,analytics:result.analytics||null,...(result.analytics&&!result.analytics.error?{analytics_scope:{days:7,card:'all'}}:{}),user:session.user,statistics:{available:true}});
 };
}
export const handleUsernameBuyer=createUsernameHandler();
