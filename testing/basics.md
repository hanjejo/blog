---
title: "테스트 기본기 정리: 테스트 스위트 · 피라미드 · Test Double · TDD"
description: 쿠폰 주문·결제 TypeScript 예시를 중심으로 테스트 스위트·AAA 패턴·피라미드 vs 트로피·Test Double 5종·TDD·안티패턴까지 핵심 기본기만 간결하게 정리합니다.
updated: "2026-12-29 10:45"
tags:
  - 테스트
  - 아키텍처
  - AI 에이전트
---

# 테스트 기본기 정리: 테스트 스위트 · 피라미드 · Test Double · TDD

> 이 글은 **좋은 테스트 하나를 코드로 어떻게 쓰는가(기본기)**를 예시 중심으로 정리합니다. 이렇게 작성한 테스트를 빌드타임부터 배포 후 배치까지 **6개 검증 관문에 언제 배치하는지**는 다음 편인 [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)에서 이어집니다.

## 목차
{: .no_toc }

* 목차
{:toc}

## 1. 테스트 스위트 · AAA 패턴과 테스트 피라미드

자동화 테스트의 목적은 단순합니다. **코드를 고쳐도 기존 동작이 안 깨졌는지 몇 초 안에 확인**하는 것입니다. 먼저 테스트 코드의 기본 뼈대부터 예시로 봅니다.

```typescript
// 테스트 스위트(describe): 관련 테스트 케이스들을 목적 단위로 묶는다.
describe("쿠폰 할인 규칙", () => {
  let now: Date;

  // 픽스처 · 훅(beforeEach): 매 케이스가 서로 영향을 주지 않도록 초기 상태를 새로 만든다.
  beforeEach(() => {
    now = new Date("2026-12-29T00:00:00Z");
  });

  // 테스트 케이스(it): 조건과 기대 결과를 문장으로 적고 Arrange → Act → Assert로 나눈다.
  it("최소 주문 금액 10,000원 정각이면 1,000원이 할인되어 9,000원이 된다", () => {
    // Arrange (준비): 입력과 의존성을 준비한다.
    const coupon = createCoupon({ minAmount: 10_000, discount: 1_000, expiresAt: "2026-12-31T00:00:00Z" });

    // Act (실행): 검증 대상 함수를 딱 한 번 호출한다.
    const result = applyCouponToOrder({ orderAmount: 10_000, coupon, now });

    // Assert (단언): 존재 여부가 아니라 구체적인 결과값을 확인한다.
    expect(result.finalPrice).toBe(9_000);
  });
});
```

- **테스트 러너**(`vitest`, `jest`, `node --test`)가 파일 안의 **테스트 스위트(`describe`)**를 찾아 각 **테스트 케이스(`it`)**를 실행하고 Pass/Fail을 집계합니다.
- 케이스 내부를 **Arrange(준비) → Act(실행) → Assert(단언)**로 나누면, 실패했을 때 무엇이 잘못됐는지 3초 안에 읽힙니다. *(BDD에서는 Given → When → Then으로 부릅니다.)*

### 단위 · 통합 · E2E 비중: 피라미드 vs 트로피

모든 기능을 브라우저 E2E로 검증하면 느리고 간헐적으로 깨집니다(Flaky). 반대로 단위 테스트만 있으면 DB·HTTP 경계 버그를 놓칩니다.

![테스트 피라미드와 테스트 트로피의 비중 대조 및 속도·비용 대 신뢰도 트레이드오프](img/basics-pyramid-vs-trophy.svg)

- **테스트 피라미드**: 가격·권한·상태 전이처럼 도메인 계산이 복잡한 백엔드에 적합합니다. 빠르고 격리된 단위 테스트를 가장 많이 둡니다.
- **테스트 트로피**: UI·CRUD 비중이 큰 웹 서비스에 적합합니다. TypeScript·ESLint **정적 분석**을 바닥에 깔고 **통합 테스트 비중을 가장 크게** 둡니다.

---

## 2. 행위 검증 vs 구현 결합, 그리고 경계값

테스트가 리팩토링마다 깨져 버려지는 가장 흔한 이유는 **외부 결과(What)가 아니라 내부 구현(How)을 단언**하기 때문입니다.

```typescript
// Bad (구현 결합): 내부 헬퍼 이름만 computeDiscount로 바꿔도 버그 없이 테스트가 깨진다.
it("할인 계산 헬퍼를 호출한다", () => {
  const spy = vi.spyOn(calculator, "calcDiscount");
  applyCouponToOrder({ orderAmount: 10_000, coupon, now });
  expect(spy).toHaveBeenCalledTimes(1);
});

// Good (행위 검증): 내부를 어떻게 리팩토링하든 최종 결제 금액(9,000원)만 맞으면 통과한다.
it("10,000원 주문에 1,000원 쿠폰을 적용하면 9,000원을 반환한다", () => {
  const result = applyCouponToOrder({ orderAmount: 10_000, coupon, now });
  expect(result.finalPrice).toBe(9_000);
});
```

### 케이스 선정: 경계값과 예외를 먼저 고정하기

`15,000원`, `20,000원`처럼 같은 분기를 타는 값은 하나면 충분합니다. 대신 실제 버그가 몰리는 **경계값(`9,999` / `10,000` / `10,001`)과 실패 경로**를 묶어 검증합니다.

```typescript
it.each([
  { label: "최소 금액 1원 미만", amount: 9_999, expected: 9_999 },
  { label: "최소 금액 정각", amount: 10_000, expected: 9_000 },
  { label: "최소 금액 초과", amount: 10_001, expected: 9_001 },
  { label: "할인액이 주문액보다 큰 경우 0원 하한", amount: 500, expected: 0 },
])("$label($amount원) → 최종 결제 $expected원", ({ amount, expected }) => {
  const coupon = createCoupon({ minAmount: 10_000, discount: 1_000, expiresAt: "2026-12-31T00:00:00Z" });
  const result = applyCouponToOrder({ orderAmount: amount, coupon, now });
  expect(result.finalPrice).toBe(expected);
});
```

---

## 3. Test Double 5종과 비결정성 격리

단위 테스트에서 DB·결제 API·시스템 시계 대신 끼워 넣는 대역을 **Test Double**이라 부릅니다. 흔히 전부 "Mock"이라 통칭하지만 코드로 보면 역할이 다릅니다.

```typescript
// 1. Dummy: 시그니처만 채우고 실제로 쓰지 않는 빈 객체
const dummyLogger: Logger = { info: () => {}, error: () => {} };

// 2. Stub: 호출되면 미리 정한 고정 값을 반환 (비결정성 격리에 핵심)
const fixedClock: Clock = { now: () => new Date("2026-12-29T00:00:00Z") };

// 3. Fake (최우선 권장): 메모리 Map으로 저장소 계약을 실제처럼 가볍게 구현
class InMemoryCouponRepo implements CouponRepository {
  private readonly store = new Map<string, Coupon>();
  async findByCode(code: string) { return this.store.get(code) ?? null; }
  async save(coupon: Coupon) { this.store.set(coupon.code, coupon); }
}

// 4. Spy: 호출 사실을 배열에 기록해 사후에 확인
class SpyMailer implements Mailer {
  readonly sent: string[] = [];
  async send(to: string) { this.sent.push(to); }
}

// 5. Mock: 특정 인자·횟수로 호출됐는지 자체 기대치로 검증 (외부 경계만 제한 사용)
const mockPayment = { charge: vi.fn().mockResolvedValue({ ok: true }) };
```

| 구분 | 검증 초점 | 언제 쓰는가 |
|---|---|---|
| **Dummy · Stub · Fake** | **상태 · 결과** (리팩토링에 강함) | 기본 선택. 특히 DB 저장소는 Mock 반복 대신 **In-Memory Fake** 재사용 |
| **Spy · Mock** | **호출 기록 · 횟수** (남용 시 깨짐) | 메일 발송·결제 승인처럼 **외부 호출 자체가 핵심 명세**일 때만 제한 사용 |

- **비결정성 격리**: 코드 안에서 `new Date()`, `Math.random()`, `crypto.randomUUID()`를 직접 호출하면 자정이나 실행 시점에 따라 테스트가 깨집니다. 위 예시의 `fixedClock`처럼 **시간·ID 생성기를 외부에서 주입**해야 항상 같은 결과가 나옵니다. *(Fake가 못 잡는 실제 SQL 제약과 DB 락은 [6개 관문 전략](overview.md)의 3관문 통합 테스트에서 검증합니다.)*

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Test Double (테스트 대역)</strong>: 테스트 시 실제 DB·API·시계를 대체하는 객체의 총칭 (Dummy·Stub·Fake·Spy·Mock)</li>
  <li><strong>In-Memory Fake</strong>: 실제 DB 없이 메모리 자료구조로 포트 인터페이스의 저장·조회 계약을 구현한 경량 대역</li>
</ul>
</details>

---

## 4. TDD(Red → Green → Refactor)와 AI 시대의 실용 TDD

**TDD**는 기능보다 **실패하는 테스트(Red)를 먼저 쓰고**, 이를 통과시키는 **최소 구현(Green)**을 만든 뒤, 초록불 안전망 위에서 **구조를 정리(Refactor)**하는 짧은 반복 루프입니다.

```typescript
// 1. Red: "이미 사용한 쿠폰은 다시 적용할 수 없다"는 실패 테스트를 먼저 고정한다.
it("이미 사용된 쿠폰을 재적용하면 에러를 던진다", () => {
  const usedCoupon = createCoupon({ minAmount: 10_000, discount: 1_000, used: true });
  expect(() => applyCouponToOrder({ orderAmount: 15_000, coupon: usedCoupon, now }))
    .toThrow("ALREADY_USED_COUPON");
});

// 2. Green: 테스트를 통과시키는 최소 코드만 먼저 작성한다.
function applyCouponToOrder({ orderAmount, coupon, now }: ApplyInput) {
  if (coupon.used) throw new Error("ALREADY_USED_COUPON");
  // ... 기존 할인 계산 ...
}

// 3. Refactor: 테스트가 통과하는 상태를 유지하며 검증 조건을 coupon.assertUsable(now) 등으로 정리한다.
```

- **고전파(Chicago) vs 런던파(Mockist)**: 도메인 협력 객체는 실제 구현을 쓰고 외부 I/O만 Fake로 치환하는 **고전파**가 리팩토링 내성이 높습니다. 모든 협력자를 Mock으로 막는 **런던파**는 구조 변경마다 테스트가 연쇄적으로 깨지기 쉽습니다.
- **AI 코딩에서 TDD가 강력한 이유**: AI에게 기능과 테스트를 한꺼번에 맡기면 버그 있는 구현에 맞춰 느슨한 테스트를 만들어 버립니다. 대신 **핵심 경계값·예외를 Red 테스트로 먼저 못 박고("테스트 수정 금지")** 에이전트가 Green을 만들게 하면 환각과 요구사항 이탈이 크게 줄어듭니다.
- **적용 기준**: 복잡한 도메인 계산, 상태 전이, **운영 버그 재현 수정**에 가장 효과적입니다. 반대로 화면 레이아웃 탐색이나 단순 CRUD에는 굳이 TDD를 강제하지 않고 구현 후 통합 테스트로 보강하는 편이 빠릅니다.

---

## 5. 좋은 테스트 기준(FIRST)과 실무 안티패턴

좋은 테스트는 **FIRST** 다섯 가지를 지킵니다: **Fast**(수 초 내 완료) · **Independent**(순서 무관 단독 통과) · **Repeatable**(언제 어디서나 동일 결과) · **Self-Validating**(로그 눈검증 없이 Pass/Fail 판정) · **Timely**(구현 직전·직후 작성).

실무에서 이 기준이 무너지는 대표적인 안티패턴과 처방은 아래와 같습니다.

| 자주 겪는 안티패턴 | 깨지는 이유 | 바로잡는 방법 |
|---|---|---|
| `expect(res).toBeDefined()` 같은 느슨한 단언 | 커버리지는 100%지만 계산이 틀려도 통과 | `expect(res.finalPrice).toBe(9_000)`처럼 **구체적 리터럴** 단언 |
| 테스트 간 전역 변수 · 공용 DB 행 공유 | 병렬 실행·순서 변경 시 서로 데이터를 오염 | `beforeEach`나 테스트별 픽스처 빌더로 독립 생성 |
| 테스트 안에 `if` · 계산식 재구현 | 기대값 계산 코드 자체에 버그가 숨어듦 | 기대값은 계산하지 말고 상수 리터럴로 명시 |
| 내부 메서드마다 `vi.spyOn` 남용 | 리팩토링할 때마다 거짓 실패 발생 → `.skip` 방치 | 외부 I/O 경계만 **In-Memory Fake** 적용, 결과만 단언 |
| `await sleep(500)` 고정 대기 | 느린 CI에서 Flaky, 빠른 로컬에서 시간 낭비 | 완료 조건 폴링(`waitFor`) 또는 `FixedClock` · `FakeTimers` 사용 |

### 마무리

테스트 기본기는 결국 **"작고 독립된 케이스(AAA)에서, 내부 구현이 아닌 관찰 가능한 행위를 단언하고, 외부 경계만 Fake와 고정 시계로 격리한다"**는 한 줄로 요약됩니다. 여기에 복잡한 규칙과 버그 수정만큼은 Red 테스트를 먼저 고정하면 사람과 AI 에이전트 모두 안심하고 코드를 바꿀 수 있습니다.

이제 좋은 테스트 하나를 쓰는 기본기가 잡혔다면, 다음 편인 **[AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)**에서 이 테스트들을 빌드타임부터 배포 후 배치까지 **6개 검증 관문 파이프라인**에 어떻게 배치하는지 이어서 확인해 보세요.

> **함께 읽으면 좋은 글**
> - 다음 편 (파이프라인 전략): [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)
> - Fake 주입과 포트 경계의 설계 기반: [의존성과 경계 설계: DI·헥사고날·클린 아키텍처](../architecture/di-hexagonal-clean.md)
> - 도메인 불변식과 애그리거트 단위 경계: [DDD 전술 설계와 실무 적용: Entity·VO·Aggregate·Outbox·헥사고날](../ddd/tactical.md)
