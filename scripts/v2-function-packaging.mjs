// Packaging policy only: application handlers retain their own authorization.
export const selector = '__rr_endpoint';
const groups = {
  'admin-legacy': ['admin-create-v2', 'admin-set-v2-ready', 'admin-reset-v2', 'admin-recover-v2-owner', 'admin-v2-cards', 'admin-session', 'admin-login', 'admin-logout', 'create-card', 'list-cards'],
  'admin-v2': ['v2-admin', 'admin-v2-readonly'],
  buyer: ['buyer', 'buyer-status', 'buyer-google', 'activate-card', 'update-card'],
  public: ['card-redirect', 'pilot-redirect', 'convert-review']
};
export function functionPlan(apiFiles) {
  const plan = Object.entries(groups).map(([name, entries]) => ({ name, destination: '/_functions/' + name, directory: 'functions/_functions/' + name + '.func', entries: entries.map(e => 'api/' + e + '.js').sort() }));
  const assigned = plan.flatMap(p => p.entries).sort();
  if (new Set(assigned).size !== assigned.length || JSON.stringify(assigned) !== JSON.stringify([...apiFiles].sort())) throw Error('Every API handler must have exactly one reviewed function assignment.');
  return plan;
}
export function dispatchSource(group, profile = 'standard') {
  if(profile==='simulation')return `import {simulate} from './lib/preview-simulation.mjs';\nconst allowed=new Set(${JSON.stringify(group.entries.map(e=>e.slice(4,-3)))});\nexport default async function dispatch(req,res){const selected=req.query?.${selector};if(typeof selected!=='string'||!allowed.has(selected))return res.status(404).json({error:'Unknown API endpoint'});const original=req.query;req.query={...original};delete req.query.${selector};try{return await simulate(selected,req,res);}finally{req.query=original;}}\n`;
  return group.entries.map((entry, i) => `import h${i} from './${entry}';`).join('\n') + '\n' +
    `const handlers = new Map([${group.entries.map((entry,i) => `[${JSON.stringify(entry.slice(4,-3))}, h${i}]`).join(',')}]);\n` +
    `export default async function dispatch(req, res) {\n` +
    `  const selected = req.query?.${selector};\n` +
    `  if (typeof selected !== 'string' || !handlers.has(selected)) { res.setHeader('Cache-Control', 'no-store'); return res.status(404).json({error:'Unknown API endpoint'}); }\n` +
    `  const original = req.query;\n` +
    `  req.query = {...original}; delete req.query.${selector};\n` +
    `  try { return await handlers.get(selected)(req, res); } finally { req.query = original; }\n` +
    `}\n`;
}
export function functionDestination(entry, apiFiles) {
  const group = functionPlan(apiFiles).find(p => p.entries.includes(entry));
  if (!group) throw Error('Unmapped API endpoint: ' + entry);
  return group.destination + '?' + selector + '=' + entry.slice(4,-3);
}
