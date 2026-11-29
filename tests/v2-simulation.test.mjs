import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {randomUUID}from'node:crypto';
import {buildRelease,verifyRelease,sha}from'../scripts/v2-release-lib.mjs';
import {prepareCandidate}from'../scripts/deploy-v2-scan-analytics-candidate.mjs';
const base=path.resolve('.backups/simulation-regressions-'+randomUUID());let release;
test('explicit simulation profile packages four synthetic-only functions and no production endpoints/credentials',async()=>{
 release=await buildRelease({profile:'simulation',destination:path.join(base,'release')});assert.equal(release.functionCount,4);assert.equal(release.security.networkAttempts,0);assert.ok(release.security.cases>=500);
 const manifest=JSON.parse(fs.readFileSync(path.join(release.root,'BUILD-MANIFEST.json')));
 for(const g of manifest.functions){const directory=path.join(release.root,'.vercel/output',g.directory);assert.equal(fs.existsSync(path.join(directory,'api')),false);assert.deepEqual(fs.readdirSync(path.join(directory,'lib')),['preview-simulation.mjs']);}
 for(const file of manifest.files.filter(f=>f.file.startsWith('static/'))){const text=fs.readFileSync(path.join(release.root,'.vercel/output',file.file),'utf8');assert.doesNotMatch(text,/https:\/\/[a-z0-9-]+\.supabase\.(co|com)|sb_publishable_[a-zA-Z0-9_-]+|https:\/\/rakyat-riview\.vercel\.app/);if(file.source?.endsWith('.html'))assert.match(text,/<script src="\/assets\/simulation-boundary.js"><\/script>/);}
});
test('simulation is explicit; invalid profile fails and legacy source remains untouched',async()=>{
 await assert.rejects(buildRelease({profile:'production-simulation'}),/Unknown build profile/);
 const manifest=JSON.parse(fs.readFileSync(path.join(release.root,'BUILD-MANIFEST.json')));
 for(const file of ['index.html','r/001/index.html','supabase-config.js']){
  const expected=manifest.inputs.find(f=>f.file===file);assert.equal(sha(fs.readFileSync(file)),expected.sha256);assert.match(fs.readFileSync(file,'utf8'),/supabase\.co/);
 }
 const result=await verifyRelease(release.root,{expectedSeal:release.seal});assert.equal(result.profile,'simulation');assert.equal(result.security.sourceArtifactParity,true);
});
test('missing boundary, altered CSP, injected production backend and altered simulation launcher fail verification',async()=>{
 for(const [name,mutate]of [
  ['missing-boundary',dir=>fs.renameSync(path.join(dir,'.vercel/output/static/assets/simulation-boundary.js'),path.join(dir,'removed-boundary.js'))],
  ['weak-csp',dir=>{const file=path.join(dir,'.vercel/output/config.json');fs.writeFileSync(file,fs.readFileSync(file,'utf8').replaceAll("connect-src 'self'","connect-src *"));}],
  ['production-backend',dir=>fs.cpSync('api',path.join(dir,'.vercel/output/functions/_functions/buyer.func/api'),{recursive:true})],
  ['dispatcher-fallback',dir=>fs.appendFileSync(path.join(dir,'.vercel/output/functions/_functions/buyer.func/dispatch.mjs'),"\nimport './api/buyer.js';\n")]
 ]){const dir=path.join(base,name);fs.cpSync(release.root,dir,{recursive:true});mutate(dir);await assert.rejects(verifyRelease(dir),/checksum|missing output/);}
});
test('candidate plan refuses simulation browser receipt with any external request',async()=>{
 fs.writeFileSync(path.join(release.root,'BROWSER-VERIFIED.json'),JSON.stringify({passed:true,profile:'simulation',seal:release.seal,functionCount:4,htmlChecks:76,externalRequests:1,serverNetworkAttempts:0,testScriptSha256:sha(fs.readFileSync('tests/v2-simulation-browser.test.mjs'))}));
 await assert.rejects(prepareCandidate({artifact:release.root,seal:release.seal,project:'prj_fixture',team:'team_fixture'}),/server AND browser egress/);
});
