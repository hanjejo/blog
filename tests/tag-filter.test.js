const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  ALL_TAG,
  parsePostTags,
  normalizeTag,
  matchesTag,
  readTagFromSearch,
  buildTagUrl,
  formatFilterStatus,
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
    createFakeElement({ 'data-post-item': '', 'data-tags': 'AI 에이전트' }),
    createFakeElement({ 'data-post-item': '', 'data-tags': '온톨로지' }),
    createFakeElement({ 'data-post-item': '', 'data-tags': 'RAG|온톨로지' })
  ];
  const filterList = createFakeElement({ 'data-tag-filter-list': '' });
  filterList.querySelectorAll = () => filterButtons;

  const postList = createFakeElement({ 'data-post-list': '' });
  postList.querySelectorAll = () => postItems;

  const statusEl = createFakeElement({ 'data-filter-status': '' });
  const emptyStateEl = createFakeElement({ 'data-empty-state': '' });
  const emptyMessageEl = createFakeElement({ 'data-empty-message': '' });
  const resetBtn = createFakeElement({ 'data-tag-reset': '' });

  const selectorMap = {
    '[data-tag-filter-list]': filterList,
    '[data-post-list]': postList,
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
});

describe('블로그 포스트 Front Matter 메타데이터', () => {
  it('모든 포스트 마크다운 파일이 title, description, tags를 포함한다', () => {
    // Arrange: 주제별 디렉토리의 전체 포스트 파일 목록을 정의한다.
    const repoRoot = path.resolve(__dirname, '..');
    const postFiles = [
      'ai-agent/ai-agent.md',
      'architecture/di-hexagonal-clean.md',
      'ddd/basics.md',
      'ddd/tactical.md',
      'eda/eda.md',
      'llm-serving/performance-evaluation.md',
      'ontology/basics.md',
      'ontology/comparison.md',
      'rag/basics.md',
      'rag/applied.md'
    ];

    // Act & Assert: 각 파일 상단의 Front Matter에 필수 필드가 존재하는지 검증한다.
    for (const file of postFiles) {
      const content = fs.readFileSync(path.join(repoRoot, file), 'utf8');
      const match = content.match(/^---\n([\s\S]*?)\n---/);
      assert.ok(match, `${file}에 Front Matter가 없습니다.`);
      assert.match(match[1], /^title:\s*.+/m, `${file}에 title이 없습니다.`);
      assert.match(match[1], /^description:\s*.+/m, `${file}에 description이 없습니다.`);
      assert.match(match[1], /^tags:\s*\n(?:\s*-\s*.+\n?)+/m, `${file}에 tags 목록이 없습니다.`);
    }
  });
});
