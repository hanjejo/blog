# Blog 작성 및 운영 규칙

이 저장소의 모든 기술 문서(`*/*.md`) 작성·개편·분리 작업은 아래 패턴을 기본으로 따른다.

## 1. 작성 절차
- 새 문서를 쓰거나 기존 문서를 분리·개편할 때는 **본문 작성 전에 소주제(목차) 목록을 먼저 제안**해 점검받는다.
- 주제가 커서 기초와 심화(응용·서비스 비교)로 나뉠 때는 `basics.md` + `applied.md` 또는 `comparison.md`로 분리하고, `_config.yml` `defaults`(`series`)·`_data/series.yml`·Front Matter `series_order`로 묶어 `_includes/series-nav.html`이 상·하단 탐색을 자동 렌더링하게 한다(본문 상단 수동 시리즈 안내문 중복 작성 금지).

## 2. 기초 문서 기본 흐름 (Zoom-out → Zoom-in → Zoom-out)
각 편은 그 문서 한 편만 열어도 큰 그림이 머릿속에 그려지도록 **초반 전체 지도 → 중간 원리·부품 확대 → 후반 진단·선택 마무리** 골격을 따른다.
1. **개념 · 배경 (Zoom-out)**: 정의, 왜 필요한지, 전체 지도(글의 흐름 프레임)와 유사 개념과의 포함·경계 관계
2. **구조 · 표현 (Zoom-in)**: 핵심 구성 요소, 표현 방식·표준, 짧은 구체 예시
3. **동작 원리 (Zoom-in)**: 단계별 동작 흐름과 인접 기술과의 역할 분담
4. **구축 · 운영 · 실패 지점 (Zoom-out)**: 구축/운영 라이프사이클, 실무 실패 패턴 vs 대응 원칙 진단표 또는 선택 흐름도
5. **마무리**: 핵심 요약 및 다음 심화·비교 문서 링크

## 3. 문서 양식
- 상단 YAML Front Matter에 `title`, `description`, `updated`(`"YYYY-MM-DD HH:MM"`), `tags`를 반드시 포함한다. 문서를 수정할 때도 `updated` 시각을 함께 갱신한다.
- 하단 관련 글 추천은 본문에 `> **함께 읽으면 좋은 글**`을 수동 하드코딩하지 않고, Front Matter `related:`(예: `testing/practical.html`)로 지정해 `related-posts.js`가 최신 제목으로 자동 렌더링하게 한다.
- 본문 첫 줄에 H1(`# 제목`) 1개, 바로 아래에 kramdown 자동 목차(`## 목차` / `{: .no_toc }` / `* 목차` / `{:toc}`)를 둔다.
- H2는 `1. ...`, `2. ...` 순차 번호를 붙이고 헤딩 계층을 건너뛰지 않는다.
- 표 앞에는 빈 줄을 두고 컬럼 수를 맞춘다.
- 예시 코드는 설정(`yaml`/`json`)·프롬프트·실행 로그처럼 언어 중립 포맷이 필요한 경우를 제외하면 **TypeScript(` ```typescript `)**로 작성한다.

## 4. 시각화 (SVG) 및 용어 정리
- **개념 이해 중심 시각화**: 절 개수 채우기용 텍스트 요약 박스보다, **포함 관계·상속(is-a)·카디널리티(1:N)·추론 예시·데이터/오류 피드백 흐름·Before/After 대조**처럼 글만으로 머릿속에 잘 그려지지 않는 핵심 원리를 주제 디렉토리 아래 `img/*.svg`로 시각화한다.
  - 기존 GitHub Primer 톤(`viewBox="0 0 860 ..."`, `width="760"`, `role="img"`, `aria-label`, `@media (prefers-color-scheme: dark)` 라이트/다크 대응)을 유지한다.
- **절별 용어 정리**: 전문 용어가 등장하는 주요 절 하단에 아래 양식으로 짧게 정리한다.
  ```html
  <details>
  <summary>이 절의 주요 용어</summary>
  <ul>
    <li><strong>용어 (English)</strong>: 한 줄 설명</li>
  </ul>
  </details>
  ```

## 5. 동기화 및 검증
- 문서를 추가·분리·삭제하면 아래 파일을 함께 갱신한다.
  - `README.md`: 주제별 목차 링크
  - 타 문서 내 상대 링크 (깨진 링크 방지)
  - `tests/tag-filter.test.js`: Front Matter 검증 대상 포스트 목록
- 작업 완료 전 반드시 아래 명령을 실행해 통과를 확인한다.
  - `python3 scripts/lint_markdown.py`
  - `node --test tests/tag-filter.test.js`
