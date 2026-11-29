export const simulationCsp="default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; form-action 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; worker-src 'none'; frame-ancestors 'none'";
export const simulationPages={
 'simulation-mail.html':'<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Email simulasi</title></head><body><h1>Kotak masuk simulasi</h1><p>Tidak ada email dikirim ke Gmail. Tautan ini hanya meniru callback aplikasi.</p><p id="simulation-mail">Memuat...</p></body></html>',
 'simulation-scan.html':'<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Scan simulasi</title></head><body><h1>Scan QR/NFC disimulasikan</h1><p>Tidak ada redirect ke Google atau penulisan statistik production. Counter hanya pada cookie browser ini.</p><a href="/dashboard">Kembali ke dashboard</a></body></html>'
};
export function publicFiles(files,profile){return profile==='simulation'?[...files,...Object.keys(simulationPages)].sort():files;}
export function publicBytes(file,bytes,profile){
 if(profile!=='simulation')return bytes;
 if(!/\.(html|js|mjs)$/.test(file))return bytes;
 let text=bytes.toString().replace(/https:\/\/[a-z0-9-]+\.supabase\.(?:co|com)/gi,'https://disabled.invalid').replace(/sb_publishable_[A-Za-z0-9_-]+/g,'simulation-public-placeholder');
 // QR/CSV exports must encode this Preview host, never the live card host.
 if(/\.(js|mjs)$/.test(file))text=text.replace(/(['"])https:\/\/rakyat-riview\.vercel\.app\1/g,'location.origin');
 else text=text.replaceAll('https://rakyat-riview.vercel.app','https://disabled.invalid');
 if(file.endsWith('.html'))text=text.replace(/<head[^>]*>/i,match=>match+'<script src="/assets/simulation-boundary.js"></script>');
 return Buffer.from(text);
}
export function simulationRoutes(config,profile){
 if(profile!=='simulation')return config;
 // Rewrite every existing header occurrence, including Admin V2/cache rules.
 const headers={'Content-Security-Policy':simulationCsp,'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-RR-Simulation':'1'};
 return {...config,routes:[{src:'^/.*$',headers,continue:true},{src:'^/preview-new-card/?$',headers:{Location:'/pembeli/mulai?card=SIMTEST1'},status:307},...config.routes.map(rule=>({...rule,...(rule.headers?{headers:{...rule.headers,...Object.fromEntries(Object.entries(headers).filter(([key])=>Object.keys(rule.headers).some(k=>k.toLowerCase()===key.toLowerCase())))}}:{})}))]};
}
