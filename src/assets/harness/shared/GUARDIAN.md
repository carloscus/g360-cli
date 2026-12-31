# GUARDIAN.md — documentación del agente guardian / write-gate

Documentación versionada del agente guardian (auditor de contexto) y su
write-gate. Se instala con `g360 setup` en `~/.agents/GUARDIAN.md`.

## Propósito

El guardian valida la integridad y procedencia de reglas de agentes antes de
que se apliquen. Es **read-only**: no escribe en el filesystem salvo la
validación de contención de rutas. Nunca auto-aplica reglas: `aplicado_por` es
siempre `human` y `aprobado_por` es requerido.

## Fases

- **Fase A** (`src/lib/guardian.js`): taxonomía cerrada (estados, reason_code,
  precedencia de capas, señales de contexto, predicados), saneado de rutas
  (`ruta_fuente`), detección de conflicto entre capas, estado de regla,
  gate del guardian, resultado determinista, write-gate, context manifest.
- **Fase D** (`src/commands/guardian.js`): CLI `g360 guardian` con lazy-load,
  `--mode informativo|bloqueante`, `--json`, `--context`, exit codes
  (0 informativo, 1 bloqueante).
- **Fase E** (este archivo): documentación versionada, instalada por
  `g360 setup` a través del plan de docs compartidas en `src/lib/agent-sync.js`
  (`applyHome` + `HARNESS_SHARED_DOCS`).

## Taxonomía cerrada

### Estados (`ESTADO`)

| Estado | Significado |
|--------|-------------|
| `EVIDENCIA_APLICA` | Evidencia aplicable y sin conflicto |
| `NO_VERIFICADO` | Sin evidencia ni error |
| `ERROR_NO_EVIDENCIA` | Error de evidencia (no encontrada) |
| `NO_APLICABLE` | Evidencia con conflicto |

### Reason codes (`REASON_CODE`)

`SIN_EVIDENCIA`, `EVIDENCIA_AMBIGUA`, `CONFLICTO_ENTRE_CAPAS`,
`SENAL_NO_PERMITIDA`, `ARTEFACTO_INVALIDO`, `INYECCION_DETECTADA`.

### Precedencia de capas (`CAPA_PRECEDENCIA`)

`repo (4) > ecosistema (3) > global (2) > harness (1)`.

### Modos de gate (`GATE_MODE`)

- `informativo`: salida informativa, exit code 0 siempre.
- `bloqueante`: exit code 1 si una regla CRÍTICA + EVIDENCIA_APLICA +
  aplicable + mandatoria falla.

## Write-gate (`buildWriteGate`)

El write-gate registra la aplicación de una regla guardian:

| Campo | Requisito |
|-------|-----------|
| `aplicado_por` | Siempre `"human"` (constante `APLICADO_POR`) |
| `aprobado_por` | Requerido, no vacío (quién aprobó) |
| `aprobado_en` | Timestamp ISO (inyectable para determinismo) |
| `detectado` | `true` iff `aplicado === true` |
| `aplicado` | Booleano, si se aplicó la regla |
| `artefacto_destino` | Ruta saneada, validada contra `destino_raiz` |
| `destino_raiz` | Raíz para validar contención (opcional) |
| `generado_en` | Timestamp ISO (inyectable, default: now) |

## Saneado de rutas (`sanearRutaFuente`)

- Separador siempre `/`.
- Rechaza rutas absolutas (empieza con `/` o letra de unidad Windows).
- Rechaza segmentos `..` (path traversal).
- Valida contención contra `raiz` cuando se provee.

## Context manifest (`buildContextManifest`)

Manifiesto separado de contexto. Incluye `generado_en` y opcionalmente
`contexto`. Usado por `audit --json --context` y `guardian --json`.

## CLI `g360 guardian`

```bash
g360 guardian [opciones]
```

| Opción | Descripción | Default |
|--------|-------------|---------|
| `--mode <modo>` | `informativo` o `bloqueante` | `informativo` |
| `--json` | Salida JSON | `false` |
| `--context` | Incluir `context_manifest` | `false` |
| `--aprobado-por <nombre>` | Quién aprobó (requerido) | — |
| `--aplicado` | Marca la regla como aplicada | `false` |
| `--artefacto-destino <ruta>` | Ruta del artefacto destino | — |
| `--destino-raiz <ruta>` | Raíz para validar contención | — |
| `--aprobado-en <iso>` | Timestamp ISO de aprobación | ahora |
| `--generado-en <iso>` | Timestamp de generación | ahora |

Exit codes: `0` (informativo) / `1` (bloqueante con fallo).

## Instalación

`g360 setup` copia este archivo a `~/.agents/GUARDIAN.md` a través del plan de
instalación del harness (`src/lib/agent-sync.js`, `applyHome` + `HARNESS_SHARED_DOCS`).

## Regla de oro

El guardian nunca escribe código. Solo informa. La aplicación de reglas
requiere aprobación humana explícita (`aprobado_por` no vacío).