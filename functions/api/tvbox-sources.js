import {
  readCookie,
  sameOriginNoStoreHeaders,
  verifyBrowserSession,
} from '../_lib/proxy-security.js';
import { loadTvboxSources } from '../_lib/tvbox-config.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: sameOriginNoStoreHeaders(new Headers({
      'Content-Type': 'application/json; charset=utf-8',
    })),
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method.toUpperCase();

  if (method !== 'GET') {
    return json({ success: false, error: 'method_not_allowed' }, 405);
  }

  const sessionToken = readCookie(request.headers.get('Cookie'), 'liberty_session');
  if (!await verifyBrowserSession(sessionToken, env)) {
    return json({ success: false, error: 'tvbox_auth_required' }, 401);
  }

  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get('refresh') === '1';
  const loaded = await loadTvboxSources({
    env,
    fetchImpl: context.fetchImpl || globalThis.fetch,
    forceRefresh,
  });

  return json({
    success: true,
    configured: loaded.configured,
    sites: loaded.sites,
    stats: loaded.stats,
    subscriptions: loaded.subscriptions,
    fetchedAt: loaded.fetchedAt,
  });
}
