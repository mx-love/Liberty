import { normalizeProxyTarget } from './proxy-security.js';

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_CACHE_TTL_MS = 10 * 60_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_SUBSCRIPTION_URLS = 10;
const MAX_EXTRACTED_SITES = 100;
const TVBOX_USER_AGENT = 'okhttp/3.15';

const tvboxCache = new Map();

export function parseTvboxConfigUrls(value) {
  const seen = new Set();
  const urls = [];
  for (const rawEntry of String(value || '').split(/[\r\n,;]+/u)) {
    const trimmed = rawEntry.trim();
    if (!trimmed) continue;
    const normalized = normalizeProxyTarget(trimmed);
    if (!normalized) continue;
    const href = normalized.toString();
    if (seen.has(href)) continue;
    seen.add(href);
    urls.push(href);
    if (urls.length >= MAX_SUBSCRIPTION_URLS) break;
  }
  return urls;
}

/**
 * Strip JS-style // and /* comments outside JSON string literals,
 * so URLs like "https://example.com" stay intact.
 */
export function stripJsonComments(input) {
  const text = String(input || '').replace(/^\uFEFF/u, '');
  let result = '';
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') {
        inLineComment = false;
        result += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (inString) {
      result += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      result += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }

    result += ch;
  }

  // Also strip trailing commas before } or ] common in hand-edited TVBox configs.
  return result.replace(/,\s*([}\]])/gu, '$1');
}

function decodeBase64ToUtf8(base64Text) {
  const cleaned = String(base64Text || '').replace(/\s+/gu, '');
  if (!cleaned || cleaned.length < 8) return null;
  if (!/^[A-Za-z0-9+/_=-]+$/u.test(cleaned)) return null;
  try {
    const standard = cleaned.replace(/-/gu, '+').replace(/_/gu, '/');
    const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

function tryParseJsonObject(rawText) {
  const trimmed = stripJsonComments(rawText).trim();
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function decodeTvboxPayload(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { ok: false, reason: 'empty_response' };

  // 1. Plain JSON (or JSON with comments / trailing commas)
  const direct = tryParseJsonObject(text);
  if (direct) return { ok: true, payload: direct, format: 'json' };

  // 2. TVBox steganography format: "<prefix>**<base64-encoded-json>"
  const starIndex = text.indexOf('**');
  if (starIndex !== -1) {
    const afterStars = text.slice(starIndex + 2).trim();
    const decoded = decodeBase64ToUtf8(afterStars);
    if (decoded) {
      const parsed = tryParseJsonObject(decoded);
      if (parsed) return { ok: true, payload: parsed, format: 'stego-base64' };
    }
  }

  // 3. Direct Base64-encoded JSON
  const decodedDirect = decodeBase64ToUtf8(text);
  if (decodedDirect) {
    const parsed = tryParseJsonObject(decodedDirect);
    if (parsed) return { ok: true, payload: parsed, format: 'base64' };
  }

  return { ok: false, reason: 'encrypted_or_unsupported_format' };
}

function sanitizeSiteKey(rawKey, index) {
  const cleaned = String(rawKey || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .slice(0, 32);
  return `tvbox_${cleaned || `site_${index + 1}`}`;
}

function normalizeSiteApiUrl(rawApi) {
  const trimmed = String(rawApi || '').trim();
  if (!trimmed || /^csp_/iu.test(trimmed)) return null;
  const parsed = normalizeProxyTarget(trimmed);
  if (!parsed) return null;
  // Strip trailing query/slash artifacts while keeping valid API path
  return parsed.toString().replace(/\/+$/u, '');
}

function isLikelyAdultSite(name, key) {
  const text = `${String(name || '')} ${String(key || '')}`;
  return /(?:18\+|成人|伦理|福利|色情|AV|黄|里番|禁片|麻豆|91)/iu.test(text);
}

export function extractCompatibleSites(payload) {
  const sites = {};
  const origins = new Set();
  const stats = {
    totalSites: 0,
    compatibleCount: 0,
    skippedJarCount: 0,
    skippedXmlCount: 0,
    skippedInvalidCount: 0,
  };

  let rawEntries = [];
  if (Array.isArray(payload)) {
    rawEntries = payload;
  } else if (Array.isArray(payload?.sites)) {
    rawEntries = payload.sites;
  } else if (payload?.api_sites && typeof payload.api_sites === 'object') {
    rawEntries = Object.entries(payload.api_sites).map(([key, site]) => ({
      key,
      name: site?.name || key,
      type: 1,
      api: site?.api,
      detail: site?.detail,
      adult: site?.adult,
    }));
  }

  const seenApiUrls = new Set();
  const usedKeys = new Set();

  for (let index = 0; index < rawEntries.length; index += 1) {
    const entry = rawEntries[index];
    if (!entry || typeof entry !== 'object') continue;
    stats.totalSites += 1;

    const rawType = entry.type !== undefined ? Number(entry.type) : 1;
    const rawApi = String(entry.api || '').trim();

    if (rawType === 3 || /^csp_/iu.test(rawApi)) {
      stats.skippedJarCount += 1;
      continue;
    }
    if (rawType === 0) {
      stats.skippedXmlCount += 1;
      continue;
    }
    if (rawType !== 1 && rawType !== 4) {
      stats.skippedInvalidCount += 1;
      continue;
    }

    const apiUrl = normalizeSiteApiUrl(rawApi);
    if (!apiUrl || seenApiUrls.has(apiUrl)) {
      stats.skippedInvalidCount += 1;
      continue;
    }

    if (stats.compatibleCount >= MAX_EXTRACTED_SITES) break;

    let siteKey = sanitizeSiteKey(entry.key || entry.name, index);
    let suffix = 2;
    while (usedKeys.has(siteKey)) {
      siteKey = `${sanitizeSiteKey(entry.key || entry.name, index)}_${suffix}`;
      suffix += 1;
    }
    usedKeys.add(siteKey);
    seenApiUrls.add(apiUrl);

    const parsedUrl = new URL(apiUrl);
    origins.add(parsedUrl.origin);

    const displayName = String(entry.name || entry.key || `TVBox 源 ${stats.compatibleCount + 1}`).trim().slice(0, 60);
    const siteRecord = {
      api: apiUrl,
      name: displayName,
      fromTvbox: true,
      tvboxType: rawType,
    };

    if (typeof entry.detail === 'string') {
      const normalizedDetail = normalizeSiteApiUrl(entry.detail);
      if (normalizedDetail) {
        siteRecord.detail = normalizedDetail;
        origins.add(new URL(normalizedDetail).origin);
      }
    }

    if (entry.adult === true || isLikelyAdultSite(displayName, entry.key)) {
      siteRecord.adult = true;
    }

    sites[siteKey] = siteRecord;
    stats.compatibleCount += 1;
  }

  return {
    sites,
    origins: [...origins],
    stats,
  };
}

async function readBoundedText(response) {
  const declared = Number(response.headers.get('Content-Length') || 0);
  if (declared > MAX_RESPONSE_BYTES) throw new Error('response_too_large');
  if (!response.body) return response.text();

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) throw new Error('response_too_large');
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

async function fetchSubscriptionText(initialUrl, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  let currentUrl = initialUrl;

  try {
    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
      const response = await fetchImpl(currentUrl, {
        method: 'GET',
        headers: {
          'User-Agent': TVBOX_USER_AGENT,
          Accept: 'application/json,text/plain,*/*',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirectCount === MAX_REDIRECTS) throw new Error('redirect_limit');
        const location = response.headers.get('Location');
        if (!location) throw new Error('redirect_not_allowed');
        const redirected = normalizeProxyTarget(new URL(location, currentUrl).toString());
        if (!redirected) throw new Error('redirect_not_allowed');
        currentUrl = redirected.toString();
        continue;
      }

      if (!response.ok) {
        throw new Error(`http_${response.status}`);
      }
      return await readBoundedText(response);
    }
    throw new Error('redirect_limit');
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function loadTvboxSources({
  env = {},
  fetchImpl = globalThis.fetch,
  forceRefresh = false,
  now = Date.now(),
} = {}) {
  const rawConfig = String(env.TVBOX_CONFIG_URLS || '').trim();
  const urls = parseTvboxConfigUrls(rawConfig);

  if (urls.length === 0) {
    return {
      configured: false,
      sites: {},
      origins: [],
      subscriptions: [],
      stats: {
        totalSites: 0,
        compatibleCount: 0,
        skippedJarCount: 0,
        skippedXmlCount: 0,
        skippedInvalidCount: 0,
      },
      fetchedAt: now,
    };
  }

  const cacheKey = urls.join('\n');
  const cacheTtlMs = Math.max(0, Number(env.TVBOX_CACHE_TTL_MS) || DEFAULT_CACHE_TTL_MS);
  if (!forceRefresh && cacheTtlMs > 0) {
    const cached = tvboxCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
  }

  const timeoutMs = Math.min(30_000, Math.max(1_000, Number(env.TVBOX_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS));
  const combinedSites = {};
  const combinedOrigins = new Set();
  const combinedStats = {
    totalSites: 0,
    compatibleCount: 0,
    skippedJarCount: 0,
    skippedXmlCount: 0,
    skippedInvalidCount: 0,
  };
  const subscriptions = [];

  await Promise.all(urls.map(async (url, subIndex) => {
    const summary = {
      index: subIndex + 1,
      host: new URL(url).hostname,
      ok: false,
      format: null,
      error: null,
      compatibleCount: 0,
      skippedJarCount: 0,
      totalSites: 0,
    };

    try {
      const rawText = await fetchSubscriptionText(url, fetchImpl, timeoutMs);
      const decoded = decodeTvboxPayload(rawText);
      if (!decoded.ok) {
        summary.error = decoded.reason;
        subscriptions.push(summary);
        return;
      }

      const extracted = extractCompatibleSites(decoded.payload);
      summary.ok = true;
      summary.format = decoded.format;
      summary.totalSites = extracted.stats.totalSites;
      summary.compatibleCount = extracted.stats.compatibleCount;
      summary.skippedJarCount = extracted.stats.skippedJarCount;

      combinedStats.totalSites += extracted.stats.totalSites;
      combinedStats.skippedJarCount += extracted.stats.skippedJarCount;
      combinedStats.skippedXmlCount += extracted.stats.skippedXmlCount;
      combinedStats.skippedInvalidCount += extracted.stats.skippedInvalidCount;

      for (const origin of extracted.origins) {
        combinedOrigins.add(origin);
      }

      for (const [key, site] of Object.entries(extracted.sites)) {
        if (Object.keys(combinedSites).length >= MAX_EXTRACTED_SITES) break;
        const uniqueKey = combinedSites[key] ? `${key}_s${subIndex + 1}` : key;
        combinedSites[uniqueKey] = site;
        combinedStats.compatibleCount += 1;
      }
    } catch (caught) {
      summary.error = caught?.name === 'AbortError' ? 'timeout' : (caught?.message || 'fetch_failed');
    }

    subscriptions.push(summary);
  }));

  subscriptions.sort((a, b) => a.index - b.index);

  const result = {
    configured: true,
    sites: combinedSites,
    origins: [...combinedOrigins],
    subscriptions,
    stats: combinedStats,
    fetchedAt: now,
  };

  if (cacheTtlMs > 0) {
    tvboxCache.set(cacheKey, {
      value: result,
      expiresAt: now + cacheTtlMs,
    });
  }

  return result;
}

export async function getTvboxAllowedOrigins(env = {}, fetchImpl = globalThis.fetch) {
  if (!String(env?.TVBOX_CONFIG_URLS || '').trim()) return [];
  const loaded = await loadTvboxSources({ env, fetchImpl });
  return loaded.origins;
}

export function clearTvboxCache() {
  tvboxCache.clear();
}
