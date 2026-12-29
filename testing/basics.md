---
title: "테스트 기본기 정리: 테스트 스위트 · 피라미드 · Test Double · TDD"
description: 기능 하나를 테스트할 때 순서대로 내리는 4가지 판단(테스트 층위 · AAA와 행위 단언 · 외부 의존성 대역 · TDD 적용 여부)과 건강 점검 기준을 TypeScript 예시 중심으로 정리합니다.
updated: "2026-12-29 10:53"
tags:
  - 테스트
  - 아키텍처
  - AI 에이전트
---

# 테스트 기본기 정리: 테스트 스위트 · 피라미드 · Test Double · TDD

> 이 글은 **기능 하나를 구현했을 때 좋은 테스트를 어떻게 설계할지(4가지 판단 기준)**를 예시 중심으로 정리합니다. 이렇게 작성한 테스트를 빌드타임부터 배포 후 배치까지 **6개 검증 관문에 언제 배치하는지**는 다음 편인 [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)에서 이어집니다.

## 목차
{: .no_toc }

* 목차
{:toc}

테스트를 막상 쓰려고 하면 용어보다 **판단**이 막힙니다. "이건 단위 테스트로 짤까, 통합으로 짤까?", "DB는 Mock으로 막을까, Fake를 쓸까?", "테스트를 먼저 써야 하나?" 같은 질문입니다.

이 글은 **"할인 쿠폰 주문·결제 기능"**을 예로 들어, 개발자가 테스트를 작성하며 순서대로 내리는 **4가지 판단 기준**과 마지막 건강 점검 체크를 정리합니다.

---

## 1. 판단 1 — 어느 층위에서 테스트할까? (단위 · 통합 · E2E)

모든 코드를 브라우저 E2E로 검증하면 느리고 간헐적으로 깨지며(Flaky), 반대로 단위 테스트만 있으면 DB 쿼리·권한 경계 버그를 놓칩니다. 먼저 **코드의 성격에 따라 어느 층위에서 검증할지**부터 정합니다.

![테스트 피라미드와 테스트 트로피의 비중 대조 및 속도·비용 대 신뢰도 트레이드오프](img/basics-pyramid-vs-trophy.svg)

| 지금 테스트하려는 코드 | 선택할 층위 | 이유 |
|---|---|---|
| 할인 계산 · 만료 판정 · 상태 전이 같은 **복잡한 규칙** | **단위 테스트** | 외부 DB 없이 1ms 안에 수십 개 경계값을 빠르게 검증 |
| SQL 제약 · 트랜잭션 락 · HTTP 인가 · 단순 CRUD | **통합 테스트** | 단위 Mock은 SQL·권한 오류를 못 잡으므로 실제 DB·미들웨어 경계로 검증 |
| 쿠폰 선택 → 결제 완료 같은 **핵심 사용자 여정** | **E2E 테스트 (소수)** | 화면·API·DB 전체 연결을 확인하되, 비용이 크므로 핵심 경로만 유지 |
| 타입 불일치 · 문법 · 폴더 의존성 위반 | **정적 분석** | 테스트를 짜기 전에 TypeScript · ESLint로 실행 전 차단 |

- 도메인 계산이 많은 백엔드는 **단위 비중이 큰 피라미드**, UI·CRUD 비중이 큰 웹 서비스는 **정적 분석 + 통합 비중이 큰 트로피** 형태가 자연스럽게 만들어집니다.

---

## 2. 판단 2 — 무엇을 어떻게 단언할까? (AAA · 행위 검증 · 경계값)

층위를 정했다면 이제 테스트 코드를 작성합니다. 좋은 테스트 파일은 **테스트 스위트(`describe`)**로 관련 규칙을 묶고, **`beforeEach` 픽스처**로 매 케이스의 상태를 격리하며, 각 **테스트 케이스(`it`)**를 **Arrange(준비) → Act(실행) → Assert(단언)** 3단계로 나눕니다.

```typescript
describe("쿠폰 할인 규칙", () => {
  let now: Date;

  // 매 케이스마다 초기 상태를 새로 만들어 테스트 간 오염을 막는다.
  beforeEach(() => {
    now = new Date("2026-12-29T00:00:00Z");
  });

  // 이름은 "조건 → 기대 결과"가 문장으로 읽히게 적는다.
  it("최소 주문 금액 10,000원 정각이면 1,000원이 할인되어 9,000원이 된다", () => {
    // Arrange: 입력과 의존성 준비
    const coupon = createCoupon({ minAmount: 10_000, discount: 1_000, expiresAt: "2026-12-31T00:00:00Z" });

    // Act: 검증 대상 함수를 딱 한 번 호출
    const result = applyCouponToOrder({ orderAmount: 10_000, coupon, now });

    // Assert: 존재 여부가 아니라 관찰 가능한 구체적 결과값 단언
    expect(result.finalPrice).toBe(9_000);
  });
});
```

### 기준 A: 내부 구현(How)이 아니라 관찰 가능한 행위(What)만 단언한다

내부 메서드 이름이나 호출 횟수를 단언하면, 버그가 없는 단순 리팩토링에도 테스트가 깨져(거짓 실패) 결국 `.skip`으로 방치됩니다.

```typescript
// Bad (구현 결합): 내부 헬퍼 이름을 computeDiscount로만 바꿔도 테스트가 깨진다.
it("할인 계산 헬퍼를 호출한다", () => {
  const spy = vi.spyOn(calculator, "calcDiscount");
  applyCouponToOrder({ orderAmount: 10_000, coupon, now });
  expect(spy).toHaveBeenCalledTimes(1);
});

// Good (행위 검증): 내부를 어떻게 고치든 최종 결제 금액(9,000원)이 맞으면 통과한다.
it("10,000원 주문에 1,000원 쿠폰을 적용하면 9,000원을 반환한다", () => {
  const result = applyCouponToOrder({ orderAmount: 10_000, coupon, now });
  expect(result.finalPrice).toBe(9_000);
});
```

### 기준 B: 같은 분기는 대표값 1개만, 대신 경계값과 예외를 집중 고정한다

`15,000원`과 `20,000원`은 같은 분기이므로 하나면 충분합니다. 실제 버그는 `>=`를 `>`로 잘못 쓰는 **경계값(`9,999 / 10,000 / 10,001`)**과 음수·만료 같은 **예외 경로**에서 터집니다.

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

## 3. 판단 3 — DB · API · 시계는 무엇으로 대체할까? (Test Double 선택)

단위 테스트가 실제 DB, 외부 결제 API, `new Date()`에 직접 의존하면 느리고 실행 시각에 따라 깨집니다. 이때 외부 의존성을 대신하는 대역(Test Double)은 **필요한 역할에 맞춰 딱 하나만** 고릅니다.

| 상황 | 선택할 대역 | 이유 |
|---|---|---|
| 현재 시각 · 환율처럼 **고정된 값(또는 예외)**만 필요할 때 | **Stub** | `new Date()`·`Math.random()` 같은 비결정성을 제거해 항상 같은 결과 보장 |
| DB 저장소 · 큐처럼 **저장 후 조회되는 상태**가 필요할 때 | **Fake (기본 최우선)** | Mock 반환값을 테스트마다 복붙하지 않고 메모리 `Map` 구현 하나를 재사용, 리팩토링에 강함 |
| 메일 발송 · 결제 승인처럼 **외부 호출 여부 자체가 명세**일 때 | **Spy · Mock (제한 사용)** | 반환값 없는 부수 효과나 외부 경계 호출 인자·횟수를 검증 (내부 클래스에는 사용 금지) |

```typescript
// Stub: 시간·ID 같은 비결정적 요소를 외부에서 주입해 고정한다.
const fixedClock: Clock = { now: () => new Date("2026-12-29T00:00:00Z") };

// Fake: 포트 인터페이스를 메모리 Map으로 경량 구현해 저장·조회 상태를 실제로 검증한다.
class InMemoryCouponRepo implements CouponRepository {
  private readonly store = new Map<string, Coupon>();
  async findByCode(code: string) { return this.store.get(code) ?? null; }
  async save(coupon: Coupon) { this.store.set(coupon.code, coupon); }
}

// Spy / Mock: 메일 발송이나 외부 PG 호출처럼 호출 자체가 명세인 경계에만 제한 사용한다.
class SpyMailer implements Mailer {
  readonly sent: string[] = [];
  async send(to: string) { this.sent.push(to); }
}
```

*(타입 시그니처만 채우고 호출되지 않는 빈 객체는 **Dummy**라고 부릅니다. 또한 Fake는 메모리 `Map`일 뿐이므로 실제 SQL 제약과 동시성 락은 [6개 관문 전략](overview.md)의 3관문 통합 테스트에서 이어서 검증합니다.)*

---

## 4. 판단 4 — 테스트를 먼저 쓸까, 나중에 쓸까? (실용 TDD 기준)

**TDD(Test-Driven Development)**는 구현 전에 **실패하는 테스트(Red)**를 먼저 고정하고, 이를 통과하는 **최소 구현(Green)**을 만든 뒤, 초록불 안전망 위에서 **구조를 정리(Refactor)**하는 개발 방식입니다.

![TDD Red-Green-Refactor 사이클과 AI 코딩 시대에서 실패 테스트를 먼저 고정하는 실용 TDD 루프](img/basics-tdd-cycle.svg)

```typescript
// 1. Red: "이미 사용한 쿠폰 재적용 금지" 실패 테스트를 먼저 작성해 실패를 확인한다.
it("이미 사용된 쿠폰을 재적용하면 에러를 던진다", () => {
  const usedCoupon = createCoupon({ minAmount: 10_000, discount: 1_000, used: true });
  expect(() => applyCouponToOrder({ orderAmount: 15_000, coupon: usedCoupon, now }))
    .toThrow("ALREADY_USED_COUPON");
});

// 2. Green: 과한 추상화 없이 테스트를 통과시키는 최소 코드만 먼저 넣는다.
function applyCouponToOrder({ orderAmount, coupon, now }: ApplyInput) {
  if (coupon.used) throw new Error("ALREADY_USED_COUPON");
  // ... 기존 할인 계산 ...
}

// 3. Refactor: 모든 테스트가 통과하는 상태를 유지하며 coupon.assertUsable(now)로 정리한다.
```

TDD는 모든 코드에 교조적으로 강제할 도구가 아니라, **명세가 분명하고 회귀 비용이 큰 곳**에 선택적으로 쓸 때 효과가 가장 큽니다.

| 작업 상황 | 권장 순서 | 이유 |
|---|---|---|
| 가격·할인·권한 등 **복잡한 도메인 규칙** | **TDD (Red 먼저)** | 경계값과 예외를 구현 전에 못 박고, 구현이 테스트에 맞추도록 유도 |
| 운영에서 제보된 **버그 수정** | **TDD (재현 Red 먼저)** | 버그를 재현하는 실패 테스트를 먼저 만들면 수정 후 동일 버그 재발 영구 차단 |
| **AI 에이전트에게 구현 위임** | **TDD (Red 고정 + 수정 금지)** | AI가 버그 있는 구현에 맞춰 느슨한 테스트를 쓰는 가짜 통과 함정 차단 |
| 초기 **UI 레이아웃 탐색 · 단순 CRUD** | **구현 후 통합 테스트** | 화면·스펙이 빠르게 바뀌는 구간에 TDD를 강제하면 테스트 수정 비용만 증가 |

---

## 5. 최종 점검 — 내 테스트가 건강한가? (FIRST 체크)

작성을 마친 테스트가 시간이 지나도 팀의 자산으로 남는지 아래 **5가지(FIRST)** 기준으로 마지막에 점검합니다.

| 점검 기준 (FIRST) | 흔히 빠지는 함정 | 바로잡는 원칙 |
|---|---|---|
| **Fast (빠름)** | 단위 스위트에 DB·`sleep(500)`이 섞여 수십 초 소요 | 외부 I/O는 Fake, 대기는 `FixedClock`·`waitFor`로 수 초 내 완료 |
| **Independent (독립성)** | 전역 변수·공용 DB 행을 공유해 순서 바꾸면 실패 | `beforeEach`와 테스트별 픽스처로 매 케이스 상태 격리 |
| **Repeatable (반복성)** | `new Date()`·외부 서버 상태에 따라 간헐 실패(Flaky) | 시간·ID·난수를 포트로 주입해 언제 어디서나 동일 결과 보장 |
| **Self-Validating (자가 검증)** | `toBeDefined()`만 확인하거나 `console.log`로 눈검증 | `expect(res.finalPrice).toBe(9_000)`처럼 구체적 리터럴 단언 |
| **Timely (적시성)** | 구현 끝나고 나중에 몰아 쓰려다 테스트 부채로 방치 | 복잡 규칙·버그는 Red 먼저, 나머지는 구현 직후 바로 작성 |

### 마무리

좋은 테스트의 기본기는 용어를 많이 아는 것이 아니라 **네 가지 판단을 일관되게 내리는 것**입니다. **복잡한 규칙은 단위·경계는 통합(판단 1)**, **내부 구현이 아닌 외부 행위와 경계값을 단언(판단 2)**, **외부 I/O는 Fake와 고정 시계로 격리(판단 3)**, **중요한 규칙·버그·AI 작업은 Red 테스트를 먼저 고정(판단 4)**하면 사람과 에이전트 모두 안심하고 코드를 바꿀 수 있습니다.

이제 테스트 하나를 잘 쓰는 판단 기준이 잡혔다면, 다음 편인 **[AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)**에서 이 테스트들을 빌드타임부터 배포 후 배치까지 **6개 검증 관문 파이프라인**에 어떻게 배치해 운영까지 안전하게 지킬 수 있는지 이어서 확인해 보세요.

> **함께 읽으면 좋은 글**
> - 다음 편 (파이프라인 전략): [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)
> - Fake 주입과 포트 경계의 설계 기반: [의존성과 경계 설계: DI·헥사고날·클린 아키텍처](../architecture/di-hexagonal-clean.md)
> - 도메인 불변식과 애그리거트 단위 경계: [DDD 전술 설계와 실무 적용: Entity·VO·Aggregate·Outbox·헥사고날](../ddd/tactical.md)
