# Modelos y proveedores (Q-038)

Catálogo de modelos/proveedores de `g360-cli`, origen del snapshot y reglas de sustitución de ids muertos.

## Origen del snapshot

- Archivo versionado: `src/assets/config/model-catalog.snapshot.json`
- Origen declarado: salida de `opencode models` (1030 ids, 8 proveedores)
- Script de refresh: `scripts/refresh-model-catalog.js` → `npm run models:refresh`
- El refresh es **mantenimiento manual del repo con red**; nunca forma parte de `npm test` y no se ejecuta en CI offline.

## Counts por proveedor (catálogo de hoy)

| Proveedor | Ids |
|-----------|-----|
| kilo | 461 |
| openrouter | 354 |
| tokenharbor | 98 |
| freellmapi | 55 |
| opencode-go | 34 |
| nvidia | 16 |
| opencode | 9 |
| agnes | 3 |
| **Total** | **1030** |

Los ids del snapshot no llevan variante (`#`); la variante se asigna por rol en `model-fallbacks.json`.

## Uso actual en fallbacks (10 roles, 50 slots)

| Proveedor | Slots en fallbacks |
|-----------|-------------------|
| opencode-go | 15 |
| nvidia | 13 |
| openrouter | 10 |
| opencode | 7 |
| agnes | 5 |
| **Total** | **50** |

Nota: `tokenharbor` y `freellmapi` (F4/F5 de la propuesta) **no se usan** en ninguno de los 10 roles hoy.

## Sustitución de ids muertos (F-01 / F-02)

Los únicos ids del catálogo ausentes de los 50 slots fueron 5 (todos `opencode/*` muertos: `glm-5.3-flash` y `minimax-m3.1-flash-free`). Se sustituyeron por candidatos `opencode/*` vivos del snapshot, consumiendo cada base una sola vez en el alcance global (primarios + fallbacks de los 10 roles + `setup.js` small_model), sin reusar bases ya presentes como primario/fallback existente, y sin repetir familia dentro de un rol.

Secuencia aplicada (obligatoria):

| Rol / slot | Antes (muerto) | Después (vivo, del snapshot) |
|------------|----------------|------------------------------|
| security-auditor F2 | `opencode/minimax-m3.1-flash-free#low` | `opencode/hy4-flash-free#low` |
| qa-specialist F2 | `opencode/glm-5.3-flash#none` | `opencode/mimo-v2.6-flash-free#none` |
| proposer F2 | `opencode/glm-5.3-flash#none` | `opencode/big-pickle#none` |
| evaluator F2 | `opencode/glm-5.3-flash#xhigh` | `opencode/flint-v1.1-free#xhigh` |
| guardian F2 | `opencode/glm-5.3-flash#none` | `opencode/iceman-free#none` |
| setup.js small_model | `opencode/glm-5.3-flash` | `opencode/muse-ember-1.1-free` |

Criterio de candidatos: solo ids `opencode/*` del snapshot; primero los que tienen `flash` en el basename (orden lexicográfico), luego el resto (orden lexicográfico); se conserva el sufijo original (`#low`, `#none`, `#xhigh`). No se afirma superioridad técnica: solo existencia + intención free/flash + determinismo.

## Equivalences mirror (1:1 desde fallbacks)

`src/assets/config/model-equivalences.json` se reconstruyó desde `model-fallbacks.json` preservando `costTier` y los mapeos `tui_ids.kilo` existentes (o `kilo/kilo-auto/free` donde el modelo cambió). Se cumple `tui_ids.opencode === canonical` en todas las entradas y `family` = basename del canonical (o centinelas `dynamic`/`unresolved`).

- architect[2]: `opencode-go/minimax-m3.1-flash#high`, family `minimax-m3.1-flash`, costTier `free`, kilo `kilo/kilo-auto/free`.
- reviewer[2] y data-specialist[2]: `agnes/agnes-2.5-flash`, family `agnes-2.5-flash`, costTier `free`, kilo `kilo/kilo-auto/free`.
- adversary: orden exacto de fallbacks, familias al basename.
- proposer[4]: `openrouter/stepfun/step-5#high`, family `step-5-preview` → `step-5` (basename), costTier `paid` mantenido.

## Propuesta F4 / F5 (solo propuesta documentada, sin tocar cadenas)

Los 4 candidatos de la propuesta existen y se verificaron en el snapshot:

- `tokenharbor/deepseek-v4.1-flash:free`
- `tokenharbor/mimo-v2.6-flash:free`
- `freellmapi/nemotron-3.5-lightning`
- `freellmapi/qwen3.8-27b`

**Estado:** solo se verificó su existencia en el snapshot. Falta verificar credenciales, cuota, latencia/coste y smokes reales. Requiere OK humano en lane separado. Este documento **no cambia las cadenas** de `model-fallbacks.json` ni `model-equivalences.json`.

## Validación automática

El gate `model-catalog-snapshot` (en `scripts/validate-assets.js` y dentro de `npm test` vía `src/lib/model-catalog.js`) valida:
- snapshot: `version: 1`, `source` exacto (`opencode models` / `npm run models:refresh`), proveedores e ids ordenados y únicos, id con prefijo de su proveedor y sin variante.
- 50 slots de fallbacks (primary + fallbacks, base antes de `#`) existen en el conjunto plano del snapshot.
- `model-equivalences.json` es mirror 1:1 de `model-fallbacks.json` por rol (`canonical`, `tui_ids.opencode === canonical`, `family` = basename).

La fuente canónica de modelos base, variantes y fallbacks es `src/assets/harness/shared/MODELOS.md` (reflejada por el gate `modelos-doc-sync`).
