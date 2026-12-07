/**
 * Issues short-lived, method/target-bound capabilities for the metadata proxy.
 * Supports both single and batched issuance to reduce Cloudflare Functions calls.
 * Authentication is carried by an HttpOnly same-origin session cookie. No
 * password verifier or signing secret is exposed to this module or proxy URLs.
 */
(function () {
    const TOKEN_ENDPOINT = '/api/proxy-token';
    const CAPABILITY_REFRESH_MARGIN_MS = 5000;
    const MAX_BATCH_SIZE = 20;
    const capabilityCache = new Map();

    function getProxyTarget(proxyUrl) {
        try {
            const parsed = new URL(proxyUrl, window.location.origin);
            if (!parsed.pathname.startsWith('/proxy/')) return '';
            return decodeURIComponent(parsed.pathname.slice('/proxy/'.length));
        } catch (error) {
            return '';
        }
    }

    function cachedCapability(key) {
        const cached = capabilityCache.get(key);
        if (!cached || cached.expiresAt <= Date.now() + CAPABILITY_REFRESH_MARGIN_MS) {
            capabilityCache.delete(key);
            return null;
        }
        return cached;
    }

    function storeCapability(key, raw) {
        const capability = {
            expiresAt: Number(raw?.expiresAt),
            nonce: String(raw?.nonce || ''),
            signature: String(raw?.signature || ''),
        };
        if (!Number.isSafeInteger(capability.expiresAt) || !capability.nonce || !capability.signature) {
            return null;
        }
        capabilityCache.set(key, capability);
        return capability;
    }

    async function requestCapability(target, method) {
        const key = `${method}\n${target}`;
        const cached = cachedCapability(key);
        if (cached) return cached;

        const response = await fetch(TOKEN_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            credentials: 'same-origin',
            cache: 'no-store',
            body: JSON.stringify({ target, method }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) {
            throw new Error(data.error || 'Proxy authorization failed');
        }
        const capability = storeCapability(key, data);
        if (!capability) {
            throw new Error('Invalid proxy authorization response');
        }
        return capability;
    }

    async function prefetchProxyCapabilities(proxyUrls, method = 'GET') {
        if (!Array.isArray(proxyUrls) || proxyUrls.length === 0) return;
        const normalizedMethod = String(method || 'GET').toUpperCase();
        const missingTargets = [];
        const seen = new Set();

        for (const rawUrl of proxyUrls) {
            const target = rawUrl && rawUrl.startsWith('/proxy/')
                ? getProxyTarget(rawUrl)
                : String(rawUrl || '').trim();
            if (!target || seen.has(target)) continue;
            seen.add(target);
            if (cachedCapability(`${normalizedMethod}\n${target}`)) continue;
            missingTargets.push(target);
            if (missingTargets.length >= MAX_BATCH_SIZE) break;
        }

        if (missingTargets.length === 0) return;

        try {
            const response = await fetch(TOKEN_ENDPOINT, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                credentials: 'same-origin',
                cache: 'no-store',
                body: JSON.stringify({
                    targets: missingTargets.map((target) => ({ target, method: normalizedMethod })),
                }),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.success || !data.capabilities || typeof data.capabilities !== 'object') {
                return;
            }
            for (const [target, item] of Object.entries(data.capabilities)) {
                if (item && item.ok) {
                    storeCapability(`${normalizedMethod}\n${target}`, item);
                }
            }
        } catch (error) {
            // Fall back to per-request capability issuance when batch prefetch fails.
        }
    }

    async function addAuthToProxyUrl(url, method = 'GET') {
        const target = getProxyTarget(url);
        if (!target) return url;
        const normalizedMethod = String(method || 'GET').toUpperCase();
        const capability = await requestCapability(target, normalizedMethod);
        const authorized = new URL(url, window.location.origin);
        authorized.searchParams.set('pxe', String(capability.expiresAt));
        authorized.searchParams.set('pxn', capability.nonce);
        authorized.searchParams.set('pxs', capability.signature);
        return authorized.pathname + authorized.search;
    }

    function clearAuthCache() {
        capabilityCache.clear();
    }

    window.addEventListener('storage', (event) => {
        if (
            event.key === 'userPassword'
            || event.key === 'passwordVerified'
            || event.key === window.PASSWORD_CONFIG?.localStorageKey
        ) {
            clearAuthCache();
        }
    });

    window.ProxyAuth = {
        addAuthToProxyUrl,
        prefetchProxyCapabilities,
        clearAuthCache,
    };
})();
