(function (root, factory) {
  // Node.js 테스트 환경과 브라우저 전역 환경을 모두 지원하기 위해 UMD 형태로 내보낸다.
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BlogTagFilter = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ALL_TAG = 'all';
  const TAG_QUERY_KEY = 'tag';
  const SEARCH_QUERY_KEY = 'q';

  // 글 요소의 data-tags 문자열을 구분자(|) 기준으로 정규화된 태그 배열로 파싱한다.
  function parsePostTags(rawTags) {
    if (typeof rawTags !== 'string' || rawTags.trim() === '') {
      return [];
    }
    return rawTags
      .split('|')
      .map(function (tag) { return tag.trim(); })
      .filter(Boolean);
  }

  // 입력 태그 값을 정규화하고, 빈 값이나 'all'은 전체 필터 토큰으로 통일한다.
  function normalizeTag(rawTag) {
    if (typeof rawTag !== 'string') {
      return ALL_TAG;
    }
    const trimmed = rawTag.trim();
    if (trimmed === '' || trimmed.toLowerCase() === ALL_TAG) {
      return ALL_TAG;
    }
    return trimmed;
  }

  // 검색어 문자열의 앞뒤 공백과 연속 공백을 정규화한다.
  function normalizeQuery(rawQuery) {
    if (typeof rawQuery !== 'string') {
      return '';
    }
    return rawQuery.trim().replace(/\s+/g, ' ');
  }

  // 선택된 태그에 매칭되는 글 항목인지 대소문자 무시 기준으로 판별한다.
  function matchesTag(postTags, selectedTag) {
    const normalizedSelected = normalizeTag(selectedTag);
    if (normalizedSelected === ALL_TAG) {
      return true;
    }
    const target = normalizedSelected.toLowerCase();
    return postTags.some(function (tag) {
      return tag.toLowerCase() === target;
    });
  }

  // 공백으로 구분된 모든 검색 토큰이 글의 검색 대상 텍스트에 포함되는지(AND) 판별한다.
  function matchesQuery(searchableText, rawQuery) {
    const normalized = normalizeQuery(rawQuery);
    if (normalized === '') {
      return true;
    }
    const haystack = typeof searchableText === 'string' ? searchableText.toLowerCase() : '';
    const tokens = normalized.toLowerCase().split(' ');
    return tokens.every(function (token) {
      return haystack.indexOf(token) !== -1;
    });
  }

  // URL 쿼리 문자열에서 초기 선택 태그를 추출한다.
  function readTagFromSearch(search) {
    const params = new URLSearchParams(search || '');
    return normalizeTag(params.get(TAG_QUERY_KEY));
  }

  // URL 쿼리 문자열에서 초기 검색어(?q=)를 추출한다.
  function readQueryFromSearch(search) {
    const params = new URLSearchParams(search || '');
    return normalizeQuery(params.get(SEARCH_QUERY_KEY));
  }

  // 현재 경로와 해시를 유지한 채 tag·q 쿼리 파라미터를 갱신한 URL을 만든다.
  function buildFilterUrl(currentHref, selectedTag, rawQuery) {
    const url = new URL(currentHref);
    const normalizedTag = normalizeTag(selectedTag);
    const normalizedQuery = normalizeQuery(rawQuery);

    if (normalizedTag === ALL_TAG) {
      url.searchParams.delete(TAG_QUERY_KEY);
    } else {
      url.searchParams.set(TAG_QUERY_KEY, normalizedTag);
    }

    if (normalizedQuery === '') {
      url.searchParams.delete(SEARCH_QUERY_KEY);
    } else {
      url.searchParams.set(SEARCH_QUERY_KEY, normalizedQuery);
    }

    return url.pathname + url.search + url.hash;
  }

  // 기존 호출부 호환을 위해 tag 쿼리만 갱신하는 헬퍼를 유지한다.
  function buildTagUrl(currentHref, selectedTag) {
    const url = new URL(currentHref);
    const normalized = normalizeTag(selectedTag);
    if (normalized === ALL_TAG) {
      url.searchParams.delete(TAG_QUERY_KEY);
    } else {
      url.searchParams.set(TAG_QUERY_KEY, normalized);
    }
    return url.pathname + url.search + url.hash;
  }

  // 필터 상태 영역(aria-live)에 표시할 안내 문구를 생성한다.
  function formatFilterStatus(selectedTag, visibleCount, totalCount, rawQuery) {
    const normalizedTag = normalizeTag(selectedTag);
    const normalizedQuery = normalizeQuery(rawQuery);

    if (normalizedTag === ALL_TAG && normalizedQuery === '') {
      return '전체 ' + totalCount + '개의 글';
    }
    if (normalizedTag !== ALL_TAG && normalizedQuery === '') {
      return '#' + normalizedTag + ' 태그: ' + visibleCount + '개의 글';
    }
    if (normalizedTag === ALL_TAG && normalizedQuery !== '') {
      return '"' + normalizedQuery + '" 검색 결과: ' + visibleCount + '개의 글';
    }
    return '#' + normalizedTag + ' 태그 · "' + normalizedQuery + '" 검색 결과: ' + visibleCount + '개의 글';
  }

  // 결과가 0건일 때 현재 필터 조건에 맞는 안내 문구를 생성한다.
  function formatEmptyMessage(selectedTag, rawQuery) {
    const normalizedTag = normalizeTag(selectedTag);
    const normalizedQuery = normalizeQuery(rawQuery);

    if (normalizedTag !== ALL_TAG && normalizedQuery !== '') {
      return '#' + normalizedTag + ' 태그에서 "' + normalizedQuery + '"에 해당하는 글이 없습니다.';
    }
    if (normalizedQuery !== '') {
      return '"' + normalizedQuery + '"에 해당하는 글이 없습니다.';
    }
    return '#' + normalizedTag + ' 태그에 해당하는 글이 없습니다.';
  }

  // DOM 요소에 태그 필터·실시간 검색 이벤트와 URL 동기화를 연결한다.
  function initTagFilter(options) {
    const doc = (options && options.document) || document;
    const win = (options && options.window) || window;

    // 필수 DOM 컨테이너가 없는 상세 페이지에서는 조용히 종료한다.
    const filterList = doc.querySelector('[data-tag-filter-list]');
    const postList = doc.querySelector('[data-post-list]');
    if (!filterList || !postList) {
      return null;
    }

    const filterButtons = Array.prototype.slice.call(
      filterList.querySelectorAll('[data-tag-filter]')
    );
    const postItems = Array.prototype.slice.call(
      postList.querySelectorAll('[data-post-item]')
    );
    const searchForm = doc.querySelector('[data-search-form]');
    const searchInput = doc.querySelector('[data-search-input]');
    const searchClearBtn = doc.querySelector('[data-search-clear]');
    const statusEl = doc.querySelector('[data-filter-status]');
    const emptyStateEl = doc.querySelector('[data-empty-state]');
    const emptyMessageEl = doc.querySelector('[data-empty-message]');
    const resetBtn = doc.querySelector('[data-tag-reset]');

    let activeTag = ALL_TAG;
    let activeQuery = '';

    // 선택된 태그와 검색어에 따라 글 카드 가시성, 버튼 상태, 안내 문구, URL을 일괄 반영한다.
    function applyFilters(nextTag, nextQuery, syncUrl) {
      const normalizedTag = normalizeTag(nextTag);
      const normalizedQuery = normalizeQuery(nextQuery);
      activeTag = normalizedTag;
      activeQuery = normalizedQuery;

      // 각 글 카드의 태그 및 검색 텍스트와 비교해 hidden 속성을 토글한다.
      let visibleCount = 0;
      postItems.forEach(function (item) {
        const postTags = parsePostTags(item.getAttribute('data-tags') || '');
        const searchableText = item.getAttribute('data-search-text') || item.textContent || '';
        const visible = matchesTag(postTags, normalizedTag) && matchesQuery(searchableText, normalizedQuery);
        item.hidden = !visible;
        if (visible) {
          visibleCount += 1;
        }
      });

      // 필터 버튼의 활성 클래스와 aria-pressed 상태를 동기화한다.
      const normalizedLower = normalizedTag.toLowerCase();
      filterButtons.forEach(function (button) {
        const buttonTag = normalizeTag(button.getAttribute('data-tag-filter'));
        const isSelected = buttonTag.toLowerCase() === normalizedLower;
        button.classList.toggle('is-active', isSelected);
        button.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      });

      // 검색어 지우기 버튼 표시 여부를 갱신한다.
      if (searchClearBtn) {
        searchClearBtn.hidden = normalizedQuery === '';
      }

      // 상태 문구와 빈 결과 안내를 갱신한다.
      if (statusEl) {
        statusEl.textContent = formatFilterStatus(normalizedTag, visibleCount, postItems.length, normalizedQuery);
      }
      if (emptyStateEl) {
        emptyStateEl.hidden = visibleCount > 0;
      }
      if (emptyMessageEl && visibleCount === 0) {
        emptyMessageEl.textContent = formatEmptyMessage(normalizedTag, normalizedQuery);
      }

      // 새로고침 및 링크 공유 시 상태가 유지되도록 URL 쿼리를 갱신한다.
      if (syncUrl && win && win.history && typeof win.history.replaceState === 'function') {
        const nextUrl = buildFilterUrl(win.location.href, normalizedTag, normalizedQuery);
        win.history.replaceState({ tag: normalizedTag, q: normalizedQuery }, '', nextUrl);
      }
    }

    // 기존 인터페이스 호환을 위해 태그만 변경하는 래퍼를 유지한다.
    function applyFilter(nextTag, syncUrl) {
      applyFilters(nextTag, activeQuery, syncUrl);
    }

    // 상단 필터 버튼 클릭 시 이미 선택된 태그를 다시 누르면 전체 보기로 토글한다.
    filterList.addEventListener('click', function (event) {
      const button = event.target.closest('[data-tag-filter]');
      if (!button) {
        return;
      }
      const clickedTag = normalizeTag(button.getAttribute('data-tag-filter'));
      const nextTag = clickedTag !== ALL_TAG && clickedTag.toLowerCase() === activeTag.toLowerCase()
        ? ALL_TAG
        : clickedTag;
      applyFilters(nextTag, activeQuery, true);
    });

    // 글 카드 내부의 태그 배지를 클릭해도 해당 태그로 즉시 필터링한다.
    postList.addEventListener('click', function (event) {
      const trigger = event.target.closest('[data-tag-trigger]');
      if (!trigger) {
        return;
      }
      const clickedTag = normalizeTag(trigger.getAttribute('data-tag-trigger'));
      applyFilters(clickedTag, activeQuery, true);
    });

    // 검색 폼 기본 제출(페이지 새로고침)을 막고 현재 입력값으로 즉시 필터링한다.
    if (searchForm) {
      searchForm.addEventListener('submit', function (event) {
        if (event && typeof event.preventDefault === 'function') {
          event.preventDefault();
        }
        const value = searchInput ? searchInput.value : '';
        applyFilters(activeTag, value, true);
      });
    }

    // 검색 입력창의 실시간 입력, IME 안전 Enter, Escape 초기화 이벤트를 연결한다.
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        applyFilters(activeTag, searchInput.value, true);
      });

      searchInput.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          if (typeof event.preventDefault === 'function') {
            event.preventDefault();
          }
          // 한글·일본어 등 IME 조합 중 Enter 확정 키로 조기 제출되지 않도록 방어한다.
          if (event.isComposing || event.keyCode === 229) {
            return;
          }
          applyFilters(activeTag, searchInput.value, true);
          return;
        }
        if (event.key === 'Escape' && searchInput.value !== '') {
          searchInput.value = '';
          applyFilters(activeTag, '', true);
        }
      });
    }

    // 검색어 지우기 버튼 클릭 시 입력값을 비우고 포커스를 유지한다.
    if (searchClearBtn) {
      searchClearBtn.addEventListener('click', function () {
        if (searchInput) {
          searchInput.value = '';
          if (typeof searchInput.focus === 'function') {
            searchInput.focus();
          }
        }
        applyFilters(activeTag, '', true);
      });
    }

    // 일반 탐색 상태에서 '/' 키를 누르면 검색창으로 바로 포커스한다.
    if (searchInput && typeof doc.addEventListener === 'function') {
      doc.addEventListener('keydown', function (event) {
        if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) {
          return;
        }
        const target = event.target;
        const tagName = target && target.tagName ? String(target.tagName).toUpperCase() : '';
        if (tagName === 'INPUT' || tagName === 'TEXTAREA' || (target && target.isContentEditable)) {
          return;
        }
        if (typeof event.preventDefault === 'function') {
          event.preventDefault();
        }
        if (typeof searchInput.focus === 'function') {
          searchInput.focus();
        }
      });
    }

    // 빈 결과 안내의 초기화 버튼 클릭 시 태그와 검색어를 모두 초기화한다.
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        if (searchInput) {
          searchInput.value = '';
        }
        applyFilters(ALL_TAG, '', true);
      });
    }

    // 브라우저 뒤로/앞으로 이동 시 URL 쿼리에 맞춰 태그·검색 상태를 복원한다.
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('popstate', function () {
        const nextTag = readTagFromSearch(win.location.search);
        const nextQuery = readQueryFromSearch(win.location.search);
        if (searchInput) {
          searchInput.value = nextQuery;
        }
        applyFilters(nextTag, nextQuery, false);
      });
    }

    // 초기 진입 시 URL의 ?tag=·?q= 파라미터를 읽어 필터와 입력값을 동기화한다.
    const initialTag = win && win.location ? readTagFromSearch(win.location.search) : ALL_TAG;
    const initialQuery = win && win.location ? readQueryFromSearch(win.location.search) : '';
    if (searchInput) {
      searchInput.value = initialQuery;
    }
    applyFilters(initialTag, initialQuery, false);

    return {
      applyFilter: applyFilter,
      applyFilters: applyFilters,
      getActiveTag: function () { return activeTag; },
      getActiveQuery: function () { return activeQuery; }
    };
  }

  // 브라우저 환경에서는 DOM 준비 완료 시 자동으로 필터를 초기화한다.
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        initTagFilter();
      });
    } else {
      initTagFilter();
    }
  }

  return {
    ALL_TAG: ALL_TAG,
    parsePostTags: parsePostTags,
    normalizeTag: normalizeTag,
    normalizeQuery: normalizeQuery,
    matchesTag: matchesTag,
    matchesQuery: matchesQuery,
    readTagFromSearch: readTagFromSearch,
    readQueryFromSearch: readQueryFromSearch,
    buildTagUrl: buildTagUrl,
    buildFilterUrl: buildFilterUrl,
    formatFilterStatus: formatFilterStatus,
    formatEmptyMessage: formatEmptyMessage,
    initTagFilter: initTagFilter
  };
}));
