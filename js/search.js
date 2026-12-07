function buildSearchEndpointUrl(apiBaseUrl, query, page = 1) {
    const cleanBase = String(apiBaseUrl || '').trim();
    const queryIndex = cleanBase.indexOf('?');
    const basePath = (queryIndex === -1 ? cleanBase : cleanBase.slice(0, queryIndex)).replace(/\/+$/u, '');
    const existingQuery = queryIndex === -1 ? '' : cleanBase.slice(queryIndex + 1);
    const params = new URLSearchParams(existingQuery);

    const hasVodPath = /\/api\.php\/provide\/vod$/iu.test(basePath);
    const endpoint = hasVodPath ? basePath : `${basePath}/api.php/provide/vod/`;
    params.set('ac', 'videolist');
    params.set('wd', String(query || ''));
    if (page > 1) {
        params.set('pg', String(page));
    }
    return `${endpoint}?${params.toString()}`;
}

function resolveSearchSourceConfig(apiId) {
    if (typeof apiId !== 'string' || !apiId) return null;

    if (apiId.startsWith('custom_')) {
        const customIndex = apiId.replace('custom_', '');
        const customApi = typeof getCustomApiInfo === 'function' ? getCustomApiInfo(customIndex) : null;
        if (!customApi || !customApi.url) return null;
        return {
            apiBaseUrl: customApi.url,
            apiName: customApi.name,
            customApiUrl: customApi.url,
            tvboxType: 1,
        };
    }

    if (typeof API_SITES === 'undefined' || !API_SITES[apiId]) return null;
    const site = API_SITES[apiId];
    return {
        apiBaseUrl: site.api,
        apiName: site.name,
        customApiUrl: undefined,
        tvboxType: site.tvboxType || 1,
    };
}

function buildSourceSearchUrl(sourceConfig, query, page = 1) {
    // TVBox type 4 remote HTTP spider endpoints already point to their own query path.
    if (sourceConfig.tvboxType === 4) {
        const parsed = new URL(sourceConfig.apiBaseUrl);
        parsed.searchParams.set('wd', String(query || ''));
        if (page > 1) parsed.searchParams.set('pg', String(page));
        return parsed.toString();
    }
    return buildSearchEndpointUrl(sourceConfig.apiBaseUrl, query, page);
}

function createLinkedAbortController(externalSignal, timeoutMs) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
    const onExternalAbort = () => controller.abort(externalSignal.reason);

    if (externalSignal) {
        if (externalSignal.aborted) {
            onExternalAbort();
        } else {
            externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
    }

    return {
        signal: controller.signal,
        cleanup() {
            clearTimeout(timeoutId);
            if (externalSignal) {
                externalSignal.removeEventListener('abort', onExternalAbort);
            }
        },
    };
}

window.buildSearchTargetUrlForApi = function buildSearchTargetUrlForApi(apiId, query, page = 1) {
    const sourceConfig = resolveSearchSourceConfig(apiId);
    if (!sourceConfig) return '';
    try {
        return buildSourceSearchUrl(sourceConfig, query, page);
    } catch {
        return '';
    }
};

async function searchByAPIAndKeyWord(apiId, query, options = {}) {
    const externalSignal = options?.signal;
    const sourceConfig = resolveSearchSourceConfig(apiId);
    if (!sourceConfig) return [];
    if (externalSignal?.aborted) return [];

    const apiUrl = buildSourceSearchUrl(sourceConfig, query, 1);
    const requestGuard = createLinkedAbortController(externalSignal, 15000);

    try {
        const proxiedUrl = window.ProxyAuth?.addAuthToProxyUrl
            ? await window.ProxyAuth.addAuthToProxyUrl(PROXY_URL + encodeURIComponent(apiUrl))
            : PROXY_URL + encodeURIComponent(apiUrl);

        if (externalSignal?.aborted) return [];

        const response = await fetch(proxiedUrl, {
            headers: API_CONFIG.search.headers,
            signal: requestGuard.signal,
        });

        if (!response.ok) {
            return [];
        }

        const data = await response.json();

        if (!data || !Array.isArray(data.list) || data.list.length === 0) {
            return [];
        }

        const results = data.list.map((item) => ({
            ...item,
            source_name: sourceConfig.apiName,
            source_code: apiId,
            api_url: sourceConfig.customApiUrl,
        }));

        const pageCount = data.pagecount || 1;
        const pagesToFetch = Math.min(pageCount - 1, API_CONFIG.search.maxPages - 1);

        if (pagesToFetch > 0 && !externalSignal?.aborted) {
            const additionalPagePromises = [];

            for (let page = 2; page <= pagesToFetch + 1; page += 1) {
                const pageUrl = buildSourceSearchUrl(sourceConfig, query, page);
                const pagePromise = (async () => {
                    const pageGuard = createLinkedAbortController(externalSignal, 15000);
                    try {
                        const proxiedPageUrl = window.ProxyAuth?.addAuthToProxyUrl
                            ? await window.ProxyAuth.addAuthToProxyUrl(PROXY_URL + encodeURIComponent(pageUrl))
                            : PROXY_URL + encodeURIComponent(pageUrl);

                        if (externalSignal?.aborted) return [];

                        const pageResponse = await fetch(proxiedPageUrl, {
                            headers: API_CONFIG.search.headers,
                            signal: pageGuard.signal,
                        });

                        if (!pageResponse.ok) return [];

                        const pageData = await pageResponse.json();
                        if (!pageData || !Array.isArray(pageData.list)) return [];

                        return pageData.list.map((item) => ({
                            ...item,
                            source_name: sourceConfig.apiName,
                            source_code: apiId,
                            api_url: sourceConfig.customApiUrl,
                        }));
                    } catch (error) {
                        if (!externalSignal?.aborted) {
                            console.warn(`API ${apiId} 第${page}页搜索失败:`, error);
                        }
                        return [];
                    } finally {
                        pageGuard.cleanup();
                    }
                })();

                additionalPagePromises.push(pagePromise);
            }

            const additionalResults = await Promise.all(additionalPagePromises);
            additionalResults.forEach((pageResults) => {
                if (pageResults.length > 0) {
                    results.push(...pageResults);
                }
            });
        }

        return results;
    } catch (error) {
        if (!externalSignal?.aborted) {
            console.warn(`API ${apiId} 搜索失败:`, error);
        }
        return [];
    } finally {
        requestGuard.cleanup();
    }
}
