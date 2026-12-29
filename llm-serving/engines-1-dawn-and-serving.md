---
title: "로컬 LLM 추론 엔진 정리 (1): 초기 로컬 실행과 다중 서빙 — llama.cpp·Ollama·vLLM·SGLang"
description: 로컬 LLM 추론 스택 4계층 구조와 물리적 제약(Prefill·Decode·메모리 계층·FlashAttention)에서 출발해 1기(llama.cpp·Ollama)와 2기(vLLM·SGLang) 추론 엔진의 설계 원리를 정리합니다.
updated: "2026-12-29 12:34"
tags:
  - LLM 서빙
  - 추론 엔진
related:
  - llm-serving/performance-evaluation.html
series_order: 1
---

# 로컬 LLM 추론 엔진 정리 (1): 초기 로컬 실행과 다중 서빙 — llama.cpp·Ollama·vLLM·SGLang

## 목차
{: .no_toc }

* 목차
{:toc}

---

## 1. 로컬 LLM 엔진의 전체 지도

로컬 환경에서 오픈 웨이트 LLM을 실행하려다 보면 `GGUF`, `llama.cpp`, `Ollama`, `vLLM`, `SGLang`, `MLX`, `oMLX`, `Basalt` 같은 이름이 한꺼번에 등장합니다. 이 도구들은 서로 같은 층위에서 경쟁하는 제품이 아니라, **포맷 → 추론 런타임 → 서빙 엔진·런처 → 클라이언트**라는 4계층 스택의 각기 다른 역할을 맡거나 여러 층을 묶어 제공합니다.

![로컬 LLM 추론 스택 4계층 구조와 2023~2026 추론 엔진 발전 타임라인](img/engine-layers-and-timeline.svg)

### 1.1 추론 스택 4계층 구조

1. **모델 · 양자화 포맷**: 학습된 가중치와 메타데이터를 디스크에 저장하는 규격입니다. 범용 원본 배포에 쓰이는 `Safetensors`, CPU·GPU·맥 호환 단일 파일 규격인 `GGUF`, Apple Silicon 전용 `MLX` 포맷, Blackwell 네이티브 `NVFP4`/`.basalt` 포맷이 여기에 속합니다.
2. **추론 런타임 · 커널**: 포맷을 메모리에 올리고 실제 행렬 연산과 어텐션 커널을 실행하는 계층입니다. `llama.cpp`(`ggml`), `MLX`, CUDA/Metal 커널, `FlashAttention` 구현이 담당합니다.
3. **서빙 엔진 · 런처**: 모델 로딩·언로딩, 다중 요청 스케줄링(배칭), KV 캐시 관리, HTTP API 노출을 담당합니다. `Ollama`, `vLLM`, `SGLang`, `oMLX`, `Basalt`가 대표적입니다.
4. **클라이언트 · 에이전트**: IDE 플러그인, CLI 코딩 에이전트, 사내 웹앱이 OpenAI 또는 Anthropic 호환 API로 서빙 엔진을 호출합니다.

### 1.2 2023~2026 추론 엔진 4기 발전 흐름

로컬 LLM 추론 엔진의 역사는 하드웨어와 워크로드의 병목이 이동함에 따라 네 단계로 분화해 왔습니다.

- **1기 (2023) — 초기 로컬 실행**: `llama.cpp`와 `Ollama`가 대형 서버 GPU 없이 노트북과 데스크톱에서 모델을 실행할 수 있는 기반을 열었습니다.
- **2기 (2023~2024) — 다중 서빙 · KV 최적화**: `vLLM`과 `SGLang`이 연속 배칭과 KV 캐시 페이징·접두사 트리 공유를 도입해 다수 사용자의 동시 요청 처리 효율을 끌어올렸습니다.
- **3기 가교 (2024~2025) — 메모리 벽을 넘는 첫 시도**: Apple `MLX`와 `KTransformers`가 통합 메모리 네이티브 연산과 CPU-GPU MoE 오프로딩으로 단일 VRAM 용량 한계를 완화하는 방향을 제시했습니다.
- **4기 (2025~2026) — 하드웨어 특화 · 메모리 티어링**: 장문 코딩 에이전트와 초대형 MoE 시대에 맞춰 `oMLX`(Apple Silicon NVMe KV 티어링)와 `Basalt`(NVIDIA Blackwell `NVFP4`·가중치 티어링)처럼 특정 하드웨어의 물리 특성에 맞춘 전용 엔진으로 분화했습니다.

이 1편에서는 먼저 모든 엔진 설계의 전제가 되는 **추론의 물리적 제약**을 짚은 뒤, 1기와 2기 대표 엔진 4종(`llama.cpp`, `Ollama`, `vLLM`, `SGLang`)이 어떤 제약을 어떤 구조로 풀었는지 살펴봅니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>추론 런타임 (Inference Runtime)</strong>: 모델 가중치를 메모리에 적재하고 행렬 곱·어텐션 같은 저수준 연산 커널을 실행하는 엔진 계층</li>
  <li><strong>서빙 엔진 (Serving Engine)</strong>: 런타임 위에서 다중 요청 스케줄링, KV 캐시 할당, API 서버 기능을 묶어 제공하는 시스템</li>
  <li><strong>Safetensors / GGUF</strong>: Safetensors는 프레임워크 표준 가중치 저장 포맷이며, GGUF는 양자화 가중치와 토크나이저·메타데이터를 단일 파일로 묶은 <code>llama.cpp</code> 계열 포맷</li>
</ul>
</details>

---

## 2. 추론의 물리적 제약

추론 엔진의 기능 목록을 외우기보다, **하드웨어가 어디서 막히는가**를 먼저 이해하면 각 엔진의 설계 의도가 자연스럽게 연결됩니다.

### 2.1 Prefill과 Decode의 성격 차이 (요약)

LLM 추론은 물리적 병목이 서로 다른 두 단계로 나뉩니다.

- **프리필 (Prefill, `pp`)**: 입력 프롬프트 전체를 한 번에 행렬 연산으로 처리해 KV 캐시를 생성합니다. GPU/NPU **연산력(FLOPS)**이 주된 병목이며 첫 토큰 대기 시간(TTFT)을 좌우합니다.
- **디코드 (Decode, `tg`)**: 출력 토큰을 한 개씩 순차 생성합니다. 토큰 1개를 만들 때마다 모델 활성 가중치 전체와 누적 KV 캐시를 메모리에서 읽어야 하므로 **메모리 대역폭(GB/s)**이 주된 병목입니다.

> TTFT·`pp`/`tg` 지표 해석, 컨텍스트×동시성에 따른 VRAM·통합 메모리 예산 계산, Thinking 모델의 체감 지연 함정은 [로컬 LLM 서빙 성능 평가](performance-evaluation.md)에 상세히 정리되어 있습니다.

### 2.2 메모리 계층 절벽

추론 엔진이 데이터를 어느 메모리에 올려두는지에 따라 접근 속도와 용량이 극단적으로 달라집니다.

| 메모리 계층 | 대표 용량 | 대표 대역폭 | 추론 시 역할과 제약 |
|---|---|---|---|
| **On-chip SRAM** (GPU 레지스터·공유 메모리) | 수십 MB | 수십 TB/s | 연산기 바로 옆 초고속 작업 공간. 용량이 매우 작아 타일 단위 연산만 가능 |
| **VRAM (HBM/GDDR) · Unified Memory** | 16 GB ~ 512 GB | 200 GB/s ~ 3+ TB/s | 모델 가중치와 활성 KV 캐시의 기본 상주 공간. 디코드 속도의 이론 상한을 결정 |
| **Host RAM (PCIe 경유)** | 64 GB ~ 1 TB+ | PCIe Gen4/5 약 30 ~ 64 GB/s | VRAM 대비 대역폭이 한 자릿수 이상 낮아 무분별한 레이어 오프로딩 시 속도 급락 |
| **NVMe SSD** | 1 TB ~ 수십 TB | 약 3 ~ 14 GB/s | 가장 느리지만 대용량. 사전 프리페치나 유휴 KV 보존 같은 티어링 전략 없이는 실시간 추론 불가 |

엔진 진화의 핵심은 결국 **"빠른 계층(SRAM·VRAM)에 무엇을 남기고, 느린 계층(RAM·SSD)으로의 왕복 횟수와 바이트 수를 어떻게 줄일 것인가"**로 귀결됩니다.

### 2.3 FlashAttention: HBM↔SRAM 타일링

표준 Self-Attention은 시퀀스 길이 `N`에 대해 `N × N` 어텐션 스코어 행렬을 HBM에 반복 기록·재읽기해 메모리 I/O가 `O(N²)`로 폭증합니다. **FlashAttention**은 Q·K·V를 SRAM에 맞는 타일로 쪼개고 **온라인 소프트맥스(Online Softmax)**로 블록별 최댓값·정규화 합을 점진 보정해, `N × N` 중간 행렬을 HBM에 한 번도 쓰지 않고 최종 출력만 1회 기록합니다.

![표준 Self-Attention의 HBM N×N 왕복 병목과 FlashAttention의 SRAM 타일링·온라인 소프트맥스 비교](img/flash-attention-tiling.svg)

결과값은 표준 어텐션과 수학적으로 동일하면서 메모리 사용량을 `O(N)`으로 줄여, 현재는 `llama.cpp`, `vLLM`, `SGLang`, `MLX` 등 거의 모든 엔진의 기본 어텐션 커널로 자리 잡았습니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>SRAM / HBM</strong>: SRAM은 GPU 연산 코어 내부의 소용량·초고속 메모리, HBM(또는 GDDR)은 GPU 패키지에 붙은 대용량 주 메모리(VRAM)</li>
  <li><strong>타일링 (Tiling)</strong>: 큰 행렬을 SRAM 크기에 맞는 작은 블록으로 쪼개어 고속 캐시 내부에서 연산을 마치는 메모리 최적화 기법</li>
  <li><strong>온라인 소프트맥스 (Online Softmax)</strong>: 전체 행 데이터를 한 번에 보지 않고 블록 단위로 순회하면서도 정확한 Softmax 정규화 값을 누적 계산하는 기법</li>
</ul>
</details>

---

## 3. 1기 — 노트북 로컬 실행의 개막

2023년 초 오픈 웨이트 모델이 공개되었을 때 기존 PyTorch + FP16 환경은 대형 서버 GPU와 복잡한 CUDA 의존성을 전제로 했습니다. FP16 기준 7B 모델은 약 14GB, 70B 모델은 약 140GB가 필요해 개인 노트북·데스크톱의 메모리 용량과 대역폭을 모두 초과했습니다. **`llama.cpp`**와 **`Ollama`**는 이 장벽을 각각 **런타임**과 **패키징 런처** 층위에서 풀었습니다.

| 비교 항목 | `llama.cpp` (`llama-server`) | `Ollama` |
|---|---|---|
| **역할 · 계층** | 순수 C/C++(`ggml`) 단일 바이너리 추론 런타임 + 내장 HTTP 서버 | `llama.cpp`(및 확장 백엔드)를 감싼 Docker형 모델 런처 · 레지스트리 |
| **포맷 · 로딩** | `GGUF` 단일 파일 + `mmap` 고속 적재 · 4~8bit 블록 양자화(`Q4_K_M`, `UD`/`IQ`) | `ollama pull/run` 자동 다운로드 · `Modelfile` 선언형 템플릿 관리 |
| **메모리 · 오프로딩** | VRAM 초과 시 앞쪽 레이어·MoE 전문가를 CPU RAM으로 부분 오프로딩 | 요청 시 자동 적재, 유휴 시간(`keep_alive`) 경과 시 자동 언로딩 |
| **제어 범위** | 컨텍스트 길이, KV 양자화(`q8_0`), 슬롯 수, 스레드 등 세밀한 CLI 제어 | 설치·모델 전환 UX 단순화 (기본 설정이 개인용 보수값 중심) |
| **적합 용도 · 한계** | CPU·구세대 GPU·이종 OS 범용 표준. 다만 고동시성 다중 서빙 효율은 2기 엔진 대비 낮음 | 빠른 로컬 실험·개인 보조에 최적. 팀 공용 고동시성 서버에는 부적합 |

> `GGUF` 4-bit 양자화는 가중치 메모리 점유와 디코드 시 읽기 바이트를 FP16 대비 약 1/4로 줄입니다(양자화 포맷별 품질·속도 차이는 [로컬 LLM 서빙 성능 평가](performance-evaluation.md) 참고).

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>mmap (Memory-Mapped File)</strong>: 디스크의 모델 파일을 가상 메모리 주소 공간에 직접 매핑해 불필요한 메모리 복사를 줄이고 로딩 속도를 높이는 OS 기법</li>
  <li><strong>레이어 오프로딩 (Layer Offloading)</strong>: VRAM에 다 들어가지 않는 모델의 일부 트랜스포머 레이어를 CPU RAM으로 나눠 실행하는 방식</li>
  <li><strong>Modelfile</strong>: <code>Ollama</code>에서 기본 모델, 채팅 템플릿, 시스템 프롬프트, 컨텍스트 길이 등을 선언적으로 정의하는 설정 파일</li>
</ul>
</details>

---

## 4. 2기 — 다중 서빙과 KV 캐시 최적화

로컬 모델이 개인 노트북을 넘어 사내 공용 GPU 서버와 API 백엔드로 쓰이기 시작하면서 병목의 성격이 바뀌었습니다. 이제는 "한 사람 화면에서 돌아가는가"보다 **"동일한 GPU에서 얼마나 많은 동시 요청을 낮은 지연으로 처리할 수 있는가"**가 핵심이 되었습니다.

- **하드웨어·메모리 제약**:
  1. **정적 배칭(Static Batching)의 유휴 낭비**: 요청 4개를 묶어 처리할 때 짧은 요청이 먼저 끝나도 가장 긴 요청이 끝날 때까지 GPU 슬롯이 비어 놀게 됩니다.
  2. **연속 KV 할당의 단편화**: 각 요청이 최종적으로 몇 토큰을 생성할지 미리 알 수 없으므로 최대 길이(`max_tokens`)만큼 연속된 VRAM을 사전 예약해야 했습니다. 그 결과 예약해 두고 쓰지 않는 내부 단편화와 조각난 빈 공간(외부 단편화)이 겹쳐 실제 VRAM 활용률이 20~40%에 그쳤습니다.
  3. **공통 접두사 중복 계산**: 멀티턴 대화나 에이전트에서는 매 호출마다 같은 시스템 프롬프트와 도구 정의가 반복되는데, 요청이 끝날 때마다 KV 캐시를 버리면 매번 처음부터 다시 프리필해야 했습니다.

![KV 캐시 관리 3단계 진화: 연속 할당에서 PagedAttention과 RadixAttention으로](img/kv-cache-evolution.svg)

![Static Batching의 GPU 유휴 공백과 Continuous Batching 및 Chunked Prefill의 인터리빙 스케줄링 비교](img/continuous-batching-chunked-prefill.svg)

### 4.1 vLLM — Continuous Batching · PagedAttention · Chunked Prefill

- **설계 의도**: 운영체제의 가상 메모리 페이징 개념을 LLM의 KV 캐시에 적용해 메모리 단편화를 없애고, 반복 단위 동적 스케줄링으로 GPU 처리량을 극대화합니다.
- **동작 원리**:
  - **PagedAttention**: 각 요청의 KV 캐시를 고정 크기 블록(예: 16~32토큰)으로 나누어 필요할 때마다 동적으로 할당합니다. 논리적으로는 연속된 시퀀스지만 물리 VRAM에는 비연속 블록으로 흩어져 저장되고, 블록 테이블이 이를 매핑합니다. 이로써 메모리 낭비를 4% 미만으로 줄이고 같은 VRAM에 훨씬 많은 동시 요청을 수용합니다.
  - **Continuous Batching (연속 배칭)**: 전체 요청 완료를 기다리지 않고 **토큰 1개 생성 스텝(Iteration) 단위**로 스케줄링합니다. 배치 안에서 종료 토큰(EOS)에 도달한 요청은 즉시 빼고, 대기 큐의 새 요청을 바로 투입합니다.
  - **Chunked Prefill**: 긴 입력(예: 32K)이 들어왔을 때 이를 한 번에 프리필하면 그 시간 동안 진행 중이던 다른 사용자의 디코드가 전부 멈춥니다. Chunked Prefill은 긴 프리필을 작은 청크(예: 512~2,048토큰)로 쪼개 디코드 배치와 함께 섞어 실행함으로써, 평균 처리량과 개별 토큰 간격(ITL) 안정성을 동시에 확보합니다.
- **대표 엔진 역할**: `vLLM`은 NVIDIA·AMD 서버 GPU 기반 다중 서빙의 사실상 표준으로 자리 잡았으며, 텐서 병렬(`TP`), 데이터 병렬(`DP`), FP8/AWQ/NVFP4 양자화, Automatic Prefix Caching까지 폭넓은 모델 생태계를 가장 빠르게 지원합니다.

### 4.2 SGLang — RadixAttention · 제약 디코딩

- **설계 의도**: 단순 질의응답을 넘어 **멀티턴 대화, 에이전트 분기, 반복 호출, JSON 구조화 출력**이 주를 이루는 복합 LLM 프로그램에서 접두사 재사용과 출력 제약을 엔진 핵심 구조에 통합합니다.
- **동작 원리**:
  - **RadixAttention**: `vLLM`의 페이징 위에서 한 걸음 더 나아가, KV 캐시 블록을 토큰 시퀀스 기반의 **Radix Tree(기수 트리)**로 관리합니다. 요청이 종료되어도 계산된 KV 캐시를 즉시 해제하지 않고 트리에 남겨 두었다가, 새 요청의 앞부분이 기존 경로와 일치하면 프리필을 건너뛰고 즉시 재사용합니다. VRAM이 부족해질 때만 LRU(Least Recently Used) 정책으로 오래 안 쓴 리프 노드부터 퇴거합니다.
  - **제약 디코딩 (Constrained Decoding)**: JSON 스키마나 정규표현식 같은 구조화 출력 규칙을 유한 상태 기계(FSM)로 컴파일해 각 디코드 스텝에서 문법에 맞지 않는 토큰 후보를 차단합니다. 또한 `{"name": "`처럼 규칙상 선택지가 하나뿐인 고정 구문 구간은 모델 호출을 생략하고 여러 토큰을 한 번에 채워(Compressed FSM) 구조화 출력 속도를 높입니다.
- **대표 엔진 역할**: `SGLang`은 시스템 프롬프트와 도구 스키마가 길게 반복되는 에이전트 워크로드와 JSON·Tool Calling 비중이 높은 API 서버에서 높은 Warm TTFT 단축 효과와 낮은 스케줄링 오버헤드를 보입니다.

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>PagedAttention</strong>: KV 캐시를 고정 크기 블록 단위로 나누어 비연속 물리 VRAM에 매핑함으로써 메모리 단편화를 줄이는 기법</li>
  <li><strong>Chunked Prefill</strong>: 긴 프롬프트의 프리필을 여러 청크로 나누어 디코드 스텝과 섞어 처리해 동시 요청 간 지연 간섭을 줄이는 스케줄링 기법</li>
  <li><strong>RadixAttention</strong>: 완료된 요청의 KV 캐시를 Radix Tree에 유지하고 LRU로 관리해 공통 접두사의 중복 프리필을 피하는 캐시 공유 구조</li>
  <li><strong>제약 디코딩 (Constrained Decoding)</strong>: JSON 스키마·문법 규칙을 FSM으로 변환해 허용된 토큰만 샘플링하도록 강제하는 생성 방식</li>
</ul>
</details>

---

## 5. 정리 및 다음 편 연결

1기와 2기 엔진은 각자 뚜렷한 물리적 병목을 해결하며 로컬 LLM 서빙의 기본 토대를 세웠습니다.

| 세대 | 해결하려던 제약 | 핵심 해법 | 대표 엔진 |
|---|---|---|---|
| **공통 기반** | 어텐션 `O(N²)` HBM I/O 병목 | SRAM 타일링 · 온라인 소프트맥스 (`FlashAttention`) | 전 엔진 공통 |
| **1기 (초기 로컬 실행)** | 소비자용 장비의 VRAM·의존성 장벽 | C/C++ 단일 바이너리 · `GGUF` 4-bit 양자화 · 간편 패키징 | `llama.cpp`, `Ollama` |
| **2기 (다중 서빙)** | 동시 요청 시 GPU 유휴 · KV 단편화 · 중복 프리필 | Continuous Batching · PagedAttention · Chunked Prefill · RadixAttention | `vLLM`, `SGLang` |

하지만 2024년 이후 오픈 모델이 **수백 B급 대형 MoE**로 커지고, 사용 패턴이 **수십~수백 K 컨텍스트의 코딩 에이전트**로 이동하면서 2기 최적화만으로는 넘기 어려운 세 가지 새로운 병목(KV 용량 증가, VRAM을 초과하는 가중치, 디코드 대역폭 한계)이 전면화되었습니다.

다음 [2편: 추론 병목과 핵심 기법 — MoE·MTP·Engram·DFlash](engines-2-core-techniques.md)에서는 이 세 가지 병목을 완화하기 위해 등장한 모델·추론 기법들의 원리를 정리합니다.
