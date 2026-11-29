// Archive registry only: never deletes cards, ownership, scans, or accounts.
import {serverApiHeaders} from './supabase-server-headers.mjs';
export const ARCHIVE_BATCH_ID='a0000000-0000-0000-0000-000000000001';
const validCode=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,30}$/.test(v);
const unavailable=()=>Object.assign(Error('Registry arsip belum dapat diverifikasi. Muat ulang; daftar parsial tidak ditampilkan.'),{status:502});
async function call(cfg,path,options={}){
 if(!cfg.key)throw unavailable();
 try{return await fetch(cfg.url+'/rest/v1/'+path,{method:'GET',...options,headers:serverApiHeaders(cfg.key,{'Content-Type':'application/json',...options.headers}),redirect:'error',signal:AbortSignal.timeout(10000)});}catch{throw unavailable();}
}
export async function readArchive(cfg){
 const rows=[];
 for(let offset=0;offset<10000;){
  const r=await call(cfg,`buyer_card_batch_items?request_id=eq.${ARCHIVE_BATCH_ID}&select=card_code,ordinal&order=ordinal.asc,card_code.asc&limit=200&offset=${offset}`,{headers:{Prefer:'count=exact'}});
  if(!r.ok)throw unavailable();const page=await r.json().catch(()=>null);
  if(!Array.isArray(page)||page.length>200||page.some(x=>!validCode(x?.card_code)||!Number.isSafeInteger(x.ordinal)||x.ordinal<1))throw unavailable();
  if(page.length===0)return rows;
  rows.push(...page);offset+=page.length;
  // Do not treat a short page as EOF: PostgREST may cap rows below our limit.
  const range=r.headers?.get('content-range'),total=range?.match(/\/(\d+)$/)?.[1];
  if(total!==undefined&&rows.length===Number(total))return rows;
 }
 throw unavailable();
}
export async function archiveCard(cfg,card_code){
 if(!validCode(card_code))throw Object.assign(Error('Kode kartu tidak valid.'),{status:400});
 const batch=await call(cfg,'buyer_card_batch',{method:'POST',headers:{Prefer:'resolution=ignore-duplicates'},body:JSON.stringify({request_id:ARCHIVE_BATCH_ID,quantity:0,actor:'admin:archive_registry'})});
 if(!batch.ok)throw unavailable();
 // Production PK is (request_id, ordinal). Never upsert: a collision must not
 // overwrite another archived card. Re-read and retry bounded unique conflicts.
 for(let attempt=0;attempt<4;attempt++){
  const rows=await readArchive(cfg);if(rows.some(x=>x.card_code===card_code))return;
  const ordinal=rows.reduce((n,x)=>Math.max(n,x.ordinal),0)+1;
  if(ordinal>2147483647)throw unavailable();
  const r=await call(cfg,'buyer_card_batch_items',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({request_id:ARCHIVE_BATCH_ID,card_code,ordinal})});
  if(r.status===409){const error=await r.json().catch(()=>null);if(error?.code==='23505')continue;throw unavailable();}
  if(!r.ok)throw unavailable();const written=await r.json().catch(()=>null);
  if(!Array.isArray(written)||written.length!==1||written[0]?.card_code!==card_code||written[0]?.ordinal!==ordinal||written[0]?.request_id!==ARCHIVE_BATCH_ID)throw unavailable();
  return;
 }
 throw Object.assign(Error('Arsip sedang diperbarui oleh permintaan lain. Muat ulang sebelum mencoba lagi.'),{status:409});
}
export async function restoreArchivedCard(cfg,card_code){
 if(!validCode(card_code))throw Object.assign(Error('Kode kartu tidak valid.'),{status:400});
 const r=await call(cfg,`buyer_card_batch_items?request_id=eq.${ARCHIVE_BATCH_ID}&card_code=eq.${encodeURIComponent(card_code)}`,{method:'DELETE',headers:{Prefer:'return=representation'}});
 if(!r.ok)throw unavailable();const rows=await r.json().catch(()=>null);
 if(!Array.isArray(rows)||rows.some(x=>x.card_code!==card_code||x.request_id!==ARCHIVE_BATCH_ID))throw unavailable();
}
