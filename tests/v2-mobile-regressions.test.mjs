import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { converter, bindMapsInput, directReview, resolveMaps } from '../pembeli/maps.mjs';
import { saveDraft, loadDraft, removeDraft } from '../pembeli/drafts.mjs';
import { installCallbackRoutes } from '../lib/auth-callback-routing.mjs';
import buyer from '../api/buyer.js';

const review = 'https://search.google.com/local/writereview?placeid=ChITestFixtureOnly';
const storage = () => {
  const data = new Map();
  return { getItem: key => data.get(key) || null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
};
const tick = () => new Promise(resolve => setImmediate(resolve));
function dom() {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { value: '', hidden: true, disabled: false, textContent: '', dataset: {}, handlers: {},
      addEventListener(name, fn) { this.handlers[name] = fn; }, removeEventListener(name) { delete this.handlers[name]; },
      setAttribute() {}, removeAttribute() {}, focus() {} });
    return nodes.get(id);
  };
  return { getElementById: get };
}

test('one paste plus input/change creates one conversion; paste fallback works without input', async () => {
  for (const firesInput of [true, false]) {
    const input = dom().getElementById('maps'); let scheduled, calls = 0;
    const updates = [];
    const work = converter({ schedule: fn => { scheduled = fn; }, cancel() {}, update: result => updates.push(result), resolve: async () => { calls++; return { review_url: review }; } });
    const dispose = bindMapsInput(input, work);
    input.handlers.paste(); input.value = 'https://maps.app.goo.gl/fixture';
    if (firesInput) input.handlers.input();
    await new Promise(resolve => setTimeout(resolve, 10));
    input.handlers.change(); await scheduled();
    work.input(input.value); assert.equal(calls, 1); assert.equal(updates.at(-1).url, review);
    dispose();
  }
});

test('stale scheduled tasks and disposed converters never send a request', async () => {
  const tasks = []; let calls = 0;
  const work = converter({ schedule: fn => tasks.push(fn), cancel() {}, resolve: async () => { calls++; return { review_url: review }; }, update() {} });
  work.input('https://maps.app.goo.gl/old'); work.input('https://maps.app.goo.gl/new');
  await tasks[0](); assert.equal(calls, 0);
  work.dispose(); await tasks[1](); assert.equal(calls, 0);
});

test('conversion failure retries the same value explicitly without requiring another paste', async () => {
  let scheduled, calls = 0; const updates = [];
  const work = converter({ schedule: fn => { scheduled = fn; }, cancel() {}, update: result => updates.push(result),
    resolve: async () => { if (++calls === 1) throw Error('Fixture transient failure'); return { review_url: review }; }
  });
  work.input('https://maps.app.goo.gl/fixture'); await scheduled(); assert.equal(updates.at(-1).state, 'error');
  work.input('https://maps.app.goo.gl/fixture'); await scheduled(); assert.equal(updates.at(-1).url, review); assert.equal(calls, 2);
});

test('resolver works without AbortSignal.any and propagates cancellation with mocked fetch', async () => {
  const originalFetch = globalThis.fetch, originalAny = AbortSignal.any;
  try {
    AbortSignal.any = undefined;
    globalThis.fetch = async (url, options) => { assert.equal(url, '/api/convert-review'); assert.ok(options.signal); return { ok: true, json: async () => ({ review_url: review }) }; };
    assert.equal((await resolveMaps('https://maps.app.goo.gl/fixture')).review_url, review);
    globalThis.fetch = async (_, options) => new Promise((resolve, reject) => {
      const aborted = () => reject(new DOMException('cancelled', 'AbortError'));
      if (options.signal.aborted) aborted(); else options.signal.addEventListener('abort', aborted, { once: true });
    });
    const abort = new AbortController(); const result = resolveMaps('https://maps.app.goo.gl/fixture', abort.signal); abort.abort();
    await assert.rejects(result, { name: 'AbortError' });
  } finally { globalThis.fetch = originalFetch; AbortSignal.any = originalAny; }
});

function wizardContext(draft, search = '?card=TESTCARD') {
  const document = dom(), sessionStorage = storage(), localStorage = storage();
  if (draft) saveDraft(sessionStorage, 'TESTCARD', draft);
  let scheduled;const requests=[];
  const context = vm.createContext({ console, URLSearchParams, document, location: { search }, sessionStorage, localStorage,
    converter: opts => converter({ ...opts, schedule: fn => { scheduled = fn; }, cancel() {} }),
    bindMapsInput, resolveMaps: async () => ({ review_url: review }), directReview, saveDraft, loadDraft, removeDraft,
    googleLogin() {}, mountReviewFallback() {}, setTimeout,
    fetch: async (url, options = {}) => {
      requests.push({url,body:options.body?JSON.parse(options.body):null});
      if (url.includes('action=mode')) return {ok:true,json:async()=>({mode:'supabase'})};
      if (url.includes('buyer-status')) return { ok: true, json: async () => ({ code: 'TESTCARD', activation_state: 'inactive' }) };
      return { ok: false, status: 401, json: async () => ({}) };
    }
  });
  vm.runInContext(fs.readFileSync('pembeli/wizard.mjs', 'utf8').replace(/^import .*;\r?\n/gm, ''), context);
  return { context, document, sessionStorage, localStorage, requests, task: () => scheduled() };
}

test('wizard preserves mixed-case card code in status lookup, draft and claim for every URL alias', async () => {
  const code='RRSTGaB12cD34eF56gH78iJ9';
  for(const key of ['card','kartu','code']){
    const w=wizardContext(undefined,'?'+key+'='+encodeURIComponent(' '+code+' '));await tick();
    assert.equal(new URL(w.requests.find(r=>r.url.includes('buyer-status')).url,'https://fixture.invalid').searchParams.get('card'),code);
    const el=w.document.getElementById;el('business').value='Synthetic';el('maps').value=review;el('maps').handlers.input();
    assert.equal(loadDraft(w.sessionStorage,code).name,'Synthetic');
    assert.equal(loadDraft(w.sessionStorage,code.toUpperCase()),null);
    await vm.runInContext('account={id:"fixture-user"};executeClaim()',w.context);
    assert.equal(w.requests.find(r=>r.body?.action==='first-claim').body.card_code,code);
  }
});

test('wizard persists async canonical immediately and duplicate change keeps it ready', async () => {
  const w = wizardContext(); await tick(); const el = w.document.getElementById;
  el('business').value = 'Fixture'; el('draft-form').hidden = false;
  el('maps').value = 'https://maps.app.goo.gl/fixture'; el('maps').handlers.input(); await w.task();
  assert.equal(loadDraft(w.sessionStorage, 'TESTCARD').canonical, review);
  assert.equal(loadDraft(w.localStorage, 'TESTCARD').canonical, review);
  el('maps').handlers.change(); assert.equal(vm.runInContext('canonical', w.context), review);
});

test('wizard restores summary synchronously from saved canonical without resolver', async () => {
  const w = wizardContext({ name: 'Fixture', maps: 'https://maps.app.goo.gl/fixture', canonical: review, step: 3 });
  await tick();
  assert.equal(w.document.getElementById('summary').hidden, false);
  assert.equal(w.document.getElementById('draft-form').hidden, true);
  assert.equal(w.document.getElementById('sum-link').textContent, review);
});

function callbackHarness({ hash = '#access_token=fixture-access&refresh_token=fixture-refresh', search = '', pending, localCard, blockedStorage = false, respond } = {}) {
  const document = dom(), localStorage = storage(), sessionStorage = storage(), redirects = [], calls = [];
  if (localCard) localStorage.setItem('rr-pending-card', localCard);
  const user = { id: 'fixture-user', pending_activation: pending };
  const window = { location: { search, hash, pathname: '/pembeli/auth-callback', replace: url => redirects.push(url) }, history: { replaceState(_, __, path) { window.location.hash = ''; window.location.search = path.includes('?') ? path.slice(path.indexOf('?')) : ''; } } };
  for (const [key, value] of Object.entries({ localStorage, sessionStorage })) Object.defineProperty(window, key, { get() { if (blockedStorage) throw Error('Storage denied'); return value; } });
  const context = vm.createContext({ console, window, document, URLSearchParams, directReview, loadDraft, removeDraft,
    fetch: async (url, options) => {
      assert.ok(url.startsWith('/api/buyer')); assert.equal(options.credentials, 'same-origin');
      const body = options.body ? JSON.parse(options.body) : null;
      const action = body?.action || new URL(url, 'https://fixture.invalid').searchParams.get('action');
      calls.push({ action, body });
      const response = await respond?.(action, body, calls);
      if (response) return { ok: response.status < 400, status: response.status, json: async () => response.data };
      const data = action === 'cards' ? { cards: [] } : action === 'first-claim' ? { success: true } : { success: true, user };
      return { ok: true, status: 200, json: async () => data };
    }
  });
  vm.runInContext(fs.readFileSync('pembeli/auth-callback.mjs', 'utf8').replace(/^import .*;\r?\n/gm, ''), context);
  return { document, window, localStorage, calls, redirects, context };
}
const pending = { card_code: 'CARD_BBB', business_name: 'Fixture business', review_url: review };

test('callback claims from metadata across browsers with blocked storage and goes straight to dashboard', async () => {
  const h = callbackHarness({ pending, blockedStorage: true }); await tick();
  assert.equal(h.window.location.hash, '');
  assert.deepEqual(h.calls.map(c => c.action), ['exchange-session', 'cards', 'first-claim']);
  assert.equal(h.calls.at(-1).body.card_code, pending.card_code); assert.deepEqual(h.redirects, ['/dashboard.html']);
});

test('metadata card wins over stale local pointer; explicit different card never borrows metadata', async () => {
  const h = callbackHarness({ pending, localCard: 'CARD_AAA' }); await tick();
  assert.equal(h.calls.at(-1).body.card_code, 'CARD_BBB');
  assert.equal(h.localStorage.getItem('rr-pending-card'), 'CARD_AAA');
  const other = callbackHarness({ pending, search: '?card=CARD_AAA' }); await tick();
  assert.equal(other.calls.some(c => c.action === 'first-claim'), false);
  assert.equal(other.redirects.length, 0); assert.equal(other.document.getElementById('callback-action-resume').hidden, false);
});

test('failed claim remains on callback, retry preserves session and serializes double clicks', async () => {
  let fail = true;
  const h = callbackHarness({ pending, respond: action => action === 'first-claim' && fail ? { status: 503, data: { error: 'Fixture service unavailable' } } : null }); await tick();
  assert.equal(h.redirects.length, 0); assert.match(h.document.getElementById('callback-error-desc').textContent, /Fixture service unavailable/);
  assert.equal(h.document.getElementById('callback-retry').hidden, false);
  fail = false; await Promise.all([h.document.getElementById('callback-retry').onclick(), h.document.getElementById('callback-retry').onclick()]);
  assert.equal(h.calls.filter(c => c.action === 'exchange-session').length, 1);
  assert.equal(h.calls.filter(c => c.action === 'first-claim').length, 2);
  assert.deepEqual(h.redirects, ['/dashboard.html']);
});

test('expired access cookie refreshes once; repeated callback for owned active card skips claim', async () => {
  let expired = true;
  const h = callbackHarness({ hash: '', pending, respond: action => {
    if (action === 'session' && expired) { expired = false; return { status: 401, data: {} }; }
    if (action === 'cards') return { status: 200, data: { cards: [{ card_code: pending.card_code, active: true }] } };
  } }); await tick();
  assert.deepEqual(h.calls.map(c => c.action), ['session', 'refresh', 'session', 'cards']);
  assert.deepEqual(h.redirects, ['/dashboard.html']);
});

test('code/token_hash is scrubbed, exchanged once, and claim retry keeps established session', async () => {
  for (const search of ['?code=fixture-private-code','?token_hash='+'a'.repeat(64)+'&type=email']) {
    let fail=true;
    const h=callbackHarness({hash:'',search,pending,respond:action=>action==='first-claim'&&fail?{status:503,data:{error:'fixture retry'}}:null});await tick();
    assert.equal(h.window.location.search,'');assert.equal(h.redirects.length,0);
    assert.equal(h.calls[0].action,'complete-verification');fail=false;
    await h.document.getElementById('callback-retry').onclick();
    assert.equal(h.calls.filter(c=>c.action==='complete-verification').length,1);assert.deepEqual(h.redirects,['/dashboard.html']);
  }
});
test('invalid verification never redirects or refreshes an unrelated existing account',async()=>{
 const h=callbackHarness({hash:'',search:'?code=expired',respond:action=>action==='complete-verification'?{status:401,data:{error:'expired'}}:null});await tick();
 assert.deepEqual(h.calls.map(c=>c.action),['complete-verification']);assert.deepEqual(h.redirects,[]);assert.equal(h.window.location.search,'');
});

test('default email token_hash matches Auth-only and a stale local pointer never initiates a claim',async()=>{
 const h=callbackHarness({hash:'',search:'?token_hash='+'a'.repeat(64),localCard:'STALECARD'});await tick();
 assert.equal(h.calls[0].action,'complete-verification');assert.equal(h.calls[0].body.type,'email');
 assert.deepEqual(h.calls.map(c=>c.action),['complete-verification']);assert.deepEqual(h.redirects,['/dashboard.html']);
 assert.equal(h.localStorage.getItem('rr-pending-card'),'STALECARD');
});

test('expired email link goes to dashboard with existing session but never claims a pending card',async()=>{
 const h=callbackHarness({hash:'#error=access_denied&error_code=otp_expired',pending});await tick();
 assert.deepEqual(h.calls.map(c=>c.action),['session']);assert.deepEqual(h.redirects,['/dashboard.html']);
});

test('source cleanUrls and prebuilt support callback aliases without touching permanent card routes', () => {
  const source = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  for (const rule of source.rewrites.filter(r => r.source.includes('auth-callback'))) assert.equal(rule.destination, '/pembeli/auth-callback');
  const permanent = { src: '^/r/(.*)$', dest: '/api/card-redirect?code=$1' };
  const config = { routes: [{ handle: 'filesystem' }, permanent, { src: '^/auth-callback$', dest: '/obsolete.html' }, { src: '/.*', status: 404 }] };
  installCallbackRoutes(config); const first = JSON.stringify(config); installCallbackRoutes(config); assert.equal(JSON.stringify(config), first);
  assert.ok(config.routes.includes(permanent));
  for (const route of ['/pembeli/auth-callback', '/pembeli/auth-callback.html', '/pembeli/auth-callback/', '/pembeli/auth-callback.html/', '/auth-callback', '/auth-callback.html', '/auth-callback/']) {
    const match = config.routes.find(r => r.src && new RegExp(r.src).test(route));
    assert.equal(match.dest, '/pembeli/auth-callback.html', route);
    assert.ok(fs.readFileSync('.' + match.dest, 'utf8').includes('/pembeli/auth-callback.mjs'));
  }
});

test('signup uses stable configured callback even when called from a preview; upstream is mocked', async () => {
  const env = { ...process.env }, originalFetch = globalThis.fetch;
  try {
    Object.assign(process.env, { BUYER_INTEGRATION_ENABLED: 'true', BUYER_APP_ORIGIN: 'https://rakyat-riview.vercel.app', SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'fixture-public' });
    delete process.env.BUYER_RESTRICTED_APP; delete process.env.BUYER_PILOT_ENABLED;
    let called = 0;
    globalThis.fetch = async (url, options) => {
      called++; const parsed = new URL(url);
      assert.equal(parsed.origin, 'https://fixture.supabase.co');
      assert.equal(parsed.searchParams.get('redirect_to'), 'https://rakyat-riview.vercel.app/pembeli/auth-callback');
      assert.equal(JSON.parse(options.body).data.pending_activation.card_code, pending.card_code);
      return { ok: true, json: async () => ({ user: { id: 'fixture-user' } }) };
    };
    const response = { setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.data = data; return this; } };
    await buyer({ method: 'POST', headers: { origin: 'https://rakyat-riview-preview.vercel.app', 'content-type': 'application/json', 'x-buyer-request': '1' }, body: { action: 'signup', email: 'fixture@example.test', password: 'fixture-only-password', ...pending } }, response);
    assert.equal(response.code, 200); assert.equal(called, 1);
  } finally { globalThis.fetch = originalFetch; for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key]; Object.assign(process.env, env); }
});

test('legacy admin displays absolute URL on current origin while API stays relative', () => {
  const source = fs.readFileSync('admin.html', 'utf8');
  const expression = source.match(/new URL\('\/r\/' \+ encodeURIComponent\(data.card_code \|\| cardCode\), location.origin\).href/)[0];
  assert.equal(vm.runInNewContext(expression, { URL, data: { card_code: '001', card_url: '/r/001' }, cardCode: '001', location: { origin: 'https://fixture.invalid' } }), 'https://fixture.invalid/r/001');
});
