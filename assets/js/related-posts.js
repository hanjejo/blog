(function (root, factory) {
  // Node.js 테스트 환경과 브라우저 전역 환경을 모두 지원하기 위해 UMD 형태로 내보낸다.
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BlogRelatedPosts = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_LIMIT = 3;
  const SCORE_PINNED = 100;
  const SCORE_SAME_DIR = 10;
  const SCORE_SHARED_TAG = 6;
  const SCORE_SHARED_KEYWORD = 2;

  // 추천 품질을 흐리는 일반 서술어·불용어 집합
  const STOPWORDS = new Set([
    '정리', '정리합니다', '기초', '기본기', '응용', '실무', '적용', '비교',
    '개념', '구조', '원리', '기준', '방법', '패턴', '계층', '단계', '위해',
    '대한', '통해', '에서', '으로', '부터', '까지', '하고', '하는', '있는',
    '없는', '사이에서', '함께', '따른', '중심', '주요', '핵심', '실제', '로컬'
  ]);

  // 한국어 단어 뒤에 붙는 대표 조사를 제거해 키워드 매칭 정확도를 높인다.
  function stripKoreanParticle(token) {
    return token.replace(/(에서|으로|부터|까지|과의|와의|은|는|이|가|을|를|의|과|와|로|에|도)$/, '');
  }

  // 제목·설명·태그 문자열에서 중복 없는 의미 키워드 집합을 추출한다.
  function extractTokens(text) {
    if (!text || typeof text !== 'string') {
      return [];
    }

    const rawTokens = text
      .toLowerCase()
      .split(/[^0-9a-z가-힣]+/)
      .filter(Boolean);

    const unique = new Set();
    rawTokens.forEach(function (raw) {
      const cleaned = /[가-힣]/.test(raw) ? stripKoreanParticle(raw) : raw;
      if (cleaned.length < 2 || STOPWORDS.has(cleaned)) {
        return;
      }
      unique.add(cleaned);
    });

    return Array.from(unique);
  }

  // 태그 배열을 소문자 트림 기준으로 정규화한다.
  function normalizeTags(tags) {
    if (!Array.isArray(tags)) {
      return [];
    }
    return tags
      .map(function (tag) { return String(tag || '').trim(); })
      .filter(Boolean);
  }

  // 현재 글과 후보 글 사이의 연관 점수와 추천 사유를 계산한다.
  function scoreRelatedPost(current, candidate) {
    let score = 0;
    const pinnedList = Array.isArray(current.related) ? current.related : [];
    const isPinned = pinnedList.some(function (entry) {
      const normalized = String(entry || '').trim();
      return normalized && (candidate.url === normalized || candidate.url.endsWith('/' + normalized));
    });
    if (isPinned) {
      score += SCORE_PINNED;
    }

    // 같은 주제 디렉토리(시리즈 문서)에 높은 우선순위를 부여한다.
    const sameDir = Boolean(current.dir && candidate.dir && current.dir === candidate.dir);
    if (sameDir) {
      score += SCORE_SAME_DIR;
    }

    // 공통 태그 개수를 대소문자 무시 기준으로 집계한다.
    const currentTags = normalizeTags(current.tags);
    const currentTagSet = new Set(currentTags.map(function (t) { return t.toLowerCase(); }));
    const sharedTags = normalizeTags(candidate.tags).filter(function (tag) {
      return currentTagSet.has(tag.toLowerCase());
    });
    score += sharedTags.length * SCORE_SHARED_TAG;

    // 제목·설명·태그의 의미 키워드 교집합을 계산해 다른 디렉토리 연관 글도 포착한다.
    const currentText = [current.title, current.description].concat(currentTags).join(' ');
    const candidateText = [candidate.title, candidate.description].concat(normalizeTags(candidate.tags)).join(' ');
    const currentTokenSet = new Set(extractTokens(currentText));
    const sharedKeywords = extractTokens(candidateText).filter(function (token) {
      return currentTokenSet.has(token);
    });
    score += sharedKeywords.length * SCORE_SHARED_KEYWORD;

    // 카드 상단에 표시할 가장 직관적인 추천 사유 라벨을 결정한다.
    let reason = '함께 읽어볼 글';
    if (isPinned) {
      reason = '추천 글';
    } else if (sameDir) {
      reason = '같은 시리즈';
    } else if (sharedTags.length > 0) {
      reason = '#' + sharedTags[0] + ' 관련';
    } else if (sharedKeywords.length > 0) {
      reason = '연관 주제';
    }

    return {
      score: score,
      reason: reason,
      sameDir: sameDir,
      sharedTags: sharedTags,
      sharedKeywords: sharedKeywords
    };
  }

  // 전체 글 목록에서 현재 글을 제외하고 연관 점수가 높은 상위 N개 글을 선별한다.
  function selectRelatedPosts(current, catalog, limit) {
    if (!current || !Array.isArray(catalog)) {
      return [];
    }

    const maxItems = typeof limit === 'number' && limit > 0 ? limit : DEFAULT_LIMIT;
    const scored = catalog
      .filter(function (item) {
        return item && item.url && item.url !== current.url;
      })
      .map(function (item) {
        const result = scoreRelatedPost(current, item);
        return {
          url: item.url,
          title: item.title || '',
          description: item.description || '',
          tags: normalizeTags(item.tags),
          dir: item.dir || '',
          score: result.score,
          reason: result.reason
        };
      });

    // 점수 내림차순 → 제목 오름차순으로 결정론적 정렬을 수행한다.
    scored.sort(function (a, b) {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.title.localeCompare(b.title, 'ko');
    });

    return scored.slice(0, maxItems);
  }

  // JSON 카탈로그 스크립트에서 현재 글과 전체 글 목록을 안전하게 파싱한다.
  function parseCatalogJson(rawText) {
    if (!rawText || typeof rawText !== 'string') {
      return null;
    }
    try {
      const parsed = JSON.parse(rawText);
      if (!parsed || !parsed.current || !Array.isArray(parsed.posts)) {
        return null;
      }
      return parsed;
    } catch (_err) {
      return null;
    }
  }

  // DOM에 관련 문서 추천 카드를 렌더링하는 초기화 진입점이다.
  function initRelatedPosts(options) {
    const opts = options || {};
    const doc = opts.document || (typeof document !== 'undefined' ? document : null);
    if (!doc) {
      return null;
    }

    const sectionEl = doc.querySelector('[data-related-posts]');
    const listEl = doc.querySelector('[data-related-posts-list]');
    const catalogEl = doc.querySelector('[data-related-posts-catalog]');
    if (!sectionEl || !listEl || !catalogEl) {
      return null;
    }

    // JSON 카탈로그를 파싱해 상위 관련 글을 선별한다.
    const catalog = parseCatalogJson(catalogEl.textContent);
    if (!catalog) {
      sectionEl.hidden = true;
      return { items: [] };
    }

    const items = selectRelatedPosts(catalog.current, catalog.posts, opts.limit || DEFAULT_LIMIT);
    if (items.length === 0) {
      sectionEl.hidden = true;
      return { items: [] };
    }

    // 기존 목록을 비우고 안전한 DOM API(textContent)로 추천 카드를 구성한다.
    listEl.textContent = '';
    items.forEach(function (item) {
      const li = doc.createElement('li');
      li.className = 'related-post-card';

      const link = doc.createElement('a');
      link.className = 'related-post-link';
      link.setAttribute('href', item.url);

      const reasonBadge = doc.createElement('span');
      reasonBadge.className = 'related-post-reason';
      reasonBadge.textContent = item.reason;
      link.appendChild(reasonBadge);

      const titleEl = doc.createElement('strong');
      titleEl.className = 'related-post-title';
      titleEl.textContent = item.title;
      link.appendChild(titleEl);

      if (item.description) {
        const descEl = doc.createElement('p');
        descEl.className = 'related-post-desc';
        descEl.textContent = item.description;
        link.appendChild(descEl);
      }

      if (item.tags.length > 0) {
        const tagsRow = doc.createElement('span');
        tagsRow.className = 'related-post-tags';
        tagsRow.textContent = item.tags.map(function (t) { return '#' + t; }).join(' ');
        link.appendChild(tagsRow);
      }

      li.appendChild(link);
      listEl.appendChild(li);
    });

    sectionEl.hidden = false;
    return { items: items };
  }

  // 브라우저 환경에서는 DOM 로드 완료 시 자동으로 추천 섹션을 초기화한다.
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        initRelatedPosts();
      });
    } else {
      initRelatedPosts();
    }
  }

  return {
    DEFAULT_LIMIT: DEFAULT_LIMIT,
    extractTokens: extractTokens,
    scoreRelatedPost: scoreRelatedPost,
    selectRelatedPosts: selectRelatedPosts,
    parseCatalogJson: parseCatalogJson,
    initRelatedPosts: initRelatedPosts
  };
}));
