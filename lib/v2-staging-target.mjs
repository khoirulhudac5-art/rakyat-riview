export const V2_STAGING_REF='tzjymntivwzxdhrxveoq';
export const V2_STAGING_URL='https://'+V2_STAGING_REF+'.supabase.co';
const denied=()=>Object.assign(Error('Konfigurasi staging V2 tidak terisolasi.'),{status:503});
export function businessSupabaseTarget(productionTarget,env=process.env){
 if(env.RR_V2_STAGING!=='1')return productionTarget;
 if(env.VERCEL_ENV==='production'||env.VERCEL_TARGET_ENV==='production'||env.SUPABASE_URL!==V2_STAGING_URL||env.BUYER_PILOT_ENABLED==='true'||env.BUYER_RESTRICTED_APP==='true'||env.ADMIN_GENERATE_LIVE_LOCAL==='true')throw denied();
 for(const key of ['BUYER_APP_ORIGIN','ADMIN_V2_ORIGIN','ADMIN_V2_READ_ORIGIN','CARD_PUBLIC_ORIGIN'])if(env[key]){
  let u;try{u=new URL(env[key]);}catch{throw denied();}
  const local=(u.protocol==='http:'||(u.protocol==='https:'&&env.RR_V2_STAGING_LOCAL_HTTPS==='1'))&&['127.0.0.1','localhost'].includes(u.hostname)&&!!u.port;
  const preview=u.protocol==='https:'&&/^rakyat-riview-[a-z0-9-]+-rakprem\.vercel\.app$/.test(u.hostname)&&!u.port;
  if(u.origin!==env[key]||u.username||u.password||(!local&&!preview))throw denied();
 }
 return V2_STAGING_URL;
}
// Explicit local/staging harness boundary. Never installed by production code.
export function stagingFetch(fetchImpl){
 return async(input,options={})=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(url.origin!==V2_STAGING_URL)throw Object.assign(Error('Non-staging network destination rejected before transport'),{code:'RR_STAGING_EGRESS_DENIED'});
  return fetchImpl(input,{...options,redirect:'error'});
 };
}
