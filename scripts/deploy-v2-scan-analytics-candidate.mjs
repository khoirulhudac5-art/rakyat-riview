// Offline candidate preparation only. No deployment/promotion command is executed.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyRelease, sha, repository } from './v2-release-lib.mjs';
export async function prepareCandidate({ artifact, seal, project, team }) {
  if (!artifact || !/^[a-f0-9]{64}$/.test(seal || '')) throw Error('Explicit artifact root and tested SHA-256 seal are required.');
  if (!/^prj_[A-Za-z0-9]+$/.test(project || '') || !/^team_[A-Za-z0-9]+$/.test(team || '')) throw Error('Explicit candidate project and team IDs are required.');
  const verified = await verifyRelease(artifact, { expectedSeal: seal });
  const receipt = JSON.parse(fs.readFileSync(path.join(artifact, 'VERIFIED.json'), 'utf8'));
  if (receipt.seal !== seal || receipt.security?.passed !== true || receipt.functionCount !== verified.functionCount || receipt.security.functionCount !== verified.functionCount) throw Error('Artifact does not match its successful test receipt.');
  const browser = JSON.parse(fs.readFileSync(path.join(artifact, 'BROWSER-VERIFIED.json'), 'utf8'));
  const browserScript=verified.profile==='simulation'?'tests/v2-simulation-browser.test.mjs':'tests/v2-release-browser.test.mjs';
  if (browser.seal !== seal || browser.passed !== true || browser.functionCount !== verified.functionCount || browser.testScriptSha256 !== sha(fs.readFileSync(path.join(repository, browserScript)))) throw Error('Artifact does not match current browser acceptance.');
  if(verified.profile==='simulation'&&(browser.profile!=='simulation'||browser.externalRequests!==0||browser.serverNetworkAttempts!==0||browser.htmlChecks<1||receipt.security.networkAttempts!==0))throw Error('Simulation requires successful server AND browser egress isolation receipts.');
  return { mode: 'plan-only', profile:verified.profile, buildId: verified.buildId, seal, functionCount: verified.functionCount, handlers: verified.handlers, artifact: path.resolve(artifact), target: 'preview', project, team,
    requiredRuntimeEnvironment:verified.profile==='simulation'?{RR_PREVIEW_SIMULATION:'1',RR_SIMULATION_SIGNING_KEY:'dedicated random secret >=32 characters; never print/store in report',VERCEL_ENV:'preview',VERCEL_URL:'exact immutable deployment host; aliases are rejected',SUPABASE_credentials:'MUST BE ABSENT'}:undefined,
    commandAfterSeparateApproval: ['vercel', 'deploy', '--prebuilt', '--environment', 'preview', '--scope', team],
    requiresCandidateProjectLink: true, requiresReadOnlyEnvironmentIsolationReview: true,
    isolationVerified: false, productionAliasChanges: false,
    blockers: ['Preview environment and Auth/database isolation must be independently reviewed.', 'A candidate URL does not establish data isolation.', 'This script intentionally has no execute/deploy mode during local preparation.'] };
}
if (import.meta.url === pathToFileURL(path.resolve(process.argv[1] || '')).href) {
  const args = process.argv.slice(2), values = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--artifact', '--seal', '--project', '--team'].includes(args[i]) || !args[i + 1]) throw Error('Usage: --artifact <root> --seal <tested-seal> --project <candidate-project> --team <team>; deployment is disabled.');
    values[args[i].slice(2)] = args[i + 1];
  }
  console.log(JSON.stringify(await prepareCandidate(values), null, 2));
}
