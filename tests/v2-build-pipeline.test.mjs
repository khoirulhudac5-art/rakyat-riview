import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildRelease, verifyRelease, repository, sha, functionDirectories, json } from '../scripts/v2-release-lib.mjs';
import { functionPlan, dispatchSource } from '../scripts/v2-function-packaging.mjs';
import { pathToFileURL } from 'node:url';
import { artifactLookup, resolveRoute } from '../scripts/v2-route-check.mjs';
import { prepareCandidate } from '../scripts/deploy-v2-scan-analytics-candidate.mjs';

const base = path.resolve('.backups/pipeline-regressions-' + randomUUID());
fs.mkdirSync(base, { recursive: true });
function fixture(name) {
  const root = path.join(base, name); fs.mkdirSync(root);
  for (const dir of ['api', 'lib', 'pembeli', 'assets', 'r', 'scripts']) fs.cpSync(path.join(repository, dir), path.join(root, dir), { recursive: true });
  for (const file of fs.readdirSync(repository).filter(f => f.endsWith('.html') || ['package.json', 'package-lock.json', 'vercel.json', 'supabase-config.js'].includes(f))) fs.copyFileSync(path.join(repository, file), path.join(root, file));
  return root;
}
let release;
test('source-only build succeeds with no historical output, project link, private env or credentials', async () => {
  const root = fixture('clean-source');
  assert.equal(fs.existsSync(path.join(root, '.backups')), false);
  fs.writeFileSync(path.join(root, '.env.admin-readonly'), 'DO_NOT_READ=private-fixture');
  release = await buildRelease({ sourceRoot: root, destination: path.join(base, 'release') });
  assert.equal(release.security.passed, true); assert.equal(release.security.handlersLoaded, 20);
  assert.equal(release.routing.passed, true);
  assert.equal(release.functionCount, 4); assert.equal(release.handlers, 20);
  const manifest = JSON.parse(fs.readFileSync(path.join(release.root, 'BUILD-MANIFEST.json')));
  for (const file of ['admin.html', 'pembeli/maps.mjs', 'pembeli/wizard.mjs', 'assets/buyer.js', 'pembeli/auth-callback.mjs']) {
    assert.equal(sha(fs.readFileSync(path.join(release.root, '.vercel/output/static', file))), sha(fs.readFileSync(path.join(root, file))));
  }
  assert.ok(manifest.files.some(f => f.source === 'api/convert-review.js'));
  for (const item of manifest.files.filter(f => f.file.endsWith('/.vc-config.json'))) assert.equal(JSON.parse(fs.readFileSync(path.join(release.root, '.vercel/output', item.file))).environment, undefined);
  assert.equal(fs.existsSync(path.join(release.root, '.vercel/project.json')), false);
  assert.equal(fs.existsSync(path.join(release.root, '.vercel/.env.production.local')), false);
});

test('Vercel output contains exactly four real function directories and covers every API once', () => {
  const manifest=JSON.parse(fs.readFileSync(path.join(release.root,'BUILD-MANIFEST.json')));
  const dirs=functionDirectories(path.join(release.root,'.vercel/output/functions'));
  assert.equal(dirs.length,4); assert.ok(dirs.length<=12);
  assert.equal(manifest.functionCount,dirs.length);
  assert.deepEqual(manifest.functions.flatMap(g=>g.entries).sort(),manifest.apiFiles);
  assert.throws(()=>functionPlan([...manifest.apiFiles,'api/unreviewed.js']),/reviewed function assignment/);
});

test('dispatcher preserves request query/body/headers and isolates concurrent requests', async () => {
  const dir=path.join(base,'dispatcher-fixture'); fs.mkdirSync(path.join(dir,'api'),{recursive:true});
  const group={entries:['api/one.js','api/two.js']};
  fs.writeFileSync(path.join(dir,'package.json'),json({type:'module'}));
  for(const name of ['one','two']) fs.writeFileSync(path.join(dir,'api',name+'.js'),`export default async(req,res)=>{await new Promise(r=>setTimeout(r,5));res.result={name:'${name}',query:{...req.query},body:req.body,headers:req.headers};};`);
  fs.writeFileSync(path.join(dir,'dispatch.mjs'),dispatchSource(group));
  const dispatch=(await import(pathToFileURL(path.join(dir,'dispatch.mjs')).href)).default;
  await Promise.all(['one','two','one','two'].map(async name=>{
    const query={__rr_endpoint:name,action:'cards',code:'UNCHANGED',multi:['a','b']};
    const req={query,body:{action:'update'},headers:{cookie:'fixture-only'}},res={};
    await dispatch(req,res); assert.equal(req.query,query);
    assert.equal(res.result.name,name); assert.equal(res.result.query.__rr_endpoint,undefined);
    assert.deepEqual(res.result.query,{action:'cards',code:'UNCHANGED',multi:['a','b']});
    assert.equal(res.result.body,req.body);assert.equal(res.result.headers,req.headers);
  }));
});

test('source and artifact enforce admin/buyer authorization before any upstream writes', async () => {
  assert.ok(release);
  const result = await verifyRelease(release.root, { sourceRoot: path.join(base, 'clean-source'), expectedSeal: release.seal });
  assert.ok(result.security.deniedCases >= 60); assert.equal(result.security.network, 'mock-only');
  assert.equal(result.security.injectedQueryDenials,67); assert.equal(result.security.methodParityCases,40);
  assert.ok(result.security.dispatchRejections>=80);
});

test('clean URLs, legacy .html, admin, callback aliases and permanent card routes resolve from final output', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(release.root, 'BUILD-MANIFEST.json')));
  const config = JSON.parse(fs.readFileSync(path.join(release.root, '.vercel/output/config.json')));
  const lookup = artifactLookup(manifest, config);
  for (const name of ['/dashboard', '/pembeli/mulai', '/admin', '/admin-v2', '/pembeli/auth-callback', '/auth-callback']) {
    const clean = resolveRoute(config, name, '', lookup); assert.equal(clean.type, 'static', name);
    const old = resolveRoute(config, name + '.html', 'card=TESTCARD', lookup);
    assert.equal(old.type, 'redirect'); assert.equal(old.location, name + '?card=TESTCARD');
    assert.equal(clean.contentType, 'text/html; charset=utf-8');
  }
  for (const suffix of ['', '/']) {
    const permanent = resolveRoute(config, '/r/TESTCARD' + suffix, '', lookup);
    assert.equal(permanent.type, 'function'); assert.equal(permanent.entry, 'api/card-redirect.js');
    assert.equal(new URLSearchParams(permanent.query).get('code'), 'TESTCARD');
  }
});

test('payload edits, missing files, wrong seal, and source edits invalidate an already tested artifact', async () => {
  const sourceRoot = path.join(base, 'clean-source');
  await assert.rejects(verifyRelease(release.root, { sourceRoot, expectedSeal: '0'.repeat(64) }), /seal mismatch/);
  for (const [name, mutate] of [
    ['tampered', root => fs.appendFileSync(path.join(root, '.vercel/output/functions/_functions/admin-legacy.func/api/create-card.js'), '\n// tampered\n')],
    ['missing', root => fs.renameSync(path.join(root, '.vercel/output/static/pembeli/maps.mjs'), path.join(root, 'removed-maps.mjs'))]
  ]) {
    const root = path.join(base, name); fs.cpSync(release.root, root, { recursive: true }); mutate(root);
    await assert.rejects(verifyRelease(root, { sourceRoot }), /checksum|missing output/);
  }
  const editedSource = fixture('edited-source'); fs.appendFileSync(path.join(editedSource, 'api/create-card.js'), '\n// source changed\n');
  await assert.rejects(verifyRelease(release.root, { sourceRoot: editedSource }), /mismatch|changed/);
});

test('unlisted function directories, modified dispatchers and routing selectors fail verification', async () => {
  const sourceRoot=path.join(base,'clean-source');
  for(const [name,mutate] of [
    ['extra-function', root=>fs.mkdirSync(path.join(root,'.vercel/output/functions/extra.func'))],
    ['dispatcher-edit',root=>fs.appendFileSync(path.join(root,'.vercel/output/functions/_functions/public.func/dispatch.mjs'),'\n// altered')],
    ['route-edit',root=>{const file=path.join(root,'.vercel/output/config.json');fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('__rr_endpoint=buyer','__rr_endpoint=convert-review'));}]
  ]){
    const root=path.join(base,name);fs.cpSync(release.root,root,{recursive:true});mutate(root);
    await assert.rejects(verifyRelease(root,{sourceRoot}),/function count|checksum/);
  }
});

test('build fails automatically even when BOTH source and artifact would contain a weakened guard', async () => {
  const root = fixture('weakened-source');
  const file = path.join(root, 'api/create-card.js');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('if (!requireAdminRequest(req, res) || !requireAdminSession(req, res)) return;', '// guard intentionally removed by regression fixture'));
  const dest = path.join(base, 'rejected-insecure-build');
  await assert.rejects(buildRelease({ sourceRoot: root, destination: dest }), /Security parity gate failed/);
  assert.equal(fs.existsSync(path.join(dest, 'VERIFIED.json')), false);
  assert.equal(fs.existsSync(path.join(dest, 'BUILD-FAILED.json')), true);
  await assert.rejects(verifyRelease(dest, { sourceRoot: root }), /Failed builds/);
});

test('missing required UI and untraceable dependencies are fatal, never replaced by old output', async () => {
  const missing = fixture('missing-ui'); fs.renameSync(path.join(missing, 'admin.html'), path.join(missing, 'missing-admin.txt'));
  await assert.rejects(buildRelease({ sourceRoot: missing, destination: path.join(base, 'missing-ui-output') }), /Required public file missing/);
  const graph = fixture('missing-dependency'); fs.appendFileSync(path.join(graph, 'api/create-card.js'), "\nimport './not-present.js';\n");
  await assert.rejects(buildRelease({ sourceRoot: graph, destination: path.join(base, 'missing-dependency-output') }), /Missing or unsafe source input/);
});

test('candidate preparation requires the exact tested identity and only emits a preview plan', async () => {
  // Use the real source root for this separately built release, as candidate
  // verification intentionally refuses a different working source snapshot.
  const current = await buildRelease({ destination: path.join(base, 'current-source-release') });
  await assert.rejects(prepareCandidate({ artifact: current.root, seal: current.seal, project: 'prj_fixture', team: 'team_fixture' }), /BROWSER-VERIFIED/);
  // Synthetic acceptance receipt only for testing offline plan validation.
  // The release browser suite creates the real receipt after its own tests.
  fs.writeFileSync(path.join(current.root, 'BROWSER-VERIFIED.json'), JSON.stringify({ seal: current.seal, passed: true, functionCount: current.functionCount, testScriptSha256: sha(fs.readFileSync('tests/v2-release-browser.test.mjs')) }));
  const plan = await prepareCandidate({ artifact: current.root, seal: current.seal, project: 'prj_fixture', team: 'team_fixture' });
  assert.equal(plan.mode, 'plan-only'); assert.equal(plan.target, 'preview'); assert.equal(plan.isolationVerified, false);
  assert.equal(plan.commandAfterSeparateApproval.includes('--prod'), false);
  assert.equal(plan.commandAfterSeparateApproval.includes('promote'), false);
  assert.equal(fs.existsSync(path.join(current.root, '.vercel/project.json')), false);
  await assert.rejects(prepareCandidate({ artifact: current.root, seal: '0'.repeat(64), project: 'prj_fixture', team: 'team_fixture' }), /seal mismatch/);
  await assert.rejects(prepareCandidate({ artifact: current.root, project: 'prj_fixture', team: 'team_fixture' }), /tested SHA-256/);
});
