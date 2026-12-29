---
title: "로컬 LLM 추론 엔진 정리 (4): 대표 엔진 비교와 선택 기준"
description: 대표 로컬 LLM 추론 엔진 6종(llama.cpp·Ollama·vLLM·SGLang·MLX/oMLX·Basalt)을 종합 비교하고, 하드웨어·병목별 선택 흐름도, 엔진 교체 가능한 TypeScript 클라이언트 구조, 실무 실패 패턴 진단표를 정리합니다.
updated: "2026-12-29 12:17"
tags:
  - LLM 서빙
  - 추론 엔진
series_order: 4
---

# 로컬 LLM 추론 엔진 정리 (4): 대표 엔진 비교와 선택 기준

## 목차
{: .no_toc }

* 목차
{:toc}

> **로컬 LLM 추론 엔진 정리 시리즈**
> [1편: 초기 로컬 실행과 다중 서빙](engines-1-dawn-and-serving.md) · [2편: 추론 병목과 핵심 기법](engines-2-core-techniques.md) · [3편: 하드웨어 특화 엔진과 메모리 티어링](engines-3-hardware-specialized.md) · **4편: 대표 엔진 비교와 선택 기준** (현재 글)
> 선택한 엔진을 실제 장비에서 검증하는 지표와 절차는 [로컬 LLM 서빙 성능 평가](performance-evaluation.md)로 이어집니다.

---

## 1. 대표 엔진 6종 종합 비교표

1~3편에서 다룬 로컬 LLM 추론 생태계의 주역 6종(`llama.cpp`, `Ollama`, `vLLM`, `SGLang`, `MLX/oMLX`, `Basalt`)은 서로 대체 관계라기보다 **주 대상 하드웨어와 해결하는 물리적 병목**이 뚜렷하게 다릅니다.

| 엔진 | 주 대상 하드웨어 | 핵심 포맷 · 양자화 | 메모리 · KV 전략 | 다중 서빙 · 배칭 | 주요 가속 · 특화 기능 | API 호환 | 가장 적합한 시나리오 |
|---|---|---|---|---|---|---|---|
| **`llama.cpp`** (`llama-server`) | CPU · 구세대/최신 GPU · Apple Silicon (범용) | `GGUF` (`Q4_K_M`, 동적 혼합 `UD`/`IQ`) | `mmap` 로딩 · 부분 레이어/MoE 오프로딩 · Q8 KV | 병렬 슬롯 지원 (중·저동시성) | 광범위한 모델 즉시 지원 · 세밀한 CLI 제어 | OpenAI · Anthropic | 이종 OS·구세대 GPU·CPU 혼합 환경, 세밀한 로컬 튜닝 |
| **`Ollama`** | 개인 PC · 노트북 · Mac (범용) | `GGUF` 기반 자체 레지스트리 (`Modelfile`) | 요청 시 자동 적재 · `keep_alive` 자동 언로딩 | 기본 단일~소수 요청 중심 | 설치·모델 전환 UX 단순화 | OpenAI · Anthropic · 자체 API | 빠른 로컬 설치·실험, 개인 개발자 보조 도구 |
| **`vLLM`** | NVIDIA · AMD 서버 GPU (멀티 GPU) | `Safetensors` · `FP8` · `AWQ` · `NVFP4`/`MXFP4` | `PagedAttention` · Automatic Prefix Caching · `FP8` KV | **Continuous Batching** · `Chunked Prefill` · `TP`/`DP` | 넓은 모델 생태계 · `MTP`·추측 디코딩 지원 | OpenAI · Anthropic | 사내 공용 다중 서빙 API 서버, 멀티 GPU 운영 |
| **`SGLang`** | NVIDIA · AMD 서버 GPU (멀티 GPU) | `Safetensors` · `FP8` · `AWQ` · `NVFP4`/`MXFP4` | **`RadixAttention`** (접두사 트리 · LRU 유지) | **Continuous Batching** · 낮은 스케줄러 오버헤드 · `TP`/`DP` | FSM 기반 고속 제약 디코딩 · `MTP`/`DFlash` 지원 | OpenAI · Anthropic | 긴 공통 접두사 에이전트 서버, JSON·Tool Calling 집중 |
| **`MLX` / `oMLX`** | **Apple Silicon** (Unified Memory) | `MLX` 4-bit/8-bit 그룹 양자화 | Unified Memory 상주 + **`oMLX` NVMe SSD KV 티어링** | `mlx-lm`(단독) / **`oMLX`(Continuous Batching)** | Metal 네이티브 · `MTP`·Splash/`DFlash` 연계 | OpenAI · Anthropic (`oMLX`) | Mac 기반 장문 코딩 에이전트, 다세션 상시 로컬 서버 |
| **`Basalt`** (구 `Strata`) | **NVIDIA Blackwell 전용** (RTX 50 · PRO 6000 · Spark) | 전용 **`.basalt`** (네이티브 **`NVFP4`**) | **VRAM ↔ RAM ↔ SSD 3단계 가중치 티어링** (MoE·Engram) | 단일~소규모 워크스테이션 중심 | 구세대 호환 포기 · 네이티브 `NVFP4` · Engram 프리페치 · `MTP` | OpenAI · Anthropic | 단일·소형 Blackwell에서 VRAM 초과 초대형 MoE·Engram 구동 |

### 엔진별 경계 조건 (피해야 할 조합)

- **`Ollama`를 팀 공용 고동시성 API 서버로 쓰는 경우**: 기본 설정이 개인 사용에 맞춰져 있어 요청이 겹치면 TTFT 큐 대기가 빠르게 늘어납니다. 팀 공용 GPU 서버라면 `vLLM`이나 `SGLang`이 맞습니다.
- **`vLLM`·`SGLang`을 Apple Silicon 맥에 억지로 올리는 경우**: CUDA 중심으로 설계된 엔진이므로 맥에서는 Metal 통합 메모리에 맞춘 `MLX`/`oMLX`나 `llama.cpp`가 효율적입니다.
- **`Basalt`를 RTX 30/40 등 구세대 NVIDIA GPU에 기대하는 경우**: `Basalt`는 Blackwell의 네이티브 `NVFP4` 하드웨어를 전제로 합니다. 구세대 GPU의 소용량 VRAM에서는 `llama.cpp`(GGUF)나 `vLLM`(`AWQ`/`FP8`)을 선택해야 합니다.

---

## 2. 하드웨어·병목별 선택 흐름도

엔진 선택은 유행하는 이름을 고르는 일이 아니라 **① 내 장비의 하드웨어 구조 → ② 현재 워크로드의 주된 병목(동시성 vs 장문 KV vs VRAM 초과 가중치)** 순서로 좁혀 가는 과정입니다.

![하드웨어 환경과 워크로드 병목에 따른 로컬 LLM 엔진 선택 흐름도](img/engine-selection-flowchart.svg)

### 2.1 Apple Silicon (MacBook Pro · Mac Studio)

- **단순 CLI 테스트·경량 자동화**: `mlx-lm` 또는 `Ollama`로 가볍게 시작합니다.
- **장문 코딩 에이전트 · 멀티 프로젝트 상시 운영**: **`oMLX`**가 가장 적합합니다. 통합 메모리에 모델 가중치를 유지하면서 유휴 세션의 Prefix KV 캐시를 내장 NVMe SSD로 티어링해 반복 프리필(TTFT)을 줄이고, Continuous Batching과 OpenAI + Anthropic 듀얼 API로 여러 IDE·CLI 에이전트를 동시에 연결할 수 있습니다.

### 2.2 NVIDIA Blackwell (RTX 50 · RTX PRO 6000 · DGX Spark)

- **단일·소형 장비에서 VRAM을 초과하는 초대형 MoE·Engram 모델 실행**: **`Basalt`**를 우선 검토합니다. 네이티브 `NVFP4`/`.basalt` 포맷과 VRAM↔RAM↔SSD 3단계 가중치 티어링, `MTP` 가속 조합으로 고정 VRAM 제약을 완화합니다.
- **모델이 VRAM 안에 들어가고 다수 팀원이 동시에 호출하는 경우**: 다중 서빙 스케줄러와 `TP`/`DP` 분산 기능이 성숙한 **`vLLM`** 또는 **`SGLang`**이 운영 안정성 면에서 유리합니다(RTX PRO 6000 2장 기준 `TP=2` vs `DP=2` 실전 계산은 [로컬 LLM 서빙 성능 평가](performance-evaluation.md) 참고).

### 2.3 구세대 NVIDIA GPU (RTX 30/40) · CPU 전용 · 이종 OS

- **빠른 설치와 모델 교체 편의성 우선**: **`Ollama`**로 시작합니다.
- **컨텍스트 길이, KV 양자화(`q8_0`), GPU 오프로딩 레이어 수, MoE 전문가 배치를 직접 제어해야 하는 경우**: **`llama.cpp` (`llama-server`)**를 직접 운영하는 편이 설정 투명성과 성능 예측 면에서 낫습니다.

### 2.4 사내 다중 서빙 · 멀티 GPU 서버

- **다양한 오픈 모델 교체, 범용 운영 생태계 우선**: **`vLLM`**을 기본 표준으로 둡니다.
- **긴 시스템 프롬프트·도구 정의가 반복되는 에이전트 백엔드, JSON 구조화 출력 비중이 높은 경우**: `RadixAttention`과 고속 제약 디코딩에 강점이 있는 **`SGLang`**을 우선 비교합니다.

---

## 3. 엔진 교체 가능한 클라이언트 구성

추론 엔진은 하드웨어 교체나 모델 세대 전환에 따라 `Ollama → oMLX`, `llama-server → vLLM/SGLang`, `vLLM → Basalt`처럼 얼마든지 바뀔 수 있습니다. 따라서 애플리케이션과 에이전트 코드는 특정 엔진 SDK에 결합하지 않고, **OpenAI 호환 HTTP API(또는 Anthropic Messages API)를 추상화한 경량 포트** 뒤에 엔진 설정만 교체하도록 두는 것이 안전합니다.

아래 TypeScript 예시는 `baseUrl`과 `model` 설정만 바꾸어 6종 엔진 모두에 동일하게 요청할 수 있는 최소 클라이언트 구성입니다.

```typescript
// 엔진 교체를 위해 엔드포인트·모델·timeout 정책을 외부 주입 설정으로 분리한다.
export interface LocalLlmEndpointConfig {
  readonly engineName: 'llama.cpp' | 'ollama' | 'vllm' | 'sglang' | 'omlx' | 'basalt';
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey?: string;
  readonly timeoutMs: number;
}

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface ChatCompletionResponse {
  readonly content: string;
  readonly promptTokens: number;
  readonly completionTokens: number;
}

// OpenAI 호환 API를 호출하는 엔진 중립 클라이언트를 생성한다.
export function createLocalLlmClient(config: LocalLlmEndpointConfig) {
  return {
    async complete(messages: readonly ChatMessage[]): Promise<ChatCompletionResponse> {
      // 모든 외부 HTTP 호출에 timeout 상한을 강제하기 위해 AbortController를 준비한다.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.timeoutMs);

      try {
        // 엔진과 무관한 OpenAI 호환 /v1/chat/completions 규격으로 요청을 전송한다.
        const response = await fetch(`${config.baseUrl.replace(/\/$/, '')}/v1/chat/completions`, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: config.model,
            messages,
            temperature: 0,
          }),
        });

        // 비정상 응답 시 본문 전체(잠재적 PII 포함) 대신 상태 코드와 엔진명만 에러로 노출한다.
        if (!response.ok) {
          throw new Error(`Local LLM request failed (${config.engineName}): HTTP ${response.status}`);
        }

        // 응답 JSON에서 텍스트와 토큰 사용량만 최소 추출해 상위 계층의 결합도를 낮춘다.
        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };

        return {
          content: data.choices?.[0]?.message?.content ?? '',
          promptTokens: data.usage?.prompt_tokens ?? 0,
          completionTokens: data.usage?.completion_tokens ?? 0,
        };
      } finally {
        // 정상·예외 어느 경로로 종료되든 타이머 핸들을 반드시 정리한다.
        clearTimeout(timer);
      }
    },
  };
}

// 동일한 호출 코드를 유지한 채 환경별 설정 객체만 교체해 추론 엔진을 전환한다.
const appleAgentConfig: LocalLlmEndpointConfig = {
  engineName: 'omlx',
  baseUrl: 'http://127.0.0.1:8000',
  model: 'qwen-coder-32b-4bit',
  timeoutMs: 60_000,
};

const blackwellWorkstationConfig: LocalLlmEndpointConfig = {
  engineName: 'basalt',
  baseUrl: 'http://127.0.0.1:8080',
  model: 'moe-engram-nvfp4.basalt',
  timeoutMs: 60_000,
};
```

### 엔진 교체 시 함께 점검할 3가지 실무 포인트

1. **Prefix Cache 친화적 프롬프트 순서 고정**: `vLLM`, `SGLang`, `oMLX` 어느 엔진을 쓰더라도 `system` 메시지와 도구 정의를 맨 앞에 고정하고, 현재 시각·요청 ID 같은 동적 값은 마지막 `user` 메시지 쪽에 두어야 캐시 적중률이 유지됩니다.
2. **Anthropic API 기반 에이전트 연결**: Claude Code처럼 Anthropic Messages API를 사용하는 도구는 중간 변환 프록시 대신 각 엔진의 네이티브 Anthropic 엔드포인트(`ANTHROPIC_BASE_URL`)로 직접 연결해야 스트리밍과 Tool Calling 오류가 줄어듭니다.
3. **타임아웃과 재시도 경계 분리**: 장문 Cold 프리필(32K~240K)에서는 첫 토큰 대기 시간이 수십 초 걸릴 수 있으므로, 연결 타임아웃(Connect Timeout)과 스트리밍 첫 토큰 타임아웃을 구분해 설정합니다.

---

## 4. 실무 실패 패턴 vs 대응 원칙 진단표

엔진을 도입한 뒤 현장에서 반복적으로 발생하는 문제와 원인, 대응 원칙을 정리했습니다.

| 실무 실패 패턴 | 나타나는 증상 | 근본 원인 | 대응 원칙 |
|---|---|---|---|
| **개인용 런처(`Ollama` 기본값)를 팀 공용 API로 운영** | 동시 사용자가 3~4명만 모여도 p95 TTFT 급증 · 타임아웃 | 고동시성 연속 배칭·PagedAttention 부재, 보수적 기본 슬롯 | 팀 공용 GPU 서버는 `vLLM`·`SGLang`으로 전환하고 `Chunked Prefill` 활성화 |
| **VRAM을 넘는 Dense 모델을 PCIe 오프로딩으로 강행** | 모델은 올라가지만 `tg`가 2~5 tok/s로 추락 | Dense 모델은 토큰당 전체 가중치를 PCIe로 매번 전송해야 함 | VRAM 안에 들어가는 크기·양자화로 낮추거나, MoE/Engram + 티어링(`Basalt`) 구조로 전환 |
| **Apple Silicon에서 장문 에이전트를 캐시 관리 없이 사용** | 세션 전환마다 100K+ 입력을 매번 재프리필, OS 버벅임 | KV 캐시가 메모리 압박으로 퇴거되거나 동적 접두사로 캐시 무효화 | `oMLX`의 NVMe SSD KV 티어링 활용, 물리 RAM 70~75% 상한 유지 및 접두사 고정 |
| **하드웨어 세대와 어긋난 포맷·엔진 선택** | 구세대 GPU에서 FP4 역양자화로 속도 저하, 또는 Blackwell에서 W4A16만 사용 | 하드웨어 네이티브 Tensor Core 지원 여부 미확인 | Blackwell은 `NVFP4`(`Basalt`·`vLLM`/`SGLang`), 비-Blackwell은 `FP8`·`AWQ`·`GGUF` 선택 |
| **Anthropic 에이전트 앞에 임시 OpenAI 변환 프록시 배치** | 도구 호출 인자 누락, 스트리밍 중단, Warm TTFT 미개선 | SSE·Tool 스키마·캐시 제어 필드 변환 불일치 | 엔진 내장 네이티브 OpenAI + Anthropic 듀얼 API 엔드포인트로 직접 연결 |
| **벤치마크 숫자만 보고 엔진 확정 후 실사용 투입** | JSON 파싱 실패·에이전트 무한 루프·대화 후반 OOM 발생 | 짧은 합성 벤치마크로만 판단하고 장문·동시성·품질 검증 누락 | 실제 컨텍스트(32K~240K)·동시성·골든 셋 품질·발열 테스트를 거쳐 확정 |

<details>
<summary>이 절의 주요 용어</summary>
<ul>
  <li><strong>합성 벤치마크 (Synthetic Benchmark)</strong>: 고정된 짧은 입력·출력 길이(예: <code>pp512/tg128</code>)로 장비와 엔진의 기초 상한만 측정하는 테스트</li>
  <li><strong>워크로드 리플레이 (Workload Replay)</strong>: 실제 에이전트나 서비스 로그의 프롬프트 길이 분포·접두사·동시성을 그대로 재현해 체감 성능을 검증하는 방식</li>
</ul>
</details>

---

## 5. 마무리 요약 및 성능 검증 연계

4편에 걸친 로컬 LLM 추론 엔진 정리를 세 가지 기준으로 요약하면 다음과 같습니다.

1. **물리적 제약을 먼저 본다**: 프리필은 연산력(`FLOPS`), 디코드는 메모리 대역폭(`GB/s`), 장문·다중 서빙은 KV 캐시 용량과 메모리 계층(SRAM ↔ VRAM/Unified Memory ↔ RAM ↔ SSD)이 한계를 결정합니다.
2. **기법의 역할을 구분한다**: `MLA`·KV 양자화·`Linear Attention` 하이브리드는 **KV 용량**을, `MoE`·`Engram`은 **가중치 용량과 프리페치 조건**을, `MTP`·`DFlash`·`FP8`/`FP4`는 **디코드 대역폭과 연산 정밀도**를 각각 겨냥합니다.
3. **하드웨어와 병목에 맞는 엔진을 고른다**: 범용·구세대·CPU는 `llama.cpp`/`Ollama`, 사내 멀티 GPU 다중 서빙은 `vLLM`/`SGLang`, Apple Silicon 장문 코딩 에이전트는 `MLX`/`oMLX`, NVIDIA Blackwell 초대형 MoE·Engram은 `Basalt`로 역할이 나뉩니다.

엔진 후보를 1~2개로 좁혔다면, 마지막 단계는 내 장비에서 실제 워크로드로 숫자와 품질을 검증하는 일입니다. 구체적인 TTFT·`pp`/`tg` 측정 절차, 32K~240K 컨텍스트별 메모리 예산 계산, 골든 셋 JSON·Tool Calling 품질 체크, 30분 발열 테스트 체크리스트는 [로컬 LLM 서빙 성능 평가](performance-evaluation.md)에서 이어서 확인할 수 있습니다.

---

> **시리즈 전체 목차**
> [1편: 초기 로컬 실행과 다중 서빙 — llama.cpp·Ollama·vLLM·SGLang](engines-1-dawn-and-serving.md)
> [2편: 추론 병목과 핵심 기법 — MoE·MTP·Engram·DFlash](engines-2-core-techniques.md)
> [3편: 하드웨어 특화 엔진과 메모리 티어링 — MLX·oMLX·Basalt](engines-3-hardware-specialized.md)
> **4편: 대표 엔진 비교와 선택 기준** (현재 글)
> 연관 문서: [로컬 LLM 서빙 성능 평가: TTFT·프리필·디코드·컨텍스트·동시성](performance-evaluation.md)
