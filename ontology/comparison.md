---
title: "온톨로지 서비스 비교: Databricks 유니티 온톨로지 vs NVIDIA 오토 온톨로지"
description: Databricks Unity Ontology와 NVIDIA Auto Ontology의 아키텍처, 장단점, 도입 기준을 비교합니다.
updated: "2026-12-27 23:25"
tags:
  - 온톨로지
series_order: 2
---

# 온톨로지 서비스 비교: Databricks 유니티 온톨로지 vs NVIDIA 오토 온톨로지

## 목차
{: .no_toc }

* 목차
{:toc}

## 1. 온톨로지 서비스 비교 개요

> 온톨로지의 기본 개념, 핵심 구성 요소, 컨텍스트 레이어 역할은 [온톨로지 기초 정리](basics.md)에서 먼저 다루었습니다.

온톨로지를 실무에 도입하려 할 때 접근 방식은 크게 두 갈래로 나뉩니다. 하나는 기존 데이터 카탈로그와 보안 거버넌스 위에 온톨로지를 네이티브 통합하는 **전사 플랫폼형**, 다른 하나는 기존 관계형 DB·DW에서 메타데이터를 자동 추출해 빠르게 붙이는 **경량·포터블 프레임워크형**입니다.

이 글에서는 각 진영을 대표하는 **Databricks 유니티 온톨로지(Unity Ontology)**와 **NVIDIA 오토 온톨로지(Auto Ontology)**의 아키텍처, 장단점, 도입 기준을 비교합니다.

![온톨로지 서비스 2축 포지셔닝 맵](img/ontology-positioning-map.svg)

---

## 2. Databricks 유니티 온톨로지 (Unity Ontology)

**Databricks 유니티 온톨로지**는 기존 Genie Ontology를 전사 규모로 확장해 **Unity Catalog**에 네이티브 통합한 컨텍스트 레이어입니다. 핵심 구현은 오픈소스인 **Unity Catalog OSS**에도 공개되어 있습니다.

![Databricks Unity Ontology 아키텍처](img/unity-ontology-arch.svg)

### 핵심 구조

- **Modeled + Learned Knowledge**: 도메인 전문가가 직접 정의한 지식(`Domains`, `Pages`, YAML 기반 **Metric Views**)과 시스템이 쿼리·문서에서 자동 추출한 지식 조각을 함께 관리합니다.
- **OntoRank**: 자동 학습 지식과 사람 인증 지식이 충돌할 때 신뢰도와 권위를 평가해 **인증된 정의를 우선 적용**합니다.
- **Ontology Manager**: 도메인 단위로 지식을 검토·승인하고, 컨텍스트가 빈약한 영역을 건강도(Health Metrics)로 진단하는 제어 플레인입니다.
- **권한 상속 + MCP**: MCP(Model Context Protocol, 에이전트-도구 연동 표준)와 API로 Genie뿐 아니라 외부 에이전트(Claude, ChatGPT, 사내 봇)에 컨텍스트를 노출합니다. 이때 **Unity Catalog의 테이블·행/열 권한이 그대로 적용**되어 권한 밖 정보는 응답에서 자동 차단됩니다.

### 장단점

- **장점**: 데이터 카탈로그, 행/열 보안, 지표 정의(Metric Views), 에이전트 컨텍스트가 한 플랫폼에서 일관되게 관리됩니다.
- **한계**: Unity Catalog 생태계 중심이라 Databricks를 주 플랫폼으로 쓰지 않는 조직은 도입 부담이 큽니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Metric Views</strong>: Databricks에서 지표 계산식·차원·집계 규칙을 YAML 기반으로 선언해 관리하는 시맨틱 뷰</li>
  <li><strong>OntoRank</strong>: 자동 추출 지식과 사람 인증 지식이 충돌할 때 신뢰도와 권위를 평가해 인증 정의를 우선 적용하는 정렬 로직</li>
  <li><strong>제어 플레인 (Control Plane)</strong>: 데이터 처리 자체보다 검토·승인·권한·건강도 진단 같은 운영 정책을 총괄하는 관리 계층</li>
  <li><strong>MCP (Model Context Protocol)</strong>: 에이전트가 외부 도구·온톨로지 서버를 일관된 규격으로 조회·호출하도록 표준화한 프로토콜</li>
</ul>
</details>

---

## 3. NVIDIA 오토 온톨로지 (NVIDIA Auto Ontology)

**NVIDIA 오토 온톨로지**는 NVIDIA **Agent Knowledge Foundation**의 오픈소스(Apache 2.0) Python 프레임워크입니다. 기존 관계형 DB·DW의 메타데이터에서 **온톨로지 초안을 빠르게 자동 생성(Auto)**하고 Text-to-SQL 정확도를 높이는 데 집중합니다.

![NVIDIA Auto Ontology 파이프라인](img/nvidia-auto-ontology-arch.svg)

### 핵심 구조

- **수집 · 자동 컴파일 (`FastAPI` + LLM)**: DB 스키마, 컬럼 타입, 샘플 값, 쿼리 로그를 분석해 비즈니스 용어·SQL 속성·관계 초안을 자동 생성합니다.
- **시맨틱 그래프 저장소 (`PostgreSQL 17` + `pgvector`)**: PostgreSQL용 벡터 검색 확장(`pgvector`)을 활용해 컴파일된 용어·속성·관계 맵을 저장하고, 의미 검색과 구조 조회를 함께 처리합니다.
- **검증 UI (`Next.js`) & 포터블 포맷 (`Apache Ossie YAML`)**: 전문가가 웹 대시보드에서 초안을 검토·인증(Certify)하고, 정의를 YAML로 자유롭게 내보내거나 가져올 수 있습니다.
- **MCP 서버 & ReAct 실행**: OAuth 보안이 적용된 **9개 도구 MCP 서버**(`search_terms`, `get_term_sql_attributes`, `describe_table`, `ask_question` 등)와 CLI(`uvx`)를 제공합니다. 경량 ReAct 루프로 자연어를 검증된 SQL로 매핑합니다.

MCP 클라이언트(Cursor, Claude Desktop 등)에서는 아래 설정만으로 바로 연결할 수 있습니다.

```json
{
  "mcpServers": {
    "auto-ontology": {
      "url": "http://localhost:3003/mcp"
    }
  }
}
```

### 장단점

- **장점**: 특정 데이터 플랫폼 종속 없이 기존 DB만으로 빠르게 PoC와 실무 적용을 시작할 수 있습니다. Agent Knowledge Foundation의 다른 모듈(Nemotron Retriever, NVIDIA Kumo, cuDF)과도 선택적으로 조합 가능합니다.
- **한계**: 전사 데이터 카탈로그나 세밀한 행/열 보안 거버넌스 플레인까지 내장하지는 않으므로, 권한 통제는 연결 DB나 별도 게이트웨이와 함께 설계해야 합니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Text-to-SQL</strong>: 사용자의 자연어 질문을 DB에서 실행 가능한 SQL 쿼리로 변환하는 기술</li>
  <li><strong>pgvector</strong>: PostgreSQL에서 임베딩 벡터 저장과 유사도 검색을 수행할 수 있게 해주는 오픈소스 확장 모듈</li>
  <li><strong>Apache Ossie YAML</strong>: NVIDIA Auto Ontology가 온톨로지 정의를 외부 도구와 주고받을 때 사용하는 포터블 YAML 포맷</li>
  <li><strong>OAuth</strong>: 비밀번호를 직접 공유하지 않고 토큰으로 접근 권한을 위임·검증하는 표준 인증 프로토콜</li>
</ul>
</details>

---

## 4. 유니티 온톨로지 vs 엔비디아 오토 온톨로지

![유니티 온톨로지 vs 엔비디아 오토 온톨로지 구조 비교](img/ontology-comparison.svg)

| 항목 | Databricks Unity Ontology | NVIDIA Auto Ontology |
|---|---|---|
| **포지셔닝** | 거버넌스 통합 전사 컨텍스트 플랫폼 | DB 기반 자동 생성·포터블 프레임워크 |
| **핵심 강점** | 권한 일관성 · 전사 단일 진실 공급원 | 빠른 초안 생성 · Text-to-SQL 정확도 · 이식성 |
| **지식 구축** | Modeled(Metric Views) + Learned → OntoRank | 스키마·로그 자동 컴파일 → 전문가 인증 |
| **기술 스택** | Unity Catalog (OSS 포함) | FastAPI · PostgreSQL(`pgvector`) · Next.js (Apache 2.0) |
| **보안 · 권한** | Unity Catalog 행/열 권한 자동 상속 | MCP OAuth + 연결 DB/외부 권한 계층 연계 |
| **이식성** | MCP · API로 외부 에이전트 연동 | Apache Ossie YAML + 9개 MCP 도구 · CLI |

### 핵심 차이 한 줄 요약

- **유니티 온톨로지**는 **통제 플레인(Control Plane)**에서 출발해 "누가 어떤 정의와 데이터에 접근할 수 있는가"를 플랫폼 차원에서 강제합니다.
- **엔비디아 오토 온톨로지**는 **부트스트래핑과 이식성**에서 출발해 "기존 DB에서 얼마나 빨리 온톨로지를 뽑아 어떤 에이전트에나 붙일 수 있는가"를 해결합니다.

둘은 상호 보완적으로도 쓸 수 있습니다. 흩어진 레거시 DB의 의미 초안을 Auto Ontology로 빠르게 추출·정제한 뒤, 전사 표준 지표와 엄격한 권한 통제가 필요한 핵심 영역은 카탈로그 기반 온톨로지로 승격해 운영하는 식입니다.

---

## 5. 도입 기준과 실무 체크포인트

![온톨로지 서비스 도입 선택 흐름도](img/ontology-decision-flow.svg)

### 선택 기준

- **유니티 온톨로지**: Databricks/Unity Catalog가 이미 중심이고, 행/열 보안·감사 추적·BI 지표(Metric Views)를 에이전트 컨텍스트와 하나로 묶어야 할 때 적합합니다.
- **엔비디아 오토 온톨로지**: 멀티 DB·온프레미스 환경에서 벤더 종속 없이 빠르게 Text-to-SQL PoC를 시작하거나, 사내 에이전트 하네스에 가벼운 오픈소스 MCP 서버를 붙이고 싶을 때 적합합니다.

### 실무 체크포인트

- **작은 도메인부터 시작**: 전사 테이블을 한 번에 올리지 말고 매출·고객처럼 질문이 잦은 1~2개 도메인부터 시작합니다.
- **인증 책임자 지정**: 자동 추출 초안은 출발점일 뿐입니다. 핵심 지표마다 최종 승인자(도메인 오너)를 두어야 신뢰가 유지됩니다.
- **권한 경계 점검**: 에이전트 컨텍스트와 SQL 실행 결과가 사용자 본인의 데이터 권한을 넘지 않는지 확인합니다.
- **회귀 평가(Evals) 유지**: 대표 질문과 정답 SQL·수치를 모아두고, 정의나 모델이 바뀔 때마다 정확도와 토큰 비용을 검증합니다.

---

## 6. 마무리

AI 에이전트 시대의 온톨로지 서비스 선택은 결국 조직의 데이터 거버넌스 성숙도와 출발점에 달려 있습니다.

- 전사 거버넌스와 플랫폼 통합이 우선이라면 **Databricks 유니티 온톨로지**
- 기존 DB에서의 빠른 자동 구축과 벤더 중립 이식성이 우선이라면 **NVIDIA 오토 온톨로지**

도구보다 중요한 것은 **자동 추출 → 전문가 인증 → MCP 제공 → 회귀 평가**로 이어지는 운영 루프입니다. 가장 자주 묻는 핵심 지표 몇 개부터 온톨로지로 고정해 보며 점진적으로 넓히는 편이 안전합니다.
