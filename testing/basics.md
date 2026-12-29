---
title: "테스트 기본기 정리: 테스트 스위트 · 피라미드 · Test Double · TDD"
description: 쿠폰 주문·결제 TypeScript 예시와 함께 테스트 구조(스위트·AAA), 피라미드 vs 트로피, 행위 검증, Test Double 5종, TDD, FIRST 원칙을 개념·예시·실무 트레이드오프 관점으로 정리합니다.
updated: "2026-12-29 11:04"
tags:
  - 테스트
  - 아키텍처
  - AI 에이전트
---

# 테스트 기본기 정리: 테스트 스위트 · 피라미드 · Test Double · TDD

> 이 글은 테스트의 핵심 개념을 **개념 → TypeScript 예시 → 실무 트레이드오프** 순서로 정리합니다. 이렇게 작성한 테스트를 빌드타임부터 배포 후 배치까지 **6개 검증 관문 파이프라인**에 어떻게 배치하는지는 다음 편인 [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)에서 이어집니다.

## 목차
{: .no_toc }

* 목차
{:toc}

테스트 코드를 쓰다 보면 문법보다 **감각**이 중요해집니다. "픽스처를 어디까지 공유할까?", "Mock과 Fake 중 무엇을 고를까?", "TDD를 모든 기능에 써야 할까?" 같은 질문에는 절대 정답이 없고, 각 선택이 가져오는 **트레이드오프**만 존재합니다.

이 글에서는 **"할인 쿠폰 주문·결제 기능"**이라는 하나의 예시를 따라가며 테스트 기본 개념과 실무에서 감수해야 하는 트레이드오프를 차분히 짚어 봅니다.

---

## 1. 테스트의 구조: 스위트 · 픽스처 · AAA 패턴

자동화 테스트는 코드를 수정해도 기존 동작이 깨지지 않았음을 몇 초 안에 보증하는 **회귀 안전망**이자, 경계값과 예외 동작을 최신 상태로 기록하는 **실행 가능한 명세**입니다.

테스트 코드는 보통 아래 5가지 단위로 구성됩니다.

| 단위 | 역할 | 코드 표현 |
|---|---|---|
| **테스트 러너** | 테스트 파일을 찾아 격리 실행하고 Pass/Fail을 집계 | `vitest`, `jest`, `node --test` |
| **테스트 스위트** | 같은 기능·도메인 규칙의 케이스들을 묶은 그룹 | `describe("쿠폰 할인 규칙", ...)` |
| **픽스처 · 훅** | 매 케이스가 깨끗한 상태에서 시작하도록 초기값 준비 | `beforeEach`, `createCoupon()` |
| **테스트 케이스** | 특정 조건에서 하나의 기대 행위를 검증하는 최소 단위 | `it("10,000원 정각이면...", ...)` |
| **단언 (Assertion)** | 실제 실행 결과가 기대값과 일치하는지 판정 | `expect(res.finalPrice).toBe(9_000)` |

케이스 내부는 **Arrange(준비) → Act(실행) → Assert(단언)** 세 구획으로 나누면*(BDD에서는 Given → When → Then)* 실패 시 원인이 어느 단계인지 바로 눈에 들어옵니다.

```typescript
describe("쿠폰 할인 규칙", () => {
  let now: Date;

  beforeEach(() => {
    now = new Date("2026-12-29T00:00:00Z");
  });

  it("최소 주문 금액 10,000원 정각이면 1,000원이 할인되어 9,000원이 된다", () => {
    // Arrange: 이번 케이스의 핵심 조건(10,000원, 할인 1,000원)만 눈에 띄게 준비한다.
    const coupon = createCoupon({ minAmount: 10_000, discount: 1_000 });

    // Act: 검증 대상 함수를 딱 한 번 호출한다.
    const result = applyCouponToOrder({ orderAmount: 10_000, coupon, now });

    // Assert: 구체적인 최종 결과값을 단언한다.
    expect(result.finalPrice).toBe(9_000);
  });
});
```

`beforeEach`에 공통 데이터를 과하게 몰아넣으면 케이스 하나만 읽었을 때 입력 조건이 보이지 않고, 반대로 매번 모든 필드를 복붙하면 코드가 길어집니다. 실무에서는 테스트와 무관한 필수 필드를 `createCoupon()` 같은 빌더 기본값으로 숨기고, **이번 케이스의 결과를 가르는 핵심 조건(`minAmount`, `discount`)만 본문에 명시**하는 편이 가장 읽기 좋습니다.

---

## 2. 테스트 범위와 비중: 피라미드 vs 트로피

테스트는 검증 범위에 따라 **단위(Unit) · 통합(Integration) · E2E(End-to-End)** 세 층위로 나뉩니다. 이 층위의 비중을 어떻게 가져갈지에 대해 대표적인 두 모델이 있습니다.

![테스트 피라미드와 테스트 트로피의 비중 대조 및 속도·비용 대 신뢰도 트레이드오프](img/basics-pyramid-vs-trophy.svg)

- **테스트 피라미드**: 외부 I/O 없는 빠른 **단위 테스트**를 바닥에 가장 넓게 두고, DB·HTTP 경계를 묶는 통합 테스트를 중간, 실제 브라우저 E2E를 꼭대기에 소수만 둡니다.
- **테스트 트로피**: TypeScript·ESLint 같은 **정적 분석**을 바닥에 깔고, 여러 모듈과 실제 경계를 함께 검증하는 **통합 테스트 비중을 가장 크게** 가져갑니다.

쿠폰 주문 기능 하나로 보면 각 층위가 맡는 책임이 다릅니다.

- **단위**: `10,000원` 주문에 `1,000원` 할인 적용 → `9,000원` 계산 검증 (`1ms`)
- **통합**: 같은 1회용 쿠폰에 결제 요청 2건이 동시에 들어올 때 실제 PostgreSQL 락이 중복 할인을 막는지 검증 (`수 초`)
- **E2E**: 브라우저에서 쿠폰 선택 → 결제 버튼 클릭 → 완료 화면 전환 확인 (`수십 초`)

### 실무 트레이드오프 — 속도·격리 vs 실사용 신뢰도

- **단위 테스트에 치우치면** 실행이 1초 안에 끝나고 실패 위치도 정확하지만, 실제 SQL 제약 위반이나 HTTP 인증 미들웨어 누락 같은 **경계 조합 버그**를 놓칩니다.
- **통합·E2E에 치우치면** 실제 사용자 환경과 가까워 신뢰도는 높아지지만, 실행 시간이 길어지고 네트워크·렌더링 타이밍 때문에 **Flaky(간헐적 실패)** 비용이 급격히 커집니다.
- **실무 감각**: "70:20:10" 같은 공식 비율을 외우기보다 **"우리 서비스에서 버그가 실제로 어디서 터지는가"**를 봅니다. 가격·정산·권한처럼 도메인 계산이 복잡하면 피라미드 쪽으로, 단순 CRUD와 화면 상호작용 비중이 크면 정적 분석 + 통합 테스트 중심의 트로피 쪽으로 자연스럽게 기울입니다.

---

## 3. 좋은 단언의 기준: 행위 검증 vs 구현 결합, 그리고 경계값

단언(Assert)을 작성할 때 가장 중요한 구분은 **"내부가 어떻게 동작했는가(구현)"**를 검사하느냐, **"외부에서 어떤 결과가 관찰되는가(행위)"**를 검사하느냐입니다.

```typescript
// Bad (구현 결합): 내부 헬퍼 이름만 computeDiscount로 바꿔도 버그 없이 테스트가 깨진다.
it("할인 계산 헬퍼를 호출한다", () => {
  const spy = vi.spyOn(calculator, "calcDiscount");
  applyCouponToOrder({ orderAmount: 10_000, coupon, now });
  expect(spy).toHaveBeenCalledTimes(1);
});

// Good (행위 검증): 내부 알고리즘을 리팩토링해도 최종 결제 금액(9,000원)만 맞으면 통과한다.
it("10,000원 주문에 1,000원 쿠폰을 적용하면 9,000원을 반환한다", () => {
  const result = applyCouponToOrder({ orderAmount: 10_000, coupon, now });
  expect(result.finalPrice).toBe(9_000);
});
```

입력 케이스를 고를 때는 같은 분기를 타는 값(`15,000원`, `20,000원`)을 여러 번 넣기보다(**동치 분할**), 비교 연산자 오류(`>=` vs `>`)가 가장 많이 터지는 **경계값과 예외 경로**에 집중합니다(**경계값 분석**).

```typescript
it.each([
  { label: "최소 금액 1원 미만", amount: 9_999, expected: 9_999 },
  { label: "최소 금액 정각", amount: 10_000, expected: 9_000 },
  { label: "최소 금액 초과", amount: 10_001, expected: 9_001 },
  { label: "할인액이 주문액보다 큰 경우 0원 하한", amount: 500, expected: 0 },
])("$label($amount원) → 최종 결제 $expected원", ({ amount, expected }) => {
  const coupon = createCoupon({ minAmount: 10_000, discount: 1_000 });
  const result = applyCouponToOrder({ orderAmount: amount, coupon, now });
  expect(result.finalPrice).toBe(expected);
});
```

내부 호출까지 빡빡하게 단언하면 리팩토링마다 거짓 실패가 쌓여 테스트가 방치되고, 반대로 `expect(result).toBeDefined()`처럼 느슨하게 두면 계산이 틀려도 통과합니다. **내부 구조를 바꿔도 깨지지 않되, 외부 계약(결제 금액·에러 코드·저장 상태)이 1원이라도 틀리면 즉시 실패하는 선**에 단언을 맞추는 것이 요점입니다.

---

## 4. 외부 의존성 다루기: Test Double 5종과 비결정성 격리

단위 테스트가 실제 DB, 결제 API, 시스템 시계(`new Date()`)에 직접 붙으면 느려지고 실행 시점에 따라 결과가 달라집니다. 이때 실제 협력 객체를 대신 끼워 넣는 테스트용 대역을 통틀어 **Test Double(테스트 대역)**이라 부릅니다.

| 종류 | 역할 | 검증 초점 | 대표 용도 |
|---|---|---|---|
| **Dummy** | 파라미터 타입만 채우고 실제로 호출되지 않는 빈 객체 | 검증 대상 아님 | 이번 케이스와 무관한 필수 로거 |
| **Stub** | 호출되면 미리 정해 둔 고정 값이나 예외를 반환 | 상태 · 결과 | `FixedClock`, 고정 환율, 외부 오류 시뮬레이션 |
| **Fake** | 메모리 `Map` 등으로 포트 계약을 실제처럼 경량 구현 | **상태 · 결과** | `InMemoryCouponRepo`, 경량 큐·캐시 |
| **Spy** | 실제 호출 횟수와 전달 인자를 기록해 사후에 조회 | 호출 기록 | 메일·알림 발송 등 반환값 없는 부수 효과 |
| **Mock** | 지정한 인자·횟수로 호출될 것을 기대치로 강제 | 호출 상호작용 | 외부 결제 승인 요청 등 호출 자체가 명세인 경계 |

```typescript
// Stub: 시간·난수·UUID 같은 비결정적 요소를 외부에서 주입해 고정한다.
const fixedClock: Clock = { now: () => new Date("2026-12-29T00:00:00Z") };

// Fake: 저장소 포트를 메모리 Map으로 구현해 저장·조회 상태 변화를 실제로 검증한다.
class InMemoryCouponRepo implements CouponRepository {
  private readonly store = new Map<string, Coupon>();
  async findByCode(code: string) { return this.store.get(code) ?? null; }
  async save(coupon: Coupon) { this.store.set(coupon.code, coupon); }
}

// Spy: 반환값이 없는 알림·메일 발송 경계에서 호출 기록을 확인한다.
class SpyMailer implements Mailer {
  readonly sent: string[] = [];
  async send(to: string) { this.sent.push(to); }
}
```

### 실무 트레이드오프 — Mock의 즉각성 vs Fake의 유지보수성과 드리프트

- **Mock(`vi.fn()`)**은 클래스 하나 새로 만들 필요 없이 당장 한 줄로 쓸 수 있어 초기 속도가 빠릅니다. 하지만 테스트가 늘어날수록 반환값 설정이 수십 곳에 복제되고, 프로덕션 코드의 내부 호출 순서만 바뀌어도 테스트가 연쇄적으로 깨집니다.
- **Fake(`InMemoryRepo`)**는 처음에 경량 구현 클래스를 하나 만드는 비용이 들지만, 테스트 수십 곳에서 재사용되며 "저장 후 조회했을 때 상태가 바뀌었는가"라는 결과를 검증하므로 리팩토링에 훨씬 강합니다.
- **주의할 트레이드오프(Fake Drift)**: Fake도 결국 메모리 구현이므로, 시간이 지나며 실제 DB 동작(유니크 제약, 트랜잭션 격리, NULL 정렬 등)과 미묘하게 어긋날 수 있습니다.
- **실무 감각**: [의존성과 경계 설계](../architecture/di-hexagonal-clean.md)처럼 외부 I/O를 포트로 나누어 **단위 테스트는 Stub·Fake를 기본**으로 쓰고, Spy·Mock은 메일·결제처럼 **외부 호출 자체가 명세인 경계**에만 제한합니다. 그리고 Fake와 실제 DB 사이의 괴리는 [6개 관문 전략](overview.md)의 3관문 실제 DB 통합 테스트로 교차 확인합니다.

---

## 5. 테스트 작성 시점: TDD(Red → Green → Refactor)

**TDD(Test-Driven Development)**는 기능을 먼저 구현하고 나중에 테스트를 덧붙이는 대신, **작은 요구사항 하나마다 `Red(실패 테스트) → Green(최소 구현) → Refactor(구조 정리)`의 짧은 주기를 반복**하며 코드와 설계를 함께 키워 가는 개발 방식입니다.

![TDD Red-Green-Refactor 사이클과 AI 코딩 시대에서 실패 테스트를 먼저 고정하는 실용 TDD 루프](img/basics-tdd-cycle.svg)

세 단계를 일부러 쪼개는 데는 각각 이유가 있습니다.

1. **Red (실패 확인)**: 구현 전에 기대 동작을 테스트로 적고 **실제로 실패하는지 실행해 확인**합니다. 처음부터 통과한다면 단언이 비어 있거나 잘못된 대상을 검증하는 가짜 테스트입니다.
2. **Green (최소 통과)**: 이때는 예쁘게 추상화하려 들지 않고, 방금 만든 테스트를 통과시키는 **가장 단순한 코드**만 넣어 빠르게 초록불을 띄웁니다. 설계 고민과 동작 구현을 한 번에 섞지 않기 위함입니다.
3. **Refactor (안전망 위 정리)**: 모든 테스트가 통과하는 초록불을 유지한 채 중복을 걷어내고 의도가 드러나도록 이름을 다듬습니다. 테스트가 안전망이므로 구조를 바꿔도 동작이 깨지지 않음을 즉시 확인합니다.

쿠폰 만료·재사용 차단 규칙을 추가하는 1사이클을 코드로 보면 흐름이 분명해집니다.

```typescript
// 1. Red: "이미 사용한 쿠폰 재적용 금지" 실패 테스트를 먼저 작성하고 실패를 확인한다.
it("이미 사용된 쿠폰을 재적용하면 에러를 던진다", () => {
  const usedCoupon = createCoupon({ minAmount: 10_000, discount: 1_000, used: true });
  expect(() => applyCouponToOrder({ orderAmount: 15_000, coupon: usedCoupon, now }))
    .toThrow("ALREADY_USED_COUPON");
});

// 2. Green: 일단 테스트를 통과시키는 최소 분기만 추가해 초록불을 띄운다.
function applyCouponToOrder({ orderAmount, coupon, now }: ApplyInput) {
  if (coupon.used) throw new Error("ALREADY_USED_COUPON");
  if (coupon.expiresAt < now) throw new Error("EXPIRED_COUPON");
  const discount = orderAmount >= coupon.minAmount ? coupon.discount : 0;
  return { finalPrice: Math.max(0, orderAmount - discount) };
}

// 3. Refactor: 초록불 안전망 위에서 검증 규칙을 도메인 메서드로 분리하고 테스트를 다시 돌린다.
function applyCouponToOrder({ orderAmount, coupon, now }: ApplyInput) {
  coupon.assertUsable(now);
  return { finalPrice: Math.max(0, orderAmount - coupon.discountFor(orderAmount)) };
}
```

### 고전파(Chicago) vs 런던파(Mockist)

TDD를 실천하는 방식은 협력 객체를 다루는 태도에 따라 두 갈래로 나뉩니다. 4절의 Fake vs Mock 선택과도 그대로 연결됩니다.

| 구분 | 고전파 (Chicago) | 런던파 (Mockist) |
|---|---|---|
| **테스트 단위** | 도메인 내부 협력 객체는 실제 구현 사용, 외부 I/O만 Fake·Stub | 대상 클래스를 제외한 모든 협력자를 Mock으로 격리 |
| **검증 초점** | 최종 반환값과 상태 변화 | 객체 간 메서드 호출 계약 (인자 · 횟수) |
| **장점** | 내부 리팩토링에 매우 강하고 실제 조합 버그를 잘 잡음 | 실패 시 문제 클래스 국소화가 빠르고 인터페이스 설계가 선명 |
| **주의점** | 외부 I/O 경계가 분리돼 있지 않으면 셋업이 무거워짐 | 내부 구조 변경마다 Mock 기대치가 연쇄적으로 깨짐 |

### 실무 트레이드오프 — 선작성(TDD)의 명세 고정 vs 후작성의 탐색 속도

- **TDD가 현장에서 실패하는 대표 패턴**: ① 화면 레이아웃이나 API 스펙이 매일 바뀌는 초기 탐색·단순 CRUD까지 교조적으로 강제해 테스트 수정 시간이 개발 시간을 추월할 때, ② 한 번에 너무 큰 테스트를 써서 30분 넘게 Red 상태에 갇혀 흐름이 끊길 때입니다.
- **반대로 항상 구현 뒤에 테스트를 쓰면** 일정에 쫓겨 생략되기 쉽고, 특히 **AI 코딩 에이전트**에게 기능과 테스트를 한꺼번에 맡겼을 때 버그 있는 구현에 맞춰 느슨한 테스트를 써 버리는 가짜 통과 함정에 자주 빠집니다.
- **실무 감각**: TDD는 모든 코드에 쓰는 교리가 아니라 **명세가 분명하고 회귀 비용이 큰 곳에 꺼내는 도구**입니다. **① 복잡한 도메인 계산·상태 전이, ② 운영 버그 수정(재현 Red 테스트 먼저 작성 → 수정 후 영구 회귀 차단), ③ AI 에이전트에게 구현을 위임할 때(사람·스펙이 Red 테스트를 고정하고 테스트 수정 금지 가드레일 부여)**에는 TDD가 압도적으로 유리하고, 초기 UI 탐색이나 단순 CRUD는 구현 후 필요한 경계만 통합 테스트로 보강하는 편이 빠릅니다.

---

## 6. 마무리: 건강한 테스트를 유지하는 FIRST 감각

테스트 스위트가 시간이 지나도 팀의 자산으로 남는지 가늠하는 고전 기준이 **FIRST**입니다.

| 원칙 | 의미 | 무너졌을 때 실무에서 벌어지는 일 |
|---|---|---|
| **Fast (빠름)** | 단위 스위트 전체가 수 초 내 완료 | 느려서 로컬 실행을 포기하고 CI에만 떠넘김 |
| **Independent (독립성)** | 실행 순서를 섞거나 단독 실행해도 동일 결과 | 공유 상태 오염으로 간헐 실패 → 신뢰 붕괴 |
| **Repeatable (반복성)** | 로컬·CI·자정·오프라인 어디서나 동일 결과 | `new Date()`·외부 API 의존으로 Flaky 일상화 |
| **Self-Validating (자가 검증)** | 로그를 눈으로 읽지 않아도 Pass/Fail 자동 판정 | `console.log` 확인이나 느슨한 단언으로 회귀 누락 |
| **Timely (적시성)** | 구현 직전(TDD) 또는 직후 맥락이 살아 있을 때 작성 | "나중에 몰아 쓰기"가 테스트 부채로 고착 |

실무에서 테스트 스위트가 썩기 시작하는 출발점은 대개 **Fast(속도)**와 **Independent(독립성)**가 무너질 때입니다. 느리고 가끔 깨지는 테스트는 아무도 로컬에서 돌리지 않게 되고, 곧 팀 전체가 경고를 무시하게 됩니다.

이제 좋은 테스트 하나를 설계하는 기본기와 실무 트레이드오프가 정리되었습니다. 이어지는 **[AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)**에서는 이 테스트들을 빌드타임·커밋 전·PR 리뷰(UI GIF)·스테이징·배포 직후·주기적 배치 **6개 검증 관문 파이프라인**에 어떻게 배치해 운영까지 안전하게 지킬 수 있는지 살펴봅니다.

> **함께 읽으면 좋은 글**
> - 다음 편 (파이프라인 전략): [AI 코딩 시대의 테스트 전략: 비결정적 코드를 결정적으로 검증하기](overview.md)
> - Fake 주입과 포트 경계의 설계 기반: [의존성과 경계 설계: DI·헥사고날·클린 아키텍처](../architecture/di-hexagonal-clean.md)
> - 도메인 불변식과 애그리거트 단위 경계: [DDD 전술 설계와 실무 적용: Entity·VO·Aggregate·Outbox·헥사고날](../ddd/tactical.md)
