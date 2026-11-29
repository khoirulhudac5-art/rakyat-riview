import {directReview} from '../pembeli/maps.mjs';
import {googleMapsURL,resolveGoogleMaps} from '../lib/google-maps-resolver.mjs';
import {resolveProductmateMaps} from '../lib/productmate-maps-resolver.mjs';
export function createReviewConverter({primary=resolveGoogleMaps,fallback=resolveProductmateMaps}={}){
 return async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'Metode tidak diizinkan.',code:'METHOD_NOT_ALLOWED'});
  const raw=req.body?.maps_url,input=typeof raw==='string'&&googleMapsURL(raw.trim());
  if(!input)return res.status(400).json({error:'Gunakan link Google Maps HTTPS yang valid.',code:'INVALID_MAPS_URL'});
  const existing=directReview(input.href);
  if(existing)return res.status(200).json({review_url:existing,verification:'user_provided'});
  try{
   let result;
   try{result=await primary(input.href);}catch(error){
    if(['MAPS_EGRESS_BLOCKED','MAPS_IDENTITY_CONFLICT'].includes(error.code))throw error;
    result=await fallback(input.href);
   }
   const review_url=directReview(result?.review_url);
   if(!review_url)throw Object.assign(Error('Hasil konversi belum valid. Link tidak akan disimpan.'),{code:'MAPS_RESOLVER_INVALID_RESULT'});
   return res.status(200).json({review_url,place_id:new URL(review_url).searchParams.get('placeid'),verification:'not_verified'});
  }catch(error){
   const code=error.code||'MAPS_NETWORK_ERROR';
   return res.status(code==='MAPS_TIMEOUT'?504:code==='MAPS_REVIEW_LINK_REQUIRED'?422:503).json({code,error:error.message||'Konversi belum tersedia. Coba lagi.'});
  }
 };
}
export default createReviewConverter();
