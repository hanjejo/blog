---
title: "로컬 LLM 서빙 성능 평가 기준 정리"
description: 로컬 환경(GPU · Apple Silicon)에서 LLM을 서빙할 때 실제로 봐야 할 TTFT·프리필(pp)·디코드(tg)·컨텍스트 크기·동시성·메모리·품질 평가 기준을 정리합니다.
tags:
  - LLM 서빙
  - 성능 평가
---

# 로컬 LLM 서빙 성능 평가 기준 정리

## 목차
{: .no_toc }

* 목차
{:toc}

## 1. 로컬 LLM 서빙, 왜 '디코드 tok/s' 하나만 보면 틀리는가

로컬 머신(워크스테이션 GPU, 사내 서버, Apple Silicon 맥 등)에 Ollama, `llama.cpp`, MLX/oMLX, vLLM 등으로 모델을 띄우면 대부분 **"초당 몇 토큰(`tok/s`) 나오는지"**부터 봅니다. 하지만 실제 코딩 에이전트나 팀 공용 API에 물려 써보면, `60 tok/s`가 나오던 모델도 체감이 답답하거나 요청이 몇 개만 겹쳐도 멈춘 것처럼 느려지는 일이 흔합니다.

클라우드 API는 뒤쪽 클러스터가 트래픽을 흡수하지만, 로컬 서빙은 **단일 장비의 고정된 VRAM/통합 메모리, 메모리 대역폭, 연산력, 발열 한계** 안에서 모든 요청을 감당해야 합니다. 이때 단순 출력 속도(`tok/s`) 하나만 보면 다음 네 가지 실무 문제가 가려집니다.

- **긴 프롬프트 대기 시간 누락**: 답변은 초당 60토큰으로 쏟아져도, 32K 컨텍스트를 읽느라 첫 글자가 15초 뒤에 뜨면 사용자는 멈춘 것으로 느낍니다.
- **추론 모델의 사고 시간 누락**: `<think>` 토큰을 수천 개 먼저 생성하는 모델은 `tok/s`가 높아도 실제 본답이 나올 때까지 수십 초를 기다려야 합니다.
- **컨텍스트·동시성에 따른 메모리 붕괴**: 짧은 프롬프트 1회 실행에서는 멀쩡하다가, 대화가 길어지고 요청이 겹치면 KV Cache가 커져 OOM이나 SSD 스왑이 터집니다.
- **양자화 품질 손실**: Q4 양자화로 속도가 2배 빨라져도 JSON이 깨지거나 Tool Calling 인자가 틀어지면 재시도가 늘어나 전체 완료 시간은 오히려 느려집니다.

### 1.1 실무에서 꼭 봐야 할 5가지 축 (TTFT · 프리필 · 디코드 · 컨텍스트 · 동시성)

로컬 서빙을 판단할 때는 **결과 속도 3가지**와 **부하 조건 2가지(+ 메모리·품질)**를 하나의 세트로 봐야 합니다.

![요청 처리 흐름과 로컬 LLM 서빙 실무 5가지 핵심 기준](img/llm-metrics-timeline.svg)

| 구분 | 항목 | 실무에서 던지는 핵심 질문 |
|---|---|---|
| **속도 지표** | **TTFT** (첫 토큰 대기 시간) | 질문을 보내고 첫 글자가 뜨기까지 몇 초 걸리는가? |
| **속도 지표** | **프리필 속도 (`pp tok/s`)** | 긴 입력 프롬프트를 초당 몇 토큰 읽는가? |
| **속도 지표** | **디코드 속도 (`tg tok/s`)** | 답변 토큰을 초당 몇 토큰 생성하는가? |
| **부하 조건** | **컨텍스트 크기** (4K → 32K → 128K) | 입력이 길어져도 속도·메모리·정확도가 버티는가? |
| **부하 조건** | **동시성** (1 → 4 → 8 요청) | 여러 요청이 겹쳐도 지연이 폭증하거나 메모리에서 터지지 않는가? |

### 1.2 추론 2단계로 보는 전체 그림: 프리필(입력 읽기) vs 디코드(답변 생성)

로컬 서빙에서 숫자가 왜 오르내리는지 이해하려면, LLM 추론이 성격이 정반대인 두 단계로 나뉜다는 점만 기억하면 됩니다.

![프리필 연산 병목과 디코드 메모리 대역폭 병목 및 로컬 메모리 구성도](img/prefill-decode-bottleneck.svg)

1. **프리필 (Prefill, 입력 읽기)**: 보낸 프롬프트 전체를 한 번에 행렬 연산으로 읽어 들여 **KV Cache**를 만들고 첫 출력 토큰을 준비합니다. GPU/NPU **연산력(FLOPS)**이 핵심 병목이며 **TTFT**를 결정합니다.
2. **디코드 (Decode, 답변 생성)**: 종료 토큰(EOS)이 나올 때까지 토큰을 한 개씩 순차 출력합니다. 토큰 1개를 뽑을 때마다 모델 활성 가중치 전체와 누적 KV Cache를 메모리에서 읽어야 하므로 **메모리 대역폭(GB/s)**이 핵심 병목이며 **디코드 속도(`tg tok/s`)**를 결정합니다.

→ **"첫 글자가 너무 늦게 뜬다"는 프리필·큐 대기·캐시 문제**, **"글자가 뚝뚝 끊기며 느리게 나온다"는 디코드·메모리 대역폭 문제**로 나누어 보면 원인 파악이 빠릅니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>프리필 (Prefill / Prompt Processing, <code>pp</code>)</strong>: 입력 프롬프트 전체를 한 번에 처리해 KV Cache를 만들고 첫 출력 토큰을 준비하는 단계</li>
  <li><strong>디코드 (Decode / Token Generation, <code>tg</code>)</strong>: 이전 토큰과 KV Cache를 바탕으로 다음 출력 토큰을 하나씩 생성하는 단계</li>
  <li><strong>KV Cache (Key-Value 캐시)</strong>: 이미 읽은 입력·출력 토큰의 Attention 중간 계산값을 메모리에 저장해 매 토큰 생성 시 중복 연산을 피하는 캐시</li>
</ul>
</details>

---

## 2. 체감 속도 지표: TTFT · 프리필(pp) · 디코드(tg)

`llama.cpp`(`llama-bench`), `MLX`/`oMLX`, `Ollama` 같은 로컬 도구들은 벤치마크 결과로 **프리필 속도(`pp tok/s`)**와 **디코드 속도(`tg tok/s`)**를 바로 보여줍니다. 여기에 실제 요청 기준의 **TTFT**와 **전체 완료 시간(E2E)**을 함께 묶어 읽어야 실사용 체감이 정확히 잡힙니다.

### 2.1 TTFT (첫 토큰 대기 시간)와 프리필 속도 (pp tok/s)

**TTFT(Time To First Token)**는 요청을 보낸 시점부터 **첫 번째 출력 토큰이 화면에 찍힐 때까지의 시간**입니다.

```text
TTFT = 큐 대기 시간 + 프리필 시간 (입력 토큰 수 / pp tok/s) + 네트워크·전처리 오버헤드
```

단독 사용(동시성 1)이고 캐시가 비어 있다면, **TTFT는 사실상 `입력 토큰 수 / 프리필 속도(pp tok/s)`**로 결정됩니다.

- 예: 프리필 속도가 `1,000 tok/s`인 장비에 코드 파일과 시스템 프롬프트 **16,000토큰**을 넣으면, 첫 글자가 뜨는 데만 **약 16초** 걸립니다.
- 반면 같은 장비라도 프리필 속도가 `4,000 tok/s`이거나 **프롬프트 캐시(Prefix Cache)**가 적중하면 TTFT가 1초 이하로 확 줄어듭니다.

| 사용 환경 | TTFT 체감 목표 (p95) | 실무 해석 |
|---|---|---|
| **코드 자동완성 (FIM)** | 0.2 ~ 0.3초 이하 | 타이핑이 끊기지 않는 마지노선 |
| **대화형 챗 · 코딩 에이전트** | 1 ~ 2초 이하 | 도구 호출을 10번 반복하는 에이전트는 턴마다 TTFT가 누적됨 |
| **문서 요약 · 장문 RAG** | 2 ~ 5초 이하 | 16K~64K 입력 시 높은 `pp tok/s`와 프롬프트 캐시가 필수 |

### 2.2 디코드 속도 (tg tok/s)와 체감 기준선

첫 토큰이 뜬 뒤 답변이 흘러나오는 속도가 **디코드 속도(`tg tok/s`, Token Generation speed)**입니다. 로컬 환경(단일 요청 기준)에서 디코드 속도의 이론 상한은 아래 근사식으로 바로 가늠할 수 있습니다.

```text
이론 최대 디코드 속도 (tg tok/s) ≈ 메모리 대역폭 (GB/s) / (활성 가중치 크기 (GB) + 현재 KV Cache 크기 (GB))
```

- 예: 메모리 대역폭이 **400 GB/s**인 장비에 4-bit 양자화로 **16 GB**인 밀집(Dense) 모델을 올리면, 이론 상한은 `400 / 16 = 25 tok/s`이고 실효 대역폭(보통 65~80%)을 감안하면 **16~20 tok/s**가 한계입니다.
- 반면 총 파라미터는 35B라도 토큰당 활성 파라미터가 3B인 **MoE(Mixture of Experts)** 모델은 토큰 1개를 만들 때 읽는 가중치 용량이 훨씬 작아, 같은 장비에서도 몇 배 빠른 디코드 속도를 냅니다.

| 디코드 속도 (`tg tok/s`) | 체감 수준 | 적합한 용도 |
|---|---|---|
| **5 ~ 10 tok/s** | 사람이 겨우 읽는 속도 | 간단한 단답 질의 (긴 코드 생성엔 답답함) |
| **20 ~ 30 tok/s** | 쾌적한 대화형 스트리밍 | 일반 채팅, 요약, 문서 작성 |
| **50 ~ 100+ tok/s** | 즉각적인 코드·에이전트 반응 | 코딩 에이전트, 다단계 자동화, 추론(Thinking) 모델 |

> **로컬 도구 표기 ↔ 서버 벤치마크 표기 연결**: `vLLM`이나 논문·클라우드 벤치마크에서는 디코드 속도를 시간 간격으로 뒤집은 **TPOT(Time Per Output Token, 토큰 1개당 생성 시간)**이나 **ITL(Inter-Token Latency, 토큰 간 개별 간격)**으로 표기하기도 합니다. `tg = 50 tok/s`는 곧 `TPOT = 20 ms/token` (`1,000 / 50`)과 같은 의미입니다.

### 2.3 전체 응답 완료 시간(E2E)과 추론 모델(Thinking)의 함정

**E2E Latency(End-to-End Latency)**는 요청을 보내고 마지막 토큰까지 응답이 완전히 끝나는 시간입니다.

```text
E2E Latency = TTFT + (전체 출력 토큰 수 / tg tok/s)
```

특히 최근 로컬에서 많이 쓰는 **추론 모델(Thinking / Reasoning Model)**을 평가할 때 가장 흔한 함정이 여기서 발생합니다.

- 예를 들어 `TTFT = 0.5초`, `tg = 60 tok/s`로 벤치마크 숫자가 아주 훌륭해 보이는 모델이 있다고 합시다.
- 그런데 실제 질문을 던졌더니 본답을 쓰기 전에 `<think>...</think>` 사고 토큰을 **3,000개** 먼저 생성한다면, 사용자가 **실제 답변 첫 줄을 보기까지(Time to First Answer)** `0.5 + (3,000 / 60) = 50.5초`를 기다려야 합니다.
- 반대로 `tg = 35 tok/s`로 조금 느려 보여도 사고 토큰을 400개만 쓰고 바로 핵심을 답하는 모델이라면 **12초** 만에 끝납니다.

따라서 추론 모델을 로컬에 올릴 때는 `tg tok/s`만 보지 말고 반드시 아래 두 가지를 함께 기록해야 합니다.

1. **평균 출력 토큰 수 (`<think>` 포함 vs 본답 분리)**: 같은 질문에 불필요하게 장황한 사고를 하는지 확인
2. **실제 작업 완료 시간 (E2E) 및 추론 강도(`reasoning_effort` / thinking budget)별 비교**

### 2.4 평균 대신 p95(상위 5% 지연)로 확인해야 하는 이유

실사용 트래픽에서는 입력 길이, 출력 길이, 캐시 적중 여부, 다른 요청의 긴 프리필 끼어들기에 따라 응답 시간 편차가 매우 큽니다. 평균값만 보면 짧은 요청 90%가 느린 요청 10%를 가려버립니다.

- **p50 (중앙값)**: 평상시 체감 속도
- **p95 (상위 5% 경계)**: 대부분의 사용자가 실제로 겪는 최악에 가까운 응답 시간 — **운영 합격선의 기본 기준**
- **p99 (상위 1% 극단값)**: 큐 적체, 긴 프롬프트 간섭, 메모리 스왑 같은 숨은 장애 징후를 포착

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>TTFT (Time To First Token)</strong>: 요청 전송 후 첫 번째 출력 토큰이 도착할 때까지 걸리는 대기 시간</li>
  <li><strong>pp / tg (Prompt Processing / Token Generation)</strong>: <code>llama.cpp</code>·<code>MLX</code> 등 로컬 벤치마크 도구에서 각각 프리필 속도(입력 tok/s)와 디코드 속도(출력 tok/s)를 뜻하는 표기</li>
  <li><strong>TPOT / ITL</strong>: 서버 벤치마크에서 디코드 속도를 시간 단위로 표현하는 지표(<code>TPOT ≈ 1 / tg</code>, <code>ITL</code>은 토큰 간 개별 간격)</li>
  <li><strong>Time to First Answer</strong>: 추론 모델에서 <code>&lt;think&gt;</code> 구간이 끝나고 실제 사용자용 답변의 첫 토큰이 출력되기까지의 체감 대기 시간</li>
</ul>
</details>

---

## 3. 부하 조건과 자원 한계: 컨텍스트 크기 · 동시성 · 메모리

짧은 프롬프트 1건으로 잰 속도만 믿고 실무에 투입하면 대부분 **컨텍스트 크기**와 **동시성**이 올라가는 순간 무너집니다. 로컬 서빙에서는 이 두 조건을 바꿔가며 한계점을 미리 찾아두어야 합니다.

### 3.1 컨텍스트 크기(Context Length)가 커질 때 무너지는 3가지 (속도 · 메모리 · 정확도)

모델 스펙표에 `128K context`라고 적혀 있어도, 로컬 장비에서 실제로 긴 문맥을 넣으면 세 가지가 동시에 악화됩니다.

1. **프리필(TTFT) 급증**: 입력이 4K → 32K → 64K로 커지면 단순 비례 이상으로 Attention 연산량이 늘어나 `pp tok/s`가 떨어지고 TTFT가 수십 초로 늘어납니다.
2. **디코드(`tg tok/s`) 저하**: 토큰을 1개 생성할 때마다 커진 KV Cache 전체를 메모리에서 읽어야 하므로, 컨텍스트가 길어질수록 `tg tok/s`도 서서히 느려집니다.
3. **장문 회수 정확도 하락**: 스펙상 128K를 받더라도 실제로 앞·중간·끝에 흩어진 코드나 사실을 정확히 찾아내는 **유효 컨텍스트 길이(Effective Context Length)**는 32K~64K 수준에서 꺾이는 모델이 많습니다.

→ 따라서 컨텍스트 평가는 반드시 **`4K / 16K / 32K / 64K` 구간별로 TTFT · `tg tok/s` · 메모리 사용량 · 핵심 정보 회수 성공률**을 한 표에 기록해 "내 장비에서 실용적으로 쓸 수 있는 최대 컨텍스트"를 정해야 합니다.

### 3.2 동시성(Concurrency): 요청이 겹칠 때 어디까지 버티는가

단일 요청에서는 디코드 단계 동안 연산기가 놀고 있습니다. **Continuous Batching**을 지원하는 엔진(vLLM, SGLang, oMLX, `llama-server` 병렬 슬롯 등)은 여러 요청을 묶어 가중치를 메모리에서 한 번 읽을 때 여러 요청의 토큰을 동시에 생성하므로 **서버 총 디코드 속도(System `tg tok/s`)**가 크게 올라갑니다.

![동시 요청 수에 따른 총 처리량 대 체감 지연 변화](img/concurrency-goodput-curve.svg)

하지만 동시 요청 수(`C`)를 계속 늘리면 세 구간을 거치며 한계에 부딪힙니다.

1. **단일·저동시성 구간**: 개별 속도는 가장 빠르지만 GPU 연산 여력이 남습니다.
2. **쾌적 운영 구간 (실질 최대 처리 지점)**: 배칭 효과로 서버 총 `tg tok/s`가 급증하면서도 요청당 TTFT와 디코드 속도가 허용 기준 안에 머뭅니다.
3. **포화·과부하 구간**: KV Cache 슬롯이 꽉 차 요청이 큐에서 대기하기 시작합니다. 서버 총 `tok/s`는 유지되거나 떨어지는데 **p95 TTFT가 수직 상승**해 사실상 실사용이 불가능해집니다.

> 서버 벤치마크에서는 허용 지연 기준선(예: `p95 TTFT ≤ 2초`, `요청당 tg ≥ 20 tok/s`)을 **모두 만족하면서 처리하는 최대 유효 처리량**을 **Goodput**이라고 부릅니다. 로컬 팀 공용 서버라면 단순 최대 `tok/s`가 아니라 **동시성 `1 → 2 → 4 → 8` 테스트로 찾은 실질 최대 동시성**을 운영 상한으로 걸어두어야 합니다.

### 3.3 VRAM · 통합 메모리(Unified Memory)와 KV Cache 실전 예산

로컬에서 가장 잦은 장애는 **"모델 파일이 18GB니까 24GB GPU에 여유롭게 들어가겠지"**라고 판단하는 것입니다. 실제 메모리 점유는 아래 합계로 결정됩니다.

```text
필요 메모리 = 모델 가중치 (고정) + KV Cache (컨텍스트 크기 × 동시 요청 수) + 런타임 버퍼 + OS·안전 마진
```

KV Cache는 모델 구조(레이어 수 `L`, KV 헤드 수 `H_kv`, 헤드 차원 `D_head`)와 정밀도(FP16=2B, Q8=1B)에 따라 달라집니다. 최근 GQA(Grouped Query Attention)가 적용된 대표적인 모델(예: 14B~32B급, 32K 컨텍스트 기준 요청 1건당 KV Cache 약 `1.5 ~ 4 GB` 수준)을 기준으로 실제 로컬 장비에 대입해 보면 감각이 바로 잡힙니다.

| 로컬 장비 예시 | 모델 (Q4 양자화) | 컨텍스트 × 동시성 | 가중치 + KV Cache + 버퍼 (추정) | 판정 및 주의점 |
|---|---|---|---|---|
| **RTX 4090 (24GB VRAM)** | 14B Q4 (~9 GB) | `8K × 동시 1` | `9 + 1.0 + 1.5 = ~11.5 GB` | **여유** (배치 확장 가능) |
| **RTX 4090 (24GB VRAM)** | 32B Q4 (~19 GB) | `32K × 동시 2` | `19 + 5.0 + 2.0 = ~26.0 GB` | **OOM / CPU 오프로딩** (속도 급락 → KV Q8 또는 컨텍스트 축소 필요) |
| **Apple Silicon (64GB 통합 메모리)** | 32B Q4 (~19 GB) | `32K × 동시 4` | `19 + 10.0 + 3.0 = ~32.0 GB` | **안정권** (OS·IDE 상주 ~16GB 합쳐도 물리 RAM 75% 이내) |
| **Apple Silicon (64GB 통합 메모리)** | 70B Q4 (~40 GB) | `32K × 동시 2` | `40 + 8.0 + 3.0 = ~51.0 GB` | **위험 경계** (OS 메모리 압박 시 SSD 스왑 발생 → TTFT·tg 급락) |

환경별로 반드시 지켜야 할 안전선입니다.

- **전용 GPU (VRAM)**: VRAM 한도를 1GB라도 넘겨 CPU RAM으로 레이어가 오프로딩되면 PCIe 대역폭 병목으로 `tg tok/s`가 수 분의 일로 추락합니다.
- **Apple Silicon (Unified Memory)**: OS, 브라우저, IDE가 쓰는 메모리를 빼고 **전체 물리 RAM의 70~75% 이내**로 제한해야 합니다. Memory Pressure가 노란색/빨간색으로 넘어가 SSD 스왑이 시작되면 체감 속도가 무너집니다.

### 3.4 프롬프트 캐시(Prefix Cache): 멀티턴·에이전트 속도를 가르는 핵심

로컬 코딩 에이전트나 채팅에서는 매 턴마다 긴 시스템 프롬프트, 도구 정의(Tool Schema), 이전 대화 내역이 반복해서 들어갑니다. 이때 서빙 엔진의 **프롬프트 캐시(Prefix Caching / KV Reuse)**가 켜져 있고 제대로 적중하는지가 체감 속도를 완전히 바꿉니다.

- **Cold TTFT vs Warm TTFT**: 첫 턴(캐시 미스)의 TTFT와 2턴 이후(캐시 히트)의 TTFT를 반드시 따로 재야 합니다.
- **캐시 적중률(Hit Rate)**: 20K 컨텍스트에서 앞쪽 18K가 캐시에 적중하면 새로 프리필할 토큰은 2K뿐이므로 TTFT가 10분의 1 가까이 줄어듭니다.
- **실무에서 캐시가 깨지는 흔한 실수**: 시스템 프롬프트 맨 앞에 매 요청마다 바뀌는 현재 시각(`2026-12-29 05:30:12`), 랜덤 요청 ID, 정렬되지 않은 도구 목록을 넣으면 앞쪽 접두사가 달라져 매번 캐시 적중률이 0%가 됩니다.

### 3.5 모델 로딩(Cold Start)과 장시간 부하 발열(Throttling)

클라우드에는 없는 로컬 장비 특유의 두 가지 안정성 기준입니다.

- **모델 로딩 · 스왑 시간 (Cold Start)**: Ollama나 oMLX처럼 한 장비에서 코딩용·요약용·임베딩 모델을 번갈아 띄울 때, 디스크(SSD)에서 20~40GB 모델을 메모리에 올리는 데만 수 초~수십 초가 걸립니다. 자주 쓰는 모델의 `keep_alive`(메모리 상주 유지 시간)와 동시 적재 가능 모델 수를 점검해야 합니다.
- **장시간 부하 발열 (Thermal Throttling)**: 노트북·미니 워크스테이션은 30초짜리 짧은 벤치마크에서는 최대 클럭으로 돌지만, **20~30분 연속 부하**를 걸면 발열 때문에 클럭이 내려가 `pp`와 `tg` 속도가 20~40%씩 떨어질 수 있습니다. 연속 부하 1분 차 대비 20분 차 속도 유지율(90% 이상 권장)을 확인합니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Continuous Batching (연속 배칭)</strong>: 배치 안의 요청 하나가 끝나면 전체 완료를 기다리지 않고 즉시 새 요청을 투입해 처리량을 높이는 기법</li>
  <li><strong>Goodput (유효 처리량)</strong>: 정의한 지연·품질 기준을 만족하면서 실제로 처리할 수 있는 최대 처리량</li>
  <li><strong>Prefix Caching (프롬프트 캐싱)</strong>: 반복되는 앞부분 프롬프트의 KV Cache를 메모리에 유지해 중복 프리필을 건너뛰는 기능</li>
  <li><strong>Thermal Throttling (발열 스로틀링)</strong>: 장시간 고부하로 칩 온도가 한계에 도달했을 때 보호를 위해 클럭을 강제로 낮추는 현상</li>
</ul>
</details>

---

## 4. 속도와 품질의 균형: 양자화와 실사용 검증

로컬 서빙에서 속도와 메모리를 잡는 가장 강력한 수단은 **양자화(Quantization)**이지만, 속도 벤치마크만 보고 무작정 저비트로 내리면 실무에서 쓸 수 없는 모델이 됩니다.

### 4.1 양자화(Q8 · Q4)는 얼마나 빨라지고 어디서 품질이 깨지는가

가중치를 FP16/BF16(16-bit)에서 Q8(8-bit), Q4(4-bit, GGUF Q4_K_M / MLX 4-bit / AWQ 등)로 낮추면 메모리 점유와 디코드 시 읽는 바이트가 줄어들어 `tg tok/s`가 크게 빨라집니다.

| 정밀도 구간 | 메모리·속도 특징 | 실무 품질 감각 |
|---|---|---|
| **FP8 / Q8** | FP16 대비 메모리 약 절반, 디코드 속도 약 1.7~2배 | 원본과 체감 품질 차이가 거의 없는 안전선 |
| **Q4 (Q4_K_M · MLX 4-bit)** | 메모리 약 1/4, 로컬 서빙의 가장 흔한 기본 선택지 | 대형(30B+) 모델은 준수하나, 소형(7B~14B)이나 정교한 코딩·도구 호출은 열화 점검 필수 |
| **Q3 이하 (2~3 bit)** | 극단적 메모리 절감 | 지시 누락·문법 붕괴·반복 출력이 잦아 실무 비권장 |

- **KV Cache 양자화 주의**: 긴 컨텍스트 메모리를 줄이려고 KV Cache까지 Q4로 낮추면, 가중치 양자화보다 **장문 정보 회수 정확도**가 먼저 떨어지는 경우가 많으므로 별도로 품질을 비교해야 합니다.

### 4.2 로컬 실무 품질 체크 3가지 (지시 이행 · JSON 구조화 · Tool Calling)

공개 벤치마크 점수(MMLU 등)나 분포 지표(Perplexity)가 비슷해 보여도, 로컬 실무에서는 **내가 실제로 쓸 프롬프트 30~50개(골든 셋)**로 아래 세 가지를 직접 통과시켜야 합니다.

| 품질 항목 | 확인할 기준 | 깨졌을 때 실무 증상 |
|---|---|---|
| **지시 이행** | 한국어 답변 유지, 출력 길이·금지어·형식 제약 준수율 | 프롬프트 규칙을 무시하고 장황하거나 엉뚱한 언어로 답변 |
| **JSON 구조화 출력** | JSON 파싱 성공률, 필수 키·타입 스키마 통과율 | 후속 파서 오류 및 재시도 루프 발생 |
| **Tool Calling / 코딩** | 올바른 도구 선택률, 인자 타입 일치율, 무한 재시도(Loop) 비율 | 에이전트가 같은 도구를 반복 호출하거나 잘못된 인자로 실패 |

→ 에이전트·자동화 용도에서는 **"단일 호출 `tg tok/s`"보다 "재시도와 오류 복구까지 포함한 최종 작업 성공률과 완료 시간"**이 진짜 성능입니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>양자화 (Quantization)</strong>: 모델 가중치나 KV Cache의 비트 수를 줄여(예: 16-bit → 4-bit) 메모리 사용량과 대역폭 부담을 낮추는 기법</li>
  <li><strong>골든 셋 (Golden Set)</strong>: 모델·양자화·엔진을 교체할 때마다 동일한 조건으로 품질 회귀를 확인하기 위해 모아둔 실무 대표 프롬프트 모음</li>
</ul>
</details>

---

## 5. 측정 방법 · 실패 패턴 진단 · 용도별 우선순위

숫자가 들쭉날쭉하지 않게 측정 조건을 통제하고, 용도에 맞는 우선순위로 판정하는 방법을 정리합니다.

### 5.1 재현 가능한 로컬 벤치마크 원칙 (Warm-up · 캐시 분리 · 워크로드 리플레이)

벤치마크는 **기초 체력 측정**과 **실사용 리플레이** 두 단계로 나누면 시행착오가 줄어듭니다.

1. **1단계 — 기초 체력 측정 (합성 벤치마크)**: `llama-bench`, `mlx_lm`, `vllm bench` 등으로 고정 길이(`pp512/tg128`, `pp4096/tg512`, `pp32768/tg512`)를 돌려 장비·엔진·양자화 조합의 기본 상한을 확인합니다.
2. **2단계 — 실사용 리플레이 (Workload Replay)**: 실제 코딩 에이전트나 서비스 로그의 **컨텍스트 길이 분포, 시스템 프롬프트 접두사, 동시 요청 수**를 그대로 재현해 p95 TTFT, `tg tok/s`, E2E, 메모리 피크를 확인합니다.

측정 시 반드시 지킬 4가지 기본 원칙입니다.

- **Warm-up 1~3회 제외**: 첫 요청에는 모델 페이지 인, Metal/CUDA 커널 컴파일 비용이 섞입니다.
- **Cold 캐시 vs Warm 캐시 분리 기록**: 프롬프트 캐시가 비었을 때와 적중했을 때를 섞어서 평균 내지 않습니다.
- **샘플링 조건 고정**: 속도 비교 시 `temperature: 0`과 비슷한 출력 길이 조건을 맞춰 비교 공정성을 유지합니다.
- **환경 메타데이터 함께 기록**: 모델명·양자화 포맷, 엔진 버전, `max_model_len`, 동시성, 추론(`thinking`) 온/오프 여부를 결과표에 남깁니다.

### 5.2 스트리밍 성능 측정 예시 (TypeScript)

OpenAI 호환 로컬 엔드포인트(`Ollama`, `oMLX`, `llama-server`, `vLLM` 등)에 스트리밍 요청을 보내 **TTFT, 디코드 속도(`tg tok/s`), 전체 완료 시간(E2E), p95, 허용 기준 충족률**을 직접 집계하는 경량 스크립트 예시입니다.

```typescript
// 단일 스트리밍 요청의 TTFT, 디코드 속도(tg tok/s), 전체 완료 시간(E2E) 측정 결과
interface RequestMetrics {
  ttftMs: number;
  decodeTokensPerSec: number;
  e2eMs: number;
  outputTokens: number;
  succeeded: boolean;
}

// 실무 허용 기준선과 벤치마크 최종 요약 타입
interface ServingTarget {
  maxTtftMs: number;
  minDecodeTokensPerSec: number;
}

interface BenchmarkSummary {
  totalRequests: number;
  ttftP50Ms: number;
  ttftP95Ms: number;
  decodeP50TokPerSec: number;
  e2eP95Ms: number;
  systemDecodeTokPerSec: number;
  targetPassRate: number;
}

// 정렬된 배열에서 지정한 분위수(예: 0.5, 0.95)를 계산한다.
function percentile(values: number[], ratio: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1);
  return sorted[Math.max(0, index)];
}

// OpenAI 호환 SSE 스트림에서 TTFT, 디코드 속도(tg tok/s), E2E Latency를 측정한다.
async function measureStreamingRequest(
  endpointUrl: string,
  model: string,
  prompt: string,
  timeoutMs: number
): Promise<RequestMetrics> {
  // 로컬 서버 행(Hang)이나 타임아웃에 대비해 AbortController로 상한 시간을 건다.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();

  try {
    // stream: true와 usage 포함 옵션으로 로컬 서빙 엔드포인트에 요청한다.
    const response = await fetch(endpointUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: true,
        stream_options: { include_usage: true },
        temperature: 0,
        messages: [{ role: 'user', content: prompt }]
      }),
      signal: controller.signal
    });

    if (!response.ok || !response.body) {
      return { ttftMs: 0, decodeTokensPerSec: 0, e2eMs: performance.now() - startedAt, outputTokens: 0, succeeded: false };
    }

    // SSE 청크를 읽으며 첫 토큰 시각(TTFT)과 출력 토큰 수를 기록한다.
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let firstTokenAt: number | null = null;
    let chunkCount = 0;
    let usageCompletionTokens: number | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:') || line === 'data: [DONE]') continue;

        const payload = JSON.parse(line.slice(5).trim());
        if (typeof payload.usage?.completion_tokens === 'number') {
          usageCompletionTokens = payload.usage.completion_tokens;
        }

        const delta = payload.choices?.[0]?.delta;
        const text = delta?.content || delta?.reasoning_content;
        if (!text) continue;

        if (firstTokenAt === null) {
          firstTokenAt = performance.now();
        }
        chunkCount += 1;
      }
    }

    // 서버가 반환한 completion_tokens를 우선 사용해 TTFT, 디코드 속도(tg tok/s), E2E를 계산한다.
    const finishedAt = performance.now();
    const outputTokens = usageCompletionTokens ?? chunkCount;
    const ttftMs = firstTokenAt === null ? finishedAt - startedAt : firstTokenAt - startedAt;
    const decodeSec = firstTokenAt === null ? 0 : (finishedAt - firstTokenAt) / 1000;
    const decodeTokensPerSec = decodeSec > 0 && outputTokens > 1 ? (outputTokens - 1) / decodeSec : 0;

    return { ttftMs, decodeTokensPerSec, e2eMs: finishedAt - startedAt, outputTokens, succeeded: outputTokens > 0 };
  } finally {
    clearTimeout(timer);
  }
}

// 요청별 측정 결과를 모아 p50/p95 지연, 서버 총 디코드 속도, 목표 충족률을 집계한다.
function summarizeBenchmark(
  results: RequestMetrics[],
  totalElapsedSec: number,
  target: ServingTarget
): BenchmarkSummary {
  // 성공한 요청 중 TTFT와 디코드 속도 목표를 모두 통과한 요청을 필터링한다.
  const succeeded = results.filter((item) => item.succeeded);
  const passed = succeeded.filter(
    (item) => item.ttftMs <= target.maxTtftMs && item.decodeTokensPerSec >= target.minDecodeTokensPerSec
  );
  const totalOutputTokens = succeeded.reduce((sum, item) => sum + item.outputTokens, 0);

  // 단일 체감 지표(p50/p95)와 서버 총 처리량(System tg tok/s)을 함께 반환한다.
  return {
    totalRequests: results.length,
    ttftP50Ms: percentile(succeeded.map((item) => item.ttftMs), 0.5),
    ttftP95Ms: percentile(succeeded.map((item) => item.ttftMs), 0.95),
    decodeP50TokPerSec: percentile(succeeded.map((item) => item.decodeTokensPerSec), 0.5),
    e2eP95Ms: percentile(succeeded.map((item) => item.e2eMs), 0.95),
    systemDecodeTokPerSec: totalElapsedSec > 0 ? totalOutputTokens / totalElapsedSec : 0,
    targetPassRate: results.length > 0 ? passed.length / results.length : 0
  };
}
```

### 5.3 자주 겪는 실패 패턴 vs 대응 진단표

로컬 LLM 서빙에서 반복적으로 마주치는 문제와 지표상 징후, 대응 원칙을 정리했습니다.

| 실패 패턴 | 지표상 징후 | 근본 원인 | 대응 원칙 |
|---|---|---|---|
| **단일 `tg tok/s`만 보고 선택** | 출력은 빠르나 긴 컨텍스트·동시 요청에서 p95 TTFT 폭발 | 프리필(`pp`) 속도나 동시성 큐 대기 미측정 | 컨텍스트 구간별(4K~32K) `pp`와 동시성 스윕으로 p95 TTFT 검증 |
| **추론 모델의 과도한 사고 시간** | TTFT·`tg`는 우수하지만 실제 본답까지 수십 초 대기 | `<think>` 토큰 수천 개가 매 질문마다 선행 생성 | 추론 강도(Thinking Budget) 제한, 단순 작업은 비추론 모델로 분리 |
| **양자화 후 에이전트 작업 실패** | `tg`는 2배 빨라졌으나 도구 호출 재시도로 전체 시간 증가 | Q4 이하에서 JSON 스키마·Tool 인자 정확도 손실 | 골든 셋 JSON·Tool 통과 모델 중 가장 빠른 정밀도(Q8/Q4) 선택 |
| **대화 후반 OOM · 급격한 버벅임** | 초반엔 쾌적하다가 20K+ 컨텍스트에서 갑자기 멈춤·스왑 | 모델 파일 크기만 보고 KV Cache·OS 마진 누락 | 최대 컨텍스트×목표 동시성 기준 KV 예산 산정, 메모리 25% 마진 확보 |
| **에이전트 멀티턴마다 TTFT 누적** | 턴이 쌓일수록 매 호출 첫 응답이 계속 느려짐 | 프롬프트 앞부분 동적 값(시각·랜덤 ID)으로 Prefix Cache 무효화 | 시스템 프롬프트·도구 정의를 앞쪽에 고정하고 Warm TTFT 확인 |
| **20분 이상 돌리면 속도 반토막** | 초기 벤치마크 대비 장시간 작업 시 `pp`/`tg` 동반 하락 | 노트북·미니 PC 냉각 한계로 발열 스로틀링 발생 | 20~30분 연속 부하 테스트로 지속 성능 유지율(90%+) 확인 |

### 5.4 용도별 우선순위 (개인 코딩/챗 · 에이전트 · 팀 공용 · 배치)

모든 항목을 동시에 최대로 끌어올릴 수는 없으므로, 주 용도에 따라 먼저 지킬 기준을 정합니다.

| 사용 시나리오 | 1순위 기준 | 2순위 기준 | 핵심 세팅 포인트 |
|---|---|---|---|
| **개인 코딩 · 챗** | **TTFT (p95)**, **단일 `tg tok/s`** | OS 공존 메모리 마진 | 단일 대역폭 최적화(적정 양자화·MoE), Warm TTFT 단축 |
| **로컬 코딩·업무 에이전트** | **Tool Calling·JSON 정확도**, **Warm TTFT** | **Prefix Cache 적중률**, **유효 컨텍스트** | 프롬프트 접두사 고정, 추론 토큰 상한 관리, 과도한 저비트 회피 |
| **팀 공용 로컬 API 서버** | **동시성별 p95 TTFT**, **유효 처리 한계** | **KV Cache 여유율**, **동시성 상한** | Continuous Batching + Chunked Prefill, 동시 요청 수 제한 |
| **오프라인 배치 (요약 · 평가)** | **서버 총 `tg tok/s`**, **품질 통과율** | **장시간 발열 안정성** | TTFT보다 높은 배치 크기와 30분+ 연속 안정성에 집중 |

---

## 6. 마무리

로컬 LLM 서빙 성능 평가는 "초당 몇 토큰 나오는가" 한 줄이 아니라, **TTFT · 프리필(`pp`) · 디코드(`tg`)**라는 체감 속도 3가지를 **컨텍스트 크기 · 동시성**이라는 실사용 조건 아래에서 **메모리 마진 · 출력 품질 · 장시간 안정성**과 함께 검증하는 과정입니다.

### 6.1 로컬 LLM 서빙 평가 체크리스트

모델을 교체하거나 로컬 서빙 설정을 확정하기 전에 아래 6가지를 순서대로 확인해 보세요.

- [ ] **체감 속도**: 실제 입력 길이 기준으로 **TTFT (p95)**, **프리필(`pp tok/s`)**, **디코드(`tg tok/s`)**가 목표 기준 안인가?
- [ ] **추론 모델 E2E**: Thinking 모델이라면 `<think>` 구간을 포함한 **실제 본답 시작 시간과 전체 완료 시간(E2E)**이 허용 범위인가?
- [ ] **컨텍스트 한계**: `4K → 16K → 32K+`로 늘렸을 때 TTFT·`tg` 저하와 장문 회수 정확도가 유지되는 **유효 컨텍스트**를 파악했는가?
- [ ] **동시성·메모리 마진**: 목표 컨텍스트 × 목표 동시성에서 **가중치 + KV Cache**가 VRAM OOM이나 Unified Memory 스왑 경계 아래인가?
- [ ] **프롬프트 캐시**: 멀티턴·에이전트 호출 시 **Cold TTFT 대비 Warm TTFT**가 정상적으로 단축되는가?
- [ ] **품질·안정성**: 선택한 양자화(Q8/Q4)에서 골든 셋 **JSON·Tool Calling**이 통과하고, **20분+ 연속 부하**에서 발열 저하가 없는가?
