(function (root, factory) {
  // Node.js 테스트 환경과 브라우저 전역 환경을 모두 지원하기 위해 UMD 형태로 내보낸다.
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BlogPostReader = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MODE_ALL = 'all';
  const MODE_STEP = 'step';
  const MODE_QUERY_KEY = 'mode';
  const STEP_QUERY_KEY = 'step';

  // 읽기 모드 문자열을 'all' 또는 'step'으로 정규화한다.
  function normalizeMode(rawMode) {
    if (typeof rawMode === 'string' && rawMode.trim().toLowerCase() === MODE_STEP) {
      return MODE_STEP;
    }
    return MODE_ALL;
  }

  // 1-based 단계 번호를 0-based 인덱스로 안전하게 보정한다.
  function clampStepIndex(rawStep, totalSteps) {
    if (!totalSteps || totalSteps <= 0) {
      return 0;
    }
    const parsed = Number.parseInt(String(rawStep || '1'), 10);
    if (Number.isNaN(parsed) || parsed < 1) {
      return 0;
    }
    if (parsed > totalSteps) {
      return totalSteps - 1;
    }
    return parsed - 1;
  }

  // URL 쿼리 문자열에서 초기 읽기 모드와 1-based 단계 번호를 추출한다.
  function readReaderStateFromSearch(search, totalSteps) {
    const params = new URLSearchParams(search || '');
    const mode = normalizeMode(params.get(MODE_QUERY_KEY));
    const stepIndex = clampStepIndex(params.get(STEP_QUERY_KEY), totalSteps);
    return { mode: mode, stepIndex: stepIndex };
  }

  // 현재 경로와 해시를 유지한 채 mode·step 쿼리 파라미터를 갱신한 URL을 만든다.
  function buildReaderUrl(currentHref, mode, stepIndex) {
    const url = new URL(currentHref);
    const normalized = normalizeMode(mode);
    if (normalized === MODE_ALL) {
      url.searchParams.delete(MODE_QUERY_KEY);
      url.searchParams.delete(STEP_QUERY_KEY);
    } else {
      url.searchParams.set(MODE_QUERY_KEY, MODE_STEP);
      url.searchParams.set(STEP_QUERY_KEY, String((stepIndex || 0) + 1));
    }
    return url.pathname + url.search + url.hash;
  }

  // 단계별 읽기 상단 진행 문구("2 / 9 단계")를 생성한다.
  function formatStepProgress(stepIndex, totalSteps) {
    return (stepIndex + 1) + ' / ' + totalSteps + ' 단계';
  }

  // 뷰포트 기준 각 헤딩의 top 좌표를 받아 현재 읽고 있는 헤딩 항목을 판별한다.
  function findActiveHeading(headings, thresholdPx, isAtBottom) {
    if (!headings || headings.length === 0) {
      return null;
    }
    if (isAtBottom) {
      return headings[headings.length - 1];
    }
    const threshold = typeof thresholdPx === 'number' ? thresholdPx : 140;
    let active = headings[0];
    for (let i = 0; i < headings.length; i += 1) {
      if (headings[i].top <= threshold) {
        active = headings[i];
      } else {
        break;
      }
    }
    return active;
  }

  // 본문 <main>의 H2 절("목차" 제외)을 기준으로 섹션 래퍼를 구성한다.
  function groupH2Sections(mainEl, doc) {
    const children = Array.prototype.slice.call(mainEl.children || []);
    const sections = [];
    let current = null;
    let expectTocList = false;

    children.forEach(function (node) {
      // 하단 이전/다음 내비게이션, 시리즈 내비게이션, 관련 문서 추천 섹션은 본문 단계 섹션에 묶이지 않도록 제외한다.
      if (
        node.getAttribute &&
        (node.getAttribute('data-step-footer') !== null ||
          node.getAttribute('data-series-nav') !== null ||
          node.getAttribute('data-related-posts') !== null)
      ) {
        return;
      }

      const tag = (node.tagName || '').toUpperCase();
      const text = (node.textContent || '').trim();
      const isTocHeading = tag === 'H2' && text === '목차';

      // "목차" 헤딩과 바로 뒤의 kramdown 목차 리스트를 인라인 목차로 표시해 와이드·단계별 화면에서 숨길 수 있게 한다.
      if (isTocHeading) {
        node.setAttribute('data-inline-toc', '');
        expectTocList = true;
        current = null;
        return;
      }
      if (expectTocList && (tag === 'UL' || tag === 'OL')) {
        node.setAttribute('data-inline-toc', '');
        expectTocList = false;
        return;
      }
      expectTocList = false;

      if (tag === 'H2') {
        const wrapper = doc.createElement('section');
        wrapper.className = 'post-step-section';
        wrapper.setAttribute('data-step-section', String(sections.length));
        mainEl.insertBefore(wrapper, node);
        wrapper.appendChild(node);
        current = {
          index: sections.length,
          id: node.id || ('step-' + (sections.length + 1)),
          title: text,
          heading: node,
          wrapper: wrapper,
          subHeadings: []
        };
        if (!node.id) {
          node.id = current.id;
        }
        sections.push(current);
        return;
      }

      // H2 이전의 도입부 요소(H1, 목차 등)는 그대로 두고, H2 이후 요소만 해당 섹션으로 묶는다.
      if (current) {
        if (tag === 'H3') {
          const subId = node.id || (current.id + '-sub-' + (current.subHeadings.length + 1));
          if (!node.id) {
            node.id = subId;
          }
          current.subHeadings.push({
            id: subId,
            title: text,
            heading: node
          });
        }
        current.wrapper.appendChild(node);
      }
    });

    return sections;
  }

  // 브라우저의 hidden="until-found" 지원 여부를 판별해 숨김 속성을 적용한다.
  function setSectionHidden(wrapper, shouldHide, supportsUntilFound) {
    if (!shouldHide) {
      wrapper.removeAttribute('hidden');
      return;
    }
    if (supportsUntilFound) {
      wrapper.setAttribute('hidden', 'until-found');
    } else {
      wrapper.setAttribute('hidden', '');
    }
  }

  // 상세 포스트 페이지에 와이드 Sticky 목차와 전체/단계별 읽기 토글을 초기화한다.
  function initPostReader(options) {
    const doc = (options && options.document) || document;
    const win = (options && options.window) || window;

    const mainEl = doc.querySelector('[data-post-main]');
    const modeToggle = doc.querySelector('[data-reader-mode-toggle]');
    if (!mainEl || !modeToggle) {
      return null;
    }

    // 본문의 H2 절을 섹션 단위로 묶고, 2개 미만이면 단계별 기능을 비활성화한다.
    const sections = groupH2Sections(mainEl, doc);
    if (sections.length < 2) {
      modeToggle.hidden = true;
      return null;
    }

    const supportsUntilFound = Boolean(
      options && typeof options.supportsUntilFound === 'boolean'
        ? options.supportsUntilFound
        : (typeof HTMLElement !== 'undefined' && 'onbeforematch' in HTMLElement.prototype)
    );

    const modeButtons = Array.prototype.slice.call(
      modeToggle.querySelectorAll('[data-reader-mode]')
    );
    const stepperBar = doc.querySelector('[data-step-bar]');
    const stepListEl = doc.querySelector('[data-step-list]');
    const stepProgressEl = doc.querySelector('[data-step-progress]');
    const stepProgressFillEl = doc.querySelector('[data-step-progress-fill]');
    const stepFooter = doc.querySelector('[data-step-footer]');
    const prevBtn = doc.querySelector('[data-step-prev]');
    const nextBtn = doc.querySelector('[data-step-next]');
    const tocListEl = doc.querySelector('[data-side-toc-list]');

    // 단계 칩 버튼과 우측 Sticky 목차 링크(대단원 H2 + 소단원 H3)를 동적으로 생성한다.
    const stepChips = [];
    const tocLinks = [];
    const tocEntries = [];
    sections.forEach(function (sec) {
      if (stepListEl) {
        const li = doc.createElement('li');
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'step-chip';
        btn.setAttribute('data-step-target', String(sec.index));
        btn.textContent = sec.title;
        li.appendChild(btn);
        stepListEl.appendChild(li);
        stepChips.push(btn);
      }

      if (tocListEl) {
        const li = doc.createElement('li');
        li.className = 'side-toc-group';

        const link = doc.createElement('a');
        link.className = 'side-toc-link side-toc-h2';
        link.setAttribute('href', '#' + sec.id);
        link.setAttribute('data-toc-step', String(sec.index));
        link.textContent = sec.title;
        li.appendChild(link);
        tocLinks.push(link);
        tocEntries.push({
          id: sec.id,
          stepIndex: sec.index,
          isSub: false,
          heading: sec.heading,
          link: link,
          parentLink: link
        });

        // 대단원(H2) 아래에 속한 소단원(H3)을 계층형 하위 목록으로 렌더링한다.
        if (sec.subHeadings.length > 0) {
          const subList = doc.createElement('ul');
          subList.className = 'side-toc-sublist';
          subList.setAttribute('role', 'list');

          sec.subHeadings.forEach(function (sub) {
            const subLi = doc.createElement('li');
            const subLink = doc.createElement('a');
            subLink.className = 'side-toc-link side-toc-h3';
            subLink.setAttribute('href', '#' + sub.id);
            subLink.setAttribute('data-toc-step', String(sec.index));
            subLink.setAttribute('data-toc-sub-id', sub.id);
            subLink.textContent = sub.title;
            subLi.appendChild(subLink);
            subList.appendChild(subLi);
            tocEntries.push({
              id: sub.id,
              stepIndex: sec.index,
              isSub: true,
              heading: sub.heading,
              link: subLink,
              parentLink: link
            });
          });

          li.appendChild(subList);
        }

        tocListEl.appendChild(li);
      }
    });

    let currentMode = MODE_ALL;
    let currentStep = 0;
    let activeTocId = sections[0].id;

    // 우측 Sticky 목차의 현재 활성 항목(H2 또는 H3)과 소속 대단원 하이라이트를 동기화한다.
    function syncSideTocHighlight(targetId) {
      activeTocId = targetId;
      let activeEntry = null;
      tocEntries.forEach(function (entry) {
        if (entry.id === targetId) {
          activeEntry = entry;
        }
      });

      tocEntries.forEach(function (entry) {
        const isCurrent = Boolean(activeEntry && entry.id === activeEntry.id);
        const isParent = Boolean(
          activeEntry && activeEntry.isSub && !entry.isSub && entry.link === activeEntry.parentLink
        );
        entry.link.classList.toggle('is-current', isCurrent);
        entry.link.classList.toggle('is-current-parent', isParent);
        if (isCurrent) {
          entry.link.setAttribute('aria-current', 'location');
        } else {
          entry.link.removeAttribute('aria-current');
        }
      });
    }

    // 전체 보기 스크롤 위치를 읽어 현재 화면에 해당하는 대단원/소단원으로 목차를 갱신한다.
    function updateScrollSpy() {
      if (currentMode !== MODE_ALL || tocEntries.length === 0) {
        return;
      }
      const measured = [];
      tocEntries.forEach(function (entry) {
        if (entry.heading && typeof entry.heading.getBoundingClientRect === 'function') {
          measured.push({
            id: entry.id,
            stepIndex: entry.stepIndex,
            top: entry.heading.getBoundingClientRect().top
          });
        }
      });
      if (measured.length === 0) {
        return;
      }

      const docEl = doc.documentElement;
      const isAtBottom = Boolean(
        win &&
        docEl &&
        typeof win.scrollY === 'number' &&
        typeof win.innerHeight === 'number' &&
        typeof docEl.scrollHeight === 'number' &&
        docEl.scrollHeight > win.innerHeight &&
        win.scrollY + win.innerHeight >= docEl.scrollHeight - 24
      );
      const active = findActiveHeading(measured, 140, isAtBottom);
      if (active) {
        currentStep = active.stepIndex;
        syncSideTocHighlight(active.id);
      }
    }

    // 현재 모드와 단계에 맞춰 섹션 표시, 버튼 상태, 진행 문구, URL을 동기화한다.
    function render(syncUrl) {
      const isStepMode = currentMode === MODE_STEP;
      if (mainEl.classList && typeof mainEl.classList.toggle === 'function') {
        mainEl.classList.toggle('is-step-mode', isStepMode);
      }

      // 섹션 가시성 갱신 (단계별 모드에서는 현재 단계 외 섹션을 hidden="until-found"로 숨김)
      sections.forEach(function (sec) {
        const shouldHide = isStepMode && sec.index !== currentStep;
        setSectionHidden(sec.wrapper, shouldHide, supportsUntilFound);
      });

      // 모드 토글 버튼 aria-pressed 및 활성 스타일 동기화
      modeButtons.forEach(function (btn) {
        const btnMode = normalizeMode(btn.getAttribute('data-reader-mode'));
        const active = btnMode === currentMode;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });

      // 단계 바·하단 이전/다음 내비게이션 표시 전환
      if (stepperBar) {
        stepperBar.hidden = !isStepMode;
      }
      if (stepFooter) {
        stepFooter.hidden = !isStepMode;
      }
      if (stepProgressEl) {
        stepProgressEl.textContent = formatStepProgress(currentStep, sections.length);
      }
      if (stepProgressFillEl && stepProgressFillEl.style) {
        const percent = Math.round(((currentStep + 1) / sections.length) * 100);
        stepProgressFillEl.style.width = percent + '%';
      }
      if (prevBtn) {
        prevBtn.disabled = currentStep <= 0;
      }
      if (nextBtn) {
        nextBtn.disabled = currentStep >= sections.length - 1;
      }

      // 단계 칩과 Sticky 목차의 현재 위치 하이라이트 동기화
      stepChips.forEach(function (chip, idx) {
        const active = idx === currentStep;
        chip.classList.toggle('is-active', active);
        chip.setAttribute('aria-current', active ? 'step' : 'false');
      });
      syncSideTocHighlight(sections[currentStep].id);

      // URL 쿼리 동기화
      if (syncUrl && win && win.history && typeof win.history.replaceState === 'function') {
        const nextUrl = buildReaderUrl(win.location.href, currentMode, currentStep);
        win.history.replaceState({ mode: currentMode, step: currentStep + 1 }, '', nextUrl);
      }
    }

    // 특정 단계로 이동하고 필요 시 본문 상단으로 부드럽게 스크롤한다.
    function goToStep(nextIndex, syncUrl) {
      if (nextIndex < 0 || nextIndex >= sections.length) {
        return;
      }
      currentStep = nextIndex;
      render(syncUrl);
      if (win && typeof win.scrollTo === 'function' && currentMode === MODE_STEP) {
        win.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }

    // 모드 전환 버튼 클릭 이벤트 연결
    modeToggle.addEventListener('click', function (event) {
      const btn = event.target.closest('[data-reader-mode]');
      if (!btn) {
        return;
      }
      const nextMode = normalizeMode(btn.getAttribute('data-reader-mode'));
      if (nextMode === currentMode) {
        return;
      }
      currentMode = nextMode;
      render(true);
    });

    // 상단 단계 칩 클릭 이벤트 연결
    if (stepListEl) {
      stepListEl.addEventListener('click', function (event) {
        const chip = event.target.closest('[data-step-target]');
        if (!chip) {
          return;
        }
        const targetIdx = Number.parseInt(chip.getAttribute('data-step-target'), 10);
        if (!Number.isNaN(targetIdx)) {
          goToStep(targetIdx, true);
        }
      });
    }

    // 하단 이전/다음 버튼 클릭 이벤트 연결
    if (prevBtn) {
      prevBtn.addEventListener('click', function () {
        goToStep(currentStep - 1, true);
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        goToStep(currentStep + 1, true);
      });
    }

    // 우측 Sticky 목차 클릭 시 단계별 모드에서는 해당 단계로 즉시 전환한다.
    if (tocListEl) {
      tocListEl.addEventListener('click', function (event) {
        const link = event.target.closest('[data-toc-step]');
        if (!link) {
          return;
        }
        const idx = Number.parseInt(link.getAttribute('data-toc-step'), 10);
        if (Number.isNaN(idx)) {
          return;
        }
        if (currentMode === MODE_STEP) {
          if (typeof event.preventDefault === 'function') {
            event.preventDefault();
          }
          const subId = link.getAttribute('data-toc-sub-id');
          if (subId) {
            currentStep = idx;
            render(true);
            syncSideTocHighlight(subId);
            const targetHeading = doc.getElementById ? doc.getElementById(subId) : null;
            if (targetHeading && typeof targetHeading.scrollIntoView === 'function') {
              targetHeading.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          } else {
            goToStep(idx, true);
          }
        } else {
          const subId = link.getAttribute('data-toc-sub-id');
          currentStep = idx;
          syncSideTocHighlight(subId || sections[idx].id);
        }
      });
    }

    // 브라우저 "페이지 내 찾기(Ctrl+F)"가 숨겨진 섹션과 일치하면 해당 단계로 자동 전환한다.
    mainEl.addEventListener('beforematch', function (event) {
      const targetSection = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-step-section]')
        : null;
      if (!targetSection) {
        return;
      }
      const idx = Number.parseInt(targetSection.getAttribute('data-step-section'), 10);
      if (!Number.isNaN(idx) && currentMode === MODE_STEP) {
        currentStep = idx;
        render(true);
      }
    });

    // 전체 보기 스크롤 시 우측 Sticky 목차가 현재 섹션을 따라오도록 ScrollSpy를 연결한다.
    if (win && typeof win.addEventListener === 'function') {
      let ticking = false;
      const onScroll = function () {
        if (ticking) {
          return;
        }
        ticking = true;
        const schedule = typeof win.requestAnimationFrame === 'function'
          ? win.requestAnimationFrame
          : function (fn) { fn(); };
        schedule(function () {
          ticking = false;
          updateScrollSpy();
        });
      };
      win.addEventListener('scroll', onScroll, { passive: true });
      win.addEventListener('resize', onScroll, { passive: true });
    }

    // URL 쿼리에서 초기 상태를 복원해 최초 렌더링한다.
    const initial = readReaderStateFromSearch(
      win && win.location ? win.location.search : '',
      sections.length
    );
    currentMode = initial.mode;
    currentStep = initial.stepIndex;
    render(false);
    updateScrollSpy();

    return {
      getMode: function () { return currentMode; },
      getStepIndex: function () { return currentStep; },
      getActiveTocId: function () { return activeTocId; },
      getTotalSteps: function () { return sections.length; },
      setMode: function (mode) {
        currentMode = normalizeMode(mode);
        render(true);
        updateScrollSpy();
      },
      goToStep: function (idx) { goToStep(idx, true); },
      updateScrollSpy: updateScrollSpy
    };
  }

  // 브라우저 환경에서는 DOM 준비 완료 시 자동으로 리더 컨트롤러를 초기화한다.
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        initPostReader();
      });
    } else {
      initPostReader();
    }
  }

  return {
    MODE_ALL: MODE_ALL,
    MODE_STEP: MODE_STEP,
    normalizeMode: normalizeMode,
    clampStepIndex: clampStepIndex,
    readReaderStateFromSearch: readReaderStateFromSearch,
    buildReaderUrl: buildReaderUrl,
    formatStepProgress: formatStepProgress,
    findActiveHeading: findActiveHeading,
    initPostReader: initPostReader
  };
}));
