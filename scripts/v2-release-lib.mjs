import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { builtinModules } from 'node:module';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { init, parse } from 'es-module-lexer';
import routing from '@vercel/routing-utils';
import { validateRoutes } from './v2-route-check.mjs';
import { functionPlan, dispatchSource, functionDestination } from './v2-function-packaging.mjs';
import { publicBytes, publicFiles, simulationPages, simulationRoutes } from './v2-simulation-public.mjs';
import {versionPublicBytes} from './v2-public-versioning.mjs';

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const json = value => JSON.stringify(value, null, 2) + '\n';
const slash = value => value.split(path.sep).join('/');
const builtins = new Set(builtinModules.flatMap(n => [n, 'node:' + n]));
const staticExtension = /\.(?:html|js|mjs|css|png|jpe?g|svg|ico|woff2?|webp|gif|txt)$/i;
const recipes = ['package.json', 'package-lock.json', 'vercel.json', 'scripts/v2-release-lib.mjs', 'scripts/v2-public-versioning.mjs', 'scripts/v2-function-packaging.mjs', 'scripts/v2-simulation-public.mjs', 'scripts/v2-simulation-gate.mjs', 'scripts/v2-route-check.mjs', 'scripts/v2-security-gate.mjs', 'scripts/assemble-v2-scan-analytics-release.mjs', 'scripts/verify-v2-release.mjs', 'scripts/deploy-v2-scan-analytics-candidate.mjs'];
const criticalStatics = ['index.html', 'admin.html', 'admin-v2.html', 'dashboard.html', 'pembeli/mulai.html', 'pembeli/auth-callback.html', 'pembeli/auth-callback.mjs', 'pembeli/maps.mjs', 'pembeli/wizard.mjs', 'pembeli/drafts.mjs', 'assets/buyer.js', 'assets/admin-v2.js', 'assets/buyer-account.mjs', 'pembeli/dashboard-data.mjs', 'auth-callback.html'];
export function walk(root, prefix = '') {
  if (!fs.existsSync(root)) throw Error('Missing input directory: ' + prefix);
  return fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    if (entry.isSymbolicLink()) throw Error('Symlinks are not permitted: ' + prefix + entry.name);
    const file = prefix + entry.name;
    return entry.isDirectory() ? walk(path.join(root, entry.name), file + '/') : [file];
  });
}
export function functionDirectories(root, prefix = '') {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    if (entry.isSymbolicLink()) throw Error('Function symlinks are not permitted.');
    if (!entry.isDirectory()) return [];
    const relative = prefix + entry.name;
    return [...(entry.name.endsWith('.func') ? [relative] : []), ...functionDirectories(path.join(root, entry.name), relative + '/')];
  }).sort();
}
function input(root, file) {
  const absolute = path.resolve(root, file);
  if (!absolute.startsWith(root + path.sep) || !fs.existsSync(absolute) || !fs.lstatSync(absolute).isFile()) throw Error('Missing or unsafe source input: ' + file);
  return fs.readFileSync(absolute);
}
export async function importGraph(root, entry) {
  await init;
  const found = new Set();
  const visit = file => {
    if (found.has(file)) return;
    const bytes = input(root, file); found.add(file);
    const [imports] = parse(bytes.toString('utf8'), file);
    for (const item of imports) {
      if (item.type === 'import-meta') continue; // import.meta
      if (!item.specifier) throw Error('Untraceable dynamic import in ' + file);
      if (builtins.has(item.specifier)) continue;
      if (!item.specifier.startsWith('.')) throw Error('Unpackaged runtime dependency in ' + file + ': ' + item.specifier);
      const dependency = slash(path.relative(root, path.resolve(root, path.dirname(file), item.specifier)));
      if (!/^(?:api|lib|pembeli)\//.test(dependency) || !/\.(?:js|mjs)$/.test(dependency)) throw Error('Unsupported runtime dependency: ' + dependency);
      visit(dependency);
    }
  };
  visit(entry);
  return [...found].sort();
}
export function staticInputs(root) {
  const top = fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith('.html')).map(e => e.name);
  return [...top, 'supabase-config.js', ...['assets', 'pembeli', 'r'].flatMap(dir => walk(path.join(root, dir), dir + '/').filter(f => staticExtension.test(f)))].sort();
}
function secretScan(bytes, label) {
  const value = bytes.toString('utf8');
  if (/sb_secret_[A-Za-z0-9_-]{12,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(value)) throw Error('Secret-like material in public input: ' + label);
  for (const jwt of value.matchAll(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g)) {
    try { if (JSON.parse(Buffer.from(jwt[0].split('.')[1], 'base64url')).role === 'service_role') throw Error('Service credential in public input: ' + label); }
    catch (error) { if (error.message.startsWith('Service credential')) throw error; }
  }
}
async function validatePublicGraph(root, files) {
  await init;
  const available = new Set(files);
  const check = (file, ref) => {
    if (/^(?:https?:|data:|#)/.test(ref)) return;
    const clean = ref.split(/[?#]/)[0];
    const target = slash(path.relative(root, clean.startsWith('/') ? path.join(root, clean) : path.resolve(root, path.dirname(file), clean)));
    if (!available.has(target)) throw Error('Missing public dependency: ' + file + ' -> ' + target);
  };
  for (const file of files) {
    if (/\.(mjs|js)$/.test(file)) {
      const [imports] = parse(input(root, file).toString('utf8'), file);
      for (const item of imports) {
        if (item.type === 'import-meta') continue;
        if (!item.specifier) throw Error('Untraceable browser import: ' + file);
        check(file, item.specifier);
      }
    } else if (file.endsWith('.html')) {
      const body = input(root, file).toString('utf8');
      for (const m of body.matchAll(/(?:src|href)=["']([^"']+\.(?:js|mjs|css|png|svg|ico))(?:[?#][^"']*)?["']/g)) check(file, m[1]);
    }
  }
}
export function compileRoutes(source, staticFiles, apiFiles) {
  if (source.cleanUrls !== true) throw Error('This release requires cleanUrls=true.');
  if (Object.keys(source).some(k => !['cleanUrls', 'headers', 'redirects', 'rewrites', '$schema', 'regions'].includes(k))) throw Error('Unsupported Vercel config field; review the compiler before building.');
  const {regions,...routingSource}=source;
  if(regions&&JSON.stringify(regions)!==JSON.stringify(['sin1']))throw Error('Only the reviewed single sin1 function region is supported.');
  const transformed = routing.getTransformedRoutes(routingSource);
  if (transformed.error) throw Error('Vercel routing compiler rejected config: ' + transformed.error.message);
  // Flatten API rewrite destinations to the shared function. Explicit selector
  // parameters override incoming query values, just like the permanent code.
  const routes = (transformed.routes || []).map(rule => {
    if (!rule.dest) return rule;
    const [target, query = ''] = rule.dest.split('?');
    const entry = target.slice(1) + '.js';
    return apiFiles.includes(entry) ? { ...rule, dest: functionDestination(entry, apiFiles) + (query ? '&' + query : '') } : rule;
  });
  // The legacy host must redirect before cleanUrls, filesystem or scan handlers.
  // Keep every other compiled route in its existing relative order.
  const legacyRedirect = routes.findIndex(rule => rule.status === 302 &&
    rule.headers?.Location === 'https://rakyat.reviews/$1' &&
    rule.has?.length === 1 && rule.has[0].type === 'host' &&
    rule.has[0].value === 'rakyat-riview.vercel.app');
  if (legacyRedirect >= 0) routes.unshift(...routes.splice(legacyRedirect, 1));
  const apiRoutes = apiFiles.map(file => ({ src: '^/' + file.replace(/\.js$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\.js)?/?$', dest: functionDestination(file, apiFiles), check: true }));
  // HTML aliases are byte-identical generated copies. Explicit MIME overrides
  // implement cleanUrls without giving extensionless HTML an octet-stream type.
  const overrides = Object.fromEntries(staticFiles.filter(f => f.endsWith('.html')).map(f => [f.slice(0, -5), { contentType: 'text/html; charset=utf-8' }]));
  const filesystem = routes.findIndex(r => r.handle === 'filesystem');
  if (filesystem < 0) routes.unshift(...apiRoutes, { handle: 'filesystem' });
  else routes.splice(filesystem, 0, ...apiRoutes);
  return { version: 3, routes, overrides };
}
export function runSecurityGate(root, sourceRoot, profile = 'standard') {
  const executable = process.execPath;
  const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'HOME', 'USERPROFILE'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  const result = spawnSync(executable, [path.join(repository, profile==='simulation'?'scripts/v2-simulation-gate.mjs':'scripts/v2-security-gate.mjs'), root, sourceRoot], { env, windowsHide: true, encoding: 'utf8', timeout: 60000, maxBuffer: 1e6 });
  if (result.status !== 0) throw Error('Security parity gate failed: ' + (result.stdout || result.stderr || 'worker failed').slice(0, 2000));
  return JSON.parse(result.stdout);
}
export async function verifyRelease(root, { sourceRoot = repository, expectedSeal } = {}) {
  if (Number(process.versions.node.split('.')[0]) !== 24) throw Error('Verification requires Node 24.x.');
  root = path.resolve(root); sourceRoot = path.resolve(sourceRoot);
  if (fs.existsSync(path.join(root, 'BUILD-FAILED.json'))) throw Error('Failed builds cannot be verified or deployed.');
  const manifestBytes = fs.readFileSync(path.join(root, 'BUILD-MANIFEST.json'));
  const seal = sha(manifestBytes);
  if (fs.readFileSync(path.join(root, 'BUILD-MANIFEST.sha256'), 'utf8').trim() !== seal || (expectedSeal && expectedSeal !== seal)) throw Error('Release seal mismatch.');
  const manifest = JSON.parse(manifestBytes);
  if (manifest.version !== 3 || !['standard','simulation'].includes(manifest.profile) || manifest.runtime !== 'nodejs24.x' || manifest.target !== 'preview') throw Error('Unsupported release identity.');
  const profile=manifest.profile;
  if (sha(json({profile,inputs:manifest.inputs})) !== manifest.sourceDigest || manifest.buildId !== 'v2-' + manifest.sourceDigest.slice(0, 20)) throw Error('Invalid source identity.');
  if (JSON.stringify(staticInputs(sourceRoot)) !== JSON.stringify(manifest.staticFiles) || JSON.stringify(walk(path.join(sourceRoot, 'api'), 'api/').filter(f => f.endsWith('.js')).sort()) !== JSON.stringify(manifest.apiFiles)) throw Error('Source entrypoint inventory changed.');
  for (const file of criticalStatics) if (!manifest.staticFiles.includes(file)) throw Error('Required public file missing: ' + file);
  await validatePublicGraph(sourceRoot, manifest.staticFiles);
  const output = path.join(root, '.vercel/output');
  const actual = walk(output).sort();
  if (JSON.stringify(actual) !== JSON.stringify(manifest.files.map(f => f.file).sort())) throw Error('Unexpected or missing output files.');
  for (const item of manifest.files) {
    const bytes = input(output, item.file);
    if (sha(bytes) !== item.sha256) throw Error('Artifact checksum mismatch: ' + item.file);
    if (item.source && sha(item.file.startsWith('static/')?versionPublicBytes(item.source,publicBytes(item.source,input(sourceRoot,item.source),profile),manifest.buildId):input(sourceRoot,item.source)) !== item.sha256) throw Error('Source/artifact mismatch: ' + item.source);
    if (item.file.endsWith('/.vc-config.json') && Object.keys(JSON.parse(bytes).environment || {}).length) throw Error('Embedded runtime environment is forbidden.');
  }
  for (const item of manifest.inputs) if (sha(input(sourceRoot, item.file)) !== item.sha256) throw Error('Source changed after build: ' + item.file);
  const sourceConfig = JSON.parse(input(sourceRoot, 'vercel.json'));
  const config = simulationRoutes(compileRoutes(sourceConfig, publicFiles(manifest.staticFiles,profile), manifest.apiFiles),profile);
  if (json(config) !== fs.readFileSync(path.join(output, 'config.json'), 'utf8')) throw Error('Source/prebuilt routing mismatch.');
  const plan = functionPlan(manifest.apiFiles);
  if (json(manifest.functions) !== json(plan)) throw Error('Function assignment mismatch.');
  const launchers = actual.filter(f => f.endsWith('/.vc-config.json'));
  const directories = functionDirectories(path.join(output, 'functions'));
  if (JSON.stringify(directories) !== JSON.stringify(plan.map(p => p.directory.slice('functions/'.length)).sort()) || launchers.length !== plan.length || directories.length > 12 || manifest.functionCount !== directories.length) throw Error('Actual Vercel function count exceeds budget or manifest.');
  for (const group of plan) {
    const functionRoot = path.join(output, group.directory);
    const launch = JSON.parse(fs.readFileSync(path.join(functionRoot, '.vc-config.json'), 'utf8'));
    if (json(launch) !== json({ runtime: 'nodejs24.x', handler: 'dispatch.mjs', launcherType: 'Nodejs', shouldAddHelpers: true,...(sourceConfig.regions?{regions:sourceConfig.regions}:{}) })) throw Error('Function launcher mismatch: ' + group.name);
    if (fs.readFileSync(path.join(functionRoot, 'dispatch.mjs'), 'utf8') !== dispatchSource(group,profile)) throw Error('Dispatcher mismatch: ' + group.name);
    const graph = profile==='simulation'?await importGraph(sourceRoot,'lib/preview-simulation.mjs'):[...new Set((await Promise.all(group.entries.map(entry => importGraph(sourceRoot, entry)))).flat())];
    for (const file of graph) if (sha(input(functionRoot, file)) !== sha(input(sourceRoot, file))) throw Error('Function dependency mismatch: ' + file);
    const expectedFiles=[...graph,'dispatch.mjs','package.json','.vc-config.json'].sort();
    if(JSON.stringify(walk(functionRoot).sort())!==JSON.stringify(expectedFiles))throw Error('Unexpected function payload: '+group.name);
  }
  if(profile==='simulation')for(const [file,html] of Object.entries(simulationPages))for(const name of [file,file.slice(0,-5)])if(sha(input(output,'static/'+name))!==sha(versionPublicBytes(file,publicBytes(file,Buffer.from(html),profile),manifest.buildId)))throw Error('Simulation page mismatch');
  const securityResult = runSecurityGate(root, sourceRoot,profile);
  const routingResult = validateRoutes(manifest, config);
  return { seal, profile, buildId: manifest.buildId, sourceDigest: manifest.sourceDigest, fileCount: actual.length, functionCount: launchers.length, handlers: manifest.apiFiles.length, security: securityResult, routing: routingResult };
}
export async function buildRelease({ sourceRoot = repository, destination, profile = 'standard' } = {}) {
  if(!['standard','simulation'].includes(profile))throw Error('Unknown build profile');
  sourceRoot = path.resolve(sourceRoot);
  if (Number(process.versions.node.split('.')[0]) !== 24) throw Error('Build requires Node 24.x; no runtime fallback is permitted.');
  const pkg = JSON.parse(input(sourceRoot, 'package.json')), lock = JSON.parse(input(sourceRoot, 'package-lock.json'));
  if (JSON.stringify(pkg.devDependencies) !== JSON.stringify(lock.packages?.['']?.devDependencies)) throw Error('Dependency lockfile does not match package.json. Run a pinned install first.');
  const staticFiles = staticInputs(sourceRoot);
  for (const file of criticalStatics) if (!staticFiles.includes(file)) throw Error('Required public file missing: ' + file);
  await validatePublicGraph(sourceRoot, staticFiles);
  const apiFiles = walk(path.join(sourceRoot, 'api'), 'api/').filter(f => f.endsWith('.js')).sort();
  if (!apiFiles.includes('api/create-card.js') || !apiFiles.includes('api/v2-admin.js')) throw Error('Required API entrypoint missing.');
  const graphs = new Map();
  for (const entry of apiFiles) graphs.set(entry, await importGraph(sourceRoot, entry));
  const functions = functionPlan(apiFiles);
  const allInputs = [...new Set([...staticFiles, ...graphs.values()].flat().concat(recipes,profile==='simulation'?['lib/preview-simulation.mjs']:[]))].sort();
  const inputs = allInputs.map(file => ({ file, sha256: sha(input(sourceRoot, file)) }));
  const sourceDigest = sha(json({profile,inputs}));
  const buildId = 'v2-' + sourceDigest.slice(0, 20);
  const root = path.resolve(destination || path.join(sourceRoot, '.backups/source-builds', buildId));
  for (const dir of ['api', 'lib', 'scripts', 'assets', 'pembeli', 'r', 'node_modules']) {
    const protectedDir = path.join(sourceRoot, dir);
    if (root === protectedDir || root.startsWith(protectedDir + path.sep)) throw Error('Build output cannot overwrite source directories.');
  }
  if (fs.existsSync(root)) throw Error('Build destination already exists; refusing to overwrite a release.');
  fs.mkdirSync(root, { recursive: true });
  const output = path.join(root, '.vercel/output');
  const records = [];
  const put = (file, bytes, source) => {
    const target = path.resolve(output, file);
    if (!target.startsWith(output + path.sep) || fs.existsSync(target)) throw Error('Duplicate/unsafe artifact path: ' + file);
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes);
    records.push({ file, sha256: sha(bytes), bytes: bytes.length, ...(source ? { source } : {}) });
  };
  try {
    for (const file of staticFiles) {
      const bytes = versionPublicBytes(file,publicBytes(file,input(sourceRoot, file),profile),buildId); secretScan(bytes, file);
      put('static/' + file, bytes, file);
      if (file.endsWith('.html')) put('static/' + file.slice(0, -5), bytes, file);
    }
    if(profile==='simulation')for(const [file,html] of Object.entries(simulationPages)){
      const bytes=versionPublicBytes(file,publicBytes(file,Buffer.from(html),profile),buildId);put('static/'+file,bytes);put('static/'+file.slice(0,-5),bytes);
    }
    for (const group of functions) {
      const dir = group.directory;
      const graph = profile==='simulation'?await importGraph(sourceRoot,'lib/preview-simulation.mjs'):[...new Set(group.entries.flatMap(entry => graphs.get(entry)))].sort();
      for (const file of graph) put(dir + '/' + file, input(sourceRoot, file), file);
      put(dir + '/dispatch.mjs', Buffer.from(dispatchSource(group,profile)));
      put(dir + '/package.json', Buffer.from(json({ type: 'module', private: true })));
      put(dir + '/.vc-config.json', Buffer.from(json({ runtime: 'nodejs24.x', handler: 'dispatch.mjs', launcherType: 'Nodejs', shouldAddHelpers: true,...(JSON.parse(input(sourceRoot,'vercel.json')).regions?{regions:JSON.parse(input(sourceRoot,'vercel.json')).regions}:{}) })));
    }
    const config = simulationRoutes(compileRoutes(JSON.parse(input(sourceRoot, 'vercel.json')), publicFiles(staticFiles,profile), apiFiles),profile);
    put('config.json', Buffer.from(json(config)));
    let branch = 'unknown', commit = 'unknown';
    try { branch = execFileSync('git', ['branch', '--show-current'], { cwd: sourceRoot, encoding: 'utf8' }).trim(); commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot, encoding: 'utf8' }).trim(); } catch {}
    const manifest = { version: 3, profile, buildId, sourceDigest, branch, commit, runtime: 'nodejs24.x', target: 'preview', staticFiles, apiFiles, functions, functionCount: functions.length, inputs, files: records.sort((a, b) => a.file.localeCompare(b.file)) };
    const bytes = Buffer.from(json(manifest));
    fs.writeFileSync(path.join(root, 'BUILD-MANIFEST.json'), bytes);
    fs.writeFileSync(path.join(root, 'BUILD-MANIFEST.sha256'), sha(bytes) + '\n');
    const result = await verifyRelease(root, { sourceRoot });
    fs.writeFileSync(path.join(root, 'VERIFIED.json'), json({ ...result, security: result.security, testedAt: new Date().toISOString() }));
    return { root, ...result };
  } catch (error) {
    // Preserve failed output for diagnosis, but make deployment verification fail.
    fs.writeFileSync(path.join(root, 'BUILD-FAILED.json'), json({ error: error.message }));
    throw error;
  }
}
