import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {versionPublicBytes,versionReference} from '../scripts/v2-public-versioning.mjs';
import {readArchive} from '../lib/admin-archive.mjs';
import {requestBuyer} from '../assets/buyer-account.mjs';
test('Versioning never decodes or rewrites binary images/fonts',()=>{
 for(const file of ['assets/rakyat-review-logo.png','font.woff2','icon.ico']){const bytes=Buffer.from([0,137,255,128,13,10,0,26]);assert.equal(versionPublicBytes(file,bytes,'r2'),bytes);}
});
test('Versioned static references preserve other query/fragment and never version APIs',()=>{
 assert.equal(versionReference('../pembeli/maps.mjs?x=1&v=old#part','release2'),'../pembeli/maps.mjs?x=1&v=release2#part');
 assert.equal(versionReference('/api/buyer?action=session','r2'),'/api/buyer?action=session');
 assert.equal(versionReference('https://example.test/x.mjs','r2'),'https://example.test/x.mjs');
 const source=`import {x} from './x.mjs'; const y=()=>import('../y.mjs'); export {z} from './z.js';`;
 const built=versionPublicBytes('test.mjs',Buffer.from(source),'r2').toString();
 assert.match(built,/x\.mjs\?v=r2/);assert.match(built,/import\("\.\.\/y\.mjs\?v=r2"\)/);assert.match(built,/z\.js\?v=r2/);
 assert.notEqual(versionPublicBytes('test.mjs',Buffer.from(source),'r1').toString(),built);
});
test('Every main HTML page and transitive module is versioned by the build',()=>{
 for(const file of ['dashboard.html','admin-v2.html','pembeli/index.html','pembeli/mulai.html']){
  const built=versionPublicBytes(file,fs.readFileSync(file),'release2').toString();
  for(const ref of built.matchAll(/(?:src|href)=["']([^"']+\.(?:m?js|css)(?:\?[^"']*)?)["']/g))if(ref[1].startsWith('/'))assert.ok(ref[1].includes('v=release2'),ref[1]);
 }
});
test('Username 401 is terminal; legacy 401 retains refresh and retry',async()=>{
 const original=globalThis.fetch;let calls=[];
 try{globalThis.fetch=async(url,options)=>{calls.push(options.method==='POST'?JSON.parse(options.body).action:new URL(url,'https://test').searchParams.get('action'));return new Response(JSON.stringify({error:'Sesi berakhir',refreshable:false,auth_method:'username'}),{status:401});};
 await assert.rejects(requestBuyer('dashboard'));assert.deepEqual(calls,['dashboard']);
 calls=[];globalThis.fetch=async(url,options)=>{const action=options.method==='POST'?JSON.parse(options.body).action:new URL(url,'https://test').searchParams.get('action');calls.push(action);return new Response(JSON.stringify(action==='refresh'?{success:true}:calls.length===1?{error:'Expired'}:{cards:[]}),{status:calls.length===1?401:200});};
 assert.deepEqual(await requestBuyer('dashboard'),{cards:[]});assert.deepEqual(calls,['dashboard','refresh','dashboard']);
 }finally{globalThis.fetch=original;}
});
test('Exact total avoids empty archive request; unknown totals and capped pages remain complete',async()=>{
 const original=globalThis.fetch;try{let calls=0;globalThis.fetch=async(url,options)=>{calls++;assert.equal(options.headers.Prefer,'count=exact');return new Response(JSON.stringify([{card_code:'ARCHIVE1',ordinal:1}]),{headers:{'Content-Range':'0-0/1'}});};
 assert.equal((await readArchive({url:'https://test',key:'sb_secret_example'})).length,1);assert.equal(calls,1);
 calls=0;globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify(calls<=2?[{card_code:'ARCHIVE'+calls,ordinal:calls}]:[]));};
 assert.equal((await readArchive({url:'https://test',key:'sb_secret_example'})).length,2);assert.equal(calls,3);
 calls=0;globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify([{card_code:'ARCHIVE'+calls,ordinal:calls}]),{headers:{'Content-Range':(calls-1)+'-'+(calls-1)+'/2'}});};
 assert.equal((await readArchive({url:'https://test',key:'sb_secret_example'})).length,2);assert.equal(calls,2);
 }finally{globalThis.fetch=original;}
});
