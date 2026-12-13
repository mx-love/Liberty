import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadLimitDanmakuList(isMobileDevice = false) {
    const playerSource = fs.readFileSync(path.join(rootDir, 'js', 'player.js'), 'utf8');
    const start = playerSource.indexOf('const MAX_DANMAKU =');
    const end = playerSource.indexOf('function getDanmuBaseUrl()', start);
    assert.ok(start !== -1 && end !== -1, 'Expected limitDanmakuList block in js/player.js');
    const snippet = playerSource.slice(start, end);
    const context = { isMobileDevice, Map, Array, Number, Math };
    vm.runInNewContext(`${snippet}\nthis.limitDanmakuList = limitDanmakuList;\nthis.MAX_DANMAKU = MAX_DANMAKU;\nthis.MAX_DANMAKU_PER_SECOND = MAX_DANMAKU_PER_SECOND;`, context);
    return context;
}

test('limitDanmakuList caps per-second burst density and samples evenly across full episode', () => {
    const { limitDanmakuList, MAX_DANMAKU, MAX_DANMAKU_PER_SECOND } = loadLimitDanmakuList(false);

    // 模拟热门综艺/剧集：每秒 20 条弹幕，总时长 2000 秒（共 40,000 条）
    const denseList = [];
    for (let sec = 0; sec < 2000; sec += 1) {
        for (let k = 0; k < 20; k += 1) {
            denseList.push({ time: sec + k * 0.04, text: `s${sec}-${k}` });
        }
    }

    const limited = limitDanmakuList(denseList);
    assert.ok(limited.length <= MAX_DANMAKU, `expected <= ${MAX_DANMAKU}, got ${limited.length}`);
    assert.equal(limited.length, MAX_DANMAKU);

    // 校验全片覆盖：片尾（> 1800s）仍必须保留弹幕，不能只保留片头
    const lastTime = limited[limited.length - 1].time;
    assert.ok(lastTime > 1950, `expected danmaku near end of video, got lastTime=${lastTime}`);

    // 校验每秒密度上限
    const counts = new Map();
    for (const item of limited) {
        const sec = Math.floor(item.time);
        counts.set(sec, (counts.get(sec) || 0) + 1);
    }
    for (const [sec, count] of counts.entries()) {
        assert.ok(count <= MAX_DANMAKU_PER_SECOND, `second ${sec} exceeded cap: ${count}`);
    }
});

test('artplayer-plugin-danmuku prevents duplicate RAF loops, expires stale ready items, and loads fast', async () => {
    const pluginSource = fs.readFileSync(path.join(rootDir, 'libs', 'artplayer-plugin-danmuku.js'), 'utf8');

    const rafCallbacks = new Map();
    let nextRafId = 1;
    let cancelledRafIds = [];
    let activeWorkers = [];

    class FakeWorker {
        constructor() {
            this.onmessage = null;
            this.messages = [];
            activeWorkers.push(this);
        }
        postMessage(msg) {
            this.messages.push(msg);
            // 立即返回无空位（模拟 1/4 屏轨道已满）
            queueMicrotask(() => {
                this.onmessage?.({ data: { id: msg.id, result: undefined } });
            });
        }
        terminate() {}
    }

    const createFakeElement = () => ({
        style: {},
        dataset: {},
        className: '',
        textContent: '',
        clientWidth: 800,
        clientHeight: 450,
        offsetTop: 10,
        parentNode: null,
        children: [],
        appendChild(child) {
            child.parentNode = this;
            this.children.push(child);
            return child;
        },
        getBoundingClientRect() {
            return { left: 0, top: 0, width: 800, height: 450 };
        },
        querySelector() { return null; },
        addEventListener() {},
        removeEventListener() {},
    });

    const handlers = new Map();
    const fakeArt = {
        playing: true,
        currentTime: 10,
        playbackRate: 1,
        plugins: {},
        constructor: {
            utils: {
                clamp: (v, min, max) => Math.min(Math.max(v, min), max),
                errorHandle: (cond, msg) => { if (!cond) throw new Error(msg); },
                setStyles: () => {},
                addClass: () => {},
                append: (parent, child) => child,
                query: () => null,
                tooltip: () => {},
                inverseClass: () => {},
                isMobile: false,
            },
            validator: () => true,
        },
        template: {
            $danmuku: createFakeElement(),
            $player: createFakeElement(),
            $controlsCenter: createFakeElement(),
            $progress: createFakeElement(),
        },
        proxy: () => {},
        on(event, fn) {
            if (!handlers.has(event)) handlers.set(event, new Set());
            handlers.get(event).add(fn);
        },
        off(event, fn) {
            handlers.get(event)?.delete(fn);
        },
        emit(event, ...args) {
            for (const fn of [...(handlers.get(event) || [])]) fn(...args);
        },
        notice: { show: '' },
        controls: { add: () => {} },
        layers: { add: () => {} },
        setting: { add: () => {} },
    };

    const windowObj = {
        requestAnimationFrame(cb) {
            const id = nextRafId++;
            rafCallbacks.set(id, cb);
            return id;
        },
        cancelAnimationFrame(id) {
            cancelledRafIds.push(id);
            rafCallbacks.delete(id);
        },
        document: {
            createElement: createFakeElement,
            head: createFakeElement(),
            getElementById: () => null,
        },
        Worker: FakeWorker,
        Blob: class FakeBlob { constructor(parts) { this.parts = parts; } },
        URL: {
            createObjectURL: () => 'blob:fake-worker',
            revokeObjectURL: () => {},
        },
    };
    windowObj.window = windowObj;
    windowObj.globalThis = windowObj;

    // 仅测试核心 Danmuku 类：直接通过 parcel bundle 加载并构造
    const context = {
        window: windowObj,
        self: windowObj,
        globalThis: windowObj,
        document: windowObj.document,
        Worker: FakeWorker,
        Blob: windowObj.Blob,
        URL: windowObj.URL,
        navigator: { userAgent: 'Mozilla/5.0' },
        console,
        Date,
        Math,
        Map,
        Set,
        Array,
        Object,
        Number,
        String,
        Promise,
        JSON,
        Error,
        setTimeout,
        clearTimeout,
        queueMicrotask,
    };
    vm.runInNewContext(pluginSource, context);

    const pluginFactory = windowObj.artplayerPluginDanmuku;
    assert.equal(typeof pluginFactory, 'function');

    // 验证 video:play + video:playing 双触发不会泄漏并发 RAF 循环
    const danmukuItems = [];
    for (let i = 0; i < 4000; i += 1) {
        danmukuItems.push({ time: i * 0.5, text: `danmu-${i}`, color: '#FFFFFF', mode: 0 });
    }

    const t0 = Date.now();
    // 直接通过 parcel module 构造 Danmuku 核心类，避免 setting UI DOM 依赖
    const danmukuModule = windowObj.parcelRequire4dc0('g81Wu').default;
    const instance = new danmukuModule(fakeArt, {
        danmuku: danmukuItems,
        antiOverlap: true,
        visible: true,
    });
    await instance.load(danmukuItems);
    const loadMs = Date.now() - t0;
    assert.ok(loadMs < 500, `Expected fast O(N) load of 4000 items, took ${loadMs}ms`);

    fakeArt.emit('video:play');
    fakeArt.emit('video:playing');
    assert.equal(rafCallbacks.size, 1, 'Expected exactly 1 active RAF loop after video:play + video:playing');
    assert.ok(cancelledRafIds.length >= 1, 'Expected previous RAF timer to be cancelled on restart');

    // 模拟 1/4 屏轨道占满后视频前进 2 秒，过期 ready 弹幕应回到 wait 不再无限重试
    const staleItem = instance.queue[20]; // time = 10s
    instance.setState(staleItem, 'ready');
    fakeArt.currentTime = 12.0; // 已超过 0.8s 容忍窗口
    const readyAt12 = instance.readys;
    assert.equal(instance.states.ready.has(staleItem), false, 'Stale ready item must expire back to wait');
    assert.equal(readyAt12.includes(staleItem), false);

    // 验证 destroy 正确卸载 resize 监听器
    assert.equal(handlers.get('resize')?.size, 1);
    instance.destroy();
    assert.equal(handlers.get('resize')?.size, 0, 'destroy() must unregister resize listener');
});

test('player.js and player.css avoid known playback stutter antipatterns', () => {
    const playerJs = fs.readFileSync(path.join(rootDir, 'js', 'player.js'), 'utf8');
    const playerCss = fs.readFileSync(path.join(rootDir, 'css', 'player.css'), 'utf8');

    assert.equal(playerJs.includes("type: 'video'"), false, 'Must not manually flush only video SourceBuffer');
    assert.ok(playerJs.includes('backdrop: false'), 'ArtPlayer backdrop blur over video should be disabled');
    assert.ok(playerJs.includes('if (!isMobileDevice) return;'), 'NoSleep hidden MP4 loop must not run on desktop');
    assert.equal(
        /\.art-video-player\s+video\s*\{[^}]*will-change\s*:\s*transform/i.test(playerCss),
        false,
        'player.css must not force will-change: transform on <video> element'
    );
});

test('episode switching preserves recovery watchdog and attaches HLS listeners before loadSource', () => {
    const playerJs = fs.readFileSync(path.join(rootDir, 'js', 'player.js'), 'utf8');

    // 1. switchPlayerSource 必须标记 isSwitchingSource，防止 ArtPlayer 内部 pause 误杀恢复看门狗
    assert.ok(playerJs.includes('owner.isSwitchingSource = true;'), 'switchPlayerSource must guard internal pause');
    assert.ok(playerJs.includes('if (owner.isSwitchingSource) return;'), 'pause listener must ignore programmatic switch pause');

    // 2. customType.m3u8 必须先监听 MEDIA_ATTACHED 再 attachMedia，并在 MEDIA_ATTACHED 中调用 loadSource
    const m3u8Start = playerJs.indexOf('m3u8: function (video, url)');
    const m3u8End = playerJs.indexOf('window.LibertyPlayer = window.LibertyPlayer || {};', m3u8Start);
    assert.ok(m3u8Start !== -1 && m3u8End !== -1);
    const m3u8Body = playerJs.slice(m3u8Start, m3u8End);

    const mediaAttachedIdx = m3u8Body.indexOf('Hls.Events.MEDIA_ATTACHED');
    const manifestParsedIdx = m3u8Body.indexOf('Hls.Events.MANIFEST_PARSED');
    const errorListenerIdx = m3u8Body.indexOf('Hls.Events.ERROR');
    const attachMediaIdx = m3u8Body.indexOf('hls.attachMedia(video);');
    assert.ok(mediaAttachedIdx !== -1 && attachMediaIdx !== -1);
    assert.ok(mediaAttachedIdx < attachMediaIdx, 'MEDIA_ATTACHED listener must be registered before attachMedia');
    assert.ok(manifestParsedIdx < attachMediaIdx, 'MANIFEST_PARSED listener must be registered before attachMedia');
    assert.ok(errorListenerIdx < attachMediaIdx, 'ERROR listener must be registered before attachMedia');

    // 3. 切集前应完整调用 destroyHls() 而不是只 detachMedia() 留下悬空实例
    const playEpisodeStart = playerJs.indexOf('function playEpisode(');
    const playEpisodeEnd = playerJs.indexOf('function playPreviousEpisode(', playEpisodeStart);
    const playEpisodeBody = playerJs.slice(playEpisodeStart, playEpisodeEnd);
    assert.ok(playEpisodeBody.includes('videoPlayer.destroyHls();'), 'playEpisode must cleanly destroy old HLS instance');
    assert.ok(playEpisodeBody.includes("videoPlayer.clearTimer('slowLoadHint');"), 'playEpisode must reset slowLoadHint timer');
});

test('non-fatal bufferStalledError never aborts in-flight fragments via hls.startLoad and uses native fragLoadPolicy', () => {
    const playerJs = fs.readFileSync(path.join(rootDir, 'js', 'player.js'), 'utf8');

    const stallStart = playerJs.indexOf("if (!data.fatal && data.details === 'bufferStalledError'");
    const fatalStart = playerJs.indexOf('if (data.fatal) {', stallStart);
    assert.ok(stallStart !== -1 && fatalStart !== -1);
    const stallBlock = playerJs.slice(stallStart, fatalStart);
    assert.equal(
        stallBlock.includes('hls.startLoad('),
        false,
        'Non-fatal bufferStalledError must NOT call hls.startLoad() which aborts in-flight fragments'
    );

    const hlsConfigStart = playerJs.indexOf('const hlsConfig = {');
    const hlsConfigEnd = playerJs.indexOf('art = new Artplayer({', hlsConfigStart);
    assert.ok(hlsConfigStart !== -1 && hlsConfigEnd !== -1);
    const hlsConfigBlock = playerJs.slice(hlsConfigStart, hlsConfigEnd);
    assert.ok(hlsConfigBlock.includes('fragLoadPolicy:'), 'hlsConfig should use HLS.js v1.5 native fragLoadPolicy');
    assert.ok(hlsConfigBlock.includes('maxLoadTimeMs: 120000'), 'fragLoadPolicy should preserve 120s maxLoadTimeMs');
    assert.equal(hlsConfigBlock.includes('fragLoadingTimeOut:'), false, 'Avoid legacy fragLoadingTimeOut shrinking maxLoadTimeMs');
    assert.ok(
        playerJs.includes('return onSuccess(response, stats, ctx, networkDetails);'),
        'CustomHlsJsLoader must forward networkDetails to onSuccess'
    );
});
