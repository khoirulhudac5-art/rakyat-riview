// Build Output API routes address actual static files; unlike vercel.json,
// their destinations must retain .html. Insert before filesystem/catch-all.
export const callbackRoutes = [
  { src: '^/pembeli/auth-callback(?:\\.html)?/?$', dest: '/pembeli/auth-callback.html', check: true },
  { src: '^/auth-callback(?:\\.html)?/?$', dest: '/pembeli/auth-callback.html', check: true }
];

export function installCallbackRoutes(config) {
  if (!Array.isArray(config.routes)) throw Error('Prebuilt routes are required.');
  config.routes = [
    ...callbackRoutes.map(route => ({ ...route })),
    ...config.routes.filter(route => !route.src?.includes('auth-callback'))
  ];
  return config;
}
