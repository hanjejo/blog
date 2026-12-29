---
title: "DDD 기초와 전략 설계: 유비쿼터스 언어·서브도메인·바운디드 컨텍스트·컨텍스트 맵"
description: CRUD 중심 설계의 한계에서 출발해 유비쿼터스 언어, 서브도메인 투자 전략, 바운디드 컨텍스트, 컨텍스트 맵과 ACL, 이벤트 스토밍까지 DDD 전략 설계를 정리합니다.
updated: "2026-12-27 23:27"
tags:
  - DDD
series_order: 1
---

# DDD 기초와 전략 설계: 유비쿼터스 언어·서브도메인·바운디드 컨텍스트·컨텍스트 맵

## 목차
{: .no_toc }

* 목차
{:toc}

## 1. DDD란 무엇인가

**DDD(Domain-Driven Design, 도메인 주도 설계)**는 복잡한 비즈니스 문제를 소프트웨어로 풀 때, DB 테이블이나 기술 프레임워크가 아니라 **비즈니스 도메인(업무 개념과 규칙) 자체를 설계의 중심**에 두는 접근 방식입니다.

초기 서비스에서는 화면과 DB 테이블을 1:1로 잇는 **CRUD 중심 설계**가 가장 빠릅니다. 하지만 기능이 늘어나고 할인·배송·정산·환불 같은 규칙이 얽히기 시작하면 `OrderService` 한 파일에 수천 줄의 `if/else`가 몰리고, 하나의 컬럼을 고쳤을 때 전혀 무관한 부서 기능이 깨지는 **진흙 덩어리(Big Ball of Mud)**가 됩니다.

![CRUD 중심 설계와 DDD 2층 구조 비교](img/ddd-crud-vs-domain.svg)

DDD는 이 복잡성을 **두 층위**로 나누어 다룹니다.

- **전략 설계 (Strategic Design — 이 글 1편)**: 큰 문제를 어디서 자를지(경계), 어디에 역량을 집중할지(서브도메인), 팀과 시스템이 어떤 언어로 협업할지(유비쿼터스 언어·컨텍스트 맵)를 결정합니다.
- **전술 설계 (Tactical Design — 2편)**: 나눠 놓은 경계 내부를 엔티티, 값 객체, 애그리거트, 도메인 이벤트 같은 코드 구조로 단단하게 구현합니다.

이 글은 DDD의 큰 그림을 **① 공통 언어 맞추기(2절) → ② 문제 영역과 경계 나누기(3~4절) → ③ 경계 간 협업·발굴(5~6절) → ④ 실무 실패 진단(7절)** 순서로 풀어냅니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>도메인 (Domain)</strong>: 소프트웨어가 해결하려는 핵심 업무 영역(예: 이커머스의 주문·결제·배송·정산)</li>
  <li><strong>Big Ball of Mud</strong>: 경계와 구조가 무너져 어디를 고쳐도 사이드 이펙트가 터지는 얽힌 코드베이스를 가리키는 안티패턴</li>
  <li><strong>전략 설계 / 전술 설계</strong>: 전략 설계는 시스템·조직의 큰 경계를 나누는 설계, 전술 설계는 그 경계 내부의 객체·트랜잭션 코드 설계</li>
</ul>
</details>

---

## 2. 유비쿼터스 언어 (Ubiquitous Language)

복잡한 도메인에서 가장 흔한 버그는 알고리즘 실수가 아니라 **말과 코드의 불일치**에서 나옵니다. 기획자는 *"청약 철회 시 위약금을 차감한다"*고 말하는데, 개발자는 코드에 `updateStatus(id, "C2")`와 `calcFee(id, true)`라고 적으면, 대화할 때마다 머릿속으로 번역이 일어나고 몇 달 뒤에는 아무도 `"C2"`의 정확한 업무 조건을 모르게 됩니다.

![번역 비용이 쌓이는 소통과 유비쿼터스 언어 대조](img/ddd-ubiquitous-language.svg)

**유비쿼터스 언어**는 도메인 전문가(기획·운영·현업)와 개발자가 **회의, 기획서, 테스트, API, 클래스·메서드 이름까지 같은 용어**를 쓰도록 맞추는 원칙입니다.

### 코드로 보는 차이

```typescript
// ❌ 번역이 필요한 코드: 업무 의도가 숨겨져 있고 상태 코드의 의미를 추측해야 한다.
async function cancelOrder(orderId: string, flag: boolean) {
  const row = await db.orders.findById(orderId);
  if (row.status === 'S3' || row.status === 'S4') {
    throw new Error('ERR_INVALID_STATE');
  }
  const penalty = flag ? Math.floor(row.total * 0.1) : 0;
  await db.orders.update(orderId, { status: 'C2', fee: penalty });
}

// ✅ 유비쿼터스 언어가 반영된 코드: 현업의 규칙이 메서드와 타입 이름에 그대로 드러난다.
async function withdrawOrder(orderId: OrderId, policy: WithdrawalFeePolicy) {
  // 주문 도메인 객체가 직접 "출고 전 철회 가능" 불변식과 위약금 계산을 수행한다.
  const order = await orderRepository.findById(orderId);
  order.withdraw(policy);
  await orderRepository.save(order);
}
```

핵심은 용어집을 위키에 박제해 두는 것이 아니라, **현업에서 쓰는 단어가 바뀌면 코드의 클래스·메서드 이름도 함께 리팩토링**해 말과 코드의 거리를 0으로 유지하는 것입니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>유비쿼터스 언어 (Ubiquitous Language)</strong>: 특정 바운디드 컨텍스트 안에서 현업·기획·개발·코드가 공통으로 사용하는 보편 도메인 언어</li>
</ul>
</details>

---

## 3. 문제 공간 나누기: 서브도메인 (Core · Supporting · Generic)

DDD를 처음 도입할 때 가장 흔한 오해는 **"회사의 모든 서비스에 DDD를 적용해야 한다"**는 생각입니다. 모든 영역에 같은 공수를 쓰면 정작 돈과 경쟁력이 나오는 핵심 영역에 쓸 시간이 사라집니다.

DDD는 먼저 문제 공간(비즈니스 전체)을 **서브도메인(Subdomain)**으로 나누고, **비즈니스 차별화**와 **도메인 복잡도** 두 축으로 투자 수준을 결정합니다.

![비즈니스 차별화와 복잡도로 본 핵심·지원·일반 서브도메인 투자 매트릭스](img/ddd-subdomain-matrix.svg)

| 서브도메인 유형 | 특징 | 예시 (이커머스) | 권장 구현 전략 |
|---|---|---|---|
| **핵심 (Core)** | 우리 회사만의 경쟁 우위, 규칙이 복잡하고 자주 바뀜 | 동적 가격 책정, 맞춤 추천, 핵심 주문·정산 정책 | **최정예 인력 투입 · 깊은 DDD 모델링 직접 구현** |
| **지원 (Supporting)** | 비즈니스 운영에 필요하지만 그 자체가 차별화 요소는 아님 | 사내 어드민, 상품 검수 툴, 기본 카탈로그 관리 | 단순 CRUD · 트랜잭션 스크립트로 빠르게 구현 |
| **일반 (Generic)** | 업계 표준 문제가 이미 풀려 있는 범용 영역 | OAuth 인증, PG 결제, 이메일/푸시 알림, 검색 엔진 | **직접 만들지 않고 SaaS·오픈소스 도입 + ACL로 감쌈** |

> 정리하면, **깊은 DDD 전술 설계(2편)는 핵심 서브도메인(Core)에 집중**하고, 지원·일반 영역은 단순하게 가져가는 것이 DDD의 원래 의도입니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>문제 공간 / 해결 공간</strong>: 문제 공간은 비즈니스가 풀어야 할 영역(서브도메인), 해결 공간은 이를 구현한 소프트웨어 경계(바운디드 컨텍스트)</li>
  <li><strong>트랜잭션 스크립트 (Transaction Script)</strong>: 복잡한 객체 모델 없이 유스케이스 하나를 절차적 함수 하나로 단순하게 처리하는 구현 패턴</li>
</ul>
</details>

---

## 4. 해결 공간의 경계: 바운디드 컨텍스트 (Bounded Context)

유비쿼터스 언어는 **전사 공통으로 하나만 만들 수 없습니다.** 같은 **"상품"**이라는 단어라도 부서마다 관심사와 규칙이 완전히 다르기 때문입니다.

- **카탈로그 팀**: 상품명, 상세 설명, 이미지, 노출 카테고리가 중요합니다.
- **주문 팀**: 주문 시점의 가격 스냅샷, 수량, 쿠폰 적용 가능 여부가 중요합니다.
- **배송 팀**: 무게(g), 부피, 냉장 여부, 출고 창고 위치가 중요합니다.
- **정산 팀**: 판매자 ID, 수수료율, 부가세 과면세 여부가 중요합니다.

![카탈로그·주문·배송·정산 바운디드 컨텍스트별 상품 모델 분리](img/ddd-bounded-context.svg)

이것을 하나의 거대한 `Product` 클래스와 테이블에 전부 우겨 넣으면 컬럼이 80개에 달하는 괴물 모델이 되고, 배송 팀이 `weightGrams`를 고치려다 정산 팀 테스트가 깨집니다.

**바운디드 컨텍스트(Bounded Context)**는 **특정 도메인 모델과 유비쿼터스 언어가 일관되게 적용되는 명시적 경계**입니다. 경계가 다르면 같은 현실 대상을 가리키더라도 **서로 다른 모델**을 따로 가집니다.

### 코드로 보는 컨텍스트별 모델 분리

```typescript
// 카탈로그 컨텍스트: 탐색과 전시에 필요한 속성만 가진다.
export interface CatalogItem {
  readonly productId: string;
  readonly displayName: string;
  readonly description: string;
  readonly categoryPath: string[];
  readonly imageUrls: string[];
}

// 주문 컨텍스트: 결제 시점의 가격 스냅샷과 수량만 가진다(카탈로그 가격이 바뀌어도 주문액은 불변).
export interface OrderLine {
  readonly productId: string;
  readonly unitPriceAtPurchase: Money;
  readonly quantity: number;
}

// 배송 컨텍스트: 물리적 포장과 출고에 필요한 속성만 가진다.
export interface ParcelItem {
  readonly sku: string;
  readonly weightGrams: number;
  readonly requiresColdChain: boolean;
  readonly warehouseCode: string;
}
```

주의할 점은 **바운디드 컨텍스트가 반드시 별도의 마이크로서비스(MSA)를 뜻하지는 않는다**는 것입니다. 단일 배포 단위의 **모듈러 모놀리스(Modular Monolith)** 안에서도 패키지·모듈·DB 스키마 경계만 엄격히 나누면 바운디드 컨텍스트를 충분히 실현할 수 있습니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>바운디드 컨텍스트 (Bounded Context)</strong>: 특정 유비쿼터스 언어와 도메인 모델이 유효하게 적용되는 명시적 경계</li>
  <li><strong>모듈러 모놀리스 (Modular Monolith)</strong>: 하나의 프로세스로 배포하지만 내부를 바운디드 컨텍스트 단위의 독립 모듈로 강하게 격리한 아키텍처</li>
</ul>
</details>

---

## 5. 컨텍스트 간 협업: 컨텍스트 맵 (Context Map)

바운디드 컨텍스트를 나누고 나면 결국 컨텍스트끼리 데이터를 주고받아야 합니다. 이때 **어느 쪽이 변경 주도권(Upstream)을 쥐고, 어느 쪽이 영향을 받는지(Downstream), 경계에서 어떻게 번역할지**를 정리한 지도가 **컨텍스트 맵(Context Map)**입니다.

![컨텍스트 맵과 부패 방지 계층(ACL)의 외부 모델 격리 흐름](img/ddd-context-map-acl.svg)

### 실무에서 자주 쓰이는 5가지 통합 패턴

| 패턴 | 방향 / 관계 | 언제 쓰는가 |
|---|---|---|
| **ACL (Anti-Corruption Layer, 부패 방지 계층)** | Downstream이 방어막 배치 | 외부 결제 PG·레거시 ERP의 지저분한 스펙이 우리 핵심 모델에 침투하는 것을 막을 때 **(실무 최빈출)** |
| **OHS · Published Language** | Upstream이 표준 API·이벤트 공개 | 주문 컨텍스트처럼 여러 소비자(배송·정산·알림)가 구독하는 공개 계약을 버전 관리할 때 |
| **Customer-Supplier** | Upstream ↔ Downstream 협의 | 사내 팀끼리 소비자 요구를 우선순위에 반영해 API를 함께 진화시킬 때 |
| **Conformist (순응자)** | Downstream이 Upstream 모델 그대로 수용 | 번역 비용을 들일 가치가 없거나(지원 도메인), Upstream 스펙이 이미 표준인 경우 |
| **Shared Kernel (공유 커널)** | 양측이 소규모 공통 모델 공유 | 돈(`Money`)·통화·기간처럼 변경이 매우 드문 핵심 값 객체만 최소한으로 공유할 때 |

### 코드로 보는 ACL(부패 방지 계층) 예시

외부 PG사의 암호 같은 응답(`res_cd: "0000"`, `amt_str: "50000"`)을 도메인 코드에 직접 노출하지 않고, 경계의 ACL 어댑터에서 우리 도메인 언어로 번역합니다.

```typescript
// 외부 PG사가 내려주는 원시 응답(우리 도메인 규칙과 무관한 벤더 스펙)
interface ExternalPgResponse {
  res_cd: string;     // "0000"이면 승인 성공
  amt_str: string;    // 문자열 금액
  tid: string;        // 벤더 거래 번호
  err_msg?: string;
}

// 우리 주문 컨텍스트의 깨끗한 도메인 모델
export type PaymentApproval =
  | { readonly status: 'APPROVED'; readonly transactionId: string; readonly amount: Money }
  | { readonly status: 'DECLINED'; readonly reason: string };

// ACL(부패 방지 계층): 외부 스펙을 도메인 언어로 번역해 오염을 경계에서 차단한다.
export function translatePgResponse(raw: ExternalPgResponse): PaymentApproval {
  // 외부 성공 코드("0000") 해석 로직을 ACL 안에 가두어 도메인 코드가 벤더 코드를 몰라도 되게 한다.
  if (raw.res_cd !== '0000') {
    return { status: 'DECLINED', reason: raw.err_msg ?? 'PG 승인 거절' };
  }

  return {
    status: 'APPROVED',
    transactionId: raw.tid,
    amount: Money.krw(Number(raw.amt_str))
  };
}
```

이렇게 ACL을 두면 나중에 PG사를 교체하더라도 주문 도메인 코드는 한 줄도 건드리지 않고 번역기(어댑터)만 바꾸면 됩니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Upstream / Downstream</strong>: API·이벤트 스키마를 제공하는 쪽이 Upstream, 이를 소비하고 변경 영향을 받는 쪽이 Downstream</li>
  <li><strong>ACL (Anti-Corruption Layer)</strong>: 외부 시스템이나 레거시의 어색한 모델이 내부 도메인 모델을 오염시키지 않도록 경계에서 변환해 주는 방어 계층</li>
  <li><strong>OHS (Open Host Service) / Published Language</strong>: 다수의 소비자를 위해 공개된 프로토콜(API)과 잘 문서화된 공통 데이터 교환 스키마</li>
</ul>
</details>

---

## 6. 실무에서 경계 찾기: 이벤트 스토밍 (Event Storming)

이론은 알겠는데 **"막상 우리 서비스의 바운디드 컨텍스트를 어디서 잘라야 할지 모르겠다"**는 질문을 가장 많이 받습니다. 실무에서 이를 찾는 가장 효과적인 워크숍 기법이 **이벤트 스토밍(Event Storming)**입니다.

![이벤트 스토밍 스티키노트 흐름과 바운디드 컨텍스트 경계 도출](img/ddd-event-storming.svg)

핵심은 테이블 설계(ERD)부터 그리지 않고, **비즈니스에서 실제로 일어나는 과거형 사건(Domain Event)**을 시간순으로 벽에 붙이는 것에서 출발하는 점입니다.

1. **도메인 이벤트(주황색) 나열**: *"주문이 생성됨" → "결제가 승인됨" → "주문이 취소됨" → "환불이 완료됨"*처럼 과거형 사실을 시간순으로 붙입니다.
2. **커맨드(파란색) · 액터(노란색) 연결**: 각 이벤트를 일으키는 사용자의 명령(*"주문 취소 요청"*)과 주체(*"구매자"*)를 앞에 붙입니다.
3. **애그리거트(초록색) · 정책(보라색) 도출**: 명령을 받아 규칙을 검증하는 주체(`Order`)와, 이벤트 뒤에 자동으로 이어지는 반응 규칙(*"주문 취소됨 → 환불 실행"*)을 연결합니다.
4. **경계(Bounded Context) 긋기**: 용어가 미묘하게 바뀌거나, 담당 팀이 바뀌거나, 정책(비동기 이벤트)으로 자연스럽게 끊어지는 지점에 선을 긋습니다. 바로 그 선이 바운디드 컨텍스트 후보가 됩니다.

### 실무 워크숍에서 함께 붙이는 보조 카드 3가지

위 5가지 핵심 흐름 외에도, 실무 이벤트 스토밍에서는 경계와 리스크를 놓치지 않기 위해 아래 세 카드를 함께 붙입니다.

- **외부 시스템 (External System · 분홍색)**: 결제 PG, 택배사 API, 외부 ERP처럼 우리 팀이 통제할 수 없는 외부 경계입니다. 이 카드가 붙은 자리가 5절에서 다룬 **ACL(부패 방지 계층)** 후보가 됩니다.
- **핫스팟 (Hotspot · 빨간색)**: *"부분 취소 시 쿠폰은 복원하나?"*, *"PG 환불이 타임아웃 나면?"*처럼 팀마다 해석이 다르거나 정책이 비어 있는 의문·병목 지점입니다. 워크숍에서 바로 합의하거나 의사결정 과제로 남깁니다.
- **읽기 모델 (Read Model · 청록색)**: 사용자가 커맨드를 내리기 전에 판단 근거로 보는 화면·조회 정보(예: *주문 상세·배송 상태 조회*)입니다. 2편의 **CQRS 조회 모델** 후보로 이어집니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>이벤트 스토밍 (Event Storming)</strong>: 도메인 전문가와 개발자가 과거형 도메인 이벤트를 시간순으로 나열하며 모델과 컨텍스트 경계를 함께 탐색하는 워크숍 기법</li>
  <li><strong>커맨드 (Command)</strong>: 시스템의 상태를 바꾸려는 의도(명령형, 예: <code>CancelOrder</code>). 규칙에 어긋나면 거절될 수 있음</li>
  <li><strong>도메인 이벤트 (Domain Event)</strong>: 도메인 안에서 이미 일어난 사실(과거형, 예: <code>OrderCancelled</code>). 되돌릴 수 없는 기록</li>
</ul>
</details>

---

## 7. 전략 설계에서 자주 실패하는 지점

전략 설계가 서류상의 그림으로 끝나지 않으려면, 실무에서 반복되는 네 가지 실패 패턴을 피해야 합니다.

![DDD 전략 설계 4대 실패 패턴과 대응 원칙 진단표](img/ddd-strategic-failures.svg)

- **전사 일괄 DDD 적용**: 단순 사내 어드민이나 CRUD 화면까지 애그리거트·이벤트를 씌우면 생산성만 떨어집니다. 반드시 **핵심 서브도메인(Core)**에만 집중합니다.
- **공용 DB 테이블 직접 조인**: 코드 폴더나 마이크로서비스만 나눴는데 배송 서비스가 주문 DB 테이블을 직접 `JOIN`해서 읽으면, 주문 테이블 컬럼 하나를 못 고쳐 경계가 사실상 무너집니다. 컨텍스트 간 데이터는 **API 또는 이벤트 계약**으로만 주고받습니다.
- **팀 경계와 컨텍스트 불일치 (콘웨이 법칙)**: 하나의 바운디드 컨텍스트를 3개 팀이 동시에 수정하면 모델과 언어가 금방 분열됩니다. 이상적으로는 **1개의 바운디드 컨텍스트 = 1개 팀의 명확한 오너십**으로 정렬합니다.
- **엔티티 단위 과분할 (나노서비스)**: `Order`, `OrderItem`, `Coupon`을 각각 별도 서비스로 쪼개면 단순한 주문 생성에 네트워크 호출과 분산 트랜잭션이 폭발합니다. 처음에는 **모듈러 모놀리스** 안에서 논리 경계부터 검증하고, 확장성·배포 독립성이 실제로 필요할 때 물리적으로 분리하는 편이 안전합니다.

---

## 8. 마무리

DDD 전략 설계의 핵심은 **"복잡한 비즈니스를 모두 똑같이 풀려 하지 말고, 언어를 맞춘 뒤 명확한 경계로 쪼개어 핵심에만 집중하는 것"**입니다.

- **유비쿼터스 언어**: 말·문서·코드의 번역 손실을 없애는 공통 계약
- **서브도메인**: 핵심(Core)에만 깊은 모델링을 투자하고, 지원은 단순 CRUD·일반은 외부 도입
- **바운디드 컨텍스트 & 컨텍스트 맵**: 맥락마다 독립된 모델을 유지하고, 경계에서는 ACL·OHS·이벤트로 안전하게 협업

> 이렇게 경계를 잘 잡아 두었다면, 이제 **핵심 바운디드 컨텍스트 내부를 어떤 코드 구조와 트랜잭션 경계로 구현할 것인가**가 남습니다. 이어지는 [DDD 전술 설계와 실무 적용: Entity·VO·Aggregate·Outbox·헥사고날](tactical.md)에서 코드 예시와 함께 다룹니다.
