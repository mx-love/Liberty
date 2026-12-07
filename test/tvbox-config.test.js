import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clearTvboxCache,
  decodeTvboxPayload,
  extractCompatibleSites,
  loadTvboxSources,
  parseTvboxConfigUrls,
  stripJsonComments,
} from '../functions/_lib/tvbox-config.js';
import { issueBrowserSession } from '../functions/_lib/proxy-security.js';
import { onRequest as onTvboxRequest } from '../functions/api/tvbox-sources.js';
import { onRequest as onProxyToken } from '../functions/api/proxy-token.js';
import { onRequest as onProxyRequest } from '../functions/proxy/[[path]].js';

test('parseTvboxConfigUrls supports IDN Chinese domains and rejects private hosts', () => {
  const urls = parseTvboxConfigUrls(
    'http://www.饭太硬.com/tv/,\nhttps://sub.example.test/tv.json\nhttp://127.0.0.1/private.json',
  );
  assert.equal(urls.length, 2);
  assert.match(urls[0], /^http:\/\/www\.xn--/u);
  assert.equal(urls[1], 'https://sub.example.test/tv.json');
});

test('stripJsonComments strips comments and trailing commas while preserving URLs', () => {
  const raw = `{
    // line comment
    "sites": [
      { "key": "a", "name": "Demo", "type": 1, "api": "https://cms.example.test/api.php/provide/vod" }, /* block */
    ],
  }`;
  const parsed = JSON.parse(stripJsonComments(raw));
  assert.equal(parsed.sites[0].api, 'https://cms.example.test/api.php/provide/vod');
});

test('decodeTvboxPayload decodes plain JSON, steganography ** base64, and plain base64', () => {
  const sample = JSON.stringify({
    sites: [{ key: 'demo', name: '示例源', type: 1, api: 'https://cms.example.test/api.php/provide/vod' }],
  });
  const base64 = Buffer.from(sample, 'utf8').toString('base64');

  const plain = decodeTvboxPayload(sample);
  assert.equal(plain.ok, true);
  assert.equal(plain.format, 'json');

  const stego = decodeTvboxPayload(`PNG_FAKE_HEADER_BYTES**${base64}`);
  assert.equal(stego.ok, true);
  assert.equal(stego.format, 'stego-base64');
  assert.equal(stego.payload.sites[0].key, 'demo');

  const b64 = decodeTvboxPayload(base64);
  assert.equal(b64.ok, true);
  assert.equal(b64.format, 'base64');

  const encrypted = decodeTvboxPayload('a9f30188c0d9e8f1234567890abcdef');
  assert.equal(encrypted.ok, false);
  assert.equal(encrypted.reason, 'encrypted_or_unsupported_format');
});

test('extractCompatibleSites keeps type 1/4 web sources and counts skipped Android JAR sources', () => {
  const extracted = extractCompatibleSites({
    sites: [
      { key: 'fantaiying_jar', name: '玩偶哥哥', type: 3, api: 'csp_WoGG' },
      { key: 'xml_old', name: '旧XML', type: 0, api: 'https://xml.example.test/api.php/provide/vod/at/xml' },
      { key: 'cms_ok', name: '测试影视CMS', type: 1, api: 'https://cms1.example.test/api.php/provide/vod/' },
      { key: 'remote_t4', name: '远程T4源', type: 4, api: 'https://t4.example.test/vod' },
      { key: 'local_ssrf', name: '内网源', type: 1, api: 'http://192.168.1.10/api.php/provide/vod' },
    ],
  });

  assert.equal(extracted.stats.totalSites, 5);
  assert.equal(extracted.stats.compatibleCount, 2);
  assert.equal(extracted.stats.skippedJarCount, 1);
  assert.equal(extracted.stats.skippedXmlCount, 1);
  assert.equal(extracted.stats.skippedInvalidCount, 1);
  assert.deepEqual(extracted.origins.sort(), [
    'https://cms1.example.test',
    'https://t4.example.test',
  ]);
  assert.equal(extracted.sites.tvbox_cms_ok.api, 'https://cms1.example.test/api.php/provide/vod');
  assert.equal(extracted.sites.tvbox_remote_t4.tvboxType, 4);
});

test('/api/tvbox-sources requires session and dynamically authorizes extracted origins in proxy', async () => {
  clearTvboxCache();
  const password = 'tvbox-test-password';
  const subscriptionUrl = 'https://tvbox-sub.example.test/tv';
  const cmsOrigin = 'https://dynamic-cms.example.test';
  const env = {
    PASSWORD: password,
    TVBOX_CONFIG_URLS: subscriptionUrl,
  };

  const unauth = await onTvboxRequest({
    request: new Request('https://liberty.example.test/api/tvbox-sources'),
    env,
  });
  assert.equal(unauth.status, 401);

  const session = await issueBrowserSession(env);
  const fetchImpl = async (url, init) => {
    const href = String(url);
    if (href === subscriptionUrl) {
      assert.equal(init?.headers?.['User-Agent'], 'okhttp/3.15');
      return new Response(JSON.stringify({
        sites: [
          { key: 'jar_only', name: 'JAR站', type: 3, api: 'csp_Demo' },
          { key: 'dyn_cms', name: '动态CMS', type: 1, api: `${cmsOrigin}/api.php/provide/vod` },
        ],
      }), { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }
    if (href.startsWith(cmsOrigin)) {
      return Response.json({ list: [{ vod_id: 77, vod_name: 'TVBox Movie' }] });
    }
    return new Response('not found', { status: 404 });
  };

  const response = await onTvboxRequest({
    request: new Request('https://liberty.example.test/api/tvbox-sources', {
      headers: { Cookie: `liberty_session=${session.token}` },
    }),
    env,
    fetchImpl,
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.configured, true);
  assert.equal(body.stats.compatibleCount, 1);
  assert.equal(body.stats.skippedJarCount, 1);
  assert.equal(body.sites.tvbox_dyn_cms.name, '动态CMS');

  // Verify the dynamically discovered CMS origin can now be signed & proxied automatically
  const target = `${cmsOrigin}/api.php/provide/vod/?ac=videolist&wd=test`;
  const tokenResp = await onProxyToken({
    env,
    fetchImpl,
    request: new Request('https://liberty.example.test/api/proxy-token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `liberty_session=${session.token}`,
      },
      body: JSON.stringify({ target, method: 'GET' }),
    }),
  });
  assert.equal(tokenResp.status, 200);
  const token = await tokenResp.json();

  const proxyUrl = new URL(`https://liberty.example.test/proxy/${encodeURIComponent(target)}`);
  proxyUrl.searchParams.set('pxe', String(token.expiresAt));
  proxyUrl.searchParams.set('pxn', token.nonce);
  proxyUrl.searchParams.set('pxs', token.signature);

  const proxyResp = await onProxyRequest({
    env,
    fetchImpl,
    request: new Request(proxyUrl.toString()),
  });
  assert.equal(proxyResp.status, 200);
  const data = await proxyResp.json();
  assert.equal(data.list[0].vod_name, 'TVBox Movie');
});

test('loadTvboxSources returns unconfigured cleanly when TVBOX_CONFIG_URLS is empty', async () => {
  const result = await loadTvboxSources({ env: {} });
  assert.equal(result.configured, false);
  assert.deepEqual(result.sites, {});
});
