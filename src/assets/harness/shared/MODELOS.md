# MODELOS — mapa y regla de fallback (ruleta)

## Propósito

Define el modelo primario y los fallbacks de cada rol del sistema multiagente G360, tanto para OpenCode (`.config/opencode/agents/*.md` + `opencode.json`) como para Kilo (`kilo.jsonc`). Sirve como referencia única para override de modelo cuando una invocación falla.

## Regla de fallback ("ruleta")

1. Se invoca el rol con su **modelo primario** de la fila.
2. Si la invocación devuelve **error de runtime**, `DEGRADED`, `timeout` o `cuota`:
   - reintentar **1 vez** con el **mismo** modelo;
   - si persiste el error, invocar el **MISMO rol** con el **siguiente modelo de su fila** vía override `model`, registrando el **runtime real** usado;
   - si se agota la fila (primario + fallbacks), **detenerse y avisar** al orquestador/humano; no degradar gate crítico.
3. `architect` y `reviewer` **nunca de la misma familia** (evitar punto ciego compartido).
4. Registrar **siempre** el runtime real (modelo efectivo que respondió) en el reporte del gate.

## Tabla de modelos (OpenCode)

| Rol | Primario (OpenCode) | Fallback 1 | Fallback 2 |
|---|---|---|---|
| orchestrator | opencode-go/glm-5.3-flash#high | opencode-go/deepseek-v4.1-flash#high | opencode-go/qwen3.8-flash#xhigh |
| proposer | nvidia/stepfun-ai/step-5-preview#medium | opencode-go/step-5#high | opencode/glm-5.3-flash#none |
| adversary | nvidia/minimaxai/minimax-m3.1-flash#none | agnes/agnes-2.5-flash | opencode/glm-5.3-flash#low |
| architect | nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none | opencode-go/deepseek-v4.1-flash#high | agnes/agnes-3.0-flash#none |
| reviewer | opencode-go/glm-5.3#max | opencode-go/kimi-k3#max | agnes/agnes-3.0-flash |
| evaluator | opencode-go/qwen3.8-flash#xhigh | opencode-go/glm-5.4#max | opencode/glm-5.3-flash#xhigh |
| qa-specialist | agnes/agnes-2.5-flash | opencode-go/minimax-m3.1-flash#high | opencode/glm-5.3-flash#none |
| security-auditor | opencode/deepseek-v4.1-flash-free#low | opencode-go/deepseek-v4.1-flash#low | opencode/minimax-m3.1-flash-free#low |
| data-specialist | opencode/deepseek-v4.1-flash-free#low | opencode-go/deepseek-v4.1-flash#low | agnes/agnes-3.0-flash#low |
| guardian | opencode-go/minimax-m3.1-flash#high | agnes/agnes-2.5-flash | opencode/glm-5.3-flash#none |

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
