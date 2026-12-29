---
title: "테스트 실전 가이드: 무엇을 테스트하고 어떻게 짤 것인가"
description: 커버리지 집착과 학술 분류를 걷어내고, 테스트 투자 우선순위, I/O와 로직 분리, 단위 테스트(경계값·비동기·Fake), 실제 HTTP·DB·동시성 통합 테스트, 실무 TDD 타이밍, 실행 분리와 트러블슈팅까지 TypeScript 실전 코드로 정리합니다.
updated: "2026-12-29 11:34"
tags:
  - 테스트
  - 아키텍처
  - AI 에이전트
---

# 테스트 실전 가이드: 무엇을 테스트하고 어떻게 짤 것인가

> 이 글은 실무 프로젝트에서 **무엇을 테스트하고 무엇을 버릴지, 테스트하기 힘든 코드를 어떻게 쪼갤지, 단위·통합 테스트를 실제로 어떻게 작성할지**에 집중합니다. 유닛·통합·E2E, AAA, Test Double 5종, 커버리지 같은 기초 개념이 먼저 필요하다면 앞 편인 [테스트 기초 개념 정리: 테스트 종류 · 기법 · Test Double · 품질 기준](basics.md)을, 작성한 테스트를 **6개 검증 관문 파이프라인**에 배치하는 전략은 다음 편인 [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)를 함께 보세요.

## 목차
{: .no_toc }

* 목차
{:toc}

테스트를 도입할 때 가장 많이 하는 실수는 "모든 함수에 테스트를 붙여 커버리지 100%를 채우겠다"고 시작하는 것입니다. 몇 주 지나지 않아 리팩토링마다 테스트 수십 개가 깨지고, CI는 20분씩 걸리며, 정작 운영 장애는 못 막는 짐덩어리가 됩니다.

테스트는 **비용 대비 막아내는 장애의 크기(ROI)**로 접근해야 합니다. 아래 6단계를 따라가며 실무에서 바로 써먹는 판단 기준과 TypeScript 코드 패턴을 정리합니다.

---

## 1. 무엇을 테스트하고, 무엇은 안 짜도 되는가

### 1.1 테스트 투자 우선순위 4단계

시간은 한정되어 있습니다. 모든 코드에 똑같이 테스트를 쓰지 말고, 깨졌을 때 피해가 큰 순서대로 투자합니다.

| 우선순위 | 대상 코드 | 이유 | 권장 테스트 층위 |
|---|---|---|---|
| **1순위 (필수)** | **돈 · 권한 · 상태 전이 · 핵심 정책** (결제, 할인, 재고 차감, 소유권 검사) | 버그 1건이 곧 매출 손실·보안 사고로 직결 | 단위 + 실제 DB 통합 |
| **2순위 (필수)** | **실제로 운영 버그가 났던 경로** | 한 번 터진 조건은 다른 수정 때 가장 잘 재발함 | 실패 재현 테스트 영구 고정 |
| **3순위 (핵심)** | **API · DB · 외부 연동 경계** (SQL 제약, 트랜잭션, 인증 미들웨어) | 단위 테스트가 절대 못 잡는 조합 결함이 집중됨 | 통합 테스트 (실제 DB/HTTP) |
| **4순위 (최소화)** | **단순 CRUD · getter/setter · 라이브러리 래퍼 · 스타일** | 타입스크립트 컴파일러가 대부분 막아 주며 테스트 유지비가 더 큼 | 정적 타입 + 핵심 화면 E2E 소수 |

**과감히 테스트하지 않아도 되는 것**을 정해 두는 편이 훨씬 중요합니다.

- TypeScript 타입이 이미 강제하는 필드 존재 여부나 단순 타입 변환
- `return prisma.user.findUnique({ where: { id } })`처럼 비즈니스 규칙 없이 ORM만 한 줄 감싼 함수
- 외부 라이브러리(예: `dayjs`, `zod`) 자체의 동작 검증

### 1.2 단위 · 통합 · E2E 배분 기준

세 층위는 속도 차이보다 **잡아내는 버그의 종류**가 다릅니다. "1회용 쿠폰 적용 결제" 기능 하나로 보면 역할이 분명합니다.

- **단위 테스트 (`1ms`)**: 최소 주문 금액 `10,000원` 정각에 할인이 빠지는 `>` 오타, 만료일 계산, 0원 하한 같은 **순수 규칙 결함**을 잡습니다.
- **통합 테스트 (`수 초`)**: 같은 1회용 쿠폰으로 결제 요청 2건이 동시에 들어왔을 때 **실제 PostgreSQL 락·유니크 제약이 중복 할인을 막는지**, 인증 미들웨어가 타인 주문 조회를 `403`으로 차단하는지 잡습니다.
- **E2E 테스트 (`수십 초`)**: 브라우저에서 하단 배너가 결제 버튼을 가려 클릭이 안 되는 **실제 화면·흐름 결함**을 잡습니다.

![테스트 피라미드와 테스트 트로피의 비중 대조 및 속도·비용 대 신뢰도 트레이드오프](img/basics-pyramid-vs-trophy.svg)

"단위 70 : 통합 20 : E2E 10" 같은 공식 비율을 외울 필요는 없습니다. 정산·요금·권한처럼 계산 규칙이 복잡하면 **단위 테스트 비중(피라미드)**을 높이고, 단순 CRUD와 API·화면 연결이 대부분인 웹 서비스라면 **정적 타입 + 통합 테스트 비중(트로피)**을 높이는 편이 실용적입니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>회귀 (Regression)</strong>: 코드를 수정하거나 새 기능을 넣었을 때 기존에 정상 동작하던 기능이 깨지는 현상</li>
  <li><strong>테스트 피라미드 / 트로피</strong>: 단위 테스트 비중을 가장 크게 두는 모델(피라미드)과, 정적 분석 위에 통합 테스트 비중을 가장 크게 두는 모델(트로피)</li>
</ul>
</details>

---

## 2. 테스트하기 힘든 코드 쪼개기: I/O와 로직 분리

현장에서 테스트를 못 짜는 가장 큰 이유는 테스트 프레임워크를 몰라서가 아닙니다. **DB 조회, 외부 HTTP 호출, `new Date()`, 비즈니스 계산이 한 함수에 뒤엉켜 있기 때문**입니다.

```typescript
// ❌ Before: DB, 외부 PG, 현재 시각, 할인 계산이 한 함수에 뒤엉켜 있다.
// 할인 규칙 하나만 검증하려 해도 DB·네트워크·시스템 시계를 모두 통제해야 해서 테스트를 포기하게 된다.
async function checkoutOrder(orderId: string, orderAmount: number, couponCode: string) {
  // 문제 1: ORM 인스턴스를 직접 참조해 DB 없이는 함수 진입 자체가 불가능하다.
  const coupon = await prisma.coupon.findUnique({ where: { code: couponCode } });
  if (!coupon) throw new Error("COUPON_NOT_FOUND");
  if (coupon.used) throw new Error("ALREADY_USED_COUPON");
  // 문제 2: 실행 시점의 시스템 시계에 의존해 내일이면 어제 통과한 테스트가 깨진다.
  if (coupon.expiresAt < new Date()) throw new Error("EXPIRED_COUPON");

  // 핵심 비즈니스 규칙이지만 앞뒤 I/O에 갇혀 단독 실행이 불가능하다.
  const discount = orderAmount >= coupon.minAmount ? Math.min(orderAmount, coupon.discount) : 0;
  const finalPrice = orderAmount - discount;

  // 문제 3: 실제 외부 결제 API를 호출해 테스트가 느려지고 네트워크 장애에 휘둘린다.
  const res = await fetch("https://api.stripe.com/v1/charges", {
    method: "POST",
    body: JSON.stringify({ orderId, amount: finalPrice }),
  });
  if (!res.ok) throw new Error("PAYMENT_FAILED");

  await prisma.coupon.update({ where: { code: couponCode }, data: { used: true } });
  return { finalPrice };
}
```

이 코드를 테스트 가능하게 만드는 해법은 무거운 아키텍처 프레임워크가 아닙니다. 딱 두 가지만 분리하면 됩니다.

1. **순수 로직 추출**: I/O 없이 입력만으로 결과가 결정되는 계산·검증(`calculateDiscount`)을 별도 함수로 꺼냅니다. 이 부분만 떼어내도 핵심 비즈니스 규칙을 DB 없이 1ms 만에 테스트할 수 있습니다.
2. **외부 경계만 파라미터/생성자로 주입**: DB, 결제 API, 현재 시각처럼 외부와 맞닿은 경계만 얇은 인터페이스로 받습니다.

```typescript
// ✅ After: 순수 계산은 독립 함수로 꺼내고, 외부 경계(DB·결제·시계)만 얇은 계약으로 주입받는다.
interface Coupon {
  code: string;
  minAmount: number;
  discount: number;
  expiresAt: Date;
  used: boolean;
}

// 운영에서는 Prisma/Stripe/SystemClock을 꽂고, 단위 테스트에서는 메모리 Fake/FixedClock으로 갈아 끼운다.
interface CouponRepository {
  findByCode(code: string): Promise<Coupon | null>;
  save(coupon: Coupon): Promise<void>;
}

interface PaymentGateway {
  charge(orderId: string, amount: number): Promise<{ txId: string }>;
}

interface Clock {
  now(): Date;
}

// 1) 순수 함수: 외부 I/O가 0개이므로 어떤 경계값·예외 조합도 1ms 안에 결정적으로 검증할 수 있다.
function calculateDiscount(orderAmount: number, coupon: Coupon, now: Date): number {
  if (coupon.used) throw new Error("ALREADY_USED_COUPON");
  if (coupon.expiresAt < now) throw new Error("EXPIRED_COUPON");
  if (orderAmount < coupon.minAmount) return 0;
  // 할인액이 주문액보다 커져 결제 금액이 음수가 되는 사고를 막는다.
  return Math.min(orderAmount, coupon.discount);
}

// 2) 오케스트레이션 서비스: 외부 경계만 주입받아 조회 → 계산 → 결제 → 저장 순서만 조율한다.
class OrderCheckoutService {
  constructor(
    private readonly coupons: CouponRepository,
    private readonly payment: PaymentGateway,
    private readonly clock: Clock,
  ) {}

  async checkout(orderId: string, orderAmount: number, couponCode: string) {
    const coupon = await this.coupons.findByCode(couponCode);
    if (!coupon) throw new Error("COUPON_NOT_FOUND");

    const discount = calculateDiscount(orderAmount, coupon, this.clock.now());
    const finalPrice = orderAmount - discount;

    // 외부 결제가 실패해 예외를 던지면 아래 save()가 실행되지 않아 쿠폰이 미사용 상태로 보존된다.
    const { txId } = await this.payment.charge(orderId, finalPrice);
    await this.coupons.save({ ...coupon, used: true });

    return { txId, finalPrice };
  }
}
```

> **실무 팁**: 레거시 코드를 한 번에 전부 갈아엎을 필요는 없습니다. 새 기능을 추가하거나 버그를 고치는 함수 하나에서 **계산 부분만 순수 함수로 추출**해도 당장 단위 테스트를 붙일 수 있습니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>순수 함수 (Pure Function)</strong>: 외부 상태나 I/O에 의존하지 않고, 같은 입력을 주면 언제나 같은 결과를 반환하는 함수</li>
  <li><strong>의존성 주입 (Dependency Injection)</strong>: DB·결제 API·시계 같은 외부 협력 객체를 내부에서 직접 생성하지 않고 생성자나 인자로 전달받는 기법</li>
</ul>
</details>

---

## 3. 단위 테스트 실전 패턴: 경계값 · 비동기/에러 · Mock 지옥 탈출

### 3.1 픽스처 빌더와 경계값 집중

테스트마다 10개 필드를 복붙하거나 `beforeEach`에 전역 객체를 공유하면 테스트를 읽기도 어렵고 서로 간섭합니다. 테스트와 무관한 기본값은 `createCoupon()` 빌더로 숨기고, **이번 케이스의 결과를 가르는 조건만 본문에 노출**합니다.

입력값은 같은 분기를 타는 숫자(`15,000원`, `20,000원`)를 여러 번 넣지 말고, 비교 연산자 버그가 가장 많이 터지는 **경계값(`9,999 / 10,000 / 10,001`)과 예외 경로**에 집중합니다.

```typescript
// 테스트와 무관한 필수 필드를 기본값으로 숨겨, 각 케이스 본문에 핵심 조건만 드러나게 한다.
function createCoupon(overrides: Partial<Coupon> = {}): Coupon {
  return {
    code: "WELCOME",
    minAmount: 10_000,
    discount: 1_000,
    expiresAt: new Date("2026-12-31T00:00:00Z"),
    used: false,
    ...overrides,
  };
}

describe("calculateDiscount", () => {
  // 시스템 시계 대신 고정 시각을 써서, 내일이나 내년에도 테스트 결과가 절대 흔들리지 않게 한다.
  const now = new Date("2026-12-29T00:00:00Z");

  // >= 를 > 로 잘못 쓰는 오타를 잡기 위해 경계(10,000원) 바로 앞·정각·바로 뒤 3점에 집중한다.
  it.each([
    { label: "최소 금액 1원 미만", orderAmount: 9_999, expected: 0 },
    { label: "최소 금액 정각", orderAmount: 10_000, expected: 1_000 },
    { label: "최소 금액 1원 초과", orderAmount: 10_001, expected: 1_000 },
  ])("$label($orderAmount원) → 할인 $expected원", ({ orderAmount, expected }) => {
    const coupon = createCoupon({ minAmount: 10_000, discount: 1_000 });
    expect(calculateDiscount(orderAmount, coupon, now)).toBe(expected);
  });

  it("할인액이 주문액보다 크면 주문액을 상한으로 적용한다", () => {
    // 최소 금액 조건과 독립적으로 상한 규칙만 검증하기 위해 minAmount를 0으로 명시한다.
    const coupon = createCoupon({ minAmount: 0, discount: 5_000 });
    expect(calculateDiscount(3_000, coupon, now)).toBe(3_000);
  });

  it("만료 시각이 1밀리초라도 지나면 EXPIRED_COUPON 에러를 던진다", () => {
    const expired = createCoupon({ expiresAt: new Date("2026-12-28T23:59:59.999Z") });
    // toThrow()만 쓰면 전혀 다른 런타임 에러(TypeError 등)에도 통과하므로 에러 코드를 못 박는다.
    expect(() => calculateDiscount(10_000, expired, now)).toThrow("EXPIRED_COUPON");
  });
});
```

### 3.2 리팩토링에 안 깨지는 단언: 내부 호출이 아니라 결과를 검증한다

테스트가 리팩토링의 적이 되는 주범은 **내부 구현에 묶인 단언**이고, 반대로 버그를 놓치는 주범은 **너무 느슨한 단언**입니다.

```typescript
// ❌ Bad 1 (구현 결합): 내부 메서드 호출 횟수·인자를 단언한다.
// checkout() 내부에서 findByCode 대신 findActiveByCode로 리팩토링하면,
// 결제 금액도 맞고 쿠폰도 정상 사용 처리됐는데 테스트가 깨진다(거짓 실패).
expect(mockRepo.findByCode).toHaveBeenCalledWith("SAVE1000");

// ❌ Bad 2 (너무 느슨함): 반환값이 존재한다는 것만 확인한다.
// 할인이 0원이어도, finalPrice가 10,000원으로 잘못 나와도 통과해 버그를 숨긴다(거짓 통과).
expect(result).toBeDefined();

// ✅ Good (구체적 결과 단언): 내부 구현을 어떻게 바꾸든 외부 계약만 정확하면 통과하고,
// 할인액이 1원이라도 어긋나면 즉시 실패한다.
expect(result).toEqual({ txId: "tx-1", finalPrice: 9_000 });
```

### 3.3 `vi.mock()` 지옥 탈출: Mock 남발(Before) vs 경량 Fake(After)

실무에서 가장 흔히 망가지는 패턴이 `vi.mock()`으로 저장소와 결제 모듈을 테스트마다 전부 목킹하는 것입니다.

![리팩토링 시 내부 호출에 결합된 Mock 테스트는 거짓 실패하고, 상태를 검증하는 Fake 테스트는 통과하는 대조](img/basics-mock-vs-fake.svg)

먼저 **Mock을 남발한 Before 코드**를 보면 왜 유지보수가 망가지는지 바로 드러납니다.

```typescript
// ❌ Before (Mock 남발): 내부 호출 방식에 테스트가 단단히 묶이고, 실제 상태 변화도 검증 못 한다.
it("Mock 버전: 쿠폰 적용 결제 후 쿠폰을 저장한다", async () => {
  const coupon = createCoupon({ code: "SAVE1000", minAmount: 10_000, discount: 1_000 });
  const mockRepo: CouponRepository = {
    // 문제 1: 테스트 파일 20곳마다 이런 mockResolvedValue 설정이 복제된다.
    findByCode: vi.fn().mockResolvedValue(coupon),
    save: vi.fn().mockResolvedValue(undefined),
  };
  const mockPayment: PaymentGateway = {
    charge: vi.fn().mockResolvedValue({ txId: "tx-1" }),
  };
  const fixedClock: Clock = { now: () => new Date("2026-12-29T00:00:00Z") };

  const service = new OrderCheckoutService(mockRepo, mockPayment, fixedClock);
  const res = await service.checkout("order-1", 10_000, "SAVE1000");

  expect(res.finalPrice).toBe(9_000);
  // 문제 2: 내부에서 findByCode 대신 findActiveByCode를 쓰도록 리팩토링하면 버그 없이 테스트가 깨진다.
  expect(mockRepo.findByCode).toHaveBeenCalledWith("SAVE1000");
  // 문제 3: save()가 불렸는지만 볼 뿐, "다시 결제할 때 진짜 재사용이 막히는가"는 검증하지 못한다.
  expect(mockRepo.save).toHaveBeenCalledWith({ ...coupon, used: true });
});
```

**해법은 단순합니다.** 저장소는 메모리 `Map`으로 10줄짜리 **경량 Fake**를 한 번 만들어 재사용하고, 외부 결제 API처럼 "실제로 얼마를 청구했는지" 자체가 명세인 경계만 호출 기록을 확인합니다.

```typescript
// ✅ After (경량 Fake + 최소 경계 기록): 상태 전이와 비동기 에러 롤백까지 실제처럼 검증한다.
// 한 번 만들어 두면 프로젝트 전체 단위 테스트에서 재사용되며, 내부 조회 리팩토링에도 깨지지 않는다.
class InMemoryCouponRepo implements CouponRepository {
  private readonly store = new Map<string, Coupon>();
  async findByCode(code: string) { return this.store.get(code) ?? null; }
  async save(coupon: Coupon) { this.store.set(coupon.code, coupon); }
}

describe("OrderCheckoutService", () => {
  const fixedClock: Clock = { now: () => new Date("2026-12-29T00:00:00Z") };

  it("결제 성공 시 할인된 금액으로 청구되고 쿠폰 재사용이 차단된다", async () => {
    const repo = new InMemoryCouponRepo();
    await repo.save(createCoupon({ code: "SAVE1000", minAmount: 10_000, discount: 1_000 }));

    // 외부 결제 API는 반환값보다 "정확한 금액으로 1번 호출됐는지"가 핵심 계약이므로 호출 인자만 기록한다.
    const charged: Array<{ orderId: string; amount: number }> = [];
    const payment: PaymentGateway = {
      async charge(orderId, amount) {
        charged.push({ orderId, amount });
        return { txId: "tx-1" };
      },
    };

    const service = new OrderCheckoutService(repo, payment, fixedClock);
    const result = await service.checkout("order-1", 10_000, "SAVE1000");

    // 1. 외부 반환 계약과 결제 요청 금액 확인
    expect(result).toEqual({ txId: "tx-1", finalPrice: 9_000 });
    expect(charged).toEqual([{ orderId: "order-1", amount: 9_000 }]);

    // 2. Fake 저장소에 실제로 used=true가 남기 때문에, 2차 결제가 막히는 동작까지 끝까지 검증된다.
    await expect(service.checkout("order-2", 10_000, "SAVE1000"))
      .rejects.toThrow("ALREADY_USED_COUPON");
  });

  it("외부 결제 API가 실패하면 쿠폰은 사용 처리되지 않는다 (비동기 예외 롤백 검증)", async () => {
    const repo = new InMemoryCouponRepo();
    await repo.save(createCoupon({ code: "SAVE1000" }));
    // PG 타임아웃 같은 외부 장애 시나리오를 Stub으로 결정적으로 재현한다.
    const failingPayment: PaymentGateway = {
      async charge() { throw new Error("PG_TIMEOUT"); },
    };

    const service = new OrderCheckoutService(repo, failingPayment, fixedClock);

    await expect(service.checkout("order-1", 10_000, "SAVE1000"))
      .rejects.toThrow("PG_TIMEOUT");
    // 결제 실패 시 쿠폰이 used=false로 남아 있어야 고객이 다시 결제를 시도할 수 있다.
    expect((await repo.findByCode("SAVE1000"))?.used).toBe(false);
  });
});
```

> **시간 의존성 팁**: `Clock` 인터페이스를 주입할 수 없는 기존 코드에서는 `vi.useFakeTimers()`와 `vi.setSystemTime(new Date("2026-12-29T00:00:00Z"))`를 쓰고, `afterEach(() => vi.useRealTimers())`로 반드시 원복해 다른 테스트가 오염되지 않게 막습니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>In-Memory Fake</strong>: 실제 DB 대신 메모리 <code>Map</code> 등으로 저장소 인터페이스를 경량 구현한 테스트 대역. 저장 후 재조회 같은 상태 변화를 실제로 검증할 수 있음</li>
  <li><strong>Fake Drift</strong>: 메모리 Fake가 실제 DB의 SQL 제약·트랜잭션 락·정렬 규칙과 미묘하게 어긋나는 현상</li>
</ul>
</details>

---

## 4. 통합 테스트 실전 패턴: 실제 HTTP API · 실제 DB · 동시성

3절의 `InMemoryCouponRepo`는 빠르고 깔끔하지만 **치명적인 사각지대**가 있습니다. 메모리 `Map`에는 PostgreSQL의 `UNIQUE` 제약, 외래키, 트랜잭션 락, Express/Fastify의 인증 미들웨어가 없습니다.

따라서 실제 운영 장애를 막으려면 핵심 API 경계에는 반드시 **실제 DB와 HTTP 라우터를 통과하는 통합 테스트**를 붙여야 합니다.

### 4.1 패턴 ①: 실제 HTTP + DB 왕복과 테스트 간 데이터 격리

통합 테스트에서 가장 자주 터지는 문제는 **앞 테스트가 넣은 데이터가 뒤 테스트를 오염시켜 랜덤하게 깨지는 현상**입니다. 매 테스트 시작 전(`beforeEach`)에 테이블을 비우거나 테스트별 고유 데이터를 생성해 격리합니다.

```typescript
// 실제 HTTP 앱 + 테스트용 PostgreSQL(Testcontainers 또는 로컬 테스트 DB) 통합 테스트
import request from "supertest";

describe("POST /api/orders/:orderId/checkout (통합)", () => {
  beforeEach(async () => {
    // 앞 테스트의 잔여 데이터가 다음 테스트를 오염시키지 않도록 매번 깨끗한 상태로 초기화한다.
    await db.query("TRUNCATE TABLE orders, coupons RESTART IDENTITY CASCADE");
    await db.query(
      `INSERT INTO coupons (code, min_amount, discount, expires_at, used)
       VALUES ('SAVE1000', 10000, 1000, '2026-12-31T00:00:00Z', false)`,
    );
  });

  it("인증 없는 요청은 401로 차단하고 쿠폰을 건드리지 않는다", async () => {
    // 단위 테스트는 서비스 함수를 직접 불러 인증 미들웨어 누락을 못 잡으므로 HTTP 경계에서 검증한다.
    const res = await request(app)
      .post("/api/orders/order-1/checkout")
      .send({ orderAmount: 10_000, couponCode: "SAVE1000" });

    expect(res.status).toBe(401);
  });

  it("유효한 쿠폰으로 결제하면 200을 반환하고 실제 DB에 used=true로 기록된다", async () => {
    const res = await request(app)
      .post("/api/orders/order-1/checkout")
      .set("Authorization", `Bearer ${validUserToken}`)
      .send({ orderAmount: 10_000, couponCode: "SAVE1000" });

    expect(res.status).toBe(200);
    expect(res.body.finalPrice).toBe(9_000);

    // HTTP 200 응답만 믿지 않고 실제 DB 레코드를 다시 조회해 커밋·영속화까지 확정한다.
    const { rows } = await db.query("SELECT used FROM coupons WHERE code = 'SAVE1000'");
    expect(rows[0].used).toBe(true);
  });
});
```

### 4.2 패턴 ②: 단위 테스트가 절대 못 잡는 동시성 경합(Race Condition) 검증

결제 버튼을 빠르게 두 번 누르거나 네트워크 재시도가 겹치면, **같은 1회용 쿠폰으로 결제 요청 2건이 동시에 들어옵니다.** `SELECT` 후 `UPDATE`를 트랜잭션 락(`FOR UPDATE` 또는 조건부 `UPDATE ... WHERE used = false`) 없이 짜면 2건 모두 할인이 적용됩니다.

이 버그는 메모리 단위 테스트에서는 절대 안 잡히고, 실제 DB에 `Promise.all`로 동시 요청을 쏘는 통합 테스트 10줄로 바로 잡힙니다.

```typescript
it("같은 1회용 쿠폰으로 동시 결제 요청 2건이 들어오면 1건만 성공(200)하고 1건은 거절(409)된다", async () => {
  // Promise.all로 두 HTTP 요청을 동시에 발사해 실제 DB 락·조건부 UPDATE가 작동하는지 검증한다.
  const [res1, res2] = await Promise.all([
    request(app)
      .post("/api/orders/order-1/checkout")
      .set("Authorization", `Bearer ${validUserToken}`)
      .send({ orderAmount: 10_000, couponCode: "SAVE1000" }),
    request(app)
      .post("/api/orders/order-2/checkout")
      .set("Authorization", `Bearer ${validUserToken}`)
      .send({ orderAmount: 10_000, couponCode: "SAVE1000" }),
  ]);

  // 두 요청 중 어느 쪽이 먼저 락을 잡을지는 매 실행마다 달라질 수 있으므로 정렬된 집합으로 단언한다.
  const statuses = [res1.status, res2.status].sort();
  expect(statuses).toEqual([200, 409]);
});
```

> **외부 결제 API는 통합 테스트에서도 Mock/Stub으로 대체한다**: DB는 내 인프라(컨테이너)이므로 진짜를 붙이지만, Stripe 같은 외부 결제사는 네트워크 비용·실제 과금·외부 장애 때문에 통합 테스트에서도 가짜 서버(MSW·WireMock)나 테스트용 어댑터로 막는 것이 정석입니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>경합 조건 (Race Condition)</strong>: 두 개 이상의 요청이 같은 자원에 동시에 접근해 실행 순서에 따라 중복 할인·재고 음수 같은 잘못된 결과가 발생하는 버그</li>
  <li><strong>Testcontainers</strong>: 통합 테스트 실행 시 Docker로 실제 PostgreSQL·Redis 컨테이너를 띄우고 테스트 종료 시 자동 정리해 주는 도구</li>
</ul>
</details>

---

## 5. 언제 먼저 쓰고, 언제 나중에 쓸까 (실무 TDD 타이밍)

"모든 코드를 테스트부터 짜라(TDD)"는 조언은 화면 레이아웃이나 API 스펙이 계속 바뀌는 초기 탐색 단계에서 오히려 속도를 갉아먹습니다. 실무에서는 **먼저 쓰는 게 압도적으로 유리한 3가지 상황**과 **구현 후 보강하는 상황**을 나눠 씁니다.

![TDD Red-Green-Refactor 사이클과 AI 코딩 시대에서 실패 테스트를 먼저 고정하는 실용 TDD 루프](img/basics-tdd-cycle.svg)

### 5.1 가장 ROI가 높은 실전 패턴: 운영 버그 재현 테스트 먼저 쓰기

예를 들어 **"만료 시각(`23:59:59.000`) 정각에 결제한 고객이 만료 에러를 맞았다"**는 운영 버그가 접수됐다고 합시다. 코드를 바로 고치지 말고 **버그를 재현하는 실패 테스트(Red)부터 작성**합니다.

```typescript
// 1. Red: 버그 리포트의 정확한 조건을 실패 테스트로 먼저 고정한다.
// 만약 기존 코드가 `expiresAt <= now`였다면 이 테스트가 실제로 실패(Red)하는 것을 먼저 눈으로 확인한다.
it("만료 시각 정각(expiresAt === now)에는 아직 사용 가능해야 한다 (이슈 #412 회귀 방지)", () => {
  const exactDeadline = new Date("2026-12-31T23:59:59.000Z");
  const coupon = createCoupon({ expiresAt: exactDeadline, minAmount: 10_000, discount: 1_000 });

  expect(calculateDiscount(10_000, coupon, exactDeadline)).toBe(1_000);
});

// 2. Green: 프로덕션 코드의 조건을 `coupon.expiresAt < now`로 수정해 초록불을 띄운다.
// 이 테스트가 저장소에 남는 순간, 앞으로 누가 조건을 다시 건드려도 같은 버그는 영구히 재발하지 않는다.
```

### 5.2 먼저 쓸 3곳 vs 구현 후 써도 충분한 곳

- **먼저 쓰면 압도적으로 유리한 3곳**
  1. **운영 버그 수정**: 위 예시처럼 실패 재현 테스트를 먼저 고정해 영구 회귀 차단.
  2. **복잡한 정책 · 계산 구현**: 할인·정산·권한처럼 분기가 많은 규칙은 핵심 경계 케이스 3~4개를 먼저 적어 두고 구현하면 리팩토링이 안전해집니다.
  3. **AI 코딩 에이전트에게 구현을 맡길 때**: 에이전트에게 기능과 테스트를 한꺼번에 맡기면 버그 있는 구현에 맞춘 느슨한 테스트를 쓰기 쉽습니다. 사람(또는 스펙)이 기대 동작 테스트를 먼저 작성해 두고 **"이 테스트 파일은 수정하지 말고 모든 케이스가 통과하도록 구현만 작성해"**라고 지시하면 품질 편차가 급격히 줄어듭니다.
- **구현 후에 써도 충분한 곳**
  - 화면 구조가 하루에도 몇 번씩 바뀌는 초기 UI 프로토타이핑
  - 뼈대만 잡는 단순 CRUD API → 형태가 굳은 뒤 4절의 HTTP+DB 통합 테스트로 핵심 경로만 감싸는 편이 훨씬 빠릅니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Red → Green → Refactor</strong>: 실패하는 테스트 작성(Red) → 통과하는 최소 코드 작성(Green) → 초록불 안전망 위에서 구조 정리(Refactor)를 반복하는 TDD 기본 주기</li>
</ul>
</details>

---

## 6. 실행 분리와 트러블슈팅 표

### 6.1 단위 테스트와 통합 테스트 실행 분리하기

단위 테스트와 실제 DB 통합 테스트를 같은 명령으로 묶어 두면, 로컬에서 1초 만에 결과를 보고 싶은 개발자가 결국 테스트 실행 자체를 포기하게 됩니다. **파일명 규칙과 실행 스크립트를 처음부터 분리**해 두는 것이 유지보수의 핵심입니다.

```json
{
  "scripts": {
    "test": "vitest run --exclude '**/*.integration.test.ts'",
    "test:watch": "vitest --exclude '**/*.integration.test.ts'",
    "test:integration": "vitest run '**/*.integration.test.ts'"
  }
}
```

- **`*.test.ts` (단위)**: 외부 I/O 없이 `1~2초` 안에 끝나므로 저장할 때마다(`test:watch`)와 커밋 전에 상시 실행합니다.
- **`*.integration.test.ts` (통합)**: 실제 PostgreSQL 컨테이너가 필요하므로 기능 마무리 시점과 PR CI에서 실행합니다.

### 6.2 테스트가 망가질 때 바로 고치는 트러블슈팅 표

테스트를 운영하다 보면 거의 모든 팀이 아래 5가지 증상을 겪습니다. 증상이 보일 때 바로 꺼내 쓰는 처방전입니다.

| 현장에서 나타나는 증상 | 실제 원인 | 즉시 적용할 처방 |
|---|---|---|
| **리팩토링만 하면 테스트 수십 개가 빨간불** | `toHaveBeenCalledWith` 등 내부 구현·메서드 이름에 결합됨 | 호출 횟수 단언을 지우고 **반환값·저장소 상태 검증**으로 변경, 저장소는 **In-Memory Fake**로 교체 |
| **로컬에선 통과하는데 CI에서 가끔 실패 (Flaky)** | 테스트 간 공유 상태 오염, `new Date()` 시간 의존, 고정 `sleep(500)` | `beforeEach` DB 초기화/트랜잭션 격리, **`Clock` 주입 또는 `vi.useFakeTimers()`**, 조건 대기(`waitFor`)로 교체 |
| **테스트 실행이 너무 느려 로컬에서 안 돌림** | 단순 계산까지 실제 DB·브라우저 E2E로 검증 | 순수 계산은 **1ms 단위 테스트(`*.test.ts`)**로 분리하고 통합 스위트(`*.integration.test.ts`)와 실행 명령 분리 |
| **커버리지 90%인데 운영에서 계산 버그 유출** | `toBeDefined()` 같은 느슨한 단언, 경계값(`>=` vs `>`) 누락 | 구체적 기대값(`toEqual`)으로 단언 강화, **경계값(`-1 / 정각 / +1`)**과 에러 케이스 추가 |
| **단위 테스트는 전부 초록불인데 배포 후 500 에러** | 메모리 Fake와 실제 DB(SQL 제약·락·미들웨어) 간의 **Fake Drift** | 핵심 API 경계에 **4절의 실제 HTTP + DB 통합 테스트** 추가 |

### 마무리

실용적인 테스트의 기준은 단순합니다. **① 돈·권한·버그 재현처럼 중요한 곳에만 집중하고, ② 순수 로직은 1ms 단위 테스트로, DB·인증·동시성은 실제 통합 테스트로 나누며, ③ 내부 구현이 아닌 외부 결과를 단언해 리팩토링을 돕는 것**입니다.

이렇게 작성한 단위·통합·E2E 테스트를 빌드타임·커밋 전·PR 리뷰(UI GIF)·스테이징·배포 직후·주기적 배치 **6개 검증 관문 파이프라인**에 어떻게 배치하는지는 다음 편인 **[AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)**에서 이어집니다.

> **함께 읽으면 좋은 글**
> - 이전 편 (기초 개념): [테스트 기초 개념 정리: 테스트 종류 · 기법 · Test Double · 품질 기준](basics.md)
> - 다음 편 (파이프라인 전략): [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)
> - I/O 경계 분리와 의존성 주입의 설계 기반: [의존성과 경계 설계: DI·헥사고날·클린 아키텍처](../architecture/di-hexagonal-clean.md)
> - 도메인 불변식과 애그리거트 단위 경계: [DDD 전술 설계와 실무 적용: Entity·VO·Aggregate·Outbox·헥사고날](../ddd/tactical.md)
