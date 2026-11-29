import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyRelease } from './v2-release-lib.mjs';

if (import.meta.url === pathToFileURL(path.resolve(process.argv[1] || '')).href) {
  const root = process.argv[2], seal = process.argv[3];
  if (!root || !seal) throw Error('Usage: node scripts/verify-v2-release.mjs <artifact-root> <expected-seal>');
  console.log(JSON.stringify(await verifyRelease(root, { expectedSeal: seal })));
}
