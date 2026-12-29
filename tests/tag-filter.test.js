const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  ALL_TAG,
  DEFAULT_SORT,
  parsePostTags,
  normalizeTag,
  normalizeQuery,
  normalizeSort,
  comparePostEntries,
  matchesTag,
  matchesQuery,
  readTagFromSearch,
  readQueryFromSearch,
  readSortFromSearch,
  buildTagUrl,
  buildFilterUrl,
  formatFilterStatus,
  formatEmptyMessage,
  initTagFilter
} = require('../assets/js/tag-filter.js');

// 테스트용 경량 In-Memory Fake DOM 요소를 생성한다.
function createFakeElement(attrs = {}) {
  const attributes = new Map(Object.entries(attrs));
  const classes = new Set();
  const listeners = new Map();

  const element = {
    hidden: false,
    textContent: '',
    attributes,
    classList: {
      toggle(name, force) {
        if (force) {
          classes.add(name);
        } else {
          classes.delete(name);
        }
      },
      contains(name) {
        return classes.has(name);
      }
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    dispatchClick(targetEl) {
      const handler = listeners.get('click');
      if (handler) {
        handler({ target: targetEl });
      }
    },
    dispatchEvent(type, payload = {}) {
      const handler = listeners.get(type);
      if (handler) {
        handler(payload);
      }
    },
    focus() {
      element.focused = true;
    },
    closest(selector) {
      const attrMatch = selector.match(/^\[([^\]]+)\]$/);
      if (attrMatch && attributes.has(attrMatch[1])) {
        return element;
      }
      return null;
    }
  };

  return element;
}

// initTagFilter 통합 검증에 필요한 Fake Document와 Fake Window를 구성한다.
function createFakeDomFixture(initialSearch = '') {
  const filterButtons = [
    createFakeElement({ 'data-tag-filter': 'all' }),
    createFakeElement({ 'data-tag-filter': 'AI 에이전트' }),
    createFakeElement({ 'data-tag-filter': '온톨로지' }),
    createFakeElement({ 'data-tag-filter': 'RAG' })
  ];
  const postItems = [
    createFakeElement({
      'data-post-item': '',
      'data-tags': 'AI 에이전트',
      'data-title': 'AI 에이전트 정리',
      'data-updated': '2026-12-27 23:25',
      'data-search-text': 'AI 에이전트 정리 루프 하네스 도구 호출'
    }),
    createFakeElement({
      'data-post-item': '',
      'data-tags': '온톨로지',
      'data-title': '온톨로지 기초 정리',
      'data-updated': '2026-12-29 06:11',
      'data-search-text': '온톨로지 기초 정리 OWL 추론 지식 그래프'
    }),
    createFakeElement({
      'data-post-item': '',
      'data-tags': 'RAG|온톨로지',
      'data-title': 'RAG 응용 계층 정리',
      'data-updated': '2026-12-28 10:00',
      'data-search-text': 'RAG 응용 계층 Hybrid BM25 온톨로지'
    })
  ];
  const filterList = createFakeElement({ 'data-tag-filter-list': '' });
  filterList.querySelectorAll = () => filterButtons;

  const postList = createFakeElement({ 'data-post-list': '' });
  postList.childrenOrder = postItems.slice();
  postList.querySelectorAll = () => postItems;
  postList.replaceChildren = (...nodes) => {
    postList.childrenOrder = nodes;
  };

  const sortButtons = [
    createFakeElement({ 'data-sort-option': 'latest' }),
    createFakeElement({ 'data-sort-option': 'title' })
  ];
  const sortToggle = createFakeElement({ 'data-sort-toggle': '' });
  sortToggle.querySelectorAll = () => sortButtons;

  const searchForm = createFakeElement({ 'data-search-form': '' });
  const searchInput = createFakeElement({ 'data-search-input': '' });
  searchInput.value = '';
  const searchClearBtn = createFakeElement({ 'data-search-clear': '' });
  const statusEl = createFakeElement({ 'data-filter-status': '' });
  const emptyStateEl = createFakeElement({ 'data-empty-state': '' });
  const emptyMessageEl = createFakeElement({ 'data-empty-message': '' });
  const resetBtn = createFakeElement({ 'data-tag-reset': '' });

  const selectorMap = {
    '[data-tag-filter-list]': filterList,
    '[data-post-list]': postList,
    '[data-sort-toggle]': sortToggle,
    '[data-search-form]': searchForm,
    '[data-search-input]': searchInput,
    '[data-search-clear]': searchClearBtn,
    '[data-filter-status]': statusEl,
    '[data-empty-state]': emptyStateEl,
    '[data-empty-message]': emptyMessageEl,
    '[data-tag-reset]': resetBtn
  };

  const fakeDocument = {
    querySelector(selector) {
      return selectorMap[selector] || null;
    }
  };

  const historyCalls = [];
  const windowListeners = new Map();
  const fakeWindow = {
    location: {
      href: 'https://hanjejo.github.io/blog/' + initialSearch,
      search: initialSearch
    },
    history: {
      replaceState(state, title, nextUrl) {
        historyCalls.push({ state, title, nextUrl });
        const parsed = new URL(nextUrl, 'https://hanjejo.github.io');
        fakeWindow.location.href = parsed.href;
        fakeWindow.location.search = parsed.search;
      }
    },
    addEventListener(type, handler) {
      windowListeners.set(type, handler);
    }
  };

  return {
    fakeDocument,
    fakeWindow,
    filterList,
    postList,
    sortToggle,
    sortButtons,
    searchForm,
    searchInput,
    searchClearBtn,
    filterButtons,
    postItems,
    statusEl,
    emptyStateEl,
    emptyMessageEl,
    resetBtn,
    historyCalls
  };
}

describe('tag-filter 순수 함수', () => {
  it('data-tags 문자열을 구분자 기준으로 정규화된 태그 배열로 파싱한다', () => {
    // Arrange: 공백과 빈 항목이 섞인 파이프 구분 문자열을 준비한다.
    const raw = ' AI | 온톨로지 | | RAG ';

    // Act: parsePostTags로 파싱한다.
    const result = parsePostTags(raw);

    // Assert: 앞뒤 공백과 빈 항목이 제거된 배열을 반환한다.
    assert.deepEqual(result, ['AI', '온톨로지', 'RAG']);
  });

  it('빈 값이나 all 입력은 전체 필터 토큰으로 정규화한다', () => {
    // Arrange & Act & Assert: 다양한 빈 입력과 대소문자 all을 검증한다.
    assert.equal(normalizeTag(''), ALL_TAG);
    assert.equal(normalizeTag('   '), ALL_TAG);
    assert.equal(normalizeTag(null), ALL_TAG);
    assert.equal(normalizeTag('ALL'), ALL_TAG);
    assert.equal(normalizeTag(' 온톨로지 '), '온톨로지');
  });

  it('대소문자를 구분하지 않고 글 태그 매칭 여부를 판별한다', () => {
    // Arrange: 영문과 한글 태그가 섞인 글 태그 목록을 준비한다.
    const postTags = ['AI', '온톨로지', 'RAG'];

    // Act & Assert: 전체, 대소문자 무시, 한글 일치, 불일치를 확인한다.
    assert.equal(matchesTag(postTags, ALL_TAG), true);
    assert.equal(matchesTag(postTags, 'rag'), true);
    assert.equal(matchesTag(postTags, '온톨로지'), true);
    assert.equal(matchesTag(postTags, '에이전트'), false);
  });

  it('URL 쿼리에서 tag 파라미터를 읽어 URL을 갱신하고 all 선택 시 제거한다', () => {
    // Arrange: 기존 쿼리와 해시가 포함된 블로그 URL을 준비한다.
    const baseHref = 'https://hanjejo.github.io/blog/?ref=readme#top';

    // Act: 태그 설정 URL과 전체 복원 URL을 생성하고 검색 쿼리를 파싱한다.
    const taggedUrl = buildTagUrl(baseHref, '온톨로지');
    const parsedTag = readTagFromSearch(taggedUrl.slice(taggedUrl.indexOf('?'), taggedUrl.indexOf('#')));
    const clearedUrl = buildTagUrl('https://hanjejo.github.io' + taggedUrl, ALL_TAG);

    // Assert: 한글 태그가 인코딩/디코딩되며 전체 선택 시 tag만 제거된다.
    assert.equal(parsedTag, '온톨로지');
    assert.equal(clearedUrl, '/blog/?ref=readme#top');
  });

  it('필터 상태 영역에 표시할 한글 안내 문구를 생성한다', () => {
    // Arrange & Act & Assert: 전체 상태와 특정 태그 상태 문구를 확인한다.
    assert.equal(formatFilterStatus(ALL_TAG, 3, 3), '전체 3개의 글');
    assert.equal(formatFilterStatus('온톨로지', 2, 3), '#온톨로지 태그: 2개의 글');
  });
});

describe('initTagFilter DOM 컨트롤러', () => {
  it('초기 로드 시 URL의 tag 쿼리에 맞춰 글 목록과 버튼 상태를 동기화한다', () => {
    // Arrange: ?tag=온톨로지 쿼리가 포함된 Fake DOM을 구성한다.
    const fixture = createFakeDomFixture('?tag=%EC%98%A8%ED%86%A8%EB%A1%9C%EC%A7%80');

    // Act: 필터 컨트롤러를 초기화한다.
    const controller = initTagFilter({
      document: fixture.fakeDocument,
      window: fixture.fakeWindow
    });

    // Assert: 온톨로지 태그가 없는 첫 번째 글만 숨겨지고 aria-pressed가 동기화된다.
    assert.equal(controller.getActiveTag(), '온톨로지');
    assert.equal(fixture.postItems[0].hidden, true);
    assert.equal(fixture.postItems[1].hidden, false);
    assert.equal(fixture.postItems[2].hidden, false);
    assert.equal(fixture.filterButtons[2].getAttribute('aria-pressed'), 'true');
    assert.equal(fixture.filterButtons[0].getAttribute('aria-pressed'), 'false');
    assert.equal(fixture.statusEl.textContent, '#온톨로지 태그: 2개의 글');
    assert.equal(fixture.emptyStateEl.hidden, true);
  });

  it('이미 선택된 태그 버튼을 다시 클릭하면 전체 보기로 토글 해제한다', () => {
    // Arrange: 필터 컨트롤러를 초기 상태로 준비한다.
    const fixture = createFakeDomFixture('');
    initTagFilter({ document: fixture.fakeDocument, window: fixture.fakeWindow });
    const ragButton = fixture.filterButtons[3];

    // Act: RAG 버튼을 두 번 연속 클릭한다.
    fixture.filterList.dispatchClick(ragButton);
    fixture.filterList.dispatchClick(ragButton);

    // Assert: 모든 글이 다시 표시되고 URL에서 tag 쿼리가 제거된다.
    assert.deepEqual(fixture.postItems.map((item) => item.hidden), [false, false, false]);
    assert.equal(fixture.filterButtons[0].getAttribute('aria-pressed'), 'true');
    assert.equal(fixture.historyCalls.at(-1).nextUrl, '/blog/');
  });

  it('글 카드 내부의 태그 배지를 클릭하면 해당 태그로 즉시 필터링한다', () => {
    // Arrange: 초기 상태의 필터 컨트롤러와 카드 내부 태그 배지를 준비한다.
    const fixture = createFakeDomFixture('');
    initTagFilter({ document: fixture.fakeDocument, window: fixture.fakeWindow });
    const badge = createFakeElement({ 'data-tag-trigger': 'RAG' });

    // Act: 카드 내부의 RAG 태그 배지를 클릭한다.
    fixture.postList.dispatchClick(badge);

    // Assert: RAG 태그를 가진 세 번째 글만 표시된다.
    assert.deepEqual(fixture.postItems.map((item) => item.hidden), [true, true, false]);
    assert.equal(fixture.statusEl.textContent, '#RAG 태그: 1개의 글');
  });

  it('일치하는 글이 없는 태그일 때 빈 상태 안내를 띄우고 초기화 버튼으로 복원한다', () => {
    // Arrange: 존재하지 않는 태그가 URL에 들어온 Fake DOM을 준비한다.
    const fixture = createFakeDomFixture('?tag=없는태그');
    initTagFilter({ document: fixture.fakeDocument, window: fixture.fakeWindow });

    // Assert: 모든 글이 숨겨지고 빈 상태 영역이 표시된다.
    assert.equal(fixture.emptyStateEl.hidden, false);
    assert.equal(fixture.emptyMessageEl.textContent, '#없는태그 태그에 해당하는 글이 없습니다.');

    // Act: 전체 글 보기 초기화 버튼을 클릭한다.
    fixture.resetBtn.dispatchClick(fixture.resetBtn);

    // Assert: 전체 글이 복원되고 빈 상태 영역이 숨겨진다.
    assert.equal(fixture.emptyStateEl.hidden, true);
    assert.deepEqual(fixture.postItems.map((item) => item.hidden), [false, false, false]);
  });

  it('검색어 입력 시 다중 토큰 AND 매칭으로 필터링하고 지우기 버튼으로 복원한다', () => {
    // Arrange: 초기 상태의 필터 컨트롤러를 준비한다.
    const fixture = createFakeDomFixture('');
    const controller = initTagFilter({ document: fixture.fakeDocument, window: fixture.fakeWindow });

    // Act: "rag bm25" 다중 키워드를 입력한다.
    fixture.searchInput.value = 'rag bm25';
    fixture.searchInput.dispatchEvent('input');

    // Assert: 두 토큰을 모두 포함하는 세 번째 글만 표시되고 URL에 q 파라미터가 반영된다.
    assert.equal(controller.getActiveQuery(), 'rag bm25');
    assert.deepEqual(fixture.postItems.map((item) => item.hidden), [true, true, false]);
    assert.equal(fixture.searchClearBtn.hidden, false);
    assert.equal(fixture.statusEl.textContent, '"rag bm25" 검색 결과: 1개의 글');
    assert.equal(fixture.historyCalls.at(-1).nextUrl, '/blog/?q=rag+bm25');

    // Act: 지우기 버튼을 클릭한다.
    fixture.searchClearBtn.dispatchClick(fixture.searchClearBtn);

    // Assert: 검색어와 필터가 초기화되고 입력창에 포커스가 돌아온다.
    assert.equal(fixture.searchInput.value, '');
    assert.equal(fixture.searchInput.focused, true);
    assert.equal(fixture.searchClearBtn.hidden, true);
    assert.deepEqual(fixture.postItems.map((item) => item.hidden), [false, false, false]);
  });

  it('태그 필터와 검색어를 함께 조합하고 초기화 버튼으로 둘 다 복원한다', () => {
    // Arrange: ?tag=온톨로지&q=bm25 조합 URL로 초기화한다.
    const fixture = createFakeDomFixture('?tag=%EC%98%A8%ED%86%A8%EB%A1%9C%EC%A7%80&q=bm25');
    const controller = initTagFilter({ document: fixture.fakeDocument, window: fixture.fakeWindow });

    // Assert: 온톨로지 태그이면서 bm25가 포함된 세 번째 글만 표시된다.
    assert.equal(controller.getActiveTag(), '온톨로지');
    assert.equal(controller.getActiveQuery(), 'bm25');
    assert.equal(fixture.searchInput.value, 'bm25');
    assert.deepEqual(fixture.postItems.map((item) => item.hidden), [true, true, false]);
    assert.equal(fixture.statusEl.textContent, '#온톨로지 태그 · "bm25" 검색 결과: 1개의 글');

    // Act: 일치하지 않는 검색어로 변경한 뒤 초기화 버튼을 클릭한다.
    fixture.searchInput.value = '없는키워드';
    fixture.searchInput.dispatchEvent('input');
    assert.equal(fixture.emptyStateEl.hidden, false);
    assert.equal(fixture.emptyMessageEl.textContent, '#온톨로지 태그에서 "없는키워드"에 해당하는 글이 없습니다.');

    fixture.resetBtn.dispatchClick(fixture.resetBtn);

    // Assert: 태그와 검색어가 모두 초기화된다.
    assert.equal(controller.getActiveTag(), ALL_TAG);
    assert.equal(controller.getActiveQuery(), '');
    assert.equal(fixture.searchInput.value, '');
    assert.deepEqual(fixture.postItems.map((item) => item.hidden), [false, false, false]);
  });
});

describe('검색 순수 함수', () => {
  it('검색어를 정규화하고 공백 구분 다중 토큰 AND 매칭을 수행한다', () => {
    // Arrange & Act & Assert: 공백 정규화, 대소문자 무시, 다중 토큰 매칭을 확인한다.
    assert.equal(normalizeQuery('  Outbox   Saga  '), 'Outbox Saga');
    assert.equal(matchesQuery('실용적 EDA: Outbox와 Saga 패턴', 'eda outbox'), true);
    assert.equal(matchesQuery('실용적 EDA: Outbox와 Saga 패턴', 'eda kafka'), false);
    assert.equal(readQueryFromSearch('?tag=EDA&q=outbox+saga'), 'outbox saga');
    assert.equal(
      buildFilterUrl('https://hanjejo.github.io/blog/?ref=home#top', 'EDA', 'outbox', 'title'),
      '/blog/?ref=home&tag=EDA&q=outbox&sort=title#top'
    );
    assert.equal(formatEmptyMessage(ALL_TAG, '없는글'), '"없는글"에 해당하는 글이 없습니다.');
  });

  it('정렬 기준을 정규화하고 최신순과 제목순으로 글 목록을 결정적으로 비교한다', () => {
    // Arrange: 서로 다른 업데이트 시각과 동률 시각이 섞인 글 항목을 준비한다.
    const entries = [
      { title: '나 문서', updated: '2026-12-27 23:25' },
      { title: '가 문서', updated: '2026-12-27 23:25' },
      { title: '다 문서', updated: '2026-12-29 06:11' },
      { title: '라 문서', updated: '' }
    ];

    // Act: 최신순과 제목순으로 각각 비파괴 정렬한다.
    const byLatest = entries.toSorted((a, b) => comparePostEntries(a, b, 'latest'));
    const byTitle = entries.toSorted((a, b) => comparePostEntries(a, b, 'title'));

    // Assert: 최신순은 updated 내림차순(동률 시 제목순, 누락은 하단), 제목순은 가나다순이다.
    assert.equal(normalizeSort(''), DEFAULT_SORT);
    assert.equal(normalizeSort('TITLE'), 'title');
    assert.equal(readSortFromSearch('?tag=EDA&sort=title'), 'title');
    assert.deepEqual(byLatest.map((e) => e.title), ['다 문서', '가 문서', '나 문서', '라 문서']);
    assert.deepEqual(byTitle.map((e) => e.title), ['가 문서', '나 문서', '다 문서', '라 문서']);
  });
});

describe('initTagFilter 정렬 전환', () => {
  it('기본 진입 시 최신순으로 카드를 배치하고 제목순 토글 시 순서와 URL 쿼리를 갱신한다', () => {
    // Arrange: 초기 URL 쿼리가 없는 Fake DOM 픽스처를 준비한다.
    const fixture = createFakeDomFixture('');

    // Act: 필터 컨트롤러를 초기화한다.
    const controller = initTagFilter({ document: fixture.fakeDocument, window: fixture.fakeWindow });

    // Assert: 초기 정렬은 latest이며 업데이트 시각 내림차순으로 카드가 배치된다.
    assert.equal(controller.getActiveSort(), 'latest');
    assert.deepEqual(
      fixture.postList.childrenOrder.map((el) => el.getAttribute('data-title')),
      ['온톨로지 기초 정리', 'RAG 응용 계층 정리', 'AI 에이전트 정리']
    );
    assert.equal(fixture.sortButtons[0].getAttribute('aria-pressed'), 'true');
    assert.equal(fixture.sortButtons[1].getAttribute('aria-pressed'), 'false');

    // Act: 제목순 버튼을 클릭한다.
    fixture.sortToggle.dispatchClick(fixture.sortButtons[1]);

    // Assert: 한국어 로케일 제목순(한글 → 영문)으로 재배치되고 URL에 ?sort=title이 반영된다.
    assert.equal(controller.getActiveSort(), 'title');
    assert.deepEqual(
      fixture.postList.childrenOrder.map((el) => el.getAttribute('data-title')),
      ['온톨로지 기초 정리', 'AI 에이전트 정리', 'RAG 응용 계층 정리']
    );
    assert.equal(fixture.historyCalls.at(-1).nextUrl, '/blog/?sort=title');

    // Act: 다시 최신순 버튼을 클릭한다.
    fixture.sortToggle.dispatchClick(fixture.sortButtons[0]);

    // Assert: 기본 정렬 복원 시 sort 쿼리가 제거된다.
    assert.equal(controller.getActiveSort(), 'latest');
    assert.equal(fixture.historyCalls.at(-1).nextUrl, '/blog/');
  });
});

describe('블로그 포스트 Front Matter 메타데이터', () => {
  it('모든 포스트 마크다운 파일이 title, description, updated, tags를 포함한다', () => {
    // Arrange: 주제별 디렉토리의 전체 포스트 파일 목록을 정의한다.
    const repoRoot = path.resolve(__dirname, '..');
    const postFiles = [
      'ai-agent/ai-agent.md',
      'architecture/di-hexagonal-clean.md',
      'ddd/basics.md',
      'ddd/tactical.md',
      'eda/eda.md',
      'llm-serving/engines-1-dawn-and-serving.md',
      'llm-serving/engines-2-core-techniques.md',
      'llm-serving/engines-3-hardware-specialized.md',
      'llm-serving/engines-4-selection-guide.md',
      'llm-serving/performance-evaluation.md',
      'observability/basics.md',
      'observability/comparison.md',
      'ontology/basics.md',
      'ontology/comparison.md',
      'rag/basics.md',
      'rag/applied.md',
      'testing/basics.md',
      'testing/practical.md',
      'testing/overview.md'
    ];

    // Act & Assert: 각 파일 상단의 Front Matter에 필수 필드가 존재하는지 검증한다.
    for (const file of postFiles) {
      const content = fs.readFileSync(path.join(repoRoot, file), 'utf8');
      const match = content.match(/^---\n([\s\S]*?)\n---/);
      assert.ok(match, `${file}에 Front Matter가 없습니다.`);
      assert.match(match[1], /^title:\s*.+/m, `${file}에 title이 없습니다.`);
      assert.match(match[1], /^description:\s*.+/m, `${file}에 description이 없습니다.`);
      assert.match(
        match[1],
        /^updated:\s*["']?\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}["']?\s*$/m,
        `${file}에 YYYY-MM-DD HH:MM 형식의 updated가 없습니다.`
      );
      assert.match(match[1], /^tags:\s*\n(?:\s*-\s*.+\n?)+/m, `${file}에 tags 목록이 없습니다.`);
    }
  });
});
