import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import {
  createDanmakuPlaybackContext,
  DanmuClient,
  DanmuService,
  parseEpisode,
  resolveDanmakuEpisode,
} from '../../js/liberty-core.js';

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('variety episode parser recognizes (上)/(中)/(下), compact issues, full-edition labels, and month-day dates', () => {
  const upperDate = parseEpisode('20261207完结(上)', { mediaType: 'variety' });
  assert.equal(upperDate.contentType, 'regular');
  assert.equal(upperDate.airDate, '2026-12-07');
  assert.equal(upperDate.part, 'upper');
  assert.equal(upperDate.ambiguous, false);

  const lowerDate = parseEpisode('20261207完结(下)', { mediaType: 'variety' });
  assert.equal(lowerDate.contentType, 'regular');
  assert.equal(lowerDate.airDate, '2026-12-07');
  assert.equal(lowerDate.part, 'lower');

  const fullIssue = parseEpisode('第1期 完整版', { mediaType: 'variety' });
  assert.equal(fullIssue.contentType, 'regular');
  assert.equal(fullIssue.episodeNumber, 1);
  assert.equal(fullIssue.numberKind, 'issue');
  assert.equal(fullIssue.ambiguous, false);

  const compactIssueMiddle = parseEpisode('03期中', { mediaType: 'variety' });
  assert.equal(compactIssueMiddle.contentType, 'regular');
  assert.equal(compactIssueMiddle.episodeNumber, 3);
  assert.equal(compactIssueMiddle.part, 'middle');

  const combinedDateAndIssue = parseEpisode('2026-03-15 第2期 正片', { mediaType: 'variety' });
  assert.equal(combinedDateAndIssue.contentType, 'regular');
  assert.equal(combinedDateAndIssue.airDate, '2026-03-15');
  assert.equal(combinedDateAndIssue.episodeNumber, 2);
  assert.equal(combinedDateAndIssue.ambiguous, false);

  const monthDayWithYear = parseEpisode('3月15日(上)', { mediaType: 'variety', fallbackYear: 2026 });
  assert.equal(monthDayWithYear.airDate, '2026-03-15');
  assert.equal(monthDayWithYear.part, 'upper');
});

test('variety playback context distinguishes same-day (上) and (下) without false duplicate conflict', () => {
  const ctx = createDanmakuPlaybackContext({
    sourceKey: 'zuid',
    sourceName: '最大资源',
    vodId: 'var-100',
    rawTitle: '有你的恋歌第三季',
    rawYear: '2026',
    rawCategory: '大陆综艺',
    episodes: [
      { rawIndex: 0, name: '20261207(上)', url: 'https://cdn.example.test/1.m3u8' },
      { rawIndex: 1, name: '20261207(下)', url: 'https://cdn.example.test/2.m3u8' },
    ],
    currentEpisodeIndex: 1,
  });

  assert.equal(ctx.state, 'ready');
  assert.equal(ctx.media.mediaType, 'variety');
  assert.equal(ctx.episode?.airDate, '2026-12-07');
  assert.equal(ctx.episode?.part, 'lower');
  assert.equal(ctx.sourceEpisodes[0]?.mappingState, 'mapped');
  assert.equal(ctx.sourceEpisodes[1]?.mappingState, 'mapped');
});

test('variety danmaku resolver aligns same-day (上)/(下) accurately and cross-aligns 第N期 with 第N集', () => {
  const ctx = createDanmakuPlaybackContext({
    sourceKey: 'zuid',
    vodId: 'var-101',
    rawTitle: '有你的恋歌第三季',
    rawYear: '2026',
    rawCategory: '大陆综艺',
    episodes: [
      { rawIndex: 0, name: '20261207(上)', url: 'https://cdn.example.test/u.m3u8' },
      { rawIndex: 1, name: '20261207(下)', url: 'https://cdn.example.test/l.m3u8' },
    ],
    currentEpisodeIndex: 1,
  });
  assert.equal(ctx.state, 'ready');
  assert.ok(ctx.episode);

  const partResolution = resolveDanmakuEpisode({
    media: ctx.media,
    targetEpisode: ctx.episode,
    canonicalEpisodes: ctx.mediaEpisodes,
    danmuEpisodes: [
      { animeId: 'a1', episodeId: 'ep-upper', episodeTitle: '第1期 2026-12-07 上', apiEpisodeNumber: 1, airDate: null },
      { animeId: 'a1', episodeId: 'ep-lower', episodeTitle: '第1期 2026-12-07 下', apiEpisodeNumber: 2, airDate: null },
    ],
  });
  assert.equal(partResolution.state, 'supported');
  assert.equal(partResolution.selected?.episodeId, 'ep-lower');

  // Cross-align CMS "第2期 完整版" with danmu_api "第2集" or "2026-03-22 第2期"
  const issueCtx = createDanmakuPlaybackContext({
    sourceKey: 'bfzy',
    vodId: 'var-102',
    rawTitle: '脱口秀大会',
    rawYear: '2026',
    rawCategory: '脱口秀',
    episodes: [
      { rawIndex: 0, name: '第1期 完整版', url: 'https://cdn.example.test/e1.m3u8' },
      { rawIndex: 1, name: '第2期 完整版', url: 'https://cdn.example.test/e2.m3u8' },
    ],
    currentEpisodeIndex: 1,
  });
  assert.equal(issueCtx.state, 'ready');
  assert.equal(issueCtx.media.mediaType, 'variety');
  assert.ok(issueCtx.episode);

  const crossResolution = resolveDanmakuEpisode({
    media: issueCtx.media,
    targetEpisode: issueCtx.episode,
    canonicalEpisodes: issueCtx.mediaEpisodes,
    danmuEpisodes: [
      { animeId: 'a2', episodeId: 'dm-1', episodeTitle: '2026-03-15 第1期：开场', apiEpisodeNumber: 1, airDate: null },
      { animeId: 'a2', episodeId: 'dm-2', episodeTitle: '2026-03-22 第2集：主题赛', apiEpisodeNumber: 2, airDate: null },
    ],
  });
  assert.equal(crossResolution.state, 'supported');
  assert.equal(crossResolution.selected?.episodeId, 'dm-2');
});

test('variety end-to-end DanmuService resolves danmu comments for date+part variety episodes', async () => {
  const ctx = createDanmakuPlaybackContext({
    sourceKey: 'zuid',
    vodId: 'var-200',
    rawTitle: '奔跑吧 2026',
    rawYear: '2026',
    rawCategory: '真人秀',
    episodes: [
      { rawIndex: 0, name: '20260501(上)', url: 'https://cdn.example.test/1.m3u8' },
      { rawIndex: 1, name: '20260501(下)', url: 'https://cdn.example.test/2.m3u8' },
    ],
    currentEpisodeIndex: 0,
  });
  assert.equal(ctx.state, 'ready');
  assert.ok(ctx.episode && ctx.sourceEpisode);

  const responses = [
    jsonResponse({
      animes: [
        {
          animeId: 8801,
          animeTitle: '奔跑吧 (2026) 【综艺】 from qq',
          type: 'variety',
          typeDescription: '综艺',
          startDate: '2026-05-01',
        },
      ],
    }),
    jsonResponse({
      bangumi: {
        animeId: 8801,
        animeTitle: '奔跑吧 (2026)',
        episodes: [
          { episodeId: 99001, episodeTitle: '第1期 2026-05-01 上：首播', episodeNumber: '1' },
          { episodeId: 99002, episodeTitle: '第1期 2026-05-01 下：首播', episodeNumber: '2' },
        ],
      },
    }),
    jsonResponse({
      comments: [
        { cid: 1, p: '12.5,1,16777215', m: '哈哈哈哈笑死' },
      ],
    }),
  ];

  const client = new DanmuClient({
    baseUrl: 'https://danmu.example.test/api',
    async fetch() {
      const next = responses.shift();
      if (!next) throw new Error('unexpected extra fetch');
      return next;
    },
  });
  const service = new DanmuService({ client });
  const result = await service.resolve({
    media: ctx.media,
    episode: ctx.episode,
    mediaEpisodes: ctx.mediaEpisodes,
    sourceEpisode: ctx.sourceEpisode,
  });

  assert.equal(result.state, 'success');
  assert.equal(result.binding?.danmuEpisodeId, '99001');
  assert.equal(result.comments.length, 1);
});

test('filterAdsFromM3U8 preserves discontinuity tags for normal streams and removes only short heterogeneous middle ads', () => {
  const playerSource = readFileSync(new URL('../../js/player.js', import.meta.url), 'utf8');
  const start = playerSource.indexOf('function getSegmentPathSignature(');
  const end = playerSource.indexOf('// 显示错误', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const fnContext = vm.createContext({});
  vm.runInContext(playerSource.slice(start, end), fnContext);

  // Case 1: Only 2 blocks with #EXT-X-DISCONTINUITY (e.g., intro/main codec change) -> MUST preserve tag!
  const normalDiscontinuity = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXTINF:6.0,',
    'https://cdn.a/main/001.ts',
    '#EXT-X-DISCONTINUITY',
    '#EXTINF:6.0,',
    'https://cdn.a/main/002.ts',
    '#EXT-X-ENDLIST',
  ].join('\n');
  assert.equal(fnContext.filterAdsFromM3U8(normalDiscontinuity, true), normalDiscontinuity);

  // Case 2: Short heterogeneous ad inserted between two main blocks -> removes ad block while keeping valid discontinuity!
  const withMiddleAd = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXTINF:20.0,',
    'https://cdn.a/main/001.ts',
    '#EXTINF:20.0,',
    'https://cdn.a/main/002.ts',
    '#EXT-X-DISCONTINUITY',
    '#EXTINF:5.0,',
    'https://ad.b/promo/ad1.ts',
    '#EXTINF:5.0,',
    'https://ad.b/promo/ad2.ts',
    '#EXT-X-DISCONTINUITY',
    '#EXTINF:20.0,',
    'https://cdn.a/main/003.ts',
    '#EXT-X-ENDLIST',
  ].join('\n');
  const cleaned = fnContext.filterAdsFromM3U8(withMiddleAd, true);
  assert.equal(cleaned.includes('ad.b/promo'), false);
  assert.equal(cleaned.includes('cdn.a/main/001.ts'), true);
  assert.equal(cleaned.includes('cdn.a/main/003.ts'), true);
  assert.equal(cleaned.includes('#EXT-X-DISCONTINUITY'), true);
});
