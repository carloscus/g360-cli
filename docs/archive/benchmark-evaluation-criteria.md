# Benchmark Evaluation Criteria — Phase 1

## Purpose

Defines the evaluation criteria for Phase 1 benchmark results. All criteria are **offline-capable only**; no API calls, no model execution, no quota consumption.

## Evaluation Criteria

| Criterion | Weight | Measurement | Method | Phase 1 Applicability |
|-----------|--------|-------------|--------|----------------------|
| **Format Compliance** | 30% | Percentage of 21 configured models matching `MODEL_RE = /^[^/]+\/[^/]+(#.+)?$/` | Property-based test with fast-check (200 runs) | ✅ All 21/21 verified |
| **Config Completeness** | 25% | Number of roles populated / total roles (9) | Inspect `model-fallbacks.json` | ✅ 9/9 roles populated |
| **Variant Distribution** | 20% | Count of each variant (#none, #low, #high, #max, #medium, #xhigh) across 21 entries | Count variant suffixes in fallbacks | ✅ Documented: #none(7), #low(5), #high(3), #max(3), #medium(1), #xhigh(2) |
| **Provider Diversity** | 15% | Count of unique configured provider prefixes | Split model strings on `/`; count unique first segments | ✅ 3 ecosystems: opencode-go/nvidia/agnes |
| **Unverified Model Handling** | 10% | Count of catalog models excluded/flagged as UNVERIFIED | Compare catalog list vs `model-fallbacks.json` | ✅ 3 of 3 catalog models marked UNVERIFIED |

## Scoring

| Score Range | Classification |
|-------------|----------------|
| 80–100% | **Green** — All offline-capable criteria met; configuration valid |
| 60–79%  | **Yellow** — Minor configuration issues; review warranted |
| < 60%   | **Red** — Significant configuration problems; requires attention |

**Offline Configuration Baseline**: Expected Green (100% on all offline-capable criteria only; does not constitute a model benchmark score).

**Note**: Passing offline configuration checks does not establish model quality, provider availability, actual provider diversity, endpoint compatibility, or runtime fallback behavior. No points are awarded for provider diversity or routing potential unless supported by authoritative evidence.

## Pass/Fail Thresholds

| Threshold | Criterion | Pass Condition |
|-----------|-----------|----------------|
| ≥ 80% | Format Compliance | All 21 configured models match MODEL_RE |
| ≥ 80% | Config Completeness | All 9 roles populated |
| ≥ 80% | Variant Distribution | Documented distribution matches observed |
| ≥ 80% | Provider Diversity | 3+ unique configured providers |
| ≥ 80% | Unverified Model Handling | 100% of catalog models flagged UNVERIFIED |

**Overall**: Score ≥ 80% → Phase 1 Green; score < 80% → Yellow/Red.

## Evaluation Methodology

### Step 1: Format Validation
- Run `properties.test.js` with fast-check (200 runs)
- Capture pass count for MODEL_RE matching
- Report: pass% / 200

### Step 2: Configuration Inspection
- Load `model-fallbacks.json`
- Count total entries: expect 21
- Count entries per role: expect distribution (3×3 + 6×2 = 21)
- Count unique provider prefixes: expect 4 (opencode, opencode-go, nvidia, agnes)
- Report: counts and compliance

### Step 3: Variant Distribution Analysis
- For each of 21 entries, extract variant suffix (#none, #low, #high, #max, #medium, #xhigh)
- Tabulate counts per variant
- Compare against expected distribution
- Report: variant counts table

### Step 4: Provider Identification
- For each model string `provider/model#variant`, extract provider prefix
- Count unique providers per ecosystem
- Report: ecosystem breakdown

### Step 5: Unverified Model Flagging
- Compare catalog model list against `model-fallbacks.json`
- Flag any catalog models NOT in fallbacks as UNVERIFIED
- Report: count and list of UNVERIFIED models

## Scoring Formula

```
Score = (format_compliance_pct × 0.30) +
        (config_completeness_pct × 0.25) +
        (variant_distribution_pct × 0.20) +
        (provider_diversity_pct × 0.15) +
        (unverified_handling_pct × 0.10)
```

Where each `*_pct` is the percentage score for that criterion (0–100).

**Maximum possible Phase 1 score**: 100% (all offline-capable criteria Green; does not include provider diversity or routing potential beyond documented configuration).

**Expected Phase 1 baseline**: 100% Offline Configuration Baseline (Green, based on offline-capable criteria only; does not constitute a model benchmark score).

## Constraints (Phase 1)

- ✅ Do not modify `model-fallbacks.json`
- ✅ Do not modify `model-resolver.js`
- ✅ Do not make external API calls
- ✅ Do not consume model quotas
- ✅ Do not treat catalog `$0.00` as proven free pricing
- ✅ Distinguish configured provider from actual inference provider
- ✅ Do not invent provider prefixes for unverified models
- ✅ Keep all evaluation offline-capable only

## Evidencia intra-repo citada (L4-5)

Las afirmaciones factuales sobre el estado actual del repositorio se verifican contra:

- `src/assets/config/model-fallbacks.json` (version 2): 9 roles (orchestrator, architect, reviewer, security-auditor, data-specialist, qa-specialist, adversary, proposer, evaluator), 21 entradas totales de modelos.
- `src/lib/model-resolver.js`: no integra OpenRouter; OpenRouter routing no aplica.
- Los conteos de variante (#none=7, #low=5, #high=3, #max=3, #medium=1, #xhigh=2; suma 21) se verifican contra `src/assets/config/model-fallbacks.json` (path + valor observado) y no son predicción.

## Output

This document defines the Phase 1 evaluation criteria framework. Expected result: Green score (100%) based on offline-capable criteria only. Actual benchmark execution deferred until provider verification is available.
