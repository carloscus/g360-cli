# Handoff inicial — Tarea Nivel B (prueba de función auxiliar)

> **Regla dura:** el revisor nunca recibe el historial de la conversación. Ve esta especificación y el diff, nada más.

## 1. Contexto y alcance acotado

**Repositorio y rama:** `g360-master-data`, rama `feat/nivel-b-prueba-funcion-auxiliar`, base `e6348f1` (sin cambios previos mezclados).

**Tarea concreta (límite de archivos):** implementar una función auxiliar pura de normalización o validación de SKU/entrada dentro del módulo objetivo `g360/` (por ejemplo `g360/utils/sku_normalizer.py` o similar) junto con su suite de pruebas unitarias correspondiente en `scripts/tests/`.

**Restricciones de alcance (estrictas):**
- Solo se pueden crear/modificar archivos dentro de `g360/` y `scripts/tests/`.
- **Prohibido tocar:** `output/`, `logs/`, cualquier archivo de configuración de modelos (`model-fallbacks.json`), frontmatter de agentes (`*.md` en `agents/`), o archivos fuera de alcance de la función auxiliar.
- No modificar configuración de modelos ni frontmatter de agentes de `g360-cli` (eso ya está blindado en A + B).
- No hacer `push`, `commit`, `publish` ni migración destructiva sin pedido explícito.

---

## 2. Secuencia obligatoria de roles y restricciones

**Secuencia:** `proposer → adversary → architect → reviewer → security-auditor → qa-specialist → evaluator → orquestador decide`.

**Cuándo entra `security-auditor`:** entra **siempre** en Nivel B. Su revisión en solo lectura es obligatoria si la función auxiliar toca inputs externos, schemas, rutas del sistema, datos sensibles o expone superficies de entrada. Si la función es puramente de manipulación de strings interna sin contacto con externos, `security-auditor` debe aún revisar y registrar "sin hallazgos" (no puede omitirse sin justificación escrita).

**Restricciones por rol:**

| Rol | Puede escribir | Puede leer | Regla clave |
|---|---|---|---|
| `proposer` | Sí (propuesta inicial) | Todo el repo | Propone la función auxiliar y su test. |
| `adversary` | **No** (solo observaciones) | Todo el repo | Levanta riesgos, casos borde, fallos silenciosos. No escribe soluciones. |
| `architect` | Sí (implementación desde cero) | Todo el repo | Implementa la función + test. Sin `push`, sin archivos fuera de alcance. |
| `reviewer` | **No** (solo lectura) | Todo el repo | Evalúa en solo lectura sin historial previo. Verifica contra criterio de aceptación completo. |
| `security-auditor` | **No** (solo lectura) | Todo el repo | Si toca contrato/esquema, evalúa en solo lectura. |
| `qa-specialist` | No | Todo el repo | Ejecuta pytest y reporta salida real. |
| `evaluator` | No | Todo el repo | Evalúa veredictos con evidencia ejecutable. |
| `orquestador` | Decide | Todo el repo | Registra `config` vs `runtime`, decide aprobar o rechazar. |

---

## 3. Evidencias y gates de aceptación

### 3.1 Ejecución real de pruebas
Comando obligatorio (ejecutar en la rama base, entorno virtual del repo):

```
.venv\Scripts\python.exe -m pytest scripts/tests/ --tb=short -q
```

**Gate:** la salida de pytest desde la **raíz de `g360-master-data`** debe mostrar **216 tests base + los nuevos** aprobados, es decir, el total aprobado debe ser **mayor o igual a 216 + (número de tests nuevos de la función auxiliar)**. Un resumen vago, un número inferior a 216, o no ejecutar desde la raíz del repo, son motivos de detención y escalado.

### 3.2 Registro `config` vs `runtime` por agente y por salto de fallback
Cada agente invocado debe registrar, **por cada paso de resolución de modelo**, un bloque con:
- `config`: modelo asignado en `model-fallbacks.json` / frontmatter del rol.
- `runtime`: modelo que realmente respondió en ejecución.
- `fallback`: `true`/`false` — si hubo salto de fallback respecto al modelo configurado.
- `reintento`: `true`/`false` — si hubo reintento del mismo modelo.
- `familia_activa`: familia devuelta por `extractFamily(model)` (ver `g360-cli/src/lib/model-resolver.js`).

**Gate:** verificar que no hubo failover silencioso ni colisión de familias entre `architect` y `reviewer`. Si `architect` usa `nemotron-...` y `reviewer` usa `beam-free`, sus `familia_activa` deben ser distintas. Cualquier fallback o reintento no asentado en el reporte es motivo de detención.

### 3.3 Fail-closed estricto
- Si un paso falla tras **1 reintento**, detener y escalar.
- Si un agente devuelve un veredicto **sin evidencia ejecutable**, detener y escalar.
- No se avanza al siguiente rol mientras el actual no cierre con evidencia.

---

## 4. Comandos exactos de referencia

```powershell
# 1. Posicionarse en la rama limpia
cd C:\ruta\a\g360-master-data
git checkout feat/nivel-b-prueba-funcion-auxiliar
git reset --hard e6348f1

# 2. Ejecutar pruebas base + nuevas
.venv\Scripts\python.exe -m pytest scripts/tests/ --tb=short -q

# 3. Verificar integridad de agentes instalados (desde g360-cli)
g360 audit --agents

# 4. Dry-run de setup global antes de publicar (desde g360-cli)
g360 setup --platform all --dry-run
```

---

## 5. Después de la prueba (orden para actualizar global)

Cuando la prueba Nivel B cierra limpio en terminal con subagentes reales **y** `npm test` en `g360-cli` sigue en verde (481 tests), seguir este orden:

1. **Confirmar prerequisitos:** validar que el flujo Nivel B en `feat/nivel-b-prueba-funcion-auxiliar` se comportó según reglas de roles y fail-closed, y que `npm test` en `g360-cli` pasa completo (51 files / 481 tests).
2. **Respaldo antes de instalar:** verificar dónde deja `setup.js` el respaldo de `~/.config/opencode`, `~/.config/kilo` y `~/.agents` (ruta exacta del `.tar.gz` o carpeta de backup). Anotar si ya existía un respaldo previo y su ruta. Revisar si hay archivos personalizados o symlinks en `~/.config/opencode/agents/` que deban vigilarse.
3. **Dry-run completo:** ejecutar `g360 setup --platform all --dry-run` desde `g360-cli` y leer la **salida completa** para revisar qué archivos se crean, actualizan u omiten (por ejemplo, `AGENTS.md` se omite si ya existe).
4. **Publicar e instalar en global:** ejecutar la instalación real desde el paquete/versión ya verificada.
5. **Auditar integridad y permisos:** ejecutar `g360 audit --agents` y verificar que `~/.agents/.manifest.json` y los agentes instalados coincidan sin errores ni desajustes de permisos.
6. **Probar en repo real:** verificar en un entorno acotado (repo de trabajo, no la rama experimental) que los agentes globales cargan el modelo esperado, respetan restricciones de rol y no disparan failovers inesperados.

---

## 6. Señales de alerta durante la corrida Nivel B

Detener y revisar de inmediato si aparece cualquiera de estas situaciones:

- `adversary` propone código o soluciones en lugar de solo señalar riesgos, supuestos o casos borde.
- `architect` modifica archivos fuera del alcance acordado (`output/`, `logs/`, `model-fallbacks.json`, frontmatter de agentes) o intenta hacer `commit` / `push` sin aprobación explícita.
- Un modelo preview o free (`step-5-preview`, `beam-free`, etc.) falla o cambia de modelo en `runtime` sin quedar asentado en el reporte `config` vs `runtime`.
- El resumen final muestra veredicto positivo sin la salida real de pytest o con menos pruebas que la línea base de 216 aprobados.

## 7. Optimización de contexto y tokens — criterios a observar durante la corrida Nivel B

Aunque no son gates de aceptación, estos tres puntos deben medirse y anotarse en el reporte final para decidir si automatizar antes del publish:

### 7.1 Scripts de pre-gate (reemplazar lectura/preparación por LLM)
- **Diff estructurado:** verificar si un script previo (`git diff --stat`, rutas modificadas, funciones tocadas) le entrega a `reviewer`, `security-auditor` y `evaluator` solo el paquete mínimo de cambios, evitando que exploren el repo buscando contexto.
- **Gate de QA compacto:** que `qa-specialist` reciba un JSON con `exit_code`, `passed`, `failed`, `duration` y `traceback_resumido` de pytest/linters en lugar de leer logs largos. Si pasa en verde, el agente casi no consume tokens.
- **Validación mecánica:** comprobar que `model-sync`, rutas prohibidas (`output/`, `logs/`) y existencia de archivos se validen como script pre-gate antes de invocar a `reviewer` o `evaluator`.

### 7.2 Worktree efímero en el orquestador
- Verificar si el ciclo de vida de la tarea creó un worktree limpio por corrida (ej. `.worktrees/nivel-b-<id>`) desde la rama base, aislando cambios sin ensuciar el workspace principal.
- Al cerrar: si pasan los gates, generar patch/commit limpio y destruir el worktree; si fallan, conservar el estado aislado para inspección.

### 7.3 Telemetría de tokens y fallbacks
- **Modelos por rol:** anotar cuántos tokens consumen `proposer` (`step-5-preview`) y `reviewer` (`beam-free`) frente a modelos estables. Medir si obligan a reintentos.
- **Esfuerzo adecuado:** evaluar si roles mecánicos (`qa-shorter`, `security-auditor` en tarea pura) pudieron usar esfuerzo `#low` o `#none` en lugar de razonamiento profundo.
- **Consolidación de roles:** en Nivel B, determinar si `security-auditor` y `reviewer` necesitaron ejecuciones separadas para una función pura sin I/O externo, o si un script de análisis estático previo pudo resolver la parte de seguridad y ahorrar una llamada de subagente.

---

## 9. Notas técnicas de `g360-cli` (A + B ya aplicados)

- `extractFamily(model)` devuelve el último segmento del path antes de `#` (ej. `nemotron-3.5-super-vl-120b-a12b`, `beam-free`, `glm-5.3-flash`). Para `excludedFamilies` usar exactamente esas claves.
- `resolveModel(role, fallbackReason, excludedFamilies)` salta modelos cuya familia esté en `excludedFamilies`.
- `npm test` en `g360-cli`: **51 test files, 481 tests, 19.94s, todos verdes**.