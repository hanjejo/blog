---
title: "추적성 스택 비교와 도입 기준: Grafana LGTM vs ClickHouse(SigNoz) vs ELK+Jaeger vs 상용 SaaS"
description: OpenTelemetry 표준화 이후 저장소 아키텍처에 따라 갈리는 Grafana LGTM, ClickHouse 통합 스택(SigNoz·ClickStack), ELK+Jaeger, 상용 SaaS의 구조·비용·운영 트레이드오프와 도입 기준을 비교합니다.
updated: "2026-12-29 08:55"
tags:
  - 관측성
  - 분산 추적
series_order: 2
---

# 추적성 스택 비교와 도입 기준: Grafana LGTM vs ClickHouse(SigNoz) vs ELK+Jaeger vs 상용 SaaS

## 목차
{: .no_toc }

* 목차
{:toc}

> 3대 시그널의 상관관계, W3C Trace Context, OpenTelemetry Collector와 샘플링 원리는 [관측성과 분산 추적 기초 정리](basics.md)에서 먼저 다루었습니다.

## 1. 추적성 스택 비교 개요: OpenTelemetry 이후, 무엇이 스택의 성격을 가르는가

**OpenTelemetry(OTLP)**가 수집 계층의 사실상 표준으로 자리 잡으면서, 추적성 스택의 성격과 실무 체감을 가르는 핵심 분기점은 **백엔드 저장소 아키텍처(인덱싱 전략 · 스토리지 매체 · 쿼리 엔진)**로 이동했습니다.

저장소 구조가 다르면 아래 세 가지 트레이드오프가 정면으로 갈립니다.

1. **고카디널리티(High Cardinality) 분석 속도**: `user_id`, `order_id`, `tenant_id`처럼 고유 값이 수백만 개인 속성으로 임의 필터링·`GROUP BY` 집계를 얼마나 빠르게 실행할 수 있는가
2. **장기 보관 스토리지 단가**: 테라바이트(TB) 단위로 쌓이는 로그·스팬을 30일~1년 이상 보관할 때 디스크·인덱스 오버헤드와 인프라 비용이 얼마나 커지는가
3. **인프라 운영 난이도**: 저장소 엔진을 몇 종류나 띄우고, 샤딩·레플리케이션·업그레이드·장애 복구를 어느 정도의 인력으로 감당해야 하는가

이 글에서는 현재 실무에서 가장 널리 검토되는 네 갈래 추적성 스택(**Grafana LGTM**, **ClickHouse 기반 통합 스택**, **ELK/OpenSearch + Jaeger 조합**, **상용 SaaS**)을 저장소 원리와 운영 관점에서 비교하고 도입 기준을 정리합니다.

![추적성 스택 2축 포지셔닝 맵](img/observability-stack-positioning.svg)

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>OTLP (OpenTelemetry Protocol)</strong>: OpenTelemetry가 정의한 Logs · Metrics · Traces 표준 전송 프로토콜(gRPC / HTTP)</li>
  <li><strong>고카디널리티 (High Cardinality)</strong>: <code>user_id</code>, <code>request_id</code>, <code>order_id</code>처럼 속성 값이 가질 수 있는 고유 경우의 수가 매우 많은 특성</li>
  <li><strong>인덱싱 오버헤드 (Indexing Overhead)</strong>: 검색 속도를 높이기 위해 원본 데이터 외에 추가로 생성·저장해야 하는 색인 용량과 쓰기 CPU/메모리 비용</li>
</ul>
</details>

---

## 2. Grafana LGTM 스택 (Loki · Grafana · Tempo · Mimir/Prometheus)

**Grafana LGTM**은 **Loki(로그) · Grafana(시각화) · Tempo(트레이스) · Mimir/Prometheus(메트릭)** 네 가지 오픈소스를 조합해 구성하는 스택입니다. 이 아키텍처를 관통하는 핵심 철학은 단순합니다.

> **"메타데이터만 최소한으로 인덱싱하고, 원본 데이터는 저렴한 Object Storage(S3 · GCS · MinIO)에 압축 블록으로 둔다."**

![Grafana LGTM 스택 아키텍처와 Object Storage 저장 흐름](img/lgtm-architecture.svg)

### 컴포넌트별 저장소 원리

- **Loki (Logs)**: Elasticsearch처럼 로그 본문 전체를 역인덱싱하지 않습니다. 대신 Prometheus와 동일한 저카디널리티 **라벨 세트**(`service`, `namespace`, `env` 등)만 경량 인덱싱하고, 로그 본문은 압축된 청크(Chunk)로 Object Storage에 저장합니다. 조회 시에는 라벨과 시간 범위로 후보 청크를 좁힌 뒤, 여러 쿼리 워커가 압축 블록을 병렬 스트리밍 스캔하는 **LogQL**로 본문을 필터링합니다.
- **Tempo (Traces)**: 분산 추적 백엔드에서 무거운 인덱스를 사실상 제거했습니다. 수집된 스팬을 Apache Parquet 기반 컬럼형 블록(**vParquet**)으로 압축해 Object Storage에 적재합니다. 덕분에 `trace_id`로 특정 트레이스를 바로 꺼내 보는 조회는 초저비용으로 동작하며, 속성 조건 탐색은 **TraceQL**이 Bloom Filter와 Zone Map(블록별 최솟값·최댓값 메타데이터)으로 불필요한 블록을 건너뛰며 병렬 스캔하는 방식으로 처리합니다.
- **Mimir / Prometheus (Metrics)**: 시계열 메트릭을 TSDB 블록으로 압축해 장기 보관하고, 지연 시간 히스토그램 버킷에 대표 `trace_id`를 붙여 두는 **Exemplar**를 함께 저장합니다.
- **Grafana (단일 UI)**: 세 데이터소스를 하나의 탐색 화면에 묶어, **Mimir 메트릭 급등 구간 → Exemplar 클릭 → Tempo 트레이스 워터폴 → Loki 동일 `trace_id` 로그**로 끊김 없이 점프하는 흐름을 제공합니다.

### 강점과 한계

- **강점**
  - **압도적인 대규모 장기 보관 비용 효율**: 비싼 로컬 NVMe나 거대한 역인덱스 클러스터 대신 S3/GCS 객체 스토리지를 주 저장소로 쓰므로, 일 수 TB 이상 트래픽이 쏟아지거나 규정상 장기 보관이 필요한 환경에서 단위 비용이 가장 낮습니다.
  - **Kubernetes · Prometheus 생태계 호환성**: 이미 Prometheus와 Grafana를 운영 중인 팀이라면 라벨 체계, PromQL 경험, 대시보드·알림 자산을 그대로 확장할 수 있습니다.
- **한계**
  - **분산 컴포넌트 운영 복잡도**: 대규모 환경에서 Loki, Tempo, Mimir는 각각 Ingester, Distributor, Querier, Compactor 같은 마이크로서비스로 나뉘어 동작합니다. 4종의 독립 분산 시스템을 각각 스케일링·업그레이드·튜닝해야 하므로 전담 플랫폼/SRE 인력 없이는 유지가 버겁습니다.
  - **광범위 기간의 고카디널리티 임의 탐색 한계**: 인덱싱되지 않은 고카디널리티 필드(`user_id` 등)를 며칠~몇 주 단위로 광범위하게 탐색하거나 복잡한 `GROUP BY` 집계를 돌리면, Object Storage에서 대량의 블록을 내려받아 스캔해야 하므로 지연 시간이 길어지고 쿼리 워커 리소스가 급증합니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Object Storage</strong>: AWS S3, GCS, MinIO처럼 파일(객체) 단위로 대용량 데이터를 저렴하고 내구성 높게 저장하는 클라우드 스토리지</li>
  <li><strong>vParquet</strong>: Grafana Tempo가 OpenTelemetry 스팬 데이터를 컬럼형 압축 블록으로 Object Storage에 저장하기 위해 사용하는 Parquet 기반 블록 포맷</li>
  <li><strong>Zone Map / Bloom Filter</strong>: 데이터 블록을 전부 열기 전에 특정 값의 존재 가능성을 빠르게 판별해 불필요한 블록 스캔을 건너뛰게 돕는 경량 메타데이터</li>
  <li><strong>Exemplar</strong>: 메트릭 시계열의 특정 데이터 포인트(예: P99 급등 지점)에 대표 <code>trace_id</code>를 연결해 메트릭에서 트레이스로 바로 이동하게 하는 참조 정보</li>
</ul>
</details>

---

## 3. ClickHouse 기반 통합 스택 (SigNoz · ClickStack/HyperDX)

**ClickHouse 기반 통합 스택**은 최근 오픈소스 관측성 영역에서 가장 빠르게 채택이 늘고 있는 아키텍처입니다. 핵심 철학은 LGTM과 정반대 방향에서 출발합니다.

> **"단일 컬럼형 OLAP 데이터베이스(ClickHouse) 하나에 Logs · Metrics · Traces를 모두 적재해, 빠른 고카디널리티 분석과 운영 단순성을 동시에 잡는다."**

![ClickHouse 기반 통합 관측성 스택 아키텍처](img/clickhouse-unified-arch.svg)

### 아키텍처 핵심 원리

- **컬럼 지향 저장과 고효율 압축**: ClickHouse의 `MergeTree` 계열 테이블은 행(Row)이 아니라 컬럼(Column) 단위로 데이터를 묶어 저장합니다. 비슷한 타입의 값이 연속 배치되므로 **ZSTD**, **Delta / DoubleDelta** 같은 코덱의 압축 효율이 매우 높습니다. 전문 역인덱스(Elasticsearch) 대비 디스크 점유율을 크게 줄이면서도, 쿼리에 필요한 컬럼만 읽어 디스크 I/O를 최소화합니다.
- **Sorting Key + Data Skipping Index 기반 고속 분석**: `(service_name, timestamp)` 같은 **Primary / Sorting Key**로 데이터를 물리 정렬하고, 그 위에 **Bloom Filter · MinMax · TokenBF(토큰 블룸 필터)** 같은 **Data Skipping Index**를 조합합니다. 덕분에 `user_id`, `order_id`, `http.status_code` 같은 고카디널리티 속성 필터링이나 구간별 P99 지연 시간 집계(`GROUP BY`)를 단일 SQL 엔진에서 밀리초~초 단위로 처리합니다.

예를 들어 특정 테넌트나 에러 상태 코드 구간에서 엔드포인트별 P99 응답 시간을 뽑는 분석 쿼리도 ClickHouse에서는 표준 SQL 한 번으로 바로 실행됩니다.

```sql
SELECT
  service_name,
  span_attributes['http.route'] AS route,
  count() AS req_count,
  quantile(0.99)(duration_ns / 1e6) AS p99_ms
FROM otel_traces
WHERE timestamp >= now() - INTERVAL 1 HOUR
  AND span_attributes['tenant.id'] = 'tenant-42'
  AND status_code = 'STATUS_CODE_ERROR'
GROUP BY service_name, route
ORDER BY p99_ms DESC
LIMIT 20;
```

### 대표 오픈소스 구성

- **SigNoz**: OpenTelemetry 네이티브로 설계된 대표 올인원 오픈소스 APM·관측성 플랫폼입니다. ClickHouse 단일 저장소 위에 서비스 맵, P50/P95/P99 지연 대시보드, 트레이스 워터폴, 로그 탐색기, 알림을 통합 제공해 상용 APM(Datadog)에서 전환할 때의 진입 장벽이 낮습니다.
- **ClickStack (ClickHouse + HyperDX + OTel Collector)**: ClickHouse 진영에서 직접 밀고 있는 오픈소스 관측성 번들로, OTel Collector로 데이터를 적재하고 **HyperDX** UI를 통해 로그·트레이스·세션 리플레이 성격의 탐색을 SQL과 직관적인 쿼리 빌더로 결합합니다.

### 강점과 한계

- **강점**
  - **단일 저장소 기반의 낮은 운영 부담**: 로그·메트릭·트레이스 백엔드가 ClickHouse 하나로 통일되어 중소~중대형 팀도 구축·백업·모니터링·장애 대응 포인트를 한곳으로 집중할 수 있습니다.
  - **상용 APM에 가까운 통합 UX와 유연한 집계**: 별도 데이터소스 연결 작업 없이 Trace ↔ Log 필터링, 서비스 의존성 맵, 고카디널리티 애드혹 집계(SQL/빌더)를 즉시 사용할 수 있습니다.
- **한계**
  - **스토리지·메모리 사이징 중요성**: 빠른 OLAP 스캔을 내려면 Hot 데이터를 담을 로컬 NVMe/SSD IOPS와 넉넉한 RAM(집계 메모리·OS 페이지 캐시) 설계가 중요합니다.
  - **초대규모 확장 시 클러스터 운영 설계 필요**: 단일 노드·소규모 클러스터에서는 운영이 매우 편하지만, 데이터가 수십~수백 TB 이상으로 커지면 **ClickHouse Keeper** 기반 샤딩·레플리케이션 구성과 S3/GCS로 오래된 파티션을 자동 이관하는 **Tiered Storage(TTL Cold Tiering)** 설계가 반드시 따라와야 합니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>컬럼형 OLAP DB (Columnar OLAP Database)</strong>: 행 단위가 아니라 열 단위로 데이터를 저장해 대용량 집계·필터링·압축에 최적화된 분석용 데이터베이스</li>
  <li><strong>MergeTree</strong>: ClickHouse의 핵심 스토리지 엔진 계열로, Sorting Key 기준 정렬과 백그라운드 파트 병합(Merge), TTL 기반 스토리지 계층화를 지원</li>
  <li><strong>Data Skipping Index</strong>: Granule(데이터 묶음 단위)별 통계(MinMax, Bloom Filter, TokenBF 등)를 기록해 조건과 무관한 블록 읽기를 건너뛰게 하는 보조 인덱스</li>
  <li><strong>Tiered Storage (Cold Tiering)</strong>: 최근 Hot 데이터는 빠른 로컬 NVMe/SSD에 두고, 일정 기간(TTL)이 지난 파티션은 저렴한 S3/GCS로 자동 이동하는 저장 전략</li>
</ul>
</details>

---

## 4. 전통 오픈소스 조합(ELK/OpenSearch + Jaeger + Prometheus)과 상용 SaaS(Datadog 등)

### ELK / OpenSearch + Jaeger(v2) + Prometheus 조합

- **핵심 원리와 여전한 강점**: Elasticsearch / OpenSearch는 로그 텍스트를 토큰 단위로 분해해 **역인덱스(Inverted Index)**를 구축합니다. 정형화되지 않은 레거시 애플리케이션의 자유 텍스트 로그에 대해 형태소 분석, 부분 일치, 와일드카드·전문(Full-Text) 검색을 초고속으로 수행해야 하는 보안 감사(SIEM)나 운영 검색 환경에서는 여전히 대체하기 어려운 강점을 가집니다. 또한 **Jaeger v2**는 내부 수집·처리 엔진을 **OpenTelemetry Collector 프레임워크 위로 통합**해 OTLP 네이티브 파이프라인과 플러그인 확장성을 크게 개선했습니다.
- **실무 한계**:
  - **역인덱스로 인한 디스크·JVM 부담**: 원본 텍스트 외에 역인덱스와 doc values를 유지해야 하므로 원본 대비 디스크 점유율이 크게 불어나고, 노드 규모가 커질수록 JVM 힙 메모리 관리·GC 튜닝·샤드 리밸런싱 부담이 커집니다.
  - **파편화된 백엔드와 UI 연결 비용**: 로그(Elasticsearch/OpenSearch), 메트릭(Prometheus), 트레이스(Jaeger 백엔드)가 서로 다른 저장소에 흩어져 있어, 시그널 간 컨텍스트 점프(메트릭 → 트레이스 → 로그)와 통합 대시보드·권한 체계를 팀이 직접 엮어야 합니다.

### 상용 SaaS (Datadog · New Relic · Grafana Cloud 등)

- **강점**: 인프라 프로비저닝·업그레이드·샤딩·백업 공수가 사실상 **0**입니다. 계측만 붙이면 APM, 분산 추적, 로그 파이프라인, 브라우저 RUM, 데이터베이스 모니터링(DBM), 이상 탐지 알림까지 통합된 완성도 높은 UX를 당장 사용할 수 있습니다. 특히 **엔지니어 1명의 연봉(기회비용)이 월 관측성 스토리지 비용보다 훨씬 비싼 초기·성장기 제품 팀**에서는 가장 합리적인 투자입니다.
- **한계(과금 급증 함정)**: 상용 SaaS는 대부분 **호스트/컨테이너 수 + 로그 인제스천 및 인덱싱 GB + 스팬 볼륨 + 커스텀 메트릭 카디널리티**가 복합적으로 곱해지는 종량 과금 구조를 가집니다. 마이크로서비스와 트래픽이 늘고 개발자가 태그에 `user_id` 같은 고카디널리티 속성을 실수로 넣는 순간, 월 청구서가 예상을 크게 초과하며 급증하는 문제가 자주 발생합니다.

### 벤더 종속(Vendor Lock-in) 방지 실무 패턴: OTel SDK + Collector Gateway Dual-Export

초기에는 상용 SaaS로 빠르게 시작하더라도, 애플리케이션 코드를 특정 벤더의 독점 SDK·에이전트에 묶어 두면 나중에 비용 때문에 오픈소스 스택으로 옮길 때 전 서비스 코드를 고쳐야 합니다. 이를 막는 표준 실무 패턴은 두 가지입니다.

1. 애플리케이션은 처음부터 **OpenTelemetry SDK(OTLP)**로만 계측한다.
2. 클러스터 경계에 **OTel Collector Gateway**를 두고, 백엔드 전환 시 애플리케이션 재배포 없이 Collector 설정만으로 기존 SaaS와 신규 오픈소스(SigNoz/ClickHouse 또는 LGTM)에 동시에 데이터를 보내는 **Dual-Export(병렬 검증)**를 수행한다.

```yaml
# receivers · processors(memory_limiter, batch)는 기본 파이프라인과 동일
exporters:
  # 기존 상용 SaaS (OTLP 엔드포인트)
  otlphttp/saas:
    endpoint: https://otlp.vendor-saas.example
    headers:
      api-key: ${env:SAAS_API_KEY}

  # 병렬 검증 및 전환 대상 자체 스택 (예: SigNoz / Grafana Tempo)
  otlp/selfhosted:
    endpoint: clickhouse-otel-gateway.observability.svc:4317

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [memory_limiter, batch]
      exporters: [otlphttp/saas, otlp/selfhosted]
    logs:
      receivers: [otlp]
      processors: [memory_limiter, batch]
      exporters: [otlphttp/saas, otlp/selfhosted]
```

이 구조를 유지하면 대시보드·알림·쿼리 정합성을 새 스택에서 충분히 검증한 뒤 `exporters` 목록에서 SaaS 항목만 제거해 **애플리케이션 무중단으로 백엔드를 교체**할 수 있습니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>역인덱스 (Inverted Index)</strong>: 문서에서 추출한 단어(토큰)마다 해당 단어가 등장한 문서 ID 목록을 매핑해 전문 텍스트 검색을 빠르게 만드는 색인 구조</li>
  <li><strong>Jaeger v2</strong>: 분산 추적 시스템 Jaeger가 OpenTelemetry Collector 아키텍처를 기반으로 재설계되어 OTLP 파이프라인과 확장성을 통합한 차세대 버전</li>
  <li><strong>커스텀 메트릭 카디널리티 과금</strong>: 상용 SaaS에서 메트릭 이름과 태그(라벨) 값 조합의 고유 개수에 비례해 과금되는 방식. 고카디널리티 태그 추가 시 비용이 급증함</li>
  <li><strong>Dual-Export</strong>: OTel Collector 파이프라인이 동일한 텔레메트리를 기존 백엔드와 신규 백엔드에 동시 전송해 무중단으로 전환을 검증하는 운영 패턴</li>
</ul>
</details>

---

## 5. 스택 비교 매트릭스와 상황별 도입 의사결정 흐름도

### 4대 추적성 스택 종합 비교표

| 비교 항목 | Grafana LGTM | ClickHouse 통합 (SigNoz · ClickStack) | ELK / OpenSearch + Jaeger | 상용 SaaS (Datadog · Grafana Cloud 등) |
|---|---|---|---|---|
| **저장 엔진 아키텍처** | 시그널별 3종 분산 백엔드 + Object Storage(S3/GCS) 압축 블록 | 단일 컬럼형 OLAP DB(ClickHouse MergeTree)에 3대 시그널 통합 | 역인덱스(Elastic/OpenSearch) + Prometheus + Jaeger 백엔드 분리 | 벤더 풀 매니지드(자체 인덱스형 또는 매니지드 LGTM형) |
| **고카디널리티 속성 검색 · 집계** | 보통 (광범위 기간 임의 필드 탐색 시 블록 스캔 비용 증가) | **매우 우수** (Sorting Key · Skipping Index 기반 밀리초~초 단위 SQL 집계) | 우수~보통 (전문 텍스트 검색 최강, 대규모 집계 시 힙/디스크 부담) | **매우 우수** (즉시 필터링·집계, 단 카디널리티 비례 과금 주의) |
| **장기 보관 스토리지 비용** | **최저** (S3/GCS 객체 스토리지 + 경량 인덱스) | 낮음~보통 (고압축 컬럼 저장, 장기 보관 시 S3 Cold Tiering 연계) | 높음 (역인덱스 오버헤드 + Hot/Warm 노드 디스크 비용) | **매우 높음** (트래픽·보관 기간·카디널리티에 비례해 급증) |
| **초기 구축 · 운영 난이도** | 높음 (Loki·Tempo·Mimir·Grafana 4종 분산 운영) | **낮음~보통** (저장소가 ClickHouse 하나로 단순화) | 높음 (JVM 힙·샤드 관리 + 이기종 3종 백엔드 통합 유지) | **매우 낮음** (인프라 구축·업그레이드 공수 사실상 제로) |
| **시그널 통합 UI 경험** | 우수 (Grafana 단일 UI에서 Exemplar → Tempo → Loki 점프) | **매우 우수** (상용 APM에 가까운 서비스 맵 · Trace↔Log 통합 UI) | 보통 (Kibana/Dashboards · Prometheus · Jaeger 간 별도 연결 필요) | **최상** (APM · RUM · DBM · 알림까지 즉시 완성형 UX) |
| **최적 조직 · 트래픽 특성** | 초대규모 트래픽 · 장기 보관 비용 민감 · K8s/Prom 숙련 SRE 팀 | 중소~중대형 팀 · 적은 운영 인력으로 빠른 고카디널리티 분석 필요 | 비정형 로그 전문 검색·보안 감사 핵심 · 기존 Elastic 자산 보유 팀 | 초기·성장기 제품 팀 · 인프라 인력 부족 · 빠른 출시 우선 |

### 상황별 도입 의사결정 흐름도

![상황별 추적성 스택 도입 의사결정 흐름도](img/observability-stack-decision.svg)

도입 결정은 도구의 인기도보다 **우리 팀의 운영 인력, 핵심 쿼리 패턴, 장기 보관 비용 민감도** 세 가지 질문을 순서대로 통과시켜 좁히는 편이 정확합니다.

1. **전담 플랫폼 · SRE 인력이 있는가?** 자체 클러스터 장애 대응과 업그레이드를 맡을 인력이 없다면 초기에는 상용 SaaS로 시작하고, 대신 애플리케이션 계측만 OpenTelemetry 표준으로 고정합니다.
2. **비정형 자유 텍스트 로그의 전문·형태소 검색이 최우선인가?** 레거시 로그나 보안 감사(SIEM)처럼 풀텍스트 역인덱스 검색이 핵심이라면 ELK/OpenSearch 기반 조합을 유지하되, 분산 추적은 OTel + Jaeger v2로 현대화합니다.
3. **초대규모 장기 보관 단가와 기존 Prometheus/Grafana 호환이 최우선인가, 아니면 단일 엔진의 고카디널리티 실시간 분석이 최우선인가?** 전자라면 Object Storage 기반 **Grafana LGTM**, 후자라면 단일 저장소 기반 **ClickHouse 통합 스택(SigNoz · ClickStack)**이 가장 높은 투자 대비 효과를 냅니다.

### 조직 성장 단계별 현실적인 진화 로드맵

실무에서 가장 실패 확률이 낮은 전략은 처음부터 거대한 자체 클러스터를 짓지 않고, **OpenTelemetry 표준 계측을 축으로 조직 규모에 맞춰 백엔드만 교체·진화**시키는 것입니다.

1. **1단계 — 초기 제품 팀 (OTel 계측 + 매니지드 SaaS / Grafana Cloud Free·Pro)**
   - 엔지니어의 시간을 관측성 인프라 구축 대신 제품 개발에 집중합니다.
   - 단, 벤더 전용 에이전트 대신 **OTel SDK + OTel Collector**로 데이터를 내보내 향후 이동 경로를 열어 둡니다.
2. **2단계 — 비용 급증기 (OTel Collector Tail Sampling + ClickHouse 기반 단일 오픈소스 스택)**
   - 트래픽과 마이크로서비스가 늘며 SaaS 청구서가 부담스러워지면, 먼저 Collector Gateway에 **Tail Sampling**(정상 요청은 저비율, 에러·고지연 요청은 100% 보존)과 불필요한 디버그 로그 드롭 규칙을 적용해 볼륨 자체를 줄입니다.
   - 자체 호스팅 전환이 유리해지는 시점에는 Dual-Export로 검증한 뒤 **SigNoz**나 **ClickStack**처럼 단일 ClickHouse 저장소로 운영 부담이 낮은 오픈소스 스택으로 옮겨 비용을 절감하면서 APM 수준의 분석 경험을 유지합니다.
3. **3단계 — 대규모 멀티클러스터 · 전담 플랫폼 팀 (Object Storage 기반 LGTM 또는 ClickHouse Tiered Storage 하이브리드)**
   - 일 수십 TB 이상 데이터가 쌓이고 전담 관측성 플랫폼 팀이 갖춰지면, 장기 보관 단가를 극한으로 낮추는 **Grafana LGTM(S3/GCS)** 또는 **ClickHouse 샤딩 + S3 Cold Tiering 하이브리드**로 확장합니다.
   - 경우에 따라 대용량 원시 로그·메트릭 장기 보관은 LGTM(Object Storage)에 두고, 핵심 결제·주문 도메인의 고카디널리티 실시간 트레이스 분석만 ClickHouse에 두는 하이브리드 라우팅을 OTel Collector 레벨에서 구성하기도 합니다.

---

## 6. 마무리

OpenTelemetry가 수집 계층을 통일한 오늘날, 추적성 스택 선택의 본질은 결국 **"어떤 저장소 아키텍처의 트레이드오프를 우리 조직이 감당할 수 있는가"**에 달려 있습니다.

- **Grafana LGTM**: 메타데이터만 경량 인덱싱하고 원본을 Object Storage에 두어 초대규모 장기 보관 단가를 최소화하지만, 4종 분산 컴포넌트 운영 역량이 필요합니다.
- **ClickHouse 통합 스택 (SigNoz · ClickStack)**: 단일 컬럼형 OLAP 엔진으로 운영 단순성과 고카디널리티 실시간 분석을 동시에 잡으며, 대규모 확장 시 샤딩과 S3 Cold Tiering 설계가 관건입니다.
- **ELK / OpenSearch + Jaeger**: 비정형 로그 전문 검색에 여전히 강하지만 역인덱스 스토리지·JVM 비용과 시그널 파편화를 고려해야 합니다.
- **상용 SaaS**: 인프라 운영 공수를 0으로 줄여 주지만 트래픽·카디널리티 증가에 따른 과금 곡선을 관리해야 하며, **OTel SDK + Collector Gateway**로 계측을 분리해 두어야 언제든 무중단 전환이 가능합니다.

3대 시그널의 상관관계, W3C Trace Context 전파, OpenTelemetry Collector 파이프라인과 샘플링 설계 원리를 다시 확인하려면 기초편인 [관측성과 분산 추적 기초 정리: 3대 시그널·OpenTelemetry·컨텍스트 전파·샘플링](basics.md)을 참고하세요.
