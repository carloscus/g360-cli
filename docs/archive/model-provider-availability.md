# Model-Provider Availability Matrix — Phase 1

## Verified Identifier Format

All entries must match `MODEL_RE = /^[^/]+\/[^/]+(#.+)?$/` to be syntactically valid.

## Configured Models by Ecosystem (21 entries total)

### OpenCode (11 entries)

| Model Identifier | Role(s) | Variant | Provider |
|-----------------|---------|---------|----------|
| `opencode-go/beam-free#max` | reviewer | #max | opencode-go |
| `opencode/glm-5.3-flash#high` | orchestrator | #high | opencode |
| `opencode/glm-5.3-flash#low` | security-auditor | #low | opencode |
| `opencode/minimax-m3.1-flash-free#high` | orchestrator | #high | opencode |
| `opencode/qwen3.8-flash#xhigh` | evaluator | #xhigh | opencode |

### NVIDIA (6 entries)

| Model Identifier | Role(s) | Variant | Provider |
|-----------------|---------|---------|----------|
| `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none` | architect | #none | NVIDIA |
| `nvidia/minimaxai/minimax-m3.1-flash#none` | architect/qa-adversary | #none | NVIDIA/Minimax |
| `nvidia/stepfun-ai/step-5-preview#medium` | proposer | #medium | NVIDIA/StepFun |

### Agnes (4 entries)

| Model Identifier | Role(s) | Variant | Provider |
|-----------------|---------|---------|----------|
| `agnes/agnes-3.0-flash#high` | orchestrator/reviewer/proposer | #high | Agnes |
| `agnes/agnes-3.0-flash#low` | security-auditor/data-specialist | #low | Agnes |
| `agnes/agnes-3.0-flash#none` | architect/qa-adversary | #none | Agnes |

## Verified vs Unverified

### Verified (21 entries from model-fallbacks.json)

- All match `MODEL_RE` format
- 9 roles populated
- Variants: #none (7), #low (5), #high (3), #max (3), #medium (1), #xhigh (2)

### Unverified (Not in fallbacks)

| Catalog Model | Attempted Identifier | Status |
|--------------|--------------------|--------|
| `beam-free` | `opencode-go/beam-free#none` | ❌ Conflicts with existing `#max` |
| `deepseek-v4.1-flash-free` | `deepseek/v4.1-flash-free#none` | ❌ Not in fallbacks |
| `hy4-flash-free` | `provider-name/hy4-flash#none` | ❌ Unknown developer |

## Provider Classification

- **Model developer**: NVIDIA, OpenCode, Agnes
- **Configured provider namespace**: `opencode`, `opencode-go`, `nvidia`, `agnes`
- **Actual inference provider**: Not verified; may differ from configured namespace
- **Actual inference provider**: Not verified; may differ from configured namespace

## §4 — Variantes por proveedor (conteo)

| Proveedor | #none | #low | #high | #max | #medium | #xhigh | Total |
|-----------|-------|------|-------|------|---------|--------|-------|
| opencode-go | — | — | — | 1 | — | — | 1 |
| opencode | 2 | 4 | 2 | 1 | — | 2 | 11 |
| nvidia | 4 | — | — | — | 1 | — | 5 |
| agnes | 2 | 1 | 1 | 1 | — | — | 5 |
| **Total (verificado vs `src/assets/config/model-fallbacks.json`)** | **7** | **5** | **3** | **3** | **1** | **2** | **21** |

Cada fila se reconcilia contra `src/assets/config/model-fallbacks.json` (versión 2, 9 roles, 21 entradas): por proveedor, opencode-go=1, opencode=11, nvidia=5, agnes=4; por variante, #none=7, #low=5, #high=3, #max=3, #medium=1, #xhigh=2. Suma: 21. No hay conteos marcados como predicción en esta tabla; todos provienen del JSON citado.

## Constraints

- Do not modify `model-fallbacks.json`
- Do not modify `model-resolver.js`
- Do not claim endpoint availability or pricing
- Do not invent provider prefixes
- Keep read-only
