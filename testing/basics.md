---
title: "테스트 기본기 정리: 테스트 스위트 · 피라미드 · Test Double · TDD"
description: 쿠폰 주문·결제 TypeScript 예시를 중심으로 테스트의 역할, 테스트 스위트·AAA 패턴, 피라미드 vs 트로피, Test Double 5종, TDD와 FIRST 원칙까지 실무 기본기를 균형 있게 정리합니다.
updated: "2026-12-29 10:49"
tags:
  - 테스트
  - 아키텍처
  - AI 에이전트
---

# 테스트 기본기 정리: 테스트 스위트 · 피라미드 · Test Double · TDD

> 이 글은 **좋은 테스트 하나를 왜, 어떻게 설계하고 작성하는가(기본기)**를 예시 중심으로 다룹니다. 이렇게 작성한 테스트를 빌드타임부터 배포 후 배치까지 **6개 검증 관문 파이프라인에 언제·어떻게 배치하는지**는 다음 편인 [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)에서 이어집니다.

## 목차
{: .no_toc }

* 목차
{:toc}

## 1. 테스트의 역할, 스위트 구조와 피라미드

자동화 테스트를 꾸준히 유지하는 이유는 단순히 "버그 찾기" 때문이 아닙니다. 실무에서는 세 가지 역할을 동시에 수행합니다.

- **회귀 안전망**: 기능을 추가하거나 버그를 고쳤을 때 기존 동작이 조용히 망가지지 않았음을 몇 초 안에 보증합니다.
- **리팩토링 자유도**: 내부 구현을 과감히 정리해도 외부 계약이 유지된다는 확신을 줍니다. 반대로 테스트하기 유난히 까다로운 코드는 의존성이 과하게 얽혀 있다는 설계 신호입니다.
- **실행 가능한 명세**: 위키 문서는 코드가 바뀌면 낡지만, 통과하는 테스트 스위트는 경계값과 예외 동작을 항상 최신 상태로 보여 줍니다.

### 테스트 스위트 · 픽스처 · 케이스 · AAA 패턴

테스트를 구성하는 기본 단위는 아래 TypeScript 예시 하나로 모두 연결됩니다.

```typescript
// 테스트 스위트(describe): 같은 도메인 규칙에 속한 테스트 케이스들을 목적 단위로 묶는다.
describe("쿠폰 할인 규칙", () => {
  let now: Date;

  // 픽스처 · 훅(beforeEach): 매 케이스가 서로 오염되지 않도록 깨끗한 초기 상태를 매번 새로 만든다.
  beforeEach(() => {
    now = new Date("2026-12-29T00:00:00Z");
  });

  // 테스트 케이스(it): "조건 → 기대 결과"가 문장으로 읽히게 짓고, Arrange → Act → Assert로 나눈다.
  it("최소 주문 금액 10,000원 정각이면 1,000원이 할인되어 9,000원이 된다", () => {
    // Arrange (준비): 검증에 필요한 입력과 대역을 준비한다.
    const coupon = createCoupon({ minAmount: 10_000, discount: 1_000, expiresAt: "2026-12-31T00:00:00Z" });

    // Act (실행): 검증 대상 함수를 딱 한 번 호출한다.
    const result = applyCouponToOrder({ orderAmount: 10_000, coupon, now });

    // Assert (단언): 존재 여부가 아니라 관찰 가능한 구체적 결과값을 판정한다.
    expect(result.finalPrice).toBe(9_000);
  });
});
```

**테스트 러너**(`vitest`, `jest`, `node --test`)가 파일의 스위트를 찾아 각 케이스를 독립 실행하고 Pass/Fail을 집계합니다. 케이스 내부를 **Arrange(준비) → Act(실행) → Assert(단언)**로 고정하면*(BDD에서는 Given → When → Then)* 실패했을 때 원인이 어느 단계인지 즉시 파악됩니다.

| 용어 | 역할 | 예시 |
|---|---|---|
| **테스트 러너** | 테스트 파일을 찾아 격리 실행하고 결과를 집계 | `vitest`, `jest`, `node --test` |
| **테스트 스위트** | 같은 기능·도메인 규칙의 케이스들을 묶은 그룹 | `describe("쿠폰 할인 규칙", ...)` |
| **픽스처 · 훅** | 매 케이스가 독립적으로 시작하도록 초기 상태 준비 | `beforeEach`, `createCoupon()` |
| **테스트 케이스** | 특정 조건에서 하나의 기대 행위를 검증하는 최소 단위 | `it("10,000원 정각이면...", ...)` |
| **단언 (Assertion)** | 실행 결과가 기대값과 일치하는지 판정 | `expect(res.finalPrice).toBe(9_000)` |

### 단위 · 통합 · E2E 비중: 피라미드 vs 트로피

테스트를 모두 브라우저 E2E로 쓰면 느리고 간헐적 실패(Flaky)가 잦아집니다. 반대로 단위 테스트만 있으면 DB 쿼리나 HTTP 권한 경계 버그를 놓칩니다. 이 속도·비용 대 신뢰도 트레이드오프를 배분하는 대표 모델이 **테스트 피라미드**와 **테스트 트로피**입니다.

![테스트 피라미드와 테스트 트로피의 비중 대조 및 속도·비용 대 신뢰도 트레이드오프](img/basics-pyramid-vs-trophy.svg)

- **테스트 피라미드**: 가격·권한·상태 전이처럼 **도메인 로직이 복잡한 백엔드**에 적합합니다. 빠르고 격리된 단위 테스트를 바닥에 가장 넓게 두고, 통합을 중간, E2E를 꼭대기에 소수만 둡니다.
- **테스트 트로피**: 화면 상호작용이나 API CRUD 비중이 큰 **웹·풀스택 서비스**에 실용적입니다. TypeScript·ESLint **정적 분석**을 바닥에 깔고, 여러 모듈과 실제 경계를 함께 검증하는 **통합 테스트 비중을 가장 크게** 가져갑니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>테스트 스위트 (Test Suite)</strong>: 관련된 테스트 케이스들을 목적·모듈 단위로 묶어 함께 실행·관리하는 집합</li>
  <li><strong>픽스처 (Fixture)</strong>: 매 테스트가 동일한 조건에서 시작하도록 준비하는 입력 데이터·초기 상태·대역 객체</li>
  <li><strong>Flaky 테스트</strong>: 코드 변경이 없는데도 실행 시각·네트워크·순서 때문에 통과와 실패가 오락가락하는 테스트</li>
</ul>
</details>

---

## 2. 행위 검증 vs 구현 결합, 그리고 경계값

팀에서 테스트가 버려지는 가장 흔한 경로는 **내부 구현에 결합된 테스트 → 리팩토링마다 거짓 실패(False Positive) → 수정 피로 누적 → `.skip` 방치**입니다. 좋은 테스트는 "어떻게 계산했는가(How)"가 아니라 **"외부에서 무엇이 관찰되는가(What)"**만 단언합니다.

```typescript
// Bad (구현 결합): 내부 헬퍼 이름만 computeDiscount로 바꿔도 버그 없이 테스트가 깨진다.
it("할인 계산 헬퍼를 호출한다", () => {
  const spy = vi.spyOn(calculator, "calcDiscount");
  applyCouponToOrder({ orderAmount: 10_000, coupon, now });
  expect(spy).toHaveBeenCalledTimes(1);
});

// Good (행위 검증): 내부 알고리즘을 리팩토링해도 최종 결제 금액(9,000원) 계약이 유지되면 통과한다.
it("10,000원 주문에 1,000원 쿠폰을 적용하면 9,000원을 반환한다", () => {
  const result = applyCouponToOrder({ orderAmount: 10_000, coupon, now });
  expect(result.finalPrice).toBe(9_000);
});
```

| 구분 | 검증 대상 | 내부 리팩토링 시 반응 | 실무 권장 |
|---|---|---|---|
| **구현 결합 (Bad)** | 내부 메서드명 · 호출 횟수 · private 상태 | 버그 없어도 거짓 실패 발생 | 지양 |
| **행위 검증 (Good)** | 공개 입력에 대한 반환값 · 외부 관찰 상태 | 출력 계약만 맞으면 통과 | 기본 원칙 |

### 케이스 선정: 동치 분할과 경계값 분석

모든 입력을 다 시험할 수 없으므로, 결함이 몰리는 지점을 기준으로 케이스를 고릅니다.

- **동치 분할**: `10,000원 이상` 구간이라면 `15,000원`과 `20,000원`은 같은 분기를 타므로 대표값 하나로 충분합니다.
- **경계값 분석**: 실제 버그는 `>=`를 `>`로 잘못 쓰는 경계에서 가장 많이 터집니다. 최소 금액 `10,000원`이라면 **`9,999` · `10,000` · `10,001`**과 음수 방지 같은 예외 경로를 반드시 고정합니다.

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

단위 테스트가 DB·결제 API·시스템 시계에 의존하면 느려지고 불안정해집니다. 이때 실제 협력 객체를 대신 끼워 넣는 테스트용 대역을 **Test Double(테스트 대역)**이라 부릅니다. 흔히 전부 "Mock"이라 통칭하지만, **상태·결과 검증 중심(리팩토링에 강함)**과 **호출 기록·상호작용 검증 중심(남용 시 깨지기 쉬움)**으로 뚜렷하게 나뉩니다.

![Test Double 5종(Dummy, Stub, Spy, Mock, Fake)의 역할과 상태 검증 대 행위 검증 분류](img/basics-test-doubles.svg)

코드로 보면 다섯 가지 역할 차이가 바로 드러납니다.

```typescript
// 1. Dummy: 시그니처만 채우고 실제로는 호출되지 않는 빈 객체
const dummyLogger: Logger = { info: () => {}, error: () => {} };

// 2. Stub: 호출되면 미리 정한 고정 값·예외를 반환 (시간·환율 등 비결정성 격리에 핵심)
const fixedClock: Clock = { now: () => new Date("2026-12-29T00:00:00Z") };

// 3. Fake (실무 최우선): 메모리 Map으로 저장소 계약을 실제처럼 가볍게 구현
class InMemoryCouponRepo implements CouponRepository {
  private readonly store = new Map<string, Coupon>();
  async findByCode(code: string) { return this.store.get(code) ?? null; }
  async save(coupon: Coupon) { this.store.set(coupon.code, coupon); }
}

// 4. Spy: 호출 횟수·인자를 기록해 사후에 확인 (반환값 없는 부수 효과 검증)
class SpyMailer implements Mailer {
  readonly sent: string[] = [];
  async send(to: string) { this.sent.push(to); }
}

// 5. Mock: 특정 인자·횟수로 호출될 것을 기대·검증 (결제 승인 등 외부 경계 호출 자체가 명세일 때만)
const mockPayment = { charge: vi.fn().mockResolvedValue({ ok: true }) };
```

| 종류 | 한 줄 역할 | 검증 초점 | 실무 사용 기준 |
|---|---|---|---|
| **Dummy** | 파라미터 타입만 채우고 호출 안 됨 | 검증 대상 아님 | 이번 케이스와 무관한 필수 로거 등 |
| **Stub** | 미리 정한 고정 값·예외 반환 | 상태 · 결과 | `FixedClock`, 고정 환율, 에러 시뮬레이션 |
| **Fake** | 메모리 자료구조로 포트 계약 경량 구현 | **상태 · 결과 (최우선)** | `InMemoryCouponRepo`, 경량 큐·캐시 |
| **Spy** | 호출 횟수·인자를 기록해 사후 조회 | 호출 기록 | 메일·알림 발송 등 부수 효과 확인 |
| **Mock** | 지정 인자·횟수 호출 여부를 사전 강제 | 호출 상호작용 | 결제 승인 등 외부 경계 호출 자체가 명세일 때만 |

- **Mock 대신 In-Memory Fake를 우선하는 이유**: [의존성과 경계 설계](../architecture/di-hexagonal-clean.md)처럼 외부 I/O를 포트 인터페이스로 분리해 두면, 테스트 수십 곳마다 `mockResolvedValue(...)`를 반복 설정하는 대신 `InMemoryCouponRepo` 하나를 재사용할 수 있습니다. 저장 후 조회했을 때 **상태가 실제로 바뀌었는지** 검증하므로 내부 쿼리 호출 순서가 바뀌어도 깨지지 않습니다. *(Fake가 못 잡는 실제 SQL 제약과 DB 락은 [6개 관문 전략](overview.md)의 3관문 통합 테스트에서 이어받습니다.)*
- **비결정성 격리**: 코드 내부에서 `new Date()`, `Math.random()`, `crypto.randomUUID()`를 직접 호출하면 자정이나 실행 시점에 따라 테스트가 깨집니다. 위 예시의 `fixedClock`처럼 **시간·ID 생성기를 외부에서 주입**해야 언제 돌려도 같은 결과가 나옵니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Test Double (테스트 대역)</strong>: 테스트 시 실제 DB·API·시계를 대체하는 객체의 총칭 (Dummy·Stub·Fake·Spy·Mock)</li>
  <li><strong>상태 검증 vs 상호작용 검증</strong>: 반환값·저장소 상태 변화를 확인하는 방식(Stub·Fake)과 특정 메서드 호출 횟수·인자를 확인하는 방식(Spy·Mock)</li>
</ul>
</details>

---

## 4. TDD(Red → Green → Refactor)와 AI 시대의 실용 TDD

**TDD(Test-Driven Development)**는 구현을 먼저 짜고 테스트를 덧붙이는 대신, **실패하는 테스트(Red)로 요구사항을 먼저 고정한 뒤 최소 구현(Green)으로 통과시키고, 초록불 안전망 위에서 구조를 정리(Refactor)**하는 짧은 반복 루프입니다.

![TDD Red-Green-Refactor 사이클과 AI 코딩 시대에서 실패 테스트를 먼저 고정하는 실용 TDD 루프](img/basics-tdd-cycle.svg)

```typescript
// 1. Red: "이미 사용한 쿠폰은 다시 적용할 수 없다"는 실패 테스트를 먼저 작성하고 실패를 확인한다.
it("이미 사용된 쿠폰을 재적용하면 에러를 던진다", () => {
  const usedCoupon = createCoupon({ minAmount: 10_000, discount: 1_000, used: true });
  expect(() => applyCouponToOrder({ orderAmount: 15_000, coupon: usedCoupon, now }))
    .toThrow("ALREADY_USED_COUPON");
});

// 2. Green: 과한 설계 없이 방금 만든 테스트를 통과시키는 최소 코드만 먼저 넣는다.
function applyCouponToOrder({ orderAmount, coupon, now }: ApplyInput) {
  if (coupon.used) throw new Error("ALREADY_USED_COUPON");
  // ... 기존 할인 계산 ...
}

// 3. Refactor: 모든 테스트가 초록불인 상태에서 coupon.assertUsable(now) 등으로 구조를 정리한다.
```

| 스타일 | 단위의 범위 | 검증 초점 | 장점 / 주의점 |
|---|---|---|---|
| **고전파 (Chicago)** | 도메인 내부 협력 객체는 실제 구현 사용, 외부 I/O만 Fake | 최종 결과 · 상태 변화 | 리팩토링에 강함 / 외부 경계 분리가 선행돼야 함 |
| **런던파 (Mockist)** | 대상 외 모든 협력 객체를 Mock으로 격리 | 메서드 호출 계약 | 실패 원인 국소화 빠름 / 구조 변경 시 Mock 연쇄 실패 |

- **고전파(Chicago) vs 런던파(Mockist)**: 도메인 내부 협력 객체는 실제 구현을 쓰고 외부 I/O만 Fake로 치환하는 **고전파**가 리팩토링 내성이 높습니다. 모든 협력자를 Mock으로 막는 **런던파**는 실패 위치 국소화는 빠르지만 구조 변경마다 Mock 기대치가 연쇄적으로 깨지기 쉽습니다.
- **AI 코딩 시대에 TDD가 다시 빛나는 이유**: AI 에이전트에게 기능과 테스트를 한 번에 맡기면 자기가 짠 버그 있는 구현에 맞춰 느슨한 테스트를 만들어 버립니다. 반대로 **사람·스펙이 핵심 경계값과 예외를 Red 테스트로 먼저 못 박고("테스트 단언 수정 금지")** 에이전트가 Green을 만들게 하면, 목표가 기계적으로 고정되어 환각과 요구사항 이탈이 크게 줄어듭니다.
- **적용 기준**: 가격·정산·권한 같은 **복잡한 도메인 규칙**과 **운영 버그 재현 수정**(재현 Red 테스트 먼저 작성 → 수정 후 영구 회귀 차단)에 가장 효과적입니다. 화면 레이아웃 탐색이나 단순 CRUD에는 굳이 TDD를 강제하지 않고 구현 후 통합 테스트로 보강하는 편이 빠릅니다.

---

## 5. 좋은 테스트 기준(FIRST), 안티패턴과 마무리

작성한 테스트가 시간이 지나도 팀의 자산으로 남으려면 **FIRST 5가지 기준**을 지켜야 합니다.

| 원칙 | 의미 | 깨졌을 때 나타나는 증상 |
|---|---|---|
| **F — Fast** | 단위 스위트 전체가 수 초 안에 완료 | 느려서 로컬 실행을 건너뛰고 CI에만 떠넘김 |
| **I — Independent** | 실행 순서를 섞거나 단독 실행해도 동일 결과 | A 테스트 뒤에만 B가 통과하는 숨은 순서 의존 |
| **R — Repeatable** | 로컬·CI·자정·오프라인 어디서나 동일 결과 | `Date.now()`나 외부 서버 상태 때문에 간헐 실패 |
| **S — Self-Validating** | 로그를 눈으로 읽지 않아도 Pass/Fail 자동 판정 | `console.log` 눈검증으로 회귀를 놓침 |
| **T — Timely** | 구현 직전(TDD) 또는 직후 맥락이 살아 있을 때 작성 | 나중에 몰아 쓰려다 테스트 부채로 방치 |

### 자주 겪는 안티패턴 5가지

| 자주 겪는 안티패턴 | 깨지는 이유 | 바로잡는 방법 |
|---|---|---|
| `expect(res).toBeDefined()` 같은 느슨한 단언 | 커버리지는 100%지만 계산이 틀려도 통과 | `expect(res.finalPrice).toBe(9_000)`처럼 **구체적 리터럴** 단언 |
| 테스트 간 전역 변수 · 공용 DB 행 공유 | 병렬 실행·순서 변경 시 서로 데이터를 오염 | `beforeEach`나 테스트별 픽스처 빌더로 독립 생성 |
| 테스트 안에 `if` · 계산식 재구현 | 기대값 계산 코드 자체에 버그가 숨어듦 | 기대값은 계산하지 말고 상수 리터럴로 명시 |
| 내부 메서드마다 `vi.spyOn` 남용 | 리팩토링마다 거짓 실패 → `.skip` 방치 | 외부 I/O 경계만 **In-Memory Fake** 적용, 결과만 단언 |
| `await sleep(500)` 고정 대기 | 느린 CI에서 Flaky, 빠른 로컬에서 시간 낭비 | 완료 조건 폴링(`waitFor`) 또는 `FixedClock` · `FakeTimers` 사용 |

### 마무리

테스트 기본기의 핵심은 거창한 프레임워크가 아니라 **작고 독립된 케이스(AAA · FIRST) 위에서 내부 구현이 아닌 관찰 가능한 행위를 단언하고, 외부 경계만 Fake와 결정적 포트로 격리하는 습관**입니다. 여기에 복잡한 규칙과 버그 수정만큼은 Red 테스트를 먼저 고정하는 실용 TDD를 더하면, 사람과 AI 에이전트 모두 안심하고 코드를 바꿀 수 있습니다.

이제 좋은 테스트 하나를 쓰는 기본기가 잡혔다면, 다음 편인 **[AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)**에서 이 테스트들을 빌드타임부터 배포 후 배치까지 **6개 검증 관문 파이프라인**에 어떻게 배치해 운영까지 안전하게 지킬 수 있는지 이어서 확인해 보세요.

> **함께 읽으면 좋은 글**
> - 다음 편 (파이프라인 전략): [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)
> - Fake 주입과 포트 경계의 설계 기반: [의존성과 경계 설계: DI·헥사고날·클린 아키텍처](../architecture/di-hexagonal-clean.md)
> - 도메인 불변식과 애그리거트 단위 경계: [DDD 전술 설계와 실무 적용: Entity·VO·Aggregate·Outbox·헥사고날](../ddd/tactical.md)
