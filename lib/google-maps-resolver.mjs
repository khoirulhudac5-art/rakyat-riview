import https from 'node:https';
import {lookup as dnsLookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {directReview} from '../pembeli/maps.mjs';

// Primary resolver: Google redirects only, no scraper, third-party resolver,
// paid API, cookies, or business/database credentials.
export function googleMapsURL(value){
  let u;try{u=new URL(value);}catch{return null;}
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>8192)return null;
  const h=u.hostname,p=u.pathname;
  const allowed=h==='maps.app.goo.gl'?/^\/[A-Za-z0-9_-]+\/?$/.test(p):
    h==='goo.gl'?/^\/maps\/[A-Za-z0-9_-]+\/?$/.test(p):
    ['google.com','www.google.com','google.co.id','www.google.co.id'].includes(h)?/^\/maps(?:\/|$)/.test(p):
    h==='maps.google.com'?(p==='/'||/^\/maps(?:\/|$)/.test(p)):
    h==='search.google.com'&&p==='/local/writereview';
  if(!allowed)return null;u.hash='';return u;
}

export function publicIPv4(address){
  if(isIP(address)!==4)return false;
  const [a,b]=address.split('.').map(Number);
  return !(a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||
    (a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===0||b===168))||
    (a===198&&(b===18||b===19||b===51))||(a===203&&b===0));
}

const error=(code,message)=>Object.assign(new Error(message),{code});
const blocked=()=>error('MAPS_EGRESS_BLOCKED','Tujuan konversi tidak diizinkan. Gunakan link Google Review langsung.');
const missing=()=>error('MAPS_REVIEW_LINK_REQUIRED','Place ID untuk menulis ulasan belum dapat dipastikan dari link ini. Gunakan link Google Review langsung berformat https://search.google.com/local/writereview?placeid=... dengan Place ID usaha yang telah dipastikan melalui Place ID Finder Google (https://developers.google.com/maps/documentation/places/web-service/place-id). URL lokasi, CID, dan koordinat saja tidak cukup.');

// Only explicit Place ID fields for the selected place are accepted. Never
// derive one from coordinates, CID/hex feature IDs, names, or nearby-place HTML.
export function explicitReview(u){
  const candidates=[];
  for(const key of ['query_place_id','place_id','placeid']){
    candidates.push(...u.searchParams.getAll(key));
  }
  for(const key of ['q','query'])for(const v of u.searchParams.getAll(key)){
    if(v.startsWith('place_id:'))candidates.push(v.slice(9));
  }
  let pathname;try{pathname=decodeURIComponent(u.pathname);}catch{throw missing();}
  for(const m of pathname.matchAll(/!1s(ChI[A-Za-z0-9_-]{5,250})(?=!|\/|$)/g))candidates.push(m[1]);
  if(!candidates.length)return null;
  const ids=[...new Set(candidates)];
  if(ids.length!==1)throw error('MAPS_IDENTITY_CONFLICT','Link memuat identitas lokasi yang bertentangan. Salin ulang link usaha yang tepat.');
  if(!/^ChI[A-Za-z0-9_-]{5,250}$/.test(ids[0]))throw missing();
  return directReview('https://search.google.com/local/writereview?placeid='+encodeURIComponent(ids[0]));
}

export function createGoogleMapsResolver({lookup=dnsLookup,request=https.request,timeout=6000,maxRedirects=4}={}){
  return async value=>{
    const signal=AbortSignal.timeout(timeout);let u=googleMapsURL(value);
    if(!u)throw blocked();const visited=new Set();
    try{
      for(let hop=0;hop<=maxRedirects;hop++){
        signal.throwIfAborted();
        if(visited.has(u.href))throw error('MAPS_REDIRECT_LIMIT','Redirect Maps berulang. Gunakan link Google Review langsung.');
        visited.add(u.href);
        // Ignore identity-looking parameters on short-link domains. They must
        // first be expanded by Google; query parameters are user controlled.
        if(!['maps.app.goo.gl','goo.gl'].includes(u.hostname)){
          const review=explicitReview(u);if(review)return {review_url:review,verification:'not_verified'};
        }
        // Resolve IPv4 once and pin the validated result to the TLS connection.
        // No second DNS lookup, proxy, auto-redirect, or IPv6 fallback is allowed.
        const addresses=await new Promise((resolve,reject)=>{
          const abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});
          Promise.resolve().then(()=>lookup(u.hostname,{all:true,family:4})).then(resolve,reject)
            .finally(()=>signal.removeEventListener('abort',abort));
        });
        signal.throwIfAborted();
        if(!addresses.length||addresses.some(a=>!publicIPv4(a.address)))throw blocked();
        const address=addresses[0].address;
        const response=await new Promise((resolve,reject)=>{
          const req=request(u,{method:'GET',agent:false,signal,headers:{Accept:'text/html','User-Agent':'RakyatReview-MapsResolver/1.0'},
            lookup(_host,options,callback){callback(null,options?.all?[{address,family:4}]:address,4);}},res=>{
              resolve({status:res.statusCode,location:res.headers.location});res.destroy();
            });
          req.on('error',reject);req.end();
        });
        if([301,302,303,307,308].includes(response.status)){
          if(!response.location)throw missing();
          let next;try{next=googleMapsURL(new URL(response.location,u).href);}catch{throw blocked();}
          if(!next)throw blocked();
          if(hop===maxRedirects)throw error('MAPS_REDIRECT_LIMIT','Terlalu banyak redirect Maps. Gunakan link Google Review langsung.');
          u=next;continue;
        }
        if(response.status===200)throw missing();
        throw error('MAPS_GOOGLE_UNAVAILABLE','Google Maps tidak dapat membuka link ini. Periksa link atau gunakan link Google Review langsung.');
      }
    }catch(e){
      if(signal.aborted||e.name==='TimeoutError'||e.name==='AbortError')throw error('MAPS_TIMEOUT','Google Maps terlalu lama merespons. Coba lagi atau gunakan link Google Review langsung.');
      if(e.code?.startsWith('MAPS_'))throw e;
      throw error('MAPS_NETWORK_ERROR','Server belum dapat menghubungi Google Maps. Coba lagi atau gunakan link Google Review langsung.');
    }
  };
}
export const resolveGoogleMaps=createGoogleMapsResolver();
