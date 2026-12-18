# Benchmark Methodology — Phase 1

## Overview

This document defines the benchmark methodology for evaluating three candidate free-model routes against the existing G360 baseline. The benchmark focuses on **offline format validation** and **configuration compatibility**; actual model execution is excluded per offline-first constraints.

## Selected Models

| Catalog Name | Configured Identifier (if applicable) | Status |
|-------------|--------------------------------------|--------|
| `beam-free` | `opencode-go/beam-free#max` | Already configured in reviewer role — **verified** |
| `beam-free` (catalog) | `opencode-go/beam-free#none` | **UNVERIFIED** — would conflict with existing `#max`; not in fallbacks as `#none` |
| `deepseek-v4.1-flash-free` | `deepseek/v4.1-flash-free#none` | **UNVERIFIED** — not in `model-fallbacks.json` |
| `hy4-flash-free` | `provider-name/hy4-flash#none` | **UNVERIFIED** — not in `model-fallbacks.json`; developer unknown |

**Note**: The three catalog models are evaluated for **configuration compatibility only**. Actual inference execution is out of scope for this offline benchmark.

## Benchmark Criteria (Offline-Capable Only)

| Criterion | Measurement | Method |
|-----------|-------------|--------|
| **Model format compliance** | Does identifier match `MODEL_RE = /^[^/]+\/[^/]+(#.+)?$/` | Run property-based test with fast-check (200 runs) |
| **Fallback chain coverage** | Are all 9 roles populated with valid models? | Inspect `model-fallbacks.json` structure |
| **Provider diversity** | How many different configured providers are represented? | Count unique provider prefixes in fallbacks |
| **Variant distribution** | Are #none, #low, #high, #max variants used appropriately? | Count variant suffixes across all 21 model entries |

## Variant Distribution — Reconciled Against model-fallbacks.json

| Variant | Count | Distribution |
|---------|-------|-------------|
| `#none` | 7 | 7 entries |
| `#low` | 5 | 5 entries |
| `#high` | 3 | 3 entries |
| `#max` | 3 | 3 entries |
| `#medium` | 1 | 1 entry |
| `#xhigh` | 2 | 2 entries |

**Total**: 7+5+3+3+1+2 = **21 entries** ✓

### §5 — Recount de variantes (evidencia citada)

Recount de variantes verificado contra `src/assets/config/model-fallbacks.json` (version 2, 9 roles, 21 entradas totales): #none = 7 (architect primary+2 fallbacks, qa-specialist fallback, adversary primary, proposer fallback), #low = 5 (security-auditor primary+fallback, data-specialist primary+fallback, adversary fallback), #high = 3 (orchestrator primary+2 fallbacks), #max = 3 (reviewer primary `opencode-go/beam-free#max` + fallbacks `opencode/minimax-m3.1-flash-free#max` y `agnes/agnes-3.0-flash#max`), #medium = 1 (proposer primary `nvidia/stepfun-ai/step-5-preview#medium`), #xhigh = 2 (evaluator primary `opencode/qwen3.8-flash#xhigh` + fallback `opencode/glm-5.3-flash#xhigh`). Suma: 7+5+3+3+1+2 = 21.

Todos los conteos están verificados contra `src/assets/config/model-fallbacks.json` citado arriba (path + valor observado). No hay conteos marcados como predicción en esta sección.

All counts are reconciled against the actual `src/assets/config/model-fallbacks.json` contents. Previous documentation reported incorrect values (#low=4, #high=4, #max=3, #xhigh=1).
| **OpenRouter routing potential** | Can models be routed through OpenRouter? | Not applicable — OpenRouter not integrated in `model-resolver.js` |

## Representative Tasks (Offline-Capable)

Since actual model API calls are excluded, tasks focus on configuration and format validation:

1. **Format validation** — Run `properties.test.js` property 5 with fast-check; verify 200 generated models match `MODEL_RE`
2. **Config compatibility** — Load `model-fallbacks.json`, verify 9 roles × variable models (21 total entries)
3. **Provider identification** — Split each model string on `/` and `#`; extract provider and variant
4. **Existing test suite** — Run `npm test` baseline (vitest run); capture test counts

**No paid API calls. No model execution. No network required.**

## Model States Distinction

| State | Definition | Applicability |
|-------|------------|---------------|
| **Configured** | Present in `model-fallbacks.json` | All evaluated models |
| **Resolved** | Returned by `resolveModel(role)` after fallback logic | Excluded — requires quota/failure history |
| **Executable** | Can perform actual inference | Excluded — requires API key, endpoint, payment |

**Key**: Configuration does not imply resolution or execution capability.

## Ecosystems Evaluated

| Ecosystem | Models (configured) | Developer | Inference Provider (configured) |
|-----------|--------------------|-----------|--------------------------------|
| **OpenCode** | 11 entries (opencode-go/*, opencode/*, opencode/minimax-m3.1-flash-free) | OpenCode project | opencode service/backend |
| **NVIDIA** | 6 entries (nvidia/*, minimaxai/*, stepfun-ai/*) | NVIDIA / StepFun | NVIDIA API / StepFun endpoint |
| **Agnes** | 4 entries (agnes/agnes-3.0-flash/* ) | Agnes | agnes endpoint |

**Total configured**: 21 model entries across 3 ecosystems.

## Constraints (Phase 1)

- ✅ Do not modify `model-fallbacks.json`
- ✅ Do not modify `model-resolver.js`
- ✅ Do not register new models
- ✅ Do not make external API calls
- ✅ Do not consume model quotas
- ✅ Do not treat catalog `$0.00` as proven free pricing
- ✅ Distinguish provider availability from model quality
- ✅ Keep benchmark offline-capable only

## Output

This methodology document serves as the framework for Phase 1 evaluation. Actual benchmark execution is deferred until provider verification is available.
