// Runs in a fresh process with fixture-only environment. Every fetch is a mock;
// no request is sent to Supabase, Google, Vercel or a database.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { createHmac } from 'node:crypto';
import { artifactLookup, resolveRoute } from './v2-route-check.mjs';

const root = path.resolve(process.argv[2]);
const source = path.resolve(process.argv[3]);
const origin = 'https://rakyat-riview.vercel.app';
const target = 'https://svuagnobufhfpgzmsyxx.supabase.co';
const review = 'https://search.google.com/local/writereview?placeid=ChITestFixtureOnly';
const fixture = {
  NODE_ENV: 'production', VERCEL: '1', SUPABASE_URL: target, SUPABASE_SECRET_KEY: 'sb_secret_fixture_not_a_real_credential', SUPABASE_PUBLISHABLE_KEY: 'fixture-public',
  ADMIN_PASSWORD: 'local-fixture-password-123456', ADMIN_SESSION_SECRET: 'local-fixture-signing-secret-'.repeat(3),
  ADMIN_V2_SESSION_SECRET: 'local-fixture-v2-signing-secret-'.repeat(3), ADMIN_V2_PASSWORD: 'local-fixture-v2-password-123456',
  ADMIN_V2_PRODUCTION_ENABLED: 'true', ADMIN_V2_READ_CONTRACT_READY: 'true', ADMIN_V2_GENERATE_ENABLED: 'true', ADMIN_V2_ORIGIN: origin,
  BUYER_INTEGRATION_ENABLED: 'true', BUYER_FIRST_CLAIM_ENABLED: 'true', BUYER_GOOGLE_ENABLED: 'true', BUYER_APP_ORIGIN: origin,
  BUYER_PILOT_ENABLED: 'false', BUYER_RESTRICTED_APP: 'false', CARD_PUBLIC_ORIGIN: origin,
  ADMIN_V2_CREATION_ENABLED: 'true', ADMIN_V2_RESET_ENABLED: 'true', ADMIN_V2_INVENTORY_ENABLED: 'true', ADMIN_BUYER_RECOVERY_ENABLED: 'true'
};
Object.assign(process.env, fixture);
const forbidden = () => { throw Error('Native network forbidden by security gate'); };
http.request = https.request = http.get = https.get = net.connect = net.createConnection = forbidden;
let calls = [], emailConfirmed = true;
globalThis.fetch = async (url, options = {}) => {
  const parsed = new URL(url);
  if (![target, 'https://productmate.com'].includes(parsed.origin)) throw Error('Unexpected upstream blocked');
  calls.push({ path: parsed.pathname, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
  let data;
  if (parsed.pathname === '/auth/v1/user') data = { id: 'fixture-buyer', email: 'fixture@example.test', email_confirmed_at: emailConfirmed ? '2026-01-01T00:00:00Z' : null, identities: [{ provider: 'email' }] };
  else if (parsed.pathname.endsWith('/buyer_v2_list_cards')) data = [{ card_code: 'TESTCARD', active: true }];
  else if (parsed.pathname.endsWith('/buyer_v2_analytics')) data = { total_cards: 1, total_scans: 3 };
  else if (parsed.pathname.endsWith('/resolve_and_record_card_scan')) data = { status: 'active', review_url: review };
  else if (parsed.pathname.endsWith('/admin_generate_v2_cards_direct')) {
    const args = JSON.parse(options.body); data = { success: true, batch_id: args.p_request_id, cards: args.p_cards };
  }
  else if (['/rest/v1/rpc/activate_review_card', '/rest/v1/rpc/update_card_review_url'].includes(parsed.pathname)) data = false;
  else if (parsed.pathname.endsWith('/google-review-link')) data = { review_url: review, place_id: 'ChITestFixtureOnly' };
  else data = { success: true };
  return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
};
console.error = () => {}; // Configuration diagnostics contain no useful gate output.
const response = () => ({ statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; return this; }, end() { return this; } });
const adminHeaders = { origin, 'content-type': 'application/json', 'x-admin-request': '1', 'sec-fetch-site': 'same-origin', host: new URL(origin).host };
const buyerHeaders = { origin, 'content-type': 'application/json', 'x-buyer-request': '1', 'sec-fetch-site': 'same-origin' };
const cases = [];
const deny = (entry, method, body = {}, headers = adminHeaders, query = {}) => cases.push({ entry, method, body, headers, query, deny: true });
const adminMutations = ['create-card', 'admin-create-v2', 'admin-set-v2-ready', 'admin-reset-v2', 'admin-recover-v2-owner'];
for (const entry of adminMutations) {
  for (const cookie of ['', '__Host-rr_buyer_a=fixture-buyer-session', '__Host-rr_admin=forged']) deny(entry, 'POST', { card_code: '999', quantity: 1 }, { ...adminHeaders, cookie, authorization: 'Bearer fixture-buyer-token' });
  deny(entry, 'POST', { card_code: '999' }, { ...adminHeaders, 'sec-fetch-site': 'cross-site' });
}
for (const entry of ['list-cards', 'admin-v2-cards', 'admin-session']) {
  deny(entry, 'GET'); deny(entry, 'GET', {}, { ...adminHeaders, cookie: '__Host-rr_buyer_a=fixture-buyer-session' });
}
for (const entry of ['v2-admin', 'admin-v2-readonly']) {
  for (const action of ['session', 'cards', 'audit']) deny(entry, 'GET', {}, adminHeaders, { action });
  for (const action of ['create', 'archive', 'restore', 'reissue-token', 'reset']) {
    for (const cookie of ['', '__Host-rr_buyer_a=fixture-buyer-session']) deny(entry, 'POST', { action, card_code: 'TESTCARD', quantity: 1 }, { ...adminHeaders, cookie });
  }
  deny(entry, 'POST', { action: 'login', password: 'wrong-fixture-password' });
}
deny('admin-login', 'POST', { password: 'wrong-fixture-password' });
for (const action of ['cards', 'dashboard', 'analytics', 'session']) deny('buyer', 'GET', {}, buyerHeaders, { action });
for (const action of ['first-claim', 'update', 'update-password', 'claim', 'activate']) deny('buyer', 'POST', { action, card_code: 'TESTCARD', business_name: 'Fixture', review_url: review, password: 'fixture-new-password' }, buyerHeaders);
deny('buyer-google', 'POST', { action: 'callback', code: 'fixture', state: 'forged' }, buyerHeaders);
deny('activate-card', 'POST', { card_code: '999' }, {});
deny('update-card', 'POST', { card_code: '999' }, {});
const required = ['create-card', 'admin-create-v2', 'admin-set-v2-ready', 'admin-reset-v2', 'admin-recover-v2-owner', 'list-cards', 'admin-v2-cards', 'admin-session', 'v2-admin', 'admin-v2-readonly', 'admin-login', 'admin-logout', 'buyer', 'buyer-status', 'buyer-google', 'activate-card', 'update-card', 'card-redirect', 'pilot-redirect', 'convert-review'];
const handlers = new Map();
const manifest = JSON.parse(fs.readFileSync(path.join(root, fs.existsSync(path.join(root,'BUILD-MANIFEST.json'))?'BUILD-MANIFEST.json':'RC-MANIFEST.json')));
const config = JSON.parse(fs.readFileSync(path.join(root, '.vercel/output/config.json')));
const lookup = artifactLookup(manifest, config);
async function load(entry, artifact) {
  const key = entry + artifact;
  if (!handlers.has(key)) {
    const group = manifest.functions.find(group => group.entries.includes('api/' + entry + '.js'));
    const file = artifact ? path.join(root, '.vercel/output', group.directory, 'dispatch.mjs') : path.join(source, 'api', entry + '.js');
    const handler = (await import(pathToFileURL(file).href)).default;
    assert.equal(typeof handler, 'function', 'Missing callable handler: ' + entry);
    handlers.set(key, handler);
  }
  return handlers.get(key);
}
async function call(entry, artifact, method, body, headers, query = {}) {
  calls = [];
  const res = response();
  if (artifact) {
    const route = resolveRoute(config, '/api/' + entry, new URLSearchParams(query).toString(), lookup);
    assert.equal(route.entry, 'api/' + entry + '.js');
    query = Object.fromEntries(new URLSearchParams(route.query));
  }
  await (await load(entry, artifact))({ method, body, headers: { ...headers }, query, socket: { remoteAddress: '127.0.0.1' } }, res);
  return { status: res.statusCode, calls: structuredClone(calls), cookie: res.headers['set-cookie'], body: res.body };
}
try {
  assert.deepEqual(fs.readdirSync(path.join(source, 'api')).filter(f => f.endsWith('.js')).map(f => f.slice(0, -3)).sort(), [...required].sort(), 'An API entrypoint has no security policy; review it before building.');
  for (const entry of required) { await load(entry, false); await load(entry, true); }
  for (const item of cases) {
    const a = await call(item.entry, false, item.method, item.body, item.headers, item.query);
    const b = await call(item.entry, true, item.method, item.body, item.headers, item.query);
    assert.ok(a.status >= 400 && a.status < 500, 'Source security rejection missing: ' + item.entry + ' status ' + a.status);
    assert.equal(a.calls.length, 0, 'Source reached upstream before authorization: ' + item.entry);
    assert.equal(b.status, a.status, 'Artifact rejection differs: ' + item.entry);
    assert.deepEqual(b.body, a.body, 'Artifact error response differs: ' + item.entry);
    assert.equal(b.calls.length, 0, 'Artifact reached upstream before authorization: ' + item.entry);
    const injected = await call(item.entry, true, item.method, item.body, item.headers, { ...item.query, __rr_endpoint: 'admin-logout' });
    assert.equal(injected.status, a.status, 'Query injection changed the selected handler: ' + item.entry);
    assert.equal(injected.calls.length, 0);
  }
  let dispatchRejections = 0;
  for (const group of manifest.functions) {
    const dispatch = (await import(pathToFileURL(path.join(root, '.vercel/output', group.directory, 'dispatch.mjs')).href)).default;
    for (const selected of [undefined, '', '../create-card', '__proto__', ['create-card', 'buyer'], ...required.filter(e => !group.entries.includes('api/' + e + '.js'))]) {
      calls = []; const res = response();
      await dispatch({method:'POST',body:{},query:{__rr_endpoint:selected},headers:{}},res);
      assert.equal(res.statusCode,404,'Unknown/cross-group selector must fail closed');
      assert.equal(calls.length,0); dispatchRejections++;
    }
  }
  // Exercise every deployed dispatcher, not just protected endpoints, and
  // preserve public/status/logout and invalid-method/input contracts as well.
  let methodParityCases = 0;
  for (const entry of required) for (const method of ['GET', 'POST']) {
    const query = {action:'session',card:'TESTCARD',code:'TESTCARD'};
    const a=await call(entry,false,method,{},adminHeaders,query);
    const b=await call(entry,true,method,{},adminHeaders,query);
    assert.equal(b.status,a.status,'Method contract differs: '+entry);
    assert.deepEqual(b.body,a.body,'Response contract differs: '+entry);
    assert.deepEqual(b.calls,a.calls,'Upstream contract differs: '+entry);
    assert.deepEqual(b.cookie,a.cookie,'Cookie contract differs: '+entry);
    methodParityCases++;
  }
  // Genuine admin session: generation remains possible through one atomic RPC.
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 300, nonce: 'fixture-nonce' })).toString('base64url');
  const signature = createHmac('sha256', fixture.ADMIN_SESSION_SECRET).update(payload).digest('base64url');
  const cookie = '__Host-rr_admin=' + payload + '.' + signature;
  for (const artifact of [false, true]) {
    const result = await call('create-card', artifact, 'POST', { card_code: '999' }, { ...adminHeaders, cookie });
    assert.equal(result.status, 200); assert.equal(result.body.card_url, '/r/999');
    assert.deepEqual(result.calls.map(c => c.path), ['/rest/v1/rpc/create_review_card']);
    const invalid = await call('create-card', artifact, 'POST', { card_code: '../invalid' }, { ...adminHeaders, cookie });
    assert.equal(invalid.status, 400); assert.equal(invalid.calls.length, 0);
    const login = await call('v2-admin', artifact, 'POST', { action: 'login', password: fixture.ADMIN_V2_PASSWORD }, adminHeaders);
    assert.equal(login.status, 200, 'Production admin facade is not reachable');
    assert.ok(String(login.cookie).includes('__Host-rr_admin_v2='));
    const productionCreate = await call('v2-admin', artifact, 'POST', { action: 'create', quantity: 1, request_id: '00000000-0000-4000-8000-000000000001' }, { ...adminHeaders, cookie: String(login.cookie).split(';')[0] });
    assert.equal(productionCreate.status, 200);
    assert.match(productionCreate.body.cards[0].card_code, /^[A-Z2-9]{8}$/);
    assert.ok(productionCreate.calls.some(c => c.path.endsWith('/admin_generate_v2_cards_direct')));
    const direct = await call('convert-review', artifact, 'POST', { maps_url: review }, {});
    assert.equal(direct.status, 200); assert.equal(direct.calls.length, 0);
    const buyerCookie = { ...buyerHeaders, cookie: '__Host-rr_buyer_a=fixture-access' };
    const claim = await call('buyer', artifact, 'POST', { action: 'first-claim', card_code: 'TESTCARD', business_name: 'Fixture', review_url: review }, buyerCookie);
    assert.equal(claim.status, 200); assert.ok(claim.calls.some(c => c.path.endsWith('/buyer_claim_v2_direct')));
    emailConfirmed=false;
    const unverifiedClaim=await call('buyer',artifact,'POST',{action:'first-claim',card_code:'TESTCARD',business_name:'Fixture',review_url:review},buyerCookie);
    assert.equal(unverifiedClaim.status,403);assert.ok(!unverifiedClaim.calls.some(c=>c.path.includes('/rest/v1/')));
    const unverifiedExchange=await call('buyer',artifact,'POST',{action:'exchange-session',access_token:'fixture-access',refresh_token:'fixture-refresh'},buyerHeaders);
    assert.equal(unverifiedExchange.status,401);
    emailConfirmed=true;
    const dash = await call('buyer', artifact, 'GET', {}, buyerCookie, { action: 'dashboard' });
    assert.equal(dash.status, 200); assert.ok(dash.calls.some(c => c.path.endsWith('/buyer_v2_analytics')));
    const redirect = await call('card-redirect', artifact, 'GET', {}, { 'user-agent': 'fixture' }, { code: 'TESTCARD' });
    assert.equal(redirect.status, 302); assert.ok(redirect.calls.some(c => c.path.endsWith('/resolve_and_record_card_scan')));
    const legacy = { card_code: '999', activation_code: 'fixture-invalid-code', business_name: 'Fixture', review_url: review, pin: 'fixture-invalid-pin' };
    for (const entry of ['activate-card', 'update-card']) {
      const rejected = await call(entry, artifact, 'POST', legacy, {});
      assert.equal(rejected.status, 400, 'Legacy proof/PIN rejection missing: ' + entry);
      assert.equal(rejected.body.success, false);
    }
  }
  process.stdout.write(JSON.stringify({ passed: true, deniedCases: cases.length, injectedQueryDenials: cases.length, dispatchRejections, methodParityCases, handlersLoaded: required.length, functionCount: manifest.functions.length, positiveParityScenarios: 10, nodeVersion: process.version, network: 'mock-only' }));
} catch (error) {
  process.stdout.write(JSON.stringify({ passed: false, reason: error.message }));
  process.exitCode = 1;
}
