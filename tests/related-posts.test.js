const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  extractTokens,
  scoreRelatedPost,
  selectRelatedPosts,
  parseCatalogJson,
  initRelatedPosts
} = require('../assets/js/related-posts.js');

// 테스트용 경량 In-Memory Fake DOM 요소를 생성한다.
function createFakeElement(tagName, attrs = {}, textContent = '') {
  const attributes = new Map(Object.entries(attrs));
  const children = [];

  const element = {
    tagName: tagName.toUpperCase(),
    className: '',
    hidden: false,
    textContent,
    children,
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    appendChild(child) {
      children.push(child);
      return child;
    }
  };

  return element;
}

// initRelatedPosts 통합 검증에 필요한 Fake Document를 구성한다.
function createFakeRelatedFixture(catalogText) {
  const sectionEl = createFakeElement('section', { 'data-related-posts': '' });
  sectionEl.hidden = true;
  const listEl = createFakeElement('ul', { 'data-related-posts-list': '' });
  const catalogEl = createFakeElement('script', { 'data-related-posts-catalog': '' }, catalogText);

  const selectorMap = {
    '[data-related-posts]': sectionEl,
    '[data-related-posts-list]': listEl,
    '[data-related-posts-catalog]': catalogEl
  };

  const fakeDocument = {
    createElement(tag) {
      return createFakeElement(tag);
    },
    querySelector(selector) {
      return selectorMap[selector] || null;
    }
  };

  return { fakeDocument, sectionEl, listEl, catalogEl };
}

describe('related-posts 순수 함수', () => {
  it('제목과 설명에서 조사를 제거하고 불용어를 제외한 핵심 키워드를 추출한다', () => {
    // Arrange: 조사와 일반 서술어가 섞인 한글·영문 혼합 문장을 준비한다.
    const text = '온톨로지의 개념과 AI 에이전트 동작 원리를 정리합니다.';

    // Act: extractTokens로 키워드를 추출한다.
    const tokens = extractTokens(text);

    // Assert: 불용어(개념, 원리, 정리합니다)는 제거되고 핵심 도메인 키워드만 남는다.
    assert.ok(tokens.includes('온톨로지'));
    assert.ok(tokens.includes('에이전트'));
    assert.ok(tokens.includes('ai'));
    assert.equal(tokens.includes('정리합니다'), false);
    assert.equal(tokens.includes('개념'), false);
  });

  it('같은 시리즈, 공통 태그, 연관 키워드, 기본 폴백 순으로 관련 글을 정렬한다', () => {
    // Arrange: DDD 전술 설계 글과 다양한 연관도를 가진 후보 목록을 구성한다.
    const current = {
      url: '/blog/ddd/tactical.html',
      title: 'DDD 전술 설계: Entity·Aggregate·Outbox·헥사고날',
      description: 'Outbox와 헥사고날 아키텍처로 DDD를 구현합니다.',
      tags: ['DDD'],
      dir: 'ddd',
      related: []
    };
    const catalog = [
      current,
      {
        url: '/blog/ddd/basics.html',
        title: 'DDD 기초와 전략 설계',
        description: '유비쿼터스 언어와 바운디드 컨텍스트를 다룹니다.',
        tags: ['DDD'],
        dir: 'ddd'
      },
      {
        url: '/blog/eda/eda.html',
        title: '실용적 EDA 정리: Outbox·Saga',
        description: 'Outbox와 Saga로 설계를 단순화합니다.',
        tags: ['EDA'],
        dir: 'eda'
      },
      {
        url: '/blog/architecture/di-hexagonal-clean.html',
        title: '의존성과 경계 설계: DI·헥사고날·클린 아키텍처',
        description: '헥사고날 아키텍처의 경계 설계를 다룹니다.',
        tags: ['아키텍처'],
        dir: 'architecture'
      },
      {
        url: '/blog/rag/basics.html',
        title: 'RAG 기본기 정리',
        description: '파싱·청킹·임베딩 파이프라인을 정리합니다.',
        tags: ['RAG'],
        dir: 'rag'
      }
    ];

    // Act: 상위 3개 관련 글을 선별한다.
    const selected = selectRelatedPosts(current, catalog, 3);

    // Assert: 자기 자신은 제외되고 같은 시리즈(DDD 기초)가 1위, 연관 키워드 글이 뒤를 잇는다.
    assert.equal(selected.length, 3);
    assert.equal(selected[0].url, '/blog/ddd/basics.html');
    assert.equal(selected[0].reason, '같은 시리즈');
    assert.ok(selected.some((item) => item.url === '/blog/eda/eda.html'));
    assert.ok(selected.some((item) => item.url === '/blog/architecture/di-hexagonal-clean.html'));
    assert.equal(selected.some((item) => item.url === current.url), false);
  });

  it('Front Matter related에 명시된 글은 최우선 추천 글로 배치한다', () => {
    // Arrange: related 필드로 특정 문서를 고정한 현재 글을 준비한다.
    const current = {
      url: '/blog/llm-serving/performance-evaluation.html',
      title: '로컬 LLM 서빙 성능 평가',
      description: 'TTFT와 프리필·디코드를 다룹니다.',
      tags: ['LLM 서빙'],
      dir: 'llm-serving',
      related: ['ai-agent/ai-agent.html']
    };
    const pinnedCandidate = {
      url: '/blog/ai-agent/ai-agent.html',
      title: 'AI 에이전트 정리',
      description: '에이전트 구조를 정리합니다.',
      tags: ['AI 에이전트'],
      dir: 'ai-agent'
    };

    // Act: 점수와 추천 사유를 계산한다.
    const scored = scoreRelatedPost(current, pinnedCandidate);

    // Assert: 고정 점수가 반영되고 추천 사유가 '추천 글'로 표시된다.
    assert.ok(scored.score >= 100);
    assert.equal(scored.reason, '추천 글');
  });

  it('손상된 JSON 문자열 입력 시 예외를 던지지 않고 null을 반환한다', () => {
    // Arrange & Act & Assert: 잘못된 JSON 입력을 안전하게 무시하는지 확인한다.
    assert.equal(parseCatalogJson('{invalid json'), null);
    assert.equal(parseCatalogJson(''), null);
  });
});

describe('initRelatedPosts DOM 컨트롤러', () => {
  it('JSON 카탈로그를 읽어 관련 문서 추천 카드를 렌더링하고 섹션을 표시한다', () => {
    // Arrange: 온톨로지 기초 글과 2개 후보가 담긴 Fake DOM을 구성한다.
    const payload = JSON.stringify({
      current: {
        url: '/blog/ontology/basics.html',
        title: '온톨로지 기초 정리',
        description: '온톨로지 개념과 AI 에이전트 연계를 정리합니다.',
        tags: ['온톨로지'],
        dir: 'ontology',
        related: []
      },
      posts: [
        {
          url: '/blog/ontology/basics.html',
          title: '온톨로지 기초 정리',
          description: '온톨로지 개념과 AI 에이전트 연계를 정리합니다.',
          tags: ['온톨로지'],
          dir: 'ontology'
        },
        {
          url: '/blog/ontology/comparison.html',
          title: '온톨로지 서비스 비교',
          description: 'Databricks와 NVIDIA 온톨로지를 비교합니다.',
          tags: ['온톨로지'],
          dir: 'ontology'
        },
        {
          url: '/blog/rag/applied.html',
          title: 'RAG 응용 계층 정리',
          description: '온톨로지 기반 RAG 아키텍처를 비교합니다.',
          tags: ['RAG', '온톨로지'],
          dir: 'rag'
        }
      ]
    });
    const fixture = createFakeRelatedFixture(payload);

    // Act: 추천 섹션을 초기화한다.
    const result = initRelatedPosts({ document: fixture.fakeDocument, limit: 3 });

    // Assert: 2개 카드가 순서대로 렌더링되고 숨김 상태가 해제된다.
    assert.equal(result.items.length, 2);
    assert.equal(fixture.sectionEl.hidden, false);
    assert.equal(fixture.listEl.children.length, 2);

    const firstLink = fixture.listEl.children[0].children[0];
    const secondLink = fixture.listEl.children[1].children[0];
    assert.equal(firstLink.getAttribute('href'), '/blog/ontology/comparison.html');
    assert.equal(firstLink.children[0].textContent, '같은 시리즈');
    assert.equal(secondLink.getAttribute('href'), '/blog/rag/applied.html');
    assert.equal(secondLink.children[0].textContent, '#온톨로지 관련');
  });

  it('추천할 다른 글이 없으면 섹션을 숨김 상태로 유지한다', () => {
    // Arrange: 현재 글 1건만 존재하는 카탈로그를 준비한다.
    const payload = JSON.stringify({
      current: { url: '/blog/only.html', title: '단독 글', description: '', tags: ['기타'], dir: 'etc' },
      posts: [{ url: '/blog/only.html', title: '단독 글', description: '', tags: ['기타'], dir: 'etc' }]
    });
    const fixture = createFakeRelatedFixture(payload);

    // Act: 추천 섹션을 초기화한다.
    const result = initRelatedPosts({ document: fixture.fakeDocument });

    // Assert: 렌더링 항목이 0건이고 섹션이 계속 숨겨져 있다.
    assert.equal(result.items.length, 0);
    assert.equal(fixture.sectionEl.hidden, true);
  });
});
