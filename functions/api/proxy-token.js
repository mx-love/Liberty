import {
  issueProxyCapability,
  readCookie,
  sameOriginNoStoreHeaders,
  validateProxyTarget,
  verifyBrowserSession,
} from '../_lib/proxy-security.js';
import { getTvboxAllowedOrigins } from '../_lib/tvbox-config.js';

const MAX_TOKEN_REQUEST_BYTES = 8 * 1024;
const MAX_BATCH_TARGETS = 25;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: sameOriginNoStoreHeaders(new Headers({
      'Content-Type': 'application/json; charset=utf-8',
    })),
  });
}

async function resolveExtraOriginsIfNeeded(targets, env, fetchImpl) {
  if (!String(env?.TVBOX_CONFIG_URLS || '').trim()) return [];
  const needsDynamicCheck = targets.some((entry) => {
    const check = validateProxyTarget(entry?.target, env);
    return !check.ok && check.reason === 'target_not_allowed';
  });
  if (!needsDynamicCheck) return [];
  return getTvboxAllowedOrigins(env, fetchImpl);
}

export async function onRequest({ request, env, fetchImpl = globalThis.fetch }) {
  if (request.method !== 'POST') return json({ success: false, error: 'method_not_allowed' }, 405);
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > MAX_TOKEN_REQUEST_BYTES) {
    return json({ success: false, error: 'request_too_large' }, 413);
  }
  const sessionToken = readCookie(request.headers.get('Cookie'), 'liberty_session');
  if (!await verifyBrowserSession(sessionToken, env)) {
    return json({ success: false, error: 'proxy_auth_required' }, 401);
  }

  let body;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_TOKEN_REQUEST_BYTES) {
      return json({ success: false, error: 'request_too_large' }, 413);
    }
    body = JSON.parse(text);
  } catch {
    return json({ success: false, error: 'invalid_request' }, 400);
  }

  // Batch capability issuance: { targets: [{ target, method? }, ...] }
  if (Array.isArray(body?.targets)) {
    if (body.targets.length === 0 || body.targets.length > MAX_BATCH_TARGETS) {
      return json({ success: false, error: 'invalid_batch_size' }, 400);
    }
    const extraOrigins = await resolveExtraOriginsIfNeeded(body.targets, env, fetchImpl);
    const capabilities = {};
    for (const item of body.targets) {
      const target = typeof item === 'string' ? item : item?.target;
      const method = typeof item === 'string' ? 'GET' : (item?.method || 'GET');
      if (!target || typeof target !== 'string') continue;
      const capability = await issueProxyCapability({
        env,
        method,
        target,
        extraOrigins,
      });
      if (!capability.ok && capability.reason === 'proxy_signing_not_configured') {
        return json({ success: false, error: capability.reason }, 503);
      }
      capabilities[target] = capability.ok
        ? {
          ok: true,
          expiresAt: capability.expiresAt,
          nonce: capability.nonce,
          signature: capability.signature,
        }
        : {
          ok: false,
          error: capability.reason,
        };
    }
    return json({ success: true, capabilities });
  }

  // Single capability issuance (default / legacy contract)
  const extraOrigins = await resolveExtraOriginsIfNeeded([{ target: body?.target }], env, fetchImpl);
  const capability = await issueProxyCapability({
    env,
    method: body?.method,
    target: body?.target,
    extraOrigins,
  });
  if (!capability.ok) {
    const status = capability.reason === 'proxy_signing_not_configured' ? 503 : 403;
    return json({ success: false, error: capability.reason }, status);
  }
  return json({
    success: true,
    expiresAt: capability.expiresAt,
    nonce: capability.nonce,
    signature: capability.signature,
  });
}
