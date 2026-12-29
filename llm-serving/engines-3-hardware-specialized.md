---
title: "로컬 LLM 추론 엔진 정리 (3): 하드웨어 특화 엔진과 메모리 티어링 — MLX·oMLX·Basalt"
description: Apple Silicon(Unified Memory)과 NVIDIA Blackwell(고정 VRAM·NVFP4)의 물리적 차이에서 출발해 3기 가교(MLX·KTransformers)와 4기 하드웨어 특화 엔진(oMLX·Basalt), 그리고 코딩 에이전트 시대의 듀얼 API 호환을 정리합니다.
updated: "2026-12-29 12:34"
tags:
  - LLM 서빙
  - 추론 엔진
related:
  - llm-serving/performance-evaluation.html
series_order: 3
---

# 로컬 LLM 추론 엔진 정리 (3): 하드웨어 특화 엔진과 메모리 티어링 — MLX·oMLX·Basalt

## 목차
{: .no_toc }

* 목차
{:toc}

---

## 1. 범용에서 하드웨어 특화로 분화한 이유

1기(`llama.cpp`·`Ollama`)와 2기(`vLLM`·`SGLang`)는 범용 호환성과 서버 다중 서빙이라는 큰 과제를 해결했습니다. 하지만 2편에서 살펴본 대형 MoE, `Engram`, `MTP`·`DFlash`, `NVFP4`, 그리고 256K급 장문 코딩 에이전트가 실무 주류가 되면서, 하나의 범용 엔진으로 모든 로컬 하드웨어의 한계를 끌어내기 어려워졌습니다.

현재 고사양 로컬 추론 환경은 물리적 특성이 정반대인 두 하드웨어 축으로 나뉩니다.

| 비교 항목 | Apple Silicon 축 (Mac Studio · MacBook Pro) | NVIDIA Blackwell 축 (RTX 50 · PRO 6000 · DGX Spark) |
|---|---|---|
| **메모리 구조** | CPU·GPU가 공유하는 **Unified Memory** (64 ~ 512 GB) | GPU 전용 **고정 VRAM** (16 ~ 96 GB) + PCIe 분리 Host RAM |
| **강점** | 대용량 모델을 PCIe 복사 없이 한 공간에 적재 가능, 저전력 | 높은 행렬 연산력(FLOPS), 네이티브 **`NVFP4`** Tensor Core, 높은 VRAM 대역폭 |
| **주된 물리적 병목** | 긴 입력의 프리필 연산(`pp`) 지연과 다세션 장문 KV 캐시 유지 | 단일 카드 VRAM 용량을 초과하는 초대형 모델 가중치 수용 |
| **보조 고속 계층** | 고속 내장 **NVMe SSD**를 활용한 KV 캐시 영속·페이징 | **Host RAM + NVMe SSD** 3단계 가중치 티어링과 PCIe 사전 프리페치 |

결국 Apple Silicon에서는 **"가중치는 메모리에 두고, 긴 프리필을 피하기 위해 KV 캐시를 어떻게 보존·티어링할 것인가"**가 핵심 과제가 되고, NVIDIA Blackwell에서는 **"고정 VRAM을 넘는 초대형 MoE·Engram 가중치를 `NVFP4`와 3단계 티어링으로 어떻게 흘려보낼 것인가"**가 핵심 과제가 됩니다.

---

## 2. 3기 가교 — 메모리 벽을 넘는 첫 시도

4기 하드웨어 특화 서빙 엔진이 본격화되기 전, **Apple `MLX`**와 **`KTransformers`**가 각각 통합 메모리 네이티브 연산과 CPU-GPU 이종 MoE 오프로딩의 가능성을 실증하며 3기 가교 역할을 수행했습니다.

| 비교 항목 | Apple `MLX` (`mlx-lm`) | `KTransformers` |
|---|---|---|
| **해결하려던 제약** | 기존 프레임워크의 CPU↔GPU 분리 전제에서 생기는 통합 메모리 복사·변환 오버헤드 | 600B+ 대형 MoE 모델(4-bit 300GB+)이 단일 워크스테이션 GPU VRAM(24~96GB)을 초과 |
| **메모리 · 연산 분담** | CPU·GPU **Zero-copy 공유 메모리** + **지연 평가(Lazy Evaluation)** 커널 융합 + 4/8-bit 그룹 양자화 | 연산 밀도 높은 **Attention(MLA)·라우터·공유 레이어는 GPU**, 대용량 **Cold MoE 전문가는 Host RAM에서 CPU(AVX-512/AMX)** 연산 |
| **가교로서의 의의** | 맥에서 로컬 LLM을 빠르고 깔끔하게 돌리는 Metal 네이티브 기반 런타임 확립 | 단일 GPU + 대용량 CPU RAM만으로 초대형 MoE 로컬 실행 가능성 실증 |
| **4기로 넘어간 한계** | 기본 `mlx-lm`은 단일 세션 CLI 중심 → 다중 배칭·SSD 장기 KV 보존 부재 (`oMLX`로 발전) | CPU 연산 속도·PCIe 동기화 한계, NVMe 3단계 티어링·Blackwell `NVFP4` 통합 부재 (`Basalt`로 발전) |

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>Unified Memory (통합 메모리)</strong>: CPU와 GPU가 별도 VRAM 복사 없이 동일한 물리 메모리 풀을 직접 공유하는 Apple Silicon 등의 메모리 아키텍처</li>
  <li><strong>지연 평가 (Lazy Evaluation)</strong>: 연산 호출 즉시 계산하지 않고 연산 그래프를 쌓아 두었다가 출력이 필요한 시점에 커널을 최적화·융합해 실행하는 방식</li>
  <li><strong>이종 오프로딩 (Heterogeneous Offloading)</strong>: 모델의 연산 밀도가 높은 레이어는 GPU에, 용량이 큰 희소 레이어는 CPU RAM에 나누어 배치하고 양쪽 연산기를 함께 쓰는 실행 전략</li>
</ul>
</details>

---

## 3. 4기 Apple Silicon 축 — oMLX

- **하드웨어·워크로드 제약**: Apple Silicon은 64~512GB 통합 메모리 덕분에 중대형 모델 가중치를 메모리에 올려두기 수월합니다. 하지만 실전 코딩 에이전트를 여러 세션으로 띄우면 두 가지 병목이 즉시 나타납니다.
  1. **긴 프리필(Cold TTFT) 지연**: 전용 데이터센터 GPU 대비 프리필 연산력(`pp tok/s`)이 상대적으로 낮아, 100K~200K 컨텍스트를 처음부터 다시 읽으면 첫 토큰 대기 시간이 길어집니다.
  2. **통합 메모리 경합과 KV 퇴거**: 맥북·맥 스튜디오는 OS, IDE, 브라우저, Docker가 같은 통합 메모리를 공유합니다(안전선 70~75% 이내 유지 필요, [로컬 LLM 서빙 성능 평가](performance-evaluation.md) 참고). 세션이 서너 개만 늘어도 메모리 압박으로 이전 프로젝트의 Prefix KV 캐시가 밀려나고, 다시 돌아올 때마다 긴 프리필을 반복해야 합니다.
- **설계 의도**: `MLX` 런타임 위에 **Continuous Batching**과 **Unified Memory ↔ NVMe SSD KV 캐시 티어링**을 올려, Apple Silicon을 장문 코딩 에이전트 전용 상시 서빙 서버로 만듭니다.
- **동작 원리**:
  - **Unified Memory ↔ NVMe SSD KV 캐시 티어링**: 모델 가중치는 통합 메모리에 고정해 두고, 현재 활성화된 세션의 Hot KV 캐시는 통합 메모리(Tier 1)에 유지합니다. 메모리 예산이 차거나 세션이 유휴 상태가 되면, Prefix KV 캐시를 버리는 대신 블록 단위로 내장 **NVMe SSD(Tier 2)**에 저장합니다. 나중에 같은 코드베이스나 대화 세션이 재개되면, 수십 초가 걸리는 프리필 재계산 대신 SSD에서 KV 블록을 고속으로 읽어 들여 Warm TTFT에 가까운 응답 속도를 회복합니다.
  - **Continuous Batching**: 여러 에이전트 창이나 백그라운드 도구 호출이 동시에 들어와도 요청을 순차 대기시키지 않고 연속 배칭으로 묶어 처리합니다.
  - **MTP · DFlash 추측 디코딩 연계**: 장문 어텐션 커널 최적화와 함께, 모델이 지원하는 경우 내장 `MTP` 헤드 및 Block Diffusion 기반 `DFlash` 추측 디코딩을 연계해 디코드(`tg`) 대역폭 제약과 에이전트 반복 턴 지연을 함께 낮춥니다.
- **대표 역할**: Apple Silicon 장비에서 단일 테스트는 `mlx-lm`으로 충분하지만, 장문 컨텍스트를 오가는 멀티세션 코딩 에이전트 서버를 상시 운영할 때 `oMLX`가 핵심 선택지가 됩니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>KV 캐시 티어링 (KV Cache Tiering)</strong>: 활성 KV 캐시는 고속 주 메모리에 두고, 유휴·장기 세션의 Prefix KV 블록은 NVMe SSD 같은 하위 계층으로 내려 보존했다가 재사용하는 계층화 기법</li>
  <li><strong>MTP · DFlash 추측 디코딩 연계</strong>: 내장 다중 토큰 예측 헤드(<code>MTP</code>)와 Block Diffusion 기반 병렬 드래프터(<code>DFlash</code>)를 결합해 디코드 대역폭 병목을 우회하는 가속 구성</li>
</ul>
</details>

---

## 4. 4기 NVIDIA Blackwell 축 — Strata → Basalt

- **계보와 배경**: `Strata`에서 출발해 발전한 **`Basalt`**는 NVIDIA Blackwell 아키텍처(RTX 50 시리즈, RTX PRO 6000 Blackwell, DGX Spark 등)만을 겨냥해 설계된 4기 추론 엔진입니다.
- **하드웨어 제약**: Blackwell GPU는 네이티브 `NVFP4` Tensor Core와 매우 높은 연산·메모리 대역폭을 갖췄지만, 단일 카드 VRAM 용량(16~96GB)은 물리적으로 고정되어 있습니다. 반면 범용 서빙 엔진은 구세대 GPU(Ampere·Ada·Hopper) 호환성과 수많은 양자화 포맷을 함께 유지해야 하므로, Blackwell 전용 저수준 커널 최적화와 VRAM을 초과하는 초대형 MoE·Engram 가중치 스트리밍을 동시에 극대화하기 어렵습니다.
- **설계 의도**: **구세대 GPU 하위 호환을 과감히 포기**하고, Blackwell 네이티브 `NVFP4` 연산과 **VRAM ↔ Host RAM ↔ NVMe SSD 3단계 가중치 티어링**에 엔진 전체를 맞춥니다.
- **동작 원리**:
  - **네이티브 `NVFP4`와 `.basalt` 포맷**: 모델 가중치를 Blackwell Tensor Core가 역양자화 오버헤드 없이 즉시 실행할 수 있는 `NVFP4` 레이아웃으로 사전 패키징한 전용 `.basalt` 포맷을 사용합니다.
  - **MoE · Engram 3단계 가중치 티어링**:
    - **Tier 1 (VRAM)**: 모든 토큰이 공유하는 Attention·라우터·공유 레이어, 활성 KV 캐시, 호출 빈도가 높은 Hot MoE 전문가, `MTP` 헤드를 상주시켜 기본 연산 속도를 유지합니다.
    - **Tier 2 (Host RAM)**: 빈도가 낮은 Cold MoE 전문가와 정적 기억 `Engram` 조회 테이블을 배치합니다.
    - **Tier 3 (NVMe SSD)**: Host RAM마저 초과하는 초대형 모델의 잔여 전문가와 원천 테이블을 보관합니다.
  - **결정적 프리페치와 `MTP` 가속 결합**: 2편에서 정리한 것처럼 `Engram` 조회 테이블은 토큰 ID 단계에서 주소가 확정되므로 앞선 레이어가 VRAM에서 계산되는 동안 PCIe 비동기 프리페치로 I/O 지연을 숨깁니다. 여기에 `MTP` 내장 예측 헤드 가속을 더해, 한 번 읽어 온 가중치와 프리페치된 데이터로 여러 토큰을 동시에 검증함으로써 티어링 환경에서도 실용적인 `tg` 속도를 확보합니다.

![Apple Silicon oMLX KV 캐시 티어링과 NVIDIA Blackwell Basalt 가중치 티어링 대조](img/omlx-vs-basalt-tiering.svg)

위 그림처럼 4기 두 축의 티어링은 **무엇을 하위 계층으로 내리는가**가 정확히 대조됩니다.

- **`oMLX` (Apple Silicon)**: 가중치는 넉넉한 통합 메모리에 상주시키고, **긴 프리필을 아끼기 위해 KV 캐시를 SSD로 티어링**합니다.
- **`Basalt` (NVIDIA Blackwell)**: KV 캐시와 공유 레이어는 빠른 VRAM에 상주시키고, **VRAM 용량을 넘는 초대형 모델 가중치(Cold 전문가·Engram)를 RAM·SSD로 티어링**합니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>가중치 티어링 (Weight Tiering)</strong>: 전체 모델 가중치를 접근 빈도와 예측 가능성에 따라 VRAM(Hot) · Host RAM(Warm) · NVMe SSD(Cold) 계층에 분산 배치하고 비동기 스트리밍하는 기법</li>
  <li><strong>.basalt 포맷</strong>: Blackwell GPU의 네이티브 <code>NVFP4</code> 연산과 계층별 비동기 로딩에 맞춰 가중치와 메타데이터를 정렬한 <code>Basalt</code> 전용 모델 포맷</li>
</ul>
</details>

---

## 5. 코딩 에이전트 시대와 OpenAI + Anthropic 듀얼 API 호환

로컬 LLM의 주 사용처가 웹 채팅창에서 **CLI·IDE 코딩 에이전트**(Claude Code, Codex CLI, OpenCode 등)로 이동하면서, 에이전트가 요구하는 프로토콜 호환성이 엔진 선택의 실질적 기준이 되었습니다. OpenAI API(`/v1/chat/completions`, `/v1/responses`)와 Anthropic Messages API(`/v1/messages`)는 스트리밍 SSE 이벤트, Tool Calling 스키마, `<think>` 추론 블록, 프롬프트 캐시 지시자(`cache_control`) 처리 방식이 달라 중간 변환 프록시를 끼우면 도구 호출 손상과 캐시 무효화가 빈번합니다.

![비공식 변환 프록시 경유 방식과 엔진 네이티브 OpenAI 및 Anthropic 듀얼 API 호환 방식 비교](img/dual-api-native-vs-proxy.svg)

이 문제를 없애기 위해 `oMLX`, `vLLM`, `SGLang`, `llama-server`, `Ollama`, `Basalt` 등 최신 로컬 서빙 엔진들은 서버 내부에서 **OpenAI와 Anthropic Messages API를 동시에 네이티브 노출**해 에이전트별 도구 스키마와 시스템 프롬프트 접두사를 캐시 친화적으로 보존하는 방향으로 수렴하고 있습니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>듀얼 API 호환 (OpenAI + Anthropic)</strong>: 단일 로컬 추론 서버가 OpenAI 규격 엔드포인트와 Anthropic Messages API 엔드포인트를 변환 프록시 없이 모두 네이티브 지원하는 구조</li>
  <li><strong>SSE (Server-Sent Events)</strong>: 서버가 생성된 토큰 청크와 도구 호출 이벤트를 HTTP 스트림으로 클라이언트에 실시간 전송하는 단방향 스트리밍 규격</li>
</ul>
</details>

---

## 6. 정리 및 다음 편 연결

3기와 4기 엔진은 범용 엔진이 채우기 어려운 하드웨어 고유의 물리적 제약을 정면으로 겨냥해 분화했습니다.

| 단계 · 축 | 대표 엔진 | 전제 하드웨어 제약 | 핵심 해법 |
|---|---|---|---|
| **3기 가교 (Apple)** | `MLX` (`mlx-lm`) | 기존 프레임워크의 통합 메모리 복사 오버헤드 | Zero-copy 통합 메모리 배열 · Lazy Evaluation · MLX 양자화 |
| **3기 가교 (이종)** | `KTransformers` | 단일 VRAM을 초과하는 대형 MoE | Attention은 GPU, Cold MoE 전문가는 CPU(AVX-512/AMX) 분담 |
| **4기 Apple Silicon** | `oMLX` | 긴 프리필 지연 · 다세션 KV와 OS 메모리 경합 | Unified Memory ↔ NVMe SSD KV 티어링 · 연속 배칭 · MTP·DFlash |
| **4기 Blackwell** | `Basalt` (구 `Strata`) | 고정 VRAM 한계 · 구세대 호환 오버헤드 | Blackwell 전용 네이티브 `NVFP4`/`.basalt` · 3단계 가중치 티어링 · MTP |

이제 1기부터 4기까지 대표 엔진 6종(`llama.cpp`, `Ollama`, `vLLM`, `SGLang`, `MLX/oMLX`, `Basalt`)의 계보와 원리가 모두 모였습니다.

마지막 [4편: 대표 엔진 비교와 선택 기준](engines-4-selection-guide.md)에서는 6종 엔진을 한눈에 비교하고, 내 하드웨어·워크로드에 맞는 선택 흐름도, 엔진 교체가 쉬운 TypeScript 클라이언트 구성, 그리고 실무 실패 패턴 진단표를 정리합니다.
