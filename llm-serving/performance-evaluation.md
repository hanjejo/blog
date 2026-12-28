---
title: "로컬 LLM 서빙 성능 평가 기준 정리"
description: 로컬 환경(GPU · Apple Silicon)에서 LLM을 서빙할 때 확인해야 할 지연 시간·처리량·병목·자원·품질·안정성 평가 기준과 측정 설계를 정리합니다.
tags:
  - LLM 서빙
  - 성능 평가
---

# 로컬 LLM 서빙 성능 평가 기준 정리

## 목차
{: .no_toc }

* 목차
{:toc}

## 1. 로컬 LLM 서빙 평가의 전체 지도

로컬 머신(워크스테이션 GPU, 사내 서버, Apple Silicon 맥 등)에 LLM을 띄우고 벤치마크를 돌려 보면 대부분 가장 먼저 **`tok/s`(초당 생성 토큰 수)** 하나를 봅니다. 하지만 실제 코딩 에이전트나 팀 공용 API에 연결해 보면, `tok/s`가 꽤 잘 나오던 모델도 체감이 답답하거나 요청이 조금만 겹쳐도 타임아웃이 나는 경우가 흔합니다.

### 1.1 왜 tok/s 하나만으로는 부족한가

클라우드 LLM API는 뒤쪽에서 대규모 클러스터가 오토스케일링으로 트래픽을 흡수합니다. 반면 로컬 LLM 서빙은 **고정된 단일 장비의 VRAM/통합 메모리, 메모리 대역폭, 연산기, 전력·발열 한계** 안에서 모든 요청을 감당해야 합니다.

이 환경에서는 `tok/s` 숫자 하나가 아래 현실을 가려버립니다.

- **긴 프롬프트 대기 시간 누락**: 출력은 60 tok/s로 빠르게 쏟아져도, 32K 컨텍스트를 읽느라 첫 글자가 12초 뒤에 나오면 사용자는 멈춘 것처럼 느낍니다.
- **동시성 붕괴 은폐**: 1명이 쓸 때의 단일 `tok/s`와 4~8명이 동시에 요청할 때의 p95 지연 시간은 완전히 다른 그래프를 그립니다.
- **메모리 스왑·OOM 위험 미반영**: 짧은 프롬프트 1회 측정에서는 통과하지만, 대화가 길어져 KV Cache가 커지면 VRAM OOM이나 OS 메모리 스왑이 발생해 속도가 수 분의 일로 추락합니다.
- **양자화 품질 손실 무시**: 4-bit 양자화로 속도가 2배 빨라졌더라도 JSON 스키마가 깨지거나 Tool Calling 인자가 틀어지면 재시도가 늘어나 전체 완료 시간(E2E)은 오히려 느려집니다.

### 1.2 성능 평가 5대 축 (지연 시간 · 처리량 · 자원 · 품질 · 안정성)

로컬 LLM 서빙을 객관적으로 판단하려면 아래 **5대 축**을 하나의 세트로 봐야 합니다.

![요청 타임라인과 로컬 LLM 서빙 5대 평가 축](img/llm-metrics-timeline.svg)

| 평가 축 | 핵심 질문 | 대표 지표 |
|---|---|---|
| **지연 시간 (Latency)** | 사용자가 얼마나 빨리 첫 글자를 보고, 매끄럽게 읽고, 끝까지 받는가? | TTFT, TPOT/ITL, E2E Latency, p95/p99 |
| **처리량 (Throughput)** | 장비가 단위 시간당 유효한 작업을 얼마나 처리하는가? | 단일 tok/s, 시스템 총 tok/s, RPS, Goodput |
| **자원 효율 (Resource)** | 유한한 메모리·대역폭·캐시를 병목 없이 쓰고 있는가? | VRAM/통합 메모리 점유율, KV Cache 크기, Prefix Cache 적중률 |
| **출력 품질 (Quality)** | 속도 최적화(양자화·장문 압축) 후에도 실제 태스크가 통과하는가? | Perplexity/KL 변화, 지시 이행률, JSON 파싱률, Tool Calling 정확도 |
| **안정성 (Stability)** | 장시간 연속 부하나 급격한 트래픽에서도 성능이 유지되는가? | 장시간 부하 속도 유지율, 발열 스로틀링, OOM·오류율 |

### 1.3 추론 2단계 프레임: Prefill vs Decode

위 5대 축의 숫자가 왜 오르내리는지 해석하려면, LLM 추론이 성격이 완전히 다른 두 단계로 나뉜다는 점부터 짚어야 합니다.

1. **Prefill (프롬프트 처리 단계)**: 사용자가 보낸 입력 토큰 전체를 한 번에 행렬 연산으로 처리해 첫 번째 출력 토큰과 입력 컨텍스트의 **KV Cache**를 만듭니다. 연산량(FLOPS)이 지배적인 **연산 병목(Compute-bound)** 구간이며, **TTFT**를 좌우합니다.
2. **Decode (토큰 생성 단계)**: 종료 토큰(EOS)이 나올 때까지 토큰을 한 개씩 순차 생성합니다. 토큰 1개를 만들 때마다 모델 활성 가중치 전체와 누적 KV Cache를 메모리에서 읽어와야 하는 **메모리 대역폭 병목(Memory-bandwidth-bound)** 구간이며, **TPOT / tok/s**를 좌우합니다.

→ **"첫 응답이 느리다"는 Prefill·큐잉·캐시 문제**, **"글자가 뚝뚝 끊겨 나온다"는 Decode·메모리 대역폭 문제**로 분리해서 보면 병목 진단이 훨씬 선명해집니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Prefill (프리필)</strong>: 입력 프롬프트 토큰 전체를 병렬로 처리해 KV Cache를 생성하고 첫 출력 토큰을 준비하는 추론 1단계</li>
  <li><strong>Decode (디코드)</strong>: 생성된 이전 토큰과 KV Cache를 바탕으로 다음 토큰을 하나씩 순차 생성하는 추론 2단계</li>
  <li><strong>KV Cache (Key-Value 캐시)</strong>: 이전 토큰들의 Attention Key·Value 텐서를 메모리에 보관해 매 스텝마다 중복 계산을 막는 캐시</li>
</ul>
</details>

---

## 2. 핵심 속도 지표: 지연 시간과 처리량

지연 시간과 처리량 지표는 서로 얽혀 있지만, **사용자가 체감하는 응답성**과 **서버가 감당하는 총량**은 별도로 측정해야 합니다.

### 2.1 TTFT (Time To First Token)

**TTFT**는 클라이언트가 요청을 보낸 시점(`t = 0`)부터 **첫 번째 출력 토큰을 수신할 때까지 걸린 시간**입니다. 스트리밍 UI나 IDE 코딩 보조에서 "모델이 살아 있고 반응한다"고 느끼는 핵심 지표입니다.

```text
TTFT = T_queue + T_prefill + T_overhead
```

- **큐 대기 시간(`T_queue`)**: 동시 요청이 서버 처리 슬롯을 넘어설 때 급격히 증가합니다.
- **프롬프트 처리 시간(`T_prefill`)**: 입력 토큰 수에 비례(장문에서는 Attention 비용이 더 가파르게 증가)합니다.
- **Prefix Cache 효과**: 시스템 프롬프트나 이전 대화 이력이 캐시에 적중하면 `T_prefill`의 상당 부분을 건너뛰어 TTFT가 수 초에서 수십 ms 수준으로 줄어듭니다.

| 사용 환경 | TTFT 권장 기준선 (p95) | 비고 |
|---|---|---|
| **코드 자동완성 (FIM)** | 150 ~ 300 ms 이하 | 타이핑 리듬을 끊지 않는 상한 |
| **대화형 챗 · 코딩 에이전트** | 1 ~ 2초 이하 | 멀티턴 루프가 10회 이상 도는 에이전트에서는 누적 영향이 큼 |
| **문서 요약 · RAG 장문 질의** | 2 ~ 5초 이하 | 16K~64K 입력 시 Chunked Prefill 및 Prefix Cache 필수 |

### 2.2 TPOT / ITL (토큰 간 생성 시간)

첫 토큰이 나온 뒤에는 **다음 토큰이 얼마나 빠르고 균일하게 이어지는가**가 중요합니다.

- **ITL (Inter-Token Latency)**: 인접한 두 출력 토큰 사이의 개별 시간 간격입니다(`t_i - t_(i-1)`). 스트리밍 도중 간헐적으로 멈칫하는 스파이크(Jitter)를 잡는 데 유용합니다.
- **TPOT (Time Per Output Token)**: 첫 토큰 이후 생성 구간을 출력 토큰 수로 나눈 평균 간격입니다.

```text
TPOT = (T_last - T_first) / (출력 토큰 수 - 1)
생성 속도 (tok/s) ≈ 1 / TPOT
```

사람이 텍스트를 편안하게 읽는 속도는 대략 **초당 5~10 토큰(TPOT 100~200ms)** 수준입니다. 다만 코드를 생성하거나, 추론(Thinking/Reasoning) 토큰을 수천 개 먼저 출력한 뒤 본답을 내는 모델에서는 **초당 30~60+ 토큰(TPOT 16~33ms 이하)** 이상이어야 체감 대기가 짧습니다.

### 2.3 E2E Latency (전체 응답 완료 시간)

**E2E Latency(End-to-End Latency)**는 요청 전송부터 마지막 토큰(EOS) 수신까지의 전체 소요 시간입니다.

```text
E2E Latency = TTFT + TPOT × (출력 토큰 수 - 1)
```

스트리밍을 화면에 바로 뿌리지 않고 **JSON 파싱, Tool 호출 인자 조립, 파이프라인 다음 단계 전달**처럼 응답이 끝까지 완성되어야 다음 동작으로 넘어가는 워크플로에서는 TTFT보다 **E2E Latency**가 실질적인 병목 지표가 됩니다. 특히 추론 모델(Reasoning Model)은 사고 과정 토큰 수(`출력 토큰 수`)가 길어질 수 있어 `tok/s`가 높아도 E2E가 길어지는 현상을 반드시 함께 확인해야 합니다.

### 2.4 Throughput과 Goodput (SLO 충족 처리량)

처리량(Throughput)은 **누구의 관점인가**에 따라 반드시 두 가지를 구분해 기록해야 합니다.

- **단일 요청 생성 속도 (Per-Request Generation tok/s)**: 사용자 1명이 체감하는 스트리밍 속도입니다.
- **시스템 총 처리량 (System Throughput, total tok/s · RPS)**: 동시 요청을 배칭(Batching)했을 때 서버 전체가 초당 생성하는 총 토큰 수 또는 초당 완료 요청 수(Requests Per Second)입니다.

문제는 동시 요청을 무리하게 늘리면 **시스템 총 `tok/s`는 올라가는데 개별 요청의 TTFT와 TPOT가 무너진다**는 점입니다. 그래서 실무에서는 단순 최대 Throughput 대신 **Goodput**을 최종 기준으로 삼습니다.

> **Goodput**: 사전에 정의한 지연·품질 **SLO**(예: TTFT p95 ≤ 1.5s, TPOT p95 ≤ 40ms, 오류율 < 0.5%)를 **모두 만족하면서** 처리할 수 있는 최대 유효 처리량(RPS 또는 tok/s)

### 2.5 평균이 아닌 분위수(p50 · p95 · p99)로 봐야 하는 이유

LLM 요청은 입력 길이, 출력 길이, 캐시 적중 여부, 다른 요청의 긴 Prefill 끼어들기(Head-of-Line Blocking)에 따라 편차가 극심합니다. 평균(Mean)만 보면 90%의 짧은 요청이 10%의 극단적 지연을 덮어버립니다.

- **p50 (중앙값)**: 일반적인 평상시 체감 속도
- **p95**: 대다수 사용자가 실제 겪는 상한선 — **SLO의 기본 판정 기준**
- **p99**: 최악의 꼬리 지연(Tail Latency) — 큐 적체, 긴 프롬프트 간섭, 메모리 스왑, GC/캐시 축출(Eviction) 징후를 포착

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>TTFT (Time To First Token)</strong>: 요청 전송부터 첫 번째 출력 토큰이 도착하기까지의 대기 시간</li>
  <li><strong>ITL / TPOT (Inter-Token Latency / Time Per Output Token)</strong>: 출력 토큰 사이의 개별 간격(ITL)과 요청 전체의 토큰당 평균 생성 시간(TPOT)</li>
  <li><strong>Goodput (유효 처리량)</strong>: 정의된 지연·품질 SLO를 충족하는 요청만 집계한 실질 처리량</li>
  <li><strong>Tail Latency (꼬리 지연)</strong>: 전체 분포의 상위 극단 구간(p95, p99)에서 발생하는 느린 응답 지연</li>
</ul>
</details>

---

## 3. 지표를 결정짓는 병목과 자원 지표

속도 지표가 기대보다 낮게 나왔을 때 원인을 짚으려면, 하드웨어 병목과 메모리·캐시 동작을 함께 측정해야 합니다.

### 3.1 연산 병목(Prefill) vs 메모리 대역폭 병목(Decode)

로컬 서빙의 성능 상한은 하드웨어 스펙 중 **FLOPS(연산력)**와 **Memory Bandwidth(메모리 대역폭)** 두 축으로 나뉩니다.

![Prefill 연산 병목과 Decode 메모리 대역폭 병목 및 로컬 메모리 구성도](img/prefill-decode-bottleneck.svg)

단일 요청(Batch Size = 1) 기준 Decode 단계의 이론 상한은 아래 근사식으로 바로 가늠할 수 있습니다.

```text
이론 최대 Decode 속도 (tok/s) ≈ 메모리 대역폭 (GB/s) / (활성 가중치 크기 (GB) + 현재 KV Cache 크기 (GB))
```

예를 들어 메모리 대역폭이 **400 GB/s**인 로컬 머신에서 4-bit 양자화로 **16 GB**를 차지하는 밀집(Dense) 모델을 돌리면, KV Cache가 작을 때조차 이론 상한은 약 `400 / 16 = 25 tok/s`이고 실효 대역폭(보통 65~80%)을 감안하면 **16~20 tok/s**가 현실적인 한계입니다. 반면 총 파라미터는 35B지만 토큰당 활성 파라미터가 3B인 **MoE(Mixture of Experts)** 모델은 읽어야 할 활성 가중치가 훨씬 작아 같은 대역폭에서도 몇 배 높은 Decode 속도를 냅니다.

| 구간 | 주 병목 자원 | 속도를 높이는 핵심 레버 |
|---|---|---|
| **Prefill (TTFT)** | GPU/NPU 연산량(TFLOPS) | Prefix Cache 재사용, Chunked Prefill, FlashAttention, 입력 토큰 절감 |
| **Decode (TPOT)** | 메모리 대역폭(GB/s) | 양자화(FP16 → Q8/Q4), MoE 아키텍처, Speculative Decoding(MTP/Draft), KV Cache 양자화 |

### 3.2 메모리와 KV Cache (VRAM · Unified Memory 스왑 경계)

로컬 머신에서 가장 흔한 장애는 모델 파일 크기만 보고 메모리가 충분하다고 착각하는 것입니다. 실제 메모리 점유는 **모델 가중치(고정) + KV Cache(동적) + 활성화/런타임 버퍼 + OS 여유분**의 합입니다.

```text
KV Cache 크기 ≈ 2 × L × H_kv × D_head × Bytes × 총 토큰 수 × 동시 요청 수
```

(여기서 `L`은 레이어 수, `H_kv`는 KV 헤드 수, `D_head`는 헤드 차원, `Bytes`는 FP16 기준 2바이트입니다. GQA·MLA 구조일수록 `H_kv`가 줄어들어 KV Cache가 크게 절감됩니다.)

환경별로 반드시 지켜야 할 메모리 안전 경계가 다릅니다.

- **전용 GPU (NVIDIA 등, VRAM)**: 모델 가중치 + 최대 동시성 KV Cache가 VRAM을 넘으면 즉시 **OOM(Out Of Memory)**이 나거나 CPU RAM 오프로딩(PCIe 전송)으로 떨어져 Decode 속도가 수 분의 일로 급락합니다. PagedAttention 기반 엔진(vLLM, SGLang 등)에서는 **KV Cache 사용률(Cache Usage %)**과 **Preemption(선점/재계산) 발생 횟수**를 반드시 모니터링해야 합니다.
- **Apple Silicon (Unified Memory)**: GPU와 CPU가 메모리를 공유하므로 OS·IDE·브라우저가 쓰는 상주 메모리를 뺀 **안전 가용 범위(통상 전체 물리 RAM의 70~75% 이내, `wired` 한도 내)**를 지켜야 합니다. 이 경계를 넘기면 **Memory Pressure가 상승하고 SSD 스왑(Swap Out/In)**이 일어나면서 TTFT와 ITL이 수 초 단위로 요동칩니다.

### 3.3 Prefix Cache 적중률과 멀티턴·에이전트 지연

실제 워크로드(채팅, RAG, 코딩 에이전트)에서는 매 턴마다 긴 시스템 프롬프트, 도구 스키마, 이전 대화 히스토리가 반복 전송됩니다. 이때 서빙 엔진의 **Prefix Caching(Automatic Prefix Caching / Prompt Cache)**이 제대로 작동하는지 평가해야 합니다.

- **Prefix Cache Hit Rate (%)**: 전체 입력 토큰 중 기존 KV Cache를 재사용해 Prefill을 건너뛴 비율입니다.
- **Cold TTFT vs Warm TTFT**: 첫 턴(캐시 미스)의 TTFT와 2턴 이후(캐시 히트)의 TTFT를 반드시 분리 기록해야 합니다.
- **캐시 무효화 함정**: 시스템 프롬프트 앞부분에 매 요청마다 바뀌는 타임스탬프, 랜덤 ID, 도구 목록 순서 변경이 들어가면 앞쪽 접두사(Prefix)가 깨져 적중률이 0%로 떨어집니다.

### 3.4 동시성(Concurrency)과 Continuous Batching 트레이드오프

단일 요청에서는 메모리 대역폭이 남는 게 아니라 연산기가 놀고 있습니다. **Continuous Batching**을 지원하는 서빙 엔진은 여러 요청을 한 배치로 묶어 가중치를 메모리에서 한 번 읽을 때 여러 토큰을 동시에 생성하므로 **시스템 총 처리량(System tok/s)**을 크게 끌어올립니다.

![동시성 증가에 따른 처리량-지연 트레이드오프와 Goodput 경계](img/concurrency-goodput-curve.svg)

하지만 동시 요청 수(`C`)를 계속 늘리면 다음 순서로 포화가 찾아옵니다.

1. **효율 상승 구간**: 배칭으로 연산기 활용률이 올라가고 시스템 총 `tok/s`가 가파르게 증가합니다. 요청당 TPOT은 완만하게 증가합니다.
2. **최대 Goodput 지점**: p95 TTFT 또는 p95 TPOT이 설정한 **SLO 기준선에 도달하는 직전 동시성**입니다. 이 지점이 로컬 서버가 감당할 수 있는 실질 정원(Capacity)입니다.
3. **포화·과부하 구간**: KV Cache가 꽉 차 요청이 큐에서 대기하거나 진행 중이던 요청이 선점(Preemption)됩니다. 시스템 총 `tok/s`는 정체·하락하고 p95 지연이 수직 상승합니다.

따라서 로컬 서빙 평가에서는 항상 **동시성 스윕(예: C = 1, 2, 4, 8, 16)**을 돌려 SLO를 만족하는 최대 동시성과 Goodput을 찾아야 합니다.

### 3.5 장시간 부하 안정성과 발열(Thermal Throttling)

데이터센터 GPU와 달리 로컬 워크스테이션·노트북·미니 PC는 냉각 여력이 제한적입니다. 30초짜리 짧은 벤치마크에서는 최고 클럭으로 동작하지만, **15~30분 연속 부하**를 걸면 칩 온도가 임계치에 도달해 클럭을 낮추는 **Thermal Throttling**이 발생할 수 있습니다.

- **성능 유지율 (Sustained vs Peak Ratio)**: 연속 부하 1분 차 대비 20~30분 차의 TTFT/TPOT 변화율 (90% 이상 유지 여부 확인)
- **전력당 성능 (tok/s per Watt)**: 상시 가동 홈서버·워크스테이션이라면 피크 소비 전력과 유휴(Idle) 소비 전력도 함께 점검
- **메모리 누수·단편화**: 수백~수천 건의 가변 길이 요청을 연속 실행한 뒤 메모리 점유율이 원복되는지 확인

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Prefix Caching (접두사 캐싱)</strong>: 여러 요청이 공유하는 앞부분 프롬프트의 KV Cache를 메모리에 유지해 중복 Prefill을 생략하는 최적화</li>
  <li><strong>Continuous Batching (연속 배칭)</strong>: 배치 내 한 요청이 끝나면 전체를 기다리지 않고 즉시 새 요청을 슬롯에 투입하는 동적 배칭 기법</li>
  <li><strong>Preemption (선점)</strong>: 동시 요청의 KV Cache가 메모리를 초과할 때 일부 요청의 캐시를 일시 축출하거나 CPU로 스왑해 나중에 재계산하는 현상</li>
  <li><strong>Thermal Throttling (발열 스로틀링)</strong>: 칩 온도가 안전 한계에 도달했을 때 보호를 위해 클럭과 전력을 강제로 낮추는 동작</li>
</ul>
</details>

---

## 4. 속도와 품질의 균형

로컬 서빙에서 가장 흔한 실수는 **속도 벤치마크와 품질 검증을 따로 떼어놓는 것**입니다. 메모리를 아끼고 속도를 올리기 위해 적용한 양자화나 컨텍스트 설정이 모델의 실무 능력을 조용히 망가뜨릴 수 있습니다.

### 4.1 양자화(Quantization) 대비 품질 열화 평가

가중치 정밀도를 낮추면(BF16/FP16 → FP8/Q8 → Q4/AWQ/GPTQ/MLX-4bit) 모델 크기와 메모리 대역폭 부담이 줄어들어 속도가 빨라집니다. 하지만 정밀도 하락은 모델 크기와 작업 난이도에 따라 비선형적으로 품질을 깎아먹습니다.

- **기초 분포 지표**: 원본(FP16/BF16) 대비 **Perplexity(PPL) 상승폭** 또는 출력 확률 분포의 **KL Divergence**로 1차 건전성을 확인합니다.
- **실무 주의점**: Perplexity 차이가 0.1~0.2로 미미해 보여도, **코드 수정 정확도·한국어 지시 이행·정확한 JSON 키 생성**처럼 경계가 날카로운 태스크에서는 4-bit 이하에서 급격히 무너지는 경우가 많습니다.
- **KV Cache 양자화(FP8/Q8/Q4) 점검**: 긴 컨텍스트를 넣으려고 KV Cache까지 저비트로 양자화한 경우, 가중치 양자화보다 장문 회수 정확도에 더 민감할 수 있으므로 별도로 품질을 비교해야 합니다.

### 4.2 실무 출력 품질 기준 (지시 이행 · JSON 구조화 · Tool Calling)

공개 벤치마크 점수(MMLU, GSM8K 등)만 믿지 말고, **내가 실제로 돌릴 워크로드의 골든 셋(30~100개 프롬프트)**으로 아래 지표를 자동 채점해야 합니다.

| 품질 항목 | 측정 지표 | 실패 시 실무 영향 |
|---|---|---|
| **지시 이행 (Instruction Following)** | 제약 조건(언어, 길이, 금지어, 형식) 준수율 | 후처리 파이프라인 오류 및 사용자 신뢰 저하 |
| **구조화 출력 (Structured Output)** | JSON 파싱 성공률 · 스키마 검증 통과율 | API 연동 실패 및 재시도 폭증 |
| **Tool Calling / 에이전트** | 올바른 도구 선택률 · 인자 타입/값 일치율 · 불필요한 반복 호출(Loop) 비율 | 에이전트 작업 실패 또는 E2E 시간 폭증 |
| **도메인·언어 품질** | 한국어 자연스러움, 사내 용어·코드 문맥 정확도 (LLM-as-a-Judge + 단위 테스트) | RAG 환각 증가, 코드 컴파일·테스트 실패 |

→ 에이전트나 자동화 파이프라인에서는 **"단일 호출 속도"보다 "재시도·오류 복구를 포함한 작업 완료 시간(Task Completion Time)과 성공률"**이 진짜 성능입니다.

### 4.3 장문 컨텍스트(Long Context) 속도·정확도 동시 검증

모델 스펙표에 `128K context`라고 적혀 있어도, 로컬 서빙에서 실제로 64K~128K를 넣었을 때 **속도와 정확도가 동시에 유지되는 유효 컨텍스트 길이(Effective Context Length)**는 훨씬 짧은 경우가 많습니다.

컨텍스트 길이를 단계적으로 늘려가며(예: `2K → 8K → 16K → 32K → 64K`) 아래 세 가지를 한 표에 기록합니다.

1. **TTFT 증가 곡선**: 입력 길이에 따라 TTFT가 선형에 가깝게 커지는지, 특정 구간부터 급격히 꺾이는지 확인
2. **Decode 속도 저하율**: KV Cache 읽기가 커지면서 TPOT이 얼마나 느려지는지 확인
3. **정보 회수 정확도**: 컨텍스트의 앞·중간·끝에 핵심 사실이나 코드를 섞어 둔 뒤(Needle-in-a-Haystack 또는 실제 멀티파일 코드 수정 태스크) 정확도가 급락하는 구간을 파악

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>양자화 (Quantization)</strong>: 모델 가중치나 KV Cache의 수치 표현 정밀도를 낮춰(예: 16-bit → 4-bit) 메모리 사용량과 대역폭 부담을 줄이는 기법</li>
  <li><strong>Perplexity (PPL)</strong>: 언어 모델이 테스트 텍스트를 얼마나 잘 예측하는지 나타내는 불확실성 지표(낮을수록 분포 보존이 양호)</li>
  <li><strong>유효 컨텍스트 길이 (Effective Context Length)</strong>: 스펙상 최대 토큰 수가 아니라 실제 서빙에서 지연 SLO와 회수 정확도를 동시에 유지할 수 있는 실용 입력 길이</li>
</ul>
</details>

---

## 5. 측정 설계 · 실패 패턴 진단 · 용도별 우선순위

지표를 다 알아도 측정 조건이 엉성하면 숫자를 믿을 수 없습니다. 재현 가능한 벤치마크 설계와 실무 진단 기준을 정리합니다.

### 5.1 벤치마크 설계 원칙 (합성 vs 워크로드 리플레이 · Cold/Warm 분리)

벤치마크는 목적에 따라 2단계로 나눠 실행하는 것이 가장 효율적입니다.

1. **1단계 — 합성 벤치마크 (Synthetic Benchmark)**: `llama-bench`, `vllm bench serve`, `mlx_lm` 같은 도구로 고정 입력/출력 길이(`pp512/tg128`, `pp4096/tg512`)를 측정해 **엔진·양자화·하드웨어 간 기초 상한선**을 빠르게 비교합니다.
2. **2단계 — 실제 워크로드 리플레이 (Workload Replay)**: 실제 서비스나 에이전트 로그의 **입력/출력 토큰 길이 분포, 시스템 프롬프트 접두사 공유 비율, 동시 요청 도착 패턴**을 재현해 Goodput과 p95/p99를 검증합니다.

측정 시 반드시 지켜야 할 4가지 위생 규칙입니다.

- **Warm-up 구간 제외**: 첫 1~3회 요청은 모델 가중치 페이지 인, Metal/CUDA 커널 컴파일·그래프 캡처 비용이 섞이므로 집계에서 제외합니다.
- **Cold 캐시 vs Warm 캐시 분리**: Prefix Cache가 비어 있는 상태와 채워진 상태를 섞어서 평균 내면 TTFT 해석이 불가능해집니다.
- **고정 샘플링·동일 출력 길이 통제**: 모델 간 순수 속도 비교 시 `temperature: 0`과 유사한 출력 길이(또는 `ignore_eos` 테스트와 실제 종료 분포 테스트 분리)를 맞춰 편차를 줄입니다.
- **측정 환경 고정 기록**: 모델명·양자화 포맷, 서빙 엔진 버전, 컨텍스트 한도(`max_model_len`), 동시성, 온도/전력 상태를 결과와 함께 남깁니다.

### 5.2 스트리밍 성능 측정 예시 (TypeScript)

OpenAI 호환 로컬 엔드포인트(`vLLM`, `oMLX`, `llama-server`, `Ollama` 등)에 스트리밍 요청을 보내 **TTFT, ITL/TPOT(p50/p95), E2E Latency, SLO 충족률(Goodput)**을 직접 집계하는 경량 평가 하네스 예시입니다.

```typescript
// 단일 스트리밍 요청의 지연·토큰 측정 결과를 표현하는 타입
interface RequestMetrics {
  ttftMs: number;
  tpotMs: number;
  itlMsList: number[];
  e2eMs: number;
  outputTokens: number;
  succeeded: boolean;
}

// SLO 기준선과 최종 벤치마크 집계 요약 타입
interface ServingSlo {
  maxTtftMs: number;
  maxTpotMs: number;
}

interface BenchmarkSummary {
  totalRequests: number;
  ttftP50Ms: number;
  ttftP95Ms: number;
  tpotP95Ms: number;
  e2eP95Ms: number;
  systemTokensPerSec: number;
  sloPassRate: number;
  goodputRps: number;
}

// 정렬된 배열에서 지정한 분위수(예: 0.5, 0.95, 0.99) 값을 계산한다.
function percentile(values: number[], ratio: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1);
  return sorted[Math.max(0, index)];
}

// OpenAI 호환 SSE 스트림에서 TTFT, ITL, TPOT, E2E Latency를 측정한다.
async function measureStreamingRequest(
  endpointUrl: string,
  model: string,
  prompt: string,
  timeoutMs: number
): Promise<RequestMetrics> {
  // 외부 호출 무한 대기를 막기 위해 AbortController로 요청 타임아웃을 설정한다.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();

  try {
    // 스트리밍 옵션을 켜고 로컬 LLM 서빙 엔드포인트에 요청을 전송한다.
    const response = await fetch(endpointUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0,
        messages: [{ role: 'user', content: prompt }]
      }),
      signal: controller.signal
    });

    if (!response.ok || !response.body) {
      return { ttftMs: 0, tpotMs: 0, itlMsList: [], e2eMs: performance.now() - startedAt, outputTokens: 0, succeeded: false };
    }

    // SSE 청크를 줄 단위로 읽으며 첫 토큰 시각(TTFT)과 토큰 간 간격(ITL)을 기록한다.
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let firstTokenAt: number | null = null;
    let prevTokenAt: number | null = null;
    let outputTokens = 0;
    const itlMsList: number[] = [];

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
        const delta = payload.choices?.[0]?.delta?.content;
        if (!delta) continue;

        const now = performance.now();
        if (firstTokenAt === null) {
          firstTokenAt = now;
        } else if (prevTokenAt !== null) {
          itlMsList.push(now - prevTokenAt);
        }
        prevTokenAt = now;
        outputTokens += 1;
      }
    }

    // 수집된 타임스탬프로 TTFT, TPOT, E2E Latency를 산출한다.
    const finishedAt = performance.now();
    const ttftMs = firstTokenAt === null ? finishedAt - startedAt : firstTokenAt - startedAt;
    const decodeDurationMs = firstTokenAt === null ? 0 : finishedAt - firstTokenAt;
    const tpotMs = outputTokens > 1 ? decodeDurationMs / (outputTokens - 1) : 0;

    return { ttftMs, tpotMs, itlMsList, e2eMs: finishedAt - startedAt, outputTokens, succeeded: outputTokens > 0 };
  } finally {
    clearTimeout(timer);
  }
}

// 요청별 측정 결과를 모아 분위수 지표와 SLO 기반 Goodput을 계산한다.
function summarizeBenchmark(
  results: RequestMetrics[],
  totalElapsedSec: number,
  slo: ServingSlo
): BenchmarkSummary {
  // 성공한 요청과 SLO 기준을 통과한 요청을 분리한다.
  const succeeded = results.filter((item) => item.succeeded);
  const sloPassed = succeeded.filter(
    (item) => item.ttftMs <= slo.maxTtftMs && item.tpotMs <= slo.maxTpotMs
  );
  const totalOutputTokens = succeeded.reduce((sum, item) => sum + item.outputTokens, 0);

  // p50/p95 지연 시간, 시스템 총 처리량, 유효 처리량(Goodput RPS)을 반환한다.
  return {
    totalRequests: results.length,
    ttftP50Ms: percentile(succeeded.map((item) => item.ttftMs), 0.5),
    ttftP95Ms: percentile(succeeded.map((item) => item.ttftMs), 0.95),
    tpotP95Ms: percentile(succeeded.map((item) => item.tpotMs), 0.95),
    e2eP95Ms: percentile(succeeded.map((item) => item.e2eMs), 0.95),
    systemTokensPerSec: totalElapsedSec > 0 ? totalOutputTokens / totalElapsedSec : 0,
    sloPassRate: results.length > 0 ? sloPassed.length / results.length : 0,
    goodputRps: totalElapsedSec > 0 ? sloPassed.length / totalElapsedSec : 0
  };
}
```

> 참고: SSE 스트림의 1개 `data:` 청크는 엔진 설정에 따라 1토큰이 아닐 수도 있습니다(멀티토큰 플러시). 정확한 토큰 단위 측정이 필요할 때는 서버 응답의 `usage.completion_tokens`(OpenAI `stream_options: { include_usage: true }`)와 함께 교차 검증하는 것이 안전합니다.

### 5.3 실무 실패 패턴 vs 대응 원칙 진단표

로컬 LLM 서빙을 운영할 때 자주 부딪히는 실패 패턴과 지표상 징후, 대응 원칙을 정리했습니다.

| 실패 패턴 | 지표상 징후 | 근본 원인 | 대응 원칙 |
|---|---|---|---|
| **평균 tok/s만 믿고 배포** | 단일 tok/s는 높으나 실사용 p95 TTFT가 수 초 이상 폭증 | 긴 입력 Prefill 또는 동시성 큐 대기 미측정 | 동시성 스윕(C=1..N)과 실제 입력 길이 분포로 p95 TTFT·Goodput 기준 검증 |
| **양자화 후 에이전트 품질 붕괴** | tok/s 2배 상승, 그러나 작업 완료율 급락·재시도 폭증 | 4-bit 이하 양자화로 JSON·Tool 인자 정확도 손실 | 골든 셋 기반 JSON 파싱률·Tool Calling 정확도 통과 모델 중 가장 빠른 정밀도 선택 |
| **메모리 여유 없이 풀 컨텍스트 적재** | 대화 후반부에 갑작스러운 OOM 또는 ITL 수 초대 스파이크 | 가중치만 계산하고 KV Cache·OS 마진(스왑 경계) 누락 | 최대 동시성×최대 컨텍스트 기준 KV Cache 산정, VRAM/통합 메모리 20~25% 마진 확보 |
| **에이전트 멀티턴 TTFT 누적 지연** | 턴이 진행될수록 매 호출 TTFT가 선형 증가 | Prefix Cache 비활성화 또는 프롬프트 앞부분 동적 값으로 캐시 무효화 | 시스템 프롬프트·도구 정의를 앞쪽에 고정하고 Prefix Cache Hit Rate 모니터링 |
| **장시간 연속 작업 시 속도 반토막** | 초기 1분은 빠르나 15분 뒤 TTFT·TPOT 동반 악화 | 노트북·미니 워크스테이션의 발열 스로틀링(Thermal Throttling) | 20~30분 연속 부하 soak test로 Sustained vs Peak 비율 검증 |
| **긴 요청 1개가 전체 서버를 막음** | 짧은 요청의 p99 TTFT가 간헐적으로 수 초 이상 튐 | 대용량 프롬프트 Prefill의 Head-of-Line Blocking | Chunked Prefill 활성화, 최대 입력 토큰 상한 및 요청 타임아웃 적용 |

### 5.4 용도별 평가 우선순위 (개인 인터랙티브 · 에이전트 · 팀 공용 · 배치)

모든 지표에서 100점을 받는 로컬 구성은 없습니다. **주 사용 시나리오**에 따라 먼저 지켜야 할 지표를 명확히 정해야 합니다.

| 사용 시나리오 | 1순위 지표 | 2순위 지표 | 핵심 튜닝 포인트 |
|---|---|---|---|
| **개인 인터랙티브 (챗 · 코드 자동완성)** | **TTFT (p95)**, **단일 TPOT** | 메모리 안전 마진(OS 공존) | 단일 요청 대역폭 최적화(적정 양자화·MoE), Warm TTFT 최소화 |
| **로컬 코딩·업무 에이전트 (멀티턴 루프)** | **Tool Calling·JSON 정확도**, **Warm TTFT** | **Prefix Cache Hit Rate**, **장문 회수 정확도** | 프롬프트 접두사 고정으로 캐시 적중률 극대화, 과도한 저비트 양자화 회피 |
| **팀 공용 로컬 API 서버** | **SLO 기반 Goodput (RPS)**, **p95 TTFT/TPOT** | **KV Cache 사용률**, **Preemption 0건** | Continuous Batching + Chunked Prefill, 동시성 상한(Admission Control) 설정 |
| **오프라인 배치 (문서 요약 · 색인 · 평가)** | **시스템 총 tok/s**, **출력 품질 통과율** | **장시간 안정성(발열·전력)** | TTFT보다 높은 배치 크기와 장시간 연속 부하 유지율에 집중 |

---

## 6. 마무리

로컬 LLM 서빙의 성능 평가는 "초당 몇 토큰 나오는가"라는 단일 숫자를 넘어, **지연 시간·처리량·자원 효율·출력 품질·장시간 안정성**의 균형점을 찾는 과정입니다.

### 6.1 로컬 LLM 서빙 평가 체크리스트

배포나 모델 교체 전에 아래 항목을 순서대로 확인하면 대부분의 실무 시행착오를 미리 걸러낼 수 있습니다.

- [ ] **지연 시간**: 실제 입력/출력 길이 분포에서 **TTFT p95**, **TPOT/ITL p95**, **E2E Latency p95**가 목표 SLO 안인가?
- [ ] **처리량(Goodput)**: 목표 동시성(C=1..N)에서 SLO를 지키며 처리 가능한 **최대 Goodput**과 정원 한계를 확인했는가?
- [ ] **메모리 마진**: 최대 컨텍스트와 목표 동시성을 동시에 채웠을 때 **KV Cache 포함 메모리 점유**가 OOM/스왑 경계 아래인가?
- [ ] **캐시 효율**: 멀티턴·에이전트 워크로드에서 **Prefix Cache 적중률**과 Cold/Warm TTFT 차이가 정상적으로 나오는가?
- [ ] **출력 품질**: 선택한 양자화·KV 설정에서 골든 셋 기준 **지시 이행·JSON 파싱·Tool Calling·장문 회수율**이 통과하는가?
- [ ] **장시간 안정성**: 20분 이상 연속 부하(Soak Test)에서 **발열 스로틀링이나 메모리 누수** 없이 성능이 유지되는가?
