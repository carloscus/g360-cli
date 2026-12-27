# MODELOS — mapa y regla de fallback (ruleta)

## Propósito

Define el modelo primario y los fallbacks de cada rol del sistema multiagente G360, tanto para OpenCode (`.config/opencode/agents/*.md` + `opencode.json`) como para Kilo (`kilo.jsonc`). Sirve como referencia única para override de modelo cuando una invocación falla.

## Regla de fallback ("ruleta")

Fuente única de verdad: `src/assets/config/model-fallbacks.json` (10 roles,
primario + fallbacks en orden). Esta tabla refleja ese JSON.

1. Se invoca el rol con su **modelo primario** de la fila.
2. Si la invocación devuelve **error de runtime**, `DEGRADED`, `timeout` o `cuota`:
   - reintentar **1 vez** con el **mismo** modelo;
   - si persiste el error, invocar el **MISMO rol** con el **siguiente modelo de su fila** vía override `model`, registrando el **runtime real** usado;
   - si se agota la fila (primario + fallbacks), **detenerse y avisar** al orquestador/humano; **nunca asumir aprobación ni continuar el pipeline**.
3. `architect` y `reviewer` **nunca de la misma familia** (evitar punto ciego compartido), ni en primario ni en ningún fallback.
4. Registrar **siempre** el runtime real (modelo efectivo que respondió) en el reporte del gate.

## Tabla de modelos (OpenCode)

| Rol | Primario (OpenCode) | Fallback 1 | Fallback 2 | Fallback 3 | Fallback 4 |
|---|---|---|---|---|---|
| orchestrator | opencode-go/glm-5.3-flash#high | opencode-go/deepseek-v4.1-flash#high | opencode-go/qwen3.8-flash#xhigh | nvidia/z-ai/glm-5.3-flash#thinking | openrouter/z-ai/glm-5.4#high |
| proposer | nvidia/stepfun-ai/step-5-preview#medium | opencode-go/step-5#high | opencode/big-pickle#none | nvidia/stepfun-ai/step-5-preview#high | openrouter/stepfun/step-5#high |
| adversary | nvidia/minimaxai/minimax-m3.1-flash#none | opencode-go/minimax-m3.1-flash#high | agnes/agnes-2.5-flash | nvidia/minimaxai/minimax-m3.1-flash#thinking | openrouter/minimax/minimax-m3.1-flash#low |
| architect | nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none | opencode-go/deepseek-v4.1-flash#high | opencode-go/minimax-m3.1-flash#high | nvidia/nvidia/nemotron-3.5-lightning-30b-a3b#high | openrouter/anthropic/claude-sonnet-5.6#high |
| reviewer | opencode-go/glm-5.3#max | opencode-go/kimi-k3#max | agnes/agnes-2.5-flash | nvidia/z-ai/glm-5.3-flash#thinking | openrouter/z-ai/glm-5.4#max |
| evaluator | opencode-go/qwen3.8-flash#xhigh | opencode-go/glm-5.4#max | opencode/flint-v1.1-free#xhigh | nvidia/nvidia/nemotron-3-ultra-550b-a55b#high | openrouter/anthropic/claude-opus-5.6#xhigh |
| qa-specialist | agnes/agnes-2.5-flash | opencode-go/minimax-m3.1-flash#high | opencode/mimo-v2.6-flash-free#none | nvidia/minimaxai/minimax-m3.1-flash#high | openrouter/google/gemini-3.8-flash#high |
| security-auditor | opencode/deepseek-v4.1-flash-free#low | opencode-go/deepseek-v4.1-flash#low | opencode/hy4-flash-free#low | nvidia/z-ai/glm-5.3-flash#thinking | openrouter/deepseek/deepseek-v4.1-flash-1214#low |
| data-specialist | opencode/deepseek-v4.1-flash-free#low | opencode-go/deepseek-v4.1-flash#low | agnes/agnes-2.5-flash | nvidia/z-ai/glm-5.3-flash#thinking | openrouter/deepseek/deepseek-v4.1-flash-1214#low |
| guardian | opencode-go/minimax-m3.1-flash#high | agnes/agnes-2.5-flash | opencode/iceman-free#none | nvidia/minimaxai/minimax-m3.1-flash#high | openrouter/minimax/minimax-m3.1-flash#high |

## Sección Kilo (mapa actual)

- g360-orchestrator → kilo/kilo-auto/free
- g360-architect → kilo/nvidia/nemotron-3.5-lightning:free
- g360-proposer → kilo/nvidia/stepfun-ai/step-5-preview:free
- g360-adversary → kilo/nvidia/minimaxai/minimax-m3.1-flash:free
- g360-reviewer → kilo/opencode-go/glm-5.3:free
- g360-evaluator → kilo/kilo-auto/free
- g360-qa-specialist → kilo/kilo-auto/free
- g360-security-auditor → kilo/kilo-auto/free
- g360-data-specialist → kilo/kilo-auto/free
- g360-guardian → kilo/kilo-auto/free

Nota: fallbacks de Kilo via config/override con mismo criterio de fila o `kilo/kilo-auto/free`.

## Snapshot del catálogo de modelos (Q-038)

El snapshot `src/assets/config/model-catalog.snapshot.json` es una copia versionada del catálogo de `opencode models` (1030 ids, 8 proveedores), generado con `npm run models:refresh` (mantenimiento manual con red, nunca parte de `npm test`). El gate `model-catalog-snapshot` (en `scripts/validate-assets.js` y en `npm test`) valida que `model-fallbacks.json` y `model-equivalences.json` solo usen ids presentes en el snapshot y que `model-equivalences.json` sea mirror 1:1 de `model-fallbacks.json` por rol.
