import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { buildRelease, json, sha } from '../scripts/v2-release-lib.mjs';
import { artifactLookup, resolveRoute } from '../scripts/v2-route-check.mjs';

process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.local-tools/browsers');
const { chromium, firefox } = await import('playwright');
const review = 'https://search.google.com/local/writereview?placeid=ChITestFixtureOnly';
let release;
const fixtureCard = { card_code: 'TESTCARD', business_name: 'Fixture business', review_url: review, active: true };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
async function open(browser, width, output, config, lookup) {
  const state = { conversions: 0, calls: [], claimed: false, failClaim: false, errors: [], moduleGate: null };
  let origin;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin);
      let body = ''; for await (const chunk of req) body += chunk;
      const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
      if (url.pathname === '/fixture-email') { res.writeHead(302, { location: url.searchParams.get('next') + '?card=TESTCARD#access_token=fixture-access&refresh_token=fixture-refresh' }); res.end(); return; }
      const route = resolveRoute(config, url.pathname, url.searchParams.toString(), lookup);
      if (route.type === 'redirect') { res.writeHead(route.status, { location: route.location }); res.end(); return; }
      if (route.type === 'function') {
        // Deliberately mock the entire API/Auth/database boundary. Function
        // code is exercised separately by the mandatory source/artifact gate.
        const data = body ? JSON.parse(body) : {}, action = data.action || url.searchParams.get('action');
        state.calls.push({ entry: route.entry, action, data });
        if (route.entry === 'api/convert-review.js') { state.conversions++; return send(200, { review_url: review }); }
        if (route.entry === 'api/buyer-status.js') return send(200, { code: 'TESTCARD', activation_state: 'inactive', claim_allowed: true });
        if (action === 'cards') return send(200, { cards: state.claimed ? [fixtureCard] : [] });
        if (action === 'first-claim') {
          if (state.failClaim) return send(503, { error: 'Fixture claim unavailable' });
          state.claimed = true; return send(200, { success: true });
        }
        if (action === 'dashboard') return send(200, { user: { id: 'fixture-user', email: 'fixture@example.test' }, cards: [fixtureCard] });
        if (['update', 'refresh'].includes(action)) return send(200, { success: true });
        if (['session', 'exchange-session'].includes(action)) return send(200, { success: true, user: { id: 'fixture-user', pending_activation: { ...fixtureCard } } });
        return send(500, { error: 'Unexpected fixture API action' });
      }
      if (route.type !== 'static') return send(404, { error: 'Fixture route missing' });
      if (route.file === 'pembeli/maps.mjs' && state.moduleGate) await state.moduleGate;
      const file = path.join(output, 'static', route.file);
      res.writeHead(200, { ...route.headers, 'content-type': route.contentType || mime[path.extname(file)] || 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    } catch (error) { state.errors.push(error.message); res.writeHead(500); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort('blockedbyclient'));
  const page = await context.newPage(); page.on('pageerror', error => state.errors.push(error.message));
  return { page, state, origin, close: async () => { await context.close(); await new Promise(resolve => server.close(resolve)); } };
}
async function paste(page, selector, value) {
  await page.locator(selector).evaluate((input, value) => {
    input.dispatchEvent(new Event('paste', { bubbles: true })); input.value = value;
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: value }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
test('final source-built artifact: desktop/mobile browser acceptance', { timeout: 180000 }, async t => {
  release = await buildRelease({ destination: path.resolve('.backups/source-browser-acceptance-' + randomUUID()) });
  const output = path.join(release.root, '.vercel/output');
  const manifest = JSON.parse(fs.readFileSync(path.join(release.root, 'BUILD-MANIFEST.json')));
  const config = JSON.parse(fs.readFileSync(path.join(output, 'config.json'))), lookup = artifactLookup(manifest, config);
  let passed = 0;
  for (const [engine, browserType] of [['Chromium', chromium], ['Firefox', firefox]]) {
    const browser = await browserType.launch({ headless: true });
    try {
      for (const width of [1440, 390]) {
        await t.test(engine + ' ' + width + ': one paste, persistence and restored summary', async () => {
          const f = await open(browser, width, output, config, lookup);
          try {
            await f.page.goto(f.origin + '/pembeli/mulai.html?card=TESTCARD');
            assert.equal(new URL(f.page.url()).pathname, '/pembeli/mulai');
            await f.page.locator('#btn-start-activation').click(); await f.page.locator('#business').fill('Fixture business');
            await paste(f.page, '#maps', 'https://maps.app.goo.gl/fixture');
            await f.page.waitForFunction(() => document.getElementById('conversion').dataset.state === 'ready');
            assert.equal(f.state.conversions, 1);
            assert.equal(await f.page.evaluate(() => JSON.parse(localStorage.getItem('rr-review-draft:TESTCARD')).canonical), review);
            await f.page.locator('#continue').click(); await f.page.reload(); await f.page.locator('#summary').waitFor({ state: 'visible' });
            assert.equal(f.state.conversions, 1); assert.deepEqual(f.state.errors, []); passed++;
          } finally { await f.close(); }
        });
        await t.test(engine + ' ' + width + ': legacy Gmail redirect aliases, safe claim retry and dashboard', async () => {
          const f = await open(browser, width, output, config, lookup);
          try {
            for (const alias of ['/pembeli/auth-callback', '/pembeli/auth-callback.html', '/pembeli/auth-callback/', '/auth-callback', '/auth-callback.html', '/auth-callback/']) {
              f.state.claimed = false; f.state.failClaim = true;
              await f.page.goto(f.origin + '/fixture-email?next=' + encodeURIComponent(alias));
              await f.page.locator('#callback-error').waitFor({ state: 'visible' });
              assert.equal(new URL(f.page.url()).hash, '');
              f.state.failClaim = false; await f.page.locator('#callback-retry').click(); await f.page.waitForURL('**/dashboard');
              assert.equal(f.state.claimed, true, alias);
              assert.equal(f.state.calls.findLast(c => c.action === 'first-claim').data.review_url, review);
            }
            assert.deepEqual(f.state.errors, []); passed++;
          } finally { await f.close(); }
        });
        await t.test(engine + ' ' + width + ': modal module race and resolved-only submit', async () => {
          const f = await open(browser, width, output, config, lookup); let unblock;
          f.state.moduleGate = new Promise(resolve => { unblock = resolve; });
          try {
            await f.page.goto(f.origin + '/dashboard.html'); await f.page.locator('.btn-edit-card').first().click();
            await f.page.locator('#modal-close').click(); await f.page.locator('.btn-edit-card').first().click();
            await paste(f.page, '#edit-review-url', 'https://maps.app.goo.gl/fixture');
            assert.equal(await f.page.locator('#modal-submit').isDisabled(), true);
            unblock(); f.state.moduleGate = null;
            await f.page.waitForFunction(() => !document.getElementById('modal-submit').disabled);
            assert.equal(f.state.conversions, 1); await f.page.locator('#modal-submit').click();
            await f.page.locator('#modal-success').waitFor({ state: 'visible' });
            assert.equal(f.state.calls.findLast(c => c.action === 'update').data.review_url, review);
            assert.deepEqual(f.state.errors, []); passed++;
          } finally { unblock(); await f.close(); }
        });
      }
    } finally { await browser.close(); }
  }
  assert.equal(passed, 12);
  const receipt = { seal: release.seal, buildId: release.buildId, functionCount: release.functionCount, passed: true, scenarios: passed, callbackChains: 24, browsers: ['Chromium', 'Firefox'], viewports: [1440, 390], network: 'loopback/mocks only', testScriptSha256: sha(fs.readFileSync('tests/v2-release-browser.test.mjs')) };
  fs.writeFileSync(path.join(release.root, 'BROWSER-VERIFIED.json'), json(receipt));
  fs.writeFileSync(path.resolve('.backups/LATEST-SOURCE-BUILD.json'), json({ root: release.root, seal: release.seal, buildId: release.buildId }));
  console.log('Accepted release: ' + JSON.stringify({ root: release.root, buildId: release.buildId, seal: release.seal, fileCount: release.fileCount, functionCount: release.functionCount }));
});
