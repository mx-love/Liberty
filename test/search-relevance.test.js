import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const appSource = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');

function createAppSearchHarness() {
  const storage = new Map();
  const context = vm.createContext({
    console,
    Date,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    document: {
      addEventListener() {},
      getElementById() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      activeElement: null,
    },
    window: {
      location: { search: '', pathname: '/', origin: 'https://liberty.example.test' },
      addEventListener() {},
      LibertyDebug: { enabled: () => false, log() {}, warn() {}, trace() {} },
    },
    API_SITES: {},
    PLAYER_CONFIG: { adFilteringStorage: 'adFilteringEnabled' },
    HIDE_BUILTIN_ADULT_APIS: false,
  });
  vm.runInContext(appSource, context, { filename: 'js/app.js' });
  return {
    context,
    eval: (code) => vm.runInContext(code, context),
  };
}

test('search relevance puts exact title matches first and hides unrelated CMS pollution by default', () => {
  const harness = createAppSearchHarness();
  harness.context.__raw = [
    { vod_id: '1', vod_name: '此刻的生活', vod_year: '2026', type_name: '国产剧', source_code: 'zuid', source_name: '最大资源' },
    { vod_id: '2', vod_name: '多喜一家人', vod_year: '2026', type_name: '国产剧', source_code: 'zuid', source_name: '最大资源' },
    { vod_id: '3', vod_name: '南少林', vod_year: '2001', type_name: '国产剧', source_code: 'bfzy', source_name: '暴风资源' },
    { vod_id: '4', vod_name: '两京十五日', vod_year: '2026', type_name: '大陆剧', source_code: 'guangsu', source_name: '光速' },
    { vod_id: '5', vod_name: '两京十五日', vod_year: '2025', type_name: '国产剧', source_code: 'bfzy', source_name: '暴风资源' },
    { vod_id: '6', vod_name: '两京十五日', vod_year: '2026', type_name: '国产剧', source_code: 'ikun', source_name: 'iKun资源' },
  ];

  const defaultFiltered = harness.eval(`
    currentSearchQuery = '两京十五日';
    currentSearchResults = optimizeSearchResults(__raw, '两京十五日');
    showIrrelevantSearchResults = false;
    ({
      filtered: getFilteredSearchResults(),
      hidden: hiddenIrrelevantResultCount,
      defaultSort: searchResultFilters.sort,
    });
  `);

  assert.equal(defaultFiltered.defaultSort, 'relevance');
  assert.equal(defaultFiltered.filtered.length, 3);
  assert.ok(defaultFiltered.filtered.every((item) => item.vod_name === '两京十五日'));
  assert.equal(defaultFiltered.hidden, 3);

  const revealed = harness.eval(`
    showIrrelevantSearchResults = true;
    getFilteredSearchResults();
  `);
  assert.equal(revealed.length, 6);
  assert.deepEqual(
    Array.from(revealed.slice(0, 3), (item) => item.vod_name),
    ['两京十五日', '两京十五日', '两京十五日'],
  );
});

test('search relevance supports multi-token title queries and exact actor/director queries', () => {
  const harness = createAppSearchHarness();

  const multiTokenScore = harness.context.getFlatTitleScore(
    { vod_name: '庆余年 第二季', vod_sub: '' },
    '庆余年 第二季',
  );
  assert.ok(multiTokenScore >= 60);

  const actorScore = harness.context.getFlatTitleScore(
    { vod_name: '雪中悍刀行', vod_actor: '张若昀,李庚希,胡军' },
    '张若昀',
  );
  assert.equal(actorScore, 40);

  const unrelatedScore = harness.context.getFlatTitleScore(
    { vod_name: '此刻的生活', vod_actor: '张三,李四' },
    '两京十五日',
  );
  assert.equal(unrelatedScore, -50);
});
