// Source-only build. Never reads private config, historical output or a Vercel link.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildRelease } from './v2-release-lib.mjs';
export { buildRelease } from './v2-release-lib.mjs';
if (import.meta.url === pathToFileURL(path.resolve(process.argv[1] || '')).href) {
  const args = process.argv.slice(2);
  if (args.some((value, i) => i % 2 === 0 && !['--output','--profile'].includes(value))) throw Error('Only --output <new-directory> and --profile standard|simulation are supported.');
  const index = args.indexOf('--output');
  if (index >= 0 && !args[index + 1]) throw Error('--output needs a new directory.');
  const profileIndex=args.indexOf('--profile');
  if(profileIndex>=0&&!args[profileIndex+1])throw Error('--profile needs a value');
  console.log(JSON.stringify(await buildRelease({ destination: index >= 0 ? args[index + 1] : undefined,profile:profileIndex>=0?args[profileIndex+1]:'standard' })));
}
