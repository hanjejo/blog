---
title: "DDD 전술 설계와 실무 적용: Entity·VO·Aggregate·Outbox·헥사고날"
description: 바운디드 컨텍스트 내부를 구현하는 Entity, Value Object, Aggregate, 도메인 이벤트와 Outbox, 헥사고날 아키텍처, 그리고 실무 도입 기준을 코드 예시와 함께 정리합니다.
updated: "2026-12-29 12:28"
tags:
  - DDD
series_order: 2
---

# DDD 전술 설계와 실무 적용: Entity·VO·Aggregate·Outbox·헥사고날

## 목차
{: .no_toc }

* 목차
{:toc}

## 1. 전략에서 전술로: 바운디드 컨텍스트 내부 지도

전략 설계로 핵심 바운디드 컨텍스트의 경계를 잘라냈다면, 이제 **그 경계 내부를 어떤 코드 구조와 트랜잭션 단위로 구현할 것인가**가 전술 설계(Tactical Design)의 영역입니다.

![바운디드 컨텍스트 내부 전술 빌딩 블록 전체 조립도](img/ddd-tactical-overview.svg)

요청 하나가 컨텍스트 내부를 흐르는 큰 그림은 단순합니다.

1. **Application Service**가 요청을 받아 리포지토리에서 애그리거트를 불러오고 트랜잭션을 엽니다. (업무 규칙을 직접 계산하지 않고 흐름만 조율합니다.)
2. **Aggregate(Entity + Value Object)**와 필요 시 **Domain Service**가 핵심 업무 규칙과 불변식을 검증하고 상태를 변경합니다.
3. 변경된 애그리거트를 **Repository**로 저장하고, 외부로 알려야 할 사실은 **Domain Event**로 기록해 커밋 후 비동기 전파합니다.

이 글은 이 조립도를 **① 핵심 모델 부품(2~4절) → ② 경계 밖 전파와 아키텍처 격리(5~6절) → ③ 실무 도입 기준과 함정(7절)** 순서로 하나씩 코드와 함께 풀어냅니다.

---

## 2. 엔티티(Entity) vs 값 객체(Value Object)

도메인 객체를 설계할 때 가장 먼저 구분해야 할 기준은 **"이 개념을 ID로 계속 추적해야 하는가, 아니면 값 자체가 곧 정체성인가?"**입니다.

![엔티티와 값 객체의 동작 대조](img/ddd-entity-vs-vo.svg)

| 구분 | 엔티티 (Entity) | 값 객체 (Value Object, VO) |
|---|---|---|
| **동등성 기준** | 식별자(`id`)가 같으면 속성이 달라도 같은 객체 | 모든 속성 값이 같으면 같은 객체 (`id` 없음) |
| **가변성** | 생명주기 동안 상태 전이(예: 결제 → 출고 → 취소) | **불변(Immutable)** — 변경이 필요하면 새 인스턴스로 교체 |
| **핵심 역할** | 업무 상태와 불변식(규칙)의 주체 | 유효성 검증·연산 규칙을 캡슐화해 원시 타입 남용 방지 |
| **예시** | `Order`, `Member`, `Shipment`, `Payment` | `Money`, `Address`, `DateRange`, `Email`, `Quantity` |

### 코드 예시: `Money` 값 객체로 원시 타입 집착(Primitive Obsession) 없애기

금액을 단순 `number`로 들고 다니면 음수 금액, 원화(KRW)와 달러(USD)를 실수로 더하는 버그가 서비스 곳곳에 퍼집니다. `Money` 값 객체 안에 규칙을 가두면 **생성 시점부터 잘못된 값이 존재할 수 없게** 됩니다.

```typescript
export type Currency = 'KRW' | 'USD';

export class Money {
  private constructor(
    public readonly amount: number,
    public readonly currency: Currency
  ) {}

  // 생성 진입점에서 음수·NaN 같은 잘못된 금액을 원천 차단한다.
  static of(amount: number, currency: Currency): Money {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error(`금액은 0 이상의 유한한 숫자여야 합니다: ${amount}`);
    }
    return new Money(amount, currency);
  }

  static krw(amount: number): Money {
    return Money.of(amount, 'KRW');
  }

  // 기존 객체를 변경하지 않고 통화 일치 검증 후 새 Money 인스턴스를 반환한다.
  add(other: Money): Money {
    this.assertSameCurrency(other);
    return Money.of(this.amount + other.amount, this.currency);
  }

  subtract(other: Money): Money {
    this.assertSameCurrency(other);
    return Money.of(this.amount - other.amount, this.currency);
  }

  multiply(factor: number): Money {
    return Money.of(Math.floor(this.amount * factor), this.currency);
  }

  // 값 객체는 ID가 아닌 속성 값 전체로 동등성을 비교한다.
  equals(other: Money): boolean {
    return this.amount === other.amount && this.currency === other.currency;
  }

  private assertSameCurrency(other: Money): void {
    if (this.currency !== other.currency) {
      throw new Error(`서로 다른 통화는 연산할 수 없습니다: ${this.currency} vs ${other.currency}`);
    }
  }
}
```

### 빈약한 도메인 모델(Anemic) vs 풍부한 도메인 모델(Rich)

엔티티에 `getter`/`setter`만 두고 모든 `if` 분기를 서비스 계층에 몰아넣는 패턴을 **빈약한 도메인 모델(Anemic Domain Model)**이라 합니다. 반대로 상태 변경 메서드와 검증 규칙을 엔티티 스스로 갖게 하면, 어떤 서비스에서 호출해도 업무 규칙을 우회할 수 없게 됩니다.

```typescript
// ❌ 빈약한 도메인 모델: 외부에서 아무 곳이나 status를 바꿀 수 있어 규칙이 누락되기 쉽다.
order.status = 'CANCELLED';

// ✅ 풍부한 도메인 모델: "이미 출고된 주문은 취소 불가" 규칙이 Order 스스로에게 강제된다.
order.cancel('고객 단순 변심', clock.now());
```

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>원시 타입 집착 (Primitive Obsession)</strong>: 금액·이메일·주소·기간처럼 고유 규칙이 있는 개념을 <code>string</code>, <code>number</code>로 그대로 두어 검증 코드가 중복·누락되는 코드 냄새</li>
  <li><strong>빈약한 도메인 모델 (Anemic Domain Model)</strong>: 도메인 객체가 데이터 필드와 getter/setter만 갖고 비즈니스 로직은 전부 외부 Service에 흩어져 있는 안티패턴</li>
</ul>
</details>

---

## 3. 애그리거트(Aggregate)와 트랜잭션 경계

전술 설계에서 가장 중요하고 실무 난이도가 높은 개념이 **애그리거트(Aggregate)**입니다. 애그리거트는 **항상 함께 일관성(불변식, Invariant)을 지켜야 하는 엔티티와 값 객체의 묶음**이며, **단일 트랜잭션의 경계**입니다.

![거대 애그리거트 락 경합과 ID 참조로 분리된 애그리거트 경계 비교](img/ddd-aggregate-boundary.svg)

### 애그리거트 설계 4원칙

1. **진짜 불변식만 작게 묶는다**: `Order`와 `OrderLine[]`은 *"주문 총액은 항상 항목 합계와 일치하고, 출고 후에는 항목을 바꿀 수 없다"*는 불변식을 공유하므로 한 애그리거트입니다. 반면 `Customer`나 `Coupon`까지 한 객체 그래프에 묶으면 동시 요청 시 락 경합과 과다 로딩이 터집니다.
2. **외부에서는 오직 애그리거트 루트(Root)만 호출한다**: 외부 코드가 `order.lines.push(...)`처럼 내부 컬렉션을 직접 조작하면 `totalAmount` 불변식이 깨집니다. 반드시 `order.addLine(...)`처럼 루트의 메서드를 통해서만 변경합니다.
3. **다른 애그리거트는 객체 참조 대신 ID로 참조한다**: `Order`가 `Customer` 객체 전체를 품지 않고 `customerId: CustomerId`만 가집니다.
4. **1 트랜잭션 = 1 애그리거트**: 한 번의 DB 트랜잭션에서는 원칙적으로 애그리거트 하나만 수정합니다. 다른 애그리거트(예: 재고 차감, 쿠폰 사용)의 변경은 도메인 이벤트로 이어갑니다.

### 코드 예시: 불변식을 스스로 지키는 `Order` 애그리거트 루트

```typescript
export type OrderStatus = 'PENDING' | 'PAID' | 'SHIPPED' | 'CANCELLED';

export interface OrderDomainEvent {
  readonly type: 'OrderCancelled';
  readonly eventId: string;
  readonly orderId: string;
  readonly reason: string;
  readonly occurredAt: Date;
}

export class OrderLine {
  constructor(
    public readonly productId: string,
    public readonly unitPrice: Money,
    public readonly quantity: number
  ) {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error('주문 수량은 1 이상의 정수여야 합니다.');
    }
  }

  lineTotal(): Money {
    return this.unitPrice.multiply(this.quantity);
  }
}

export class Order {
  private readonly lines: OrderLine[];
  private readonly pendingEvents: OrderDomainEvent[] = [];

  private constructor(
    public readonly id: string,
    public readonly customerId: string, // 타 애그리거트는 객체 대신 ID로 참조
    private status: OrderStatus,
    lines: OrderLine[]
  ) {
    if (lines.length === 0) {
      throw new Error('주문에는 최소 1개 이상의 항목이 있어야 합니다.');
    }
    this.lines = [...lines];
  }

  static create(id: string, customerId: string, lines: OrderLine[]): Order {
    return new Order(id, customerId, 'PENDING', lines);
  }

  // 내부 항목 합계를 루트가 직접 계산해 총액 불변식을 보장한다.
  totalAmount(): Money {
    return this.lines.reduce(
      (sum, line) => sum.add(line.lineTotal()),
      Money.krw(0)
    );
  }

  // 외부에서 배열을 변조할 수 없도록 읽기 전용 복사본만 노출한다.
  getLines(): readonly OrderLine[] {
    return [...this.lines];
  }

  // 상태 전이 불변식 검증과 도메인 이벤트 기록을 루트 안에서 원자적으로 처리한다.
  cancel(reason: string, eventId: string, now: Date): void {
    if (this.status === 'SHIPPED') {
      throw new Error('이미 출고된 주문은 취소할 수 없습니다.');
    }
    if (this.status === 'CANCELLED') {
      return; // 멱등 처리: 이미 취소된 주문이면 중복 이벤트를 만들지 않는다.
    }

    this.status = 'CANCELLED';
    this.pendingEvents.push({
      type: 'OrderCancelled',
      eventId,
      orderId: this.id,
      reason,
      occurredAt: now
    });
  }

  // 저장·Outbox 적재 시 누적된 도메인 이벤트를 꺼내고 비운다.
  pullDomainEvents(): OrderDomainEvent[] {
    return this.pendingEvents.splice(0, this.pendingEvents.length);
  }
}
```

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>불변식 (Invariant)</strong>: 객체가 어떤 연산을 거치더라도 항상 참이어야 하는 핵심 비즈니스 규칙(예: 주문 총액 = 주문 항목 합계)</li>
  <li><strong>애그리거트 루트 (Aggregate Root)</strong>: 애그리거트 내부의 모든 변경 요청을 유일하게 받아들이고 불변식을 강제하는 대표 엔티티</li>
  <li><strong>낙관적 락 (Optimistic Lock)</strong>: 버전 번호(<code>version</code>) 컬럼으로 동시 수정을 감지해 충돌 시 재시도·실패시키는 동시성 제어 방식</li>
</ul>
</details>

---

## 4. 도메인 서비스 · 리포지토리 · 팩토리

애그리거트와 값 객체만으로 모든 업무 로직이 자연스럽게 들어맞지는 않습니다. 이때 역할을 깔끔하게 나누어 주는 세 가지 보조 빌딩 블록을 씁니다.

- **도메인 서비스 (Domain Service)**: 특정 엔티티 한 곳에 억지로 넣기 어색한 **여러 도메인 객체·정책에 걸친 순수 비즈니스 계산**을 담습니다(예: 회원 등급 + 쿠폰 + 프로모션 기간을 조합한 `DiscountCalculator`). 상태를 갖지 않는(Stateless) 순수 도메인 로직이며, DB 트랜잭션을 다루는 Application Service와 구분됩니다.
- **리포지토리 (Repository)**: 애그리거트 루트 단위로 조회·저장하는 **컬렉션 같은 추상 인터페이스(Port)**입니다. `OrderLineRepository`처럼 내부 자식 엔티티용 리포지토리를 따로 만들지 않고, 오직 루트(`OrderRepository`) 단위로만 영속화합니다.
- **팩토리 (Factory)**: 생성 규칙이나 초기 조합이 복잡한 애그리거트 생성을 캡슐화합니다(간단하면 `Order.create(...)` 같은 정적 팩토리 메서드로 충분합니다).

```typescript
// 도메인 서비스: 여러 정책(등급·쿠폰)이 얽힌 순수 할인 계산을 담당한다(외부 I/O 없음).
export interface DiscountPolicy {
  calculateDiscount(orderTotal: Money, customerTier: 'BASIC' | 'VIP'): Money;
}

export class TierDiscountPolicy implements DiscountPolicy {
  calculateDiscount(orderTotal: Money, customerTier: 'BASIC' | 'VIP'): Money {
    const rate = customerTier === 'VIP' ? 0.1 : 0;
    return orderTotal.multiply(rate);
  }
}

// 리포지토리 Port: 도메인 계층은 인터페이스만 정의하고, SQL/ORM 구현은 인프라 어댑터에 둔다.
export interface OrderRepository {
  findById(orderId: string): Promise<Order | null>;
  saveWithOutbox(order: Order, events: readonly OrderDomainEvent[]): Promise<void>;
}
```

---

## 5. 도메인 이벤트와 결과적 일관성 (Eventual Consistency)

주문이 취소되면 ① 주문 상태 변경, ② PG 결제 환불, ③ 재고 복구, ④ 고객 알림 발송이 함께 일어나야 합니다. 만약 **주문 DB 트랜잭션 안에서 외부 PG 환불 API나 메시지 브로커를 직접 호출**하면 어떻게 될까요?

- PG API가 5초 지연되는 동안 DB 커넥션과 테이블 락이 그대로 묶여 장애로 번집니다.
- PG 환불은 성공했는데 마지막 DB 커밋이 실패(또는 그 반대)하면 돈과 주문 상태가 영구적으로 어긋납니다.

![분산 트랜잭션 결합과 Transactional Outbox 비동기 이벤트 전파 비교](img/ddd-outbox-eventual.svg)

이를 푸는 표준 실무 패턴이 **Transactional Outbox(트랜잭셔널 아웃박스)**와 **결과적 일관성(Eventual Consistency)**입니다.

1. **로컬 DB 원자 커밋**: `orders` 테이블 업데이트와 `outbox_events` 테이블 `INSERT`만 **같은 로컬 DB 트랜잭션** 안에서 함께 커밋합니다. (외부 네트워크 I/O는 트랜잭션 안에 절대 넣지 않습니다.)
2. **커밋 후 비동기 릴레이**: 별도 워커(또는 CDC)가 `outbox_events`에서 미발행 이벤트를 읽어 메시지 브로커(Kafka, SQS 등)로 발행합니다.
3. **멱등(Idempotent) 소비자**: 최소 1회(At-least-once) 전달 특성상 같은 이벤트가 중복 도착할 수 있으므로, 결제·재고 컨텍스트는 `eventId`를 기준으로 이미 처리한 이벤트인지 검사해 중복 환불·중복 복구를 막습니다.

### 코드 예시: Application Service + Outbox + 멱등 이벤트 핸들러

```typescript
// 1. Application Service: 트랜잭션 안에서 외부 I/O 없이 애그리거트 + Outbox만 원자 저장한다.
export class CancelOrderUseCase {
  constructor(
    private readonly orderRepo: OrderRepository,
    private readonly clock: () => Date,
    private readonly idGen: () => string
  ) {}

  async execute(orderId: string, reason: string): Promise<void> {
    // 주문 애그리거트를 조회해 존재 여부를 확인한다.
    const order = await this.orderRepo.findById(orderId);
    if (!order) {
      throw new Error(`주문을 찾을 수 없습니다: ${orderId}`);
    }

    // 도메인 객체 스스로 취소 불변식을 검증하고 OrderCancelled 이벤트를 누적한다.
    order.cancel(reason, this.idGen(), this.clock());
    const events = order.pullDomainEvents();

    // 주문 변경과 Outbox 이벤트 적재를 단일 로컬 DB 트랜잭션으로 커밋한다.
    await this.orderRepo.saveWithOutbox(order, events);
  }
}

// 2. Downstream 소비자(결제 컨텍스트): eventId 기반 멱등 처리로 중복 환불을 방지한다.
export class RefundOnOrderCancelledHandler {
  constructor(
    private readonly processedEventStore: { exists(id: string): Promise<boolean>; mark(id: string): Promise<void> },
    private readonly paymentGateway: { refund(orderId: string): Promise<void> }
  ) {}

  async handle(event: OrderDomainEvent): Promise<void> {
    // 이미 처리한 이벤트면 즉시 반환해 중복 환불을 차단한다.
    if (await this.processedEventStore.exists(event.eventId)) {
      return;
    }

    await this.paymentGateway.refund(event.orderId);
    await this.processedEventStore.mark(event.eventId);
  }
}
```

Outbox Relay(Polling vs CDC), 멱등성·DLQ, Saga 보상 트랜잭션 등 비동기 이벤트 파이프라인 운영의 실무 기준은 [실용적 EDA 정리: Outbox·Saga·경량 CQRS로 설계 단순화하기](../eda/eda.md)에서 이어서 다룹니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>결과적 일관성 (Eventual Consistency)</strong>: 모든 컨텍스트가 같은 밀리초에 동기 일치하지는 않지만, 비동기 이벤트 전파를 거쳐 결국 일관된 상태에 수렴하는 모델</li>
  <li><strong>Transactional Outbox</strong>: 도메인 상태 변경과 발행할 이벤트를 같은 DB 트랜잭션의 Outbox 테이블에 함께 커밋한 뒤, 커밋 후 비동기로 브로커에 전달하는 패턴</li>
  <li><strong>멱등성 (Idempotency)</strong>: 동일한 이벤트나 요청을 여러 번 처리해도 한 번 처리한 것과 같은 최종 결과를 보장하는 성질</li>
</ul>
</details>

---

## 6. 아키텍처 결합: 레이어드 vs 헥사고날 (포트·어댑터)

전술 설계로 깨끗한 도메인 모델을 만들어 두었는데, `Order` 클래스가 특정 ORM 데코레이터나 DB 스키마 구조에 강하게 묶여 있으면 도메인 로직을 바꿀 때마다 DB와 테스트가 발목을 잡습니다.

![전통 레이어드 아키텍처와 헥사고날 포트·어댑터 의존성 방향 비교](img/ddd-layered-vs-hexagonal.svg)

**헥사고날 아키텍처(Hexagonal Architecture, 포트와 어댑터)**는 **의존성 역전 원칙(DIP)**으로 화살표 방향을 뒤집습니다.

- **전통 레이어드**: `Controller → Domain/Service → DB/ORM` (도메인이 인프라에 종속)
- **헥사고날**: `HTTP 어댑터 → [도메인 코어 + Port 인터페이스] ← DB/외부 어댑터` (모든 외부 기술이 도메인의 Port를 구현)

이 구조의 가장 큰 실무 이점은 **DB·네트워크 없이도 핵심 도메인 유스케이스를 밀리초 단위로 검증할 수 있는 테스트 용이성**입니다. 레이어드에서 헥사고날·클린 아키텍처로 넘어가는 적정 균형점과 단계적 승격 기준은 [의존성과 경계 설계: DI·헥사고날·클린 아키텍처](../architecture/di-hexagonal-clean.md)에서 자세히 다룹니다.

### 코드 예시: In-Memory Fake Port로 DB 없이 유스케이스 테스트하기

```typescript
// In-Memory Fake 어댑터: 실제 DB 대신 메모리 Map으로 OrderRepository Port를 구현한다.
class InMemoryOrderRepository implements OrderRepository {
  readonly orders = new Map<string, Order>();
  readonly outbox: OrderDomainEvent[] = [];

  async findById(orderId: string): Promise<Order | null> {
    return this.orders.get(orderId) ?? null;
  }

  async saveWithOutbox(order: Order, events: readonly OrderDomainEvent[]): Promise<void> {
    this.orders.set(order.id, order);
    this.outbox.push(...events);
  }
}

// 테스트: 시간(clock)과 ID(idGen)까지 주입해 외부 환경 없이 결정론적으로 검증한다.
async function testCancelOrderStoresOutboxEvent() {
  // Arrange: 주문 1건과 In-Memory Fake 저장소, 고정 시간/ID를 준비한다.
  const repo = new InMemoryOrderRepository();
  const order = Order.create('ord-1', 'cust-9', [new OrderLine('sku-1', Money.krw(15000), 2)]);
  await repo.saveWithOutbox(order, []);
  const useCase = new CancelOrderUseCase(repo, () => new Date('2026-12-27T00:00:00Z'), () => 'evt-1');

  // Act: 주문 취소 유스케이스를 실행한다.
  await useCase.execute('ord-1', '고객 요청');

  // Assert: Outbox에 OrderCancelled 이벤트 1건이 정확히 기록되었는지 확인한다.
  if (repo.outbox.length !== 1 || repo.outbox[0].eventId !== 'evt-1') {
    throw new Error('Outbox 이벤트 적재 검증 실패');
  }
}
```

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>헥사고날 아키텍처 (Hexagonal Architecture)</strong>: 비즈니스 도메인을 중앙에 두고 HTTP·DB·메시지 큐 같은 외부 기술을 포트(인터페이스)와 어댑터(구현체)로 분리하는 구조</li>
  <li><strong>DIP (Dependency Inversion Principle, 의존성 역전)</strong>: 고수준 도메인 모듈이 저수준 인프라 구현에 의존하지 않고, 양쪽 모두 추상 인터페이스(Port)에 의존하게 만드는 원칙</li>
</ul>
</details>

---

## 7. 도입 기준과 전술 설계에서 자주 실패하는 지점

전술 DDD는 강력한 만큼 보일러플레이트(매퍼, 포트, 값 객체) 비용도 따릅니다. **언제 쓰고 언제 쓰지 말아야 하는지** 기준을 분명히 잡는 것이 실무의 핵심입니다.

![도메인 복잡도에 따른 CRUD·전략 DDD·전술 DDD 도입 선택 흐름도](img/ddd-adoption-decision.svg)

### 실무에서 자주 빠지는 전술 설계 함정 4가지

- **단순 CRUD까지 헥사고날 + VO 풀세트 강제**: 조회·입력 위주의 어드민 API에 포트·어댑터·매퍼 5개 파일을 만들면 생산성만 떨어집니다. **전략 설계(언어·경계)는 넓게, 전술 설계는 핵심 서브도메인(Core)에만 선별 적용**합니다.
- **ORM 엔티티와 도메인 모델을 무조건 분리하거나, 반대로 무조건 합치는 극단**: 도메인 규칙이 아주 복잡하고 스키마와 괴리가 크다면 영속성 모델(DB Entity)과 도메인 모델을 분리해 매핑합니다. 반면 초기 단계나 구조가 단순하다면 ORM 엔티티 안에 도메인 메서드를 응집하되 외부 setter만 막는 실용적 타협도 유효합니다.
- **조회(Read)까지 무거운 애그리거트로 처리**: 주문 목록 대시보드처럼 여러 테이블을 조인해 읽기만 하는 화면에 애그리거트 전체를 로딩하면 성능이 급격히 떨어집니다. 쓰기(Command)는 애그리거트로 불변식을 지키고, 복잡한 조회(Query)는 전용 Read Model/SQL 쿼리로 바로 읽는 **가벼운 CQRS 분리**가 실무 정석입니다.
- **도메인 모델 없이 테스트를 Mock으로만 채움**: `Repository`나 `Policy`를 전부 `mock`으로 뭉개면 구현 세부사항에 묶인 깨지기 쉬운 테스트가 됩니다. 순수 도메인 객체(`Order`, `Money`) 단위 테스트 + In-Memory Fake 어댑터 기반 유스케이스 테스트를 기본으로 삼아야 리팩토링에 강합니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>CQRS (Command Query Responsibility Segregation)</strong>: 상태를 변경하는 쓰기 모델(Command · 애그리거트)과 화면 표시용 읽기 모델(Query · 전용 조회 SQL)을 분리하는 패턴</li>
</ul>
</details>

---

## 8. 마무리

DDD 전술 설계의 목표는 패턴 이름을 다 써보는 것이 아니라, **핵심 비즈니스 규칙이 코드 안에서 스스로 보호되고, 외부 기술 변화에도 흔들리지 않게 만드는 것**입니다.

- **Entity · Value Object**: 원시 타입 대신 불변 값 객체로 규칙을 가두고, 엔티티가 스스로 상태 전이 불변식을 지키게 합니다.
- **Aggregate**: "같이 원자적으로 지켜야 할 불변식"만 작게 묶고, 바깥은 ID 참조와 `Transactional Outbox` 이벤트로 느슨하게 연결합니다.
- **Hexagonal (Port · Adapter)**: 의존성 화살표를 도메인 안쪽으로 뒤집어 DB·외부 API 없이도 빠르고 단단하게 검증합니다.

전략 설계([1편](basics.md))로 **경계**를 잡고, 전술 설계(2편)로 **핵심 경계 내부**를 단단히 채우되, 단순한 영역은 과감히 단순하게 남겨 두는 균형이 실무 DDD의 완성입니다.
