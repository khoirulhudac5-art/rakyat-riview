import test from 'node:test';import assert from 'node:assert/strict';
import {businessSupabaseTarget,stagingFetch,V2_STAGING_URL} from '../lib/v2-staging-target.mjs';
import {supabaseAdminRpc,normalizeAdminSupabaseUrl,isAllowedAdminOrigin} from '../lib/admin-production.mjs';
import {markVerifiedAdminRequest} from '../lib/service-role-boundary.mjs';
import {config} from '../lib/buyer-service.mjs';
import {isAllowedOrigin} from '../lib/buyer-service.mjs';
import {supabaseAdminReadPage} from '../lib/admin-readonly.mjs';
import {createLiveGenerateTransport} from '../lib/admin-generate-live.mjs';
test('explicit staging profile pins target and rejects production/mixed pilot settings before transport',()=>{
 const env={RR_V2_STAGING:'1',SUPABASE_URL:V2_STAGING_URL};assert.equal(businessSupabaseTarget('https://production.invalid',env),V2_STAGING_URL);
 for(const patch of [{SUPABASE_URL:'https://svuagnobufhfpgzmsyxx.supabase.co'},{VERCEL_ENV:'production'},{VERCEL_TARGET_ENV:'production'},{BUYER_PILOT_ENABLED:'true'},{BUYER_RESTRICTED_APP:'true'},{ADMIN_GENERATE_LIVE_LOCAL:'true'},{CARD_PUBLIC_ORIGIN:'https://rakyat-riview.vercel.app'},{BUYER_APP_ORIGIN:'https://rakyat-riview.vercel.app'},{ADMIN_V2_ORIGIN:'https://rakyat-riview.vercel.app'}])assert.throws(()=>businessSupabaseTarget('https://production.invalid',{...env,...patch}));
});
test('staging egress rejects production and converter hosts, forces no redirect; no external transport',async()=>{
 let calls=0;const fetch=stagingFetch(async(url,options)=>{calls++;assert.equal(new URL(url).origin,V2_STAGING_URL);assert.equal(options.redirect,'error');return{ok:true};});
 for(const url of ['https://svuagnobufhfpgzmsyxx.supabase.co/rest/v1/card','https://productmate.com/api/v1/google-review-link'])await assert.rejects(fetch(url),{code:'RR_STAGING_EGRESS_DENIED'});
 assert.equal(calls,0);await fetch(V2_STAGING_URL+'/auth/v1/settings');assert.equal(calls,1);
});
test('admin and buyer source use staging only; bad target fails before fetch',async()=>{
 const prior={...process.env},fetch=globalThis.fetch;try{
 Object.assign(process.env,{RR_V2_STAGING:'1',SUPABASE_URL:V2_STAGING_URL,SUPABASE_SECRET_KEY:'sb_secret_staging_fixture',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',BUYER_INTEGRATION_ENABLED:'true',BUYER_APP_ORIGIN:'https://rakyat-riview-stagingfixture-rakprem.vercel.app',ADMIN_V2_ORIGIN:'http://127.0.0.1:4199'});
 for(const k of ['VERCEL_ENV','VERCEL_TARGET_ENV','BUYER_PILOT_ENABLED','BUYER_RESTRICTED_APP','ADMIN_GENERATE_LIVE_LOCAL'])delete process.env[k];
 assert.equal(config().url,V2_STAGING_URL);assert.equal(normalizeAdminSupabaseUrl(V2_STAGING_URL),V2_STAGING_URL);assert.equal(normalizeAdminSupabaseUrl('https://svuagnobufhfpgzmsyxx.supabase.co'),null);assert.equal(isAllowedAdminOrigin('http://127.0.0.1:4199'),true);assert.equal(isAllowedAdminOrigin('https://rakyat-riview.vercel.app'),false);
 let calls=0;globalThis.fetch=stagingFetch(async url=>{calls++;assert.equal(String(url),V2_STAGING_URL+'/rest/v1/rpc/admin_read_v2_audit');return{ok:true,json:async()=>[]};});
 const req={headers:{}};markVerifiedAdminRequest(req);assert.deepEqual(await supabaseAdminRpc('admin_read_v2_audit',{},req),[]);assert.equal(calls,1);
 process.env.ADMIN_V2_READ_CONTRACT_READY='true';
 globalThis.fetch=stagingFetch(async url=>{calls++;assert.equal(new URL(url).origin,V2_STAGING_URL);assert.equal(new URL(url).pathname,'/rest/v1/rpc/admin_read_v2_inventory');return{ok:true,json:async()=>[]};});
 assert.deepEqual(await supabaseAdminReadPage('cards',null,req),[]);assert.equal(calls,2);
 const disabledLegacy=createLiveGenerateTransport({approvedRequestId:'00000000-0000-4000-8000-000000000001',operator:'staging:test',fetchImpl:()=>{throw Error('Legacy transport must not run');}});
 await assert.rejects(disabledLegacy({p_request_id:'00000000-0000-4000-8000-000000000001',p_quantity:1,p_actor:'staging:test'},req));assert.equal(calls,2);
 assert.equal(isAllowedOrigin('https://rakyat-riview.vercel.app',config()),false);
 process.env.SUPABASE_URL='https://svuagnobufhfpgzmsyxx.supabase.co';assert.throws(config);await assert.rejects(supabaseAdminRpc('admin_read_v2_audit',{},req));assert.equal(calls,2);
 }finally{globalThis.fetch=fetch;for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);}
});
