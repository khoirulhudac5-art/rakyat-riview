// Shared URL contract and debounced conversion; no fabricated Place IDs.
const hosts=new Set(['maps.app.goo.gl','goo.gl','google.com','www.google.com','maps.google.com','search.google.com','google.co.id','www.google.co.id']);
export function mapsInput(value){
  try{const u=new URL(value);return typeof value==='string'&&value.length<=8192&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&hosts.has(u.hostname)&&
    (u.hostname!=='maps.app.goo.gl'||/^\/[A-Za-z0-9_-]+\/?$/.test(u.pathname))&&
    (u.hostname!=='goo.gl'||/^\/maps\/[A-Za-z0-9_-]+\/?$/.test(u.pathname))&&
    (!['google.com','www.google.com','google.co.id','www.google.co.id'].includes(u.hostname)||u.pathname.startsWith('/maps')||u.pathname==='/local/writereview');}catch{return false;}
}
export function directReview(value){
  try{const u=new URL(value);const ids=u.searchParams.getAll('placeid');
    if(u.protocol!=='https:'||u.hostname!=='search.google.com'||u.port||u.username||u.password||u.pathname!=='/local/writereview'||ids.length!==1||!/^ChI[A-Za-z0-9_-]{5,250}$/.test(ids[0]))return null;
    return 'https://search.google.com/local/writereview?placeid='+encodeURIComponent(ids[0]);
  }catch{return null;}
}
export function converter({resolve,update,delay=650,schedule=setTimeout,cancel=clearTimeout}){
  let version=0,timer,controller,lastValue,lastState;
  const publish=result=>{lastState=result.state;update(result);};
  return {
    input(raw,{immediate=false}={}){const value=raw.trim();if(value===lastValue&&lastState!=='error')return;lastValue=value;const current=++version;cancel(timer);controller?.abort();publish({state:'idle',url:null});if(!value)return;
      if(!mapsInput(value)){publish({state:'error',url:null,message:'Gunakan link Bagikan dari Google Maps atau link Google Review HTTPS.'});return;}
      const direct=directReview(value);
      if(direct){publish({state:'ready',url:direct,verification:'user_provided',message:'Link Google Review langsung siap. Tidak memerlukan layanan konversi; coba link untuk memeriksa lokasi usaha.'});return;}
      publish({state:'loading',url:null,message:'Menyiapkan link review…'});
      timer=schedule(async()=>{if(current!==version)return;controller=new AbortController();try{const result=await resolve(value,controller.signal);if(current!==version)return;const url=directReview(result.review_url);if(!url)throw Error('Hasil konversi belum valid.');publish({state:'ready',url,message:result.verification==='not_verified'?'Link review siap. Lokasi belum diverifikasi otomatis; coba link dan pastikan usaha yang terbuka benar.':'Link review siap. Coba link dan pastikan lokasi usaha benar.'});}catch(e){if(current===version)publish({state:'error',url:null,code:e.code||null,message:e.message||'Link belum dapat diproses. Coba link Bagikan Google Maps yang lain.'});}},immediate?0:delay);
    },dispose(){version++;cancel(timer);controller?.abort();lastValue=undefined;}
  };
}
export async function resolveMaps(value,signal){
  const controller=new AbortController();
  const abort=()=>controller.abort(signal.reason);
  if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  let timedOut=false;
  const timeout=setTimeout(()=>{timedOut=true;controller.abort();},20000);
  let r;try{r=await fetch('/api/convert-review',{method:'POST',headers:{'Content-Type':'application/json','X-Buyer-Request':'1'},body:JSON.stringify({maps_url:value}),signal:controller.signal});
    const data=await r.json().catch(()=>({}));if(!r.ok){const error=Error(data.error||'Konversi gagal. Coba lagi dengan link yang sama.');error.code=data.code;throw error;}return data;
  }
  catch(e){if(timedOut)throw Error('Konversi terlalu lama. Coba lagi sebentar.');if(e.name==='AbortError'||r)throw e;throw Error('Tidak dapat menghubungi server. Periksa koneksi lalu coba lagi.');}
  finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort);}
}

export function bindMapsInput(input,work,onInput=()=>{}){
  let pasteTimer,lastValue;
  const process=()=>{const value=input.value.trim();if(value===lastValue)return;lastValue=value;onInput();work.input(input.value);};
  // The paste default action runs after its event; input usually handles it
  // first, and converter deduplication prevents a second request.
  const paste=()=>{clearTimeout(pasteTimer);pasteTimer=setTimeout(process,0);};
  input.addEventListener('input',process);
  input.addEventListener('change',process);
  input.addEventListener('paste',paste);
  process();
  return ()=>{clearTimeout(pasteTimer);input.removeEventListener('input',process);input.removeEventListener('change',process);input.removeEventListener('paste',paste);work.dispose();};
}
