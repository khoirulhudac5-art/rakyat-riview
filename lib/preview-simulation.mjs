// Standalone synthetic backend. No application, Supabase or network imports.
import { randomBytes, createHash, createCipheriv, createDecipheriv, scryptSync, timingSafeEqual } from 'node:crypto';
const cookieName='__Host-rr_simulation';
const review='https://search.google.com/local/writereview?placeid=ChISimulationOnly123';
const seed=()=>({v:1,expires:Date.now()+7200000,nonce:randomBytes(12).toString('hex'),user:null,signedIn:false,admin:false,cards:[{card_code:'SIMTEST1',business_name:'',review_url:'',active:false,is_archived:false,scan_count:0},{card_code:'SIMTEST2',business_name:'',review_url:'',active:false,is_archived:false,scan_count:0}]});
function key(){return createHash('sha256').update(process.env.RR_SIMULATION_SIGNING_KEY).digest();}
function seal(value){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(),iv);return Buffer.concat([iv,c.update(JSON.stringify(value)),c.final(),c.getAuthTag()]).toString('base64url');}
function unseal(value){if(typeof value!=='string'||value.length>6500||!/^[A-Za-z0-9_-]+$/.test(value))throw Error('Invalid token');const b=Buffer.from(value,'base64url'),c=createDecipheriv('aes-256-gcm',key(),b.subarray(0,12));c.setAuthTag(b.subarray(-16));const data=JSON.parse(Buffer.concat([c.update(b.subarray(12,-16)),c.final()]).toString());if(data.expires<Date.now()||data.v!==1)throw Error('Expired');return data;}
export function simulationEnabled(req){
 const e=process.env,host=req.headers?.host;
 return e.VERCEL_ENV==='preview' && (!e.VERCEL_TARGET_ENV||e.VERCEL_TARGET_ENV==='preview') && e.RR_PREVIEW_SIMULATION==='1' &&
  typeof e.RR_SIMULATION_SIGNING_KEY==='string' && e.RR_SIMULATION_SIGNING_KEY.length>=32 &&
  /^[a-z0-9-]+\.vercel\.app$/.test(e.VERCEL_URL||'') && e.VERCEL_URL!=='rakyat-riview.vercel.app' && host===e.VERCEL_URL &&
  !Object.keys(e).some(k=>(k.startsWith('SUPABASE_')||['ADMIN_PASSWORD','ADMIN_V2_PASSWORD','ADMIN_SESSION_SECRET','ADMIN_V2_SESSION_SECRET'].includes(k))&&e[k]);
}
export async function simulate(entry,req,res){
 res.setHeader('Cache-Control','private, no-store');res.setHeader('X-RR-Simulation','1');
 const send=(status,data)=>res.status(status).json({...data,simulation:true,mode:'synthetic'});
 if(!simulationEnabled(req))return send(503,{error:'Simulasi terkunci: wajib Preview, hostname dan konfigurasi khusus tanpa kredensial production.'});
 if(!['GET','POST'].includes(req.method))return send(405,{error:'Metode tidak diizinkan.'});
 if(req.method==='POST'&&(req.headers.origin!=='https://'+process.env.VERCEL_URL||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')||!['same-origin','same-site'].includes(req.headers['sec-fetch-site']||'same-origin')))return send(403,{error:'Origin simulasi ditolak.'});
 const values=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(cookieName+'='));
 let state=seed();if(values.length===1){try{state=unseal(values[0].slice(cookieName.length+1));}catch{}}
 const save=()=>{const encoded=seal(state);if(encoded.length>3700)throw Error('Simulation storage full');res.setHeader('Set-Cookie',`${cookieName}=${encoded}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=7200`);};
 const body=req.body||{},action=req.method==='GET'?req.query?.action:body.action;
 const current=()=>state.user?{id:state.user.id,email:state.user.email,name:'Penguji Sintetis',pending_activation:state.user.pending}:null;
 const adminEntries=['v2-admin','admin-v2-readonly','admin-create-v2','admin-reset-v2','admin-set-v2-ready','admin-recover-v2-owner','admin-v2-cards','admin-session','admin-login','admin-logout','create-card','list-cards'];
 try{
  if(adminEntries.includes(entry)){
   const a=entry==='admin-login'?'login':entry==='admin-logout'?'logout':action;
   const meta={read_only:false,capabilities:{list:true,create:false,reset:false,audit:true,archive:true},production_urls_available:true};
   if(a==='login'&&req.method==='POST'){if(body.password!=='demo-admin')return send(401,{...meta,error:'Sandi simulasi: demo-admin'});state.admin=true;save();return send(200,{...meta,authenticated:true});}
   if(!state.admin)return send(401,{...meta,error:'Masuk ke admin simulasi terlebih dahulu.'});
   if(a==='logout'){state.admin=false;save();return send(200,{success:true});}
   if(req.method==='GET'&&['cards','audit','session',undefined].includes(a))return send(200,{...meta,authenticated:true,cards:state.cards.map(c=>({...c,owner_id:c.active?state.user?.id:null,owner_label:c.active?'Penguji Sintetis':null,claim_mode:'google_first_claim',inventory_state:c.active?'claimed':'ready',activation_revision:1,card_url:'/r/'+c.card_code})),events:[]});
   if(req.method==='POST'&&['archive','restore','unarchive'].includes(a)){const card=state.cards.find(c=>c.card_code===body.card_code);if(!card)return send(404,{error:'Hanya SIMTEST1/SIMTEST2 tersedia.'});card.is_archived=a==='archive';save();return send(200,{...meta,success:true,card_code:card.card_code,is_archived:card.is_archived});}
   return send(405,{error:'Operasi admin ini tidak disimulasikan.'});
  }
  if(['card-redirect','pilot-redirect'].includes(entry)){
   const card=state.cards.find(c=>c.card_code===req.query?.code);
   if(!card)return send(404,{error:'QR/NFC nyata tidak tersedia pada simulasi.'});
   if(card.active){card.scan_count++;save();}
   res.setHeader('Location',card.active?'/simulation-scan?card='+card.card_code:'/pembeli/mulai?card='+card.card_code);return res.status(302).end();
  }
  if(entry==='convert-review'){
   if(req.method!=='POST')return send(405,{error:'Gunakan POST.'});
   let u;try{u=new URL(body.maps_url);}catch{return send(400,{error:'Link tidak valid.'});}
   if(u.protocol!=='https:'||u.username||u.password||u.port||!['maps.app.goo.gl','maps.google.com','google.com','www.google.com','search.google.com'].includes(u.hostname))return send(400,{error:'Gunakan link Google Maps sintetis.'});
   return send(200,{review_url:review,place_id:'ChISimulationOnly123',verification:'simulated'});
  }
  if(entry==='buyer-status'){
   const card=state.cards.find(c=>c.card_code===req.query?.card);if(!card)return send(404,{error:'Gunakan kartu sintetis SIMTEST1 atau SIMTEST2.'});
   return send(200,{code:card.card_code,activation_state:card.active?'active':'inactive',claim_allowed:!card.active});
  }
  if(entry!=='buyer')return send(403,{error:'Endpoint legacy/OAuth nyata diblokir. Gunakan alur email simulasi V2.'});
  if(req.method==='GET'&&action==='mode')return send(200,{real_auth:false,product_preview:true,activation_flow:'first_claim',card_access:'synthetic'});
  if(req.method==='POST'&&action==='signup'){
   if(typeof body.email!=='string'||!/^[-a-zA-Z0-9._+]{1,50}@example\.test$/.test(body.email)||typeof body.password!=='string'||body.password.length<8||body.password.length>80)return send(400,{error:'Gunakan email sintetis penguji@example.test dan password tes minimal 8 karakter. Jangan gunakan data pribadi.'});
   if(!state.cards.some(c=>c.card_code===body.card_code)&&body.card_code)return send(400,{error:'Kartu bukan kartu simulasi.'});
   if(state.user)return send(409,{error:'Akun simulasi sudah ada pada browser ini. Silakan masuk.'});
   const salt=randomBytes(12).toString('hex');state.user={id:'sim-user-'+randomBytes(6).toString('hex'),email:body.email.toLowerCase(),salt,hash:scryptSync(body.password,salt,32).toString('hex'),verified:false,pending:{card_code:body.card_code||'',business_name:String(body.business_name||'').slice(0,150),review_url:review}};save();
   return send(200,{signed_in:false,verification_simulated:true,simulation_mail_url:'/simulation-mail',message:'Tidak ada email dikirim. Buka kotak masuk simulasi.'});
  }
  if(req.method==='GET'&&action==='simulation-mail'){
   if(!state.user)return send(404,{error:'Daftarkan akun sintetis terlebih dahulu.'});
   const token=seal({...state,purpose:'verify'});return send(200,{email:state.user.email,callback_url:'/pembeli/auth-callback#access_token=sim.'+token+'&expires_in=7200',message:'SIMULASI EMAIL — tidak dikirim ke Gmail.'});
  }
  if(req.method==='POST'&&action==='exchange-session'){
   if(typeof body.access_token!=='string'||!body.access_token.startsWith('sim.'))return send(401,{error:'Token Supabase/production tidak diterima.'});
   let restored;try{restored=unseal(body.access_token.slice(4));}catch{return send(401,{error:'Tautan simulasi tidak valid atau kedaluwarsa.'});}
   if(restored.purpose!=='verify'||!restored.user)return send(401,{error:'Tautan simulasi ditolak.'});
   delete restored.purpose;state=restored;state.user.verified=true;state.signedIn=true;save();return send(200,{success:true,user:current()});
  }
  if(req.method==='POST'&&action==='signin'){
   const u=state.user;if(!u||typeof body.password!=='string'||body.password.length>80||String(body.email).toLowerCase()!==u.email||!timingSafeEqual(scryptSync(body.password,u.salt,32),Buffer.from(u.hash,'hex')))return send(401,{error:'Email/password simulasi tidak sesuai. Akun hanya tersimpan pada browser ini.'});
   if(!u.verified)return send(403,{error:'Buka verifikasi email simulasi terlebih dahulu.'});state.signedIn=true;save();return send(200,{success:true,user:current()});
  }
  if(req.method==='POST'&&action==='signout'){state.signedIn=false;save();return send(200,{success:true});}
  if(!state.signedIn||!state.user?.verified)return send(401,{error:'Masuk melalui akun simulasi yang sudah diverifikasi.'});
  if(['session','refresh'].includes(action))return send(200,{success:true,user:current()});
  if((req.method==='GET'&&['cards','dashboard','analytics'].includes(action))||(req.method==='POST'&&action==='analytics')){
   const selected=body.card||req.query?.card||'all';
   const cards=state.cards.filter(c=>c.active&&(action!=='analytics'||selected==='all'||c.card_code===selected)),total=cards.reduce((sum,c)=>sum+c.scan_count,0),analytics={total_cards:cards.length,total_scans:total,scans_today:total,period_days:[7,30,90].includes(Number(body.days))?Number(body.days):7,chart_data:[{date:new Date().toISOString().slice(0,10),day_label:'SIMULASI',count:total}]};
   return send(200,{user:current(),cards,analytics,...analytics,statistics:{available:true,synthetic:true,visits:total,redirects:total,series:[]}});
  }
  if(req.method==='POST'&&['first-claim','update'].includes(action)){
   const card=state.cards.find(c=>c.card_code===body.card_code);if(!card)return send(403,{error:'Kartu di luar simulasi ditolak.'});
   if(typeof body.business_name!=='string'||!body.business_name.trim()||body.business_name.length>150||body.review_url!==review)return send(400,{error:'Lengkapi nama usaha dan konversi link simulasi.'});
   if(action==='update'&&!card.active)return send(403,{error:'Kartu belum dimiliki.'});
   card.business_name=body.business_name.trim();card.review_url=review;card.active=true;save();return send(200,{success:true,card_code:card.card_code});
  }
  return send(405,{error:'Operasi ini tidak disimulasikan.'});
 }catch{return send(400,{error:'Data simulasi tidak dapat diproses. Batas cookie mungkin tercapai; gunakan nama pendek.'});}
}
