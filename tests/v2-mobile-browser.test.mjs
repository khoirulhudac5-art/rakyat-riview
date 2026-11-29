// All browser requests go to a loopback fixture; no Auth, SQL or live API.
// Routing here emulates the checked-in config, not Vercel's deployed runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { installCallbackRoutes } from '../lib/auth-callback-routing.mjs';

process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve('.local-tools/browsers');
const require = createRequire(import.meta.url);
const { chromium, firefox } = require(path.resolve('.local-tools/browser-tests/node_modules/playwright'));
const review = 'https://search.google.com/local/writereview?placeid=ChITestFixtureOnly';
const pending = { card_code: 'TESTCARD', business_name: 'Fixture business', review_url: review };
const sourceConfig = JSON.parse(await fs.readFile('vercel.json', 'utf8'));
const prebuilt = installCallbackRoutes({ routes: [{ handle: 'filesystem' }, { src: '/.*', status: 404 }] });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

async function fixture(browser, width, mode = 'source') {
  const state = { calls: [], conversions: 0, failClaim: false, owned: false, sessionExpired: false, errors: [], seen: [], holdModule: null, moduleRequested: false };
  // Redirect follow-ups bypass Playwright's route interception. A real loopback
  // fixture tests those navigations without permitting any upstream requests.
  const handle = async route => {
    const request = route.request(), url = new URL(request.url());
    assert.equal(url.origin, origin, 'No external request permitted');
    state.seen.push(url.pathname);
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (url.pathname === '/mock-auth/verify') return route.fulfill({ status: 302, headers: { location: url.searchParams.get('next') + '?card=TESTCARD#access_token=fixture-access&refresh_token=fixture-refresh' } });
    if (url.pathname === '/api/convert-review') { state.conversions++; return json({ review_url: review }); }
    if (url.pathname === '/api/buyer-status') return json({ code: 'TESTCARD', activation_state: 'inactive', claim_allowed: true });
    if (url.pathname === '/api/buyer') {
      const body = request.method() === 'POST' ? request.postDataJSON() : null;
      const action = body?.action || url.searchParams.get('action'); state.calls.push({ action, body });
      if (action === 'session' && state.sessionExpired) return json({ error: 'Fixture expired access' }, 401);
      if (action === 'refresh') { state.sessionExpired = false; return json({ success: true }); }
      if (action === 'cards') return json({ cards: state.owned ? [{ card_code: 'TESTCARD', active: true }] : [] });
      if (action === 'first-claim') {
        if (state.failClaim) return json({ error: 'Fixture claim unavailable' }, 503);
        state.owned = true; return json({ success: true });
      }
      if (action === 'dashboard') return json({ user: { id: 'fixture-user', email: 'fixture@example.test' }, cards: [{ card_code: 'TESTCARD', business_name: 'Fixture business', review_url: review, active: true }], analytics: null });
      if (action === 'update') return json({ success: true });
      if (action === 'session' || action === 'exchange-session' || action === 'complete-verification') return json({ success: true, user: { id: 'fixture-user', pending_activation: state.noPending ? null : pending } });
      return json({ error: 'Unexpected fixture action: ' + action }, 500);
    }
    if (url.pathname === '/pembeli/maps.mjs' && state.holdModule) {
      state.moduleRequested = true; await state.holdModule;
    }
    let pathname = url.pathname;
    if (mode === 'source') {
      // Model cleanUrls redirect for actual HTML files (including legacy receiver).
      if (pathname.endsWith('.html')) return route.fulfill({ status: 308, headers: { location: pathname.slice(0, -5) + url.search } });
      const rewrite = sourceConfig.rewrites.find(rule => rule.source === pathname);
      if (rewrite) pathname = rewrite.destination;
      if (!path.extname(pathname)) pathname += '.html';
    } else {
      const rewrite = prebuilt.routes.find(rule => rule.src && new RegExp(rule.src).test(pathname));
      if (rewrite?.dest) pathname = rewrite.dest;
    }
    if (!/^\/[A-Za-z0-9_./-]+$/.test(pathname) || pathname.includes('..')) return route.fulfill({ status: 400, body: 'Invalid fixture path' });
    try {
      const body = await fs.readFile(path.resolve('.' + pathname));
      return route.fulfill({ status: 200, contentType: mime[path.extname(pathname)] || 'application/octet-stream', body });
    } catch { return route.fulfill({ status: 404, body: 'Fixture NOT_FOUND: ' + pathname }); }
  };
  let origin;
  const server = createServer(async (req, res) => {
    try {
      let body = ''; for await (const chunk of req) body += chunk;
      await handle({ request: () => ({ url: () => origin + req.url, method: () => req.method, postDataJSON: () => JSON.parse(body) }),
        fulfill({ status, headers = {}, contentType, body = '' }) { res.writeHead(status, { ...headers, ...(contentType ? { 'content-type': contentType } : {}) }); res.end(body); }
      });
    } catch (error) { state.errors.push(error.message); res.writeHead(500); res.end('Fixture error'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort('blockedbyclient'));
  const close = context.close.bind(context);
  context.close = async () => { await close(); await new Promise(resolve => server.close(resolve)); };
  const page = await context.newPage(); page.on('pageerror', error => state.errors.push(error.message));
  return { context, page, state, origin };
}

async function paste(page, selector, value) {
  await page.locator(selector).evaluate((input, value) => {
    input.dispatchEvent(new Event('paste', { bubbles: true }));
    input.value = value;
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: value }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]]) {
  test(name + ': desktop/mobile browser regressions with all requests mocked', { timeout: 120000 }, async t => {
    const browser = await engine.launch({ headless: true });
    try {
      for (const width of [1440, 390]) {
        await t.test(width + 'px: verification formats reach dashboard and survive reload with mocked Auth', async () => {
          const {context,page,state,origin}=await fixture(browser,width);
          try {
            for(const query of ['code=fixture-code','token_hash='+'a'.repeat(64)+'&type=email','token_hash='+'a'.repeat(64)]) {
              state.owned=false;const before=state.calls.filter(c=>c.action==='complete-verification').length;
              await page.goto(origin+'/auth-callback.html?'+query);
              await page.waitForURL('**/dashboard');assert.equal(state.owned,true);
              assert.equal(state.calls.filter(c=>c.action==='complete-verification').length,before+1);
              assert.equal(new URL(page.url()).search,'');await page.reload();await page.locator('.btn-edit-card').first().waitFor();
              assert.equal(state.calls.filter(c=>c.action==='complete-verification').length,before+1);
            }
            const claims=state.calls.filter(c=>c.action==='first-claim').length;
            state.owned=false;
            await page.goto(origin+'/pembeli/auth-callback#error=access_denied&error_code=otp_expired');
            await page.waitForURL('**/dashboard');assert.equal(state.calls.filter(c=>c.action==='first-claim').length,claims);assert.equal(state.owned,false);
            state.noPending=true;await page.evaluate(()=>localStorage.setItem('rr-pending-card','STALECARD'));
            await page.goto(origin+'/pembeli/auth-callback#access_token=fixture-access&refresh_token=fixture-refresh');
            await page.waitForURL('**/dashboard');assert.equal(state.calls.filter(c=>c.action==='first-claim').length,claims);
            assert.deepEqual(state.errors,[]);
          } finally {await context.close();}
        });
        await t.test(width + 'px: one paste persists canonical and refresh restores summary without reconversion', async () => {
          const { context, page, state, origin } = await fixture(browser, width);
          try {
            await page.goto(origin + '/pembeli/mulai?card=TESTCARD');
            await page.locator('#btn-start-activation').click();
            await page.locator('#business').fill('Fixture business');
            await paste(page, '#maps', 'https://maps.app.goo.gl/fixture');
            await page.waitForFunction(() => document.getElementById('conversion').dataset.state === 'ready');
            assert.equal(state.conversions, 1);
            assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('rr-review-draft:TESTCARD')).canonical), review);
            await page.locator('#continue').click();
            await page.reload(); await page.locator('#summary').waitFor({ state: 'visible' });
            assert.equal(state.conversions, 1); assert.deepEqual(state.errors, []);
          } finally { await context.close(); }
        });

        await t.test(width + 'px: claim failure stays put, retry refreshes session and reaches dashboard', async () => {
          const { context, page, state, origin } = await fixture(browser, width); state.failClaim = true;
          try {
            await page.goto(origin + '/mock-auth/verify?next=/pembeli/auth-callback.html');
            await page.locator('#callback-error').waitFor({ state: 'visible' });
            assert.match(await page.locator('#callback-error-desc').textContent(), /Fixture claim unavailable/);
            assert.equal(new URL(page.url()).hash, ''); assert.equal(state.owned, false);
            state.failClaim = false; state.sessionExpired = true;
            await page.locator('#callback-retry').click(); await page.waitForURL('**/dashboard');
            assert.equal(state.owned, true); assert.equal(state.calls.filter(c => c.action === 'exchange-session').length, 1);
            assert.equal(state.calls.filter(c => c.action === 'first-claim').length, 2);
            assert.equal(state.calls.filter(c => c.action === 'refresh').length, 1); assert.deepEqual(state.errors, []);
          } finally { await context.close(); }
        });

        for (const mode of ['source', 'prebuilt']) {
          await t.test(width + 'px: ' + mode + ' redirect chain preserves token for all legacy aliases', async () => {
            const { context, page, state, origin } = await fixture(browser, width, mode);
            try {
              for (const alias of ['/pembeli/auth-callback', '/pembeli/auth-callback.html', '/pembeli/auth-callback/', '/auth-callback.html', '/auth-callback', '/auth-callback/']) {
                state.owned = false;
                await page.goto(origin + '/mock-auth/verify?next=' + encodeURIComponent(alias));
                await page.waitForURL(mode === 'source' ? '**/dashboard' : '**/dashboard.html');
                assert.equal(state.owned, true, alias);
                const claim = state.calls.findLast(c => c.action === 'first-claim');
                assert.equal(claim.body.card_code, 'TESTCARD'); assert.equal(claim.body.review_url, review);
              }
              assert.ok(state.seen.includes('/pembeli/auth-callback.mjs')); assert.deepEqual(state.errors, []);
            } finally { await context.close(); }
          });
        }

        await t.test(width + 'px: closed modal cannot steal delayed module or conversion from reopened modal', async () => {
          const { context, page, state, origin } = await fixture(browser, width);
          let release; state.holdModule = new Promise(resolve => { release = resolve; });
          try {
            await page.goto(origin + '/dashboard'); await page.locator('.btn-edit-card').first().click();
            await page.waitForFunction(() => document.getElementById('modal-close'));
            await page.locator('#modal-close').click(); await page.locator('.btn-edit-card').first().click();
            await paste(page, '#edit-review-url', 'https://maps.app.goo.gl/fixture');
            assert.equal(await page.locator('#modal-submit').isDisabled(), true);
            release(); state.holdModule = null;
            await page.waitForFunction(() => !document.getElementById('modal-submit').disabled);
            assert.equal(state.conversions, 1);
            await page.locator('#modal-submit').click();
            await page.locator('#modal-success').waitFor({ state: 'visible' });
            assert.equal(state.calls.findLast(c => c.action === 'update').body.review_url, review); assert.deepEqual(state.errors, []);
          } finally { release(); await context.close(); }
        });
      }
    } finally { await browser.close(); }
  });
}
