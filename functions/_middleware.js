const BLOCKED_PREFIXES = [
  '/src/',
  '/test/',
  '/workers/',
  '/scripts/',
  '/docs/',
  '/node_modules/',
];

const BLOCKED_EXACT_PATHS = new Set([
  '/package.json',
  '/package-lock.json',
  '/tsconfig.json',
  '/tailwind.config.cjs',
  '/CONTRIBUTING.md',
  '/README.md',
  '/LICENSE',
  '/WATCH_ROOM_DEPLOY.md',
  '/WATCH_ROOM_PLAN.md',
  '/_headers',
  '/_routes.json',
]);

function isBlockedInternalPath(pathname) {
  const normalized = String(pathname || '/');
  if (BLOCKED_EXACT_PATHS.has(normalized)) return true;
  if (normalized.startsWith('/.') && normalized !== '/.well-known') return true;
  return BLOCKED_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

function applySecurityHeaders(headers) {
  const next = new Headers(headers);
  if (!next.has('X-Content-Type-Options')) next.set('X-Content-Type-Options', 'nosniff');
  if (!next.has('X-Frame-Options')) next.set('X-Frame-Options', 'SAMEORIGIN');
  if (!next.has('Referrer-Policy')) next.set('Referrer-Policy', 'same-origin');
  return next;
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  if (isBlockedInternalPath(url.pathname)) {
    return new Response('Not Found', {
      status: 404,
      headers: applySecurityHeaders(new Headers({
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      })),
    });
  }

  const response = await next();
  const contentType = response.headers.get('content-type') || '';

  if (contentType.includes('text/html')) {
    const html = await response.text();
    const headers = applySecurityHeaders(response.headers);
    headers.set('Cache-Control', 'no-store');

    if (html.includes('{{PASSWORD}}')) {
      // Only expose whether protection is configured. Reusable password
      // verifiers stay server-side.
      const passwordMarker = env.PASSWORD ? 'required' : '';
      const injected = html.replace(
        'window.__ENV__.PASSWORD = "{{PASSWORD}}";',
        `window.__ENV__.PASSWORD = "${passwordMarker}";`,
      );
      return new Response(injected, {
        headers,
        status: response.status,
        statusText: response.statusText,
      });
    }

    return new Response(html, {
      headers,
      status: response.status,
      statusText: response.statusText,
    });
  }

  return response;
}
