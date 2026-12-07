/**
 * Loads compatible CMS/HTTP video sources parsed server-side from
 * Cloudflare Pages environment variable TVBOX_CONFIG_URLS.
 */
(function () {
    const ENDPOINT = '/api/tvbox-sources';
    let lastStatus = null;
    let loadingPromise = null;

    function updateTvboxStatusUi(status) {
        const container = document.getElementById('tvboxStatusSection');
        const textEl = document.getElementById('tvboxStatusText');
        const detailEl = document.getElementById('tvboxStatusDetail');
        if (!container || !textEl) return;

        if (!status || !status.configured) {
            container.classList.add('hidden');
            return;
        }

        container.classList.remove('hidden');
        const stats = status.stats || {};
        const compatible = Number(stats.compatibleCount || 0);
        const skippedJar = Number(stats.skippedJarCount || 0);
        const failedSubs = (status.subscriptions || []).filter((sub) => !sub.ok);

        const parts = [`已加载 ${compatible} 个 Web 兼容源`];
        if (skippedJar > 0) {
            parts.push(`跳过 ${skippedJar} 个仅限 Android 的 JAR 源`);
        }
        textEl.textContent = parts.join('，');

        if (detailEl) {
            if (failedSubs.length > 0) {
                const reasons = failedSubs
                    .map((sub) => `${sub.host}: ${sub.error || '加载失败'}`)
                    .join('；');
                detailEl.textContent = `部分订阅未解析：${reasons}`;
                detailEl.classList.remove('hidden');
            } else if (compatible === 0 && skippedJar > 0) {
                detailEl.textContent = '当前订阅内均为 Android JAR 爬虫源（type: 3），Cloudflare 网页端无法直接执行；可补充含苹果 CMS (type: 1) 的订阅地址。';
                detailEl.classList.remove('hidden');
            } else {
                detailEl.textContent = '';
                detailEl.classList.add('hidden');
            }
        }
    }

    async function loadTvboxSources({ forceRefresh = false, showFeedback = false } = {}) {
        if (loadingPromise && !forceRefresh) return loadingPromise;

        if (typeof window.isPasswordProtected === 'function'
            && window.isPasswordProtected()
            && typeof window.isPasswordVerified === 'function'
            && !window.isPasswordVerified()) {
            return null;
        }

        loadingPromise = (async () => {
            try {
                const url = forceRefresh ? `${ENDPOINT}?refresh=1` : ENDPOINT;
                const response = await fetch(url, {
                    method: 'GET',
                    credentials: 'same-origin',
                    cache: 'no-store',
                    headers: { Accept: 'application/json' },
                });
                if (!response.ok) return null;

                const data = await response.json().catch(() => null);
                if (!data || !data.success) return null;

                lastStatus = data;

                if (data.configured && data.sites && typeof data.sites === 'object') {
                    if (typeof window.extendAPISites === 'function') {
                        window.extendAPISites(data.sites);
                    }
                    if (typeof initAPICheckboxes === 'function') {
                        initAPICheckboxes();
                    }
                    if (typeof updateSelectedApiCount === 'function') {
                        updateSelectedApiCount();
                    }
                }

                updateTvboxStatusUi(data);

                if (showFeedback && typeof showToast === 'function') {
                    const count = Number(data.stats?.compatibleCount || 0);
                    const skipped = Number(data.stats?.skippedJarCount || 0);
                    const message = skipped > 0
                        ? `TVBox 订阅已刷新：${count} 个可用源（跳过 ${skipped} 个 JAR 源）`
                        : `TVBox 订阅已刷新：${count} 个可用源`;
                    showToast(message, count > 0 ? 'success' : 'info');
                }

                return data;
            } catch (error) {
                window.LibertyDebug?.warn?.('加载 TVBox 环境变量源失败:', error);
                return null;
            } finally {
                loadingPromise = null;
            }
        })();

        return loadingPromise;
    }

    window.LibertyTvbox = {
        load: loadTvboxSources,
        refresh: () => loadTvboxSources({ forceRefresh: true, showFeedback: true }),
        getStatus: () => lastStatus,
    };

    document.addEventListener('DOMContentLoaded', () => {
        loadTvboxSources();
    });

    document.addEventListener('passwordVerified', () => {
        loadTvboxSources();
    });
})();
