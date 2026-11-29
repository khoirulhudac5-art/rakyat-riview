import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import https from 'node:https';
import {randomUUID} from 'node:crypto';import {execFileSync} from 'node:child_process';import {pathToFileURL} from 'node:url';
import {buildRelease,sha,json,verifyRelease} from '../scripts/v2-release-lib.mjs';
import {resolveRoute,artifactLookup} from '../scripts/v2-route-check.mjs';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.local-tools/browsers');
const {chromium,firefox}=await import('playwright');
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'};
test('simulation artifact: real synthetic backend and browser egress isolation',{timeout:240000},async t=>{
 const release=await buildRelease({profile:'simulation',destination:path.resolve('.backups/simulation-acceptance-'+randomUUID())});
 const out=path.join(release.root,'.vercel/output'),manifest=JSON.parse(fs.readFileSync(path.join(release.root,'BUILD-MANIFEST.json'))),config=JSON.parse(fs.readFileSync(path.join(out,'config.json'))),lookup=artifactLookup(manifest,config);
 const fixture={VERCEL_ENV:'preview',VERCEL_URL:'rr-synthetic-fixture.vercel.app',RR_PREVIEW_SIMULATION:'1',RR_SIMULATION_SIGNING_KEY:'fixture-only-signing-secret-not-a-real-credential'};
 for(const name of Object.keys(process.env))if(name.startsWith('SUPABASE_')||['ADMIN_PASSWORD','ADMIN_V2_PASSWORD','ADMIN_SESSION_SECRET','ADMIN_V2_SESSION_SECRET','VERCEL_TARGET_ENV'].includes(name))delete process.env[name];
 Object.assign(process.env,fixture);
 const dispatchers=new Map();for(const group of manifest.functions)dispatchers.set(group.name,(await import(pathToFileURL(path.join(out,group.directory,'dispatch.mjs')).href)).default);
 // Outgoing server HTTP/fetch is forbidden; only this loopback HTTPS listener is used.
 const originalFetch=globalThis.fetch;let serverNetwork=0;globalThis.fetch=()=>{serverNetwork++;throw Error('Server egress forbidden');};
 const tls=path.join(release.root,'local-tls');fs.mkdirSync(tls);
 execFileSync('C:/Program Files/Git/usr/bin/openssl.exe',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(tls,'key.pem'),'-out',path.join(tls,'cert.pem'),'-subj','/CN=localhost','-days','1'],{stdio:'ignore',windowsHide:true});
 let origin;const server=https.createServer({key:fs.readFileSync(path.join(tls,'key.pem')),cert:fs.readFileSync(path.join(tls,'cert.pem'))},async(req,res)=>{
  try{
   const url=new URL(req.url,origin),route=resolveRoute(config,url.pathname,url.searchParams.toString(),lookup);
   for(const [k,v]of Object.entries(route.headers||{}))res.setHeader(k,v);
   if(route.type==='redirect'){res.writeHead(route.status,{location:route.location});return res.end();}
   if(route.type==='function'){
    let raw='';for await(const chunk of req)raw+=chunk;if(raw.length>20000){res.writeHead(413);return res.end();}
    const headers={...req.headers,host:fixture.VERCEL_URL};if(headers.origin===origin)headers.origin='https://'+fixture.VERCEL_URL;
    const request={method:req.method,headers,query:Object.fromEntries(new URLSearchParams(route.query)),body:raw?JSON.parse(raw):{},socket:req.socket};
    const response={setHeader:(...a)=>res.setHeader(...a),status(n){res.statusCode=n;return this;},json(value){res.setHeader('content-type','application/json');res.end(JSON.stringify(value));return this;},end(){res.end();return this;}};
    return await dispatchers.get(route.name)(request,response);
   }
   if(route.type!=='static'){res.writeHead(404);return res.end();}
   res.setHeader('content-type',route.contentType||mime[path.extname(route.file)]||'application/octet-stream');res.end(fs.readFileSync(path.join(out,'static',route.file)));
  }catch(error){res.writeHead(500);res.end('Local fixture error: '+error.message);}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='https://127.0.0.1:'+server.address().port;
 let scenarios=0,htmlChecks=0;const egress=[];
 try{
  for(const [engine,type]of [['Chromium',chromium],['Firefox',firefox]]){
   const browser=await type.launch({headless:true});
   try{for(const width of [1440,390])await t.test(engine+' '+width+': registration, simulated email callback, claim, login, admin archive and egress',async()=>{
    const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:900},serviceWorkers:'block'});
    await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==origin){egress.push(url.origin);return route.abort();}return route.continue();});
    const page=await context.newPage();let conversions=0;
    page.on('request',r=>{if(new URL(r.url()).pathname==='/api/convert-review')conversions++;});
    try{
     await page.goto(origin+'/pembeli/mulai.html?card=SIMTEST1');await page.locator('#rr-simulation-banner').waitFor();
     await page.locator('#btn-start-activation').click();await page.locator('#business').fill('Warung Sintetis');
     await page.locator('#maps').evaluate(el=>{el.dispatchEvent(new Event('paste',{bubbles:true}));el.value='https://maps.app.goo.gl/synthetic';el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste'}));el.dispatchEvent(new Event('change',{bubbles:true}));});
     await page.waitForFunction(()=>document.getElementById('conversion').dataset.state==='ready');assert.equal(conversions,1);
     await page.locator('#continue').click();await page.locator('#reg-email').fill('penguji@example.test');await page.locator('#reg-password').fill('Fixture123!');await page.locator('#reg-password-confirm').fill('Fixture123!');await page.locator('#btn-reg-submit').click();
     await page.locator('#message').getByRole('link',{name:'Buka verifikasi email simulasi'}).waitFor();
     await page.goto(origin+'/simulation-mail');await page.locator('#simulation-verify').waitFor();
     const callback=await page.locator('#simulation-verify').getAttribute('href');assert.ok(callback.startsWith('/pembeli/auth-callback#access_token=sim.'));
     await page.locator('#simulation-verify').click();await page.waitForURL('**/dashboard');await page.locator('.btn-edit-card').first().waitFor();assert.equal(new URL(page.url()).hash,'');
     for(const alias of ['/pembeli/auth-callback','/pembeli/auth-callback.html','/pembeli/auth-callback/','/auth-callback','/auth-callback.html','/auth-callback/']){await page.goto(origin+alias+'?card=SIMTEST1');await page.waitForURL('**/dashboard');await page.locator('.btn-edit-card').first().waitFor();}
     const dash=await page.evaluate(()=>fetch('/api/buyer?action=dashboard').then(r=>r.json()));assert.equal(dash.cards[0].card_code,'SIMTEST1');
     // Logout and login use real simulation API responses, never intercepted fixtures.
     assert.equal(await page.evaluate(()=>fetch('/api/buyer',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'signout'})}).then(r=>r.status)),200);
     await page.goto(origin+'/pembeli/mulai?card=SIMTEST2');await page.locator('#btn-start-activation').click();await page.locator('#business').fill('Kedai Sintetis');await page.locator('#maps').fill('https://maps.app.goo.gl/synthetic2');await page.locator('#maps').dispatchEvent('change');await page.waitForFunction(()=>document.getElementById('conversion').dataset.state==='ready');await page.locator('#continue').click();await page.locator('#tab-btn-existing').click();await page.locator('#login-email').fill('penguji@example.test');await page.locator('#login-password').fill('Fixture123!');await page.locator('#btn-login-submit').click();await page.locator('#activation-success').waitFor({state:'visible'});
     await page.goto(origin+'/r/SIMTEST1');assert.equal(new URL(page.url()).pathname,'/simulation-scan');
     await page.goto(origin+'/dashboard');
     const statsResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/buyer'&&r.request().postData()?.includes('analytics'));
     await page.locator('[data-period="30"]').click();assert.equal((await statsResponse).status(),200);
     await page.goto(origin+'/admin-v2');await page.locator('#admin-password').fill('demo-admin');await page.locator('#admin-login-submit').click();
     await page.locator('[data-menu-toggle="SIMTEST1"]').click();
     await page.locator('[data-archive-open="SIMTEST1"]').click();await page.locator('#archive-submit').click();await page.locator('#archive-dialog').waitFor({state:'hidden'});
     const admin=await page.evaluate(()=>fetch('/api/v2-admin?action=cards').then(r=>r.json()));assert.equal(admin.cards.find(c=>c.card_code==='SIMTEST1').is_archived,true);
     const adminSource=await page.evaluate(()=>fetch('/assets/admin-v2.js').then(r=>r.text()));assert.ok(adminSource.includes('const PRODUCTION_ORIGIN = location.origin;'));assert.ok(!adminSource.includes('https://rakyat-riview.vercel.app'));
     // Browser boundary blocks API transports before an external request exists.
     const blocked=await page.evaluate(async()=>{
      const url='https://svuagnobufhfpgzmsyxx.supabase.co/rest/v1/card_public';let n=0;
      try{await fetch(url);}catch{n++;}try{const x=new XMLHttpRequest();x.open('POST',url);x.send('{}');}catch{n++;}if(!navigator.sendBeacon(url,'{}'))n++;try{new WebSocket('wss://svuagnobufhfpgzmsyxx.supabase.co/realtime/v1');}catch{n++;}try{new EventSource(url);}catch{n++;}return n;
     });assert.equal(blocked,5);
     // Native image loading bypasses fetch monkeypatch; CSP must still block it.
     await page.evaluate(()=>{const i=new Image();i.src='https://svuagnobufhfpgzmsyxx.supabase.co/storage/v1/object/public/test.png';document.body.append(i);});
     await page.goto(origin+'/r/001/');await page.locator('#rr-simulation-banner').waitFor();
     await page.goto(origin+'/');await page.locator('#code').fill('001');await page.locator('#check').click();await page.locator('#result').filter({hasText:'Gagal memeriksa kartu'}).waitFor();
     // Every packaged HTML variant runs under the boundary/CSP, including legacy.
     for(const file of manifest.staticFiles.filter(f=>f.endsWith('.html'))){
      const response=await page.goto(origin+'/'+file);assert.ok(response.headers()['content-security-policy'].includes("connect-src 'self'"));
      if(response.headers()['content-type']?.includes('application/json'))assert.ok(response.status()>=400);else await page.locator('#rr-simulation-banner').waitFor();htmlChecks++;
     }
     assert.deepEqual(egress,[],'Browser attempted an external transport');scenarios++;
    }catch(error){console.log('Simulation browser failure: '+JSON.stringify({url:page.url(),error:error.message,body:(await page.locator('body').innerText().catch(()=>'' )).slice(-1600)}));throw error;}finally{await context.close();}
   });}finally{await browser.close();}
  }
  assert.equal(serverNetwork,0);assert.equal(scenarios,4);assert.deepEqual(egress,[]);
  await verifyRelease(release.root,{expectedSeal:release.seal});
  const receipt={passed:true,profile:'simulation',seal:release.seal,buildId:release.buildId,functionCount:4,scenarios,htmlChecks,externalRequests:egress.length,serverNetworkAttempts:serverNetwork,testScriptSha256:sha(fs.readFileSync('tests/v2-simulation-browser.test.mjs'))};
  fs.writeFileSync(path.join(release.root,'BROWSER-VERIFIED.json'),json(receipt));fs.writeFileSync('.backups/LATEST-SIMULATION-BUILD.json',json({root:release.root,seal:release.seal,buildId:release.buildId,profile:'simulation'}));console.log('Accepted simulation: '+json({...receipt,root:release.root}));
 }finally{globalThis.fetch=originalFetch;await new Promise(r=>server.close(r));}
});
