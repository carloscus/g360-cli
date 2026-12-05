# Benchmark Test Cases — Phase 1

## Purpose

Defines the test cases for Phase 1 benchmark evaluation. All tests are **offline-capable only** — no API calls, no model execution, no quota consumption.

## Test Case Categories

### 1. Model Format Validation

| Test ID | Description | Expected Result |
|---------|-------------|-----------------|
| TC-FM-001 | Verify `MODEL_RE = /^[^/]+\/[^/]+(#.+)?$/` matches all 21 configured models | All 21 pass |
| TC-FM-002 | Verify invalid model strings (no provider prefix, no variant) are rejected | All rejected |
| TC-FM-003 | Verify `#none` variant strings match MODEL_RE | All pass (syntactically) |
| TC-FM-004 | Verify `#max`, `#high`, `#low`, `#medium`, `#xhigh` variants match MODEL_RE | All pass (syntactically) |

**Method**: Run `properties.test.js` property 5 with fast-check (200 runs).

### 2. Configuration Compatibility

| Test ID | Description | Expected Result |
|---------|-------------|-----------------|
| TC-CC-001 | Verify `model-fallbacks.json` has exactly 9 roles | 9 roles |
| TC-CC-002 | Verify total model entries = 21 | 21 entries |
| TC-CC-003 | Verify each role has 2 or 3 model entries | Distribution: 3 roles × 3, 6 roles × 2 |
| TC-CC-004 | Verify all model identifiers follow `provider/model#variant` format | 21/21 compliant |

**Method**: Inspect `src/assets/config/model-fallbacks.json` structure; count entries per role. Path: `src/assets/config/model-fallbacks.json`.

### 3. Provider Identification

| Test ID | Description | Expected Result |
|---------|-------------|-----------------|
| TC-PI-001 | Extract provider prefix from each model identifier (split on `/`) | 11 OpenCode, 6 NVIDIA, 4 Agnes |
| TC-PI-002 | Extract variant suffix from each model identifier (split on `#`) | Documented distribution |
| TC-PI-003 | Verify provider prefixes are not invented for unverified models | 3 catalog models marked UNVERIFIED |

**Method**: String analysis of each of 21 model entries.

### 4. Model States Distinction

| Test ID | Description | Expected Result |
|---------|-------------|-----------------|
| TC-MS-001 | Configured models ≠ resolved ≠ executable | Distinction documented |
| TC-MS-002 | Presence in `src/assets/config/model-fallbacks.json` confirms "configured" state only | 21 entries confirmed configured |
| TC-MS-003 | `resolveModel(role)` results depend on quota/failure history | Excluded (requires API) |
| TC-MS-004 | Actual inference requires API key, endpoint, payment | Excluded (offline constraint) |

**Method**: Conceptual verification from code inspection.

## Representative Tasks (Offline-Capable)

| Task | Test ID(s) | Method | Cost |
|------|------------|--------|------|
| Format validation with fast-check | TC-FM-001 to TC-FM-004 | `vitest run src/lib/properties.test.js` | $0.00 |
| Config structure inspection | TC-CC-001 to TC-CC-004 | Manual JSON review | $0.00 |
| Provider prefix extraction | TC-PI-001 to TC-PI-003 | String split analysis | $0.00 |
| Model states distinction | TC-MS-001 to TC-MS-004 | Code inspection | $0.00 |

**No API calls. No model execution. No network required.**

## Unverified Model Handling

| Catalog Model | Test Treatment | Rationale |
|--------------|----------------|-----------|
| `beam-free` | Included in format tests only (as `opencode-go/beam-free#none` syntax check) | Would conflict with existing `#max`; syntax verified but not added to fallbacks |
| `deepseek-v4.1-flash-free` | Excluded from format tests (not in fallbacks; provider UNVERIFIED) | No authoritative source; cannot infer from name |
| `hy4-flash-free` | Excluded from format tests (not in fallbacks; developer UNVERIFIED) | No developer or endpoint documented |

**Key**: Unverified models are not tested for executability or quality — only format syntax is checked if at all.

## Evidencia intra-repo citada (L4-5)

Las afirmaciones factuales sobre el estado actual del repositorio se verifican contra:

- `src/assets/config/model-fallbacks.json` (version 2): 9 roles, 21 entradas totales de modelos.
- `src/lib/properties.test.js`: property 5 con fast-check (200 runs) para `MODEL_RE`.
- Los desgloses por proveedor (11 OpenCode, 6 NVIDIA, 4 Agnes) y por variante son **predicción** salvo que se reconcilien con `src/assets/config/model-fallbacks.json` citado arriba.

## Output
