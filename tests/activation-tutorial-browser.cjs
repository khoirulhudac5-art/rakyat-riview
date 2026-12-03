// Focused offline browser validation; never calls live APIs or YouTube.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(path.resolve('.local-tools/browser-tests/node_modules/playwright'));
const out=path.resolve('test-results/activation-tutorial');fs.mkdirSync(out,{recursive:true});
const review='https://search.google.com/local/writereview?placeid=ChIMockTutorial';
(async()=>{
 const browser=await chromium.launch({executablePath:path.resolve('.local-tools/browsers/chromium-1248/chrome-win64/chrome.exe'),headless:true});
 const results=[];
 try{for(const viewport of [{width:1440,height:1000},{width:390,height:844},{width:320,height:640},{width:844,height:390}]){
  const context=await browser.newContext({viewport});let youtube=0;const errors=[],mutations=[];
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin!=='https://tutorial.local.test'){
    assert.equal(u.origin,'https://www.youtube-nocookie.com');youtube++;
    return route.fulfill({contentType:'text/html',body:'<body style="margin:0;background:#111;color:#ddd;font:14px Arial;display:grid;place-items:center;height:100vh;text-align:center"><p>Pratinjau lokal<br><small>Koneksi YouTube diblokir saat pengujian</small></p></body>'});
   }
   if(u.pathname.startsWith('/api/')){
    assert.equal(req.method(),'GET','No API writes allowed');
    if(u.pathname==='/api/buyer-status')return route.fulfill({json:{code:'MOCK01',activation_state:'inactive',claim_allowed:true}});
    if(u.searchParams.get('action')==='mode')return route.fulfill({json:{mode:'supabase',auth_method:'username'}});
    if(u.searchParams.get('action')==='session')return route.fulfill({status:401,json:{user:null}});
    throw Error('Unexpected API '+u.pathname+u.search);
   }
   const f=path.resolve('.'+u.pathname);assert.ok(f.startsWith(process.cwd()+path.sep));
   return route.fulfill({body:fs.readFileSync(f),contentType:({'.html':'text/html','.css':'text/css','.mjs':'text/javascript','.js':'text/javascript','.png':'image/png'})[path.extname(f)]});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  async function checkModal(step){
   assert.equal(await page.locator('#activation-tutorial-open').count(),1);
   assert.ok(await page.locator('#activation-tutorial-open').isVisible());
   const before=await page.evaluate(()=>({inputs:[...document.querySelectorAll('input')].map(e=>[e.id,e.value]),step:document.querySelector('[aria-current="step"]').id,session:JSON.stringify(sessionStorage),local:JSON.stringify(localStorage)}));
   assert.equal(before.step,'step-'+step);const count=youtube;
   await page.click('#activation-tutorial-open');await page.locator('#activation-tutorial-dialog[open]').waitFor();
   await page.waitForFunction(()=>document.querySelector('#activation-tutorial-player iframe')?.contentWindow);
   const frame=page.locator('#activation-tutorial-player iframe');assert.equal(await frame.count(),1);
   assert.equal(await frame.getAttribute('src'),'https://www.youtube-nocookie.com/embed/aDjxb5747NE');
   assert.ok(!(await frame.getAttribute('allow')).includes('autoplay'));
   assert.equal(await frame.getAttribute('referrerpolicy'),'strict-origin-when-cross-origin');
   const g=await page.evaluate(()=>{const d=document.querySelector('dialog').getBoundingClientRect(),p=document.querySelector('#activation-tutorial-player').getBoundingClientRect();return {x:d.x,y:d.y,right:d.right,bottom:d.bottom,ratio:p.width/p.height,overflow:document.documentElement.scrollWidth>innerWidth,dialogOverflow:document.querySelector('dialog').scrollWidth>document.querySelector('dialog').clientWidth};});
   assert.ok(g.x>=0&&g.y>=0&&g.right<=viewport.width&&g.bottom<=viewport.height);assert.ok(Math.abs(g.ratio-9/16)<.01);assert.equal(g.overflow,false);assert.equal(g.dialogOverflow,false);
   assert.equal(await page.getByRole('link',{name:'Buka di YouTube'}).getAttribute('href'),'https://youtube.com/shorts/aDjxb5747NE');
   if(step===2&&[1440,390].includes(viewport.width))await page.screenshot({path:path.join(out,`modal-${viewport.width}.png`)});
   if(step===1)await page.keyboard.press('Escape');else await page.click('#activation-tutorial-close');
   await page.waitForFunction(()=>!document.querySelector('dialog').open&&!document.querySelector('#activation-tutorial-player iframe'));
   assert.deepEqual(await page.evaluate(()=>({inputs:[...document.querySelectorAll('input')].map(e=>[e.id,e.value]),step:document.querySelector('[aria-current="step"]').id,session:JSON.stringify(sessionStorage),local:JSON.stringify(localStorage)})),before);
   assert.equal(await page.evaluate(()=>document.activeElement.id),'activation-tutorial-open');
   assert.ok(youtube>count);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }
  await page.goto('https://tutorial.local.test/pembeli/mulai.html');
  await page.locator('#scan-help').waitFor({state:'visible'});
  assert.equal(youtube,0);assert.equal(await page.locator('iframe').count(),0);await checkModal(1);
  await page.goto('https://tutorial.local.test/pembeli/mulai.html?card=MOCK01');
  await page.locator('#draft-form').waitFor({state:'visible'});
  assert.equal(youtube,1);assert.equal(await page.locator('iframe').count(),0);
  await page.fill('#business','Usaha Tutorial');await page.fill('#maps',review);
  await page.waitForFunction(()=>!document.querySelector('#continue').disabled);
  if([1440,390].includes(viewport.width))await page.screenshot({path:path.join(out,`button-${viewport.width}.png`),fullPage:true});
  await checkModal(2);await page.click('#continue');await page.locator('#summary').waitFor({state:'visible'});
  await page.fill('#reg-email','tutorial@example.test');await page.fill('#reg-password','local-test-password');await checkModal(3);
  await page.click('#summary-toggle-btn');await page.click('#back');await page.reload();await page.locator('#draft-form').waitFor({state:'visible'});
  const requestsBefore=youtube;await page.waitForTimeout(100);assert.equal(youtube,requestsBefore);await checkModal(2);
  assert.deepEqual(errors,[]);results.push({viewport,passed:true,steps:[1,2,3],directStep2:'card URL and restored draft',youtubeBeforeClick:0,modalCycles:4,inputAndStoragePreserved:true,overflow:false,errors,mutations});
  await context.close();
 }}finally{await browser.close();}
 fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify({network:'All intercepted; synthetic API responses; YouTube playback not tested',results},null,2));console.log(JSON.stringify({passed:true,viewports:results.length,screenshots:4,out}));
})().catch(e=>{console.error(e);process.exitCode=1;});
