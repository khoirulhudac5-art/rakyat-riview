import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {getCardPublicOrigin} from '../lib/admin-readonly.mjs';

test('Admin production API URL ignores alternate and forwarded hosts',()=>{
 for(const host of ['rakyat.reviews','rakyat-riview.vercel.app','rakyat-riview-immutable-rakprem.vercel.app']){
  assert.equal(getCardPublicOrigin({VERCEL:'1',CARD_PUBLIC_ORIGIN:'https://rakyat.reviews'},{headers:{host,'x-forwarded-proto':'https'}}),'https://rakyat.reviews');
 }
});
test('Admin staging API retains isolated Preview origin',()=>{
 const host='rakyat-riview-soft3d-885ba5fd-rakprem.vercel.app';
 assert.equal(getCardPublicOrigin({RR_V2_STAGING:'1',VERCEL:'1'},{headers:{host,'x-forwarded-proto':'https'}}),'https://'+host);
});
test('Frontend QR, ZIP, CSV, NFC and detail URL builders share canonical production domain',()=>{
 const source=fs.readFileSync('assets/admin-v2.js','utf8');
 const builders=source.slice(source.indexOf('const PRODUCTION_ORIGIN'),source.indexOf('function formatOrderNumber'));
 const permanent=source.slice(source.indexOf('function permanentUrl('),source.indexOf('function renderChart('));
 for(const hostname of ['rakyat.reviews','rakyat-riview.vercel.app','rakyat-riview-soft3d-885ba5fd-rakprem.vercel.app']){
  const context={location:{hostname,origin:'https://'+hostname},state:{urlsAvailable:true},encodeURIComponent};vm.createContext(context);vm.runInContext(builders+permanent,context);
  const expected=(hostname.includes('-soft3d-')?'https://'+hostname:'https://rakyat.reviews')+'/r/ABC12345';
  assert.equal(context.getProductionPermanentUrl('ABC12345'),expected);
  assert.equal(context.permanentUrl({card_code:'ABC12345'}),expected);
 }
});
