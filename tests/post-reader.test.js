const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  MODE_ALL,
  MODE_STEP,
  normalizeMode,
  clampStepIndex,
  readReaderStateFromSearch,
  buildReaderUrl,
  formatStepProgress,
  findActiveHeading,
  initPostReader
} = require('../assets/js/post-reader.js');

// 테스트용 경량 In-Memory Fake DOM 요소를 생성한다.
function createFakeElement(tagName, attrs = {}, textContent = '') {
  const attributes = new Map(Object.entries(attrs));
  const classes = new Set();
  const listeners = new Map();
  const children = [];

  const element = {
    tagName: tagName.toUpperCase(),
    id: attrs.id || '',
    className: '',
    type: '',
    hidden: false,
    disabled: false,
    textContent,
    children,
    parentNode: null,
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
      if (name === 'hidden') {
        element.hidden = true;
      }
    },
    removeAttribute(name) {
      attributes.delete(name);
      if (name === 'hidden') {
        element.hidden = false;
      }
    },
    appendChild(child) {
      if (child.parentNode) {
        const prevIdx = child.parentNode.children.indexOf(child);
        if (prevIdx !== -1) {
          child.parentNode.children.splice(prevIdx, 1);
        }
      }
      child.parentNode = element;
      children.push(child);
      return child;
    },
    insertBefore(newNode, refNode) {
      const idx = children.indexOf(refNode);
      newNode.parentNode = element;
      if (idx === -1) {
        children.push(newNode);
      } else {
        children.splice(idx, 0, newNode);
      }
      return newNode;
    },
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    dispatchEvent(type, eventObj) {
      const handler = listeners.get(type);
      if (handler) {
        handler(eventObj);
      }
    },
    closest(selector) {
      const attrMatch = selector.match(/^\[([^\]]+)\]$/);
      let cursor = element;
      while (cursor) {
        if (attrMatch && cursor.getAttribute(attrMatch[1]) !== null) {
          return cursor;
        }
        cursor = cursor.parentNode;
      }
      return null;
    }
  };

  return element;
}

// initPostReader 통합 검증용 Fake DOM과 Fake Window를 구성한다.
function createFakeReaderFixture(initialSearch = '', supportsUntilFound = true) {
  const mainEl = createFakeElement('main', { 'data-post-main': '' });
  const h1 = createFakeElement('h1', {}, '온톨로지 기초');
  const tocH2 = createFakeElement('h2', {}, '목차');
  const tocUl = createFakeElement('ul', {}, '');
  const h2First = createFakeElement('h2', { id: 'sec-1' }, '1. 개념');
  const pFirst = createFakeElement('p', {}, '첫 번째 본문');
  const h2Second = createFakeElement('h2', { id: 'sec-2' }, '2. 구조');
  const h3SecondSub = createFakeElement('h3', { id: 'sec-2-sub' }, '핵심 구성 요소');
  const pSecond = createFakeElement('p', {}, '두 번째 본문');
  const h2Third = createFakeElement('h2', { id: 'sec-3' }, '3. 운영');
  const pThird = createFakeElement('p', {}, '세 번째 본문');
  const stepFooter = createFakeElement('nav', { 'data-step-footer': '' });
  const relatedPosts = createFakeElement('section', { 'data-related-posts': '' });

  [h1, tocH2, tocUl, h2First, pFirst, h2Second, h3SecondSub, pSecond, h2Third, pThird, stepFooter, relatedPosts].forEach((el) => {
    mainEl.appendChild(el);
  });

  const allBtn = createFakeElement('button', { 'data-reader-mode': 'all' }, '전체 보기');
  const stepBtn = createFakeElement('button', { 'data-reader-mode': 'step' }, '단계별 보기');
  const modeToggle = createFakeElement('div', { 'data-reader-mode-toggle': '' });
  modeToggle.querySelectorAll = () => [allBtn, stepBtn];

  const stepBar = createFakeElement('nav', { 'data-step-bar': '' });
  const stepListEl = createFakeElement('ol', { 'data-step-list': '' });
  const stepProgressEl = createFakeElement('span', { 'data-step-progress': '' });
  const prevBtn = createFakeElement('button', { 'data-step-prev': '' }, '이전');
  const nextBtn = createFakeElement('button', { 'data-step-next': '' }, '다음');
  const tocListEl = createFakeElement('ol', { 'data-side-toc-list': '' });

  const selectorMap = {
    '[data-post-main]': mainEl,
    '[data-reader-mode-toggle]': modeToggle,
    '[data-step-bar]': stepBar,
    '[data-step-list]': stepListEl,
    '[data-step-progress]': stepProgressEl,
    '[data-step-footer]': stepFooter,
    '[data-step-prev]': prevBtn,
    '[data-step-next]': nextBtn,
    '[data-side-toc-list]': tocListEl
  };

  const fakeDocument = {
    createElement(tag) {
      return createFakeElement(tag);
    },
    querySelector(selector) {
      return selectorMap[selector] || null;
    }
  };

  const historyCalls = [];
  const scrollCalls = [];
  const windowListeners = new Map();
  const fakeWindow = {
    location: {
      href: 'https://hanjejo.github.io/blog/ontology/basics.html' + initialSearch,
      search: initialSearch
    },
    scrollY: 0,
    innerHeight: 800,
    history: {
      replaceState(state, title, nextUrl) {
        historyCalls.push({ state, title, nextUrl });
        const parsed = new URL(nextUrl, 'https://hanjejo.github.io');
        fakeWindow.location.href = parsed.href;
        fakeWindow.location.search = parsed.search;
      }
    },
    scrollTo(opts) {
      scrollCalls.push(opts);
    },
    addEventListener(type, handler) {
      windowListeners.set(type, handler);
    },
    dispatchWindowEvent(type) {
      const handler = windowListeners.get(type);
      if (handler) {
        handler();
      }
    }
  };

  fakeDocument.documentElement = { scrollHeight: 2400 };

  return {
    fakeDocument,
    fakeWindow,
    mainEl,
    tocH2,
    tocUl,
    h2First,
    h2Second,
    h3SecondSub,
    h2Third,
    pSecond,
    modeToggle,
    allBtn,
    stepBtn,
    stepBar,
    stepListEl,
    stepProgressEl,
    stepFooter,
    relatedPosts,
    prevBtn,
    nextBtn,
    tocListEl,
    historyCalls,
    scrollCalls,
    supportsUntilFound
  };
}

describe('post-reader 순수 함수', () => {
  it('읽기 모드 입력을 all 또는 step으로 정규화한다', () => {
    // Arrange & Act & Assert: step 외의 값은 모두 all로 정규화된다.
    assert.equal(normalizeMode('step'), MODE_STEP);
    assert.equal(normalizeMode(' STEP '), MODE_STEP);
    assert.equal(normalizeMode('all'), MODE_ALL);
    assert.equal(normalizeMode(''), MODE_ALL);
    assert.equal(normalizeMode(null), MODE_ALL);
  });

  it('1-based 단계 번호를 범위 내 0-based 인덱스로 보정한다', () => {
    // Arrange & Act & Assert: 하한·상한·비숫자 입력을 안전하게 처리한다.
    assert.equal(clampStepIndex('1', 3), 0);
    assert.equal(clampStepIndex('3', 3), 2);
    assert.equal(clampStepIndex('99', 3), 2);
    assert.equal(clampStepIndex('0', 3), 0);
    assert.equal(clampStepIndex('abc', 3), 0);
  });

  it('URL 쿼리에서 mode와 step을 읽고, 전체 보기 전환 시 쿼리를 정리한다', () => {
    // Arrange: 기존 해시가 포함된 문서 URL을 준비한다.
    const baseHref = 'https://hanjejo.github.io/blog/ontology/basics.html#sec-2';

    // Act: 단계별 URL 생성, 쿼리 파싱, 전체 보기 복원 URL 생성을 수행한다.
    const stepUrl = buildReaderUrl(baseHref, MODE_STEP, 1);
    const parsed = readReaderStateFromSearch(stepUrl.slice(stepUrl.indexOf('?'), stepUrl.indexOf('#')), 3);
    const allUrl = buildReaderUrl('https://hanjejo.github.io' + stepUrl, MODE_ALL, 1);

    // Assert: mode=step&step=2가 유지되며 all 전환 시 두 파라미터가 제거된다.
    assert.deepEqual(parsed, { mode: MODE_STEP, stepIndex: 1 });
    assert.equal(allUrl, '/blog/ontology/basics.html#sec-2');
    assert.equal(formatStepProgress(1, 3), '2 / 3 단계');
  });

  it('스크롤 기준선에 도달한 마지막 헤딩을 현재 활성 위치로 판별한다', () => {
    // Arrange: 문서 순서대로 배치된 3개 헤딩의 뷰포트 기준 top 좌표를 준비한다.
    const headings = [
      { id: 'sec-1', top: -400 },
      { id: 'sec-2', top: 60 },
      { id: 'sec-3', top: 520 }
    ];

    // Act & Assert: 중간 스크롤과 페이지 최하단 도달 시 활성 헤딩을 검증한다.
    assert.equal(findActiveHeading(headings, 140, false).id, 'sec-2');
    assert.equal(findActiveHeading(headings, 140, true).id, 'sec-3');
  });
});

describe('initPostReader DOM 컨트롤러', () => {
  it('단계별 보기 전환 시 현재 단계만 표시하고 나머지는 hidden="until-found"로 숨긴다', () => {
    // Arrange: 3개 H2 절을 가진 Fake DOM을 초기화한다.
    const fixture = createFakeReaderFixture('', true);
    const controller = initPostReader({
      document: fixture.fakeDocument,
      window: fixture.fakeWindow,
      supportsUntilFound: true
    });

    // Act: 단계별 보기 버튼을 클릭한 뒤 다음 단계로 이동한다.
    fixture.modeToggle.dispatchEvent('click', { target: fixture.stepBtn });
    fixture.nextBtn.dispatchEvent('click', {});

    // Assert: 2번째 단계만 표시되고, stepFooter와 relatedPosts는 마지막 섹션에 묶이지 않고 유지된다.
    const sections = fixture.mainEl.children.filter((el) => el.getAttribute('data-step-section') !== null);
    assert.equal(controller.getMode(), MODE_STEP);
    assert.equal(controller.getStepIndex(), 1);
    assert.equal(sections.length, 3);
    assert.equal(sections[0].getAttribute('hidden'), 'until-found');
    assert.equal(sections[1].getAttribute('hidden'), null);
    assert.equal(sections[2].getAttribute('hidden'), 'until-found');
    assert.equal(fixture.stepFooter.hidden, false);
    assert.equal(fixture.relatedPosts.parentNode, fixture.mainEl);
    assert.equal(fixture.stepProgressEl.textContent, '2 / 3 단계');
    assert.equal(fixture.tocH2.getAttribute('data-inline-toc'), '');
    assert.equal(fixture.tocUl.getAttribute('data-inline-toc'), '');
    assert.equal(fixture.mainEl.classList.contains('is-step-mode'), true);
    assert.equal(fixture.historyCalls.at(-1).nextUrl, '/blog/ontology/basics.html?mode=step&step=2');
  });

  it('우측 목차에 대단원(H2) 아래 소단원(H3)을 계층 구조로 생성하고 클릭 시 소속 단계로 이동한다', () => {
    // Arrange: 단계별 보기 1단계 상태로 컨트롤러를 초기화한다.
    const fixture = createFakeReaderFixture('?mode=step&step=1', true);
    const controller = initPostReader({
      document: fixture.fakeDocument,
      window: fixture.fakeWindow,
      supportsUntilFound: true
    });

    // Act: 2번째 대단원 항목 내부에 생성된 소단원(H3) 링크를 클릭한다.
    const secondGroup = fixture.tocListEl.children[1];
    const subList = secondGroup.children[1];
    const subLink = subList.children[0].children[0];
    fixture.tocListEl.dispatchEvent('click', { target: subLink, preventDefault() {} });

    // Assert: 소단원 링크가 올바른 href·텍스트를 가지며 소속 대단원(2단계)으로 전환된다.
    assert.equal(subLink.textContent, '핵심 구성 요소');
    assert.equal(subLink.getAttribute('href'), '#sec-2-sub');
    assert.equal(controller.getStepIndex(), 1);
  });

  it('전체 보기에서 스크롤 시 현재 보이는 소단원(H3)과 소속 대단원(H2) 목차를 하이라이트한다', () => {
    // Arrange: 전체 보기 상태로 초기화하고 각 헤딩의 뷰포트 위치를 모사한다.
    const fixture = createFakeReaderFixture('', true);
    const tops = { 'sec-1': -600, 'sec-2': -180, 'sec-2-sub': 90, 'sec-3': 620 };
    [fixture.h2First, fixture.h2Second, fixture.h3SecondSub, fixture.h2Third].forEach((el) => {
      el.getBoundingClientRect = () => ({ top: tops[el.id] });
    });
    const controller = initPostReader({
      document: fixture.fakeDocument,
      window: fixture.fakeWindow,
      supportsUntilFound: true
    });

    // Act: 윈도우 scroll 이벤트를 발생시킨다.
    fixture.fakeWindow.dispatchWindowEvent('scroll');

    // Assert: 소단원(sec-2-sub)이 is-current, 부모 대단원(sec-2)이 is-current-parent로 동기화된다.
    const secondGroup = fixture.tocListEl.children[1];
    const h2Link = secondGroup.children[0];
    const h3Link = secondGroup.children[1].children[0].children[0];
    assert.equal(controller.getActiveTocId(), 'sec-2-sub');
    assert.equal(h3Link.classList.contains('is-current'), true);
    assert.equal(h2Link.classList.contains('is-current-parent'), true);
  });

  it('숨겨진 섹션에서 beforematch 이벤트가 발생하면 해당 단계로 자동 전환한다', () => {
    // Arrange: 단계별 보기 1단계 상태로 컨트롤러를 초기화한다.
    const fixture = createFakeReaderFixture('?mode=step&step=1', true);
    const controller = initPostReader({
      document: fixture.fakeDocument,
      window: fixture.fakeWindow,
      supportsUntilFound: true
    });

    // Act: 2번째 섹션 내부 문단에서 브라우저 Find-in-page의 beforematch 이벤트를 발생시킨다.
    fixture.mainEl.dispatchEvent('beforematch', { target: fixture.pSecond });

    // Assert: 자동으로 2단계(index 1)로 전환되고 진행 상태가 동기화된다.
    assert.equal(controller.getStepIndex(), 1);
    assert.equal(fixture.stepProgressEl.textContent, '2 / 3 단계');
  });
});
