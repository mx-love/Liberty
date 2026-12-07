import { proxyDanmuUpstream } from '../../_lib/danmu-proxy.js';
import {
  readCookie,
  sameOriginNoStoreHeaders,
  verifyBrowserSession,
} from '../../_lib/proxy-security.js';

function getRequestPath(params) {
  const path = params?.path;
  if (Array.isArray(path)) return path.join('/');
  return path || '';
}

function hasSessionProtection(env) {
  return Boolean(
    String(env?.PASSWORD || '').trim()
    || String(env?.SESSION_SIGNING_SECRET || '').trim()
    || String(env?.PROXY_SIGNING_SECRET || '').trim(),
  );
}

export async function onRequest(context) {
  const { request, env, params } = context;

  if (request.method.toUpperCase() !== 'OPTIONS' && hasSessionProtection(env)) {
    const token = readCookie(request.headers.get('Cookie'), 'liberty_session');
    if (!(await verifyBrowserSession(token, env))) {
      return new Response(JSON.stringify({ success: false, error: 'danmu_unauthorized' }), {
        status: 401,
        headers: sameOriginNoStoreHeaders(new Headers({
          'Content-Type': 'application/json; charset=utf-8',
        })),
      });
    }
  }

  return proxyDanmuUpstream({
    request,
    env,
    path: getRequestPath(params),
    allowedMethods: ['GET', 'POST'],
  });
}
