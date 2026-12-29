---
title: "관측성과 분산 추적 기초 정리: 3대 시그널·OpenTelemetry·컨텍스트 전파·샘플링"
description: 마이크로서비스·비동기 환경에서 Metrics·Logs·Traces 3대 시그널을 상관관계로 묶는 원리와 OpenTelemetry 계측·컨텍스트 전파·Collector·샘플링 운영 기준을 정리합니다.
updated: "2026-12-29 09:01"
tags:
  - 관측성
  - 분산 추적
series_order: 1
---

# 관측성과 분산 추적 기초 정리: 3대 시그널·OpenTelemetry·컨텍스트 전파·샘플링

## 목차
{: .no_toc }

* 목차
{:toc}

> 이 글은 관측성(Observability)과 분산 추적의 핵심 원리·계측·전파·운영 기준을 다룹니다. 실제 백엔드 스택 선택과 비용·도입 기준은 이어지는 [추적성 스택 비교와 도입 기준: Grafana LGTM vs ClickHouse(SigNoz) vs ELK+Jaeger vs 상용 SaaS](comparison.md)에서 다룹니다.

## 1. 관측성(Observability)과 추적성, 왜 로그 검색만으로는 부족한가

서비스가 API 게이트웨이, 주문, 결제, 재고, 알림 서버와 Kafka 같은 비동기 메시지 브로커로 나뉘면 **서버별 로그 검색만으로는 장애 원인을 찾기 어렵습니다.**

- **요청의 경로가 수십 개 프로세스로 흩어짐**: 사용자 클릭 1건이 5~10개 마이크로서비스와 외부 PG API, 비동기 워커를 거칩니다. 주문 서버에 504 타임아웃이 찍혔어도 진짜 범인이 재고 DB 락인지, 결제 게이트웨이 재시도인지, 브로커 컨슈머 지연인지 주문 로그만 봐서는 알 수 없습니다.
- **동시 트래픽 속 문맥 실종**: 초당 수백 건의 요청이 한 서버에 동시에 들어오면 로그 파일은 서로 다른 사용자의 출력이 뒤섞인 스트림이 됩니다. 타임스탬프만 맞춰서 앞뒤 로그를 추정하는 방식은 분산 환경에서 사실상 불가능합니다.
- **비동기 경계의 시간 단절**: 주문 요청이 끝나고 3초 뒤 Outbox 릴레이 워커와 컨슈머가 처리하다 실패한 경우, 원래 어떤 HTTP 요청에서 파생된 이벤트인지 연결 고리가 끊어집니다.

> **단순 모니터링이 "시스템이 아픈가?"를 알려준다면, 관측성은 "왜, 어느 경로에서, 어떤 조건 때문에 아픈가?"를 새 코드를 배포하지 않고도 외부 신호만으로 역추적하는 능력입니다.**

### 모니터링(Monitoring) vs 관측성(Observability)

| 구분 | 모니터링 (Monitoring) | 관측성 (Observability) |
|---|---|---|
| **핵심 질문** | 미리 정한 지표가 임계치를 넘었는가? | 처음 보는 장애가 왜 발생했는가? |
| **대상 영역** | **Known Unknowns** (이미 예상한 실패 조건: CPU 90%, 5xx 급증, 디스크 부족) | **Unknown Unknowns** (특정 테넌트·상품 조합에서만 생기는 미지의 병목과 연쇄 지연) |
| **접근 방식** | 사전에 정의한 대시보드와 정적 알람 규칙 감시 | Metrics · Logs · Traces를 공통 컨텍스트로 교차 탐색(Drill-down) |
| **장애 대응 패턴** | 이상 징후 **탐지(Detection)**와 상태 확인 | 원인 경로 특정 및 **근본 원인 분석(Root Cause Analysis)** |

실무에서는 **모니터링이 알람으로 이상을 빠르게 포착하면, 관측성 파이프라인을 타고 들어가 원인 지점까지 좁혀 가는 구조**로 두 영역을 함께 사용합니다.

### 전체 지도: 관측성 4계층 파이프라인

이 글 전체를 관통하는 관측성 아키텍처는 네 계층으로 나뉩니다. 각 계층이 표준 포맷(OTLP, W3C Trace Context)과 공통 식별자(`trace_id`, `service.name`)를 유지해야 끝단 화면에서 신호들이 끊김 없이 이어집니다.

![관측성 4계층 파이프라인 전체 지도](img/observability-pipeline-overview.svg)

1. **계측 (Instrumentation)**: 애플리케이션과 인프라에 OpenTelemetry SDK(Auto/Manual)를 붙여 Metrics · Logs · Traces를 생성하고, 요청 경계를 넘을 때 W3C `traceparent` 헤더를 전파합니다.
2. **수집 · 가공 (OTel Collector)**: 각 서비스가 벤더별 저장소로 직접 전송하지 않고 중앙/노드 Collector로 표준 프로토콜(**OTLP**)을 보내면, Collector가 배치 압축·PII 마스킹·헬스체크 필터링·샘플링을 수행합니다.
3. **저장 (Storage)**: 시계열 집계에 강한 TSDB(Metrics), 텍스트·JSON 검색에 특화된 Log Store(Logs), 스팬 트리 조회에 맞춘 Trace Store(Traces) 등 신호 특성에 맞는 저장소에 적재합니다.
4. **상관 분석 (Correlation & UI)**: 알람 대시보드에서 출발해 **Exemplar → 트레이스 워터폴 → 해당 스팬의 구조화 로그**로 한 번에 점프하며 장애를 진단합니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>관측성 (Observability)</strong>: 코드를 수정·재배포하지 않고 시스템이 외부로 방출하는 신호(Metrics · Logs · Traces)만으로 내부 상태를 추론하고 미지의 장애를 진단할 수 있는 속성</li>
  <li><strong>분산 추적 (Distributed Tracing)</strong>: 하나의 사용자 요청이 여러 서비스와 비동기 큐를 거치는 전 과정을 고유 식별자(<code>trace_id</code>)로 묶어 시간순 인과 트리로 기록하는 기법</li>
  <li><strong>OTLP (OpenTelemetry Protocol)</strong>: Metrics · Logs · Traces 신호를 애플리케이션과 Collector·저장소 간에 벤더 중립적으로 주고받는 OpenTelemetry 표준 전송 프로토콜(gRPC/HTTP)</li>
</ul>
</details>

---

## 2. 3대 시그널(Metrics · Logs · Traces)의 역할 분담과 상관관계 연결

관측성을 구성하는 세 기둥은 **Metrics(메트릭)**, **Logs(로그)**, **Traces(트레이스)**입니다. 여기에 코드 함수·라인 수준의 CPU/메모리 병목까지 파고들어야 할 때 **Continuous Profiling(연속 프로파일링)**을 보조 시그널로 얹습니다.

세 시그널은 서로를 대체하지 않습니다. 각자 잘하는 질문과 비용·카디널리티 특성이 정반대이기 때문입니다.

| 시그널 | 답하는 핵심 질문 | 데이터 형태 | 카디널리티 허용도 | 비용 · 보관 특성 |
|---|---|---|---|---|
| **Metrics** | **언제 · 얼마나** 이상한가? | 시간별 집계 수치 (Counter, Gauge, Histogram) | **매우 낮음** (라벨 조합 폭발 시 TSDB 마비) | 가장 저렴 · 수개월~1년 장기 보관 및 알람에 최적 |
| **Traces** | **어느 서비스 · 구간**에서 느려지거나 실패했나? | 요청 1건의 스팬 트리 (시간·부모관계·속성) | **높음** (`order_id`, `user_id` 속성 허용) | 트래픽 비례 증가 · 샘플링과 단기 보관(7~30일) 필수 |
| **Logs** | 그 지점에서 **정확히 무슨 에러·맥락**이 있었나? | 이산 이벤트 레코드 (구조화 JSON 권장) | **매우 높음** (자유 텍스트·예외 스택 포함) | 원문 용량 큼 · 핫/콜드 계층화와 필터링 중요 |
| **Continuous Profiling** *(보조)* | 특정 스팬 안에서 **어느 함수·코드 라인**이 CPU/메모리를 태웠나? | 주기적 스택 트레이스 샘플 (Flame Graph) | 중간 (서비스·버전·스팬 단위 연결) | 오버헤드 1~3% 수준 · 고부하 성능 튜닝 시 활용 |

### 3대 시그널 상관관계(Correlation)와 삼각 점프 원리

실무에서 디버깅 시간을 몇 시간에서 몇 분으로 줄이는 핵심은 세 시그널 사이를 클릭 한 번으로 건너뛰는 **삼각 상관관계(Correlation)**입니다.

![3대 시그널 상관관계와 Exemplar·trace_id 점프 흐름](img/three-signals-correlation.svg)

1. **Metrics → Traces (`Exemplar`)**:
   - 메트릭은 수만 건의 요청을 `p99 = 1.8초` 같은 숫자로 뭉뚱그립니다. 숫자만 봐서는 "그 1.8초 걸린 요청이 정확히 무엇인지" 알 수 없습니다.
   - **Exemplar(대표 표본)**는 히스토그램의 각 시간·지연 버킷에 해당 구간에 속한 실제 요청의 `trace_id`를 1건씩 꼬리표로 달아두는 기능입니다. 대시보드에서 지연이 튄 점(dot)을 클릭하면 곧바로 그 요청의 트레이스 워터폴로 이동합니다.
2. **Traces ↔ Logs (`trace_id` · `span_id` 자동 주입)**:
   - 트레이스 워터폴에서 `payment-svc`의 `POST /charge` 스팬이 1.4초 만에 `ERROR`로 끝난 것을 확인했더라도, PG사 응답 본문이나 재시도 사유 같은 세밀한 문맥은 로그에 있습니다.
   - 애플리케이션 로거(Pino, Winston 등)가 현재 활성 OpenTelemetry 컨텍스트에서 `trace_id`와 `span_id`를 꺼내 모든 JSON 로그에 자동 주입해 두면, 트레이스 화면의 특정 스팬을 눌렀을 때 **해당 스팬이 실행된 그 순간의 로그만 정확히 필터링**해 보여줍니다.
3. **Traces → Metrics (`Span Metrics`)**:
   - 모든 서비스 코드에 수동으로 HTTP 요청 수·에러 수·지연 히스토그램 메트릭을 일일이 심지 않아도, OTel Collector의 `spanmetrics` 커넥터가 유입되는 스팬에서 서비스별 **RED 지표(Rate: 초당 요청 수, Errors: 에러율, Duration: 지연 분포)**를 자동 집계해 메트릭 저장소로 보냅니다.
4. **공통 Resource Attributes (`service.name`, `deployment.environment`, `service.version`)**:
   - 메트릭의 `service`, 로그의 `app`, 트레이스의 `service.name` 이름이 제각각이면 UI가 같은 서비스임을 인식하지 못합니다. OpenTelemetry Resource 표준 키로 모든 시그널의 소속 메타데이터를 통일해야 삼각 점프가 완성됩니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>카디널리티 (Cardinality)</strong>: 특정 라벨이나 필드가 가질 수 있는 고유 값의 개수. <code>status_code</code>는 저카디널리티, <code>user_id</code>나 <code>order_id</code>는 고카디널리티에 해당함</li>
  <li><strong>Exemplar (대표 표본)</strong>: 집계된 메트릭(주로 지연 히스토그램)의 특정 시점·버킷에 실제 발생한 대표 요청의 <code>trace_id</code>를 연결해 주는 참조 메타데이터</li>
  <li><strong>RED 지표 (Rate, Errors, Duration)</strong>: 요청 기반 서비스의 건강도를 측정하는 3대 핵심 지표(초당 요청 수, 실패 비율, 응답 지연 시간 분포)</li>
  <li><strong>Continuous Profiling (연속 프로파일링)</strong>: 운영 환경에서 낮은 오버헤드로 주기적인 스택 샘플을 수집해 함수·코드 라인 수준의 CPU/메모리 병목을 시각화하는 보조 관측 기법</li>
</ul>
</details>

---

## 3. 분산 추적의 구조와 표현 표준: Trace · Span · W3C Trace Context

### Trace와 Span 해부

- **Trace (트레이스)**: 사용자 요청 1건이 시스템에 들어와 끝날 때까지의 전체 여정을 나타내는 **방향성 비순환 그래프(DAG) 또는 호출 트리**입니다. 모든 참여 스팬이 동일한 128비트 **`trace_id`**를 공유합니다.
- **Span (스팬)**: 트레이스를 구성하는 **작업 단위 하나**(HTTP 요청 수신, DB 쿼리 1회, 외부 API 호출, 메시지 발행 등)입니다. 시작 시각, 종료 시각(소요 시간), 고유 64비트 **`span_id`**, 그리고 자신을 호출한 부모의 **`parent_span_id`**를 가집니다. `parent_span_id`가 없는 최상위 스팬이 **Root Span**입니다.

![Trace와 Span 워터폴 타임라인 및 내부 데이터 구조](img/trace-span-waterfall.svg)

하나의 스팬 내부는 다음 다섯 가지 핵심 요소로 구성됩니다.

| 구성 요소 | 역할 | 실무 작성 기준 · 예시 |
|---|---|---|
| **SpanContext** | 스팬의 고유 주소와 전파 정보 | `trace_id`(32 hex), `span_id`(16 hex), `parent_span_id`, `trace_flags`(샘플링 여부) |
| **SpanKind** | 분산 호출에서 이 스팬의 역할 | `SERVER`(요청 수신), `CLIENT`(외부 호출), `PRODUCER`(브로커 발행), `CONSUMER`(브로커 소비), `INTERNAL`(프로세스 내부 로직) |
| **Attributes** | 검색·필터링에 쓰는 키-값 메타데이터 | OpenTelemetry Semantic Conventions 준수(`http.request.method`, `http.response.status_code`, `db.system`, `messaging.system`) + 핵심 도메인 키(`order.id`) |
| **Events** | 스팬 수명 중 특정 시점에 일어난 사건 기록 | 예외 스택(`span.recordException(err)`), 재시도 발생, 캐시 미스 등 타임스탬프가 붙은 경량 마커 |
| **Status · Links** | 최종 성공 여부 및 비직계 인과 연결 | Status는 `UNSET`(기본), `OK`, `ERROR` 3종; **Span Links**는 배치 컨슈머처럼 부모가 여럿인 비동기 인과 관계를 연결할 때 사용 |

> **Status 운영 팁**: 정상 처리된 스팬은 굳이 `OK`를 일일이 찍지 않고 `UNSET`으로 두는 것이 OpenTelemetry 표준입니다. 반대로 처리 실패 시 `recordException(err)`만 호출하면 스팬 상태가 자동으로 에러로 바뀌지 않으므로, 반드시 **`setStatus({ code: SpanStatusCode.ERROR, message })`**를 함께 설정해야 UI와 Tail Sampling이 에러 트레이스로 인식합니다.

### W3C Trace Context 표준 규격

과거에는 Jaeger(`uber-trace-id`), Zipkin B3(`X-B3-TraceId`), AWS X-Ray 등 벤더마다 추적 헤더가 달라 이기종 서비스 사이에 트레이스가 끊어졌습니다. 현재는 **W3C Trace Context**가 전 업계 표준입니다.

```http
POST /v1/payments/charge HTTP/1.1
Host: payment-svc.internal
traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
tracestate: vendor_a=t61rcWkgMzE,congo=ucfJifl5GOE
```

`traceparent` 헤더는 하이픈(`-`)으로 구분된 4개 필드로 구성됩니다.

```text
00 - 4bf92f3577b34da6a3ce929d0e0e4736 - 00f067aa0ba902b7 - 01
│    │                                   │                  └─ trace-flags (2 hex): 01 = Sampled, 00 = Not Sampled
│    │                                   └─ parent-id (16 hex, 64-bit): 호출자(부모) 스팬 ID
│    └─ trace-id (32 hex, 128-bit): 전체 요청을 묶는 전역 고유 추적 ID
└─ version (2 hex): 현재 규격 버전 (00 고정)
```

- **`traceparent`**: 모든 트레이싱 도구가 공통으로 읽고 갱신하는 필수 헤더입니다. 하위 서비스를 호출할 때 `trace-id`는 유지하고 `parent-id`만 현재 스팬의 `span_id`로 교체해 넘깁니다.
- **`tracestate`**: 여러 벤더나 내부 라우팅 시스템이 각자 필요한 부가 상태를 `key=value` 목록으로 함께 실어 보내는 선택 헤더입니다.

### TypeScript 실무 계측 예시: AOP 데코레이터 기반 커스텀 스팬 + 로그 컨텍스트 연동

실무에서는 HTTP 서버, `fetch`, PostgreSQL, Redis, Kafka 같은 인프라 경계는 **OpenTelemetry 자동 계측(Auto-instrumentation)**에 맡깁니다. 도메인 구간에 수동 스팬을 붙일 때도 비즈니스 함수마다 `try/catch/finally`를 반복하지 않고, **AOP(데코레이터·래퍼)로 스팬 생명주기를 분리**하는 편이 깔끔합니다.

```typescript
import { trace } from '@opentelemetry/api';

// 1. 비즈니스 로직은 AOP 어노테이션(@Traced)만 붙이고 핵심 도메인 속성만 기록
//    (@Traced 내부에서 startActiveSpan · recordException · setStatus(ERROR) · span.end() 처리)
class OrderService {
  @Traced('order.approve')
  async approve(orderId: string) {
    trace.getActiveSpan()?.setAttribute('order.id', orderId);
    await this.paymentClient.charge(orderId); // 하위 HTTP/DB 자동 계측이 이 Span을 부모로 연결
  }
}

// 2. 구조화 로거는 공통 훅에서 활성 Span의 trace_id · span_id를 자동 주입
const traceFields = () => {
  const ctx = trace.getActiveSpan()?.spanContext();
  return ctx ? { trace_id: ctx.traceId, span_id: ctx.spanId } : {};
};
```

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>SpanKind</strong>: 분산 호출 토폴로지 안에서 스팬의 통신 역할을 구분하는 열거형(<code>SERVER</code>, <code>CLIENT</code>, <code>PRODUCER</code>, <code>CONSUMER</code>, <code>INTERNAL</code>)</li>
  <li><strong>Semantic Conventions (시맨틱 컨벤션)</strong>: HTTP, DB, 메시징 등 공통 영역의 속성 이름과 값 형식을 통일한 OpenTelemetry 표준 규약(예: <code>http.request.method</code>, <code>db.system</code>)</li>
  <li><strong>W3C Trace Context</strong>: HTTP 헤더(<code>traceparent</code>, <code>tracestate</code>)로 분산 추적 컨텍스트를 벤더 중립적으로 전파하는 W3C 표준 명세</li>
  <li><strong>Span Links</strong>: 단일 부모-자식 트리로 표현하기 어려운 비동기 배치 처리나 팬인(Fan-in) 작업에서 여러 원인 스팬을 참조로 묶는 연결 기능</li>
</ul>
</details>

---

## 4. 동작 원리: 컨텍스트 전파와 OpenTelemetry Collector 파이프라인

### 컨텍스트 전파(Context Propagation)의 두 계층

분산 추적이 매끄럽게 이어지려면 두 단계의 전파가 모두 동작해야 합니다.

1. **프로세스 내부 전파 (`AsyncLocalStorage` / ThreadLocal)**:
   - Node.js/TypeScript 런타임에서는 OpenTelemetry SDK가 내장 **`AsyncLocalStorage`**를 사용해 `await` 비동기 호출 체인을 따라 현재 활성 스팬 컨텍스트를 암묵적으로 유지합니다. 덕분에 함수 인자마다 `traceId`를 수동으로 넘기지 않아도 하위 DB 쿼리나 `fetch`가 현재 스팬을 부모로 자동 인식합니다.
2. **프로세스 경계 전파 (`Inject` / `Extract`)**:
   - 네트워크나 메시지 브로커를 건너는 순간 메모리의 `AsyncLocalStorage`는 더 이상 닿지 않습니다.
   - 송신 측이 활성 컨텍스트를 전송 매체(HTTP 헤더, Kafka 메시지 헤더 등)에 직렬화하는 과정을 **Inject**, 수신 측이 헤더에서 컨텍스트를 복원해 새 스팬의 부모로 삼는 과정을 **Extract**라고 합니다.

### 동기(HTTP/gRPC) vs 비동기(Kafka · Transactional Outbox) 전파

동기 HTTP/gRPC 호출은 자동 계측 라이브러리가 요청·응답 헤더의 `traceparent`를 알아서 Inject/Extract하므로 별도 작업이 거의 필요 없습니다. **실무에서 트레이스가 가장 자주 끊어지는 지점은 비동기 메시징과 Transactional Outbox 경계**입니다.

[실용적 EDA 정리](../eda/eda.md)에서 다뤘듯, Dual Write를 피하려면 도메인 테이블과 `outbox_events` 테이블을 같은 로컬 DB 트랜잭션에 저장하고 별도 **Outbox Relay 워커**가 폴링(또는 CDC)으로 읽어 Kafka 같은 브로커에 발행합니다.

이때 **`outbox_events` 테이블에 `payload`만 저장하고 `traceparent`를 빠뜨리면** 어떤 일이 벌어질까요? Outbox Relay는 원래 HTTP 요청과 완전히 다른 프로세스·시점에 깨어나므로 원래 요청의 컨텍스트를 알 방법이 없습니다. 결국 Relay와 뒤따르는 컨슈머가 **완전히 새로운 `trace_id`로 쪼개진 고아 스팬(Orphan Span)**을 만들어내어, 주문 API에서 시작된 트레이스가 DB 저장 직후 뚝 끊겨버립니다.

![동기 HTTP와 비동기 Outbox·메시지 브로커의 컨텍스트 전파 비교](img/context-propagation-sync-async.svg)

이를 해결하는 정석 패턴은 단순합니다.

- **발행(저장) 시점**: 로컬 DB 트랜잭션 안에서 `outbox_events` 레코드를 만들 때 `propagation.inject(context.active(), headers)`로 W3C `traceparent`를 메타데이터(JSON 헤더 또는 전용 컬럼)에 함께 저장합니다.
- **릴레이 시점**: Outbox Relay는 레코드의 `traceparent`를 꺼내 Kafka/SQS 메시지 헤더에 그대로 싣고 `PRODUCER` 스팬을 남깁니다.
- **소비 시점**:
  - **단건 소비**: `propagation.extract(ROOT_CONTEXT, msg.headers)`로 부모 컨텍스트를 복원해 `CONSUMER` 스팬을 연결합니다.
  - **배치 소비 (10~100건 일괄 처리)**: 하나의 배치 스팬이 50개의 서로 다른 `trace_id`를 부모로 가질 수 없으므로, 각 메시지 헤더에서 추출한 `SpanContext`를 배치 스팬의 **`links` 배열(Span Links)**에 모두 연결해 원본 트레이스들과 양방향 추적 고리를 유지합니다.

```typescript
import { context, propagation, ROOT_CONTEXT, trace } from '@opentelemetry/api';

// 1. Outbox 저장 시점: 활성 Trace Context를 헤더에 직렬화(Inject)
function createOutboxHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  propagation.inject(context.active(), headers);
  return headers;
}

// 2. 배치 소비 시점: 메시지 헤더에서 복원(Extract)한 SpanContext를 Span Links로 연결
function extractSpanLinks(messages: Array<{ headers: Record<string, string> }>) {
  return messages
    .map((msg) => trace.getSpanContext(propagation.extract(ROOT_CONTEXT, msg.headers)))
    .filter((ctx): ctx is NonNullable<typeof ctx> => Boolean(ctx))
    .map((context) => ({ context }));
}

class OrderConsumer {
  @TracedBatchConsumer('kafka.orders.consume_batch', extractSpanLinks)
  async consume(messages: Array<{ headers: Record<string, string> }>) {
    await this.orderHandler.processBatch(messages);
  }
}
```

### OpenTelemetry Collector 파이프라인과 2단 토폴로지

애플리케이션의 OTel SDK가 Tempo, ClickHouse, Datadog 같은 백엔드 저장소로 데이터를 직접 쏠 수도 있지만, **실무 운영 환경에서는 거의 예외 없이 OpenTelemetry Collector를 중간 계층으로 둡니다.**

- **벤더 중립성(Vendor Neutrality)**: 애플리케이션은 오직 로컬 OTel Collector로 표준 **OTLP**만 보냅니다. 나중에 백엔드를 Grafana에서 ClickHouse나 상용 SaaS로 바꾸거나 두 곳에 동시에 미러링해도 서비스 코드 수정·재배포가 전혀 필요 없습니다.
- **애플리케이션 부하 분리**: 배치 압축, 재시도(Retry), 메모리 보호(`memory_limiter`), 백엔드 장애 시 버퍼링을 Collector가 대신 감당해 서비스 프로세스의 CPU·메모리 스파이크를 막습니다.
- **중앙 거버넌스**: 모든 서비스에 흩어진 설정 대신 Collector 한곳에서 **PII·시크릿 마스킹**, 헬스체크(`/healthz`) 드롭, **Tail Sampling**, Span Metrics 파생을 일관되게 강제합니다.

OTel Collector는 **`Receivers(수신) → Processors(가공) → Exporters(전송)`** 세 파이프라인 블록을 YAML로 선언해 조립합니다.

```yaml
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318

processors:
  # 1. 트래픽 급증 시 Collector 자체가 OOM으로 죽지 않도록 항상 최상단에 배치한다.
  memory_limiter:
    check_interval: 1s
    limit_mib: 1024
    spike_limit_mib: 256

  # 2. 헬스체크·레디니스 프로브 스팬을 중앙에서 제거해 노이즈와 저장 비용을 줄인다.
  filter/drop_health:
    traces:
      span:
        - 'attributes["url.path"] == "/healthz"'
        - 'attributes["url.path"] == "/readyz"'

  # 3. 민감 헤더·PII 속성이 백엔드 저장소에 남지 않도록 중앙에서 삭제·마스킹한다.
  attributes/redact_pii:
    actions:
      - key: http.request.header.authorization
        action: delete
      - key: user.email
        action: hash

  # 4. 개별 스팬을 묶어 네트워크 왕복과 백엔드 쓰기 부하를 줄인다.
  batch:
    send_batch_size: 1024
    timeout: 2s

exporters:
  otlp/traces_backend:
    endpoint: tempo-distributor.observability.svc:4317

service:
  pipelines:
    traces:
      receivers: [otlp]
      # 프로세서 순서가 중요하다: 메모리 보호 → 노이즈 필터 → PII 제거 → 배치 전송
      processors: [memory_limiter, filter/drop_health, attributes/redact_pii, batch]
      exporters: [otlp/traces_backend]
```

#### 실무 배포 토폴로지: Agent + Gateway 2단 구조

Kubernetes나 멀티 호스트 환경에서는 Collector를 역할에 따라 두 계층으로 나누어 배치하는 패턴이 가장 널리 쓰입니다.

| 계층 | 배포 형태 | 주요 역할 |
|---|---|---|
| **Agent Collector** | 노드별 DaemonSet 또는 파드 사이드카 | 로컬 앱에서 OTLP를 초저지연 수신, 호스트/파드 메타데이터(`k8s.pod.name`) 자동 부착, 배치 압축 및 1차 필터링 후 Gateway로 전달 |
| **Gateway Collector** | 중앙 Deployment (수평 확장 가능) | 여러 노드에서 올라온 스팬을 모아 **Tail Sampling**, PII 최종 검증, Span Metrics 집계, 백엔드 인증 키 관리 및 멀티 백엔드 라우팅 수행 |

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Context Propagation (컨텍스트 전파)</strong>: 프로세스 내부(<code>AsyncLocalStorage</code>)와 프로세스 경계(<code>Inject</code> · <code>Extract</code>)를 넘어 동일한 <code>trace_id</code>와 부모 스팬 참조를 유지하는 메커니즘</li>
  <li><strong>Orphan Span (고아 스팬)</strong>: 컨텍스트 전파가 끊겨 원래 트레이스의 부모와 연결되지 못하고 별도 루트 트레이스처럼 파편화된 스팬</li>
  <li><strong>OpenTelemetry Collector</strong>: 벤더 중립적으로 텔레메트리 신호를 수신(Receivers)·가공(Processors)·전송(Exporters)하는 에이전트·게이트웨이 컴포넌트</li>
  <li><strong><code>memory_limiter</code></strong>: 트래픽 폭주 시 Collector 프로세스의 OOM(Out of Memory) 크래시를 막기 위해 메모리 임계치 초과 시 백프레셔·드롭을 수행하는 필수 프로세서</li>
</ul>
</details>

---

## 5. 구축 · 운영 · 실무 실패 지점: 샘플링·카디널리티·비용 통제

운영 단계에서 비용과 장애 탐지력을 좌우하는 핵심은 **샘플링 전략**과 **카디널리티·데이터 위생 통제**입니다.

### 샘플링 전략: Head Sampling vs Tail Sampling

트래픽이 초당 수천~수만 건에 이르면 모든 정상 요청의 전체 스팬을 100% 영구 저장하는 것은 비효율적입니다. 문제는 **"어떤 트레이스를 버리고 어떤 트레이스를 남길 것인가"**입니다.

![Head Sampling과 Tail Sampling 동작 구조 및 트레이드오프 비교](img/head-vs-tail-sampling.svg)

| 비교 기준 | Head Sampling (진입점 샘플링) | Tail Sampling (완료 후 샘플링) |
|---|---|---|
| **결정 시점** | 요청이 시스템에 **처음 들어온 순간** (실행 결과를 모름) | 요청의 **모든 스팬이 Collector에 모인 뒤** (에러·지연 확정 후) |
| **대표 정책** | 전체 요청 중 5% 확률 무작위 선택(`ParentBasedTraceIdRatio`) | **에러(`ERROR`) 100% + 고지연(`>1s`, P99) 100% + 정상 요청 2~5%** |
| **장애 탐지력** | **낮음** — 희소한 에러·P99 병목의 95%를 버릴 수 있음 | **매우 높음** — 디버깅에 필요한 이상 트레이스를 놓치지 않음 |
| **인프라 부담** | 매우 가벼움 (불필요한 스팬은 애초에 생성·전송 안 함) | 높음 (모든 스팬을 Collector까지 전송 + 대기 버퍼 메모리 필요) |
| **아키텍처 요구** | 별도 상태 없음, 단순 수평 확장 | 동일 `trace_id` 스팬을 같은 Gateway 인스턴스로 모으는 **Load-balancing Exporter** 필수 |

실무에서의 단계적 적용 기준은 다음과 같습니다.

1. **초기·저트래픽 단계**: 굳이 복잡한 Tail Sampling부터 깔지 말고 **100% 수집** 또는 헬스체크만 제외한 단순 운영으로 시작합니다.
2. **성장기 (비용 증가 시작)**: OTel Collector Gateway에 **Tail Sampling**을 도입해 에러와 P99 고지연은 100% 보존하면서, 반복되는 정상 요청만 1~5%로 압축합니다. 이때 `decision_wait`(트레이스 조립 대기 시간, 보통 10~30초) 동안 스팬을 메모리에 쥐고 있어야 하므로 Gateway 메모리 용량과 Load-balancing Exporter 구성을 반드시 함께 설계합니다.
3. **초대규모 트래픽**: 모든 스팬을 Gateway로 보내는 네트워크 비용 자체가 커지면, 앱/Agent 단계에서 1차 **Head Sampling**으로 정적 노이즈를 덜어낸 뒤 Gateway에서 **Tail Sampling**을 겹치는 **하이브리드 전략**을 사용합니다.

### 실무 5대 실패 패턴 vs 대응 원칙 진단표

| 실패 패턴 | 현상 및 피해 | 대응 원칙 (해결 기준) |
|---|---|---|
| **1. Metric 라벨에 고카디널리티 값 투입** | `user_id`, `order_id`, `request_id`를 Metric 라벨에 넣어 시계열 수가 수백만 개로 폭발(**Cardinality Explosion**) → TSDB 메모리 OOM·쿼리 타임아웃 | Metric 라벨은 값이 제한된 저카디널리티(`route` 템플릿, `method`, `status_class`)로 엄격히 제한하고, 고카디널리티 식별자는 **Trace Attribute와 구조화 Log 필드**로 분리 |
| **2. 스레드 풀 · 자체 큐 · Outbox 경계 컨텍스트 유실** | 비동기 경계마다 원래 `trace_id`가 끊겨 수십 개의 고아 스팬(Orphan Span)이 흩어지고 End-to-End 원인 추적이 불가능해짐 | Outbox 메타데이터 컬럼에 W3C `traceparent`를 트랜잭션과 함께 저장하고, 브로커·워커 경계마다 `propagation.inject` / `extract`(배치는 `Span Links`)를 공통 미들웨어로 표준화 |
| **3. HTTP Body · SQL 파라미터 · 인증 헤더 무차별 수집** | `Authorization` 토큰, 카드번호, 주민번호 등 **PII·시크릿**이 트레이스·로그 저장소에 평문 적재되어 보안 사고로 이어짐 | SDK 계측 단계에서 민감 필드 수집 자체를 비활성화하고, OTel Collector의 `attributes` / `transform` 프로세서에서 중앙 마스킹·삭제(Redaction)를 2중 방어선으로 강제 |
| **4. 자동 계측 기본값 그대로 100% 적재** | `/healthz`, `/metrics`, 내부 폴링 루프까지 전량 트레이스로 쌓여 정작 중요한 비즈니스 트레이스가 묻히고 스토리지·네트워크 비용 폭탄 발생 | Collector에서 헬스체크·정적 리소스 스팬을 즉시 필터링하고, 정상 트래픽 비율 축소 + 에러·P99 고지연 중심의 **Tail Sampling** 정책 적용 |
| **5. 대시보드만 화려하고 디버깅 동선이 단절됨** | 알람은 울리는데 대시보드 → 트레이스 → 로그로 연결되지 않아, 장애 때마다 수동으로 타임스탬프와 서버명을 맞춰 뒤지며 MTTR이 길어짐 | 3대 시그널 전체에 공통 Resource 속성(`service.name`, `deployment.environment`, `service.version`)을 강제하고, **Exemplar + 구조화 로그 `trace_id`/`span_id` 주입**을 CI/템플릿 기본값으로 고정 |

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Head Sampling</strong>: 요청 진입 시점에 실행 결과를 알지 못한 상태로 확률·규칙에 따라 트레이스 수집 여부를 먼저 결정하는 방식</li>
  <li><strong>Tail Sampling</strong>: 요청의 모든 스팬이 Collector에 수집된 뒤 에러 상태·지연 시간 등 최종 결과를 보고 보관 여부를 결정하는 방식</li>
  <li><strong>Cardinality Explosion (카디널리티 폭발)</strong>: Metric 라벨에 고유 값이 무한히 늘어나는 식별자를 넣어 TSDB 시계열 인덱스가 기하급수적으로 팽창하는 장애</li>
  <li><strong>MTTR (Mean Time To Recovery)</strong>: 장애 발생을 인지한 시점부터 원인을 파악하고 시스템을 정상 복구하기까지 걸리는 평균 시간</li>
</ul>
</details>

---

## 6. 마무리

분산 시스템에서 관측성과 분산 추적을 실무에 안착시키는 핵심 원칙은 네 줄로 요약됩니다.

- **역할 분담과 연결**: 모니터링 알람(Metrics)으로 이상을 탐지하고, **Exemplar**로 대표 요청(Traces)에 점프해 병목 스팬을 특정한 뒤, **`trace_id` · `span_id`**로 필터링된 구조화 로그(Logs)에서 정확한 원인을 확인하는 삼각 동선을 완성합니다.
- **표준 계측과 비동기 전파**: 인프라 경계는 OpenTelemetry 자동 계측에 맡기고 도메인 핵심 지점만 커스텀 스팬을 보강하되, Kafka나 Transactional Outbox 같은 비동기 경계에서는 반드시 W3C `traceparent`를 헤더/메타데이터에 직렬화해 고아 스팬을 막습니다.
- **Collector 중심의 거버넌스**: 애플리케이션은 표준 OTLP만 Collector로 보내고, 배치·메모리 보호·PII 마스킹·헬스체크 필터링·백엔드 라우팅은 OTel Collector 파이프라인에서 중앙 통제합니다.
- **비용과 신호 밀도의 균형**: Metric 라벨의 카디널리티를 엄격히 통제하고, 트래픽이 커지면 Tail Sampling으로 에러와 P99 고지연 트레이스는 100% 남기면서 정상 트래픽만 압축해 비용을 관리합니다.

이제 이 원리들을 실제 운영 스택으로 옮길 차례입니다. 어떤 백엔드(Grafana LGTM, ClickHouse/SigNoz, ELK+Jaeger, 상용 SaaS)를 선택해야 팀 규모와 예산에 맞는지 아래 비교 문서에서 이어서 확인해 보세요.

- 다음 문서: [추적성 스택 비교와 도입 기준: Grafana LGTM vs ClickHouse(SigNoz) vs ELK+Jaeger vs 상용 SaaS](comparison.md)
