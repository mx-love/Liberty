window.LibertyDebug = window.LibertyDebug || {
    enabled() {
        try {
            return localStorage.getItem('LIBRETV_DEBUG') === '1'
                || new URLSearchParams(window.location.search).get('debug') === '1';
        } catch (error) {
            return window.location.search.includes('debug=1');
        }
    },
    log(...args) {
        if (this.enabled()) console.log(...args);
    },
    warn(...args) {
        if (this.enabled()) console.warn(...args);
    },
    trace(...args) {
        if (this.enabled()) console.trace(...args);
    },
};

function isDanmuDebugEnabled() {
    try {
        return localStorage.getItem('LIBRETV_DANMU_DEBUG') === '1'
            || localStorage.getItem('LIBRETV_DEBUG') === '1'
            || new URLSearchParams(window.location.search).get('danmuDebug') === '1'
            || new URLSearchParams(window.location.search).get('debug') === '1';
    } catch (error) {
        return window.location.search.includes('danmuDebug=1')
            || window.location.search.includes('debug=1');
    }
}

function danmuDebugLog(...args) {
    if (!isDanmuDebugEnabled()) return;
    const safeArgs = typeof window.LibertyDebug?.sanitize === 'function'
        ? args.map((item) => window.LibertyDebug.sanitize(item))
        : args;
    console.log(...safeArgs);
}

function danmuDebugWarn(...args) {
    if (!isDanmuDebugEnabled()) return;
    const safeArgs = typeof window.LibertyDebug?.sanitize === 'function'
        ? args.map((item) => window.LibertyDebug.sanitize(item))
        : args;
    console.warn(...safeArgs);
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escapeJsString(value) {
    return String(value ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/</g, '\\x3C')
        .replace(/>/g, '\\x3E');
}

function getSafeImageUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try {
        const url = new URL(raw, window.location.href);
        return /^(https?:|data:image\/)/i.test(url.protocol === 'data:' ? raw : url.protocol)
            ? (url.protocol === 'data:' ? raw : url.href)
            : '';
    } catch (error) {
        return '';
    }
}

function safeLocalStorageGet(key, fallback = '[]') {
    try {
        const storageUtils = window.LibertyUtils?.storage;
        if (storageUtils) {
            return storageUtils.readStorage(key, storageUtils.safeJsonParse(fallback, []));
        }
        return JSON.parse(localStorage.getItem(key) || fallback);
    } catch (e) {
        console.warn(`读取 localStorage[${key}] 失败:`, e);
        return JSON.parse(fallback);
    }
}
const selectedAPIs = safeLocalStorageGet('selectedAPIs');
const customAPIs = safeLocalStorageGet('customAPIs');

function getWatchRoomLaunchRole() {
    try {
        return sessionStorage.getItem('watchRoomId')
            ? (sessionStorage.getItem('watchRoomRole') || '')
            : '';
    } catch (error) {
        return '';
    }
}

function isWatchRoomLaunch() {
    return ['host', 'viewer'].includes(getWatchRoomLaunchRole());
}

function isWatchRoomViewerLaunch() {
    try {
        return Boolean(
            sessionStorage.getItem('watchRoomId') &&
            sessionStorage.getItem('watchRoomRole') === 'viewer'
        );
    } catch (error) {
        return false;
    }
}


// 网络请求重试机制
async function fetchWithRetry(url, options = {}, maxRetries = 3, timeout = 15000) {
    const baseDelay = 1000;

    for (let i = 0; i < maxRetries; i++) {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeout);

            const response = await fetch(url, {
                ...options,
                signal: controller.signal
            });

            clearTimeout(timeoutId);

            if (response.ok) {
				return response;
			}

			// 4xx 客户端错误，不重试
			if (response.status >= 400 && response.status < 500) {
				const clientError = new Error(`HTTP ${response.status}`);
				clientError.nonRetryable = true;
				throw clientError;
			}

			if (i < maxRetries - 1) {
				const delay = baseDelay * Math.pow(2, i);
				console.warn(`⚠️ HTTP ${response.status}, ${delay}ms后重试...`);
				await new Promise(r => setTimeout(r, delay));
			}
        } catch (error) {
            if (error?.nonRetryable) throw error;
            const isTimeout = error.name === 'AbortError';
			window.LibertyDebug.log(`${isTimeout ? '超时' : '网络错误'} (尝试 ${i + 1}/${maxRetries})`);

            if (i < maxRetries - 1) {
                const delay = baseDelay * Math.pow(2, i);
                await new Promise(r => setTimeout(r, delay));
            } else {
                throw error;
            }
        }
    }
    throw new Error('请求失败：超出重试次数');
}

// 错误上报函数
function reportError(category, message, details = {}) {
    const errorLog = {
        timestamp: Date.now(),
        category,
        message,
        details,
        userAgent: navigator.userAgent,
        url: window.location.href
    };

    console.error(`[${category}] ${message}`, details);
}

// 改进返回功能
function goBack(event) {
    // 防止默认链接行为
    if (event) event.preventDefault();

    // 1. 优先检查URL参数中的returnUrl
    const urlParams = new URLSearchParams(window.location.search);
    const returnUrl = urlParams.get('returnUrl');

    if (returnUrl) {
        // 如果URL中有returnUrl参数，优先使用
        window.location.href = decodeURIComponent(returnUrl);
        return;
    }

    // 2. 检查localStorage中保存的lastPageUrl
    const lastPageUrl = localStorage.getItem('lastPageUrl');
    if (lastPageUrl && lastPageUrl !== window.location.href) {
        window.location.href = lastPageUrl;
        return;
    }

    // 3. 检查是否是从搜索页面进入的播放器
    const referrer = document.referrer;

    // 检查 referrer 是否包含搜索参数
    if (referrer && (referrer.includes('/s=') || referrer.includes('?s='))) {
        // 如果是从搜索页面来的，返回到搜索页面
        window.location.href = referrer;
        return;
    }

    // 4. 如果是在iframe中打开的，尝试关闭iframe
    if (window.self !== window.top) {
        try {
            // 尝试调用父窗口的关闭播放器函数
            window.parent.closeVideoPlayer && window.parent.closeVideoPlayer();
            return;
        } catch (e) {
            console.error('调用父窗口closeVideoPlayer失败:', e);
        }
    }

    // 5. 无法确定上一页，则返回首页
    if (!referrer || referrer === '') {
        window.location.href = '/';
        return;
    }

    // 6. 以上都不满足，使用默认行为：返回上一页
    window.history.back();
}

// ===== 【增强】页面卸载时的完整清理 =====
function cleanupResources() {
    window.LibertyDebug.log('🧹 开始彻底清理资源...');
    invalidatePlayerLifecycle('page-cleanup');
    danmuReloadToken += 1;
    cancelDanmakuRequest('page-cleanup');

    // 🔥 修复：清理 saveHistoryTimer，防止切集后 5 秒写入错误集数记录
    if (typeof saveHistoryTimer !== 'undefined' && saveHistoryTimer) {
        clearTimeout(saveHistoryTimer);
        saveHistoryTimer = null;
    }

    // 使用 VideoPlayer 的统一销毁方法
    cleanupPlayerShortcuts();
    if (videoPlayer) {
        videoPlayer.destroy({ preserveLifecycle: true });
        videoPlayer = null;
    }

    // 清理旧的全局定时器（向后兼容）
    clearAllTimers();
    if (progressSaveInterval) {
        clearInterval(progressSaveInterval);
        progressSaveInterval = null;
    }
    // 清理全局变量
    art = null;
    if (window.LibertyPlayer) {
        window.LibertyPlayer.art = null;
    }
    currentHls = null;

    // 清理弹幕缓存
    currentDanmuCache = {
        key: '',
        episodeIndex: -1,
        danmuList: null,
        state: '',
        timestamp: 0
    };
    activeDanmuResolutionTransaction = null;
    activeDanmuReload = null;
    danmuTerminalResults.clear();
    danmuPreferredProviders.clear();

    currentDanmuAnimeId = null;
    currentDanmuSourceName = '';

    window.LibertyDebug.log('✅ 资源清理完成');
}

// 页面卸载时清理
window.addEventListener('beforeunload', cleanupResources);
window.addEventListener('pagehide', cleanupResources);

// 页面卸载时同时移除 visibilitychange 监听器，防止残留
window.addEventListener('beforeunload', () => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
});

// ===== 【修改】页面可见性管理 - 后台继续播放 =====
let pageWasHidden = false;

function onVisibilityChange() {
    if (document.hidden) {
        pageWasHidden = true;
        window.LibertyDebug.log('页面已隐藏');

        saveCurrentProgress();

        // ✅ 只隐藏弹幕，不清空数据
        applyDanmakuVisibility('visibilitychange-hidden');

    } else if (pageWasHidden) {
        window.LibertyDebug.log('页面恢复可见');

        // 🔥 立即重置标志，防止重复执行
        pageWasHidden = false;

        // 🔥 修复：更安全的幽灵视频检测
        const allVideos = document.querySelectorAll('video');
        if (allVideos.length > 1) {
            console.warn('⚠️ 检测到多个视频元素，开始安全清理...');

            // 找到 ArtPlayer 正在使用的视频元素
            const activeVideo = art?.video;

            if (!activeVideo) {
                console.warn('⚠️ 无法获取当前视频元素，跳过清理');
            } else {
                allVideos.forEach((video) => {
                    // 🔥 关键修复：检查 video 是否真的不同，且确实有父节点
                    if (video !== activeVideo && video.parentNode) {
                        try {
                            window.LibertyDebug.log('🧹 清理幽灵视频元素');
                            video.pause();
                            video.removeAttribute('src');
                            video.load();

                            // 🔥 延迟移除，避免同步移除导致问题
                            setTimeout(() => {
                                if (video.parentNode) {
                                    video.remove();
                                }
                            }, 100);
                        } catch (e) {
                            console.error('清理视频失败:', e);
                        }
                    }
                });
            }
        }

        // 🔥 恢复弹幕（使用缓存优先策略）
        if (videoPlayer) {
            videoPlayer.setTimer('restoreDanmu', () => {

            if (!art || !art.plugins.artplayerPluginDanmuku || !art.video) {
                return;
            }

            try {
                // 优先使用缓存的弹幕
                const cachedDanmu = currentDanmuCache.danmuList;

                const hasTerminalCache = Array.isArray(cachedDanmu)
                    && currentDanmuCache.episodeIndex === currentEpisodeIndex
                    && Date.now() - currentDanmuCache.timestamp < DANMU_CONFIG.cacheExpiration.danmuCache;

                if (hasTerminalCache) {
                    // ✅ 使用缓存，不重新 config 避免闪烁，按用户开关状态恢复显示
                    if (cachedDanmu.length > 0) {
                        applyDanmakuVisibility('visibility-restore-cache');
                    }
                    logDanmuVisibilityState('visibilitychange-restore-cache', {
                        loadedCount: cachedDanmu.length,
                        pluginApplied: cachedDanmu.length > 0,
                        terminalState: currentDanmuCache.state || ''
                    });

                    danmuDebugLog('弹幕已恢复');
                } else {
                    // 缓存失效，重新获取
                    getDanmukuForVideo(currentVideoTitle, currentEpisodeIndex)
                        .then(danmuku => {
                            if (danmuku && danmuku.length > 0) {
                                applyDanmakuRuntimeState({
                                    reason: 'visibility-restore-reload',
                                    danmuku,
                                    reload: true,
                                }).then((applied) => {
                                    if (!applied) return;

                                    logDanmuVisibilityState('visibilitychange-restore-reload', {
                                        loadedCount: danmuku.length,
                                        pluginApplied: true
                                    });

                                    danmuDebugLog('弹幕已恢复（重新加载）');
                                });
                            }
                        })
                        .catch(err => {
                            console.warn('恢复弹幕失败:', err);
                        });
                }
            } catch (e) {
                console.error('恢复弹幕失败:', e);
            }
        }, 500); // setTimeout
        }
    }
}
document.addEventListener('visibilitychange', onVisibilityChange);

// 页面加载时保存当前URL到localStorage，作为返回目标
window.addEventListener('load', function () {
    // 保存前一页面URL
    if (document.referrer && document.referrer !== window.location.href) {
        localStorage.setItem('lastPageUrl', document.referrer);
    }

    // 提取当前URL中的重要参数，以便在需要时能够恢复当前页面
    const urlParams = new URLSearchParams(window.location.search);
    const videoId = urlParams.get('id');
    const sourceCode = urlParams.get('source');

    if (videoId && sourceCode) {
        // 保存当前播放状态，以便其他页面可以返回
        localStorage.setItem('currentPlayingId', videoId);
        localStorage.setItem('currentPlayingSource', sourceCode);
    }
});


// =================================
// ============== PLAYER ==========
// =================================
// 全局变量
let currentVideoTitle = '';
let currentEpisodeIndex = 0;
let art = null; // 用于 ArtPlayer 实例
let _longPressHandlers = null;
let _mobileTouchInputHandlers = null;
let _mobileLongPressTriggered = false;
let _danmakuPanelHandlers = null;
let _mobileOrientationFullscreenCleanup = null;
let currentHls = null; // 跟踪当前HLS实例
let currentEpisodes = [];
// 保留采集站提供的原始剧集名称；currentEpisodes 继续保持旧播放器使用的 URL/对象列表。
let currentEpisodeEntries = [];
let episodesReversed = false;
let autoplayEnabled = true; // 默认开启自动连播
let videoHasEnded = false; // 跟踪视频是否已经自然结束
let shortcutHintTimeout = null; // 用于控制快捷键提示显示时间
let adFilteringEnabled = true; // 默认开启广告过滤
let progressSaveInterval = null; // 定期保存进度的计时器
let currentVideoUrl = ''; // 记录当前实际的视频URL
let isApplyingWatchRoomEpisodeSnapshot = false;
let pendingWatchRoomEpisodeChangeId = '';
const isWebkit = (typeof window.webkitConvertPointFromNodeToPage === 'function')
// ===== 【新增】移动端设备检测 =====
const isMobileDevice = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
const isIOSDevice = /iPhone|iPad|iPod/i.test(navigator.userAgent);
const isAndroidDevice = /Android/i.test(navigator.userAgent);
// ===== 【结束】移动端设备检测 =====

let playerViewportRefreshBound = false;
let playerViewportRefreshTimer = null;
let danmakuLayoutRefreshTimer = null;
const FULLSCREEN_DEBUG_STORAGE_KEY = 'LIBRETV_FULLSCREEN_DEBUG';
const HIT_DEBUG_STORAGE_KEY = 'LIBRETV_HIT_DEBUG';

function getDocumentFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function logFullscreenDebug(reason, error = null) {
    try {
        if (localStorage.getItem(FULLSCREEN_DEBUG_STORAGE_KEY) !== '1') return;
    } catch (_) {
        return;
    }

    const player = art?.template?.$player || null;
    const describeNode = (node) => {
        if (!node) return null;
        if (typeof node.className === 'string' && node.className.trim()) {
            return node.className;
        }
        return node.tagName || null;
    };
    console.debug('[LibreTV fullscreen]', {
        reason,
        artFullscreen: Boolean(art?.fullscreen),
        artFullscreenWeb: Boolean(art?.fullscreenWeb),
        documentFullscreenElement: describeNode(getDocumentFullscreenElement()),
        playerClass: typeof player?.className === 'string' ? player.className : null,
        playerParent: describeNode(player?.parentElement || null),
        requestError: error ? {
            name: error.name || null,
            message: error.message || String(error),
        } : null,
    });
}

function isHitDebugEnabled() {
    try {
        return localStorage.getItem(HIT_DEBUG_STORAGE_KEY) === '1';
    } catch (_) {
        return false;
    }
}

function getNodeHitDebugSummary(node) {
    if (!(node instanceof Element)) return null;

    const computedStyle = window.getComputedStyle(node);
    return {
        tagName: node.tagName || null,
        className: typeof node.className === 'string' ? node.className : null,
        id: node.id || null,
        pointerEvents: computedStyle.pointerEvents || null,
        zIndex: computedStyle.zIndex || null,
        cursor: computedStyle.cursor || null,
    };
}

function applyInlineVideoAttributes(video) {
    if (!video) return;

    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('x5-playsinline', '');
    video.setAttribute('x5-video-player-type', 'h5');
    video.playsInline = true;
}

function refreshPlayerViewport(reason = 'resize') {
    clearTimeout(playerViewportRefreshTimer);
    playerViewportRefreshTimer = setTimeout(() => {
        requestAnimationFrame(() => {
            try {
                let didResize = false;
                applyInlineVideoAttributes(art?.video);
                if (isMobileDevice && art && 'mini' in art) {
                    art.mini = false;
                }
                if (art && typeof art.resize === 'function') {
                    art.resize();
                    didResize = true;
                }
                logDanmakuRuntimeDebug(reason, {
                    calledHelper: 'refreshPlayerViewport',
                    didResize,
                    eventType: 'viewport',
                });
                scheduleDanmakuLayoutRefresh(reason);
            } catch (error) {
                console.warn('播放器尺寸刷新失败:', reason, error);
                logDanmakuRuntimeDebug(reason, {
                    calledHelper: 'refreshPlayerViewport',
                    failed: true,
                    error: error?.message || String(error),
                });
            }
        });
    }, 120);
}

function bindPlayerViewportRefresh() {
    if (playerViewportRefreshBound) return;
    playerViewportRefreshBound = true;

    window.addEventListener('resize', () => refreshPlayerViewport('resize'));
    window.addEventListener('orientationchange', () => refreshPlayerViewport('orientationchange'));
    document.addEventListener('fullscreenchange', () => {
        logFullscreenDebug('document-fullscreenchange');
        refreshPlayerViewport('fullscreenchange');
    });
    document.addEventListener('webkitfullscreenchange', () => {
        logFullscreenDebug('document-fullscreenchange');
        refreshPlayerViewport('webkitfullscreenchange');
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            refreshPlayerViewport('visibilitychange');
        }
    });
    window.addEventListener('pageshow', () => refreshPlayerViewport('pageshow'));
}

function cleanupDanmakuPanels(expectedArt = null) {
    if (!_danmakuPanelHandlers) return;
    if (expectedArt && _danmakuPanelHandlers.art !== expectedArt) return;

    _danmakuPanelHandlers.documentEvents.forEach(({ type, listener, options }) => {
        document.removeEventListener(type, listener, options);
    });

    _danmakuPanelHandlers.roots.forEach(({ root, listener }) => {
        root.classList.remove('libretv-panel-open', 'libretv-touch-panel-open');
        root.removeEventListener('click', listener);
    });

    _danmakuPanelHandlers.valueListeners?.forEach(({ node, listener }) => {
        node.removeEventListener('click', listener);
    });

    if (_danmakuPanelHandlers.hitDebugListener) {
        _danmakuPanelHandlers.playerRoot?.removeEventListener('mousemove', _danmakuPanelHandlers.hitDebugListener);
    }

    _danmakuPanelHandlers = null;
}

function setupDanmakuPanels() {
    if (!art?.template?.$player) return;

    cleanupDanmakuPanels();

    const playerRoot = art.template.$player;
    const panelOpenClass = 'libretv-panel-open';
    const panelRoots = [
        {
            root: playerRoot.querySelector('.artplayer-plugin-danmuku .apd-config'),
            panelSelector: '.apd-config-panel',
        },
        {
            root: playerRoot.querySelector('.artplayer-plugin-danmuku .apd-style'),
            panelSelector: '.apd-style-panel',
        },
    ].filter(({ root }) => Boolean(root));

    if (!panelRoots.length) return;

    const artInstance = art;
    const isWithin = (target, node) => Boolean(
        target &&
        node &&
        (target === node || (typeof node.contains === 'function' && node.contains(target)))
    );

    const closeAllPanels = (exceptRoot = null) => {
        panelRoots.forEach(({ root }) => {
            if (root !== exceptRoot) {
                root.classList.remove(panelOpenClass, 'libretv-touch-panel-open');
            }
        });
    };

    const outsidePointerHandler = (event) => {
        if (art !== artInstance || artInstance.isDestroy) return;

        const target = event.target;
        const isInsideAnyPanelRoot = panelRoots.some(({ root }) => isWithin(target, root));
        if (!isInsideAnyPanelRoot) {
            closeAllPanels();
        }
    };

    const documentEvents = [];
    const valueListeners = [];
    let hitDebugListener = null;
    const outsideEventTypes = window.PointerEvent ? ['pointerdown'] : ['touchstart', 'mousedown'];
    outsideEventTypes.forEach((type) => {
        document.addEventListener(type, outsidePointerHandler, true);
        documentEvents.push({ type, listener: outsidePointerHandler, options: true });
    });

    panelRoots.forEach((entry) => {
        const { root, panelSelector } = entry;
        const rootClickHandler = (event) => {
            if (art !== artInstance || artInstance.isDestroy) return;
            if (typeof event.target?.closest === 'function' && event.target.closest(panelSelector)) return;

            event.preventDefault();
            event.stopPropagation();

            const willOpen = !root.classList.contains(panelOpenClass);
            closeAllPanels(willOpen ? root : null);
            root.classList.toggle(panelOpenClass, willOpen);
        };

        root.addEventListener('click', rootClickHandler);
        entry.listener = rootClickHandler;
    });

    const forwardSliderClickFromValue = (valueNode, sliderNode, event) => {
        if (!valueNode || !sliderNode) return;

        const valueRect = valueNode.getBoundingClientRect();
        const sliderRect = sliderNode.getBoundingClientRect();
        if (!valueRect.width || !sliderRect.width) return;

        const relativeX = Math.min(Math.max((event.clientX - valueRect.left) / valueRect.width, 0), 1);
        const relativeY = valueRect.height
            ? Math.min(Math.max((event.clientY - valueRect.top) / valueRect.height, 0), 1)
            : 0.5;

        sliderNode.dispatchEvent(new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            view: window,
            button: 0,
            clientX: sliderRect.left + (sliderRect.width * relativeX),
            clientY: sliderRect.top + (sliderRect.height * relativeY),
        }));
    };

    [
        ['.apd-config-opacity .apd-value', '.apd-config-opacity .apd-slider'],
        ['.apd-config-margin .apd-value', '.apd-config-margin .apd-slider'],
    ].forEach(([valueSelector, sliderSelector]) => {
        const valueNode = playerRoot.querySelector(`.artplayer-plugin-danmuku ${valueSelector}`);
        const sliderNode = playerRoot.querySelector(`.artplayer-plugin-danmuku ${sliderSelector}`);
        if (!valueNode || !sliderNode) return;

        const valueClickHandler = (event) => {
            if (art !== artInstance || artInstance.isDestroy) return;
            forwardSliderClickFromValue(valueNode, sliderNode, event);
        };

        valueNode.addEventListener('click', valueClickHandler);
        valueListeners.push({ node: valueNode, listener: valueClickHandler });
    });

    if (isHitDebugEnabled()) {
        let lastHitDebugSignature = '';
        let lastHitDebugTime = 0;

        hitDebugListener = (event) => {
            if (art !== artInstance || artInstance.isDestroy) return;

            const openPanels = panelRoots
                .map(({ root, panelSelector }) => ({
                    root,
                    panel: root.querySelector(panelSelector),
                }))
                .filter(({ root, panel }) => panel && (
                    root.classList.contains(panelOpenClass) ||
                    root.classList.contains('libretv-touch-panel-open')
                ));

            if (!openPanels.length) return;

            const { clientX: x, clientY: y } = event;
            const playerRect = playerRoot.getBoundingClientRect();
            const isInsidePlayer =
                x >= playerRect.left &&
                x <= playerRect.right &&
                y >= playerRect.top &&
                y <= playerRect.bottom;
            if (!isInsidePlayer) return;

            const activePanel = openPanels[0].panel;
            const panelRect = activePanel.getBoundingClientRect();
            const rightProbeStart = panelRect.left + (panelRect.width * 0.55);
            const rightProbeEnd = panelRect.right + Math.min(48, panelRect.width * 0.15);
            const isNearPanelRightZone =
                y >= panelRect.top &&
                y <= panelRect.bottom &&
                x >= rightProbeStart &&
                x <= rightProbeEnd;
            if (!isNearPanelRightZone) return;

            const topElement = document.elementFromPoint(x, y);
            const hitElements = document.elementsFromPoint(x, y).slice(0, 6);
            const hitSelectors = [
                '.apd-config-panel',
                '.apd-style-panel',
                '.art-controls-center',
                '.art-controls',
                '.art-bottom',
                '.art-mask',
                '.art-state',
                'video.art-video',
            ];
            const isHitWithinSelector = (selector) => hitElements.some((node) => (
                node instanceof Element &&
                typeof node.closest === 'function' &&
                Boolean(node.closest(selector))
            ));
            const topSummary = getNodeHitDebugSummary(topElement);
            const hitStack = hitElements.map((node) => getNodeHitDebugSummary(node));
            const signature = JSON.stringify({
                top: topSummary,
                hitStack: hitStack.map((item) => item ? [item.tagName, item.className, item.id] : null),
                fullscreen: Boolean(artInstance.fullscreen),
                fullscreenWeb: Boolean(artInstance.fullscreenWeb),
            });
            const now = Date.now();
            if (signature === lastHitDebugSignature && now - lastHitDebugTime < 150) {
                return;
            }

            lastHitDebugSignature = signature;
            lastHitDebugTime = now;

            const payload = {
                reason: 'panel-right-hit-test',
                x,
                y,
                fullscreen: Boolean(artInstance.fullscreen),
                fullscreenWeb: Boolean(artInstance.fullscreenWeb),
                panelOpen: true,
                panelClassName: typeof activePanel.className === 'string' ? activePanel.className : null,
                topElement: topSummary,
                hitStack,
                hitAreas: Object.fromEntries(
                    hitSelectors.map((selector) => [selector, isHitWithinSelector(selector)])
                ),
            };

            window.__LIBRETV_HIT_DEBUG_LAST__ = payload;
            console.debug('[LibreTV hit-debug]', payload);
        };

        playerRoot.addEventListener('mousemove', hitDebugListener);
    }

    _danmakuPanelHandlers = {
        art: artInstance,
        playerRoot,
        documentEvents,
        roots: panelRoots,
        valueListeners,
        hitDebugListener,
    };

    artInstance.on('destroy', () => {
        cleanupDanmakuPanels(artInstance);
    });
}

function cleanupMobileOrientationFullscreen() {
    if (typeof _mobileOrientationFullscreenCleanup === 'function') {
        _mobileOrientationFullscreenCleanup();
    }
    _mobileOrientationFullscreenCleanup = null;
}

let saveProgressTimer = null; // 用于防抖保存进度

// ===== 【新增】统一的定时器管理 =====
const timers = {
    progressSave: null,
    shortcutHint: null,
    saveProgress: null,
    autoCleanup: null
};

function clearAllTimers() {
    Object.keys(timers).forEach(key => {
        if (timers[key]) {
            clearTimeout(timers[key]);
            clearInterval(timers[key]);
            timers[key] = null;
        }
    });
}
// ===== 【结束】统一的定时器管理 =====

// 弹幕配置
const DEFAULT_DANMU_CONFIG = {
    baseUrl: '/danmu',
    enabled: true,
    maxDurationDiffRatio: 0.08,
    cacheExpiration: {
        danmuCache: 20 * 60 * 1000
    },
    adaptive: {
        enableDurationScale: true,
        offsetSeconds: 0
    }
};

const DANMU_CONFIG = {
    ...DEFAULT_DANMU_CONFIG,
    ...(window.DANMU_CONFIG || {}),
    cacheExpiration: {
        ...DEFAULT_DANMU_CONFIG.cacheExpiration,
        ...((window.DANMU_CONFIG || {}).cacheExpiration || {})
    },
    adaptive: {
        ...DEFAULT_DANMU_CONFIG.adaptive,
        ...((window.DANMU_CONFIG || {}).adaptive || {})
    }
};

const MAX_DANMAKU = isMobileDevice ? 2400 : 4500;
const MAX_DANMAKU_PER_SECOND = isMobileDevice ? 4 : 6;

function limitDanmakuList(list = []) {
    if (!Array.isArray(list) || list.length === 0) return [];

    // 1) 按秒限流：防止热门剧/综艺高能片段瞬间弹幕洪峰撑爆轨道、引起渲染掉帧
    const secondCounts = new Map();
    const bucketed = [];
    for (let i = 0; i < list.length; i += 1) {
        const item = list[i];
        const sec = Number.isFinite(Number(item?.time)) ? Math.floor(Number(item.time)) : 0;
        const count = secondCounts.get(sec) || 0;
        if (count >= MAX_DANMAKU_PER_SECOND) continue;
        secondCounts.set(sec, count + 1);
        bucketed.push(item);
    }

    if (bucketed.length <= MAX_DANMAKU) {
        return bucketed;
    }

    // 2) 全片时间轴均匀抽样：避免简单 slice(0, N) 导致只保留片头、中后段完全无弹幕
    const sampled = [];
    const step = bucketed.length / MAX_DANMAKU;
    for (let i = 0; i < MAX_DANMAKU; i += 1) {
        sampled.push(bucketed[Math.floor(i * step)]);
    }
    return sampled;
}

function getDanmuBaseUrl() {
    return (DANMU_CONFIG.baseUrl || '').replace(/\/+$/, '');
}

function isDanmuServiceEnabled() {
    return !!(DANMU_CONFIG.enabled && getDanmuBaseUrl());
}

async function addDanmuAuth(url) {
    try {
        const fullUrl = new URL(url, window.location.origin);

        if (
            fullUrl.origin === window.location.origin &&
            fullUrl.pathname.startsWith('/proxy/') &&
            window.ProxyAuth &&
            typeof window.ProxyAuth.addAuthToProxyUrl === 'function'
        ) {
            return await window.ProxyAuth.addAuthToProxyUrl(url);
        }

        return fullUrl.toString();
    } catch (e) {
        console.warn('添加弹幕鉴权失败:', e);
        return url;
    }
}

function getCurrentVideoDuration() {
    const duration = art?.video?.duration || art?.duration || 0;
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
}

function getCurrentEpisodeName(index) {
    const structured = Array.isArray(currentEpisodeEntries) ? currentEpisodeEntries[index] : null;
    if (structured && typeof structured === 'object') {
        return structured.name || structured.title || structured.rawEpisodeName || '';
    }
    const raw = Array.isArray(currentEpisodes) ? currentEpisodes[index] : '';
    if (!raw) return '';
    if (typeof raw === 'object') return raw.name || '';
    const text = String(raw);
    if (text.includes('$')) return text.split('$')[0];
    return text;
}

function getPlayerEpisodeUrlValue(episode) {
    const helper = window.LibertyUtils?.media?.getEpisodeUrl;
    if (helper) return helper(episode);
    if (!episode) return '';
    if (typeof episode === 'string') return episode;
    return episode.url || '';
}

// 弹幕缓存：当前渲染快照；同页面内的有界终态缓存由 danmuTerminalResults 保存。
let currentDanmuCache = {
    key: '',
    episodeIndex: -1,
    danmuList: null,
    state: '',
    timestamp: 0
};
let _danmuFetchController = null;
let danmuReloadToken = 0;
let activeDanmuResolutionTransaction = null;
let activeDanmuReload = null;
const danmuTerminalResults = new Map();
const danmuPreferredProviders = new Map();
const DANMU_TERMINAL_CACHE_LIMIT = 24;
const DANMU_TRANSIENT_CACHE_MS = 5000;
const DANMU_TRANSIENT_STATES = new Set([
    'rate-limited',
    'network-error',
    'timeout',
    'server-error',
    'invalid-response',
]);
const danmuTransactionMetrics = {
    automaticStarted: 0,
    joined: 0,
    cacheHits: 0,
};
let lastDanmuMatchInfo = null;
let lastDanmuFetchStats = null;

// ✅ 恢复弹幕源追踪
let currentDanmuAnimeId = null;
let currentDanmuSourceName = '';
let currentSessionDanmuSource = null;

function getCurrentVideoYearValue() {
    try {
        return new URLSearchParams(window.location.search).get('year')
            || getDanmuPlaybackSession().year
            || localStorage.getItem('currentVideoYear')
            || '';
    } catch (error) {
        return '';
    }
}

function getVideoIdentity(title = currentVideoTitle) {
    const params = new URLSearchParams(window.location.search);
    const session = getDanmuPlaybackSession();
    const year = params.get('year') || session.year || '';
    const sourceCode =
        params.get('source') ||
        params.get('source_code') ||
        localStorage.getItem('currentSourceCode') ||
        localStorage.getItem('currentPlayingSource') ||
        '';
    const vodId =
        params.get('id') ||
        params.get('vod_id') ||
        localStorage.getItem('currentVideoId') ||
        '';
    const episodeCount = Array.isArray(currentEpisodes) ? currentEpisodes.length : 0;
    const context = createProductionDanmakuContext(title, currentEpisodeIndex);

    return {
        title: title || currentVideoTitle || '',
        year: String(year || ''),
        sourceCode: String(sourceCode || ''),
        vodId: String(vodId || ''),
        episodeCount,
        canonicalTitle: context?.media?.canonicalTitle || '',
        canonicalMediaId: context?.media?.mediaId || '',
        identityState: context?.media?.identityState || 'uncertain',
    };
}

function updateLastDanmuMatchInfo(info = {}) {
    const context = createProductionDanmakuContext(currentVideoTitle, currentEpisodeIndex);
    const { currentVideoUrl: _discardedVideoUrl, ...previousSafeInfo } = lastDanmuMatchInfo || {};
    lastDanmuMatchInfo = {
        ...previousSafeInfo,
        videoTitle: currentVideoTitle,
        year: getCurrentVideoYearValue(),
        episodeIndex: currentEpisodeIndex,
        episodeNumber: context?.episode?.episodeNumber ?? null,
        totalEpisodes: Array.isArray(currentEpisodes) ? currentEpisodes.length : 0,
        currentEpisodeName: getCurrentEpisodeName(currentEpisodeIndex),
        videoIdentity: getVideoIdentity(),
        persistentBindingEnabled: false,
        updatedAt: Date.now(),
        ...info
    };
    return lastDanmuMatchInfo;
}

function buildDanmuEpisodeSummary(reason, overrides = {}) {
    const info = lastDanmuMatchInfo || {};
    const stats = lastDanmuFetchStats || {};
    const episodeIndex = typeof overrides.episodeIndex === 'number'
        ? overrides.episodeIndex
        : currentEpisodeIndex;

    return {
        reason,
        videoTitle: currentVideoTitle,
        videoYear: getCurrentVideoYearValue(),
        episodeIndex,
        episodeNumber: info.episodeNumber ?? null,
        totalEpisodes: Array.isArray(currentEpisodes) ? currentEpisodes.length : 0,
        episodeName: getCurrentEpisodeName(episodeIndex),
        currentVideoUrl,
        matchQuery: info.matchQuery || '',
        matchMode: info.matchMode || 'none',
        animeId: info.animeId || currentDanmuAnimeId || '',
        animeTitle: info.animeTitle || '',
        episodeId: info.episodeId || stats.episodeId || '',
        episodeTitle: info.episodeTitle || '',
        sourceName: info.sourceName || currentDanmuSourceName || '',
        selectedBy: info.selectedBy || currentSessionDanmuSource?.selectedBy || '',
        mappingState: info.mappingState || '',
        coreState: info.coreState || '',
        autoApplied: Boolean(info.autoApplied),
        fallbackUsed: Boolean(info.fallbackUsed),
        manualSourceUsed: Boolean(info.manualSourceUsed),
        sessionSourceUsed: Boolean(info.sessionSourceUsed),
        candidateCount: Number.isFinite(info.candidateCount) ? info.candidateCount : 0,
        currentYear: info.currentYear || getCurrentVideoYearValue() || '',
        candidateYear: info.candidateYear || '',
        yearConflict: Boolean(info.yearConflict),
        coreTitle: info.coreTitle || '',
        candidateCoreTitle: info.candidateCoreTitle || '',
        titleScore: Number.isFinite(info.titleScore) ? info.titleScore : 0,
        rejectReason: info.rejectReason || '',
        rejectReasons: info.rejectReasons || [],
        hardRejected: Boolean(info.hardRejected),
        verifiedScore: Number.isFinite(info.verifiedScore) ? info.verifiedScore : 0,
        validCandidateCount: Number.isFinite(info.validCandidateCount) ? info.validCandidateCount : 0,
        rateLimited: Boolean(info.rateLimited || stats.rateLimited),
        selectedCandidateReason: info.selectedCandidateReason || '',
        commentCount: Number.isFinite(info.commentCount) ? info.commentCount : 0,
        rawCount: Number.isFinite(stats.rawCount) ? stats.rawCount : 0,
        validCount: Number.isFinite(stats.validCount) ? stats.validCount : 0,
        convertedCount: Number.isFinite(stats.convertedCount) ? stats.convertedCount : 0,
        loadedCount: Number.isFinite(overrides.loadedCount)
            ? overrides.loadedCount
            : (Number.isFinite(info.loadedCount) ? info.loadedCount : (Number.isFinite(stats.loadedCount) ? stats.loadedCount : 0)),
        pluginApplied: Boolean(overrides.pluginApplied),
        failReason: overrides.failReason || info.failReason || stats.failReason || '',
        ...overrides
    };
}

function logDanmuEpisodeSummary(reason, overrides = {}) {
    const summary = buildDanmuEpisodeSummary(reason, overrides);
    danmuDebugLog('[DanmuDebug] danmaku episode summary', summary);
    return summary;
}

window.debugDanmuState = function () {
    const context = createProductionDanmakuContext(currentVideoTitle, currentEpisodeIndex);
    return {
        playerGeneration: playerLifecycle?.generation ?? 0,
        currentVideoTitle,
        currentVideoYear: getCurrentVideoYearValue(),
        sourceCode: context?.sourceEpisode?.sourceKey || '',
        vodId: context?.sourceEpisode?.vodId || '',
        canonicalMediaId: context?.media?.mediaId || '',
        canonicalEpisodeId: context?.episode?.canonicalEpisodeId || '',
        mediaType: context?.media?.mediaType || 'unknown',
        season: context?.episode?.seasonNumber ?? context?.media?.season ?? null,
        currentEpisodeIndex,
        episodeNumber: context?.episode?.episodeNumber ?? null,
        totalEpisodes: Array.isArray(currentEpisodes) ? currentEpisodes.length : 0,
        currentEpisodeName: getCurrentEpisodeName(currentEpisodeIndex),
        currentVideoUrl: window.LibertyDebug?.sanitize?.(currentVideoUrl) || '',
        videoIdentity: getVideoIdentity(),
        currentSessionDanmuSource,
        currentDanmuAnimeId,
        currentDanmuSourceName,
        danmuCached: Boolean(currentDanmuCache?.danmuList),
        currentDanmuCacheEpisode: currentDanmuCache?.episodeIndex,
        currentDanmuCacheCount: Array.isArray(currentDanmuCache?.danmuList) ? currentDanmuCache.danmuList.length : 0,
        currentDanmuCacheState: currentDanmuCache?.state || '',
        bindingScope: currentDanmuCache?.binding?.scope || '',
        cacheStatus: currentDanmuCache?.key ? 'hit-or-terminal' : 'miss',
        danmuTransactionMetrics: { ...danmuTransactionMetrics },
        lastDanmuMatchInfo,
        lastDanmuFetchStats,
        persistentBindingEnabled: false,
        artReady: Boolean(window.LibertyPlayer?.art),
        hasDanmukuPlugin: Boolean(window.LibertyPlayer?.art?.plugins?.artplayerPluginDanmuku),
        danmakuVisible: danmuDisplayConfig.visible !== false,
    };
};

// ✅ 弹幕显示配置（跨集持久化，不随切集重置）
const DEFAULT_DANMU_DISPLAY_AREA = 'quarter';
const DANMU_DISPLAY_AREA_OPTIONS = [
    { value: 'quarter', label: '1/4', desktopBottom: '75%', mobileBottom: '80%' },
    { value: 'half', label: '半屏', bottom: '50%' },
    { value: 'threeQuarter', label: '3/4', bottom: '25%' },
    { value: 'full', label: '满屏', bottom: '0%' },
];

let danmuDisplayConfig = {
    speed: 5,
    opacity: 1,
    fontSize: null, // null = 使用默认值
    color: '#FFFFFF',
    mode: 0,
    displayArea: DEFAULT_DANMU_DISPLAY_AREA,
    visible: true,
};

// 从 localStorage 恢复弹幕配置
(function restoreDanmuConfig() {
    try {
        const saved = localStorage.getItem('danmuDisplayConfig');
        if (saved) {
            const parsed = JSON.parse(saved);
            danmuDisplayConfig = { ...danmuDisplayConfig, ...parsed };
        }
    } catch (e) {}
    danmuDisplayConfig.displayArea = normalizeDanmuDisplayArea(danmuDisplayConfig.displayArea);
    danmuDisplayConfig.visible = danmuDisplayConfig.visible !== false;
})();

// 保存弹幕配置到 localStorage
function saveDanmuConfig(config) {
    try {
        const hasChange = Object.keys(config).some(
            key => danmuDisplayConfig[key] !== config[key]
        );
        if (!hasChange) return;
        danmuDisplayConfig = { ...danmuDisplayConfig, ...config };
        localStorage.setItem('danmuDisplayConfig', JSON.stringify(danmuDisplayConfig));
    } catch (e) {}
}

function getDanmukuPlugin() {
    return art?.plugins?.artplayerPluginDanmuku || null;
}

function getDanmuDefaultFontSize() {
    return isMobileDevice ? (window.innerWidth < 375 ? 18 : 20) : 25;
}

function isDanmuUserVisibleEnabled() {
    return danmuDisplayConfig.visible !== false;
}

function normalizeDanmuDisplayArea(value) {
    return DANMU_DISPLAY_AREA_OPTIONS.some(option => option.value === value)
        ? value
        : DEFAULT_DANMU_DISPLAY_AREA;
}

function getDanmuDisplayAreaOption(value = danmuDisplayConfig.displayArea) {
    const normalizedValue = normalizeDanmuDisplayArea(value);
    return DANMU_DISPLAY_AREA_OPTIONS.find(option => option.value === normalizedValue) || DANMU_DISPLAY_AREA_OPTIONS[0];
}

function getDanmuDisplayAreaSteps() {
    return DANMU_DISPLAY_AREA_OPTIONS.map(option => ({
        name: option.label,
        value: getDanmuTrackMargin(option.value)
    }));
}

function getDanmuTrackMargin(displayArea = danmuDisplayConfig.displayArea) {
    const option = getDanmuDisplayAreaOption(displayArea);
    const topMargin = isMobileDevice ? 5 : 10;
    const bottomMargin = isMobileDevice
        ? (option.mobileBottom || option.bottom || '0%')
        : (option.desktopBottom || option.bottom || '0%');

    return [topMargin, bottomMargin];
}

function getDanmuDisplayAreaByMargin(margin) {
    if (!Array.isArray(margin) || margin.length < 2) return null;

    return DANMU_DISPLAY_AREA_OPTIONS.find(option => {
        const expectedMargin = getDanmuTrackMargin(option.value);
        return expectedMargin[0] === margin[0] && expectedMargin[1] === margin[1];
    })?.value || null;
}

function getDanmakuRuntimeConfig(overrides = {}) {
    return {
        speed: danmuDisplayConfig.speed,
        opacity: danmuDisplayConfig.opacity,
        fontSize: danmuDisplayConfig.fontSize || getDanmuDefaultFontSize(),
        color: danmuDisplayConfig.color,
        mode: danmuDisplayConfig.mode,
        margin: getDanmuTrackMargin(),
        visible: isDanmuUserVisibleEnabled(),
        synchronousPlayback: true,
        ...overrides,
    };
}

function getDanmakuLayoutState() {
    const player = art?.template?.$player;
    return {
        width: player?.clientWidth || 0,
        height: player?.clientHeight || 0,
        displayArea: danmuDisplayConfig.displayArea,
    };
}

let lastDanmakuLayoutState = null;

function markDanmakuLayoutState() {
    lastDanmakuLayoutState = getDanmakuLayoutState();
}

async function applyDanmakuRuntimeState({
    reason = 'runtime',
    danmuku,
    reload = false,
    relayout = false,
    syncVisibility = true,
} = {}) {
    const danmukuPlugin = getDanmukuPlugin();
    if (!danmukuPlugin) return false;

    try {
        let didConfig = false;
        let didLoad = false;
        let didReset = false;

        if (typeof danmukuPlugin.config === 'function') {
            danmukuPlugin.config(getDanmakuRuntimeConfig(
                danmuku !== undefined ? { danmuku } : {}
            ));
            didConfig = true;
        }

        if (reload && typeof danmukuPlugin.load === 'function') {
            await danmukuPlugin.load();
            didLoad = true;
        } else if ((reload || relayout) && typeof danmukuPlugin.reset === 'function') {
            danmukuPlugin.reset();
            didReset = true;
        }

        if (reload || relayout) {
            markDanmakuLayoutState();
        }

        if (syncVisibility) {
            applyDanmakuVisibility(`${reason}:after-runtime-refresh`);
        }
        logDanmakuRuntimeDebug(reason, {
            calledHelper: 'applyDanmakuRuntimeState',
            didConfig,
            didLoad,
            didReset,
            eventType: reload ? 'reload' : (relayout ? 'relayout' : 'config'),
        });
        return true;
    } catch (error) {
        console.warn('弹幕运行时刷新失败:', reason, error);
        logDanmakuRuntimeDebug(reason, {
            calledHelper: 'applyDanmakuRuntimeState',
            failed: true,
            error: error?.message || String(error),
        });
        return false;
    }
}

async function refreshDanmakuRuntimeLayout(reason = 'layout', options = {}) {
    const currentLayoutState = getDanmakuLayoutState();
    const isViewportRefresh = reason.startsWith('viewport-');
    const shouldRelayout = Boolean(options.force) ||
        !lastDanmakuLayoutState ||
        currentLayoutState.height !== lastDanmakuLayoutState.height ||
        currentLayoutState.displayArea !== lastDanmakuLayoutState.displayArea;

    if (!shouldRelayout) {
        logDanmakuRuntimeDebug(reason, {
            calledHelper: 'refreshDanmakuRuntimeLayout',
            didReset: false,
            skipped: true,
            eventType: 'layout-check',
        });
        return false;
    }

    if (isViewportRefresh && !options.force) {
        markDanmakuLayoutState();
        applyDanmakuVisibility(`${reason}:after-layout-sync`);
        logDanmakuRuntimeDebug(reason, {
            calledHelper: 'refreshDanmakuRuntimeLayout',
            didConfig: false,
            didLoad: false,
            didReset: false,
            eventType: 'viewport-sync',
        });
        return true;
    }

    return applyDanmakuRuntimeState({
        reason,
        relayout: true,
        syncVisibility: true,
    });
}

function shouldRefreshDanmakuLayoutOnViewportChange(reason) {
    return [
        'resize',
        'orientationchange',
        'fullscreenchange',
        'webkitfullscreenchange',
        'fullscreen',
        'fullscreenWeb'
    ].includes(reason);
}

function queueDanmakuLayoutRefresh(reason = 'display-area', delay = 0, options = {}) {
    clearTimeout(danmakuLayoutRefreshTimer);
    danmakuLayoutRefreshTimer = setTimeout(() => {
        refreshDanmakuRuntimeLayout(reason, options);
    }, delay);
}

function scheduleDanmakuLayoutRefresh(reason = 'resize') {
    if (!shouldRefreshDanmakuLayoutOnViewportChange(reason)) return;

    queueDanmakuLayoutRefresh(`viewport-${reason}`, reason === 'resize' ? 220 : 140);
}

function isDanmuVisibilityDebugEnabled() {
    try {
        return localStorage.getItem('LIBRETV_DANMU_DEBUG') === '1';
    } catch (error) {
        return false;
    }
}

function logDanmakuRuntimeDebug(reason, details = {}) {
    if (!isDanmuVisibilityDebugEnabled()) return;
    danmuDebugLog('[DanmuDebug] runtime', {
        reason,
        ts: Date.now(),
        isPlaying: Boolean(art?.playing),
        currentTime: art?.video?.currentTime ?? null,
        displayArea: danmuDisplayConfig.displayArea,
        visible: isDanmuUserVisibleEnabled(),
        fullscreen: Boolean(art?.fullscreen),
        fullscreenWeb: Boolean(art?.fullscreenWeb),
        ...details,
    });
}

function getDanmuPluginVisibleState(danmukuPlugin = getDanmukuPlugin()) {
    try {
        if (!danmukuPlugin) return null;
        if (typeof danmukuPlugin.visible === 'boolean') return danmukuPlugin.visible;
        if (typeof danmukuPlugin.option?.visible === 'boolean') return danmukuPlugin.option.visible;
        if (typeof danmukuPlugin.options?.visible === 'boolean') return danmukuPlugin.options.visible;
    } catch (error) {}
    return null;
}

function logDanmuVisibilityState(reason, details = {}) {
    if (!isDanmuVisibilityDebugEnabled()) return;
    const danmukuPlugin = getDanmukuPlugin();
    danmuDebugLog('[DanmuDebug] danmaku visibility state', {
        reason,
        preferredVisible: isDanmuUserVisibleEnabled(),
        danmuDisplayConfig: { ...danmuDisplayConfig },
        loadedCount: currentDanmuCache?.danmuList?.length ?? null,
        pluginApplied: Boolean(danmukuPlugin),
        pluginVisible: getDanmuPluginVisibleState(danmukuPlugin),
        episodeIndex: currentEpisodeIndex,
        episodeId: lastDanmuMatchInfo?.episodeId || null,
        sourceName: lastDanmuMatchInfo?.sourceName || currentDanmuSourceName || null,
        matchMode: lastDanmuMatchInfo?.matchMode || null,
        ...details
    });
}

function applyDanmakuVisibility(reason = 'sync') {
    const danmukuPlugin = getDanmukuPlugin();
    if (!danmukuPlugin) {
        logDanmuVisibilityState(reason, {
            pluginApplied: false,
            pluginVisible: null
        });
        return;
    }

    const shouldShow = isDanmuUserVisibleEnabled() && !document.hidden;
    const action = shouldShow ? 'show' : 'hide';
    if (typeof danmukuPlugin[action] === 'function') {
        danmukuPlugin[action]();
    }
    danmuDebugLog('[DanmuDebug] apply danmaku visibility', {
        reason,
        visible: isDanmuUserVisibleEnabled(),
        action,
        documentHidden: document.hidden
    });
    logDanmuVisibilityState(reason, {
        action,
        pluginApplied: true,
        pluginVisible: getDanmuPluginVisibleState(danmukuPlugin)
    });
}

// 🔥 弹幕对象处理（优化版）
function processDanmakuOptimized(item, pool) {
    const params = item.params;
    let mode = parseInt(params[1] || 0);
    if (mode >= 4 && mode <= 5) mode = mode === 4 ? 2 : 1;
    else mode = 0;

    const text = item.text.slice(0, 100);
    if (!text) return;

    pool.push({
        text: text,
        time: item.time,
        mode: mode,
        color: '#' + parseInt(params[2] || 16777215).toString(16).padStart(6, '0').toUpperCase()
    });
}
// Stage E production bridge. Matching decisions are owned by Liberty Core V2;
// this layer only supplies observed playback data and converts comments for ArtPlayer.
let danmuRequestGeneration = 0;
let danmuCoreRuntime = null;
let danmuSourceSearchController = null;
const manualDanmuCandidates = new Map();

function getDanmuCoreRuntime() {
    const core = window.LibertyCore;
    const baseUrl = getDanmuBaseUrl();
    if (!core?.DanmuClient || !core?.DanmuService || !core?.createDanmakuPlaybackContext) {
        return null;
    }
    if (danmuCoreRuntime?.core === core && danmuCoreRuntime?.baseUrl === baseUrl) {
        return danmuCoreRuntime;
    }

    const coreFetch = async (url, options) => {
        const authedUrl = await addDanmuAuth(String(url));
        return window.fetch(authedUrl, options);
    };
    const client = new core.DanmuClient({
        baseUrl,
        fetch: coreFetch,
        timeoutMs: 12000,
    });
    danmuCoreRuntime = {
        core,
        baseUrl,
        client,
        service: new core.DanmuService({ client }),
        candidateResolver: new core.DanmuCandidateResolver(),
    };
    return danmuCoreRuntime;
}

function cancelDanmakuRequest(reason = 'cancelled') {
    const active = _danmuFetchController;
    _danmuFetchController = null;
    danmuRequestGeneration += 1;
    if (active?.controller && !active.controller.signal.aborted) {
        active.controller.abort(reason);
    }
}

function getDanmuTransactionContextKey(context) {
    const mediaId = context?.media?.mediaId || '';
    const episodeId = context?.episode?.canonicalEpisodeId || 'unresolved-episode';
    const sourceEpisode = context?.sourceEpisode;
    if (!mediaId || !sourceEpisode) return '';
    // The canonical IDs protect media/episode identity. The source locator is
    // deliberately separate: two lines may map to the same E12 while their
    // underlying playback entry changes during an in-flight request.
    return JSON.stringify([
        mediaId,
        context.media.canonicalTitle || '',
        context.media.releaseYear ?? null,
        context.media.season ?? null,
        context.media.mediaType || 'unknown',
        context.media.identityState || 'uncertain',
        // Whole-media identity depends on a structurally unique playable item.
        // Keep that proof in the transaction key so a later multi-item source
        // cannot reuse a terminal singleton binding.
        Array.isArray(context.mediaEpisodes) ? context.mediaEpisodes.length : 0,
        episodeId,
        context.episode?.episodeNumber ?? null,
        context.episode?.seasonNumber ?? null,
        context.episode?.airDate || '',
        context.episode?.contentType || 'unknown',
        sourceEpisode.canonicalEpisodeId || 'unresolved-source-episode',
        sourceEpisode.sourceKey || '',
        sourceEpisode.vodId || '',
        sourceEpisode.playGroup || '',
        sourceEpisode.playGroupIndex ?? null,
        sourceEpisode.rawIndex ?? null,
        sourceEpisode.rawEntry || '',
        sourceEpisode.playUrl || '',
    ]);
}

function getDanmuRequestContextKey(context) {
    if (!context?.episode?.canonicalEpisodeId || !context?.sourceEpisode?.canonicalEpisodeId) {
        return '';
    }
    return getDanmuTransactionContextKey(context);
}

function beginDanmakuRequest(reason, context) {
    cancelDanmakuRequest(`superseded:${reason}`);
    const request = {
        controller: new AbortController(),
        generation: danmuRequestGeneration,
        reason,
        contextKey: getDanmuRequestContextKey(context),
    };
    _danmuFetchController = request;
    return request;
}

function isCurrentDanmakuRequest(request, episodeIndex) {
    const currentContext = createProductionDanmakuContext(currentVideoTitle, currentEpisodeIndex);
    return _danmuFetchController === request
        && request.generation === danmuRequestGeneration
        && !request.controller.signal.aborted
        && episodeIndex === currentEpisodeIndex
        && request.contextKey !== ''
        && request.contextKey === getDanmuRequestContextKey(currentContext);
}

function getDanmuPlaybackSession() {
    try {
        return window.LibertyUtils?.playbackState?.readPlaybackSession?.() || {};
    } catch (error) {
        danmuDebugWarn('[DanmuCore] unable to read playback session', error);
        return {};
    }
}

function getObservedDanmuEpisodes() {
    const playerEpisodes = Array.isArray(currentEpisodes) ? currentEpisodes : [];
    const structuredEpisodes = Array.isArray(currentEpisodeEntries) ? currentEpisodeEntries : [];

    return playerEpisodes.map((playerEpisode, index) => {
        const structured = structuredEpisodes[index]
            || (playerEpisode && typeof playerEpisode === 'object' ? playerEpisode : null);
        let rawName = structured?.rawEpisodeName;
        const rawEntry = String(structured?.rawEntry || '');
        if (rawName === undefined) {
            const rawEntryDollarIndex = rawEntry.indexOf('$');
            const rawEntryName = rawEntryDollarIndex > 0
                ? rawEntry.slice(0, rawEntryDollarIndex).trim()
                : '';
            rawName = structured?.episodeNameSource === 'source'
                ? (structured?.name ?? structured?.title ?? rawEntryName)
                : rawEntryName;
        }
        if (!rawName && typeof playerEpisode === 'string' && playerEpisode.includes('$')) {
            rawName = playerEpisode.slice(0, playerEpisode.indexOf('$'));
        }
        const url = getPlayerEpisodeUrlValue(playerEpisode)
            || getPlayerEpisodeUrlValue(structured)
            || '';

        return {
            rawIndex: Number.isInteger(structured?.rawIndex) ? structured.rawIndex : index,
            name: String(rawName || ''),
            displayEpisodeName: String(structured?.displayEpisodeName || structured?.name || ''),
            episodeNameSource: rawName ? 'source' : 'generated',
            playGroup: String(structured?.playGroup || ''),
            playGroupIndex: Number.isInteger(structured?.playGroupIndex)
                ? structured.playGroupIndex
                : null,
            url,
            rawEntry: rawEntry || (rawName ? `${rawName}$${url}` : url),
        };
    });
}

function createProductionDanmakuContext(title, episodeIndex) {
    const runtime = getDanmuCoreRuntime();
    if (!runtime) return null;

    const params = new URLSearchParams(window.location.search);
    const session = getDanmuPlaybackSession();
    const sourceKey = params.get('source')
        || params.get('source_code')
        || session.sourceCode
        || localStorage.getItem('currentSourceCode')
        || localStorage.getItem('currentPlayingSource')
        || 'unknown-source';
    const vodId = params.get('id')
        || params.get('vod_id')
        || session.vodId
        || localStorage.getItem('currentVideoId')
        || '';
    const observedEpisodes = getObservedDanmuEpisodes();
    const currentObservedEpisode = observedEpisodes[episodeIndex] || null;

    return runtime.core.createDanmakuPlaybackContext({
        sourceKey: String(sourceKey),
        sourceName: String(session.sourceName || sourceKey),
        vodId: String(vodId),
        rawTitle: String(title || currentVideoTitle || session.title || ''),
        rawYear: params.get('year') || session.year || '',
        rawRemarks: session.remarks || '',
        rawCategory: [session.category, session.type].filter(Boolean).join(' '),
        rawDirector: session.director || '',
        rawActors: session.actors || '',
        rawArea: session.area || '',
        rawLanguage: session.language || '',
        rawDescription: session.description || '',
        rawCover: session.cover || '',
        playGroup: currentObservedEpisode?.playGroup || session.playGroup || undefined,
        playGroupIndex: Number.isInteger(currentObservedEpisode?.playGroupIndex)
            ? currentObservedEpisode.playGroupIndex
            : undefined,
        episodes: observedEpisodes,
        currentEpisodeIndex: Number.isInteger(currentObservedEpisode?.rawIndex)
            ? currentObservedEpisode.rawIndex
            : episodeIndex,
    });
}

function getDanmuCoreCacheKey(context, manualCandidate, manualEpisodeId) {
    const contextKey = getDanmuTransactionContextKey(context);
    if (!contextKey) return '';
    return [
        contextKey,
        manualCandidate?.animeId || 'auto',
        manualEpisodeId || 'auto-episode',
    ].join('|');
}

function readDanmuTerminalResult(cacheKey) {
    if (!cacheKey) return null;
    const cached = danmuTerminalResults.get(cacheKey);
    if (!cached) return null;
    const ttl = Number.isFinite(cached.ttlMs)
        ? cached.ttlMs
        : DANMU_CONFIG.cacheExpiration.danmuCache;
    if (Date.now() - cached.timestamp >= ttl) {
        danmuTerminalResults.delete(cacheKey);
        return null;
    }
    return cached;
}

function writeDanmuTerminalResult(cacheKey, result) {
    if (!cacheKey) return;
    danmuTerminalResults.delete(cacheKey);
    danmuTerminalResults.set(cacheKey, result);
    while (danmuTerminalResults.size > DANMU_TERMINAL_CACHE_LIMIT) {
        const oldestKey = danmuTerminalResults.keys().next().value;
        if (oldestKey === undefined) break;
        danmuTerminalResults.delete(oldestKey);
    }
}

function getDanmuTerminalCacheTtl(state) {
    return DANMU_TRANSIENT_STATES.has(state)
        ? DANMU_TRANSIENT_CACHE_MS
        : DANMU_CONFIG.cacheExpiration.danmuCache;
}

function convertCoreDanmuComments(comments, episodeIndex, videoDuration = null) {
    const rawComments = Array.isArray(comments) ? comments : [];
    const apiDuration = Number(videoDuration || 0);
    const playerDuration = getCurrentVideoDuration();
    let durationScale = 1;

    if (
        DANMU_CONFIG.adaptive.enableDurationScale
        && apiDuration > 0
        && playerDuration > 0
    ) {
        const ratio = playerDuration / apiDuration;
        const diff = Math.abs(playerDuration - apiDuration);
        const maxDiffRatio = Number(DANMU_CONFIG.maxDurationDiffRatio || 0.08);
        if (diff > 20 && Math.abs(1 - ratio) <= maxDiffRatio) {
            durationScale = ratio;
        }
    }

    const offsetSeconds = Number(DANMU_CONFIG.adaptive.offsetSeconds || 0);
    const parsedComments = rawComments.map((comment) => {
        const params = typeof comment?.p === 'string' ? comment.p.split(',') : [];
        const rawTime = Number.parseFloat(params[0] || '0');
        return {
            original: comment,
            time: Math.max(0, (Number.isFinite(rawTime) ? rawTime : 0) * durationScale + offsetSeconds),
            text: String(comment?.m || '').trim(),
            params,
        };
    }).filter(item => item.text);
    parsedComments.sort((left, right) => left.time - right.time);

    const converted = [];
    parsedComments.forEach(item => processDanmakuOptimized(item, converted));
    const limited = limitDanmakuList(converted);
    lastDanmuFetchStats = {
        episodeIndex,
        rawCount: rawComments.length,
        validCount: parsedComments.length,
        convertedCount: converted.length,
        loadedCount: limited.length,
        failReason: limited.length ? '' : 'empty_comment',
        updatedAt: Date.now(),
    };
    return limited;
}

function describeDanmuCoreTarget(context) {
    const parsed = context?.sourceEpisode?.parsedEpisodeInfo;
    return {
        episodeIndex: context?.currentEpisodeIndex ?? currentEpisodeIndex,
        episodeName: context?.sourceEpisode?.rawEpisodeName || '',
        episodeNumber: context?.episode?.episodeNumber ?? null,
        seasonNumber: context?.episode?.seasonNumber ?? context?.media?.season ?? null,
        contentType: context?.episode?.contentType || 'unknown',
        contextState: context?.state || 'invalid',
        contextReason: context?.reason || 'Core V2 context is unavailable',
        parsedConfidence: parsed?.confidence || 'none',
    };
}

async function resolveDanmakuWithCore({
    title,
    episodeIndex,
    reason,
    manualCandidate,
    manualEpisodeId,
}) {
    const runtime = getDanmuCoreRuntime();
    const context = createProductionDanmakuContext(title, episodeIndex);
    if (!runtime || !context) {
        return { context, result: null, danmuku: [], stale: false, reason: 'core-unavailable', request: null };
    }

    const target = describeDanmuCoreTarget(context);
    danmuDebugLog('[DanmuCore] playback context', target);
    if (context.state !== 'ready' || !context.episode || !context.sourceEpisode) {
        updateLastDanmuMatchInfo({
            reason,
            matchMode: 'core-v2',
            ...target,
            coreState: 'episode-uncertain',
            failReason: context.reason,
            loadedCount: 0,
        });
        return { context, result: null, danmuku: [], stale: false, reason: context.reason, request: null };
    }

    const request = beginDanmakuRequest(reason, context);
    const serviceInput = {
        media: context.media,
        episode: context.episode,
        mediaEpisodes: context.mediaEpisodes,
        sourceEpisode: context.sourceEpisode,
        ...(manualCandidate ? { manualCandidate } : {}),
        ...(manualEpisodeId ? { manualEpisodeId } : {}),
        signal: request.controller.signal,
    };
    const preferredAnimeId = !manualCandidate
        ? danmuPreferredProviders.get(context.media.mediaId) || ''
        : '';
    const result = manualCandidate
        ? await runtime.service.resolve(serviceInput)
        : await runtime.service.resolveProviders(serviceInput, { preferredAnimeId });
    if (!isCurrentDanmakuRequest(request, episodeIndex)) {
        return { context, result, danmuku: [], stale: true, reason: 'stale-request', request };
    }

    const binding = result.binding;
    const danmuku = result.state === 'success'
        ? convertCoreDanmuComments(result.comments, episodeIndex, result.videoDuration)
        : [];
    const selectedProvider = binding
        || manualCandidate
        || result.candidateResolution?.selected
        || null;
    const selectedCandidate = binding
        ? result.candidateResolution?.evaluations?.find(({ candidate }) => (
            String(candidate.animeId) === String(binding.danmuAnimeId)
        ))
        : result.candidateResolution?.evaluations?.find(({ candidate }) => (
            String(candidate.animeId) === String(selectedProvider?.animeId || '')
        ));

    if (binding) {
        currentDanmuAnimeId = binding.danmuAnimeId;
        currentDanmuSourceName = binding.danmuAnimeTitle;
        if (
            binding.selectedBy === 'automatic'
            && (result.state === 'success' || result.state === 'comments-empty')
        ) {
            danmuPreferredProviders.set(context.media.mediaId, binding.danmuAnimeId);
        }
    }
    updateLastDanmuMatchInfo({
        reason,
        matchMode: 'core-v2',
        ...target,
        coreState: result.state,
        canonicalMediaId: context.media?.mediaId || '',
        canonicalEpisodeId: context.episode?.canonicalEpisodeId || '',
        mediaIdentityState: context.media?.identityState || 'uncertain',
        candidateDecision: selectedCandidate?.identity?.decision || '',
        candidateReason: selectedCandidate?.identity?.reason || result.candidateResolution?.reason || '',
        episodeResolutionState: result.episodeResolution?.state || '',
        episodeResolutionReason: result.episodeResolution?.reason || '',
        bindingScope: binding?.scope || result.episodeResolution?.bindingScope || '',
        providerAnimeId: selectedProvider?.danmuAnimeId || selectedProvider?.animeId || '',
        danmuItemId: binding?.danmuEpisodeId || '',
        danmuEpisodeId: binding?.danmuEpisodeId || '',
        terminalState: result.state,
        commentsState: result.state === 'success'
            ? 'available'
            : (result.state === 'comments-empty' ? 'empty' : 'not-available'),
        animeId: selectedProvider?.danmuAnimeId || selectedProvider?.animeId || '',
        animeTitle: selectedProvider?.danmuAnimeTitle || selectedProvider?.animeTitle || '',
        episodeId: binding?.danmuEpisodeId || '',
        episodeTitle: binding?.danmuEpisodeTitle || '',
        sourceName: binding?.danmuAnimeTitle || '',
        selectedBy: binding?.selectedBy || '',
        mappingState: binding?.mappingState || '',
        manualSourceUsed: binding?.selectedBy === 'manual',
        loadedCount: danmuku.length,
        failReason: result.state === 'success' ? '' : result.reason,
    });
    danmuDebugLog('[DanmuCore] resolution result', {
        ...target,
        state: result.state,
        reason: result.reason,
        binding,
        loadedCount: danmuku.length,
    });

    return { context, result, danmuku, stale: false, reason: result.reason, request };
}

async function getDanmukuForVideo(title, episodeIndex) {
    if (!isDanmuServiceEnabled()) return [];

    const context = createProductionDanmakuContext(title, episodeIndex);
    const storedManualSession = currentSessionDanmuSource?.selectedBy === 'manual'
        ? currentSessionDanmuSource
        : null;
    const manualSession = storedManualSession?.canonicalMediaId
        && storedManualSession.canonicalMediaId === context?.media?.mediaId
        ? storedManualSession
        : null;
    if (storedManualSession && !manualSession) {
        danmuDebugLog('[DanmuCore] invalidated manual work after media identity changed', {
            previousMediaId: storedManualSession.canonicalMediaId || '',
            currentMediaId: context?.media?.mediaId || '',
        });
        currentSessionDanmuSource = null;
        currentDanmuAnimeId = null;
        currentDanmuSourceName = '';
    }
    const manualCandidate = manualSession?.manualCandidate || null;
    const canonicalEpisodeId = context?.episode?.canonicalEpisodeId || '';
    const manualEpisodeId = canonicalEpisodeId
        ? manualSession?.episodeChoices?.[canonicalEpisodeId] || null
        : null;
    const cacheKey = getDanmuCoreCacheKey(context, manualCandidate, manualEpisodeId);

    const cached = readDanmuTerminalResult(cacheKey);
    if (cached) {
        danmuTransactionMetrics.cacheHits += 1;
        currentDanmuCache = cached;
        if (cached.matchInfo) lastDanmuMatchInfo = { ...cached.matchInfo };
        if (cached.fetchStats) lastDanmuFetchStats = { ...cached.fetchStats };
        if (cached.binding) {
            currentDanmuAnimeId = cached.binding.danmuAnimeId;
            currentDanmuSourceName = cached.binding.danmuAnimeTitle;
        }
        return limitDanmakuList(cached.danmuList);
    }
    if (cacheKey && activeDanmuResolutionTransaction?.key === cacheKey) {
        danmuTransactionMetrics.joined += 1;
        return activeDanmuResolutionTransaction.promise;
    }

    cancelDanmakuRequest('new-danmaku-load');
    if (!manualSession) danmuTransactionMetrics.automaticStarted += 1;
    const transaction = { key: cacheKey, promise: null };
    transaction.promise = (async () => {

    try {
        const resolution = await resolveDanmakuWithCore({
            title,
            episodeIndex,
            reason: manualSession ? 'manual-session' : 'automatic',
            manualCandidate,
            manualEpisodeId,
        });
        if (resolution.stale) return [];

        const state = resolution.result?.state || 'episode-uncertain';
        if (state !== 'aborted') {
            const terminal = {
                key: getDanmuCoreCacheKey(resolution.context, manualCandidate, manualEpisodeId) || cacheKey,
                episodeIndex,
                danmuList: state === 'success' ? resolution.danmuku : [],
                state,
                binding: resolution.result?.binding || null,
                matchInfo: lastDanmuMatchInfo ? { ...lastDanmuMatchInfo } : null,
                fetchStats: lastDanmuFetchStats ? { ...lastDanmuFetchStats } : null,
                timestamp: Date.now(),
                ttlMs: getDanmuTerminalCacheTtl(state),
            };
            currentDanmuCache = terminal;
            writeDanmuTerminalResult(terminal.key, terminal);
        }
        if (state === 'success') return resolution.danmuku;

        if (state !== 'aborted') {
            danmuDebugWarn('[DanmuCore] no automatic danmaku applied', {
                state,
                reason: resolution.reason,
                ...describeDanmuCoreTarget(resolution.context),
            });
        }
        return [];
    } catch (error) {
        if (error?.name !== 'AbortError') {
            reportError('弹幕加载', 'Core V2 弹幕解析失败', {
                title,
                episodeIndex,
                error: error?.message || String(error),
            });
        }
        return [];
    }
    })();
    activeDanmuResolutionTransaction = transaction;
    try {
        return await transaction.promise;
    } finally {
        if (activeDanmuResolutionTransaction === transaction) {
            activeDanmuResolutionTransaction = null;
        }
    }
}

function clearCurrentDanmukuPlugin(reason = 'clear') {
    const danmukuPlugin = art?.plugins?.artplayerPluginDanmuku;
    if (!danmukuPlugin) {
        danmuDebugWarn('[DanmuDebug] 弹幕插件不存在，无法清空旧弹幕', { reason });
        return Promise.resolve(false);
    }

    danmuDebugLog('[DanmuDebug] clear old danmaku', {
        reason,
        currentEpisodeIndex
    });

    return applyDanmakuRuntimeState({
        reason: `${reason}:clear`,
        danmuku: [],
        reload: true,
    });
}

function getVideoSourceHint(url) {
    try {
        const parsed = new URL(url, window.location.href);
        const pathname = decodeURIComponent(parsed.pathname || '');
        return pathname.split('/').filter(Boolean).pop() || '';
    } catch (error) {
        const clean = String(url || '').split('?')[0].split('#')[0];
        return clean.split('/').filter(Boolean).pop() || '';
    }
}

function isCurrentVideoSourceMatched(currentSrc, targetUrl) {
    if (!targetUrl) return true;
    if (!currentSrc) return false;
    if (/^(blob:|mediastream:)/i.test(currentSrc)) return true;

    const normalizedCurrent = String(currentSrc);
    const normalizedTarget = String(targetUrl);
    if (normalizedCurrent === normalizedTarget) return true;
    if (normalizedCurrent.includes(normalizedTarget) || normalizedTarget.includes(normalizedCurrent)) return true;

    const hint = getVideoSourceHint(targetUrl);
    return Boolean(hint && normalizedCurrent.includes(hint));
}

function waitForCurrentVideoReady(maxWait = 10000, expected = {}) {
    return new Promise((resolve) => {
        const start = Date.now();

        const checkReady = () => {
            const video = art?.video;
            const currentSrc = video?.currentSrc || video?.src || '';
            const readyState = video?.readyState || 0;
            const duration = video?.duration || 0;
            const indexMatched = typeof expected.episodeIndex !== 'number' ||
                expected.episodeIndex === currentEpisodeIndex;
            const sourceMatched = isCurrentVideoSourceMatched(currentSrc, expected.episodeUrl);
            const ready = readyState >= 1;
            const waitedToNewSource = Boolean(ready && indexMatched && sourceMatched);
            const state = {
                ready,
                waitedToNewSource,
                indexMatched,
                sourceMatched,
                currentSrc,
                readyState,
                duration,
                elapsed: Date.now() - start
            };

            if (!art || !video) {
                if (Date.now() - start >= maxWait) {
                    resolve(state);
                    return;
                }
                setTimeout(checkReady, 80);
                return;
            }

            if (waitedToNewSource || Date.now() - start >= maxWait) {
                resolve(state);
                return;
            }

            setTimeout(checkReady, 80);
        };

        checkReady();
    });
}

async function performDanmakuLoadForCurrentEpisode(reason = 'episode-switch') {
    if (!isDanmuServiceEnabled()) return;

    const reloadToken = ++danmuReloadToken;
    cancelDanmakuRequest(`reload:${reason}`);
    const episodeIndex = currentEpisodeIndex;
    const title = currentVideoTitle;
    const episodeUrl = getPlayerEpisodeUrlValue(currentEpisodes?.[episodeIndex]);
    const targetContext = createProductionDanmakuContext(title, episodeIndex);
    const targetEpisodeNumber = targetContext?.episode?.episodeNumber ?? null;

    danmuDebugLog('[DanmuDebug] episode switch start', {
        reason,
        currentEpisodeIndex: episodeIndex,
        title,
        episodeUrl
    });

    await clearCurrentDanmukuPlugin(reason);

    const videoState = await waitForCurrentVideoReady(10000, {
        episodeIndex,
        episodeUrl
    });
    if (reloadToken !== danmuReloadToken || episodeIndex !== currentEpisodeIndex) return;

    danmuDebugLog('[DanmuDebug] video ready for danmaku reload', {
        reason,
        targetEpisodeIndex: episodeIndex,
        currentEpisodeIndex,
        targetEpisodeUrl: episodeUrl,
        currentVideoUrl,
        currentSrc: videoState.currentSrc,
        readyState: videoState.readyState,
        duration: videoState.duration,
        waitedToNewSource: videoState.waitedToNewSource,
        indexMatched: videoState.indexMatched,
        sourceMatched: videoState.sourceMatched
    });

    if (!videoState.waitedToNewSource) {
        danmuDebugWarn('[DanmuDebug] 切集后视频源未完全稳定，仍尝试加载当前集弹幕', videoState);
    }

    const danmukuPlugin = art?.plugins?.artplayerPluginDanmuku;
    if (!danmukuPlugin) {
        danmuDebugWarn('[DanmuDebug] 弹幕插件不存在，无法重新加载当前集弹幕', { reason });
        danmuDebugWarn('[DanmuDebug] episode switch danmaku failed', {
            reason,
            episodeIndex,
            episodeNumber: targetEpisodeNumber,
            failReason: 'plugin-missing',
            matchMode: lastDanmuMatchInfo?.matchMode || 'none',
            fallbackUsed: Boolean(lastDanmuMatchInfo?.fallbackUsed),
            candidateCount: 0
        });
        logDanmuEpisodeSummary(reason, {
            episodeIndex,
            loadedCount: 0,
            pluginApplied: false,
            failReason: 'plugin-missing'
        });
        logDanmuVisibilityState(`${reason}:reload-complete`, {
            loadedCount: 0,
            pluginApplied: false,
            failReason: 'plugin-missing'
        });
        return;
    }

    danmuDebugLog('[DanmuDebug] match params', {
        title,
        episodeIndex,
        episodeTitle: getCurrentEpisodeName(episodeIndex),
        episodeUrl,
        currentVideoUrl,
        reason
    });

    const danmuku = await getDanmukuForVideo(title, episodeIndex);
    if (reloadToken !== danmuReloadToken || episodeIndex !== currentEpisodeIndex) return;

    danmuDebugLog('[DanmuDebug] match result', {
        episodeIndex,
        count: Array.isArray(danmuku) ? danmuku.length : 0,
        reason
    });

    if (!danmuku || danmuku.length === 0) {
        danmuDebugWarn('[DanmuDebug] episode switch danmaku failed', {
            reason,
            episodeIndex,
            episodeNumber: targetEpisodeNumber,
            failReason: 'empty-danmaku',
            matchMode: lastDanmuMatchInfo?.matchMode || 'none',
            fallbackUsed: Boolean(lastDanmuMatchInfo?.fallbackUsed),
            candidateCount: 0
        });
        logDanmuEpisodeSummary(reason, {
            episodeIndex,
            loadedCount: 0,
            pluginApplied: false,
            failReason: 'empty-danmaku'
        });
        logDanmuVisibilityState(`${reason}:reload-complete`, {
            loadedCount: 0,
            pluginApplied: true,
            failReason: 'empty-danmaku'
        });
        return;
    }

    danmuDebugLog('[DanmuDebug] apply danmaku to artplayer', {
        episodeIndex,
        episodeNumber: targetEpisodeNumber,
        rawCount: lastDanmuFetchStats?.rawCount || 0,
        validCount: lastDanmuFetchStats?.validCount || 0,
        convertedCount: lastDanmuFetchStats?.convertedCount || 0,
        loadedCount: danmuku.length,
        hasPlugin: Boolean(danmukuPlugin)
    });

    try {
        await applyDanmakuRuntimeState({
            reason,
            danmuku,
            reload: true,
        });
    } catch (error) {
        danmuDebugWarn('[DanmuDebug] apply danmaku to artplayer failed', {
            episodeIndex,
            episodeNumber: targetEpisodeNumber,
            error: error?.message || String(error)
        });
        logDanmuEpisodeSummary(reason, {
            episodeIndex,
            loadedCount: danmuku.length,
            pluginApplied: false,
            failReason: 'plugin-apply-failed'
        });
        logDanmuVisibilityState(`${reason}:reload-complete`, {
            loadedCount: danmuku.length,
            pluginApplied: false,
            failReason: 'plugin-apply-failed'
        });
        return;
    }
    danmuDebugLog('[DanmuDebug] load danmaku count', {
        episodeIndex,
        count: danmuku.length,
        reason
    });

    danmuDebugLog('[DanmuDebug] apply danmaku to artplayer success', {
        episodeIndex,
        episodeNumber: targetEpisodeNumber,
        loadedCount: danmuku.length,
        reason
    });
    danmuDebugLog('[DanmuDebug] episode switch danmaku result', {
        reason,
        episodeIndex,
        episodeNumber: targetEpisodeNumber,
        matchedEpisodeTitle: lastDanmuMatchInfo?.episodeTitle || '',
        matchMode: lastDanmuMatchInfo?.matchMode || 'none',
        fallbackUsed: Boolean(lastDanmuMatchInfo?.fallbackUsed),
        loadedCount: danmuku.length,
        pluginApplied: true
    });
    logDanmuEpisodeSummary(reason, {
        episodeIndex,
        loadedCount: danmuku.length,
        pluginApplied: true
    });
    logDanmuVisibilityState(`${reason}:reload-complete`, {
        loadedCount: danmuku.length,
        pluginApplied: true
    });
    danmuDebugLog('✅ 切集后已重新加载弹幕', {
        reason,
        episodeIndex,
        episodeNumber: targetEpisodeNumber,
        loadedCount: danmuku.length,
    });
}

function loadDanmakuForCurrentEpisode(reason = 'episode-switch') {
    const context = createProductionDanmakuContext(currentVideoTitle, currentEpisodeIndex);
    const contextKey = getDanmuTransactionContextKey(context);
    if (contextKey && activeDanmuReload?.key === contextKey) {
        danmuTransactionMetrics.joined += 1;
        return activeDanmuReload.promise;
    }

    const reload = {
        key: contextKey,
        promise: performDanmakuLoadForCurrentEpisode(reason),
    };
    activeDanmuReload = reload;
    return reload.promise.finally(() => {
        if (activeDanmuReload === reload) activeDanmuReload = null;
    });
}

function reloadDanmakuForCurrentEpisode(reason = 'episode-switch') {
    return loadDanmakuForCurrentEpisode(reason);
}

// 页面加载
document.addEventListener('DOMContentLoaded', function () {
    // 先检查用户是否已通过密码验证
    if (!isPasswordVerified()) {
        // 隐藏加载提示
        document.getElementById('player-loading').style.display = 'none';
        return;
    }

    initializePageContent();
});

// 监听密码验证成功事件
document.addEventListener('passwordVerified', () => {
    document.getElementById('player-loading').style.display = 'block';

    initializePageContent();
});

// 初始化页面内容
function initializePageContent() {

    // 解析URL参数
    const urlParams = new URLSearchParams(window.location.search);
    let videoUrl = urlParams.get('url');
    const title = urlParams.get('title');
    const sourceCode = urlParams.get('source');
    let index = parseInt(urlParams.get('index') || '0');
    const episodesList = urlParams.get('episodes'); // 从URL获取集数信息
    const savedPosition = parseInt(urlParams.get('position') || '0'); // 获取保存的播放位置
    // 解决历史记录问题：检查URL是否是player.html开头的链接
    // 如果是，说明这是历史记录重定向，需要解析真实的视频URL
    if (videoUrl && videoUrl.includes('player.html')) {
        try {
            // 尝试从嵌套URL中提取真实的视频链接
            const nestedUrlParams = new URLSearchParams(videoUrl.split('?')[1]);
            // 从嵌套参数中获取真实视频URL
            const nestedVideoUrl = nestedUrlParams.get('url');
            // 检查嵌套URL是否包含播放位置信息
            const nestedPosition = nestedUrlParams.get('position');
            const nestedIndex = nestedUrlParams.get('index');
            const nestedTitle = nestedUrlParams.get('title');

            if (nestedVideoUrl) {
                videoUrl = nestedVideoUrl;

                // 更新当前URL参数
                const url = new URL(window.location.href);
                if (!urlParams.has('position') && nestedPosition) {
                    url.searchParams.set('position', nestedPosition);
                }
                if (!urlParams.has('index') && nestedIndex) {
                    url.searchParams.set('index', nestedIndex);
                }
                if (!urlParams.has('title') && nestedTitle) {
                    url.searchParams.set('title', nestedTitle);
                }
                // 替换当前URL
                window.history.replaceState({}, '', url);
            } else {
                showError('历史记录链接无效，请返回首页重新访问');
            }
        } catch (e) {
        }
    }

    // 保存当前视频URL
    currentVideoUrl = videoUrl || '';

    const playbackState = window.LibertyUtils?.playbackState;
    const storageUtils = window.LibertyUtils?.storage;
    let explicitEpisodeEntries = null;

    if (episodesList) {
        try {
            const decodedEpisodes = decodeURIComponent(episodesList);
            const parsedEpisodes = storageUtils
                ? storageUtils.safeJsonParse(decodedEpisodes, [])
                : JSON.parse(decodedEpisodes);
            explicitEpisodeEntries = Array.isArray(parsedEpisodes) ? parsedEpisodes : [];
        } catch (error) {
            explicitEpisodeEntries = [];
        }
    }

    const sessionRequest = {
        mediaUrl: currentVideoUrl,
        episodeIndex: index
    };
    if (title !== null) sessionRequest.title = title;
    if (sourceCode !== null) sessionRequest.sourceCode = sourceCode;
    if (urlParams.has('id')) sessionRequest.vodId = urlParams.get('id') || '';
    if (urlParams.has('year')) sessionRequest.year = urlParams.get('year') || '';
    if (explicitEpisodeEntries !== null) sessionRequest.episodeEntries = explicitEpisodeEntries;

    const activePlaybackSession = playbackState?.beginPlaybackSession
        ? playbackState.beginPlaybackSession(sessionRequest).session
        : playbackState?.readPlaybackSession?.() || {};

    // The title and its metadata must come from the same playback context.
    // A new direct URL cannot inherit the previous work's state.
    currentVideoTitle = activePlaybackSession.title || title || '未知视频';
    currentEpisodeIndex = index;

    // 设置自动连播开关状态
    autoplayEnabled = localStorage.getItem('autoplayEnabled') !== 'false'; // 默认为true
    document.getElementById('autoplayToggle').checked = autoplayEnabled;

    // 获取广告过滤设置
    adFilteringEnabled = localStorage.getItem('adFilteringEnabled') !== 'false'; // 默认为true

    // 监听自动连播开关变化
    document.getElementById('autoplayToggle').addEventListener('change', function (e) {
        autoplayEnabled = e.target.checked;
        localStorage.setItem('autoplayEnabled', autoplayEnabled);
    });

    // 优先使用URL传递的集数信息，否则从localStorage获取
    try {
        if (explicitEpisodeEntries !== null) {
            // 如果URL中有集数数据，优先使用它
            currentEpisodeEntries = playbackState?.normalizeEpisodeEntries
                ? playbackState.normalizeEpisodeEntries(explicitEpisodeEntries)
                : explicitEpisodeEntries;
            currentEpisodes = playbackState
                ? playbackState.normalizeEpisodesToUrls(explicitEpisodeEntries)
                : explicitEpisodeEntries;

        } else {
            // Read only from the validated active session. A mismatched request
            // has already replaced old state with a URL-only/unknown context.
            currentEpisodes = Array.isArray(activePlaybackSession.episodes)
                ? [...activePlaybackSession.episodes]
                : [];
            currentEpisodeEntries = Array.isArray(activePlaybackSession.episodeEntries)
                ? [...activePlaybackSession.episodeEntries]
                : [];

        }

        // 检查集数索引是否有效，如果无效则调整为0
        if (index < 0 || (currentEpisodes.length > 0 && index >= currentEpisodes.length)) {
            // 如果索引太大，则使用最大有效索引
            if (index >= currentEpisodes.length && currentEpisodes.length > 0) {
                index = currentEpisodes.length - 1;
            } else {
                index = 0;
            }

            // 更新URL以反映修正后的索引
            const newUrl = new URL(window.location.href);
            newUrl.searchParams.set('index', index);
            window.history.replaceState({}, '', newUrl);
        }

        // 更新当前索引为验证过的值
        currentEpisodeIndex = index;

        episodesReversed = localStorage.getItem('episodesReversed') === 'true';
        if (isWatchRoomLaunch()) {
            window.LibertyDebug.log('[WatchRoomAudit] player init source', {
                url: videoUrl,
                episodes: currentEpisodes,
                episodeIndex: currentEpisodeIndex
            });
        }
    } catch (e) {
        currentEpisodes = [];
        currentEpisodeEntries = [];
        currentEpisodeIndex = 0;
        episodesReversed = false;
    }

    // 设置页面标题
    document.title = currentVideoTitle + ' - Liberty 播放器';
    document.getElementById('videoTitle').textContent = currentVideoTitle;


    // 初始化播放器
    if (videoUrl) {
        initPlayer(videoUrl);
    } else {
        showError('无效的视频链接');
    }

    // 渲染源信息
    renderResourceInfoBar();

    // 更新集数信息
    updateEpisodeInfo();

    // 渲染集数列表
    renderEpisodes();

    // 更新按钮状态
    updateButtonStates();

    // 更新排序按钮状态
    updateOrderButton();

    // 页面加载完成后，延迟保存一次历史记录
    setTimeout(() => {
        window.LibertyDebug.log('[历史记录] 尝试保存初始历史记录');
        saveToHistory();
    }, 2000);
}

let playerShortcutCleanup = null;

function cleanupPlayerShortcuts() {
    if (typeof playerShortcutCleanup === 'function') {
        playerShortcutCleanup();
    }
    playerShortcutCleanup = null;
}

function isVisibleShortcutLayer(element) {
    if (!(element instanceof Element)) return false;

    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
    }

    return element.getClientRects().length > 0;
}

function isShortcutInteractiveElement(element) {
    if (!(element instanceof Element)) return false;

    const tagName = element.tagName?.toLowerCase();
    if (
        tagName === 'input' ||
        tagName === 'textarea' ||
        tagName === 'select' ||
        tagName === 'button' ||
        tagName === 'summary' ||
        targetMatchesSelector(element, 'a[href]') ||
        element.isContentEditable
    ) {
        return true;
    }

    return Boolean(element.closest([
        'input',
        'textarea',
        'select',
        'button',
        'summary',
        'a[href]',
        '[contenteditable="true"]',
        '[contenteditable="plaintext-only"]',
        '[role="button"]',
        '[role="textbox"]',
        '[role="searchbox"]',
        '[role="combobox"]',
        '[role="menuitem"]'
    ].join(', ')));
}

function targetMatchesSelector(element, selector) {
    return Boolean(element?.matches?.(selector));
}

function hasOpenShortcutBlockingLayer() {
    const selectors = [
        '#passwordModal',
        '#modal',
        '#danmuSourceModal',
        '#loading',
        '#messageBoxModal',
        '#showImportBoxModal',
        '.modal',
        '.popup',
        '.dialog',
        '[role="dialog"]',
        '[aria-modal="true"]'
    ];

    return selectors.some((selector) =>
        Array.from(document.querySelectorAll(selector)).some(isVisibleShortcutLayer)
    );
}

function shouldIgnoreShortcut(event) {
    if (!event || event.defaultPrevented || event.isComposing) return true;

    const target = event.target instanceof Element ? event.target : null;
    const activeElement = document.activeElement instanceof Element ? document.activeElement : null;

    if (isShortcutInteractiveElement(target) || isShortcutInteractiveElement(activeElement)) {
        return true;
    }

    if (hasOpenShortcutBlockingLayer()) {
        return true;
    }

    return false;
}

function isSpaceShortcutKey(event) {
    return event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space';
}

function getShortcutPlayer() {
    return art || null;
}

const SHORTCUT_VOLUME_STEP = 0.1;

function normalizeShortcutVolume(value) {
    const safeValue = Number.isFinite(value) ? value : 0;
    return Math.min(1, Math.max(0, Math.round(safeValue * 10) / 10));
}

function getSeekablePlayerState(player = getShortcutPlayer()) {
    if (!player) return null;

    const currentTime = Number(player.currentTime);
    const duration = Number(player.duration);

    if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) {
        return null;
    }

    return { currentTime, duration };
}

function togglePlayerPlayback() {
    const player = getShortcutPlayer();
    if (!player) return null;

    const willPlay = !player.playing;
    if (typeof player.toggle === 'function') {
        player.toggle();
    } else if (willPlay && typeof player.play === 'function') {
        player.play();
    } else if (!willPlay && typeof player.pause === 'function') {
        player.pause();
    } else {
        return null;
    }

    return willPlay;
}

function seekPlayerBy(deltaSeconds) {
    const player = getShortcutPlayer();
    const state = getSeekablePlayerState(player);
    if (!player || !state) return null;

    const nextTime = deltaSeconds >= 0
        ? Math.min(state.duration, state.currentTime + deltaSeconds)
        : Math.max(0, state.currentTime + deltaSeconds);

    player.currentTime = nextTime;
    return nextTime;
}

function adjustPlayerVolume(delta) {
    const player = getShortcutPlayer();
    if (!player) return null;

    const currentVolume = Number(player.volume);
    const safeVolume = normalizeShortcutVolume(currentVolume);
    const nextVolume = normalizeShortcutVolume(safeVolume + delta);

    if (delta > 0 && player.muted) {
        player.muted = false;
    }

    player.volume = nextVolume;
    return nextVolume;
}

function togglePlayerMuted() {
    const player = getShortcutPlayer();
    if (!player) return null;

    player.muted = !player.muted;
    return Boolean(player.muted);
}

function togglePlayerFullscreen() {
    const player = getShortcutPlayer();
    if (!player) return null;

    player.fullscreen = !player.fullscreen;
    return Boolean(player.fullscreen);
}

function togglePlayerWebFullscreen() {
    const player = getShortcutPlayer();
    if (!player || typeof player.fullscreenWeb === 'undefined') return null;

    player.fullscreenWeb = !player.fullscreenWeb;
    return Boolean(player.fullscreenWeb);
}

function playPreviousEpisodeByShortcut() {
    if (currentEpisodeIndex <= 0) return false;

    playPreviousEpisode('shortcut-previous');
    return true;
}

function playNextEpisodeByShortcut() {
    if (currentEpisodeIndex >= currentEpisodes.length - 1) return false;

    playNextEpisode('shortcut-next');
    return true;
}

function toggleDanmakuByShortcut() {
    if (!isDanmuServiceEnabled() || !getDanmukuPlugin()) return null;

    const nextVisible = !isDanmuUserVisibleEnabled();
    saveDanmuConfig({ visible: nextVisible });
    if (!nextVisible) {
        danmuReloadToken += 1;
        cancelDanmakuRequest('danmaku-disabled');
    }
    applyDanmakuVisibility('shortcut-danmaku');
    return nextVisible;
}

function setupPlayerShortcuts(player) {
    cleanupPlayerShortcuts();
    if (!player) return;

    // Basic keyboard shortcuts for desktop player controls.
    // Touch gestures are handled separately and should not be implemented here.
    const onKeyDown = (event) => {
        if (shouldIgnoreShortcut(event)) return;

        if (event.altKey && event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat) return;
            if (playPreviousEpisodeByShortcut()) {
                showShortcutHint('上一集', 'episodePrev');
            }
            return;
        }

        if (event.altKey && event.key === 'ArrowDown') {
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat) return;
            if (playNextEpisodeByShortcut()) {
                showShortcutHint('下一集', 'episodeNext');
            }
            return;
        }

        if (event.ctrlKey || event.metaKey || event.altKey) {
            return;
        }

        const key = String(event.key || '').toLowerCase();

        if (isSpaceShortcutKey(event) && event.repeat) {
            event.preventDefault();
            return;
        }

        if (event.repeat && ['k', 'm', 'f', 'w', 'd'].includes(key)) {
            event.preventDefault();
            return;
        }

        if (isSpaceShortcutKey(event)) {
            event.preventDefault();
            const willPlay = togglePlayerPlayback();
            if (willPlay === null) return;
            showShortcutHint(willPlay ? '播放' : '暂停', willPlay ? 'play' : 'pause');
            return;
        }

        switch (event.key) {
            case 'ArrowLeft':
                event.preventDefault();
                if (seekPlayerBy(-5) !== null) {
                    showShortcutHint('快退 5 秒', 'left');
                }
                return;
            case 'ArrowRight':
                event.preventDefault();
                if (seekPlayerBy(5) !== null) {
                    showShortcutHint('快进 5 秒', 'right');
                }
                return;
            case 'ArrowUp': {
                event.preventDefault();
                const volume = adjustPlayerVolume(SHORTCUT_VOLUME_STEP);
                if (volume !== null) {
                    showShortcutHint(`音量 ${(volume * 100).toFixed(0)}%`, 'volumeUp');
                }
                return;
            }
            case 'ArrowDown': {
                event.preventDefault();
                const volume = adjustPlayerVolume(-SHORTCUT_VOLUME_STEP);
                if (volume !== null) {
                    showShortcutHint(`音量 ${(volume * 100).toFixed(0)}%`, 'volumeDown');
                }
                return;
            }
        }

        switch (key) {
            case 'k': {
                event.preventDefault();
                const willPlay = togglePlayerPlayback();
                if (willPlay === null) return;
                showShortcutHint(willPlay ? '播放' : '暂停', willPlay ? 'play' : 'pause');
                return;
            }
            case 'm': {
                event.preventDefault();
                const muted = togglePlayerMuted();
                if (muted === null) return;
                showShortcutHint(muted ? '静音已开启' : '静音已关闭', muted ? 'mute' : 'volumeUp');
                return;
            }
            case 'f': {
                event.preventDefault();
                const isFullscreen = togglePlayerFullscreen();
                if (isFullscreen === null) return;
                showShortcutHint(isFullscreen ? '进入全屏' : '退出全屏', isFullscreen ? 'fullscreen' : 'fullscreenExit');
                return;
            }
            case 'w': {
                event.preventDefault();
                const isWebFullscreen = togglePlayerWebFullscreen();
                if (isWebFullscreen === null) return;
                showShortcutHint(
                    isWebFullscreen ? '进入网页全屏' : '退出网页全屏',
                    isWebFullscreen ? 'webFullscreen' : 'webFullscreenExit'
                );
                return;
            }
            case 'd': {
                event.preventDefault();
                const danmakuVisible = toggleDanmakuByShortcut();
                if (danmakuVisible === null) return;
                showShortcutHint(danmakuVisible ? '显示弹幕' : '隐藏弹幕', 'danmaku');
                return;
            }
            default:
                return;
        }
    };

    let cleaned = false;
    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        document.removeEventListener('keydown', onKeyDown);
        try {
            player.off?.('destroy', cleanup);
        } catch (error) {}
        if (playerShortcutCleanup === cleanup) {
            playerShortcutCleanup = null;
        }
    };

    document.addEventListener('keydown', onKeyDown);
    try {
        player.on?.('destroy', cleanup);
    } catch (error) {}
    playerShortcutCleanup = cleanup;
}

// 显示快捷键提示
function showShortcutHint(text, direction) {
    const hintElement = document.getElementById('shortcutHint');
    if (!hintElement) return;

    const textElement = document.getElementById('shortcutText');
    const iconElement = document.getElementById('shortcutIcon');

    // 🔥 使用 VideoPlayer 管理定时器
    if (videoPlayer) {
        videoPlayer.clearTimer('shortcutHint');
    } else if (shortcutHintTimeout) {
        clearTimeout(shortcutHintTimeout);
    }

    // 设置内容
    textElement.textContent = text;

    const icons = {
        left: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"></path>',
        right: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>',
        up: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7"></path>',
        down: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>',
        volumeUp: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7-7 7M3 12h18"></path>',
        volumeDown: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12H3m11-7-7 7 7 7"></path>',
        fullscreen: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5v-4m0 4h-4m4 0l-5-5"></path>',
        fullscreenExit: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 9V4H4m11 0h5v5m0 6v5h-5m-6 0H4v-5"></path>',
        webFullscreen: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16v12H4zM8 10h8"></path>',
        webFullscreenExit: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 8h12v8H6zM4 4h16v16H4z"></path>',
        play: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 3l14 9-14 9V3z"></path>',
        pause: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 5H6v14h4V5zm8 0h-4v14h4V5z"></path>',
        mute: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5 6 9H3v6h3l5 4V5zm5 4 5 5m0-5-5 5"></path>',
        danmaku: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 7h14v10H5zM8 11h8"></path>',
        episodePrev: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19V5m0 0-5 5m5-5 5 5"></path>',
        episodeNext: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 5v14m0 0-5-5m5 5 5-5"></path>'
    };
    iconElement.innerHTML = icons[direction] || '';

    // 🔥 强制重排，确保动画触发
    hintElement.classList.remove('show');
    void hintElement.offsetWidth;
    hintElement.classList.add('show');

    // 800ms后隐藏
    if (videoPlayer) {
        videoPlayer.setTimer('shortcutHint', () => {
            hintElement.classList.remove('show');
        }, 800);
    } else {
        shortcutHintTimeout = setTimeout(() => {
            hintElement.classList.remove('show');
        }, 800);
    }
}

// ============================================
// 🎬 VideoPlayer 类 - 统一资源管理
// ============================================
const playerLifecycle = {
    generation: 0,
    active: false,
    url: '',
    recovery: null,
    telemetry: null,
    timers: {
        init: null,
        recovery: null
    }
};

const PLAYER_RECOVERY_CHECK_INTERVAL_MS = 10000;
const PLAYER_RECOVERY_NO_PROGRESS_MS = 30000;
const PLAYER_RECOVERY_NETWORK_GRACE_MS = 60000;

function clearPlayerLifecycleTimer(name) {
    const handle = playerLifecycle.timers[name];
    if (handle !== null && handle !== undefined) {
        clearTimeout(handle);
        playerLifecycle.timers[name] = null;
    }
}

function clearPlayerLifecycleTimers() {
    Object.keys(playerLifecycle.timers).forEach(clearPlayerLifecycleTimer);
}

function beginPlayerLifecycle(videoUrl, reason = 'media-change') {
    videoPlayer?.startupBuffer?.dispose('generation-change');
    clearPlayerLifecycleTimers();
    playerLifecycle.generation += 1;
    playerLifecycle.active = true;
    playerLifecycle.url = String(videoUrl || '');
    playerLifecycle.startupFinished = false;
    const now = Date.now();
    playerLifecycle.recovery = {
        generation: playerLifecycle.generation,
        url: playerLifecycle.url,
        armed: false,
        suspended: false,
        completed: false,
        attempts: 0,
        playbackStarted: false,
        intentionallyPaused: false,
        armedAt: now,
        lastProgressAt: now,
        lastReadyState: 0,
        lastCurrentTime: 0,
        lastBufferedEnd: 0,
        reason: '',
    };
    playerLifecycle.telemetry = null;
    window.LibertyDebug.log('[PlayerLifecycle] begin', {
        reason,
        generation: playerLifecycle.generation
    });
    return {
        generation: playerLifecycle.generation,
        url: playerLifecycle.url
    };
}

function invalidatePlayerLifecycle(reason = 'destroy') {
    videoPlayer?.startupBuffer?.dispose(reason);
    clearPlayerLifecycleTimers();
    playerLifecycle.generation += 1;
    playerLifecycle.active = false;
    playerLifecycle.url = '';
    playerLifecycle.recovery = null;
    playerLifecycle.telemetry = null;
    window.LibertyDebug.log('[PlayerLifecycle] invalidate', {
        reason,
        generation: playerLifecycle.generation
    });
}

function isCurrentPlayerLifecycle(ownership) {
    return Boolean(
        ownership &&
        playerLifecycle.active &&
        ownership.generation === playerLifecycle.generation &&
        ownership.url === playerLifecycle.url &&
        ownership.url === String(currentVideoUrl || '')
    );
}

function setPlayerLifecycleTimer(name, ownership, callback, delay) {
    clearPlayerLifecycleTimer(name);
    const handle = setTimeout(() => {
        if (playerLifecycle.timers[name] === handle) {
            playerLifecycle.timers[name] = null;
        }
        if (!isCurrentPlayerLifecycle(ownership)) return;
        callback();
    }, delay);
    playerLifecycle.timers[name] = handle;
    return handle;
}

function recordPlayerTelemetry(ownership, type, fields = {}) {
    if (!isCurrentPlayerLifecycle(ownership)) return false;
    return Boolean(playerLifecycle.telemetry?.record?.(type, fields));
}

function attachPlayerLifecycleOwnership(videoUrl, ownership) {
    if (!videoPlayer || !isCurrentPlayerLifecycle(ownership)) return;
    videoPlayer.lifecycleGeneration = ownership.generation;
    videoPlayer.lifecycleOwnership = ownership;
    playerLifecycle.telemetry = window.LibertyUtils?.playbackTelemetry?.create?.({
        generation: ownership.generation,
        mediaType: 'hls.js-or-native',
        mediaUrl: videoUrl,
        isCurrent: () => isCurrentPlayerLifecycle(ownership),
    }) || null;
    videoPlayer.telemetry = playerLifecycle.telemetry;
    if (videoPlayer.art?.video) setupStartupBuffer(videoPlayer.art.video, ownership);
}

function isStartupBufferEnabled() {
    // Opt-in until real CDN and Safari/gesture acceptance is complete.
    try { return localStorage.getItem('libertyStartupBufferEnabled') === 'true'; }
    catch (error) { return false; }
}

function setupStartupBuffer(video, ownership) {
    const owner = videoPlayer;
    if (!owner || !video || !isCurrentPlayerLifecycle(ownership)) return null;
    if (owner.startupBuffer?.generation === ownership.generation) return owner.startupBuffer;
    owner.startupBuffer?.dispose('source-change');
    owner.startupBuffer = null;
    const factory = window.LibertyUtils?.startupBuffer;
    if (!isStartupBufferEnabled() || isWatchRoomLaunch() || playerLifecycle.startupFinished
        || !factory?.supported(video)) return null;
    owner.startupBuffer = factory.create({
        video,
        generation: ownership.generation,
        mode: Hls.isSupported() ? 'hls.js' : 'native',
        isCurrent: () => videoPlayer === owner && owner.art?.video === video
            && isCurrentPlayerLifecycle(ownership),
        telemetry: owner.telemetry,
        onState: ({ state, intent, completionReason }) => {
            if (state === 'completed' || state === 'cancelled') playerLifecycle.startupFinished = true;
            const loading = document.getElementById('player-loading');
            if (loading && (state === 'waiting' || state === 'ready')) {
                loading.style.display = intent ? 'flex' : 'none';
            }
            if (loading && state === 'cancelled' && completionReason === 'play-rejected') {
                loading.style.display = 'none';
            }
            if (loading && state === 'completed') loading.style.display = 'none';
            // Reflect pending intent on the existing play/pause control; no
            // synthetic video:playing event or replacement control is needed.
            if (state !== 'completed') {
                const root = owner.art?.template?.$player;
                const playIcon = root?.querySelector('.art-control-playAndPause .art-icon-play');
                const pauseIcon = root?.querySelector('.art-control-playAndPause .art-icon-pause');
                const pending = intent && (state === 'waiting' || state === 'ready');
                if (playIcon && pauseIcon) {
                    playIcon.style.display = pending ? 'none' : 'inline-flex';
                    pauseIcon.style.display = pending ? 'inline-flex' : 'none';
                }
            }
        },
        onNoData: () => {
            if (!owner.startupBuffer?.snapshot().userPaused) {
                const recovery = getPlayerRecoveryState(ownership);
                if (recovery) recovery.intentionallyPaused = false;
                scheduleCurrentPlayerRecovery(ownership.url, ownership, 'startup-no-playable-data');
            }
        },
    });
    return owner.startupBuffer;
}

function switchPlayerSource(url, ownership) {
    attachPlayerLifecycleOwnership(url, ownership);
    const owner = videoPlayer;
    const startup = owner?.startupBuffer;
    window.isSwitchingVideo = true;
    if (owner) owner.isSwitchingSource = true;
    try {
        if (startup) startup.duringSwitch(() => { art.switch = url; });
        else art.switch = url;
    } finally {
        if (owner) owner.isSwitchingSource = false;
    }
}

function getPlayerRecoveryState(ownership) {
    const recovery = playerLifecycle.recovery;
    if (!isCurrentPlayerLifecycle(ownership) || !recovery) return null;
    if (recovery.generation !== ownership.generation || recovery.url !== ownership.url) return null;
    return recovery;
}

function getCurrentMediaElement() {
    return videoPlayer?.art?.video || videoPlayer?.video || null;
}

function getBufferedEnd(video) {
    if (!video?.buffered || video.buffered.length === 0) return 0;
    try {
        return Number(video.buffered.end(video.buffered.length - 1)) || 0;
    } catch (error) {
        return 0;
    }
}

function getPlayerMediaSnapshot(video = getCurrentMediaElement()) {
    const currentTime = Number(video?.currentTime);
    return {
        paused: Boolean(video?.paused),
        ended: Boolean(video?.ended),
        readyState: Number(video?.readyState) || 0,
        networkState: Number(video?.networkState) || 0,
        currentTime: Number.isFinite(currentTime) ? currentTime : 0,
        bufferedEnd: getBufferedEnd(video),
    };
}

function notePlayerLifecycleProgress(ownership, signal, snapshot = null) {
    const recovery = getPlayerRecoveryState(ownership);
    if (!recovery) return false;
    const media = snapshot || getPlayerMediaSnapshot();
    const readyAdvanced = media.readyState > recovery.lastReadyState;
    const timeAdvanced = media.currentTime > recovery.lastCurrentTime + 0.25;
    const bufferAdvanced = media.bufferedEnd > recovery.lastBufferedEnd + 0.25;
    const explicitProgress = [
        'manifest-loading',
        'manifest-loaded',
        'manifest-parsed',
        'fragment-loading',
        'fragment-loaded',
        'fragment-buffered',
        'loadedmetadata',
        'loadeddata',
        'canplay',
        'playing',
    ].includes(signal);

    recovery.lastReadyState = Math.max(recovery.lastReadyState, media.readyState);
    recovery.lastCurrentTime = Math.max(recovery.lastCurrentTime, media.currentTime);
    recovery.lastBufferedEnd = Math.max(recovery.lastBufferedEnd, media.bufferedEnd);
    if (explicitProgress || readyAdvanced || timeAdvanced || bufferAdvanced) {
        recovery.lastProgressAt = Date.now();
        recovery.suspended = false;
        recordPlayerTelemetry(ownership, 'playback-progress', {
            signal,
            readyState: media.readyState,
            networkState: media.networkState,
            bufferSeconds: Math.max(0, media.bufferedEnd - media.currentTime),
        });
        return true;
    }
    return false;
}

function completePlayerRecovery(ownership, reason) {
    const recovery = getPlayerRecoveryState(ownership);
    if (!recovery) return;
    recovery.armed = false;
    recovery.suspended = false;
    recovery.completed = true;
    clearPlayerLifecycleTimer('recovery');
    recordPlayerTelemetry(ownership, 'recovery-complete', {
        recoveryReason: reason,
        recoveryOutcome: 'progress',
    });
}

function suspendPlayerRecovery(ownership, reason) {
    const recovery = getPlayerRecoveryState(ownership);
    if (!recovery) return;
    recovery.armed = false;
    recovery.suspended = true;
    clearPlayerLifecycleTimer('recovery');
    recordPlayerTelemetry(ownership, 'recovery-suspended', {
        recoveryReason: reason,
        recoveryOutcome: 'intentional-pause',
    });
}

function schedulePlayerRecoveryCheck(videoUrl, ownership) {
    setPlayerLifecycleTimer('recovery', ownership, () => {
        const recovery = getPlayerRecoveryState(ownership);
        if (!recovery || !recovery.armed || recovery.attempts > 0) return;

        const snapshot = getPlayerMediaSnapshot();
        notePlayerLifecycleProgress(ownership, 'watchdog-snapshot', snapshot);

        if (snapshot.ended) {
            completePlayerRecovery(ownership, 'media-ended');
            return;
        }
        if (snapshot.paused && recovery.intentionallyPaused) {
            suspendPlayerRecovery(ownership, 'media-paused');
            return;
        }

        const bufferAhead = Math.max(0, snapshot.bufferedEnd - snapshot.currentTime);
        if (snapshot.readyState >= 3 && bufferAhead > 0.25) {
            completePlayerRecovery(ownership, 'playable-buffer');
            return;
        }

        const now = Date.now();
        const noProgressFor = now - recovery.lastProgressAt;
        const armedFor = now - recovery.armedAt;
        if (noProgressFor < PLAYER_RECOVERY_NO_PROGRESS_MS) {
            schedulePlayerRecoveryCheck(videoUrl, ownership);
            return;
        }
        if (snapshot.networkState === 2 && armedFor < PLAYER_RECOVERY_NETWORK_GRACE_MS) {
            schedulePlayerRecoveryCheck(videoUrl, ownership);
            return;
        }

        recovery.attempts += 1;
        recovery.armed = false;
        recordPlayerTelemetry(ownership, 'recovery-attempt', {
            recoveryAttempt: recovery.attempts,
            recoveryReason: recovery.reason || 'no-meaningful-progress',
            recoveryOutcome: 'reinitialize-current-source',
            readyState: snapshot.readyState,
            networkState: snapshot.networkState,
            bufferSeconds: bufferAhead,
        });
        window.LibertyDebug.warn('[PlayerRecovery] bounded reinitialize after no meaningful progress', {
            generation: ownership.generation,
            reason: recovery.reason || 'no-meaningful-progress',
        });
        // Keep the same ownership generation so this one recovery attempt
        // cannot create a fresh watchdog budget and loop indefinitely.
        initPlayer.lastInitializedGeneration = null;
        initPlayer(videoUrl, ownership);
    }, PLAYER_RECOVERY_CHECK_INTERVAL_MS);
}

function scheduleCurrentPlayerRecovery(videoUrl, ownership, reason = 'source-loading') {
    const recovery = getPlayerRecoveryState(ownership);
    if (!recovery || recovery.attempts > 0) return;
    if (!recovery.armed) {
        const now = Date.now();
        recovery.armed = true;
        recovery.suspended = false;
        recovery.completed = false;
        recovery.armedAt = now;
        recovery.lastProgressAt = now;
        recovery.reason = reason;
    }
    schedulePlayerRecoveryCheck(videoUrl, ownership);
}

function bindPlayerRecoverySignals(video, ownership) {
    if (!videoPlayer || !video) return;
    const owner = videoPlayer;
    let stallStartedAt = 0;
    let stallCount = 0;

    const currentOwnership = () => owner.lifecycleOwnership || ownership;
    const listen = (type, handler) => {
        owner.addEventListener(video, type, (event) => {
            // An already queued callback can survive listener removal. It may
            // follow this instance across a source switch, never another
            // instance or a detached video target.
            if (videoPlayer !== owner || getCurrentMediaElement() !== video) return;
            if (!isCurrentPlayerLifecycle(currentOwnership())) return;
            handler(event);
        });
    };
    const recordMediaState = (type, extra = {}) => {
        recordPlayerTelemetry(currentOwnership(), type, {
            readyState: Number(video.readyState) || 0,
            networkState: Number(video.networkState) || 0,
            bufferSeconds: window.LibertyUtils?.playbackTelemetry?.bufferSeconds?.(video) || 0,
            ...extra,
        });
    };
    const finishStall = (signal) => {
        if (stallStartedAt > 0) {
            recordMediaState('stall-ended', {
                signal,
                stallCount,
                stallDurationMs: Date.now() - stallStartedAt,
            });
            stallStartedAt = 0;
        }
    };

    ['loadedmetadata', 'loadeddata'].forEach((type) => {
        listen(type, () => {
            notePlayerLifecycleProgress(currentOwnership(), type);
            recordMediaState(type);
        });
    });
    ['canplay', 'playing'].forEach((type) => {
        listen(type, () => {
            const activeOwnership = currentOwnership();
            const recovery = getPlayerRecoveryState(activeOwnership);
            if (recovery && type === 'playing') {
                recovery.playbackStarted = true;
                recovery.intentionallyPaused = false;
            }
            notePlayerLifecycleProgress(activeOwnership, type);
            finishStall(type);
            completePlayerRecovery(activeOwnership, type);
            recordMediaState(type);
        });
    });
    listen('progress', () => {
        notePlayerLifecycleProgress(currentOwnership(), 'progress');
    });
    listen('timeupdate', () => {
        notePlayerLifecycleProgress(currentOwnership(), 'timeupdate');
    });
    ['waiting', 'stalled'].forEach((type) => {
        listen(type, () => {
            if (video.paused || video.ended) return;
            if (stallStartedAt === 0) {
                stallStartedAt = Date.now();
                stallCount += 1;
            }
            recordMediaState(type, { stallCount });
            const activeOwnership = currentOwnership();
            scheduleCurrentPlayerRecovery(activeOwnership.url, activeOwnership, type);
        });
    });
    listen('play', () => {
        const activeOwnership = currentOwnership();
        const recovery = getPlayerRecoveryState(activeOwnership);
        if (recovery) recovery.intentionallyPaused = false;
        if ((Number(video.readyState) || 0) < 3) {
            scheduleCurrentPlayerRecovery(activeOwnership.url, activeOwnership, 'play-without-buffer');
        }
    });
    listen('pause', () => {
        if (owner.isSwitchingSource) return;
        const startup = owner.startupBuffer?.snapshot();
        if (startup && !startup.userPaused && ['idle', 'waiting', 'ready'].includes(startup.state)) return;
        finishStall('pause');
        const activeOwnership = currentOwnership();
        const recovery = getPlayerRecoveryState(activeOwnership);
        if (recovery) recovery.intentionallyPaused = true;
        suspendPlayerRecovery(activeOwnership, 'intentional-pause');
    });
    listen('ended', () => {
        finishStall('ended');
        completePlayerRecovery(currentOwnership(), 'media-ended');
    });
    listen('error', () => {
        recordMediaState('media-error', {
            errorDetails: String(video.error?.code || 'media-error'),
            fatal: true,
        });
        if (!video.paused && !video.ended) {
            const activeOwnership = currentOwnership();
            scheduleCurrentPlayerRecovery(activeOwnership.url, activeOwnership, 'media-error');
        }
    });
}

class VideoPlayer {
    constructor(containerId, config = {}) {
        // 核心实例
        this.art = null;
        this.hls = null;

        // 定时器管理
        this.timers = {
            progressSave: null,
            saveProgress: null,
            autoCleanup: null,
            hlsBufferCheck: null,
            seekDebounce: null,
            autoSaveHistory: null,
            restoreDanmu: null,
            shortcutHint: null,
            longPress: null
        };

        // 事件监听器管理
        this.eventListeners = new Map();
        this.artEventListeners = [];
        this.hlsEventListeners = [];

        // 防息屏管理
        this.wakeLock = {
            instance: null,
            noSleepVideo: null
        };

        // HLS 缓冲管理变量
        this.hlsBufferState = {
            lastBufferCheck: 0,
            lastCleanupTime: 0,
            pauseStartTime: 0
        };

        // 状态管理
        this.state = {
            currentUrl: '',
            episodeIndex: 0,
            isPlaying: false,
            hasEnded: false,
            isInitializing: false
        };

        // 配置
        this.config = {
            containerId,
            autoplay: true,
            volume: 0.8,
            ...config
        };
    }

    // ============================================
    // 定时器管理方法
    // ============================================
    setTimer(name, callback, delay, isInterval = false) {
        this.clearTimer(name);
        this.timers[name] = isInterval 
            ? setInterval(callback, delay)
            : setTimeout(callback, delay);
        return this.timers[name];
    }

    clearTimer(name) {
        if (this.timers[name]) {
            clearTimeout(this.timers[name]);
            clearInterval(this.timers[name]);
            this.timers[name] = null;
        }
    }

    clearAllTimers() {
        Object.keys(this.timers).forEach(key => this.clearTimer(key));
    }

    // ============================================
    // 事件监听器管理方法
    // ============================================
    addEventListener(target, event, handler, options) {
        target.addEventListener(event, handler, options);

        const key = `${target.constructor.name}_${event}`;
        if (!this.eventListeners.has(key)) {
            this.eventListeners.set(key, []);
        }
        this.eventListeners.get(key).push({ target, event, handler, options });
    }

    removeAllEventListeners() {
        for (const listeners of this.eventListeners.values()) {
            listeners.forEach(({ target, event, handler, options }) => {
                try {
                    target.removeEventListener(event, handler, options);
                } catch (e) {
                    console.warn('移除监听器失败:', e);
                }
            });
        }
        this.eventListeners.clear();
    }

    addHlsEventListener(target, event, handler) {
        target.on(event, handler);
        this.hlsEventListeners.push({ target, event, handler });
    }

    removeHlsEventListeners(target = null) {
        const retained = [];
        this.hlsEventListeners.forEach((entry) => {
            if (target && entry.target !== target) {
                retained.push(entry);
                return;
            }
            try {
                entry.target.off(entry.event, entry.handler);
            } catch (error) {}
        });
        this.hlsEventListeners = retained;
    }

    addArtEventListener(target, event, handler) {
        target.on(event, handler);
        this.artEventListeners.push({ target, event, handler });
    }

    removeArtEventListeners(target = null) {
        const retained = [];
        this.artEventListeners.forEach((entry) => {
            if (target && entry.target !== target) {
                retained.push(entry);
                return;
            }
            try {
                entry.target.off(entry.event, entry.handler);
            } catch (error) {}
        });
        this.artEventListeners = retained;
    }

    // ============================================
    // 防息屏管理方法
    // ============================================
    async requestWakeLock() {
        if (!('wakeLock' in navigator)) {
            window.LibertyDebug.log('ℹ️ 浏览器不支持 Wake Lock，启用备用方案');
            this.enableNoSleepFallback();
            return;
        }

        if (this.wakeLock.instance !== null) return;

        try {
            this.wakeLock.instance = await navigator.wakeLock.request('screen');
            window.LibertyDebug.log('防息屏已激活');

            this.addEventListener(this.wakeLock.instance, 'release', () => {
                this.wakeLock.instance = null;
                if (this.art?.playing) {
                    this.enableNoSleepFallback();
                }
            });
        } catch (err) {
            console.warn(`⚠️ Wake Lock 失败 (${err.name})，启用备用方案`);
            this.enableNoSleepFallback();
        }
    }

    releaseWakeLock() {
        if (this.wakeLock.instance !== null) {
            this.wakeLock.instance.release().catch(() => {});
            this.wakeLock.instance = null;
        }
        this.disableNoSleepFallback();
    }

    enableNoSleepFallback() {
        // 桌面端浏览器原生视频播放已具备防息屏能力，禁止额外创建隐藏 H.264 循环视频争抢硬件解码器
        if (!isMobileDevice) return;

        if (this.wakeLock.noSleepVideo) {
            if (this.wakeLock.noSleepVideo.paused) {
                this.wakeLock.noSleepVideo.play().catch(() => {});
            }
            return;
        }

        if (!this.art?.video) return;

        const hasAudio = this.art.video.mozHasAudio || 
                         Boolean(this.art.video.webkitAudioDecodedByteCount) ||
                         (this.art.video.audioTracks && this.art.video.audioTracks.length > 0);

        if (hasAudio) return;

        this.wakeLock.noSleepVideo = document.createElement('video');
        this.wakeLock.noSleepVideo.setAttribute('playsinline', '');
        this.wakeLock.noSleepVideo.setAttribute('loop', '');
        this.wakeLock.noSleepVideo.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;z-index:-1;';
        this.wakeLock.noSleepVideo.src = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAAIZnJlZQAAAu1tZGF0AAACrgYF//+q3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE0OCByMjY0MyA1YzY1NzA0IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAxNSAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0zIGJfcHlyYW1pZD0yIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTI1MCBrZXlpbnRfbWluPTI1IHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9NDAgcmM9Y3JmIG1idHJlZT0xIGNyZj0yMy4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4wMACAAAAAD2WIhAA3//728P4FNjuZQQAAAu5tb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAAZAABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACGHRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAAZAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAgAAAAIAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAAGQAAAAAAAEAAAAAAZBtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAACgAAAAEAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAE7bWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAA+3N0YmwAAACXc3RzZAAAAAAAAAABAAAAh2F2YzEAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAgACAEgAAABIAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY//8AAAAxYXZjQwFkAAr/4QAYZ2QACqzZQbCWhAAAAwAEAAADAFA8SJZYAQAGaOvjyyLAAAAAGHN0dHMAAAAAAAAAAQAAAAEAAAQAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAABRzdHN6AAAAAAAAAAAAAAABAAAAaAAAABRzdGNvAAAAAAAAAAEAAAAsAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWpdG9vAAAAHWRhdGEAAAABAAAAAExhdmY1Ni40MC4xMDE=';
        this.wakeLock.noSleepVideo.volume = 0.01;

        this.addEventListener(this.wakeLock.noSleepVideo, 'error', () => {
            console.warn('NoSleep video 加载失败');
            if (this.wakeLock.noSleepVideo?.parentNode) {
                this.wakeLock.noSleepVideo.remove();
            }
            this.wakeLock.noSleepVideo = null;
        });

        document.body.appendChild(this.wakeLock.noSleepVideo);
        this.wakeLock.noSleepVideo.play().catch((e) => {
            console.warn('NoSleep video 播放失败:', e);
            if (this.wakeLock.noSleepVideo?.parentNode) {
                this.wakeLock.noSleepVideo.remove();
            }
            this.wakeLock.noSleepVideo = null;
        });
    }

    disableNoSleepFallback() {
        if (this.wakeLock.noSleepVideo) {
            try {
                this.wakeLock.noSleepVideo.pause();
                this.wakeLock.noSleepVideo.removeAttribute('src');
                this.wakeLock.noSleepVideo.load();
                if (this.wakeLock.noSleepVideo.parentNode) {
                    this.wakeLock.noSleepVideo.remove();
                }
            } catch (e) {
                console.warn('清理 NoSleep video 失败:', e);
            } finally {
                this.wakeLock.noSleepVideo = null;
            }
        }
    }

    // ============================================
    // HLS 销毁方法
    // ============================================
    destroyHls() {
        if (this.hls) {
            try {
                this.removeHlsEventListeners(this.hls);

                this.hls.stopLoad();
                this.hls.detachMedia();
                this.hls.destroy();
                window.LibertyDebug.log('✅ HLS 实例已完全销毁');
            } catch (e) {
                console.error('HLS 销毁失败:', e);
            } finally {
                this.hls = null;
            }
        }

        // 重置 HLS 缓冲管理变量
        this.hlsBufferState = {
            lastBufferCheck: 0,
            lastCleanupTime: 0,
            pauseStartTime: 0
        };
    }

    // ============================================
    // ArtPlayer 销毁方法
    // ============================================
    destroyArtPlayer() {
        if (this.art) {
            try {
                this.removeArtEventListeners(this.art);

                if (this.art.video) {
                    this.art.video.pause();
                    this.art.video.removeAttribute('src');
                    this.art.video.load();
                }

                this.art.destroy();
                window.LibertyDebug.log('✅ 播放器已完全销毁');
            } catch (e) {
                console.error('播放器销毁失败:', e);
            } finally {
                this.art = null;
            }
        }
    }

    // ============================================
    // 调试辅助方法
    // ============================================
    getStatus() {
        return {
            hasArt: !!this.art,
            hasHls: !!this.hls,
            timers: Object.keys(this.timers).filter(key => this.timers[key] !== null),
            eventListenersCount: this.eventListeners.size,
            wakeLockActive: !!this.wakeLock.instance,
            noSleepActive: !!this.wakeLock.noSleepVideo
        };
    }

    logStatus() {
        console.table(this.getStatus());
    }

    // ============================================
    // 统一销毁方法
    // ============================================
    destroy(options = {}) {
        this.startupBuffer?.dispose('player-destroy');
        if (!options.preserveLifecycle) {
            invalidatePlayerLifecycle('video-player-destroy');
        }
        window.LibertyDebug.log('🧹 VideoPlayer 开始销毁...');
        danmuReloadToken += 1;
        cancelDanmakuRequest('player-destroy');

        cleanupPlayerShortcuts();
        this.clearAllTimers();
        this.removeAllEventListeners();
        this.removeHlsEventListeners();
        this.removeArtEventListeners();
        cleanupMobileOrientationFullscreen();
        cleanupMobileTouchInputHandlers();
        cleanupLongPressHandlers();
        this.releaseWakeLock();
        this.destroyHls();
        this.destroyArtPlayer();

        // 只清理挂在 #player 容器下的残留 video，不动全局
		const playerContainer = document.getElementById('player');
		if (playerContainer) {
			const orphanVideos = playerContainer.querySelectorAll('video');
			orphanVideos.forEach((video) => {
				try {
					video.pause();
					video.removeAttribute('src');
					video.load();
					setTimeout(() => {
						if (video.parentNode) video.remove();
					}, 50);
				} catch (e) {
					console.error('清理视频元素失败:', e);
				}
			});
		}

        window.LibertyDebug.log('✅ VideoPlayer 销毁完成');
    }
}

// 全局 VideoPlayer 实例
let videoPlayer = null;

// 初始化播放器
function initPlayer(videoUrl, existingOwnership = null) {
    const ownership = existingOwnership === null
        ? beginPlayerLifecycle(videoUrl, 'init-player')
        : existingOwnership;
    if (!isCurrentPlayerLifecycle(ownership)) return;

    // 🔥 使用 VideoPlayer 类管理实例
    if (videoPlayer) {
        window.LibertyDebug.log('🔄 销毁旧播放器实例');
        const status = videoPlayer.getStatus();
        window.LibertyDebug.log('旧实例状态:', status);
        videoPlayer.destroy({ preserveLifecycle: true });
        videoPlayer = null;

        // 🔥 销毁后等待 100ms，确保资源完全释放
        setPlayerLifecycleTimer(
            'init',
            ownership,
            () => initPlayerInternal(videoUrl, ownership),
            100
        );
        return;
    }

    initPlayerInternal(videoUrl, ownership);
}

// 内部初始化函数
function initPlayerInternal(videoUrl, ownership) {
    if (!isCurrentPlayerLifecycle(ownership)) return;
    if (initPlayer.lastInitializedGeneration === ownership.generation) return;

    window.LibertyDebug.log('🎬 开始初始化播放器...');

    if (!videoUrl) {
        return
    }
    initPlayer.lastInitializedGeneration = ownership.generation;

    const shouldDisableAutoplayForWatchRoom = isWatchRoomLaunch();
    if (shouldDisableAutoplayForWatchRoom) {
        window.LibertyDebug.log('[WatchRoom] watch room launch detected, disable initial autoplay', {
            role: getWatchRoomLaunchRole()
        });
    }

    // ===== 🔥 创建新的 VideoPlayer 实例 =====
    videoPlayer = new VideoPlayer('player', {
        autoplay: !shouldDisableAutoplayForWatchRoom,
        volume: 0.8
    });
    attachPlayerLifecycleOwnership(videoUrl, ownership);

    // ✅ 在这里添加移动端检测
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

    // 🎬 面向采集站 CDN 抖动的稳健 HLS 配置（秒开优先 + 大前向缓冲 + HLS.js v1.5 原生加载策略）
    const hlsConfig = {
        debug: false,
        loader: adFilteringEnabled ? CustomHlsJsLoader : Hls.DefaultConfig.loader,
        enableWorker: true,
        lowLatencyMode: false,

        // 适度扩大前向缓冲与最大缓冲上限，抵抗晚高峰慢速/抖动节点
        backBufferLength: isMobileDevice ? 30 : 60,
        maxBufferLength: isMobileDevice ? 30 : 60,
        maxMaxBufferLength: isMobileDevice ? 60 : 120,
        maxBufferSize: isMobileDevice
            ? 50 * 1000 * 1000   // 移动端 50MB
            : 100 * 1000 * 1000, // 桌面端 100MB
        maxBufferHole: 0.8,              // 容忍采集站常见 0.4~0.7s PTS 缝隙，减少假卡顿
        nudgeOffset: 0.2,
        nudgeMaxRetry: 6,
        startFragPrefetch: true,         // 预拉取下一个分片，降低起播后二次卡顿
        maxStarvationDelay: 4,
        maxLoadingDelay: 4,

        // HLS.js v1.5 原生加载策略：保留 120s 完整分片下载窗口，避免慢 CDN 下大体积 1080P 分片被中途掐断
        manifestLoadPolicy: {
            default: {
                maxTimeToFirstByteMs: 15000,
                maxLoadTimeMs: 25000,
                timeoutRetry: { maxNumRetry: 3, retryDelayMs: 500, maxRetryDelayMs: 4000 },
                errorRetry: { maxNumRetry: 3, retryDelayMs: 600, maxRetryDelayMs: 6000 },
            },
        },
        playlistLoadPolicy: {
            default: {
                maxTimeToFirstByteMs: 15000,
                maxLoadTimeMs: 25000,
                timeoutRetry: { maxNumRetry: 3, retryDelayMs: 500, maxRetryDelayMs: 4000 },
                errorRetry: { maxNumRetry: 4, retryDelayMs: 600, maxRetryDelayMs: 6000 },
            },
        },
        fragLoadPolicy: {
            default: {
                maxTimeToFirstByteMs: 15000,
                maxLoadTimeMs: 120000,
                timeoutRetry: { maxNumRetry: 4, retryDelayMs: 500, maxRetryDelayMs: 4000 },
                errorRetry: { maxNumRetry: 6, retryDelayMs: 800, maxRetryDelayMs: 8000 },
            },
        },

        startLevel: -1,
        abrEwmaDefaultEstimate: 2000000,
        abrBandWidthFactor: 0.9,
        abrBandWidthUpFactor: 0.7,
        abrMaxWithRealBitrate: true,
        stretchShortVideoTrack: true,
        appendErrorMaxRetry: 4,
        liveSyncDurationCount: 3,
        liveDurationInfinity: false,
    };

    // Create new ArtPlayer instance
    art = new Artplayer({
        container: '#player',
        url: videoUrl,
        type: 'm3u8',
        title: currentVideoTitle,
        volume: 0.8,
        isLive: false,
        muted: false,
        autoplay: !shouldDisableAutoplayForWatchRoom && !isStartupBufferEnabled(),
        pip: true,
        autoSize: false,
        autoMini: !isMobileDevice,
        screenshot: true,
        setting: true,
        loop: false,
        flip: false,
        playbackRate: true,
        aspectRatio: false,
        fullscreen: true,
        fullscreenWeb: !isMobileDevice, // ✅ 移动端禁用网页全屏，桌面端启用
        subtitleOffset: false,
        miniProgressBar: true,
        mutex: true,
        backdrop: false,
        playsInline: true,
        autoPlayback: false,
        airplay: true,
        hotkey: false,
        theme: '#23ade5',
        lang: navigator.language.toLowerCase(),
        moreVideoAttr: {
            crossOrigin: 'anonymous',
            playsInline: true,
            'webkit-playsinline': 'true',
            'x5-playsinline': 'true',
            'x5-video-player-type': 'h5',
        },
        plugins: [
			// 修改后
			artplayerPluginDanmuku({
				danmuku: [],
				speed: danmuDisplayConfig.speed,
				opacity: danmuDisplayConfig.opacity,
				fontSize: danmuDisplayConfig.fontSize || getDanmuDefaultFontSize(),
				color: danmuDisplayConfig.color,
				mode: danmuDisplayConfig.mode,
				modes: [0, 1, 2],
				margin: getDanmuTrackMargin(),
				visible: isDanmuUserVisibleEnabled(),
				MARGIN: {
					min: 0,
					max: DANMU_DISPLAY_AREA_OPTIONS.length - 1,
					steps: getDanmuDisplayAreaSteps(),
				},
				antiOverlap: true,
				useWorker: true,
				synchronousPlayback: true,
				filter: () => true,
				lockTime: 5,
				maxLength: 100,
				theme: 'light',
			}),
		],
        customType: {
            m3u8: function (video, url) {
                const hlsOwnership = videoPlayer?.lifecycleOwnership || ownership;
                // 防止 ArtPlayer 异步 url setter 在快速切集时把过期的旧剧集重新挂载
                if (!videoPlayer || !isCurrentPlayerLifecycle(hlsOwnership) || (currentVideoUrl && url !== currentVideoUrl)) {
                    return;
                }

                applyInlineVideoAttributes(video);
                // ===== 彻底清理旧 HLS 实例与单集定时提示 =====
                videoPlayer.clearTimer('slowLoadHint');
                if (currentHls) {
                    try {
                        videoPlayer.removeHlsEventListeners(currentHls);
                        currentHls.stopLoad();
                        currentHls.detachMedia();
                        currentHls.destroy();
                        window.LibertyDebug.log('✅ HLS 实例已完全销毁');
                    } catch (e) {
                        console.error('HLS销毁失败:', e);
                    } finally {
                        currentHls = null;
                        if (videoPlayer) videoPlayer.hls = null;
                    }
                }

                // 创建新的HLS实例（必须先注册全部监听器，待 MEDIA_ATTACHED 就绪后再 loadSource，防止切集 MSE 死锁）
                const hls = new Hls(hlsConfig);
                currentHls = hls;
                videoPlayer.hls = hls;
                setupStartupBuffer(video, hlsOwnership);

                let errorDisplayed = false;
                let errorCount = 0;
                videoPlayer._playbackStarted = false;
                let bufferAppendErrorCount = 0;
                let manifestStartedAt = 0;
                let networkRecoveryCount = 0;
                let lastNetworkRecoveryAt = 0;
                let mediaRecoveryCount = 0;
                let lastMediaRecoveryAt = 0;
                let bufferAppendRecoveryAttempted = false;
                let lastStallNudgeAt = 0;
                let sourceLoaded = false;
                const MAX_NETWORK_RECOVERIES = 4;
                const MAX_MEDIA_RECOVERIES = 3;
                const RECOVERY_COOLDOWN_MS = 8000;

                const addObservedHlsListener = (eventName, handler) => {
                    if (eventName) videoPlayer.addHlsEventListener(hls, eventName, (...args) => {
                        if (!isCurrentPlayerLifecycle(hlsOwnership) || currentHls !== hls) return;
                        handler(...args);
                    });
                };

                const loadingOverlayEl = document.getElementById('player-loading');
                const errorOverlayEl = document.getElementById('error');
                const hideLoadingOverlay = () => {
                    videoPlayer?.clearTimer('slowLoadHint');
                    setPlayerLoadingOverlay(false);
                };
                const hideErrorOverlay = () => {
                    if (errorOverlayEl && errorOverlayEl.style.display !== 'none') {
                        errorOverlayEl.style.display = 'none';
                    }
                };

                // 单集 10 秒慢加载提示：切集时自动重置，绝不被上一集的旧定时器误触发
                videoPlayer.setTimer('slowLoadHint', () => {
                    if (!isCurrentPlayerLifecycle(hlsOwnership) || currentHls !== hls) return;
                    if (art && art.video && art.video.currentTime > 0) return;
                    const loadingElement = document.getElementById('player-loading');
                    if (loadingElement && loadingElement.style.display !== 'none') {
                        loadingElement.innerHTML = `
                            <div class="loading-spinner"></div>
                            <div>视频加载时间较长，请耐心等待...</div>
                            <div style="font-size: 12px; color: #aaa; margin-top: 10px;">如长时间无响应，请尝试其他视频源</div>
                        `;
                    }
                }, 10000);

                // 切集时只绑定一次 playing/timeupdate 覆盖层清理，避免重复叠加监听器
                if (!videoPlayer._overlayVideoListenersBound) {
                    videoPlayer._overlayVideoListenersBound = true;
                    videoPlayer.addEventListener(video, 'playing', function () {
                        if (videoPlayer) videoPlayer._playbackStarted = true;
                        window.isSwitchingVideo = false;
                        setPlayerLoadingOverlay(false);
                        const err = document.getElementById('error');
                        if (err && err.style.display !== 'none') err.style.display = 'none';
                        videoPlayer?.clearTimer('slowLoadHint');
                    });
                    videoPlayer.addEventListener(video, 'timeupdate', function () {
                        if (video.currentTime > 1) {
                            const err = document.getElementById('error');
                            if (err && err.style.display !== 'none') err.style.display = 'none';
                        }
                    });
                }

                addObservedHlsListener(Hls.Events.MEDIA_ATTACHED, () => {
                    window.isSwitchingVideo = false;
                    if (!sourceLoaded) {
                        sourceLoaded = true;
                        hls.loadSource(url);
                    }
                });
                addObservedHlsListener(Hls.Events.MANIFEST_LOADING, () => {
                    manifestStartedAt = Date.now();
                    notePlayerLifecycleProgress(hlsOwnership, 'manifest-loading');
                    recordPlayerTelemetry(hlsOwnership, 'manifest-loading', { state: 'loading' });
                });
                addObservedHlsListener(Hls.Events.MANIFEST_LOADED, (event, data) => {
                    notePlayerLifecycleProgress(hlsOwnership, 'manifest-loaded');
                    const durationMs = window.LibertyUtils?.playbackTelemetry?.loadingDuration?.(
                        data?.stats,
                        manifestStartedAt > 0 ? Date.now() - manifestStartedAt : null
                    );
                    recordPlayerTelemetry(hlsOwnership, 'manifest-loaded', {
                        state: 'loaded',
                        durationMs,
                    });
                });
                addObservedHlsListener(Hls.Events.FRAG_LOADING, (event, data) => {
                    notePlayerLifecycleProgress(hlsOwnership, 'fragment-loading');
                    recordPlayerTelemetry(hlsOwnership, 'fragment-loading', {
                        state: 'loading',
                        fragmentSequence: data?.frag?.sn ?? '',
                        level: data?.frag?.level ?? null,
                    });
                });
                addObservedHlsListener(Hls.Events.FRAG_BUFFERED, (event, data) => {
                    notePlayerLifecycleProgress(hlsOwnership, 'fragment-buffered');
                    videoPlayer?.startupBuffer?.progress();
                    recordPlayerTelemetry(hlsOwnership, 'fragment-buffered', {
                        ...window.LibertyUtils?.playbackTelemetry?.fragmentMetrics?.(data),
                        bufferSeconds: window.LibertyUtils?.playbackTelemetry?.bufferSeconds?.(video) || 0,
                    });
                });
                addObservedHlsListener(Hls.Events.LEVEL_SWITCHING, (event, data) => {
                    recordPlayerTelemetry(hlsOwnership, 'level-switching', { level: data?.level ?? null });
                });
                addObservedHlsListener(Hls.Events.LEVEL_SWITCHED, (event, data) => {
                    recordPlayerTelemetry(hlsOwnership, 'level-switched', { level: data?.level ?? null });
                });

                videoPlayer.addHlsEventListener(hls, Hls.Events.MANIFEST_PARSED, function () {
                    if (!isCurrentPlayerLifecycle(hlsOwnership) || currentHls !== hls) return;
                    notePlayerLifecycleProgress(hlsOwnership, 'manifest-parsed');
                    recordPlayerTelemetry(hlsOwnership, 'manifest-parsed', { state: 'parsed' });
                    if (isWatchRoomLaunch()) {
                        window.LibertyDebug.log('[WatchRoomAudit] skip hls manifest autoplay for watch room mode', {
                            role: getWatchRoomLaunchRole()
                        });
                        return;
                    }

                    const recovery = getPlayerRecoveryState(hlsOwnership);
                    if (recovery) recovery.intentionallyPaused = false;
                    const startup = videoPlayer?.startupBuffer;
                    const playback = startup ? startup.requestAutomaticPlay() : video.play();
                    if (playback && typeof playback.catch === 'function') {
                        playback.catch(() => {
                            // 若浏览器策略拦截自动播放，隐藏加载遮罩让用户可直接点播放键
                            hideLoadingOverlay();
                        });
                    }
                });

                videoPlayer.addHlsEventListener(hls, Hls.Events.ERROR, function (event, data) {
                    if (!isCurrentPlayerLifecycle(hlsOwnership) || currentHls !== hls) return;
                    // 增加错误计数
                    errorCount++;
                    recordPlayerTelemetry(hlsOwnership, 'hls-error', {
                        errorType: String(data?.type || 'unknown'),
                        errorDetails: String(data?.details || 'unknown'),
                        fatal: Boolean(data?.fatal),
                        retryCount: errorCount,
                    });

                    // 处理bufferAppendError
                    if (data.details === 'bufferAppendError') {
                        bufferAppendErrorCount++;
                        // 如果视频已经开始播放，则忽略这个错误
                        if (videoPlayer?._playbackStarted) {
                            return;
                        }

                        // 如果出现多次bufferAppendError但视频未播放，尝试恢复
                        if (bufferAppendErrorCount >= 3 && !bufferAppendRecoveryAttempted) {
                            bufferAppendRecoveryAttempted = true;
                            hls.recoverMediaError();
                            recordPlayerTelemetry(hlsOwnership, 'hls-recovery', {
                                recoveryAttempt: 1,
                                recoveryReason: 'buffer-append-error',
                                recoveryOutcome: 'recover-media-error',
                            });
                        }
                    }

                    // 主动自愈非致命卡顿：仅在前方已存在有效缓冲时跨过 PTS 微空洞；
                    // 严禁在此调用 hls.startLoad()，因为 startLoad() 内部会先 stopLoad() 并 abort 正在下载中的 .ts 分片，导致慢源陷入无限重下死循环
                    if (!data.fatal && data.details === 'bufferStalledError' && video && !video.paused && !video.seeking) {
                        const nowMs = Date.now();
                        const currentTime = Number(video.currentTime) || 0;
                        try {
                            const ranges = video.buffered;
                            for (let idx = 0; idx < ranges.length; idx += 1) {
                                const rangeStart = ranges.start(idx);
                                const rangeEnd = ranges.end(idx);
                                if (rangeStart > currentTime + 0.05 && rangeStart - currentTime <= 3.0 && rangeEnd > rangeStart + 0.2) {
                                    if (nowMs - lastStallNudgeAt >= 2000) {
                                        lastStallNudgeAt = nowMs;
                                        video.currentTime = rangeStart + 0.05;
                                        recordPlayerTelemetry(hlsOwnership, 'hls-recovery', {
                                            recoveryReason: 'buffer-hole-nudge',
                                            recoveryOutcome: 'seek-over-hole',
                                            holeSeconds: Number((rangeStart - currentTime).toFixed(2)),
                                        });
                                    }
                                    break;
                                }
                            }
                        } catch (nudgeError) {
                            // 忽略无效 buffered 状态
                        }
                    }

                    if (data.fatal) {
                        scheduleCurrentPlayerRecovery(hlsOwnership.url, hlsOwnership, `hls:${data.type || 'fatal'}`);
                        const nowMs = Date.now();
                        switch (data.type) {
                            case Hls.ErrorTypes.NETWORK_ERROR:
                                if (networkRecoveryCount < MAX_NETWORK_RECOVERIES && nowMs - lastNetworkRecoveryAt >= RECOVERY_COOLDOWN_MS) {
                                    networkRecoveryCount += 1;
                                    lastNetworkRecoveryAt = nowMs;
                                    hls.startLoad();
                                    recordPlayerTelemetry(hlsOwnership, 'hls-recovery', {
                                        recoveryAttempt: networkRecoveryCount,
                                        recoveryReason: 'fatal-network-error',
                                        recoveryOutcome: 'restart-load',
                                    });
                                } else if (networkRecoveryCount >= MAX_NETWORK_RECOVERIES && !errorDisplayed) {
                                    errorDisplayed = true;
                                    showError('视频网络加载持续失败，请尝试切换资源');
                                }
                                break;
                            case Hls.ErrorTypes.MEDIA_ERROR:
                                if (mediaRecoveryCount < MAX_MEDIA_RECOVERIES && nowMs - lastMediaRecoveryAt >= RECOVERY_COOLDOWN_MS) {
                                    mediaRecoveryCount += 1;
                                    lastMediaRecoveryAt = nowMs;
                                    hls.recoverMediaError();
                                    recordPlayerTelemetry(hlsOwnership, 'hls-recovery', {
                                        recoveryAttempt: mediaRecoveryCount,
                                        recoveryReason: 'fatal-media-error',
                                        recoveryOutcome: 'recover-media-error',
                                    });
                                } else if (mediaRecoveryCount >= MAX_MEDIA_RECOVERIES && !errorDisplayed) {
                                    errorDisplayed = true;
                                    showError('视频媒体解码持续失败，可能是格式不兼容');
                                }
                                break;
                            default:
                                if (!errorDisplayed) {
                                    errorDisplayed = true;
                                    showError('视频加载失败，可能是格式不兼容或源不可用');
                                }
                                break;
                        }
                    }
                });

                // 监听分段加载事件
                videoPlayer.addHlsEventListener(hls, Hls.Events.FRAG_LOADED, function (event, data) {
                    if (!isCurrentPlayerLifecycle(hlsOwnership) || currentHls !== hls) return;
                    if (videoPlayer) videoPlayer._playbackStarted = true;
                    notePlayerLifecycleProgress(hlsOwnership, 'fragment-loaded');
                    videoPlayer?.startupBuffer?.observeFragment(
                        window.LibertyUtils?.playbackTelemetry?.fragmentMetrics?.(data)
                    );
                    recordPlayerTelemetry(hlsOwnership, 'fragment-loaded', {
                        ...window.LibertyUtils?.playbackTelemetry?.fragmentMetrics?.(data),
                        bufferSeconds: window.LibertyUtils?.playbackTelemetry?.bufferSeconds?.(video) || 0,
                    });
                    hideLoadingOverlay();
                    videoPlayer?.startupBuffer?.progress();
                });

                // 监听级别加载事件
                videoPlayer.addHlsEventListener(hls, Hls.Events.LEVEL_LOADED, function (event, data) {
                    if (!isCurrentPlayerLifecycle(hlsOwnership) || currentHls !== hls) return;
                    videoPlayer?.startupBuffer?.setLive(Boolean(data?.details?.live));
                    hideLoadingOverlay();
                    videoPlayer?.startupBuffer?.progress();
                });

                // 全部监听器注册完成后再挂载媒体，MEDIA_ATTACHED 触发后再 loadSource
                hls.attachMedia(video);

                // 仅在 Safari / iOS 环境下注入 AirPlay <source>，避免干扰 Chromium/Firefox 的 MSE <video>
                if (isWebkit || isIOSDevice) {
                    let sourceElement = video.querySelector('source');
                    if (sourceElement) {
                        sourceElement.src = url;
                    } else {
                        sourceElement = document.createElement('source');
                        sourceElement.src = url;
                        video.appendChild(sourceElement);
                    }
                    video.disableRemotePlayback = false;
                }
            }
        }
    });

    window.LibertyPlayer = window.LibertyPlayer || {};
    window.LibertyPlayer.art = art;
    applyInlineVideoAttributes(art.video);
    bindPlayerViewportRefresh();
    document.dispatchEvent(new CustomEvent('liberty:player-ready', {
        detail: { art }
    }));

    // 🔥 绑定到 VideoPlayer 实例
    videoPlayer.art = art;
    setupStartupBuffer(art.video, ownership);
    bindPlayerRecoverySignals(art.video, ownership);
    if (!shouldDisableAutoplayForWatchRoom) {
        scheduleCurrentPlayerRecovery(videoUrl, ownership, 'initial-source-loading');
    }
    setupPlayerShortcuts(art);

    // artplayer 没有 'fullscreenWeb:enter', 'fullscreenWeb:exit' 等事件
    // 所以原控制栏隐藏代码并没有起作用
    // 实际起作用的是 artplayer 默认行为，它支持自动隐藏工具栏
    // 但有一个 bug： 在副屏全屏时，鼠标移出副屏后不会自动隐藏工具栏
    // 下面进一并重构和修复：
    let hideTimer;

    // 隐藏控制栏
    function hideControls() {
        if (art && art.controls) {
            art.controls.show = false;
        }
    }

    // 重置计时器，计时器超时时间与 artplayer 保持一致
    function resetHideTimer() {
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
            hideControls();
        }, Artplayer.CONTROL_HIDE_TIME);
    }

    // 处理鼠标离开浏览器窗口
    function handleMouseOut(e) {
        if (e && !e.relatedTarget) {
            resetHideTimer();
        }
    }

    // 全屏状态切换时注册/移除 mouseout 事件，监听鼠标移出屏幕事件
    // 从而对播放器状态栏进行隐藏倒计时
    function handleFullScreen(isFullScreen, isWeb) {
        if (isFullScreen) {
            videoPlayer.addEventListener(document, 'mouseout', handleMouseOut);

            // ✅ 移动端横屏锁定（只在原生全屏时）
            if (isMobileDevice && !isWeb && window.screen?.orientation) {
                window.screen.orientation.lock('landscape')
                    .then(() => window.LibertyDebug.log('✅ 已锁定横屏'))
                    .catch((error) => console.warn('⚠️ 横屏锁定失败:', error));
            }
        } else {
            document.removeEventListener('mouseout', handleMouseOut);
            clearTimeout(hideTimer);

            // ✅ 退出全屏时解锁方向
            if (isMobileDevice && window.screen?.orientation) {
                try {
                    window.screen.orientation.unlock();
                    window.LibertyDebug.log('✅ 已解锁屏幕方向');
                } catch (e) {
                    console.warn('⚠️ 解锁屏幕方向失败:', e);
                }
            }
        }
    }

	videoPlayer.addArtEventListener(art, 'ready', () => {
		hideControls();
		applyInlineVideoAttributes(art.video);
		refreshPlayerViewport('art-ready');
		markDanmakuLayoutState();
		setupDanmakuPanels();

		// ✅ 监听弹幕插件配置变更，持久化用户设置
		// ArtPlayer 弹幕插件会在用户通过设置面板修改时触发 artplayerPluginDanmuku:config
		videoPlayer.addArtEventListener(art, 'artplayerPluginDanmuku:config', (config) => {
		    const toSave = {};
		    const previousDisplayArea = danmuDisplayConfig.displayArea;
		    let shouldRefreshDanmakuLayout = false;
		    if (config.speed !== undefined) toSave.speed = config.speed;
		    if (config.opacity !== undefined) toSave.opacity = config.opacity;
		    if (config.fontSize !== undefined) toSave.fontSize = config.fontSize;
		    if (config.color !== undefined) toSave.color = config.color;
		    if (config.mode !== undefined) toSave.mode = config.mode;
		    if (config.margin !== undefined) {
		        const displayArea = getDanmuDisplayAreaByMargin(config.margin);
		        if (displayArea) {
		            toSave.displayArea = displayArea;
		            shouldRefreshDanmakuLayout = displayArea !== previousDisplayArea;
		        }
		    }
		    if (config.visible !== undefined && !document.hidden) {
		        toSave.visible = Boolean(config.visible);
		        if (!toSave.visible) {
		            danmuReloadToken += 1;
		            cancelDanmakuRequest('danmaku-disabled');
		        }
		        logDanmuVisibilityState('user-config-visible', {
		            pluginVisible: Boolean(config.visible)
		        });
		    }
		    if (Object.keys(toSave).length > 0) {
		        saveDanmuConfig(toSave);
		        danmuDebugLog('✅ 弹幕显示设置已保存:', toSave);;
		    }
		    if (shouldRefreshDanmakuLayout) {
		        queueDanmakuLayoutRefresh('user-config-margin', 0, { force: true });
		    }
		});

		videoPlayer.addArtEventListener(art, 'artplayerPluginDanmuku:show', () => {
		    if (!document.hidden) {
		        saveDanmuConfig({ visible: true });
		        logDanmuVisibilityState('user-show', {
		            pluginVisible: true
		        });
		    }
		});

		videoPlayer.addArtEventListener(art, 'artplayerPluginDanmuku:hide', () => {
		    if (!document.hidden) {
		        saveDanmuConfig({ visible: false });
		        danmuReloadToken += 1;
		        cancelDanmakuRequest('danmaku-disabled');
		        logDanmuVisibilityState('user-hide', {
		            pluginVisible: false
		        });
		    }
		});

		// ============================================
		// 🎯 Netflix 风格：用户跳转时激进清理 + 弹幕同步
		// ============================================
		let lastSeekTime = 0;

		videoPlayer.addArtEventListener(art, 'seek', () => {
			const now = Date.now();

			// 弹幕智能防抖同步（后向缓冲由 HLS.js 原生 backBufferLength 同步管理音视频双轨）
			const timeSinceLastSeek = now - lastSeekTime;
			const debounceDelay = timeSinceLastSeek < 500 ? 300 : 100;

			lastSeekTime = now;

			videoPlayer.setTimer('seekDebounce', () => {
				refreshDanmakuRuntimeLayout('timeline-seek', { force: true });
			}, debounceDelay);
		});

		// 播放器销毁时清理
		videoPlayer.addArtEventListener(art, 'destroy', () => {
			// HLS 缓冲管理变量会在 destroyHls() 中自动重置
		});

		// ===== 【优化】自动保存播放历史（Netflix 风格）=====
		(function setupAutoSaveHistory() {
			// 1️⃣ 每 180 秒自动保存（3 分钟）
			videoPlayer.setTimer('autoSaveHistory', () => {
				if (art && art.video && !art.video.paused) {
					saveToHistory(); // 静默保存
				}
			}, 180000, true); // 3 分钟，使用 setInterval

			// 2️⃣ 暂停时立即保存
			videoPlayer.addArtEventListener(art, 'video:pause', () => {
				if (art.video && !art.video.seeking) {
					saveToHistory(true);
				}
			});

			// 3️⃣ 结束时立即保存
			videoPlayer.addArtEventListener(art, 'video:ended', () => {
				saveToHistory(true);
			});

			// 4️⃣ 页面隐藏时立即保存
			const visibilityHandler = () => {
				if (document.hidden) {
					saveToHistory(true);
				}
			};
			videoPlayer.addEventListener(document, 'visibilitychange', visibilityHandler);

			// 5️⃣ 页面卸载时立即保存
			const beforeUnloadHandler = () => {
				saveToHistory(true);
			};
			videoPlayer.addEventListener(window, 'beforeunload', beforeUnloadHandler);

			// 清理
			videoPlayer.addArtEventListener(art, 'destroy', () => {
				videoPlayer.clearTimer('autoSaveHistory');
				document.removeEventListener('visibilitychange', visibilityHandler);
				window.removeEventListener('beforeunload', beforeUnloadHandler);
			});
		})();

		// ===== 【双重保障 Pro版】防息屏方案 =====
		// 🔥 使用 VideoPlayer 实例的防息屏方法

		// 事件绑定
		videoPlayer.addArtEventListener(art, 'video:play', () => videoPlayer.requestWakeLock());
		videoPlayer.addArtEventListener(art, 'video:pause', () => {
			if (!art.video.seeking) videoPlayer.releaseWakeLock();
		});
		videoPlayer.addArtEventListener(art, 'video:ended', () => videoPlayer.releaseWakeLock());

		// 页面可见性处理
		const handleVisibilityChange = () => {
			if (document.visibilityState === 'visible') {
				if (art.video && !art.video.paused) {
					videoPlayer.requestWakeLock();
				}
			} else {
				videoPlayer.releaseWakeLock();
			}
		};
		videoPlayer.addEventListener(document, 'visibilitychange', handleVisibilityChange);

		// 清理
		videoPlayer.addArtEventListener(art, 'destroy', () => {
			if (videoPlayer) {
				videoPlayer.releaseWakeLock();
			}
			document.removeEventListener('visibilitychange', handleVisibilityChange);
		});

		// ============================================
		// 📱 移动端横屏自动全屏
		// ============================================
		if (isMobileDevice) {
			cleanupMobileOrientationFullscreen();

			const handleOrientationChange = () => {
				if (window.matchMedia("(orientation: landscape)").matches) {
					if (art.playing && !art.fullscreen) {
						setTimeout(() => {
							art.fullscreen = true;
						}, 300);
					}
				}
			};

			if (window.screen?.orientation?.addEventListener) {
				videoPlayer.addEventListener(window.screen.orientation, 'change', handleOrientationChange);
				_mobileOrientationFullscreenCleanup = () => {
					window.screen.orientation.removeEventListener('change', handleOrientationChange);
					_mobileOrientationFullscreenCleanup = null;
				};
			} else {
				videoPlayer.addEventListener(window, 'orientationchange', handleOrientationChange);
				_mobileOrientationFullscreenCleanup = () => {
					window.removeEventListener('orientationchange', handleOrientationChange);
					_mobileOrientationFullscreenCleanup = null;
				};
			}

			videoPlayer.addArtEventListener(art, 'destroy', cleanupMobileOrientationFullscreen);
		}
	});

    // 全屏 Web 模式处理
    videoPlayer.addArtEventListener(art, 'fullscreenWeb', function (isFullScreen) {
        logFullscreenDebug('art-fullscreen-web');
        handleFullScreen(isFullScreen, true);
        refreshPlayerViewport('fullscreenWeb');

        // 进入网页全屏时，确保焦点在播放器上，使快捷键生效
        if (isFullScreen) {
            const playerContainer = document.getElementById('player');
            if (playerContainer) {
                playerContainer.setAttribute('tabindex', '0');
                playerContainer.focus();
            }
        }
    });

    // 全屏模式处理
    videoPlayer.addArtEventListener(art, 'fullscreen', function (isFullScreen) {
        logFullscreenDebug('art-fullscreen');
        handleFullScreen(isFullScreen, false);
        refreshPlayerViewport('fullscreen');
    });

    let sourceSwitchHandoffHandled = false;
    // ⭐⭐⭐ 在这里添加 video:loadedmetadata 事件处理 ⭐⭐⭐
    videoPlayer.addArtEventListener(art, 'video:loadedmetadata', function() {
        if (typeof setPlayerLoadingOverlay === 'function') {
            setPlayerLoadingOverlay(false);
        } else {
            const loadingEl = document.getElementById('player-loading');
            if (loadingEl) loadingEl.style.display = 'none';
        }
        videoHasEnded = false;
        const urlParams = new URLSearchParams(window.location.search);
        const savedPosition = parseInt(urlParams.get('position') || '0');
        const sourceSwitchNonce = urlParams.get('switch_handoff') || '';
        const sourceSwitchGeneration = Number(urlParams.get('switch_generation'));
        const watchRoomLaunch = isWatchRoomLaunch();

        // A trusted source-switch handoff is one-shot and identity-bound. If a
        // marker exists, a failed/missing handoff must not fall through to a
        // reusable URL position or generic history restore.
        let restoredPosition = 0;
        let trustedHandoffNavigation = sourceSwitchHandoffHandled;
        if (sourceSwitchNonce && !sourceSwitchHandoffHandled) {
            sourceSwitchHandoffHandled = true;
            trustedHandoffNavigation = true;
            const context = createProductionDanmakuContext(currentVideoTitle, currentEpisodeIndex);
            const target = getSourceSwitchHandoffSide(context);
            const result = window.LibertyUtils?.sourceSwitchPositionHandoff?.consume?.({
                nonce: sourceSwitchNonce,
                generation: Number.isInteger(sourceSwitchGeneration) ? sourceSwitchGeneration : null,
                target,
                newDuration: art.duration,
                isLive: art.duration === Infinity,
            }) || { accepted: false, reason: 'handoff-unavailable' };
            removeSourceSwitchHandoffParams();
            if (!watchRoomLaunch && result.accepted) {
                restoredPosition = result.position;
                window.LibertyDebug.log('[SourceSwitchPosition] restored trusted handoff', {
                    reason: result.reason,
                    durationDifference: result.durationDifference,
                });
            } else {
                window.LibertyDebug.log('[SourceSwitchPosition] handoff not applied', {
                    reason: watchRoomLaunch ? 'watch-room-authoritative' : result.reason,
                });
            }
        } else if (watchRoomLaunch) {
            window.LibertyDebug.log('[WatchRoomAudit] watch room mode', {
                roomId: sessionStorage.getItem('watchRoomId') || '',
                role: sessionStorage.getItem('watchRoomRole') || '',
            });
        } else if (!trustedHandoffNavigation) {
            // Legacy URL position remains an untrusted direct/history hint. It
            // is never used to satisfy a marked source-switch navigation.
            restoredPosition = savedPosition;
        }

        if (restoredPosition > 10 && restoredPosition < art.duration - 2) {
            art.currentTime = restoredPosition;
            showPositionRestoreHint(restoredPosition);
        } else if (!watchRoomLaunch && !trustedHandoffNavigation) {
            try {
                const progressKey = 'videoProgress_' + getVideoId();
                const progressStr = localStorage.getItem(progressKey);
                if (progressStr && art.duration > 0) {
                    const progress = JSON.parse(progressStr);
                    if (
                        progress &&
                        typeof progress.position === 'number' &&
                        progress.position > 10 &&
                        progress.position < art.duration - 2
                    ) {
                        art.currentTime = progress.position;
                        restoredPosition = progress.position;
                        showPositionRestoreHint(progress.position);
                    }
                }
            } catch (e) {
                console.error('恢复播放进度失败:', e);
            }
        } else if (watchRoomLaunch) {
            window.LibertyDebug.log('[WatchRoomAudit] skip local progress restore for watch room viewer', {
                savedPosition,
                restoredPosition
            });
        }

        // Defer until all ArtPlayer loadedmetadata handlers (including its
        // switch seek) have applied the destination position.
        const startup = videoPlayer?.startupBuffer;
        queueMicrotask(() => startup?.metadataRestored());

        // 加载弹幕
        if (isDanmuServiceEnabled() && art.plugins.artplayerPluginDanmuku) {
            loadDanmakuForCurrentEpisode('initial-load').catch((e) => {
                console.error('❌ 弹幕加载失败:', e);
                logDanmuEpisodeSummary('initial-load', {
                    episodeIndex: currentEpisodeIndex,
                    loadedCount: 0,
                    pluginApplied: false,
                    failReason: e?.message || String(e)
                });
            });
        }

        startProgressSaveInterval();
    });

    // 错误处理
    videoPlayer.addArtEventListener(art, 'video:error', function (error) {
        // 如果正在切换视频，忽略错误
        if (window.isSwitchingVideo) {
            return;
        }

        // 隐藏所有加载指示器
        setPlayerLoadingOverlay(false);
        const loadingElements = document.querySelectorAll('.player-loading-container');
        loadingElements.forEach(el => {
            if (el) el.style.display = 'none';
        });

        showError('视频播放失败: ' + (error.message || '未知错误'));
    });

    // 添加移动端长按三倍速播放功能
    setupLongPressSpeedControl();
    setupMobileTouchSchemeA();

    // 视频播放结束事件
    videoPlayer.addArtEventListener(art, 'video:ended', function () {
        videoHasEnded = true;

        clearVideoProgress();

        // 如果自动播放下一集开启，且确实有下一集
        if (autoplayEnabled && currentEpisodeIndex < currentEpisodes.length - 1) {
            // 稍长延迟以确保所有事件处理完成
            setTimeout(() => {
                // 确认不是因为用户拖拽导致的假结束事件
                playNextEpisode('autoplay-next');
                videoHasEnded = false; // 重置标志
            }, 1000);
        } else {
            art.fullscreen = false;
        }
    });

    // 10 秒慢加载提示已移至 customType.m3u8 并由 videoPlayer.setTimer('slowLoadHint') 按集隔离管理

// ============================================
    // 🎬 B站方案：温和的内存监控（移到这里）
    // ============================================
    if (performance.memory && videoPlayer && !videoPlayer.timers.autoCleanup) {
        videoPlayer.setTimer('autoCleanup', () => {
            const usage = performance.memory.usedJSHeapSize / performance.memory.jsHeapSizeLimit;

            // 🔥 只在内存真的爆了（95%）才清理
            if (usage > 0.95) {
                console.warn('🚨 内存严重不足，执行紧急清理');

                // 提示浏览器GC
                if (window.gc) window.gc();
            }
        }, 60000, true); // 每分钟检查一次
    }

    window.LibertyDebug.log('✅ 播放器初始化完成');
    if (videoPlayer && window.LibertyDebug?.enabled?.()) {
        setTimeout(() => videoPlayer?.logStatus?.(), 1000);
    }
}

// 自定义M3U8 Loader用于过滤广告
class CustomHlsJsLoader extends Hls.DefaultConfig.loader {
    constructor(config) {
        super(config);
        const load = this.load.bind(this);
        this.load = function (context, config, callbacks) {
            // 拦截manifest和level请求
            if (context.type === 'manifest' || context.type === 'level') {
                const onSuccess = callbacks.onSuccess;
                callbacks.onSuccess = function (response, stats, ctx, networkDetails) {
                    // 如果是m3u8文件，处理内容以移除广告分段
                    if (response.data && typeof response.data === 'string') {
                        // 过滤掉广告段 - 实现更精确的广告过滤逻辑
                        response.data = filterAdsFromM3U8(response.data, true);
                    }
                    return onSuccess(response, stats, ctx, networkDetails);
                };
            }
            // 执行原始load方法
            load(context, config, callbacks);
        };
    }
}

// 安全过滤 M3U8 中间插播的异构短广告块（绝不孤立删除 #EXT-X-DISCONTINUITY 以免导致 MSE 时间轴卡死）
function getSegmentPathSignature(uri) {
    const clean = String(uri || '').trim().split('?')[0];
    if (!clean) return '';
    const lastSlash = clean.lastIndexOf('/');
    return lastSlash > 0 ? clean.slice(0, lastSlash) : '';
}

function filterAdsFromM3U8(m3u8Content, strictMode = false) {
    if (!m3u8Content || !m3u8Content.includes('#EXT-X-DISCONTINUITY')) {
        return m3u8Content || '';
    }

    const lines = m3u8Content.split(/\r?\n/);
    const headerLines = [];
    const blocks = [];
    let currentBlock = null;

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!currentBlock) {
            if (trimmed.startsWith('#EXTINF:') || trimmed === '#EXT-X-DISCONTINUITY') {
                currentBlock = { lines: [], duration: 0, signatures: new Map(), hasMedia: false };
                blocks.push(currentBlock);
            } else {
                headerLines.push(line);
                continue;
            }
        }

        if (trimmed === '#EXT-X-DISCONTINUITY') {
            if (currentBlock.hasMedia) {
                currentBlock = { lines: [], duration: 0, signatures: new Map(), hasMedia: false };
                blocks.push(currentBlock);
            }
            continue;
        }

        if (trimmed === '#EXT-X-ENDLIST') {
            continue;
        }

        currentBlock.lines.push(line);
        if (trimmed.startsWith('#EXTINF:')) {
            const sec = parseFloat(trimmed.slice('#EXTINF:'.length));
            if (Number.isFinite(sec) && sec > 0) {
                currentBlock.duration += sec;
            }
        } else if (trimmed && !trimmed.startsWith('#')) {
            currentBlock.hasMedia = true;
            const sig = getSegmentPathSignature(trimmed);
            if (sig) {
                currentBlock.signatures.set(sig, (currentBlock.signatures.get(sig) || 0) + 1);
            }
        }
    }

    const mediaBlocks = blocks.filter((b) => b.hasMedia);
    if (mediaBlocks.length < 3) {
        return m3u8Content;
    }

    let mainSig = '';
    let longestDuration = -1;
    for (const block of mediaBlocks) {
        if (block.duration > longestDuration) {
            longestDuration = block.duration;
            let bestSig = '';
            let bestCount = 0;
            for (const [sig, count] of block.signatures.entries()) {
                if (count > bestCount) {
                    bestCount = count;
                    bestSig = sig;
                }
            }
            mainSig = bestSig;
        }
    }

    const keptBlocks = [];
    let removedAny = false;
    for (let idx = 0; idx < mediaBlocks.length; idx += 1) {
        const block = mediaBlocks[idx];
        const isMiddleBlock = idx > 0 && idx < mediaBlocks.length - 1;
        const isShortAdCandidate = block.duration > 0 && block.duration <= 30;
        const hasDifferentPath = mainSig && block.signatures.size > 0 && !block.signatures.has(mainSig);

        if (strictMode && isMiddleBlock && isShortAdCandidate && hasDifferentPath) {
            removedAny = true;
            continue;
        }
        keptBlocks.push(block);
    }

    if (!removedAny) {
        return m3u8Content;
    }

    const output = [...headerLines];
    keptBlocks.forEach((block, idx) => {
        if (idx > 0) {
            output.push('#EXT-X-DISCONTINUITY');
        }
        output.push(...block.lines);
    });
    if (m3u8Content.includes('#EXT-X-ENDLIST')) {
        output.push('#EXT-X-ENDLIST');
    }
    return output.join('\n');
}


// 统一控制外部加载遮罩，并与 ArtPlayer 内置转圈互斥，避免双重图标重叠
function setPlayerLoadingOverlay(visible, html = null) {
    const loadingEl = document.getElementById('player-loading');
    const containerEl = document.getElementById('playerContainer');
    if (loadingEl) {
        if (html !== null) {
            loadingEl.innerHTML = html;
        }
        const targetDisplay = visible ? 'flex' : 'none';
        if (loadingEl.style.display !== targetDisplay) {
            loadingEl.style.display = targetDisplay;
        }
    }
    if (containerEl) {
        containerEl.classList.toggle('external-loading-active', Boolean(visible));
    }
    if (visible && art?.loading) {
        art.loading.show = false;
    }
}

// 显示错误
function showError(message) {
    // 在视频已经播放的情况下不显示错误
    if (art && art.video && art.video.currentTime > 1) {
        return;
    }
    setPlayerLoadingOverlay(false);
    const errorEl = document.getElementById('error');
    if (errorEl) errorEl.style.display = 'flex';
    const errorMsgEl = document.getElementById('error-message');
    if (errorMsgEl) errorMsgEl.textContent = message;
}

// 更新集数信息
function updateEpisodeInfo() {
    if (currentEpisodes.length > 0) {
        document.getElementById('episodeInfo').textContent = `第 ${currentEpisodeIndex + 1}/${currentEpisodes.length} 集`;
    } else {
        document.getElementById('episodeInfo').textContent = '无集数信息';
    }
}

// 更新按钮状态
function updateButtonStates() {
    const prevButton = document.getElementById('prevButton');
    const nextButton = document.getElementById('nextButton');

    // 处理上一集按钮
    if (currentEpisodeIndex > 0) {
        prevButton.classList.remove('bg-gray-700', 'cursor-not-allowed');
        prevButton.classList.add('bg-[#222]', 'hover:bg-[#333]');
        prevButton.removeAttribute('disabled');
    } else {
        prevButton.classList.add('bg-gray-700', 'cursor-not-allowed');
        prevButton.classList.remove('bg-[#222]', 'hover:bg-[#333]');
        prevButton.setAttribute('disabled', '');
    }

    // 处理下一集按钮
    if (currentEpisodeIndex < currentEpisodes.length - 1) {
        nextButton.classList.remove('bg-gray-700', 'cursor-not-allowed');
        nextButton.classList.add('bg-[#222]', 'hover:bg-[#333]');
        nextButton.removeAttribute('disabled');
    } else {
        nextButton.classList.add('bg-gray-700', 'cursor-not-allowed');
        nextButton.classList.remove('bg-[#222]', 'hover:bg-[#333]');
        nextButton.setAttribute('disabled', '');
    }
}

// 渲染集数按钮
function renderEpisodes() {
    const episodesList = document.getElementById('episodesList');
    if (!episodesList) return;

    if (!currentEpisodes || currentEpisodes.length === 0) {
        episodesList.innerHTML = '<div class="col-span-full text-center text-gray-400 py-8">没有可用的集数</div>';
        return;
    }

    const episodes = episodesReversed ? [...currentEpisodes].reverse() : currentEpisodes;
    let html = '';

    episodes.forEach((episode, index) => {
        // 根据倒序状态计算真实的剧集索引
        const realIndex = episodesReversed ? currentEpisodes.length - 1 - index : index;
        const isActive = realIndex === currentEpisodeIndex;

        html += `
            <button id="episode-${realIndex}" 
                    onclick="playEpisode(${realIndex})" 
                    class="px-4 py-2 ${isActive ? 'episode-active' : '!bg-[#222] hover:!bg-[#333] hover:!shadow-none'} !border ${isActive ? '!border-blue-500' : '!border-[#333]'} rounded-lg transition-colors text-center episode-btn">
                ${realIndex + 1}
            </button>
        `;
    });

    episodesList.innerHTML = html;
}

function getWatchRoomUiApi() {
    return window.LibertyWatchRoom?.ui || null;
}

function getActiveWatchRoomForPlayer() {
    return getWatchRoomUiApi()?.getActiveRoomSnapshot?.() || null;
}

function normalizeWatchRoomEpisodeEntries(episodes = currentEpisodes) {
    return (Array.isArray(episodes) ? episodes : []).map((episode, index) => {
        const structured = currentEpisodeEntries?.[index];
        const rawEpisodeName = structured?.rawEpisodeName
            ?? structured?.name
            ?? (episode && typeof episode === 'object' ? episode.rawEpisodeName ?? episode.name ?? '' : '');
        return {
            index,
            rawEpisodeName,
            name: rawEpisodeName || `第 ${index + 1} 集`,
            url: getPlayerEpisodeUrlValue(episode)
        };
    });
}

function buildWatchRoomEpisodeSnapshot(index) {
    const episodeIndex = Number(index);
    const episodes = normalizeWatchRoomEpisodeEntries(currentEpisodes);
    const target = episodes[episodeIndex];
    if (!Number.isInteger(episodeIndex) || episodeIndex < 0 || episodeIndex >= episodes.length) return null;
    if (!target?.url) return null;

    const urlParams = new URLSearchParams(window.location.search);
    const video = art?.video;

    return {
        kind: 'episode',
        title: currentVideoTitle || localStorage.getItem('currentVideoTitle') || '',
        year: localStorage.getItem('currentVideoYear') || '',
        sourceCode: urlParams.get('source') || localStorage.getItem('currentSourceCode') || '',
        vodId: urlParams.get('id') || localStorage.getItem('currentVodId') || '',
        episodeIndex,
        episodeName: target.name || `第 ${episodeIndex + 1} 集`,
        episodeUrl: target.url,
        episodes,
        currentTime: 0,
        playbackRate: Number(video?.playbackRate) || 1,
        updatedAt: Date.now(),
        changeId: `episode_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
    };
}

function interceptWatchRoomEpisodeChange(index, reason = 'manual') {
    const room = getActiveWatchRoomForPlayer();
    if (!room?.roomId || !['waiting', 'starting', 'playing'].includes(room.status)) return false;

    if (isApplyingWatchRoomEpisodeSnapshot) {
        return true;
    }

    if (room.role === 'viewer') {
        getWatchRoomUiApi()?.notifyViewerReadonlyControl?.();
        return true;
    }

    if (room.role === 'host' && (room.status === 'starting' || pendingWatchRoomEpisodeChangeId)) {
        showToast('正在同步切集，请稍后', 'info');
        return true;
    }

    if (room.role !== 'host' || room.status !== 'playing') return false;

    const snapshot = buildWatchRoomEpisodeSnapshot(index);
    if (!snapshot) {
        showToast('当前集播放地址无效，无法同步切集', 'warning');
        return true;
    }

    const sent = getWatchRoomUiApi()?.requestEpisodeChange?.(snapshot);
    if (!sent) {
        showToast('一起看尚未连接，请稍后重试', 'warning');
        return true;
    }

    pendingWatchRoomEpisodeChangeId = snapshot.changeId;
    window.LibertyDebug.log('[WatchRoom] episode change requested', {
        reason,
        changeId: snapshot.changeId,
        episodeIndex: snapshot.episodeIndex,
        episodeUrl: snapshot.episodeUrl
    });
    return true;
}

async function loadEpisodeFromWatchRoomSnapshot(snapshot = {}, options = {}) {
    const changeId = String(snapshot.changeId || options.changeId || '');
    const episodeIndex = Number(snapshot.episodeIndex);
    const episodes = Array.isArray(snapshot.episodes)
        ? snapshot.episodes.map((episode, index) => ({
            index,
            rawEpisodeName: episode?.rawEpisodeName ?? episode?.name ?? episode?.title ?? '',
            name: episode?.name || episode?.title || `第 ${index + 1} 集`,
            url: episode?.url || ''
        }))
        : [];
    const episodeUrl = String(snapshot.episodeUrl || episodes[episodeIndex]?.url || '');

    if (!changeId) throw new Error('Missing episode changeId');
    if (!Number.isInteger(episodeIndex) || episodeIndex < 0 || episodeIndex >= episodes.length) {
        throw new Error('Invalid episode index');
    }
    if (!episodeUrl) throw new Error('Missing episode url');

    isApplyingWatchRoomEpisodeSnapshot = true;
    pendingWatchRoomEpisodeChangeId = changeId;
    danmuReloadToken += 1;
    cancelDanmakuRequest('watch-room-episode');

    try {
        if (saveHistoryTimer) {
            clearTimeout(saveHistoryTimer);
            saveHistoryTimer = null;
        }
        if (progressSaveInterval) {
            clearInterval(progressSaveInterval);
            progressSaveInterval = null;
        }

        currentDanmuCache = { key: '', episodeIndex: -1, danmuList: null, state: '', timestamp: 0 };
        await clearCurrentDanmukuPlugin('watch-room-episode');

        const errorElement = document.getElementById('error');
        if (errorElement) errorElement.style.display = 'none';
        setPlayerLoadingOverlay(true, `
            <div class="loading-spinner"></div>
            <div>正在同步切集...</div>
        `);

        currentEpisodeEntries = episodes;
        currentEpisodes = episodes;
        currentEpisodeIndex = episodeIndex;
        currentVideoUrl = episodeUrl;
        videoHasEnded = false;
        const lifecycleOwnership = beginPlayerLifecycle(episodeUrl, 'watch-room-episode');
        clearVideoProgress();

        try {
            const playbackState = window.LibertyUtils?.playbackState;
            if (playbackState) {
                playbackState.writePlaybackSession({
                    episodeEntries: episodes,
                    episodeIndex,
                });
            } else {
                localStorage.setItem('currentEpisodes', JSON.stringify(episodes));
                localStorage.setItem('currentEpisodeIndex', String(episodeIndex));
            }
        } catch (error) {}

        const currentUrl = new URL(window.location.href);
        currentUrl.searchParams.set('index', episodeIndex);
        currentUrl.searchParams.set('url', episodeUrl);
        currentUrl.searchParams.delete('position');
        window.history.replaceState({}, '', currentUrl.toString());

        if (isWebkit) {
            if (videoPlayer) videoPlayer.destroyHls();
            currentHls = null;
            initPlayer(episodeUrl, lifecycleOwnership);
        } else {
            window.isSwitchingVideo = true;
            if (videoPlayer) {
                videoPlayer.clearTimer('autoSaveHistory');
                videoPlayer.clearTimer('progressSave');
                videoPlayer.clearTimer('seekDebounce');
                videoPlayer.clearTimer('slowLoadHint');
                videoPlayer.destroyHls();
            } else if (currentHls) {
                currentHls.stopLoad();
                currentHls.detachMedia();
                currentHls.destroy();
            }
            currentHls = null;
            requestAnimationFrame(() => {
                if (!isCurrentPlayerLifecycle(lifecycleOwnership)) return;
                if (art && !art.isDestroy) {
                    switchPlayerSource(episodeUrl, lifecycleOwnership);
                } else {
                    initPlayer(episodeUrl, lifecycleOwnership);
                }
            });
        }

        updateEpisodeInfo();
        updateButtonStates();
        renderEpisodes();
        reloadDanmakuForCurrentEpisode('watch-room-episode');
        document.dispatchEvent(new CustomEvent('liberty:watch-room-video-changed', {
            detail: { changeId, episodeIndex, episodeUrl }
        }));

        const readyState = await waitForCurrentVideoReady(8000, {
            episodeIndex,
            episodeUrl
        });
        if (!readyState.ready) {
            throw new Error('Episode video is not ready');
        }
        return readyState;
    } finally {
        if (pendingWatchRoomEpisodeChangeId === changeId) {
            pendingWatchRoomEpisodeChangeId = '';
        }
        isApplyingWatchRoomEpisodeSnapshot = false;
    }
}

window.LibertyPlayer = window.LibertyPlayer || {};
window.LibertyPlayer.loadEpisodeFromWatchRoomSnapshot = loadEpisodeFromWatchRoomSnapshot;
window.LibertyPlayer.buildWatchRoomEpisodeSnapshot = buildWatchRoomEpisodeSnapshot;

// 播放指定集数
function playEpisode(index, switchReason = 'manual') {
    // 确保index在有效范围内
    if (index < 0 || index >= currentEpisodes.length) {
        return;
    }

    if (interceptWatchRoomEpisodeChange(index, switchReason)) {
        return;
    }

    danmuReloadToken += 1;
    cancelDanmakuRequest(`episode-switch:${switchReason}`);

    // 切换前清理旧资源
    window.LibertyDebug.log('🔄 准备切换集数，清理旧资源...');

    // 清理历史记录防抖定时器，防止旧集数写入
	if (saveHistoryTimer) {
		clearTimeout(saveHistoryTimer);
		saveHistoryTimer = null;
	}

	currentDanmuCache = { key: '', episodeIndex: -1, danmuList: null, state: '', timestamp: 0 };
	danmuDebugLog('[DanmuDebug] keep manual danmu source across episode switch', {
		currentDanmuAnimeId,
		currentDanmuSourceName
	});

    clearCurrentDanmukuPlugin('episode-switch').catch((error) => {
        console.error('❌ 清空弹幕失败:', error);
    });

    // 保存当前播放进度（如果正在播放）
    if (art && art.video && !art.video.paused && !videoHasEnded) {
        saveCurrentProgress();
    }

    // 清除进度保存计时器
    if (progressSaveInterval) {
        clearInterval(progressSaveInterval);
        progressSaveInterval = null;
    }

    // 准备切换剧集的URL
    const url = getPlayerEpisodeUrlValue(currentEpisodes[index]);
    danmuDebugLog('[DanmuDebug] episode switch start', {
        reason: switchReason,
        oldEpisodeIndex: currentEpisodeIndex,
        newEpisodeIndex: index,
        oldDisplayEpisode: currentEpisodeIndex + 1,
        newDisplayEpisode: index + 1,
        totalEpisodes: currentEpisodes?.length,
        targetEpisodeName: getCurrentEpisodeName(index),
        targetEpisodeUrl: url
    });

    // 首先隐藏之前可能显示的错误
    document.getElementById('error').style.display = 'none';
    // 显示加载指示器（同步关闭 ArtPlayer 内置转圈避免双重重叠）
    setPlayerLoadingOverlay(true, `
        <div class="loading-spinner"></div>
        <div>正在加载视频...</div>
    `);

    // 更新当前剧集索引
    currentEpisodeIndex = index;
    currentVideoUrl = url;
    videoHasEnded = false;
    const lifecycleOwnership = beginPlayerLifecycle(url, `episode-switch:${switchReason}`);

    clearVideoProgress();

    // ✅ 更新URL参数（不刷新页面）
    const currentUrl = new URL(window.location.href);
    currentUrl.searchParams.set('index', index);
    currentUrl.searchParams.set('url', url);
    currentUrl.searchParams.delete('position');
    window.history.replaceState({}, '', currentUrl.toString());

    // 【关键修改】检测是否为 webkit 浏览器（Safari）
	if (isWebkit) {
		// WebKit分支切集前先显式销毁旧HLS，防止资源泄漏
		if (videoPlayer) videoPlayer.destroyHls();
		currentHls = null;
		initPlayer(url, lifecycleOwnership);
	} else {
		window.isSwitchingVideo = true;
		if (videoPlayer) {
			videoPlayer.clearTimer('autoSaveHistory');
			videoPlayer.clearTimer('progressSave');
			videoPlayer.clearTimer('seekDebounce');
			videoPlayer.clearTimer('slowLoadHint');
			videoPlayer.destroyHls();
		} else if (currentHls) {
			currentHls.stopLoad();
			currentHls.detachMedia();
			currentHls.destroy();
		}
		currentHls = null;

		requestAnimationFrame(() => {
			if (!isCurrentPlayerLifecycle(lifecycleOwnership)) return;
			if (art && !art.isDestroy) {
				switchPlayerSource(url, lifecycleOwnership);
			} else {
				initPlayer(url, lifecycleOwnership);
			}
		});
	}

    // 更新UI
    updateEpisodeInfo();
    updateButtonStates();
    renderEpisodes();
    reloadDanmakuForCurrentEpisode(switchReason);

    // 重置用户点击位置记录
    if (typeof userClickedPosition !== 'undefined') {
        userClickedPosition = null;
    }

    // State-aware watchdog: progress signals keep extending the bounded window.
    scheduleCurrentPlayerRecovery(url, lifecycleOwnership);

    // 三秒后保存到历史记录
    setTimeout(() => saveToHistory(), 3000);
}

// 播放上一集
function playPreviousEpisode(reason = 'previous') {
    if (currentEpisodeIndex > 0) {
        playEpisode(currentEpisodeIndex - 1, reason);
    }
}

// 播放下一集
function playNextEpisode(reason = 'next') {
    if (currentEpisodeIndex < currentEpisodes.length - 1) {
        playEpisode(currentEpisodeIndex + 1, reason);
    }
}

// 复制播放链接
function copyLinks() {
    // 尝试从URL中获取参数
    const urlParams = new URLSearchParams(window.location.search);
    const linkUrl = urlParams.get('url') || '';
    if (linkUrl !== '') {
        navigator.clipboard.writeText(linkUrl).then(() => {
            showToast('播放链接已复制', 'success');
        }).catch(err => {
            showToast('复制失败，请检查浏览器权限', 'error');
        });
    }
}

// 切换集数排序
function toggleEpisodeOrder() {
    episodesReversed = !episodesReversed;

    // 保存到localStorage
    localStorage.setItem('episodesReversed', episodesReversed);

    // 重新渲染集数列表
    renderEpisodes();

    // 更新排序按钮
    updateOrderButton();
}

// 更新排序按钮状态
function updateOrderButton() {
    const orderText = document.getElementById('orderText');
    const orderIcon = document.getElementById('orderIcon');

    if (orderText && orderIcon) {
        orderText.textContent = episodesReversed ? '正序排列' : '倒序排列';
        orderIcon.style.transform = episodesReversed ? 'rotate(180deg)' : '';
    }
}

// ===== 【优化】历史记录保存机制 =====
let saveHistoryTimer = null;
let lastHistorySaveTime = 0; // 记录上次保存时间
let lastSavedPosition = 0; // 记录上次保存的位置

function saveToHistory(forceImmediate = false) {
    // 静默模式：只在强制保存时才输出日志
    const DEBUG_HISTORY = false; // 设置为 true 可以看到调试日志

    // 清除旧的定时器（强制保存时也要清理，防止5秒后再写入错误数据）
    if (saveHistoryTimer) {
        clearTimeout(saveHistoryTimer);
        saveHistoryTimer = null;
    }

    const doSave = () => {
        if (!currentEpisodes || currentEpisodes.length === 0) {
            if (DEBUG_HISTORY) console.warn('[历史记录] ❌ 没有集数信息');
            return false;
        }

        if (!currentVideoUrl) {
            if (DEBUG_HISTORY) console.warn('[历史记录] ❌ 没有视频URL');
            return false;
        }

        if (typeof(Storage) === "undefined") {
            return false;
        }

        try {
            const urlParams = new URLSearchParams(window.location.search);
            const playbackSession = window.LibertyUtils?.playbackState?.readPlaybackSession?.() || {};
            const sourceCode = urlParams.get('source')
                || urlParams.get('source_code')
                || playbackSession.sourceCode
                || '';
            const sourceName = playbackSession.sourceName || sourceCode;
            const id_from_params = urlParams.get('id') || playbackSession.vodId || '';

            // ✅ 获取当前播放位置
            let currentPosition = 0;
            let videoDuration = 0;

            if (art && art.video) {
                currentPosition = Math.max(0, art.video.currentTime || 0);
                videoDuration = art.video.duration || 0;

                // ✅ Netflix 风格防抖：位置变化小于 60 秒且距离上次保存不到 120 秒，跳过
				const timeSinceLastSave = Date.now() - lastHistorySaveTime;
				const positionChange = Math.abs(currentPosition - lastSavedPosition);

				if (!forceImmediate && timeSinceLastSave < 120000 && positionChange < 60) {
					if (DEBUG_HISTORY) window.LibertyDebug.log('[历史记录] ⏭️ 跳过保存（变化不大）');
					return false;
				}

                if (DEBUG_HISTORY) window.LibertyDebug.log(`[历史记录] 位置: ${currentPosition.toFixed(0)}s / ${videoDuration.toFixed(0)}s`);
            }

            const historyEpisodeEntries = currentEpisodes.map((episode, index) => {
                const url = getPlayerEpisodeUrlValue(episode);
                const structured = currentEpisodeEntries?.[index];
                if (
                    structured
                    && typeof structured === 'object'
                    && (!getPlayerEpisodeUrlValue(structured) || getPlayerEpisodeUrlValue(structured) === url)
                ) {
                    return { ...structured, url };
                }
                return { url };
            }).filter(episode => episode.url);
            const historyYear = urlParams.get('year')
                || playbackSession.year
                || localStorage.getItem('currentVideoYear')
                || '';
            const videoInfo = {
                title: currentVideoTitle,
                year: historyYear,
                category: playbackSession.category || localStorage.getItem('currentVideoCategory') || '',
                type: playbackSession.type || localStorage.getItem('currentVideoType') || '',
                remarks: playbackSession.remarks || localStorage.getItem('currentVideoRemarks') || '',
                director: playbackSession.director || localStorage.getItem('currentVideoDirector') || '',
                actors: playbackSession.actors || localStorage.getItem('currentVideoActors') || '',
                area: playbackSession.area || localStorage.getItem('currentVideoArea') || '',
                language: playbackSession.language || localStorage.getItem('currentVideoLanguage') || '',
                directVideoUrl: currentVideoUrl,
                url: `player.html?url=${encodeURIComponent(currentVideoUrl)}&title=${encodeURIComponent(currentVideoTitle)}&year=${encodeURIComponent(historyYear)}&source=${encodeURIComponent(sourceCode)}&source_code=${encodeURIComponent(sourceCode)}&id=${encodeURIComponent(id_from_params)}&index=${currentEpisodeIndex}&position=${Math.floor(currentPosition)}`,
                episodeIndex: currentEpisodeIndex,
                sourceName: sourceName,
                vod_id: id_from_params || '',
                sourceCode: sourceCode,
                timestamp: Date.now(),
                playbackPosition: currentPosition,
                duration: videoDuration,
                episodes: currentEpisodes && currentEpisodes.length > 0 ? [...currentEpisodes] : [],
                episodeEntries: historyEpisodeEntries
            };

            const history = JSON.parse(localStorage.getItem('viewingHistory') || '[]');
            const existingIndex = history.findIndex(item => item.title === videoInfo.title);

            if (existingIndex !== -1) {
                // 更新现有记录
                const existingItem = history[existingIndex];
                existingItem.episodeIndex = videoInfo.episodeIndex;
                existingItem.timestamp = videoInfo.timestamp;
                existingItem.sourceName = videoInfo.sourceName;
                existingItem.sourceCode = videoInfo.sourceCode;
                existingItem.vod_id = videoInfo.vod_id;
                existingItem.year = videoInfo.year;
                existingItem.category = videoInfo.category;
                existingItem.type = videoInfo.type;
                existingItem.remarks = videoInfo.remarks;
                existingItem.director = videoInfo.director;
                existingItem.actors = videoInfo.actors;
                existingItem.area = videoInfo.area;
                existingItem.language = videoInfo.language;
                existingItem.directVideoUrl = videoInfo.directVideoUrl;
                existingItem.url = videoInfo.url;
                existingItem.playbackPosition = currentPosition;
                existingItem.duration = videoDuration || existingItem.duration;

                if (videoInfo.episodes && videoInfo.episodes.length > 0) {
                    existingItem.episodes = [...videoInfo.episodes];
                    existingItem.episodeEntries = [...videoInfo.episodeEntries];
                }

                const updatedItem = history.splice(existingIndex, 1)[0];
                history.unshift(updatedItem);

                // 只在强制保存或DEBUG模式时输出日志
                if (DEBUG_HISTORY) {
                    window.LibertyDebug.log(`[历史记录] 更新 第${videoInfo.episodeIndex + 1}集`);
                }
            } else {
                history.unshift(videoInfo);
                if (DEBUG_HISTORY) {
                    window.LibertyDebug.log(`[历史记录] 新增 第${videoInfo.episodeIndex + 1}集`);
                }
            }

            if (history.length > 50) history.splice(50);

            localStorage.setItem('viewingHistory', JSON.stringify(history));

            // 更新保存时间和位置
            lastHistorySaveTime = Date.now();
            lastSavedPosition = currentPosition;

            return true;

        } catch (e) {
            console.error('[历史记录] 保存失败:', e);
            return false;
        }
    };

    // ✅ 防抖处理
    if (forceImmediate) {
        return doSave(); // 立即保存
    }

    saveHistoryTimer = setTimeout(doSave, 5000); // Netflix 风格：5 秒防抖
}
// ===== 【结束】优化历史记录保存 =====

// 显示恢复位置提示
function showPositionRestoreHint(position) {
    if (!position || position < 10) return;

    // 创建提示元素
    const hint = document.createElement('div');
    hint.className = 'position-restore-hint';
    hint.innerHTML = `
        <div class="hint-content">
            已从 ${formatTime(position)} 继续播放
        </div>
    `;

    // 添加到播放器容器
    const playerContainer = document.querySelector('.player-container'); // Ensure this selector is correct
    if (playerContainer) { // Check if playerContainer exists
        playerContainer.appendChild(hint);
    } else {
        return; // Exit if container not found
    }

    // 显示提示
    setTimeout(() => {
        hint.classList.add('show');

        // 3秒后隐藏
        setTimeout(() => {
            hint.classList.remove('show');
            setTimeout(() => hint.remove(), 300);
        }, 3000);
    }, 100);
}

// 格式化时间为 mm:ss 格式
function formatTime(seconds) {
    if (isNaN(seconds)) return '00:00';

    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = Math.floor(seconds % 60);

    return `${minutes.toString().padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`;
}

// 开始定期保存播放进度
function startProgressSaveInterval() {
    if (!videoPlayer) return;

    // 清除可能存在的旧计时器（向后兼容）
    if (progressSaveInterval) {
        clearInterval(progressSaveInterval);
        progressSaveInterval = null;
    }
    if (timers.progressSave) {
        clearInterval(timers.progressSave);
        timers.progressSave = null;
    }

    // 每60秒保存一次播放进度
    videoPlayer.setTimer('progressSave', saveCurrentProgress, 60000, true);
}

// 保存当前播放进度
function saveCurrentProgress() {
    if (!art || !art.video) return;
    const currentTime = art.video.currentTime;
    const duration = art.video.duration;

    if (!duration || currentTime < 1) return;

    const progressKey = `videoProgress_${getVideoId()}`;
    try {
        localStorage.setItem(progressKey, JSON.stringify({
            position: currentTime,
            duration: duration,
            timestamp: Date.now()
        }));
    } catch (e) {
        reportError('进度保存', '保存播放进度失败', { error: e.message });
    }
}

function setupMobileTouchSchemeA() {
    if (!isMobileDevice || !art || !art.video) return;

    const videoElement = art.video;
    if (!videoElement) return;

    cleanupMobileTouchInputHandlers();

    let lastTapTime = 0;
    let singleTapTimer = null;
    let touchMoved = false;
    let touchStartX = 0;
    let touchStartY = 0;
    const touchMoveThreshold = 12;

    const clearSingleTapTimer = () => {
        if (singleTapTimer) {
            clearTimeout(singleTapTimer);
            singleTapTimer = null;
        }
    };

    const getTouchPoint = (event) => event.changedTouches?.[0] || event.touches?.[0] || null;

    const isSettingOpen = () => Boolean(art?.setting?.show);

    const isControlsVisible = () => {
        const playerElement = art?.template?.$player;
        if (typeof art?.controls?.show === 'boolean') {
            return art.controls.show;
        }
        return Boolean(playerElement?.classList.contains('art-control-show'));
    };

    const toggleControlsVisibility = () => {
        if (!art?.controls) return;
        art.controls.show = !isControlsVisible();
    };

    const touchStartHandler = (event) => {
        const touch = getTouchPoint(event);
        touchMoved = event.touches?.length > 1;
        if (!touch || touchMoved) {
            return;
        }
        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
    };

    const touchMoveHandler = (event) => {
        if (touchMoved) return;
        const touch = getTouchPoint(event);
        if (!touch) return;

        if (
            Math.abs(touch.clientX - touchStartX) > touchMoveThreshold ||
            Math.abs(touch.clientY - touchStartY) > touchMoveThreshold
        ) {
            touchMoved = true;
            clearSingleTapTimer();
            lastTapTime = 0;
        }
    };

    const touchEndHandler = (event) => {
        if (!art || art.video !== videoElement) return;

        if (touchMoved) {
            touchMoved = false;
            clearSingleTapTimer();
            lastTapTime = 0;
            _mobileLongPressTriggered = false;
            return;
        }

        if (isSettingOpen()) {
            clearSingleTapTimer();
            lastTapTime = 0;
            _mobileLongPressTriggered = false;
            return;
        }

        if (_mobileLongPressTriggered) {
            clearSingleTapTimer();
            lastTapTime = 0;
            _mobileLongPressTriggered = false;
            return;
        }

        if (event.cancelable) {
            event.preventDefault();
        }

        const now = Date.now();
        if (lastTapTime && now - lastTapTime <= Artplayer.DBCLICK_TIME) {
            clearSingleTapTimer();
            lastTapTime = 0;
            art.toggle();
            return;
        }

        lastTapTime = now;
        clearSingleTapTimer();
        singleTapTimer = window.setTimeout(() => {
            singleTapTimer = null;
            if (!art || art.video !== videoElement || isSettingOpen() || _mobileLongPressTriggered) {
                lastTapTime = 0;
                _mobileLongPressTriggered = false;
                return;
            }
            toggleControlsVisibility();
            lastTapTime = 0;
        }, Artplayer.DBCLICK_TIME);
    };

    const touchCancelHandler = () => {
        touchMoved = false;
        clearSingleTapTimer();
        lastTapTime = 0;
        _mobileLongPressTriggered = false;
    };

    videoPlayer.addEventListener(videoElement, 'touchstart', touchStartHandler, { passive: true });
    videoPlayer.addEventListener(videoElement, 'touchmove', touchMoveHandler, { passive: true });
    videoPlayer.addEventListener(videoElement, 'touchend', touchEndHandler, { passive: false });
    videoPlayer.addEventListener(videoElement, 'touchcancel', touchCancelHandler);

    _mobileTouchInputHandlers = {
        target: videoElement,
        touchstart: touchStartHandler,
        touchmove: touchMoveHandler,
        touchend: touchEndHandler,
        touchcancel: touchCancelHandler,
        get singleTapTimer() {
            return singleTapTimer;
        },
    };
}

function cleanupMobileTouchInputHandlers() {
    if (!_mobileTouchInputHandlers) return;
    const previousTarget = _mobileTouchInputHandlers.target;
    if (previousTarget) {
        previousTarget.removeEventListener('touchstart', _mobileTouchInputHandlers.touchstart);
        previousTarget.removeEventListener('touchmove', _mobileTouchInputHandlers.touchmove);
        previousTarget.removeEventListener('touchend', _mobileTouchInputHandlers.touchend);
        previousTarget.removeEventListener('touchcancel', _mobileTouchInputHandlers.touchcancel);
    }
    if (_mobileTouchInputHandlers.singleTapTimer) {
        clearTimeout(_mobileTouchInputHandlers.singleTapTimer);
    }
    _mobileTouchInputHandlers = null;
}

function cleanupLongPressHandlers() {
    if (!_longPressHandlers) return;
    const previousTarget = _longPressHandlers.target;
    const previousVideoTarget = _longPressHandlers.videoTarget;
    previousTarget?.removeEventListener('touchstart', _longPressHandlers.touchstart);
    previousTarget?.removeEventListener('touchmove', _longPressHandlers.touchmove);
    previousTarget?.removeEventListener('touchend', _longPressHandlers.touchend);
    previousTarget?.removeEventListener('touchcancel', _longPressHandlers.touchcancel);
    if (previousVideoTarget) {
        if (_longPressHandlers.videoPause) {
            previousVideoTarget.removeEventListener('pause', _longPressHandlers.videoPause);
        }
        if (_longPressHandlers.videoEnded) {
            previousVideoTarget.removeEventListener('ended', _longPressHandlers.videoEnded);
        }
    }
    _longPressHandlers = null;
}

// 设置移动端长按三倍速播放功能（B站风格）
function setupLongPressSpeedControl() {
    if (!art || !art.video || !videoPlayer) return;

    const playerElement = document.getElementById('player');
    if (!playerElement) return;
    const videoElement = art.video;
    if (!videoElement) return;

    // 🔥 先清理之前绑定的监听器，防止切集时叠加
    cleanupLongPressHandlers();

    let originalPlaybackRate = 1.0;
    let isLongPress = false;
    let longPressEligible = false;

    const NON_CENTER_TOUCH_SELECTOR = [
        '.art-bottom',
        '.art-settings',
        '.art-contextmenus',
        '.art-info',
        '.art-notice',
        '.art-loading',
        '.artplayer-plugin-danmuku',
        '.apd-config-panel',
        '.apd-style-panel',
        '.art-mask .art-state',
        'input',
        'button',
        '[role="button"]',
    ].join(', ');

    function isNonCenterTouchTarget(target) {
        return typeof target?.closest === 'function' && Boolean(target.closest(NON_CENTER_TOUCH_SELECTOR));
    }

    // 速度指示器（和原来一样，保持不变）
    let speedIndicator = null;
    function createSpeedIndicator() {
        if (!speedIndicator) {
            speedIndicator = document.createElement('div');
            speedIndicator.style.cssText = `
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(0, 0, 0, 0.8);
                color: white;
                padding: 12px 20px;
                border-radius: 8px;
                font-size: 16px;
                font-weight: bold;
                z-index: 9999;
                pointer-events: none;
                opacity: 0;
                transition: opacity 0.2s;
            `;
            playerElement.appendChild(speedIndicator);
        }
        return speedIndicator;
    }

    function showSpeedIndicator(speed) {
        const indicator = createSpeedIndicator();
        indicator.textContent = `${speed}x`;
        indicator.style.opacity = '1';
    }

    function hideSpeedIndicator() {
        if (speedIndicator) {
            speedIndicator.style.opacity = '0';
        }
    }

    // 禁用移动端右键菜单（和原来一样）
    playerElement.oncontextmenu = () => {
        if (isMobileDevice) {
            return false;
        }
        return true;
    };

    // 🔥 用具名函数，方便后续 removeEventListener
    const _touchstartHandler = function (e) {
        if (art.video.paused || isNonCenterTouchTarget(e.target)) {
            longPressEligible = false;
            _mobileLongPressTriggered = false;
            return;
        }

        longPressEligible = true;
        _mobileLongPressTriggered = false;
        originalPlaybackRate = art.video.playbackRate;

        videoPlayer.setTimer('longPress', () => {
            if (longPressEligible && !art.video.paused) {
                art.video.playbackRate = 3.0;
                isLongPress = true;
                _mobileLongPressTriggered = true;
                showSpeedIndicator(3.0);

                if (navigator.vibrate) {
                    navigator.vibrate(50);
                }
            }
        }, 500);
    };

    const _touchmoveHandler = function (e) {
        if (!longPressEligible && !isLongPress) return;

        if (!isLongPress) {
            longPressEligible = false;
            videoPlayer.clearTimer('longPress');
        }

        if (isLongPress) {
            e.preventDefault();
        }
    };

    const _touchendHandler = function (e) {
        if (!longPressEligible && !isLongPress) return;

        videoPlayer.clearTimer('longPress');
        const didHandleLongPress = isLongPress;

        if (didHandleLongPress) {
            art.video.playbackRate = originalPlaybackRate;
            isLongPress = false;
            hideSpeedIndicator();

            e.preventDefault();
            e.stopPropagation();
        }

        longPressEligible = false;
        if (!didHandleLongPress) {
            _mobileLongPressTriggered = false;
        }
    };

    const _touchcancelHandler = function () {
        if (!longPressEligible && !isLongPress) return;

        videoPlayer.clearTimer('longPress');

        if (isLongPress) {
            art.video.playbackRate = originalPlaybackRate;
            isLongPress = false;
            hideSpeedIndicator();
        }

        longPressEligible = false;
        _mobileLongPressTriggered = false;
    };

    // 🔥 注册监听器
    videoPlayer.addEventListener(videoElement, 'touchstart', _touchstartHandler, { passive: true });
    videoPlayer.addEventListener(videoElement, 'touchmove', _touchmoveHandler, { passive: false });
    videoPlayer.addEventListener(videoElement, 'touchend', _touchendHandler);
    videoPlayer.addEventListener(videoElement, 'touchcancel', _touchcancelHandler);

    // 🔥 保存引用，供下次调用时清理
    _longPressHandlers = {
        target: videoElement,
        videoTarget: videoElement,
        touchstart: _touchstartHandler,
        touchmove: _touchmoveHandler,
        touchend: _touchendHandler,
        touchcancel: _touchcancelHandler
    };

    // 视频暂停/结束时重置，使用具名函数防止切集叠加
    const _pauseResetHandler = function () {
        if (isLongPress) {
            art.video.playbackRate = originalPlaybackRate;
            isLongPress = false;
            hideSpeedIndicator();
        }
        longPressEligible = false;
        _mobileLongPressTriggered = false;
        videoPlayer.clearTimer('longPress');
    };

    const _endedResetHandler = function () {
        if (isLongPress) {
            art.video.playbackRate = originalPlaybackRate;
            isLongPress = false;
            hideSpeedIndicator();
        }
        longPressEligible = false;
        _mobileLongPressTriggered = false;
    };

    videoPlayer.addEventListener(videoElement, 'pause', _pauseResetHandler);
    videoPlayer.addEventListener(videoElement, 'ended', _endedResetHandler);

    // 保存引用到 _longPressHandlers 方便下次清理
    _longPressHandlers.videoPause = _pauseResetHandler;
    _longPressHandlers.videoEnded = _endedResetHandler;
}

// 清除视频进度记录
function clearVideoProgress() {
    const progressKey = `videoProgress_${getVideoId()}`;
    try {
        localStorage.removeItem(progressKey);
    } catch (e) {
    }
}

// 获取视频唯一标识
function getVideoId() {
    // 使用视频标题和集数索引作为唯一标识
    // If currentVideoUrl is available and more unique, prefer it. Otherwise, fallback.
    if (currentVideoUrl) {
        return `${encodeURIComponent(currentVideoUrl)}`;
    }
    return `${encodeURIComponent(currentVideoTitle)}_${currentEpisodeIndex}`;
}

let controlsLocked = false;
function toggleControlsLock() {
    const container = document.getElementById('playerContainer');
    controlsLocked = !controlsLocked;
    container.classList.toggle('controls-locked', controlsLocked);
    const icon = document.getElementById('lockIcon');
    // 切换图标：锁 / 解锁
    icon.innerHTML = controlsLocked
        ? '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d=\"M12 15v2m0-8V7a4 4 0 00-8 0v2m8 0H4v8h16v-8H6v-6z\"/>'
        : '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d=\"M15 11V7a3 3 0 00-6 0v4m-3 4h12v6H6v-6z\"/>';
}

// 支持在iframe中关闭播放器
function closeEmbeddedPlayer() {
    try {
        if (window.self !== window.top) {
            // 如果在iframe中，尝试调用父窗口的关闭方法
            if (window.parent && typeof window.parent.closeVideoPlayer === 'function') {
                window.parent.closeVideoPlayer();
                return true;
            }
        }
    } catch (e) {
        console.error('尝试关闭嵌入式播放器失败:', e);
    }
    return false;
}

function renderResourceInfoBar() {
    // 获取容器元素
    const container = document.getElementById('resourceInfoBarContainer');
    if (!container) {
        console.error('找不到资源信息卡片容器');
        return;
    }

    // 获取当前视频 source_code
    const urlParams = new URLSearchParams(window.location.search);
    const currentSource = urlParams.get('source') || '';

    // 显示临时加载状态
    container.innerHTML = `
      <div class="resource-info-bar-left flex">
        <span>加载中...</span>
        <span class="resource-info-bar-videos">-</span>
      </div>
      <button class="resource-switch-btn flex" id="switchResourceBtn" onclick="showSwitchResourceModal()">
        <span class="resource-switch-icon">
          <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 4v16m0 0l-6-6m6 6l6-6" stroke="#a67c2d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </span>
        切换资源
      </button>
    `;

    // 查找当前源名称，从 API_SITES 和 custom_api 中查找即可
    let resourceName = currentSource
    if (currentSource && API_SITES[currentSource]) {
        resourceName = API_SITES[currentSource].name;
    }
    if (resourceName === currentSource) {
        const customAPIs = JSON.parse(localStorage.getItem('customAPIs') || '[]');
        const customIndex = parseInt(currentSource.replace('custom_', ''), 10);
        if (customAPIs[customIndex]) {
            resourceName = customAPIs[customIndex].name || '自定义资源';
        }
    }

    container.innerHTML = `
      <div class="resource-info-bar-left flex">
        <span>${escapeHtml(resourceName)}</span>
        <span class="resource-info-bar-videos">${currentEpisodes.length} 个视频</span>
      </div>
      <button class="resource-switch-btn flex" id="switchResourceBtn" onclick="showSwitchResourceModal()">
        <span class="resource-switch-icon">
          <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 4v16m0 0l-6-6m6 6l6-6" stroke="#a67c2d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </span>
        切换资源
      </button>
    `;
}

// 测试视频源速率的函数
async function testVideoSourceSpeed(sourceKey, vodId) {
    try {
        const startTime = performance.now();

        // 构建API参数
        let apiParams = '';
        if (sourceKey.startsWith('custom_')) {
            const customIndex = sourceKey.replace('custom_', '');
            const customApi = getCustomApiInfo(customIndex);
            if (!customApi) {
                return { speed: -1, error: 'API配置无效' };
            }
            if (customApi.detail) {
                apiParams = '&customApi=' + encodeURIComponent(customApi.url) + '&customDetail=' + encodeURIComponent(customApi.detail) + '&source=custom';
            } else {
                apiParams = '&customApi=' + encodeURIComponent(customApi.url) + '&source=custom';
            }
        } else {
            apiParams = '&source=' + sourceKey;
        }

        // 添加时间戳防止缓存
        const timestamp = new Date().getTime();
        const cacheBuster = `&_t=${timestamp}`;

        // 获取视频详情
        const response = await fetch(`/api/detail?id=${encodeURIComponent(vodId)}${apiParams}${cacheBuster}`, {
            method: 'GET',
            cache: 'no-cache'
        });

        if (!response.ok) {
            return { speed: -1, error: '获取失败' };
        }

        const data = await response.json();

        if (!data.episodes || data.episodes.length === 0) {
            return { speed: -1, error: '无播放源' };
        }

        // 测试第一个播放链接的响应速度
        const firstEpisodeUrl = getPlayerEpisodeUrlValue(data.episodes[0]);
        if (!firstEpisodeUrl) {
            return { speed: -1, error: '链接无效' };
        }

        // 测试视频链接响应时间
        const videoTestStart = performance.now();
        try {
            const videoResponse = await fetch(firstEpisodeUrl, {
                method: 'HEAD',
                mode: 'no-cors',
                cache: 'no-cache',
                signal: AbortSignal.timeout(5000) // 5秒超时
            });

            const videoTestEnd = performance.now();
            const totalTime = videoTestEnd - startTime;

            // 返回总响应时间（毫秒）
            return { 
                speed: Math.round(totalTime),
                episodes: data.episodes.length,
                error: null 
            };
        } catch (videoError) {
            // 如果视频链接测试失败，只返回API响应时间
            const apiTime = performance.now() - startTime;
            return { 
                speed: Math.round(apiTime),
                episodes: data.episodes.length,
                error: null,
                note: 'API响应' 
            };
        }

    } catch (error) {
        return { 
            speed: -1, 
            error: error.name === 'AbortError' ? '超时' : '测试失败' 
        };
    }
}

// 格式化速度显示
function formatSpeedDisplay(speedResult) {
    if (speedResult.speed === -1) {
        return `<span class="speed-indicator error">❌ ${speedResult.error}</span>`;
    }

    const speed = speedResult.speed;
    let className = 'speed-indicator good';
    let icon = '🟢';

    if (speed > 2000) {
        className = 'speed-indicator poor';
        icon = '🔴';
    } else if (speed > 1000) {
        className = 'speed-indicator medium';
        icon = '🟡';
    }

    const note = speedResult.note ? ` (${speedResult.note})` : '';
    return `<span class="${className}">${icon} ${speed}ms${note}</span>`;
}

function getPlayerShortDramaCheck(resource = {}) {
    const checker = window.LibertyUtils?.media?.isShortDramaResource;
    if (typeof checker === 'function') return checker(resource);
    return { isShortDrama: false, reasons: [] };
}

function getSourceSwitchRawRecord(candidate = {}, fallbackVodId = '') {
    const videoInfo = candidate.videoInfo || {};
    return {
        ...candidate,
        vod_id: candidate.vod_id ?? videoInfo.vod_id ?? fallbackVodId,
        vod_name: candidate.vod_name ?? videoInfo.title ?? videoInfo.vod_name ?? '',
        vod_year: candidate.vod_year ?? videoInfo.year ?? '',
        type_name: candidate.type_name ?? videoInfo.type ?? videoInfo.category ?? '',
        vod_class: candidate.vod_class ?? videoInfo.category ?? '',
        vod_remarks: candidate.vod_remarks ?? videoInfo.remarks ?? '',
        vod_director: candidate.vod_director ?? videoInfo.director ?? '',
        vod_actor: candidate.vod_actor ?? videoInfo.actors ?? videoInfo.actor ?? '',
        vod_area: candidate.vod_area ?? videoInfo.area ?? '',
        vod_lang: candidate.vod_lang ?? videoInfo.language ?? videoInfo.lang ?? '',
        vod_content: candidate.vod_content ?? videoInfo.description ?? videoInfo.desc ?? '',
        vod_pic: candidate.vod_pic ?? videoInfo.cover ?? '',
    };
}

function getSourceSwitchMediaIdentity(media) {
    const core = getDanmuCoreRuntime()?.core;
    if (!core || !media) return null;
    return {
        recordId: media.mediaId,
        rawTitle: media.canonicalTitle || currentVideoTitle,
        parsedTitle: core.parseTitle(media.canonicalTitle || currentVideoTitle),
        aliases: media.aliases || [],
        year: media.releaseYear ?? null,
        season: media.season ?? null,
        mediaType: media.mediaType || 'unknown',
        directors: media.directors || [],
        actors: media.actors || [],
        externalIds: media.externalIds || {},
    };
}

function evaluateSourceSwitchCandidate(candidate, sourceKey, sourceName) {
    const runtime = getDanmuCoreRuntime();
    const currentContext = createProductionDanmakuContext(currentVideoTitle, currentEpisodeIndex);
    if (!runtime || !currentContext?.media) {
        return { decision: 'uncertain', resolution: null, sourceRecord: null };
    }

    const rawRecord = getSourceSwitchRawRecord(candidate, candidate?.vod_id || '');
    const sourceRecord = runtime.core.SourceNormalizer.normalize(rawRecord, {
        sourceKey,
        sourceName,
    });
    const resolution = new runtime.core.EntityResolver().resolve(
        getSourceSwitchMediaIdentity(currentContext.media),
        {
            recordId: `${sourceKey}:${sourceRecord.vodId}`,
            rawTitle: sourceRecord.rawTitle,
            parsedTitle: runtime.core.parseTitle(sourceRecord.rawTitle),
            year: sourceRecord.parsedYear,
            season: sourceRecord.parsedSeason,
            mediaType: sourceRecord.mediaType,
            directors: sourceRecord.normalizedDirector,
            actors: sourceRecord.normalizedActors,
            externalIds: {},
        }
    );
    return { decision: resolution.decision, resolution, sourceRecord };
}

function buildSourceSwitchPlaybackInput(data, sourceKey, sourceName, vodId, episodeEntries) {
    const raw = getSourceSwitchRawRecord(data, vodId);
    const episodes = episodeEntries.map((episode, index) => {
        const rawName = episode && typeof episode === 'object'
            ? (episode.rawEpisodeName ?? (
                episode.episodeNameSource === 'source' ? (episode.name ?? episode.title ?? '') : ''
            ))
            : (String(episode || '').includes('$') ? String(episode).split('$')[0] : '');
        return {
            rawIndex: Number.isInteger(episode?.rawIndex) ? episode.rawIndex : index,
            name: String(rawName || ''),
            url: getPlayerEpisodeUrlValue(episode),
            rawEntry: String(episode?.rawEntry || ''),
        };
    });
    const firstRawIndex = episodes[0]?.rawIndex;
    return {
        sourceKey,
        sourceName,
        vodId: String(vodId || raw.vod_id || ''),
        rawTitle: String(raw.vod_name || ''),
        rawYear: raw.vod_year,
        rawRemarks: raw.vod_remarks,
        rawCategory: [raw.type_name, raw.vod_class].filter(Boolean).join(' '),
        rawDirector: raw.vod_director,
        rawActors: raw.vod_actor,
        rawArea: raw.vod_area,
        rawLanguage: raw.vod_lang,
        rawDescription: raw.vod_content,
        rawCover: raw.vod_pic,
        playGroup: String(episodeEntries[0]?.playGroup || sourceName || sourceKey),
        playGroupIndex: Number.isInteger(episodeEntries[0]?.playGroupIndex)
            ? episodeEntries[0].playGroupIndex
            : 0,
        episodes,
        currentEpisodeIndex: Number.isInteger(firstRawIndex) ? firstRawIndex : 0,
    };
}

function resolveSourceSwitchEpisode(data, sourceKey, sourceName, vodId, episodeEntries) {
    const runtime = getDanmuCoreRuntime();
    const currentContext = createProductionDanmakuContext(currentVideoTitle, currentEpisodeIndex);
    if (!runtime || !currentContext?.media || !currentContext.sourceEpisode) {
        return { state: 'uncertain', targetIndex: -1, resolution: null, currentContext: null, targetContext: null };
    }

    const targetContext = runtime.core.createDanmakuPlaybackContext(
        buildSourceSwitchPlaybackInput(data, sourceKey, sourceName, vodId, episodeEntries)
    );
    const candidateEpisodes = targetContext.mediaEpisodes.map((episode) => ({
        ...episode,
        mediaId: currentContext.media.mediaId,
    }));
    const resolution = runtime.core.resolveEpisode({
        canonicalMedia: currentContext.media,
        sourceEpisode: currentContext.sourceEpisode,
        sourceSequence: currentContext.sourceEpisodes,
        candidateEpisodes,
    });
    const targetIndex = resolution.selectedEpisode
        ? candidateEpisodes.findIndex((episode) => (
            episode.canonicalEpisodeId === resolution.selectedEpisode.canonicalEpisodeId
        ))
        : -1;
    return { state: resolution.state, targetIndex, resolution, currentContext, targetContext };
}

function getSourceSwitchHandoffSide(context, episodeIndex = null) {
    if (!context?.media || context.media.identityState !== 'supported') return null;
    const canonicalEpisode = Number.isInteger(episodeIndex)
        ? context.mediaEpisodes?.[episodeIndex]
        : context.episode;
    const sourceEpisode = Number.isInteger(episodeIndex)
        ? context.sourceEpisodes?.[episodeIndex]
        : context.sourceEpisode;
    if (
        !canonicalEpisode?.canonicalEpisodeId
        || canonicalEpisode.identityState !== 'supported'
        || !sourceEpisode?.canonicalEpisodeId
        || sourceEpisode.mappingState !== 'mapped'
        || sourceEpisode.canonicalEpisodeId !== canonicalEpisode.canonicalEpisodeId
    ) {
        return null;
    }
    return {
        sourceKey: sourceEpisode.sourceKey,
        vodId: sourceEpisode.vodId,
        canonicalMediaId: context.media.mediaId,
        canonicalEpisodeId: canonicalEpisode.canonicalEpisodeId,
        episode: {
            rawIndex: sourceEpisode.rawIndex,
            playGroup: sourceEpisode.playGroup,
            playGroupIndex: sourceEpisode.playGroupIndex,
        },
    };
}

function removeSourceSwitchHandoffParams() {
    try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('switch_handoff');
        cleanUrl.searchParams.delete('switch_generation');
        cleanUrl.searchParams.delete('position');
        window.history?.replaceState?.({}, '', cleanUrl.toString());
    } catch (error) {
        window.LibertyDebug.warn('[SourceSwitchPosition] unable to clean navigation marker');
    }
}

function logSwitchResourceCandidateQuality(candidate = {}, action = 'kept', shortDramaInfo = {}) {
    window.LibertyDebug.log('[ResourceSwitch] candidate quality', {
        title: candidate.vod_name || candidate.title || candidate.name || '',
        sourceName: candidate.sourceName || candidate.source_name || '',
        episodeCount: candidate.episodeCount || candidate.episodesCount || (
            Array.isArray(candidate.episodes) ? candidate.episodes.length : 0
        ),
        type: candidate.type_name || candidate.type || candidate.category || '',
        remarks: candidate.vod_remarks || candidate.remarks || candidate.note || '',
        duration: candidate.duration || candidate.vod_duration || '',
        isShortDrama: Boolean(shortDramaInfo.isShortDrama),
        shortDramaReasons: shortDramaInfo.reasons || [],
        action
    });
}

async function showSwitchResourceModal() {
    const urlParams = new URLSearchParams(window.location.search);
    const currentSourceCode = urlParams.get('source');
    const currentVideoId = urlParams.get('id');

    const modal = document.getElementById('modal');
    const modalTitle = document.getElementById('modalTitle');
    const modalContent = document.getElementById('modalContent');

    modalTitle.innerHTML = `<span class="break-words">${escapeHtml(currentVideoTitle)}</span>`;
    modalContent.innerHTML = '<div style="text-align:center;padding:20px;color:#aaa;grid-column:1/-1;">正在加载资源列表...</div>';
    modal.classList.remove('hidden');

    // 搜索
    const resourceOptions = selectedAPIs.map((curr) => {
        if (API_SITES[curr]) {
            return { key: curr, name: API_SITES[curr].name };
        }
        const customIndex = parseInt(curr.replace('custom_', ''), 10);
        if (customAPIs[customIndex]) {
            return { key: curr, name: customAPIs[customIndex].name || '自定义资源' };
        }
        return { key: curr, name: '未知资源' };
    });
    // 过滤掉采集站兜底返回的标题完全无关的剧（如某源搜不到时返回最新热播列表）
    const normalizeSwitchTitle = (text) => String(text || '')
        .normalize('NFKC')
        .toLocaleLowerCase('zh-CN')
        .replace(/[\s\-_.·•:：,，/\\|()（）[\]【】《》"'“”‘’]+/gu, '');
    const normalizedCurrentTitle = normalizeSwitchTitle(currentVideoTitle);
    const isPlausibleUncertainCandidate = ({ identity, result }) => {
        if (identity?.decision !== 'uncertain') return false;
        const evidence = Array.isArray(identity.resolution?.evidence)
            ? identity.resolution.evidence
            : (Array.isArray(identity.evidence) ? identity.evidence : []);
        const hasTitleSupport = evidence.some((item) => (
            (item.field === 'title' || item.field === 'alias') && item.state === 'supporting'
        ));
        if (hasTitleSupport) return true;
        // 无 Core 标题支持时，仅当规范化标题存在明确包含关系（如带副标题/季后缀）才保留给人工确认
        const candidateTitle = normalizeSwitchTitle(result?.vod_name || '');
        if (!normalizedCurrentTitle || !candidateTitle) return false;
        return candidateTitle.includes(normalizedCurrentTitle) || normalizedCurrentTitle.includes(candidateTitle);
    };

    // 批量预签发各源搜索令牌，加快「切换资源」加载并节省 Functions 调用次数
    if (window.ProxyAuth?.prefetchProxyCapabilities && typeof window.buildSearchTargetUrlForApi === 'function') {
        const searchUrls = resourceOptions
            .map((opt) => window.buildSearchTargetUrlForApi(opt.key, currentVideoTitle, 1))
            .filter(Boolean);
        await window.ProxyAuth.prefetchProxyCapabilities(searchUrls, 'GET');
    }

    let allResults = [];
    await Promise.all(resourceOptions.map(async (opt) => {
        const queryResult = await searchByAPIAndKeyWord(opt.key, currentVideoTitle);
        if (queryResult.length === 0) return;

        const evaluated = queryResult.map((result) => ({
            sourceKey: opt.key,
            sourceName: opt.name,
            result,
            identity: evaluateSourceSwitchCandidate(result, opt.key, opt.name),
        }));
        const supported = evaluated.filter(({ identity }) => (
            identity.decision === 'confirmed' || identity.decision === 'supported'
        ));
        const selectable = supported.length === 1
            ? supported.map((entry) => ({ ...entry, selectionMode: 'automatic' }))
            : (supported.length > 1 ? supported : evaluated.filter(isPlausibleUncertainCandidate))
                .map((entry) => ({ ...entry, selectionMode: 'manual-required' }));
        allResults.push(...selectable);
    }));

    const currentSourceName = resourceOptions.find(opt => String(opt.key) === String(currentSourceCode))?.name || currentSourceCode || '';
    const currentShortDramaInfo = getPlayerShortDramaCheck({
        title: currentVideoTitle,
        sourceCode: currentSourceCode,
        sourceName: currentSourceName,
        episodeCount: currentEpisodes?.length || 0,
        episodes: currentEpisodes || []
    });

    if (!currentShortDramaInfo.isShortDrama) {
        allResults = allResults.filter(({ sourceKey, sourceName, result }) => {
            if (!result) return false;
            const candidate = {
                ...result,
                sourceCode: sourceKey,
                sourceName,
                episodeCount: result.episodeCount || result.episodesCount || 0
            };
            const shortDramaInfo = getPlayerShortDramaCheck(candidate);
            if (shortDramaInfo.isShortDrama) {
                logSwitchResourceCandidateQuality(candidate, 'filtered', shortDramaInfo);
                return false;
            }
            logSwitchResourceCandidateQuality(candidate, 'kept', shortDramaInfo);
            return true;
        });
    } else {
        window.LibertyDebug.log('[ResourceSwitch] current video is short drama, keep short-drama candidates', {
            title: currentVideoTitle,
            sourceName: currentSourceName,
            episodeCount: currentEpisodes?.length || 0,
            shortDramaReasons: currentShortDramaInfo.reasons || []
        });
    }

    // 更新状态显示：开始速率测试
    modalContent.innerHTML = '<div style="text-align:center;padding:20px;color:#aaa;grid-column:1/-1;">正在测试各资源速率...</div>';

    // 同时测试所有资源的速率
    const speedResults = {};
    await Promise.all(allResults.map(async ({ sourceKey, result }) => {
        if (result) {
            speedResults[`${sourceKey}:${result.vod_id}`] = await testVideoSourceSpeed(sourceKey, result.vod_id);
        }
    }));

    // 对结果进行排序
    const sortedResults = allResults.sort((entryA, entryB) => {
        const { sourceKey: keyA, result: resultA } = entryA;
        const { sourceKey: keyB, result: resultB } = entryB;
        // 当前播放的源放在最前面
        const isCurrentA = String(keyA) === String(currentSourceCode) && String(resultA.vod_id) === String(currentVideoId);
        const isCurrentB = String(keyB) === String(currentSourceCode) && String(resultB.vod_id) === String(currentVideoId);

        if (isCurrentA && !isCurrentB) return -1;
        if (!isCurrentA && isCurrentB) return 1;

        // Core 已验证作品始终排在需人工确认作品前面，避免低置信度结果抢占前排
        const verifiedA = entryA.selectionMode === 'automatic' ? 0 : 1;
        const verifiedB = entryB.selectionMode === 'automatic' ? 0 : 1;
        if (verifiedA !== verifiedB) return verifiedA - verifiedB;

        // 同级别内按照速度排序，速度快的在前面（速度为-1表示失败，排到最后）
        const speedA = speedResults[`${keyA}:${resultA.vod_id}`]?.speed || 99999;
        const speedB = speedResults[`${keyB}:${resultB.vod_id}`]?.speed || 99999;

        if (speedA === -1 && speedB !== -1) return 1;
        if (speedA !== -1 && speedB === -1) return -1;
        if (speedA === -1 && speedB === -1) return 0;

        return speedA - speedB;
    });

    if (sortedResults.length === 0) {
        modalContent.innerHTML = '<div style="text-align:center;padding:28px;color:#aaa;grid-column:1/-1;">未在其他已选资源站中找到匹配作品</div>';
        return;
    }

    // 渲染资源列表
    let html = '<div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 p-4">';

    for (const { sourceKey, sourceName, result, identity, selectionMode } of sortedResults) {
        if (!result) continue;

        // 修复 isCurrentSource 判断，确保类型一致
        const isCurrentSource = String(sourceKey) === String(currentSourceCode) && String(result.vod_id) === String(currentVideoId);
        const speedResult = speedResults[`${sourceKey}:${result.vod_id}`] || { speed: -1, error: '未测试' };
        const safeSourceKey = escapeJsString(sourceKey);
        const safeVodId = escapeJsString(result.vod_id || '');
        const safeVodName = escapeHtml(result.vod_name || '未知资源');
        const safeSourceName = escapeHtml(sourceName);
        const safeImageUrl = getSafeImageUrl(result.vod_pic || '');
        const requiresManualConfirmation = selectionMode === 'manual-required';
        const identityLabel = requiresManualConfirmation ? '需人工确认作品' : 'Core 已验证作品';

        html += `
            <div class="relative group ${isCurrentSource ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:scale-105 transition-transform'}" 
                 ${!isCurrentSource ? `onclick="switchToResource('${safeSourceKey}', '${safeVodId}', ${requiresManualConfirmation})"` : ''}>
                <div class="aspect-[2/3] rounded-lg overflow-hidden bg-gray-800 relative">
                    ${safeImageUrl ? `<img src="${escapeHtml(safeImageUrl)}"
                         alt="${safeVodName}"
                         class="w-full h-full object-cover"
                         referrerpolicy="no-referrer"
                         onerror="this.style.display='none';this.nextElementSibling?.classList.remove('hidden');">` : ''}
                    <div class="${safeImageUrl ? 'hidden ' : ''}w-full h-full flex items-center justify-center text-gray-500 text-xs">无封面</div>
                    
                    <!-- 速率显示在图片右上角 -->
                    <div class="absolute top-1 right-1 speed-badge bg-black bg-opacity-75">
                        ${formatSpeedDisplay(speedResult)}
                    </div>
                </div>
                <div class="mt-2">
                    <div class="text-xs font-medium text-gray-200 truncate">${safeVodName}</div>
                    <div class="text-[10px] text-gray-400 truncate">${safeSourceName}</div>
                    <div class="text-[10px] text-gray-500 truncate">${escapeHtml(identityLabel)}</div>
                    <div class="text-[10px] text-gray-500 mt-1">
                        ${speedResult.episodes ? `${speedResult.episodes}集` : ''}
                    </div>
                </div>
                ${isCurrentSource ? `
                    <div class="absolute inset-0 flex items-center justify-center">
                        <div class="bg-blue-600 bg-opacity-75 rounded-lg px-2 py-0.5 text-xs text-white font-medium">
                            当前播放
                        </div>
                    </div>
                ` : ''}
            </div>
        `;
    }

    html += '</div>';
    modalContent.innerHTML = html;
}

function showSourceSwitchEpisodeFallback(sourceKey, vodId, episodeEntries, reason) {
    const modal = document.getElementById('modal');
    const modalTitle = document.getElementById('modalTitle');
    const modalContent = document.getElementById('modalContent');
    if (!modal || !modalTitle || !modalContent) return;

    modalTitle.textContent = '请选择对应播放项';
    const buttons = episodeEntries.map((episode, index) => {
        const label = episode?.rawEpisodeName || episode?.name || episode?.displayEpisodeName || `播放项 ${index + 1}`;
        return `<button class="episode-btn" onclick="switchToResource('${escapeJsString(sourceKey)}', '${escapeJsString(vodId)}', true, ${index})">${escapeHtml(label)}</button>`;
    }).join('');
    modalContent.innerHTML = `
        <div class="col-span-full text-sm text-gray-400 mb-3">${escapeHtml(reason || 'Core 无法自动确认对应剧集，请手动选择。')}</div>
        <div class="episode-grid col-span-full">${buttons}</div>
    `;
    modal.classList.remove('hidden');
}

// 切换资源的函数
async function switchToResource(sourceKey, vodId, manualMediaConfirmation = false, manualTargetIndex = null) {
    // 关闭模态框
    document.getElementById('modal').classList.add('hidden');

    showLoading();
    try {
        // 构建API参数
        let apiParams = '';

        // 处理自定义API源
        if (sourceKey.startsWith('custom_')) {
            const customIndex = sourceKey.replace('custom_', '');
            const customApi = getCustomApiInfo(customIndex);
            if (!customApi) {
                showToast('自定义API配置无效', 'error');
                hideLoading();
                return;
            }
            // 传递 detail 字段
            if (customApi.detail) {
                apiParams = '&customApi=' + encodeURIComponent(customApi.url) + '&customDetail=' + encodeURIComponent(customApi.detail) + '&source=custom';
            } else {
                apiParams = '&customApi=' + encodeURIComponent(customApi.url) + '&source=custom';
            }
        } else {
            // 内置API
            apiParams = '&source=' + sourceKey;
        }

        // Add a timestamp to prevent caching
        const timestamp = new Date().getTime();
        const cacheBuster = `&_t=${timestamp}`;
        const response = await fetchWithRetry(`/api/detail?id=${encodeURIComponent(vodId)}${apiParams}${cacheBuster}`);

        const data = await response.json();

        const sourceName = API_SITES[sourceKey]?.name || getCustomApiInfo(sourceKey.replace('custom_', ''))?.name || sourceKey;
        const mediaIdentity = evaluateSourceSwitchCandidate(data, sourceKey, sourceName);
        if (mediaIdentity.decision === 'rejected') {
            showToast('该资源与当前作品身份冲突，已阻止切换', 'error');
            return;
        }
        if (mediaIdentity.decision === 'uncertain' && !manualMediaConfirmation) {
            showToast('该资源作品身份不确定，请从资源列表手动确认', 'warning');
            return;
        }

        // Use the exact target title that passed the source-switch identity
        // boundary for every handoff to the new player page. Mixing the old
        // source title into the URL with the target title in playback storage
        // makes beginPlaybackSession correctly reject its own new metadata.
        const targetVideoTitle = String(mediaIdentity.sourceRecord?.rawTitle || '').trim()
            || String(currentVideoTitle || '').trim()
            || '未知视频';

        const episodeEntries = Array.isArray(data.episodes)
            ? data.episodes.filter(episode => getPlayerEpisodeUrlValue(episode))
            : [];
        const playableEpisodes = episodeEntries.map(getPlayerEpisodeUrlValue);

        if (playableEpisodes.length === 0) {
            showToast('未找到播放资源', 'error');
            hideLoading();
            return;
        }

        const episodeResolution = resolveSourceSwitchEpisode(
            data,
            sourceKey,
            sourceName,
            vodId,
            episodeEntries
        );
        let targetIndex = episodeResolution.targetIndex;
        if (Number.isInteger(manualTargetIndex)) {
            if (manualTargetIndex < 0 || manualTargetIndex >= episodeEntries.length) {
                showToast('手动选择的播放项无效', 'error');
                return;
            }
            targetIndex = manualTargetIndex;
        } else if (targetIndex < 0) {
            if (episodeResolution.state === 'rejected') {
                showToast('目标资源的剧集身份与当前剧集冲突', 'error');
                return;
            }
            showSourceSwitchEpisodeFallback(
                sourceKey,
                vodId,
                episodeEntries,
                episodeResolution.resolution?.reason || 'Core 无法自动确认对应剧集，请手动选择。'
            );
            return;
        }

        // 获取目标集数的URL
        const targetUrl = playableEpisodes[targetIndex];

        const handoffApi = window.LibertyUtils?.sourceSwitchPositionHandoff;
        handoffApi?.clear?.();
        let positionHandoff = null;
        const automaticEpisodeMatch = (
            !Number.isInteger(manualTargetIndex)
            && (episodeResolution.state === 'verified' || episodeResolution.state === 'supported')
        );
        const automaticMediaMatch = (
            mediaIdentity.decision === 'confirmed' || mediaIdentity.decision === 'supported'
        );
        if (
            handoffApi
            && !isWatchRoomLaunch()
            && automaticMediaMatch
            && automaticEpisodeMatch
            && targetIndex === episodeResolution.targetIndex
        ) {
            const source = getSourceSwitchHandoffSide(episodeResolution.currentContext);
            const target = getSourceSwitchHandoffSide(episodeResolution.targetContext, targetIndex);
            const currentVideo = art?.video;
            if (source && target && currentVideo) {
                positionHandoff = handoffApi.create({
                    generation: playerLifecycle.generation,
                    currentTime: currentVideo.currentTime,
                    oldDuration: currentVideo.duration,
                    isLive: currentVideo.duration === Infinity,
                    ended: currentVideo.ended,
                    source,
                    target,
                });
            }
        }

        const watchUrl = new URL('player.html', window.location.href);
        watchUrl.searchParams.set('id', vodId);
        watchUrl.searchParams.set('source', sourceKey);
        watchUrl.searchParams.set('url', targetUrl);
        watchUrl.searchParams.set('index', String(targetIndex));
        watchUrl.searchParams.set('title', targetVideoTitle);
        if (positionHandoff?.nonce) {
            watchUrl.searchParams.set('switch_handoff', positionHandoff.nonce);
            watchUrl.searchParams.set('switch_generation', String(positionHandoff.generation));
        }

        // 保存当前状态到localStorage
        try {
            const playbackState = window.LibertyUtils?.playbackState;
            if (playbackState) {
                const videoInfo = data.videoInfo || {};
                playbackState.writePlaybackSession({
                    title: targetVideoTitle,
                    year: videoInfo.year || data.vod_year || '',
                    category: videoInfo.category || '',
                    type: videoInfo.type || data.type_name || data.vod_class || '',
                    remarks: videoInfo.remarks || data.vod_remarks || '',
                    director: videoInfo.director || data.vod_director || '',
                    actors: videoInfo.actors || videoInfo.actor || data.vod_actor || '',
                    area: videoInfo.area || data.vod_area || '',
                    language: videoInfo.language || videoInfo.lang || data.vod_lang || '',
                    sourceName: videoInfo.source_name || sourceKey,
                    sourceCode: sourceKey,
                    vodId,
                    episodeIndex: targetIndex,
                    episodes: episodeEntries
                });
            } else {
                localStorage.setItem('currentVideoTitle', targetVideoTitle);
                localStorage.setItem('currentEpisodes', JSON.stringify(playableEpisodes));
                localStorage.setItem('currentEpisodeEntries', JSON.stringify(episodeEntries));
                localStorage.setItem('currentEpisodeIndex', targetIndex);
                localStorage.setItem('currentSourceCode', sourceKey);
            }
            localStorage.setItem('lastPlayTime', Date.now());
        } catch (e) {
            console.error('保存播放状态失败:', e);
        }

        // 跳转到播放页面
        window.location.href = watchUrl.toString();

    } catch (error) {
        console.error('切换资源失败:', error);
        showToast('切换资源失败，请稍后重试', 'error');
    } finally {
        hideLoading();
    }
}
// 关闭弹幕源弹窗
function closeDanmuSourceModal() {
    if (danmuSourceSearchController && !danmuSourceSearchController.signal.aborted) {
        danmuSourceSearchController.abort('manual-modal-closed');
    }
    danmuSourceSearchController = null;
    document.getElementById('danmuSourceModal').classList.add('hidden');
}

function danmuIdentityDecisionLabel(decision) {
    const labels = {
        confirmed: '身份已确认',
        supported: '证据支持',
        uncertain: '信息不足',
        rejected: '身份冲突',
    };
    return labels[decision] || '待验证';
}

function danmuTerminalMatchesContext(terminal, context) {
    const contextKey = getDanmuTransactionContextKey(context);
    return Boolean(
        contextKey
        && terminal?.key
        && terminal.episodeIndex === currentEpisodeIndex
        && String(terminal.key).startsWith(`${contextKey}|`)
    );
}

function danmuBindingMatchesContext(binding, context, candidate, terminal) {
    if (!binding || !context?.media || !candidate) return false;
    if (String(binding.canonicalMediaId || '') !== String(context.media.mediaId || '')) return false;
    if (String(binding.danmuAnimeId || '') !== String(candidate.animeId || '')) return false;
    if (!binding.danmuEpisodeId) return false;

    const observedItemId = terminal?.matchInfo?.danmuItemId
        || terminal?.matchInfo?.episodeId
        || '';
    if (observedItemId && String(observedItemId) !== String(binding.danmuEpisodeId)) return false;

    if (binding.scope === 'whole_media') return true;
    return binding.scope === 'canonical_episode'
        && Boolean(context.episode?.canonicalEpisodeId)
        && String(binding.canonicalEpisodeId || '') === String(context.episode.canonicalEpisodeId);
}

function getDanmuModalCandidateState(candidate, identity, context) {
    const isWholeMediaContext = context?.media?.mediaType === 'movie';
    const terminal = danmuTerminalMatchesContext(currentDanmuCache, context)
        ? currentDanmuCache
        : null;
    const bindingMatches = danmuBindingMatchesContext(
        terminal?.binding,
        context,
        candidate,
        terminal,
    );
    const providerMatches = String(
        terminal?.matchInfo?.providerAnimeId
            || terminal?.matchInfo?.animeId
            || terminal?.binding?.danmuAnimeId
            || ''
    ) === String(candidate.animeId || '');

    if (bindingMatches) {
        const scopeLabel = terminal.binding.scope === 'whole_media'
            ? '影片内容已验证'
            : '当前剧集已验证';
        if (terminal.state === 'success') {
            return { state: 'current', label: `当前使用 · ${scopeLabel}`, isActive: true };
        }
        if (terminal.state === 'comments-empty') {
            return { state: 'empty', label: `暂无弹幕 · ${scopeLabel}`, isActive: true };
        }
        if (terminal.state === 'binding-supported' || terminal.state === 'binding-verified') {
            return {
                state: terminal.binding.scope === 'whole_media'
                    ? 'whole-media-verified'
                    : 'episode-verified',
                label: scopeLabel,
                isActive: false,
            };
        }
        return { state: 'failed', label: `${scopeLabel} · 加载失败`, isActive: false };
    }

    if (terminal && providerMatches) {
        if (terminal.state === 'episode-uncertain'
            || terminal.state === 'episode-not-found'
            || terminal.state === 'episode-rejected') {
            if (isWholeMediaContext) {
                return { state: 'whole-media-uncertain', label: '影片内容身份不确定', isActive: false };
            }
            return { state: 'episode-uncertain', label: '当前剧集身份不确定', isActive: false };
        }
        if (terminal.state === 'candidate-uncertain'
            || terminal.state === 'candidate-conflict'
            || terminal.state === 'candidate-not-found'
            || terminal.state === 'media-unresolved') {
            return { state: 'media-uncertain', label: '作品身份不确定', isActive: false };
        }
        if (terminal.state && terminal.state !== 'aborted') {
            return { state: 'failed', label: '验证或加载失败', isActive: false };
        }
    }

    const contextKey = getDanmuTransactionContextKey(context);
    const activeKey = String(activeDanmuResolutionTransaction?.key || '');
    if (contextKey && activeKey.startsWith(`${contextKey}|`)) {
        const activeProviderId = activeKey.slice(contextKey.length + 1).split('|')[0];
        if (activeProviderId === 'auto' || activeProviderId === String(candidate.animeId || '')) {
            return { state: 'validating', label: '正在验证', isActive: false };
        }
    }

    if (identity.decision === 'confirmed' || identity.decision === 'supported') {
        return {
            state: 'media-verified',
            label: isWholeMediaContext
                ? '作品身份已验证 · 影片内容待验证'
                : '作品身份已验证 · 当前剧集待验证',
            isActive: false,
        };
    }
    if (identity.decision === 'uncertain') {
        return { state: 'media-uncertain', label: '作品身份不确定', isActive: false };
    }
    if (identity.decision === 'rejected') {
        return { state: 'failed', label: '作品身份冲突', isActive: false };
    }
    return { state: 'candidate', label: '候选 · 待验证', isActive: false };
}

function renderManualDanmuEpisodeChoices(candidate, resolution) {
    const modal = document.getElementById('danmuSourceModal');
    const modalContent = document.getElementById('danmuSourceList');
    const candidates = resolution?.result?.episodeResolution?.candidates || [];
    if (!modal || !modalContent || !candidates.length) return false;

    const safeAnimeId = escapeHtml(candidate.animeId);
    let html = `
        <div class="space-y-3 p-2">
            <div class="text-sm text-gray-300">
                已选择作品：${escapeHtml(candidate.animeTitle)}。当前剧集仍有多个身份兼容候选，请确认具体弹幕剧集。
            </div>
    `;
    candidates.forEach((episode) => {
        const episodeId = escapeHtml(episode.episodeId || '');
        const episodeTitle = escapeHtml(episode.episodeTitle || '未命名剧集');
        html += `
            <button
                type="button"
                data-danmu-anime-id="${safeAnimeId}"
                data-danmu-episode-id="${episodeId}"
                class="danmu-episode-choice w-full text-left px-4 py-3 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 border-2 border-transparent">
                <div class="font-medium">${episodeTitle}</div>
                <div class="text-xs opacity-70 mt-1">剧集 ID：${episodeId}</div>
            </button>
        `;
    });
    html += '</div>';
    modalContent.innerHTML = html;
    modal.classList.remove('hidden');
    modalContent.querySelectorAll('.danmu-episode-choice').forEach((button) => {
        button.addEventListener('click', () => {
            confirmDanmuEpisodeChoice(
                button.dataset.danmuAnimeId || '',
                button.dataset.danmuEpisodeId || '',
            );
        });
    });
    return true;
}

async function showDanmuSourceModal() {
    if (!isDanmuServiceEnabled()) {
        showToast('弹幕功能未启用', 'error');
        return;
    }

    const runtime = getDanmuCoreRuntime();
    const context = createProductionDanmakuContext(currentVideoTitle, currentEpisodeIndex);
    const modal = document.getElementById('danmuSourceModal');
    const modalContent = document.getElementById('danmuSourceList');
    if (
        !runtime
        || !context
        || !modal
        || !modalContent
        || !runtime.core.adaptDanmuSearchAnime
        || !runtime.core.adaptDanmakuCandidate
    ) {
        showToast('Liberty Core V2 尚未就绪', 'error');
        return;
    }
    if (!context.media?.canonicalTitle) {
        showToast('当前影片标题信息不足，无法搜索弹幕源', 'warning');
        return;
    }

    danmuSourceSearchController?.abort('superseded-manual-search');
    const controller = new AbortController();
    danmuSourceSearchController = controller;
    manualDanmuCandidates.clear();
    modalContent.innerHTML = '<div class="text-center py-8 text-gray-400">正在搜索弹幕源...</div>';
    modal.classList.remove('hidden');

    const response = await runtime.client.searchAnime(context.media.canonicalTitle, {
        signal: controller.signal,
    });
    if (controller.signal.aborted || danmuSourceSearchController !== controller) return;
    if (!response.ok) {
        const message = response.error.kind === 'rate-limited'
            ? '弹幕服务请求过快，请稍后重试'
            : '弹幕源搜索失败，请稍后重试';
        modalContent.innerHTML = `<div class="text-center py-8 text-red-400">${escapeHtml(message)}</div>`;
        danmuDebugWarn('[DanmuCore] manual candidate search failed', response.error);
        return;
    }

    const candidates = response.data.animes.map(runtime.core.adaptDanmuSearchAnime);
    const candidateResolution = runtime.candidateResolver.resolve(context.media, candidates);
    const evaluations = [...candidateResolution.evaluations];
    if (!evaluations.length) {
        modalContent.innerHTML = '<div class="text-center py-8 text-gray-400">未找到匹配的弹幕源</div>';
        return;
    }

    const priority = { confirmed: 0, supported: 1, uncertain: 2, rejected: 3 };
    evaluations.sort((left, right) => (
        (priority[left.identity.decision] ?? 4) - (priority[right.identity.decision] ?? 4)
    ));
    let html = '<div class="space-y-2 max-h-[60vh] overflow-y-auto p-2">';
    evaluations.slice(0, 20).forEach(({ candidate, identity }) => {
        manualDanmuCandidates.set(String(candidate.animeId), candidate);
        const presentation = getDanmuModalCandidateState(candidate, identity, context);
        const isActive = presentation.isActive;
        const rejected = identity.decision === 'rejected';
        const year = candidate.year ? String(candidate.year) : '年份未知';
        const candidateIdentity = runtime.core.adaptDanmakuCandidate(candidate);
        const resolvedSeason = Number.isInteger(candidateIdentity.season) && candidateIdentity.season > 0
            ? candidateIdentity.season
            : null;
        const season = resolvedSeason ? `第${resolvedSeason}季` : '季数未知';
        const evidenceLabel = danmuIdentityDecisionLabel(identity.decision);
        const activeBadge = presentation.state === 'empty'
            ? '暂无弹幕'
            : '✓ 当前使用';
        html += `
            <button
                type="button"
                data-danmu-anime-id="${escapeHtml(candidate.animeId)}"
                data-danmu-status="${escapeHtml(presentation.state)}"
                ${rejected ? 'disabled' : ''}
                class="danmu-source-button w-full text-left px-4 py-3 rounded-lg transition-all ${
                    isActive
                        ? 'bg-blue-600 text-white shadow-lg border-2 border-blue-400'
                        : rejected
                            ? 'bg-gray-900 text-gray-500 border-2 border-transparent cursor-not-allowed'
                            : 'bg-gray-800 hover:bg-gray-700 text-gray-200 border-2 border-transparent'
                }">
                <div class="flex items-center justify-between gap-2 min-w-0">
                    <div class="danmu-source-name font-medium min-w-0">${escapeHtml(candidate.animeTitle)}</div>
                    ${isActive ? `<span class="danmu-source-badge text-yellow-300 text-sm shrink-0">${activeBadge}</span>` : ''}
                </div>
                <div class="danmu-source-meta text-sm opacity-75 mt-1">
                    ${escapeHtml(year)} · ${escapeHtml(season)} · ${escapeHtml(evidenceLabel)} · ${escapeHtml(presentation.label)}
                </div>
            </button>
        `;
    });
    html += '</div>';
    modalContent.innerHTML = html;
    modalContent.querySelectorAll('.danmu-source-button:not([disabled])').forEach((button) => {
        button.addEventListener('click', () => switchDanmuSource(button.dataset.danmuAnimeId || ''));
    });
    danmuDebugLog('[DanmuCore] manual candidate evidence', evaluations.map(({ candidate, identity }) => {
        const presentation = getDanmuModalCandidateState(candidate, identity, context);
        return {
            animeId: candidate.animeId,
            animeTitle: candidate.animeTitle,
            decision: identity.decision,
            reason: identity.reason,
            terminalState: presentation.state,
            current: presentation.isActive,
        };
    }));
}

async function applyManualDanmuResolution(candidate, manualEpisodeId = null) {
    if (!art?.plugins?.artplayerPluginDanmuku) {
        showToast('播放器未就绪', 'error');
        return;
    }

    showToast(`正在验证弹幕源: ${candidate.animeTitle}...`, 'info');

    const resolution = await resolveDanmakuWithCore({
        title: currentVideoTitle,
        episodeIndex: currentEpisodeIndex,
        reason: manualEpisodeId ? 'manual-episode' : 'manual-work',
        manualCandidate: candidate,
        manualEpisodeId,
    });
    if (resolution.stale) return;
    if (resolution.request && !isCurrentDanmakuRequest(
        resolution.request,
        resolution.context?.currentEpisodeIndex ?? currentEpisodeIndex,
    )) return;

    const result = resolution.result;
    const manualWorkAccepted = result?.candidateResolution?.selectedBy === 'manual'
        && result.candidateResolution.selected?.animeId === candidate.animeId;
    if (manualWorkAccepted) {
        const previousChoices = currentSessionDanmuSource?.manualCandidate?.animeId === candidate.animeId
            ? { ...(currentSessionDanmuSource.episodeChoices || {}) }
            : {};
        if (manualEpisodeId && resolution.context?.episode?.canonicalEpisodeId) {
            previousChoices[resolution.context.episode.canonicalEpisodeId] = manualEpisodeId;
        }
        currentSessionDanmuSource = {
            animeId: candidate.animeId,
            animeTitle: candidate.animeTitle,
            sourceName: candidate.animeTitle,
            selectedBy: 'manual',
            canonicalMediaId: resolution.context?.media?.mediaId || '',
            canonicalTitle: resolution.context?.media?.canonicalTitle || '',
            manualCandidate: candidate,
            episodeChoices: previousChoices,
            updatedAt: Date.now(),
        };
    }

    if (result?.state === 'episode-uncertain' && result.episodeResolution?.candidates?.length) {
        if (renderManualDanmuEpisodeChoices(candidate, resolution)) {
            showToast('请确认当前弹幕剧集', 'warning');
            return;
        }
    }

    if (!result?.binding) {
        const isWholeMediaContext = resolution.context?.media?.mediaType === 'movie';
        const stateMessages = {
            'candidate-conflict': '所选作品与当前影片身份冲突',
            'episode-rejected': '所选弹幕剧集与当前播放剧集冲突',
            'episode-not-found': '该作品中未找到当前剧集',
            'episode-uncertain': isWholeMediaContext
                ? '影片内容信息不足，无法安全匹配'
                : '当前剧集信息不足，无法安全匹配',
            'rate-limited': '弹幕服务请求过快，请稍后重试',
        };
        showToast(stateMessages[result?.state] || '无法安全匹配该弹幕源', 'warning');
        return;
    }

    currentDanmuCache = { key: '', episodeIndex: -1, danmuList: null, state: '', timestamp: 0 };
    await clearCurrentDanmukuPlugin('manual-source');
    if (resolution.request && !isCurrentDanmakuRequest(
        resolution.request,
        resolution.context?.currentEpisodeIndex ?? currentEpisodeIndex,
    )) return;

    const cacheKey = getDanmuCoreCacheKey(
        resolution.context,
        candidate,
        manualEpisodeId,
    );
    const terminal = {
        key: cacheKey,
        episodeIndex: currentEpisodeIndex,
        danmuList: result.state === 'success' ? resolution.danmuku : [],
        state: result.state,
        binding: result.binding,
        matchInfo: lastDanmuMatchInfo ? { ...lastDanmuMatchInfo } : null,
        fetchStats: lastDanmuFetchStats ? { ...lastDanmuFetchStats } : null,
        timestamp: Date.now(),
        ttlMs: getDanmuTerminalCacheTtl(result.state),
    };
    currentDanmuCache = terminal;
    writeDanmuTerminalResult(cacheKey, terminal);

    if (result.state === 'success') {
        await applyDanmakuRuntimeState({
            reason: manualEpisodeId ? 'manual-episode' : 'manual-source',
            danmuku: resolution.danmuku,
            reload: true,
        });
        document.getElementById('danmuSourceModal')?.classList.add('hidden');
        showToast(`✓ 已切换到: ${candidate.animeTitle} (${resolution.danmuku.length}条)`, 'success');
    } else if (result.state === 'comments-empty') {
        document.getElementById('danmuSourceModal')?.classList.add('hidden');
        showToast(
            resolution.context?.media?.mediaType === 'movie'
                ? '该影片暂无弹幕'
                : '该弹幕剧集暂无弹幕',
            'warning',
        );
    } else {
        showToast('弹幕加载失败，请稍后重试', 'warning');
    }

}

async function switchDanmuSource(animeId) {
    const candidate = manualDanmuCandidates.get(String(animeId));
    if (!candidate) {
        showToast('弹幕源候选已失效，请重新搜索', 'warning');
        return;
    }
    await applyManualDanmuResolution(candidate);
}

async function confirmDanmuEpisodeChoice(animeId, episodeId) {
    const candidate = manualDanmuCandidates.get(String(animeId))
        || currentSessionDanmuSource?.manualCandidate;
    if (!candidate || String(candidate.animeId) !== String(animeId) || !episodeId) {
        showToast('弹幕剧集候选已失效，请重新选择', 'warning');
        return;
    }
    await applyManualDanmuResolution(candidate, String(episodeId));
}

// ============================================
// 🐛 全局调试函数
// ============================================
window.debugPlayer = function() {
    if (videoPlayer) {
        window.LibertyDebug.log('=== VideoPlayer 状态 ===');
        videoPlayer.logStatus();
        window.LibertyDebug.log('\n=== 全局变量状态 ===');
        console.table({
            art: !!art,
            currentHls: !!currentHls,
            currentVideoTitle,
            currentEpisodeIndex,
            currentDanmuAnimeId,
            currentDanmuSourceName,
            danmuDisplayConfig: JSON.stringify(danmuDisplayConfig)
        });
    } else {
        console.warn('⚠️ videoPlayer 未初始化');
    }
};

window.cleanupPlayer = function() {
    invalidatePlayerLifecycle('manual-cleanup');
    if (videoPlayer) {
        videoPlayer.destroy({ preserveLifecycle: true });
        videoPlayer = null;
        window.LibertyDebug.log('✅ 播放器已手动清理');
    }
};

window.LibertyDebug.log('✅ 播放器修复补丁已加载');
window.LibertyDebug.log('💡 调试命令:');
window.LibertyDebug.log('   - debugPlayer() : 查看播放器状态');
window.LibertyDebug.log('   - cleanupPlayer() : 手动清理播放');
