// Offline evaluator for the routing primitives emitted by @vercel/routing-utils.
// Used for release validation and loopback tests, never as application middleware.
export function resolveRoute(config, pathname, query, lookup, {host='rakyat.reviews',method='GET'}={}) {
  const headers = {};
  const substitute = (value, match) => value.replace(/\$(\d+)/g, (_, index) => match[Number(index)] || '');
  const conditionMatches = condition => {
    if (condition.type !== 'host' || typeof condition.value !== 'string') throw Error('Unsupported routing condition.');
    return host.toLowerCase().replace(/:\d+$/, '') === condition.value.toLowerCase();
  };
  for (const rule of config.routes) {
    if (rule.handle) {
      if (rule.handle !== 'filesystem') throw Error('Unsupported routing phase: ' + rule.handle);
      const file = lookup(pathname); if (file) return { ...file, headers, query };
      continue;
    }
    if (rule.methods && !rule.methods.includes(method)) continue;
    if (rule.has && !rule.has.every(conditionMatches)) continue;
    if (rule.missing && rule.missing.some(conditionMatches)) continue;
    const match = new RegExp(rule.src).exec(pathname); if (!match) continue;
    for (const [key, value] of Object.entries(rule.headers || {})) headers[key.toLowerCase()] = substitute(value, match);
    if (rule.status >= 300 && rule.status < 400 && headers.location) {
      const destination = headers.location + (query && !headers.location.includes('?') ? '?' + query : '');
      return { type: 'redirect', status: rule.status, location: destination, headers };
    }
    if (rule.dest) {
      const dest = substitute(rule.dest, match), at = dest.indexOf('?');
      const target = at < 0 ? dest : dest.slice(0, at);
      const parameters = new URLSearchParams(query);
      if (at >= 0) for (const [key, value] of new URLSearchParams(dest.slice(at + 1))) parameters.set(key, value);
      const file = lookup(target);
      if (file) {
        if (file.type === 'function') {
          const selected = parameters.get('__rr_endpoint');
          const entry = 'api/' + selected + '.js';
          if (!file.entries.includes(entry)) throw Error('Rewrite selects an unassigned handler.');
          return { ...file, entry, headers, query: parameters.toString() };
        }
        return { ...file, headers, query: parameters.toString() };
      }
      if (!rule.check) throw Error('Unresolvable rewrite destination: ' + target);
    }
    if (rule.status && !rule.continue) return { type: 'error', status: rule.status, headers };
  }
  return { type: 'error', status: 404, headers };
}

export function artifactLookup(manifest, config) {
  const statics = new Set(manifest.files.filter(f => f.file.startsWith('static/')).map(f => f.file.slice(7)));
  const functions = new Map(manifest.functions.map(group => [group.destination, group]));
  return pathname => {
    if (functions.has(pathname)) return { type: 'function', ...functions.get(pathname) };
    for (const key of [pathname.slice(1), pathname.replace(/^\//, '').replace(/\/$/, '') + '/index', pathname === '/' ? 'index' : '']) {
      if (key && statics.has(key)) return { type: 'static', file: key, contentType: config.overrides?.[key]?.contentType };
    }
    return null;
  };
}

export function validateRoutes(manifest, config) {
  const lookup = artifactLookup(manifest, config), checks = [];
  for (const entry of manifest.apiFiles) {
    for (const suffix of ['', '.js', '/']) {
      const route = '/' + entry.slice(0, -3) + suffix;
      const result = resolveRoute(config, route, '__rr_endpoint=forged&action=session&card=TESTCARD', lookup);
      if (result.type !== 'function' || result.entry !== entry || new URLSearchParams(result.query).get('action') !== 'session') throw Error('API route contract changed: ' + route);
      checks.push(route);
    }
  }
  for (const name of ['/dashboard', '/pembeli/mulai', '/admin', '/admin-v2', '/pembeli/auth-callback', '/auth-callback']) {
    for (const suffix of ['', '.html']) {
      let route = name + suffix, result, redirects = 0;
      do {
        const at = route.indexOf('?');
        result = resolveRoute(config, at < 0 ? route : route.slice(0, at), at < 0 ? '' : route.slice(at + 1), lookup);
        if (result.type === 'redirect') { route = result.location; if (++redirects > 5) throw Error('Routing loop: ' + name); }
      } while (result.type === 'redirect');
      if (result.type !== 'static' || !result.contentType?.startsWith('text/html')) throw Error('HTML route is unavailable: ' + name + suffix);
      checks.push(name + suffix);
    }
  }
  for (const code of ['TESTCARD', 'iKRb7_7PyK6kg4Ye7EqvOhYu']) {
    const result = resolveRoute(config, '/r/' + code, '', lookup);
    const expected = code === 'TESTCARD' ? 'api/card-redirect.js' : 'api/pilot-redirect.js';
    if (result.type !== 'function' || result.entry !== expected || new URLSearchParams(result.query).get('code') !== code) throw Error('Permanent route contract changed.');
    checks.push('/r/' + code);
  }
  return { passed: true, paths: checks.length };
}
