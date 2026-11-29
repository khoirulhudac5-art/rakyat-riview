// Loaded only by simulation-transformed HTML, before application scripts.
(() => {
  'use strict';
  const same = value => {try {const u=new URL(value instanceof Request?value.url:value,location.href);return u.origin===location.origin&&['http:','https:'].includes(u.protocol);}catch{return false;}};
  const deny = () => {throw new TypeError('SIMULASI: koneksi eksternal diblokir.');};
  const nativeFetch=window.fetch.bind(window);
  window.fetch=(url,...args)=>same(url)?nativeFetch(url,...args):Promise.reject(new TypeError('SIMULASI: koneksi eksternal diblokir.'));
  const open=XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open=function(method,url,...args){if(!same(url))return deny();return open.call(this,method,url,...args);};
  navigator.sendBeacon=()=>false;
  window.WebSocket=window.EventSource=class {constructor(){deny();}};
  const winOpen=window.open.bind(window);window.open=(url,...args)=>same(url)?winOpen(url,...args):deny();
  addEventListener('click',event=>{const a=event.target.closest?.('a[href]');if(a&&!same(a.href)){event.preventDefault();alert('SIMULASI: tujuan eksternal tidak dibuka.');}},true);
  addEventListener('submit',event=>{if(!same(event.target.action)){event.preventDefault();alert('SIMULASI: form eksternal diblokir.');}},true);
  addEventListener('DOMContentLoaded',()=>{
    const banner=document.createElement('aside');banner.id='rr-simulation-banner';banner.setAttribute('role','note');
    banner.style.cssText='position:relative;z-index:2147483647;background:#fff0b8;color:#302000;padding:14px;font:14px system-ui;border:3px solid #d58b00;';
    banner.innerHTML='<strong>SIMULASI PREVIEW — tanpa Supabase, Gmail, atau data production.</strong><br>Gunakan penguji@example.test dan password tes baru. Akun/data hanya pada cookie browser selama 2 jam. Jangan gunakan password asli.<br><a href="/pembeli/mulai?card=SIMTEST1">Aktivasi SIMTEST1</a> · <a href="/simulation-mail">Kotak masuk simulasi</a> · <a href="/dashboard">Dashboard</a> · <a href="/pembeli/index">Login</a> · <a href="/admin-v2">Admin (demo-admin)</a>';
    document.body.prepend(banner);
    // Override misleading real-email wording after each application render.
    const clarify=()=>{for(const el of document.querySelectorAll('#message'))if(el.textContent.includes('Email verifikasi telah dikirim')){el.replaceChildren(document.createTextNode('SIMULASI: tidak ada email dikirim. '));const a=document.createElement('a');a.href='/simulation-mail';a.textContent='Buka verifikasi email simulasi';el.append(a);}};
    new MutationObserver(clarify).observe(document.body,{subtree:true,childList:true});clarify();
    const mail=document.getElementById('simulation-mail');
    if(mail)fetch('/api/buyer?action=simulation-mail').then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);const a=document.createElement('a');a.id='simulation-verify';a.href=d.callback_url;a.textContent='Verifikasi email SIMULASI untuk '+d.email;mail.replaceChildren(a);}).catch(e=>{mail.textContent=e.message;});
  });
})();
