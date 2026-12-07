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

test('dynamic search filter options reflect actual result types and exact years', () => {
  const harness = createAppSearchHarness();
  harness.context.__raw = [
    { vod_id: '1', vod_name: '两京十五日', vod_year: '2026', type_name: '国产剧', source_code: 'guangsu', source_name: '光速' },
    { vod_id: '2', vod_name: '两京十五日', vod_year: '2025', type_name: '国产剧', source_code: 'bfzy', source_name: '暴风资源' },
    { vod_id: '3', vod_name: '两京十五日', vod_year: '', type_name: '电影', source_code: 'ikun', source_name: 'iKun资源' },
  ];

  const stats = harness.eval(`
    currentSearchQuery = '两京十五日';
    currentSearchResults = optimizeSearchResults(__raw, '两京十五日');
    const types = getTypeFilterOptions(currentSearchResults);
    const years = getYearFilterOptions(currentSearchResults);
    searchResultFilters.year = '2026';
    const only2026 = getFilteredSearchResults();
    ({ types, years, only2026Count: only2026.length, only2026Year: only2026[0]?._resultYear });
  `);

  assert.deepEqual(Array.from(stats.types, (t) => `${t.key}:${t.count}`), ['movie:1', 'series:2']);
  assert.deepEqual(Array.from(stats.years, (y) => `${y.key}:${y.count}`), ['2026:1', '2025:1', 'unknown:1']);
  assert.equal(stats.only2026Count, 1);
  assert.equal(stats.only2026Year, 2026);
});

test('search filter toolbar updates sort active state and reset even when focus is inside toolbar', () => {
  const harness = createAppSearchHarness();

  function makeClassList() {
    const set = new Set();
    return {
      add: (...names) => names.forEach((n) => set.add(n)),
      remove: (...names) => names.forEach((n) => set.delete(n)),
      toggle: (name, force) => {
        if (force === undefined) {
          if (set.has(name)) { set.delete(name); return false; }
          set.add(name); return true;
        }
        if (force) set.add(name);
        else set.delete(name);
        return Boolean(force);
      },
      contains: (name) => set.has(name),
    };
  }

  function makeEl(extra = {}) {
    return {
      dataset: {},
      style: {},
      value: 'all',
      innerHTML: '',
      classList: makeClassList(),
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      addEventListener() {},
      ...extra,
    };
  }

  const sortButtons = [
    makeEl({ dataset: { sort: 'relevance' }, offsetLeft: 3, offsetWidth: 72 }),
    makeEl({ dataset: { sort: 'latest' }, offsetLeft: 77, offsetWidth: 72 }),
    makeEl({ dataset: { sort: 'source' }, offsetLeft: 151, offsetWidth: 72 }),
  ];
  const thumb = makeEl();
  const segment = makeEl();
  const typeSelect = makeEl();
  const sourceSelect = makeEl();
  const yearSelect = makeEl();
  const typeGroup = makeEl();
  const sourceGroup = makeEl();
  const yearGroup = makeEl();
  const resetBtn = makeEl();
  const chipsContainer = makeEl();

  const toolbar = makeEl({
    id: 'searchFilterToolbar',
    contains: () => true,
    querySelector(sel) {
      const map = {
        '.search-sort-segment': segment,
        '.search-sort-thumb': thumb,
        '.search-sort-pill.active': sortButtons.find((b) => b.classList.contains('active')) || null,
        '[data-filter-group="type"]': typeGroup,
        '[data-filter-group="source"]': sourceGroup,
        '[data-filter-group="year"]': yearGroup,
        '#searchTypeFilter': typeSelect,
        '#searchSourceFilter': sourceSelect,
        '#searchYearFilter': yearSelect,
        '#searchFilterResetBtn': resetBtn,
        '#searchActiveChips': chipsContainer,
      };
      return map[sel] || null;
    },
    querySelectorAll(sel) {
      return sel === '.search-sort-pill[data-sort]' ? sortButtons : [];
    },
  });

  harness.context.document.getElementById = (id) => (id === 'searchFilterToolbar' ? toolbar : null);
  // 模拟点击排序按钮后焦点正停留在 toolbar 内部（曾导致旧版跳过重绘、双高亮错乱）
  harness.context.document.activeElement = sortButtons[1];
  harness.context.__raw = [
    { vod_id: '1', vod_name: '两京十五日', vod_year: '2026', type_name: '国产剧', source_code: 'guangsu', source_name: '光速' },
    { vod_id: '2', vod_name: '两京十五日', vod_year: '2025', type_name: '国产剧', source_code: 'bfzy', source_name: '暴风资源' },
  ];

  harness.eval(`
    currentSearchQuery = '两京十五日';
    currentSearchResults = optimizeSearchResults(__raw, '两京十五日');
    renderSearchFilterToolbar(true);
    setSearchSortMode('source');
  `);

  assert.deepEqual(
    sortButtons.map((b) => b.classList.contains('active')),
    [false, false, true],
    'Exactly one sort pill (source) must be active after clicking source'
  );
  assert.equal(thumb.style.transform, 'translateX(151px)');
  assert.equal(resetBtn.classList.contains('is-hidden'), false);

  // 继续在焦点位于 toolbar 内时切换为 latest，再点重置
  harness.eval(`setSearchSortMode('latest');`);
  assert.deepEqual(
    sortButtons.map((b) => b.classList.contains('active')),
    [false, true, false],
    'Exactly one sort pill (latest) must be active after clicking latest'
  );
  assert.equal(thumb.style.transform, 'translateX(77px)');

  harness.eval(`
    searchResultFilters.year = '2026';
    lastToolbarSignature = '';
    applySearchFilters(true);
  `);
  assert.equal(chipsContainer.classList.contains('is-hidden'), false);
  assert.ok(chipsContainer.innerHTML.includes('年份：2026年'));

  harness.eval(`resetSearchFilters();`);
  assert.deepEqual(
    sortButtons.map((b) => b.classList.contains('active')),
    [true, false, false],
    'Reset must immediately restore relevance pill as the sole active sort button'
  );
  assert.equal(resetBtn.classList.contains('is-hidden'), true);
  assert.equal(chipsContainer.classList.contains('is-hidden'), true);
});
