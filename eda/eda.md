---
title: "실용적 EDA 정리: Outbox·Saga·경량 CQRS로 설계 단순화하기"
description: 언더엔지니어링과 오버엔지니어링 사이에서 2PC·Event Sourcing 없이 Outbox·Saga·경량 CQRS로 EDA의 실익을 취하는 설계 기준을 정리합니다.
updated: "2026-12-29 12:41"
tags:
  - EDA
related:
  - ddd/tactical.html
  - observability/basics.html
  - architecture/di-hexagonal-clean.html
---

# 실용적 EDA 정리: Outbox·Saga·경량 CQRS로 설계 단순화하기

## 목차
{: .no_toc }

* 목차
{:toc}

## 1. EDA란 — 언더엔지니어링과 오버엔지니어링 사이의 균형점

**EDA(Event-Driven Architecture, 이벤트 기반 아키텍처)**는 서비스가 다른 서비스를 직접 호출해 결과를 기다리는 대신, **"어떤 사실이 일어났다"는 이벤트(Event)**를 발행하고 관심 있는 소비자가 이를 비동기로 받아 각자 처리하는 구조입니다.

> **동기 호출은 "지금 당장 이것을 해 달라"고 묻고 기다리지만, EDA는 "이런 일이 일어났다"고 알리고 각자의 속도로 반응한다.**

![동기 API 체이닝과 비동기 EDA 구조 비교](img/eda-sync-vs-async.svg)

주문 API가 결제·재고·알림·포인트 서비스를 동기 HTTP로 줄줄이 호출하면, 부가 기능인 알림 서버가 느려져도 주문 응답 전체가 막힙니다. 반대로 이벤트를 브로커에 발행해 두면 **핵심 트랜잭션과 파생 작업의 결합이 끊어지고**, 새 기능(예: 통계 적재)을 붙일 때도 주문 서비스 코드를 건드리지 않고 소비자만 추가하면 됩니다.

### Event vs Command 구분

EDA를 단순하게 유지하려면 **이벤트(Event)**와 **커맨드(Command)**를 먼저 구분해야 합니다.

| 구분 | 의미 | 이름 형태 | 수신자 관계 |
|---|---|---|---|
| **Event (이벤트)** | 이미 일어난 변경 사실 | 과거형 (`OrderCreated`, `PaymentApproved`) | 0개~N개 소비자가 독립 구독 |
| **Command (커맨드)** | 특정 주체에게 내리는 작업 요청 | 명령형 (`CancelPayment`, `ReserveStock`) | 명확한 단일 수신자가 처리 |

모든 통신을 억지로 이벤트로 포장하려 들면 흐름이 오히려 불투명해집니다. **사실 전파는 Event**, **특정 서비스에 명확한 실행을 지시할 때는 Command**(또는 동기 API)로 나누는 편이 훨씬 읽기 쉽습니다.

### 왜 설계 단순화가 핵심인가: 언더 vs 적정 vs 오버

실무에서 EDA가 실패하는 이유는 대체로 두 극단 중 하나에 빠지기 때문입니다.

- **언더엔지니어링(Under-engineering)**: 비동기 큐만 대충 붙이고 DB 저장과 이벤트 발행의 불일치(Dual Write), 중복 소비, 실패 메시지 처리를 방치합니다. 평시에는 잘 돌아가 보이지만, 트래픽이 몰리거나 장애가 한 번 나면 주문 누락·중복 결제·수동 데이터 복구 지옥으로 이어집니다.
- **오버엔지니어링(Over-engineering)**: EDA를 도입한다며 **2PC 분산 트랜잭션, 전면 Event Sourcing, End-to-End Exactly-once, 초기부터 Kafka·Debezium CDC 풀스택**까지 한꺼번에 얹습니다. 초고처리량 스트리밍이나 금융 원장·법적 감사 추적처럼 **시스템이 극단적으로 크거나 특수한 요건이 있는 경우**가 아니라면, 운영·스키마 마이그레이션·디버깅 비용이 비즈니스 이득을 훌쩍 넘어섭니다.

![언더엔지니어링, 적정 균형점(실용적 EDA), 오버엔지니어링 비교 스펙트럼](img/eda-spectrum.svg)

따라서 초대규모 특수 시스템을 제외한 대부분의 실무 환경에서는 **기존 상태 기반(CRUD) DB를 그대로 유지**하면서 아래 네 가지만 탄탄히 갖추는 것이 가장 효율적인 균형점입니다.

| 설계 축 | 언더엔지니어링 (위험) | 적정 균형점 (이 글의 기준) | 오버엔지니어링 (초대규모 외 과투자) |
|---|---|---|---|
| **전달·소비 신뢰성** | Fire-and-Forget (유실·중복 방치) | **At-least-once + 멱등성 · Retry · DLQ** | End-to-End Exactly-once 강제 |
| **DB·브로커 정합성** | DB 커밋 후 브로커 직접 발행 (Dual Write) | **Transactional Outbox** (Polling 우선) | 초기부터 XA/2PC 또는 전사 CDC 풀스택 |
| **서비스 간 일관성** | 실패 복구 없음 또는 긴 동기 체이닝 | **로컬 트랜잭션 + Saga (보상 트랜잭션)** | 2PC 분산 트랜잭션(전역 락) |
| **데이터·조회 모델** | 운영 쓰기 DB에 무거운 집계·검색 집중 | **상태 DB 유지 + 필요 영역만 경량 CQRS** | 전역 Event Sourcing + 모든 API CQRS 분리 |

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>EDA (Event-Driven Architecture)</strong>: 상태 변화를 이벤트로 발행하고 소비자가 비동기로 구독·반응하도록 결합도를 낮추는 아키텍처</li>
  <li><strong>Dual Write</strong>: DB 저장과 메시지 브로커 발행처럼 서로 다른 두 시스템에 트랜잭션 경계 없이 동시에 쓰기를 시도해 불일치가 생기는 문제</li>
  <li><strong>최종 일관성 (Eventual Consistency)</strong>: 변경 직후 짧은 시간 차이는 허용하되, 비동기 전파가 끝나면 결국 모든 서비스의 상태가 일치하는 정합성 모델</li>
</ul>
</details>

---

## 2. 핵심 구성 요소와 메시징 기본기

EDA의 뼈대는 네 가지 요소로 이루어집니다.

- **Producer (생산자)**: 도메인 상태가 바뀔 때 이벤트를 생성해 브로커로 전달합니다. 누가 이 이벤트를 구독할지는 알지 못합니다.
- **Event Broker (이벤트 브로커)**: 이벤트를 안전하게 버퍼링하고 구독자에게 라우팅하는 중간 계층입니다(Kafka, RabbitMQ, AWS SQS/SNS 등).
- **Consumer (소비자)**: 관심 있는 토픽이나 큐를 구독해 자기 도메인 작업을 수행합니다.
- **Event Schema (이벤트 스키마)**: `event_id`, `event_type`, `occurred_at`, `correlation_id`, `payload` 등 발행자와 소비자가 지켜야 할 계약 형식입니다.

### Queue vs Pub/Sub, Push vs Pull

![Queue와 Pub/Sub 비교 및 Partition·Consumer Group 구조](img/eda-messaging-model.svg)

| 구분 | Queue (Point-to-Point) | Pub/Sub (Topic) |
|---|---|---|
| **소비 구조** | 메시지 1건을 여러 워커 중 **1곳만** 처리 | 이벤트 1건을 구독 중인 **모든 서비스 그룹**이 각자 수신 |
| **주 용도** | 작업 분산(이메일 발송, 썸네일 변환, 커맨드 실행) | 상태 변경 사실 전파(`OrderCreated` → 결제·알림·통계) |

- **Push 방식(예: RabbitMQ, SNS)**: 브로커가 소비자로 밀어 넣습니다. 지연이 짧지만 소비자가 감당 못 할 속도로 쏟아지면 백프레셔(Backpressure, 처리량 조절) 설정이 필수입니다.
- **Pull 방식(예: Kafka, SQS)**: 소비자가 처리 가능한 만큼 직접 가져갑니다. 트래픽 급증 시 소비자가 자기 속도를 지키며 자연스럽게 버틸 수 있습니다.
- **Partition과 Consumer Group**: Kafka처럼 파티션 개념을 쓰는 브로커에서는 `order_id` 같은 키로 파티션을 나누어 **같은 엔티티의 이벤트 순서를 보장**하면서, Consumer Group 내 워커 수를 늘려 병렬 처리량을 확장합니다.

### 페이로드 설계: 알림형 vs 상태 포함형

이벤트 본문에 데이터를 얼마나 담을지도 실무에서 자주 갈리는 지점입니다.

- **Event Notification (알림형)**: `{ "orderId": "ord-123" }`처럼 식별자만 보냅니다. 페이로드가 작고 스키마 변경에 둔감하지만, 소비자가 상세 정보를 얻으려고 발행자 API를 다시 동기 조회해야 해 트래픽 폭증과 결합이 생길 수 있습니다.
- **Event-Carried State Transfer (상태 포함형)**: `{ "orderId": "ord-123", "userId": "u-9", "totalAmount": 35000 }`처럼 소비자가 즉시 일할 수 있는 최소 스냅샷을 함께 담습니다. 발행자 장애 시에도 소비자가 독립적으로 동작합니다.

실무에서는 **소비에 꼭 필요한 핵심 스냅샷만 담되, 거대한 민감 정보나 자주 바뀌는 부가 필드는 빼는 절충안**이 가장 무난합니다. 발행자 DB의 내부 테이블 구조를 그대로 이벤트에 노출하면(도메인 누수) 나중에 내부 스키마를 바꿀 때마다 모든 소비자가 깨집니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Pub/Sub</strong>: 발행자(Publisher)가 토픽에 이벤트를 올리면 여러 구독자(Subscriber)가 독립적으로 복사본을 받아 처리하는 메시징 모델</li>
  <li><strong>Consumer Group</strong>: 같은 서비스를 수평 확장한 여러 인스턴스가 메시지를 나눠 처리하도록 묶는 논리적 소비자 단위</li>
  <li><strong>백프레셔 (Backpressure)</strong>: 소비자가 처리 속도를 넘어서는 메시지에 압도되지 않도록 유입 속도를 제어하는 메커니즘</li>
</ul>
</details>

---

## 3. 토폴로지 선택: Broker(Choreography) vs Mediator(Orchestration)

이벤트가 여러 서비스를 거쳐 흐를 때, 전체 흐름을 누가 조율하느냐에 따라 두 가지 토폴로지로 나뉩니다.

![Broker(Choreography)와 Mediator(Orchestration) 토폴로지 비교](img/eda-topology.svg)

| 구분 | Broker 토폴로지 (Choreography · 안무) | Mediator 토폴로지 (Orchestration · 지휘) |
|---|---|---|
| **제어 방식** | 중앙 조정자 없이 각 서비스가 이벤트를 받아 다음 이벤트를 연쇄 발행 | 중앙 오케스트레이터가 단계 순서·분기·재시도·보상을 직접 지휘 |
| **장점** | 결합도가 매우 낮고, 독립적인 파생 기능 추가가 빠름 | 전체 비즈니스 흐름과 현재 진행 상태가 한눈에 보임 |
| **단점** | 단계가 4~5개를 넘어가면 "지금 어디서 막혔는지" 추적하기 어려움 | 오케스트레이터에 로직이 과도하게 몰리면 중앙 병목·강결합 위험 |
| **어울리는 곳** | 주문 후 알림 발송, 포인트 적립, 검색 색인, 감사 로그 | 주문 → 결제 → 재고 → 배송 확정처럼 실패 보상이 필요한 핵심 흐름 |

### 언더 vs 오버 관점의 혼합 기준

- **언더엔지니어링**: 결제·재고·쿠폰·배송처럼 순서와 실패 보상이 까다로운 핵심 업무를 아무 조정자 없이 Choreography 이벤트 체이닝으로만 엮습니다. 서비스 4~5개에 조건 분기가 흩어지면 "이 주문이 왜 중간에 멈췄는지" 아무도 설명하지 못하는 **분산 스파게티**가 됩니다.
- **오버엔지니어링**: 단순 이메일 발송이나 통계 적재 같은 1회성 파생 작업까지 전부 중앙 오케스트레이터와 워크플로 엔진에 등록합니다. 새 소비자를 하나 붙일 때마다 오케스트레이터를 수정·배포해야 하므로 EDA의 확장성 이점이 사라집니다.
- **적정 균형점**: **독립적인 부가 후처리는 Broker(Choreography)**로 가볍게 떼어내고, **순서·조건·보상이 중요한 핵심 업무만 Mediator(Orchestration)**로 한곳에서 통제하는 혼합 전략이 가장 단순하고 추적하기 쉽습니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Choreography (안무)</strong>: 중앙 지휘자 없이 각 서비스가 이벤트를 듣고 자율적으로 반응하며 흐름을 이어가는 협업 방식</li>
  <li><strong>Orchestration (지휘)</strong>: 오케스트레이터 서비스가 단계별 실행 순서와 예외·보상 흐름을 명시적으로 제어하는 방식</li>
</ul>
</details>

---

## 4. 신뢰성의 최소 기준: 멱등성·Retry·DLQ

네트워크 지연, 패킷 손실, 소비자 재시작은 분산 환경의 상수입니다. 브로커의 메시지 전달 보장은 세 단계로 나뉩니다.

1. **At-most-once (최대 1회)**: 전송 후 재시도하지 않습니다. 중복은 없지만 장애 시 메시지가 **유실**됩니다. (일부 메트릭·단순 클릭 로그 외에는 부적합)
2. **At-least-once (최소 1회)**: 소비자의 처리 완료 응답(ACK)을 받을 때까지 재전송합니다. 유실은 막지만 같은 메시지가 **2번 이상 도착**할 수 있습니다.
3. **Exactly-once (정확히 1회)**: 유실도 중복도 없이 딱 1번만 처리되도록 보장합니다.

### 선택하지 않는 기술: End-to-End Exactly-once

브로커 내부의 트랜잭션 기능과 외부 DB 쓰기를 분산 트랜잭션 코디네이터로 묶어, 생산자부터 소비자 DB 커밋까지 **End-to-End Exactly-once**를 인프라 차원에서 강제하는 방식이 있습니다.

하지만 브로커와 DB가 서로 다른 기술 스택인 실무 환경에서 End-to-End Exactly-once를 구현하려면 분산 락과 2단계 커밋 수준의 조율이 필요해 처리량이 급락하고 인프라 결합도가 치솟습니다. 초당 수십만 건의 실시간 금융 정산 스트림처럼 특수한 환경이 아니라면 명백한 **오버엔지니어링**입니다. 반대로 재시도와 중복 방어 없이 흘려보내는 Fire-and-Forget은 장애 한 번에 결제·주문이 어긋나는 **언더엔지니어링**입니다.

### 정석 해법: At-least-once + 멱등성 (Idempotency)

대부분의 실무 시스템은 **브로커는 At-least-once로 단순하게 두고, 소비자가 같은 이벤트를 여러 번 받아도 결과가 같도록(멱등성) 만드는 방식**으로 수렴합니다. 구현이 단순하면서도 사실상 Exactly-once와 같은 업무 결과를 얻습니다.

![멱등성 체크, 지수 백오프 Retry, DLQ 격리 오류 처리 흐름](img/eda-reliability-flow.svg)

- **처리 이력 테이블 방식**: 소비자 DB에 `processed_events(event_id PRIMARY KEY, processed_at)` 테이블을 두고, 비즈니스 변경과 `event_id` 삽입을 **같은 로컬 DB 트랜잭션**에 묶습니다. 이미 처리된 `event_id`가 다시 오면 UNIQUE 제약(또는 사전 조회)으로 즉시 무시하고 ACK를 반환합니다.
- **상태 전이 조건 방식**: `UPDATE orders SET status = 'PAID' WHERE id = :id AND status = 'PENDING'`처럼 현재 상태가 기대값일 때만 갱신되도록 조건을 걸어 중복 실행을 무력화합니다.

```typescript
async function handleOrderEvent(event: OrderEvent, db: Database, ack: () => Promise<void>): Promise<void> {
  // 1. 하나의 로컬 DB 트랜잭션 안에서 중복 처리 여부와 상태 변경을 원자적으로 묶는다.
  await db.transaction(async (tx) => {
    const inserted = await tx.insertIgnore('processed_events', { eventId: event.id });
    if (!inserted) {
      return;
    }

    // 2. 최초 수신 이벤트에 대해서만 도메인 상태를 갱신한다.
    await applyDomainChange(tx, event.payload);
  });

  // 3. DB 커밋이 끝난 뒤 브로커에 소비 완료(ACK)를 알린다.
  await ack();
}
```

### Retry와 DLQ (Dead Letter Queue)

소비 중 오류가 나면 원인에 따라 처리 경로를 나눠야 합니다.

- **일시적 오류 (Transient Error — 네트워크 타임아웃, 외부 API 5xx, 일시적 DB 락)**: **지수 백오프(Exponential Backoff) + Jitter(무작위 지연)**로 제한 횟수(예: 3~5회)만큼 재시도합니다. 무한 재시도는 큐를 막는 Poison Pill(독약 메시지)이 됩니다.
- **영구적 오류 (Permanent Error — JSON 파싱 실패, 스키마 불일치, 비즈니스 규칙 위반)**: 재시도해도 성공하지 않으므로 즉시 **DLQ(Dead Letter Queue)**로 격리합니다.
- **DLQ 운영 원칙**: DLQ는 메시지를 버리는 쓰레기통이 아닙니다. **모니터링 알림 → 원인 수정·배포 → 정제 후 재처리(Replay)** 루프가 있어야 비로소 유실 없는 시스템이 됩니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>멱등성 (Idempotency)</strong>: 동일한 요청이나 이벤트를 여러 번 실행해도 시스템의 최종 상태가 1번 실행한 것과 동일하게 유지되는 성질</li>
  <li><strong>Poison Pill</strong>: 처리할 때마다 예외를 일으켜 무한 재시도를 유발하고 뒤따르는 정상 메시지의 소비까지 막아버리는 불량 메시지</li>
  <li><strong>DLQ (Dead Letter Queue)</strong>: 재시도 한도를 초과하거나 영구 오류로 처리에 실패한 메시지를 격리해 보관하는 전용 큐</li>
</ul>
</details>

---

## 5. Dual Write 해결: Transactional Outbox 패턴

실무에서 가장 흔하면서도 치명적인 버그는 **DB 저장과 이벤트 발행을 한 메서드 안에 나란히 쓰는 Dual Write**입니다.

```typescript
// 언더엔지니어링: DB 저장과 브로커 발행은 하나의 트랜잭션으로 묶이지 않는다.
await orderRepository.save(order);               // 1. DB 커밋 성공
await broker.publish('OrderCreated', eventBody); // 2. 직전 크래시·네트워크 오류 → 이벤트 영구 유실!
```

순서를 바꿔 브로커 발행 뒤 DB에 저장해도 마찬가지입니다. DB 커밋이 실패해 롤백되면 실제로는 존재하지 않는 주문의 **유령 이벤트(Ghost Event)**가 다른 서비스로 퍼져 나갑니다.

![Dual Write 문제와 Transactional Outbox 해결 구조](img/eda-outbox.svg)

### 정석 해법: Transactional Outbox

**Transactional Outbox**는 별도의 분산 트랜잭션 없이 **기존 관계형 DB의 로컬 ACID 트랜잭션 하나**로 Dual Write를 깔끔하게 해결합니다.

1. 서비스는 비즈니스 테이블(`orders`) 변경과 함께, 같은 DB 안의 `outbox_events` 테이블에 발행할 이벤트를 `PENDING` 상태로 **한 트랜잭션에 묶어 커밋**합니다.
2. DB 트랜잭션이 커밋되면 비즈니스 상태와 이벤트 기록이 **둘 다 저장되거나 둘 다 롤백**됩니다.
3. 별도 백그라운드 프로세스(**Outbox Relay**)가 `outbox_events`에서 미발행 레코드를 읽어 브로커에 발행한 뒤 `PUBLISHED`로 갱신합니다.
4. Relay가 브로커에 발행한 직후 상태 갱신 전에 죽더라도 다음 주기에 재발행하므로 **At-least-once**가 보장되며, 중복은 4절의 **소비자 멱등성**이 흡수합니다. 애그리거트 경계와 도메인 이벤트를 Outbox에 묶어 구현하는 코드 예시는 [DDD 전술 설계와 실무 적용](../ddd/tactical.md)을 참고하세요.

### Relay 구현 선택: Polling Publisher vs CDC (언더 vs 적정 vs 오버)

Outbox 테이블을 브로커로 퍼 올리는 Relay 방식은 크게 두 가지입니다.

- **Polling Publisher (적정 기본값)**: 별도 워커가 짧은 주기(예: 100ms~1s)로 `SELECT ... FROM outbox_events WHERE status = 'PENDING' ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED`를 조회해 브로커로 발행합니다. 새 인프라가 전혀 필요 없고 코드 몇십 줄과 인덱스 하나로 운영할 수 있어 **대부분의 팀에 가장 단순하고 안전한 정석**입니다.
- **CDC — Change Data Capture (선택하지 않는 기본값, 대규모 승격 옵션)**: Debezium 같은 에이전트가 DB의 트랜잭션 로그(WAL / Binlog)를 실시간 테일링해 `outbox_events` INSERT를 감지하고 바로 Kafka 등으로 흘려보내는 방식입니다.

| 기준 | Dual Write 방치 (언더) | Outbox + Polling Publisher (적정) | Outbox + Debezium CDC (초대규모용) |
|---|---|---|---|
| **데이터 유실 방지** | 불가 (장애 시 불일치) | 보장 (At-least-once) | 보장 (At-least-once) |
| **추가 인프라** | 없음 | 없음 (기존 DB + 앱 워커) | Kafka Connect, Debezium, DB WAL 설정 |
| **지연 시간** | 즉시 | 수백 ms ~ 1초 | 수십 ms 수준 |
| **운영 난이도** | 낮음 (사고 시 복구 지옥) | **낮음 · 디버깅 직관적** | 높음 (커넥터 장애·WAL 디스크 폭증 관리) |

트래픽이 초당 수천~수만 건 이상으로 커져 DB 폴링 쿼리 자체가 부하가 되거나, 수십 ms 수준의 초저지연이 필수인 상황이 아니라면 **처음부터 CDC 스택을 얹는 것은 오버엔지니어링**입니다. **Polling Publisher로 시작해 Outbox 테이블 인터페이스를 유지해 두면**, 나중에 정말 트래픽이 한계에 닿았을 때 애플리케이션 코드를 거의 바꾸지 않고 Relay만 CDC로 교체할 수 있습니다. *(추가로 완료된 Outbox 레코드는 보관 주기 후 정기 삭제·파티션 드롭으로 테이블 비대화를 막아야 합니다.)*

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Transactional Outbox</strong>: 도메인 데이터 변경과 발행할 이벤트 레코드를 같은 로컬 DB 트랜잭션에 저장해 Dual Write를 방지하는 패턴</li>
  <li><strong>Polling Publisher</strong>: Outbox 테이블을 주기적으로 조회해 미발행 이벤트를 브로커로 전송하는 가장 단순한 Relay 구현 방식</li>
  <li><strong>CDC (Change Data Capture)</strong>: DB의 변경 로그(WAL·Binlog)를 실시간으로 읽어 외부 스트림으로 전파하는 기술 (예: Debezium)</li>
</ul>
</details>

---

## 6. 2PC 없는 정합성: Saga 패턴

주문 하나를 처리하려면 주문 DB, 결제 DB, 재고 DB처럼 서로 다른 서비스의 저장소를 모두 갱신해야 합니다. 이때 서비스 간 정합성을 맞추는 고전적 방식이 2PC(분산 트랜잭션)입니다.

### 선택하지 않는 기술: 2PC (Two-Phase Commit) 분산 트랜잭션

**2PC**는 중앙 트랜잭션 코디네이터가 참여하는 모든 서비스 DB에 **1단계(Prepare)**로 락을 걸고 커밋 준비 여부를 확인한 뒤, 전원이 동의하면 **2단계(Commit)**로 일괄 확정하는 프로토콜입니다.

단일 DB처럼 강한 원자성을 주는 듯 보이지만, 마이크로서비스와 EDA 환경에서는 치명적인 대가를 치릅니다.

- **전역 락과 성능 병목**: 가장 느린 서비스가 응답할 때까지 모든 참여 DB가 락을 쥐고 기다립니다.
- **가용성 저하와 코디네이터 단일 장애점**: 참여 서비스 하나만 내려가거나 Prepare 직후 코디네이터가 죽으면, 다른 정상 서비스의 데이터까지 잠긴 상태(In-doubt)로 멈춥니다.
- **이기종 인프라 한계**: 외부 PG 결제 API나 NoSQL·메시지 브로커는 애초에 XA/2PC 프로토콜을 지원하지 않는 경우가 대부분입니다.

금융 핵심 원장처럼 강한 실시간 원자성이 법적·도메인적으로 불가피한 특수 영역을 제외하면, 서비스 경계를 넘는 2PC 도입은 **시스템 전체를 취약하게 만드는 오버엔지니어링**입니다. 반대로 중간 실패를 방치해 "결제는 됐는데 재고는 안 빠진" 주문을 운영자가 매일 SQL로 수동 정리하는 상태는 **언더엔지니어링**입니다.

### 정석 해법: Saga 패턴과 보상 트랜잭션

**Saga 패턴**은 긴 분산 트랜잭션을 **각 서비스의 독립된 로컬 트랜잭션들의 연쇄**로 쪼갭니다. 전역 락을 잡지 않는 대신, 중간 단계가 실패하면 이미 커밋된 앞 단계를 업무적으로 되돌리는 **보상 트랜잭션(Compensating Transaction)**을 역순으로 실행해 최종 일관성을 회복합니다.

![2PC 없는 일관성 확보: Saga 정상 흐름과 보상 트랜잭션](img/eda-saga.svg)

Saga를 실무에서 안전하게 설계하려면 세 가지 규칙을 지키는 것이 핵심입니다.

1. **명시적인 중간 상태(Pending) 설계**: 주문 생성 직후 바로 `CONFIRMED`로 두지 않고 `PENDING` 상태로 저장합니다. 모든 단계가 끝났을 때 확정하고, 보상 시 `CANCELLED`로 전이시켜 사용자가 일시적 불일치를 오해하지 않게 합니다.
2. **Pivot Transaction(분기점) 인식**: 외부 송금 완료나 배송 출발처럼 **되돌리기 어렵거나 비용이 큰 단계(Pivot)**를 흐름의 가능한 뒤쪽에 배치합니다. Pivot 이전 단계는 취소·복구 가능한 보상 트랜잭션으로, Pivot 이후 단계는 반드시 성공할 때까지 재시도(Retryable)하도록 설계합니다.
3. **보상 트랜잭션의 멱등성 보장**: 보상 요청 자체도 네트워크 오류로 중복 전달될 수 있습니다. "이미 취소된 결제를 또 환불 요청해도 1번만 환불되는" 멱등한 보상이 필수입니다.

### Choreography Saga vs Orchestration Saga

| 구분 | Choreography Saga | Orchestration Saga |
|---|---|---|
| **구현 방식** | 각 서비스가 성공/실패 이벤트를 발행·구독해 다음 단계나 보상을 연쇄 실행 | Saga 오케스트레이터(예: 주문 서비스)가 상태 머신으로 단계 호출과 보상 지휘 |
| **장점** | 단계가 2~3개뿐이면 구조가 매우 가볍고 별도 조정자 불필요 | 전체 진행 상태·실패 지점·보상 이력이 한 테이블/코드에 명확히 남음 |
| **단점** | 4단계 이상이면 이벤트 순환 의존과 보상 순서 추적이 급격히 복잡해짐 | 오케스트레이터 상태 테이블 관리 필요 |
| **추천 기준** | 2~3단계의 단순한 흐름 | **3~4단계 이상이거나 보상 규칙이 중요한 핵심 도메인** |

단순화를 목표로 한다면, **보상이 얽힌 핵심 흐름은 Orchestration Saga로 상태 머신을 한곳에 두는 편**이 오히려 디버깅과 장애 대응이 훨씬 쉽습니다. 단, 처음부터 Temporal이나 Camunda 같은 무거운 전용 워크플로 엔진을 들이기보다 **DB 상태 컬럼 + Outbox + 단순 상태 전이 코드**로 시작해도 대부분의 실무 흐름을 충분히 제어할 수 있습니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>2PC (Two-Phase Commit)</strong>: 여러 DB에 걸쳐 Prepare(준비·잠금)와 Commit(확정) 2단계로 분산 트랜잭션의 원자성을 강제하는 프로토콜</li>
  <li><strong>Saga 패턴</strong>: 전역 락 대신 서비스별 로컬 트랜잭션을 순차 실행하고, 실패 시 보상 트랜잭션으로 일관성을 맞추는 분산 흐름 관리 패턴</li>
  <li><strong>보상 트랜잭션 (Compensating Transaction)</strong>: 이미 커밋된 로컬 트랜잭션의 업무적 효과를 취소·원복하는 역방향 트랜잭션(예: 결제 취소, 재고 복구)</li>
</ul>
</details>

---

## 7. Event Sourcing 없는 경량 CQRS

CQRS(Command and Query Responsibility Segregation)를 이야기하면 흔히 **Event Sourcing**이 세트처럼 따라옵니다. 하지만 둘은 완전히 독립된 패턴이며, **설계를 단순하게 유지하려면 의도적으로 분리해 써야 합니다.**

### 선택하지 않는 기술: Event Sourcing

**Event Sourcing**은 DB에 엔티티의 "현재 상태(`balance = 50000`)"를 덮어쓰는 대신, 상태 변화를 만든 **모든 이벤트(`AccountOpened`, `Deposited +70000`, `Withdrawn -20000`)를 Append-only 이벤트 스토어에 영구 저장**하고, 필요할 때 이벤트를 처음부터 재생(Replay)해 현재 상태를 계산하는 방식입니다.

금융 원장, 회계 장부, 법적 규제 감사가 필수인 도메인이나 "과거 특정 시점의 상태를 완벽히 시간 여행(Time Travel)해야 하는" 초대규모 특수 시스템에서는 강력한 무기입니다. 하지만 **일반적인 서비스에 Event Sourcing을 도입하면 다음과 같은 오버엔지니어링 비용이 즉각 발생합니다.**

- **영구 스키마 호환과 업캐스팅(Upcasting)**: 2년 전 저장된 구버전 이벤트를 지금 코드가 여전히 읽어 재생할 수 있어야 하므로, 스키마가 바뀔 때마다 변환 레이어가 계속 쌓입니다.
- **스냅샷(Snapshot) 관리**: 이벤트가 수만 건 쌓인 엔티티를 매번 처음부터 재생할 수 없어 중간 스냅샷 저장·무효화 로직을 별도로 만들어야 합니다.
- **조회와 디버깅의 어려움**: 운영자가 SQL 한 줄로 "지금 이 주문 상태가 뭔지" 확인하거나, 잘못된 데이터를 긴급 보정하는 단순 작업조차 크게 복잡해집니다.
- **개인정보 삭제(GDPR 등) 충돌**: Append-only 원칙과 "사용자 탈퇴 시 개인정보 영구 파기" 요구사항이 정면으로 부딪혀 암호화 키 폐기(Crypto-shredding) 같은 추가 장치가 필요합니다.

> **요약**: 대부분의 서비스에서 필요한 감사 이력은 별도의 간단한 `audit_logs` 테이블로 충분합니다. Event Sourcing은 "정말 이벤트 로그 자체가 원천 데이터여야 하는가?"에 확신이 있을 때만 선택해야 합니다.

### 정석 해법: 기존 CRUD DB + 경량 CQRS

반대로 쓰기 트랜잭션이 몰리는 정규화 운영 DB에 관리자 대시보드, 다중 조인 목록, 복잡한 검색·집계 쿼리를 그대로 쏟아붓는 것은 **언더엔지니어링**입니다. 조회 쿼리 하나가 테이블 락과 CPU를 점유해 핵심 결제·주문 쓰기까지 느려집니다.

이때 가장 실용적인 해법이 **Event Sourcing 없는 경량 CQRS**입니다.

![Event Sourcing 없는 경량 CQRS 아키텍처](img/eda-lightweight-cqrs.svg)

1. **Write Side (쓰기 경로)**: 익숙한 관계형 DB(PostgreSQL, MySQL 등)에 **현재 상태를 그대로 CRUD로 저장**합니다. 도메인 규칙 검증과 정합성 관리는 기존 방식처럼 단순하게 유지하면서, 변경이 일어날 때만 **Outbox**로 이벤트를 발행합니다.
2. **Read Side (읽기 경로)**: 별도의 Projection Consumer가 이벤트를 구독해 **조회 화면에 딱 맞게 미리 조합한 읽기 모델**(비정규화 조회 테이블, Redis 캐시, OpenSearch/Elasticsearch 검색 인덱스 등)을 비동기로 갱신합니다.
3. **부분 적용 원칙**: 모든 API를 CQRS로 나눌 필요가 없습니다. 단순 단건 조회나 쓰기 직후 강한 일관성이 필요한 화면은 **기존 쓰기 DB(또는 Read Replica)를 그대로 읽고**, 실제로 조인이 무겁거나 읽기 트래픽이 압도적으로 큰 화면(주문 목록 검색, 통계 대시보드, 상품 피드 등)에만 선택적으로 경량 CQRS를 적용합니다.

| 조회 상황 | 권장 방식 | 이유 |
|---|---|---|
| 단순 단건 조회 · 수정 직후 즉시 확인 필수 | **쓰기 DB 직접 조회** (또는 Read Replica) | 최종 일관성 지연을 감수할 이유 없음 (CQRS 도입 시 오버) |
| 다중 서비스 데이터 조합 · 검색 · 대시보드 집계 | **이벤트 기반 경량 CQRS (읽기 모델 분리)** | 쓰기 DB 부하 격리 · 조인 없는 빠른 응답 |
| 모든 상태 변화의 법적 원장 · 과거 시점 완벽 재현 필수 | Event Sourcing 검토 (특수 영역 한정) | 일반 서비스에서는 복잡도 대비 실익 부족 |

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>CQRS (Command Query Responsibility Segregation)</strong>: 상태를 변경하는 쓰기(Command) 모델과 데이터를 읽어오는 조회(Query) 모델을 분리해 각각 최적화하는 패턴</li>
  <li><strong>Event Sourcing</strong>: 현재 상태 대신 모든 상태 변경 이벤트를 불변 로그로 저장하고, 이를 재생해 상태를 복원하는 데이터 영속화 패턴</li>
  <li><strong>Projection (투영)</strong>: 발행된 이벤트를 소비해 특정 조회 화면이나 검색에 최적화된 읽기 전용 뷰를 생성·갱신하는 처리 과정</li>
</ul>
</details>

---

## 8. 도구 선택과 설계 단순화 체크리스트

아키텍처뿐 아니라 **도구와 운영 장치**에서도 언더엔지니어링과 오버엔지니어링의 경계를 분명히 해야 합니다.

### 주요 메시지 브로커 비교 — 규모에 맞는 최소 도구 고르기

| 브로커 | 핵심 강점 | 운영 부담 | 추천 상황 |
|---|---|---|---|
| **AWS SQS + SNS** | 완전 관리형(서버리스), 설정·장애 대응 최소, DLQ 기본 내장 | **가장 낮음** | AWS 환경의 대다수 초기~중규모 팀 (가장 단순한 출발점) |
| **RabbitMQ** | 유연한 라우팅(Exchange), 작업 큐·지연 재시도·DLQ 구성 용이 | 중간 | 복잡한 라우팅이 필요하거나 클라우드 종속을 피하려는 팀 |
| **Redis Streams** | 기존 Redis 인프라 재활용, 가볍고 빠른 도입 | 낮음~중간 | 이미 Redis를 운영 중이며 가벼운 비동기 처리가 필요할 때 *(영속성 한계 주의)* |
| **Apache Kafka** | 초고처리량, 파티션 단위 순서 보장, 장기 보관 및 리플레이(Replay) | **높음** (관리형 MSK/Confluent 권장) | 대용량 이벤트 스트리밍, 다수 팀의 다중 구독, 과거 이벤트 재처리가 필수일 때 |

- **오버엔지니어링**: 하루 몇만 건 수준인데 "나중을 위해" 자체 호스팅 Kafka 클러스터 + ZooKeeper/KRaft + Schema Registry + Debezium 풀스택부터 까는 경우. 비즈니스 기능보다 인프라 운영에 팀 시간을 더 쓰게 됩니다.
- **언더엔지니어링**: 트래픽과 소비자가 계속 늘어나는데 브로커 없이 DB 테이블 폴링과 크론잡으로만 모든 비동기 작업을 버티다 DB 커넥션과 I/O가 터지는 경우.

### 최소 운영 가드레일 2가지

EDA를 단순하게 운영하더라도 아래 두 가지는 처음부터 반드시 챙겨야 장애 대응이 가능합니다.

1. **하위 호환 중심 스키마 규칙**: 거창한 중앙 Schema Registry를 처음부터 두지 않더라도, **"새 필드는 Optional로 추가만 하고, 기존 필드 삭제·이름 변경·타입 변경은 금지(Expand & Contract)"**라는 팀 규칙 하나만으로 배포 충돌 대부분을 막을 수 있습니다.
2. **Correlation ID 기반 분산 추적**: 최초 요청에서 생성한 `correlation_id`(와 직전 이벤트를 가리키는 `causation_id`)를 모든 이벤트 헤더와 로그에 실어 보냅니다. 비동기 흐름에서 이 ID 하나만 검색해도 "한 주문이 어떤 서비스들을 거쳐 어디서 실패했는지" 한 번에 이어서 볼 수 있습니다. Outbox·브로커 경계를 넘는 W3C `traceparent` 전파와 OpenTelemetry 계측은 [관측성과 분산 추적 기초 정리](../observability/basics.md)에서 자세히 다룹니다.

### 최종 판단: 지금 단순하게 시작하고, 언제 승격할 것인가

시스템이 극단적으로 커지기 전까지는 **단순한 정석(상태 DB + Outbox Polling + Saga + 경량 CQRS + 멱등성/DLQ)**으로 출발하고, **명확한 병목 신호가 관측될 때만** 무거운 기술로 단계적 승격하는 것이 가장 비용 효율적입니다.

![적정 기본값에서 실제 병목 신호에 따른 단계적 승격 흐름도](img/eda-escalation-flow.svg)

| 현재 단계 (적정 단순화) | 다음 단계로 승격할 실제 신호 (이때 비로소 도입) | 승격 대상 기술 |
|---|---|---|
| Outbox + **Polling Publisher** | DB 폴링 쿼리가 CPU/IOPS 병목이 되거나 수십 ms 저지연이 필수일 때 | **CDC (Debezium 등)** |
| **SQS/SNS · RabbitMQ** | 초당 수만 건 이상 스트리밍, 다수 팀의 대량 리플레이가 필요할 때 | **관리형 Kafka (MSK 등)** |
| **DB 상태 머신 기반 Saga** | 수십 단계·장기 대기(며칠 단위)·복잡한 분기 워크플로가 급증할 때 | **전용 워크플로 엔진 (Temporal 등)** |
| **상태 DB + 경량 CQRS** | 법적 감사 원장, 과거 임의 시점 완벽 복원이 핵심 비즈니스 요건일 때 | **Event Sourcing** (해당 도메인 한정) |

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Expand &amp; Contract</strong>: 스키마 변경 시 새 필드를 먼저 추가(Expand)해 구·신버전이 공존하게 한 뒤, 모든 소비자가 전환되면 구 필드를 제거(Contract)하는 무중단 진화 전략</li>
  <li><strong>Correlation ID</strong>: 하나의 사용자 요청에서 파생된 여러 비동기 이벤트와 로그를 하나로 묶어 추적하기 위한 공통 식별자</li>
  <li><strong>Causation ID</strong>: 현재 이벤트를 직접 유발한 직전 이벤트(또는 커맨드)의 식별자로, 이벤트 간 인과 사슬을 파악할 때 사용</li>
</ul>
</details>

---

## 9. 마무리

좋은 EDA 설계는 교과서의 모든 패턴을 다 넣는 것이 아니라, **운영 사고를 부르는 언더엔지니어링(Dual Write 방치·멱등성 부재·무계획 체이닝)은 확실히 막고, 팀이 감당하기 어려운 오버엔지니어링(2PC·전면 Event Sourcing·조기 풀스택)은 과감히 덜어내는 것**에서 시작됩니다.

- **최소 기본값**: 상태 DB + Transactional Outbox(Polling Publisher) + 멱등성·DLQ + DB 상태 머신 기반 Saga + 경량 CQRS
- **단계적 승격**: 실제 병목 신호가 관측될 때만 CDC, 관리형 Kafka, 전용 워크플로 엔진, Event Sourcing으로 확장
- **연계 설계**: 이벤트 발행 경계와 도메인 모델은 [DDD 전술 설계와 실무 적용](../ddd/tactical.md), 포트·어댑터 격리는 [의존성과 경계 설계](../architecture/di-hexagonal-clean.md), 비동기 구간 추적은 [관측성과 분산 추적 기초 정리](../observability/basics.md)와 맞물려 동작합니다.
