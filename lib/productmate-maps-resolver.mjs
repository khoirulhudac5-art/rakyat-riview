import https from 'node:https';
import {lookup as dnsLookup} from 'node:dns/promises';
import {directReview} from '../pembeli/maps.mjs';
import {googleMapsURL,publicIPv4,explicitReview} from './google-maps-resolver.mjs';

// A single conversion-only exception, not a general staging egress allowance.
const endpoint=new URL('https://productmate.com/api/v1/google-review-link');
const failure=(code,message)=>Object.assign(new Error(message),{code});
export function createProductmateResolver({lookup=dnsLookup,request=https.request,timeout=10000,maxBytes=32768}={}){
  return async value=>{
    const input=googleMapsURL(value);
    if(!input)throw failure('MAPS_EGRESS_BLOCKED','Gunakan link Google Maps HTTPS yang valid.');
    const direct=directReview(input.href);
    if(direct)return {review_url:direct,verification:'user_provided'};
    if(!['maps.app.goo.gl','goo.gl'].includes(input.hostname)){
      const explicit=explicitReview(input);if(explicit)return {review_url:explicit,verification:'not_verified'};
    }
    const signal=AbortSignal.timeout(timeout);
    try{
      const addresses=await new Promise((resolve,reject)=>{
        const abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});
        Promise.resolve().then(()=>lookup(endpoint.hostname,{all:true,family:4})).then(resolve,reject)
          .finally(()=>signal.removeEventListener('abort',abort));
      });
      signal.throwIfAborted();
      if(!addresses.length||addresses.some(a=>!publicIPv4(a.address)))throw failure('MAPS_EGRESS_BLOCKED','Tujuan resolver tidak diizinkan.');
      const address=addresses[0].address,body=JSON.stringify({maps_url:input.href});
      const response=await new Promise((resolve,reject)=>{
        const req=request(endpoint,{method:'POST',agent:false,signal,
          headers:{'Content-Type':'application/json',Accept:'application/json','Content-Length':Buffer.byteLength(body)},
          lookup(_host,options,callback){callback(null,options?.all?[{address,family:4}]:address,4);}},res=>{
          if(res.statusCode!==200){res.destroy();resolve({status:res.statusCode});return;}
          if(!/^application\/json(?:\s*;|$)/i.test(res.headers['content-type']||'')){
            res.destroy();reject(failure('MAPS_RESOLVER_BAD_RESPONSE','Resolver mengirim respons yang tidak valid.'));return;
          }
          let bytes=0;const chunks=[];
          res.on('data',chunk=>{bytes+=chunk.length;if(bytes>maxBytes){res.destroy();reject(failure('MAPS_RESOLVER_BAD_RESPONSE','Respons resolver terlalu besar.'));}else chunks.push(chunk);});
          res.on('end',()=>resolve({status:200,body:Buffer.concat(chunks).toString('utf8')}));res.on('error',reject);
        });
        req.on('error',reject);req.end(body);
      });
      // Redirects are never followed, including redirects to another Google or
      // Productmate URL. Only the fixed host AND path above receive a request.
      if(response.status===429)throw failure('MAPS_RESOLVER_RATE_LIMIT','Batas konversi tercapai. Coba lagi nanti.');
      if(response.status!==200)throw failure('MAPS_RESOLVER_UNAVAILABLE','Layanan konversi belum tersedia. Coba lagi atau gunakan link Google Review langsung.');
      let data;try{data=JSON.parse(response.body);}catch{throw failure('MAPS_RESOLVER_BAD_RESPONSE','Respons resolver tidak dapat dibaca.');}
      const canonical=directReview(data?.review_url);
      if(!canonical||typeof data.place_id!=='string'||data.place_id!==new URL(canonical).searchParams.get('placeid')){
        throw failure('MAPS_RESOLVER_INVALID_RESULT','Hasil konversi belum valid. Link tidak akan disimpan.');
      }
      // Do not trust an upstream verification flag or forward extra fields.
      return {place_id:data.place_id,review_url:canonical,verification:'not_verified'};
    }catch(e){
      if(signal.aborted||e.name==='AbortError'||e.name==='TimeoutError')throw failure('MAPS_TIMEOUT','Konversi terlalu lama. Coba lagi atau gunakan link Google Review langsung.');
      if(e.code?.startsWith('MAPS_'))throw e;
      throw failure('MAPS_NETWORK_ERROR','Server belum dapat menghubungi resolver. Coba lagi atau gunakan link Google Review langsung.');
    }
  };
}
export const resolveProductmateMaps=createProductmateResolver();
