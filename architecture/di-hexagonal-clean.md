---
title: "의존성과 경계 설계: DI·헥사고날·클린 아키텍처"
description: DI, 헥사고날 아키텍처, 클린 아키텍처의 연결 관계와 언더엔지니어링·오버엔지니어링 사이에서 경계를 나누는 실무 기준을 정리합니다.
updated: "2026-12-29 12:41"
tags:
  - 아키텍처
related:
  - testing/practical.html
  - ddd/tactical.html
  - eda/eda.html
---

# 의존성과 경계 설계: DI·헥사고날·클린 아키텍처

## 목차
{: .no_toc }

* 목차
{:toc}

## 1. 왜 의존성과 경계가 중요한가

소프트웨어 초기에는 컨트롤러에서 DB 쿼리를 부르고 외부 결제 API를 바로 호출해도 아무 문제가 없어 보입니다. 하지만 기능이 쌓이고 요구사항이 바뀌기 시작하면, **외부 기술(DB 스키마, ORM, 결제 SDK, 프레임워크)의 변경이 핵심 비즈니스 로직까지 그대로 번지는 강한 결합**이 발목을 잡습니다.

가장 먼저 드러나는 증상은 **테스트 불가**입니다. 할인 계산 로직 하나를 검증하려고 DB를 띄우고, 외부 PG API 키를 세팅하고, `Date.now()`를 우회해야 한다면 팀은 자연스럽게 테스트 작성을 포기하게 됩니다.

**DI(의존성 주입) · 헥사고날 아키텍처 · 클린 아키텍처**는 서로 별개의 유행어가 아니라, **"의존성 방향을 제어해 핵심 비즈니스 로직을 외부 기술로부터 지킨다"**는 하나의 뿌리에서 단계적으로 확장된 개념입니다.

> **DI는 의존성을 밖에서 갈아 끼우는 최소 기법이고, 헥사고날은 이를 외부 I/O 경계 전체로 확장한 구조이며, 클린 아키텍처는 내부 계층까지 더 촘촘하게 나눈 모델이다.**

![DI, 헥사고날, 클린 아키텍처의 포함 확장 관계와 언더·적정·오버엔지니어링 스펙트럼](img/arch-landscape-spectrum.svg)

### 언더엔지니어링 vs 적정 균형점 vs 오버엔지니어링

이 영역 역시 [실용적 EDA 정리](../eda/eda.md)와 마찬가지로 두 극단을 피하는 것이 핵심입니다.

| 구분 | 코드의 모습 | 결과 |
|---|---|---|
| **언더엔지니어링** | Service 안에서 `new StripeClient()`, `fetch()`, `Date.now()`, ORM 모델 직접 조작 | 변경 시 연쇄 수정, DB·네트워크 없는 단위 테스트 불가 |
| **적정 균형점** | 단순 CRUD는 레이어드+DI 유지, **외부 I/O·시간·핵심 도메인 경계만 포트 분리** | 밀리초 단위 Fake 테스트, 변경 격리, 낮은 코드 피로도 |
| **오버엔지니어링** | 단순 조회까지 DTO 4~5겹 변환, 구현체 1개뿐인 내부 헬퍼도 무조건 인터페이스화 | 파일 수·보일러플레이트 폭증, 기능 추가 속도 급락 |

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>결합도 (Coupling)</strong>: 한 모듈이 변경될 때 다른 모듈이 함께 수정되어야 하는 의존의 강도</li>
  <li><strong>경계 (Boundary)</strong>: 비즈니스 규칙(변하는 이유가 정책인 코드)과 외부 기술(DB·HTTP·큐 등)을 갈라놓는 선</li>
  <li><strong>보일러플레이트 (Boilerplate)</strong>: 실질적인 비즈니스 규칙 없이 계층 간 전달·변환만 반복하는 의례적인 코드</li>
</ul>
</details>

---

## 2. DI(의존성 주입)와 DIP의 원리

실무에서 자주 섞어 쓰는 세 용어의 역할을 먼저 구분하면 개념이 또렷해집니다.

| 용어 | 핵심 의미 | 역할 |
|---|---|---|
| **IoC (제어의 역전)** | 객체 생성과 실행 흐름 제어권을 개발자 코드가 아닌 외부(조립기·프레임워크)로 넘기는 개념 | 큰 패러다임 |
| **DIP (의존성 역전 원칙)** | 고수준 정책과 저수준 구현 모두 **추상화(인터페이스)**에 의존하도록 방향을 뒤집는 설계 원칙 | 설계 원칙 (방향 결정) |
| **DI (의존성 주입)** | 클래스 내부에서 `new`로 직접 만들지 않고, 생성자 등을 통해 필요한 협력 객체를 외부에서 넣어 주는 기법 | 구현 수단 (조립 방법) |

![직접 의존성(Before)과 DIP·DI 적용 후 의존성 역전(After) 비교](img/arch-dip-di.svg)

### 생성자 주입 기반 최소 예시 (TypeScript)

핵심은 **구현체(`StripeClient`, `Date.now()`)가 아니라 필요한 동작만 정의한 얇은 인터페이스**를 생성자로 받는 것입니다.

```typescript
// 고수준 정책이 필요로 하는 최소 계약(포트)만 인터페이스로 정의한다.
interface PaymentGateway {
  charge(orderId: string, amount: number): Promise<{ txId: string }>;
}

interface Clock {
  now(): Date;
}

class OrderService {
  // 구현체를 내부에서 new로 만들지 않고 생성자로 주입받는다.
  constructor(
    private readonly gateway: PaymentGateway,
    private readonly clock: Clock,
  ) {}

  async pay(orderId: string, amount: number): Promise<{ txId: string; paidAt: Date }> {
    // 1. 외부 결제 호출은 추상화된 포트를 통해 위임한다.
    const { txId } = await this.gateway.charge(orderId, amount);

    // 2. 시간 또한 주입된 Clock을 써서 테스트에서 결정적으로 검증할 수 있게 한다.
    return { txId, paidAt: this.clock.now() };
  }
}
```

이렇게 10줄 남짓만 바뀌어도, 운영 환경에서는 `StripePaymentAdapter`와 `SystemClock`을 조립하고, 테스트에서는 네트워크도 타이머도 없는 `FakePaymentGateway`와 `FixedClock`을 꽂아 넣을 수 있습니다.

### 수동 조립(Composition Root) vs DI 컨테이너

DI를 쓰기 위해 반드시 무거운 DI 프레임워크가 필요한 것은 아닙니다.

- **수동 조립 (Composition Root)**: 앱 진입점(`main.ts` / `container.ts`) 한 곳에서 `new OrderService(new StripeAdapter(), new SystemClock())`처럼 명시적으로 조립합니다. 타입 체크가 컴파일 시점에 100% 보장되고, 마법 같은 데코레이터나 런타임 리플렉션 오류가 없어 소~중규모 TypeScript 서비스에서는 가장 단순하고 투명합니다.
- **DI 컨테이너 (NestJS · Spring · Inversify 등)**: 의존 그래프가 수십~수백 개로 커지고 요청 단위 스코프·인터셉터·생명주기 관리가 필요할 때 조립 보일러플레이트를 줄여 줍니다. 단, 프레임워크 컨테이너에 의존하더라도 **생성자 주입을 유지해 도메인 클래스가 프레임워크 없이도 `new`로 테스트 가능하게** 두는 것이 중요합니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>DIP (Dependency Inversion Principle)</strong>: 고수준 모듈이 저수준 모듈에 직접 의존하지 않고, 둘 다 추상화(인터페이스)에 의존하게 하는 원칙</li>
  <li><strong>Composition Root</strong>: 애플리케이션 진입점에서 실제 구현체들을 생성하고 의존성을 한꺼번에 조립하는 단일 위치</li>
  <li><strong>생성자 주입 (Constructor Injection)</strong>: 필수 의존성을 생성자 매개변수로 전달받아 객체가 불완전한 상태로 만들어지는 것을 막는 DI 방식</li>
</ul>
</details>

---

## 3. 전통적 레이어드 아키텍처와 균열 지점

대부분의 백엔드 프로젝트는 **Controller → Service → Repository(DB)** 3계층 레이어드 아키텍처로 시작합니다.

단순한 CRUD(게시판, 관리자 설정 화면, 단순 조회 API)에서는 이 구조가 **여전히 가장 빠르고 단순한 최선의 선택**입니다. 팀원 누구나 폴더 구조만 봐도 코드를 바로 찾을 수 있고, 불필요한 변환 계층도 없습니다.

![전통적 레이어드 아키텍처의 하향 의존성과 헥사고날 아키텍처의 내부 지향 의존성 대조](img/arch-layered-vs-hexagonal.svg)

하지만 도메인 규칙이 복잡해지면 레이어드의 **하향 의존성(위 → 아래)** 구조에서 세 가지 균열이 드러납니다.

1. **DB 중심 설계 고착**: Service가 ORM 엔티티(`Prisma`/`TypeORM`/`JPA` 모델)와 테이블 컬럼을 직접 다루면서, DB 스키마 변경이 비즈니스 로직 전체로 번집니다.
2. **외부 SDK 침투**: 결제·알림·검색 SDK의 예외 타입과 요청 포맷이 Service 메서드 곳곳에 박혀, 공급자를 교체하거나 장애 대응을 바꿀 때 핵심 로직을 건드려야 합니다.
3. **느리고 깨지기 쉬운 테스트**: Service 하나를 테스트하려 해도 실제 DB·Redis·외부 API 모킹(`vi.mock` 남발)이 따라붙어 테스트가 구현 세부에 묶입니다.

이 균열을 **"의존성 화살표 방향을 바깥에서 안쪽으로 뒤집어"** 해결하는 구조가 바로 헥사고날 아키텍처입니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>레이어드 아키텍처 (Layered Architecture)</strong>: 표현(Controller) → 비즈니스(Service) → 영속성(Repository) 순으로 위에서 아래로 의존이 흐르는 전통적 계층 구조</li>
  <li><strong>ORM 누수</strong>: DB 매핑용 ORM 엔티티·지연 로딩(Lazy Loading)·어노테이션이 도메인 규칙과 API 응답까지 침투해 결합도가 높아지는 현상</li>
</ul>
</details>

---

## 4. 헥사고날 아키텍처 (Ports & Adapters)

**헥사고날 아키텍처(Ports & Adapters)**는 애플리케이션의 핵심 비즈니스 로직을 가운데(육각형 내부)에 두고, 외부 세계와의 모든 상호작용을 **포트(Port, 인터페이스)**와 **어댑터(Adapter, 구현체)**로 분리합니다. *(DDD 전술 설계와의 결합 맥락은 [DDD 전술 설계와 실무 적용](../ddd/tactical.md)에서도 다루었습니다.)*

![헥사고날 아키텍처의 Inbound Port, 도메인 코어, Outbound Port와 운영 Adapter 및 테스트 Fake 교체](img/arch-hexagonal-ports.svg)

### 4가지 구성 요소

- **Domain Core (도메인 코어)**: 엔티티·값 객체·비즈니스 규칙이 모여 있는 순수 영역입니다. HTTP 프레임워크, DB 드라이버, 외부 SDK를 `import`하지 않습니다.
- **Inbound Port (인바운드 포트)**: 외부에서 코어로 들어오는 유스케이스 진입 창구입니다(예: `PlaceOrderUseCase`).
- **Outbound Port (아웃바운드 포트)**: 코어가 외부 세계에 요청할 때 쓰는 추상 인터페이스입니다(예: `OrderRepository`, `PaymentGateway`, `EventPublisher`).
- **Adapter (어댑터)**: 포트를 실제 기술에 연결하는 교체 가능한 플러그입니다.
  - **Inbound Adapter**: HTTP Controller, Kafka/SQS Consumer, CLI, **테스트 러너**
  - **Outbound Adapter**: PostgreSQL Repository, Toss/Stripe PG 클라이언트, **테스트용 In-Memory Fake**

### TypeScript 흐름 예시: 운영 어댑터 vs 테스트 Fake

```typescript
// Outbound Port: 코어가 필요로 하는 저장소 계약만 정의한다.
interface OrderRepository {
  save(order: Order): Promise<void>;
  findById(id: string): Promise<Order | null>;
}

// Inbound UseCase: 외부 DB 종류를 전혀 모른 채 도메인 규칙만 실행한다.
class CancelOrderUseCase {
  constructor(private readonly orders: OrderRepository) {}

  async execute(orderId: string): Promise<void> {
    const order = await this.orders.findById(orderId);
    if (!order) {
      throw new Error('주문을 찾을 수 없습니다.');
    }

    // 도메인 상태 전이 규칙을 수행한 뒤 포트로 저장한다.
    order.cancel();
    await this.orders.save(order);
  }
}

// 테스트용 Outbound Adapter: 실제 DB 없이 메모리 Map만으로 검증한다.
class InMemoryOrderRepository implements OrderRepository {
  private readonly store = new Map<string, Order>();

  async save(order: Order): Promise<void> {
    this.store.set(order.id, order);
  }

  async findById(id: string): Promise<Order | null> {
    return this.store.get(id) ?? null;
  }
}
```

### 실무에서 헥사고날의 진짜 가치

흔히 헥사고날을 *"나중에 PostgreSQL을 MongoDB로 바꿀 수 있어서 좋다"*고 설명하지만, 실무에서 DB를 통째로 교체하는 일은 드뭅니다. 헥사고날이 매일 체감되는 진짜 이득은 두 가지입니다.

1. **외부 I/O 없는 초고속 테스트**: DB·외부 PG·메시지 브로커를 `InMemory` Fake로 바꿔 끼우면 복잡한 비즈니스 시나리오 수백 개를 수십 밀리초 안에 검증할 수 있습니다.
2. **외부 변경의 국소화**: PG사 API 스펙이 바뀌거나 ORM 버전이 올라가도, 해당 **어댑터 파일 하나만 수정**하면 도메인 코어와 테스트는 그대로 통과합니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Inbound Port / Adapter</strong>: 외부 요청(HTTP·메시지·테스트)을 받아 애플리케이션 코어의 유스케이스를 호출하는 진입 측 인터페이스와 구현체</li>
  <li><strong>Outbound Port / Adapter</strong>: 코어가 DB·외부 API·브로커 등에 작업을 요청하기 위해 정의한 출력 측 인터페이스와 실제 기술 구현체</li>
  <li><strong>In-Memory Fake</strong>: 실제 DB나 네트워크 대신 메모리 자료구조(Map 등)로 포트 계약을 흉내 내어 빠르고 안정적인 단위 테스트를 가능하게 하는 테스트 대역</li>
</ul>
</details>

---

## 5. 클린 아키텍처 (Clean Architecture)

**클린 아키텍처**는 로버트 C. 마틴이 헥사고날·어니언 아키텍처의 공통 원리를 동심원 4계층으로 정리한 모델입니다. 핵심은 단 하나의 규칙, **의존성 규칙(The Dependency Rule)**입니다.

> **소스코드의 의존성은 반드시 바깥쪽 원(세부 사항)에서 안쪽 원(고수준 정책)으로만 향해야 한다.**

![클린 아키텍처의 동심원 4계층 구조와 헥사고날 아키텍처 비교](img/arch-clean-vs-hexagonal.svg)

### 동심원 4계층

1. **Entities (전사 핵심 규칙)**: 여러 애플리케이션에서도 공통으로 성립하는 순수 도메인 모델과 불변 규칙(예: 주문 금액 계산, 취소 가능 상태 판별)
2. **Use Cases (애플리케이션 규칙)**: 특정 서비스의 작업 흐름 조율(예: 주문 생성 → 결제 포트 호출 → 저장 → 이벤트 발행)
3. **Interface Adapters (변환 계층)**: 외부 포맷(HTTP JSON, DB 행)을 내부 유스케이스·엔티티가 다루기 편한 형태로 변환하는 Controller, Presenter, Gateway
4. **Frameworks & Drivers (최외곽 세부 사항)**: 웹 프레임워크(Express·NestJS·Spring), DB 엔진, 외부 HTTP 클라이언트

### 헥사고날 vs 클린 아키텍처 비교

| 비교 항목 | 헥사고날 아키텍처 | 클린 아키텍처 |
|---|---|---|
| **핵심 원리** | 의존성 역전으로 도메인 코어 보호 | 의존성 역전으로 도메인 코어 보호 *(동일)* |
| **관점** | **경계 중심** (안쪽 코어 vs 바깥쪽 포트·어댑터) | **계층 중심** (코어 내부도 Entity와 UseCase로 세분화) |
| **내부 구조 자유도** | 코어 내부 구조는 팀이 자유롭게 결정 | Entity / UseCase / Input·Output Boundary 역할 명시 |
| **보일러플레이트 위험** | 포트 수만 조절하면 비교적 가벼움 | 계층마다 Request/Response/Entity DTO를 기계적으로 나누면 과도해지기 쉬움 |

정리하면 **헥사고날은 "외부와의 경계만 지켜라"는 실용적 틀**이고, **클린 아키텍처는 그 안쪽을 Entity와 UseCase로 한 번 더 나눈 엄격한 규범**입니다. 대규모 팀에서 역할 경계를 강하게 고정해야 할 때는 클린 아키텍처가 유리하지만, 중소규모 팀에 4계층 DTO 변환을 전부 강제하면 오버엔지니어링이 되기 쉽습니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>의존성 규칙 (The Dependency Rule)</strong>: 바깥쪽 계층은 안쪽 계층을 알 수 있지만, 안쪽 계층은 바깥쪽 계층의 이름·클래스·프레임워크를 절대 참조하지 않는 원칙</li>
  <li><strong>Use Case (Interactor)</strong>: 단일 사용자 행동이나 비즈니스 시나리오를 조율하는 애플리케이션 서비스 계층</li>
</ul>
</details>

---

## 6. 실무 적정 균형점: 언더 vs 오버엔지니어링 판단 기준

실무에서 가장 흔한 실수는 **"프로젝트 전체에 하나의 아키텍처를 일괄 적용하는 것"**입니다. 한 서비스 안에도 단순 공지사항 CRUD 모듈과 복잡한 결제·정산 모듈이 함께 존재합니다.

### 피해야 할 두 극단

- **언더엔지니어링 (경계 방치)**
  - 비즈니스 규칙이 몰린 Service 안에서 `fetch()`, `prisma`, `Date.now()`, `Math.random()`을 직접 호출합니다.
  - 결국 테스트가 불가능해지거나, 테스트를 쓰더라도 내부 구현에 강하게 묶인 `vi.mock` 덩어리가 되어 리팩토링할 때마다 테스트가 깨집니다.
- **오버엔지니어링 (기계적 추상화와 DTO 4겹 변환)**
  - 단순 목록 조회 API 하나에 `HttpReqDto → UseCaseInput → DomainModel → OrmEntity → UseCaseOutput → HttpResDto`까지 4~5개 클래스와 매퍼를 만듭니다.
  - 구현체가 평생 1개뿐이고 외부 I/O도 없는 순수 계산 클래스에까지 `IPriceCalculator` / `PriceCalculatorImpl` 인터페이스를 기계적으로 붙입니다.
  - 코드 탐색 시 "정의를 찾아가면 인터페이스만 나오고 실제 구현을 또 찾아야 하는" 피로도가 쌓입니다.

### 실용적 경계 설계 원칙 3가지

1. **포트(인터페이스)는 "외부 I/O와 비결정적 요소"에만 만든다**
   - **필수 분리 대상**: 외부 API(PG·알림·LLM), DB 저장소(핵심 도메인), 메시지 브로커, 파일 시스템, 시간(`Clock`), ID/랜덤 생성기(`IdGenerator`)
   - **분리하지 않아도 되는 대상**: 순수 도메인 계산 함수, 구현체가 1개뿐인 내부 유틸리티, 프레임워크 유틸
2. **단순 조회(Read)는 얇게 통과시킨다**
   - 비즈니스 규칙이 없는 단순 목록·검색 조회는 굳이 도메인 엔티티로 변환하지 않고, 조회 전용 쿼리나 [경량 CQRS 읽기 모델](../eda/eda.md)에서 바로 DTO를 반환하는 편이 훨씬 빠르고 단순합니다.
3. **모듈 단위로 아키텍처를 다르게 적용한다**
   - 설정·공지·단순 관리 모듈 → **레이어드 + 최소 DI**
   - 주문·결제·정산·권한처럼 규칙이 복잡하고 실패 비용이 큰 핵심 모듈 → **헥사고날(Port & Adapter)**

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>비결정적 요소 (Non-deterministic Dependency)</strong>: 실행할 때마다 결과가 달라져 테스트를 불안정하게 만드는 현재 시각, UUID 생성, 난수 같은 외부 상태</li>
  <li><strong>추상화 누수 (Leaky Abstraction)</strong>: 인터페이스 메서드 시그니처에 특정 DB의 트랜잭션 객체나 외부 SDK 타입이 그대로 노출되어 추상화의 의미가 깨지는 현상</li>
</ul>
</details>

---

## 7. 실무 실패 패턴 진단과 단계적 승격 흐름

실무에서 DI·헥사고날·클린 아키텍처를 도입할 때 자주 부딪히는 실패 패턴과 대응 원칙을 표로 정리했습니다.

| 실무 실패 패턴 | 나타나는 증상 | 대응 원칙 |
|---|---|---|
| **ORM 엔티티의 도메인 침투** | DB 스키마 수정 시 핵심 로직·테스트 동시 파손 | 핵심 도메인 모델은 순수 객체로 두고, ORM 매핑은 Outbound Adapter 내부에 가둠 |
| **의미 없는 1:1 인터페이스 양산** | 모든 Service에 `IXxxService`가 붙어 코드 탐색만 느려짐 | 외부 I/O·교체 가능성·테스트 격리가 필요한 경계에만 포트 생성 |
| **DTO 4겹 변환 피로** | 필드 하나 추가할 때 파일 6~8개를 동시에 수정 | 단순 CRUD는 레이어드 유지, 경계 매핑은 실제 변경 격리가 필요한 핵심 유스케이스로 한정 |
| **Service Locator 안티패턴** | 메서드 안에서 전역 컨테이너(`container.get(...)`)를 직접 호출해 의존성이 숨겨짐 | 모든 필수 의존성은 생성자 매개변수로 명시적으로 드러냄 |
| **Inbound Port 과잉 추상화** | 컨트롤러 1곳에서만 부르는 유스케이스에 불필요한 인터페이스 중복 | 진입 채널이 하나뿐이면 유스케이스 클래스를 직접 주입하고, 채널이 늘거나 구현이 갈릴 때 인터페이스 추출 |

### 규모·복잡도별 단계적 승격 흐름

처음부터 가장 무거운 3단계 구조로 시작할 필요는 없습니다. **1단계(레이어드 + DI)**로 가볍게 출발해 실제 복잡도 신호가 관측될 때 해당 모듈만 2~3단계로 승격하는 편이 가장 안전합니다.

![서비스 규모와 도메인 복잡도에 따른 레이어드+DI에서 헥사고날, 클린 아키텍처로의 단계적 승격 흐름도](img/arch-escalation-flow.svg)

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Service Locator</strong>: 의존성을 생성자로 주입받지 않고, 코드 내부에서 전역 레지스트리나 컨테이너를 직접 조회해 꺼내 쓰는 패턴 (의존 관계가 숨겨져 테스트가 어려워짐)</li>
  <li><strong>아키텍처 테스트</strong>: 도메인 폴더가 인프라·프레임워크 폴더를 import하지 못하도록 CI에서 자동 검증하는 정적 규칙 테스트(예: ArchUnit, dependency-cruiser)</li>
</ul>
</details>

---

## 8. 마무리 및 다음 편 연결

DI, 헥사고날 아키텍처, 클린 아키텍처는 모두 **"변하기 쉬운 외부 기술이 변하지 말아야 할 비즈니스 규칙을 흔들지 못하게 막는다"**는 같은 목표를 향합니다.

- **언더엔지니어링**은 외부 I/O와 시간을 로직에 직접 묶어 테스트와 변경을 마비시키고,
- **오버엔지니어링**은 단순한 CRUD까지 모든 계층과 인터페이스를 강제해 생산성을 갉아먹습니다.
- **적정 균형점**은 **외부 I/O·비결정적 요소·핵심 도메인 경계에만 DI와 포트를 적용**해 변경을 격리하고, 단순한 영역은 가볍게 두는 것입니다.

이렇게 의존성 경계가 깔끔하게 분리되어 **In-Memory Fake를 꽂아 넣을 수 있는 구조**가 준비되면, 비로소 빠르고 깨지지 않는 테스트 전략을 세울 수 있습니다. 실제 코드에서 I/O와 로직을 쪼개고 Fake 단위 테스트·실제 DB 통합 테스트를 작성하는 방법은 [테스트 실전 가이드: 무엇을 테스트하고 어떻게 짤 것인가](../testing/practical.md)에서, 이를 빌드타임·커밋 전·PR 리뷰·스테이징·배포 직후·주기적 배치 6개 검증 관문에 배치하는 흐름은 [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](../testing/overview.md)에서 이어서 정리합니다.
