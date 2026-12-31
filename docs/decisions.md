| 2026-11-10 | Reglas de autonomía
| 2026-11-11 | Hardening permisos + reglas fail-closed | dopted | Tras prueba de autonomia fallida (architect timeout×2, orquestador intervino manualmente), se aplico: (1) revert commit 8ac0950 (diffDays prueba), (2) permisos orchestrator: deny edit/write/patch/git push/git commit, allow solo lectura git+tests npm, (3) reglas fail-closed en orchestrator.md: timeouts→retry×1→stop+report, nunca realizar trabajo de subagente, executed_by∈{subagent,human}, gate FALLIDO si orquestador ejecuta trabajo ajeno, (4) esfuerzo y proveedor como ejes separados, never bajar nivel reviewer/orchestrator. Prueba de autonomia fue invalida como validacion pero detecto problemas reales. Leccion: prompts son peticiones, no controles; lo que debe ser imposible debe estar en permisos. | Observaciones detalladas de usuario sobre 8 hallazgos en prueba; analisis de raiz + plan de hardening aprobado | Requiere prueba de bloqueo en sandbox antes de desplegar globalmente; telemetria pendiente para validar umbrales | 2027-02-11 | ccusi |
| 2026-11-10 | Reglas de autonomia# Decisiones técnicas — g360-cli

Registro de investigación y decisiones sobre tecnología. Una fila por tema.
Estado en inglés (capa máquina), texto en español (capa persona).

## Reglas

1. Solo la persona operadora marca `adopted`, con quién y cuándo. Ningún agente ni asistente lo hace.
2. `discarded` siempre lleva motivo — evita repetir la misma investigación.
3. `adopted` no dispara nada por sí solo: si afecta el catálogo de stacks o el marco de gobierno, sigue su propio camino (Nivel C).
4. `reviewBy` vencido → la entrada se marca para revisar. Las conclusiones sobre DuckDB/Tauri/Flet envejecen rápido.
5. Lo que llega desde `/consult` entra como HYPOTHESIS y se contrasta contra el repo antes de subir de estado.

## Estados

| Estado | Significado |
|---|---|
| `explored` | Se investigó, aún sin evaluar contra el repo |
| `candidate` | Encaja sobre el papel; falta piloto o verificación |
| `adopted` | Decisión de la persona operadora, registrada |
| `discarded` | Descartado, con motivo y fecha |

## Registro

| Fecha | Tema | Estado | Resumen | Fuentes | Motivo / Nota | reviewBy | Decidió |
|---|---|---|---|---|---|---|---|
| 2026-11-07 | DuckDB para `g360 ingest` | `explored` | SQL local sobre CSV/Excel, sin servidor; candidato a cruzar reportes ERP | Consulta externa (2026-11-07), sin verificar contra docs oficiales | Pendiente: evaluar contra ingest actual y política de dependencias | 2027-02-07 | — |
| 2026-11-07 | Piloto Tauri (`g360-day-calculator`) | `explored` | Desktop web-based con instalador <10MB; hereda plantillas web | `STACKS.md` (g360-cli), catalogado `experimental` | Pendiente: ejecutar el piloto y medir vs versión actual | 2027-02-01 | — |
| 2026-11-07 | Rollout Flet 1.0.5 a downstream | `explored` | Tecnología `maintained`; plantillas `python-flet`=deprecated, `python-flet-polished`=maintained | `STACKS.md` (g360-cli) | Pendiente: extender rollout a repos downstream | 2027-05-01 | — |
| 2026-11-10 | Drift modelo+variante entre `.md` y `setup.js` | `candidate` | 4 fuentes de verdad en conflicto: `.md` instalados (glm/deepseek mezclados), `DEFAULT_OPENCODE_CONFIG` en setup.js (deepseek sin variante), `opencode.json.template` (código muerto), e `opencode.json` instalado (deepseek sin variante). Precedencia empírica: `.md` gana sobre JSON. Hallazgos: (H1) drift orchestrator/architect, (H2) username hardcodeado a 'ccusi', (H3) INSTALL_PATHS.template nunca se instala, (H4) keys snake_case duplicadas. Propuesta: unificar en setup.js con variantes `#none/#low/#high/#max`, documentar antes de implementar. | Verificación interna del orquestador 2026-11-10; propuesta externa de allocation de esfuerzo (marcada HYPOTHESIS) | Pendiente aprobación humana para cambiar modelos/variantes (Nivel C); documentación histórica primero, cambio de código después | 2027-05-10 | ccusi (en curso) |
| 2026-11-10 | Variantes de razonamiento por rol | `explored` | Modelo canónico propuesto: reviewer=`#max`, orchestrator=`#high`, security/data=`#low`, architect/qa=`#none`. Baseline conservador: mantener deepseek-v4.1-flash sin saltar a glm-5.3-flash. Sin telemetría estructural (solo reporte en entregable). Cap de iteraciones architect↔reviewer = 3. | Consulta de modelo de agente externo + verificación contra `models` tool y OpenCode docs V2 | Requiere implementación en setup.js y `.md`; versionar como cambio de package npm semver minor | 2027-02-10 | — |
| 2026-11-10 | Reglas de autonomía y límites | `adopted` | 3 reglas condensadas de 5 sugerencias externas: (1) autonomía intra-repo objetivo, (2) autorización explícita para writes fuera del repo (otros repos en projects/, archivos globales, backups no automáticos), (3) re-autorizar si cambia scope; backups de g360 setup autorizados por defecto. Se descartaron duplicados de reglas existentes (fail-closed, prohibición publish/push ya cubiertas por permisos JSON). | Recomendación de agente orquestador tras análisis comparativo con MULTIAGENTE.md existente; aprobación de ccusi en esta sesión | Entra en vigor inmediatamente tras merge; afecta comportamiento de todos los agentes | 2027-02-10 | ccusi |
| 2026-11-18 | Modelos EOL en agentes G360 | `adopted` | Se reemplazaron los modelos EOL `deepseek-v4.1-flash` (EOL desde 2026-11-16T08:00:00Z) por los modelos activos de la configuración global operativa en setup.js, opencode.json.template, README.md y los 6 archivos de agentes OpenCode, conservando las variantes `#none/#low/#high/#max` por rol. | deepseek-v4.1-flash EOL 2026-11-16; config global operativa | evitar fallo de subagentes por modelo retirado | 2027-05-18 | ccusi (aprobación usuario 2026-11-18) |
| 2026-11-19 | Waiver del gate reviewer, feat/proposer-evaluator | waived-pending | Reviewer no ejecutó: error "Insufficient balance" tras 8 intentos (~55 min). Revisión sustituta por sesión aislada. | ccusi |
| 2026-12-19 | Instalar sync-rules.ps1 y check-agents.mjs via setup | candidate | setup.js installSharedDocs agrega src/assets/harness/shared/sync-rules.ps1 -> ~/.agents/sync-rules.ps1 (generalizado con $env:USERPROFILE, sin C:\Users hardcodeado). Nuevo script scripts/check-agents.mjs (copia local ~/.agents/check-agents.mjs, misma lógica AGENT_FIELDS/--check/--fix/OPENCODE_DIR) + package.json script check:agents + tests scripts/check-agents.test.js y setup.test.js. | Tarea Q-009c (architect) | — | — | — |

## Matriz ADV-001..066 — Sincronización de assets de agentes (contrato v6)

| ADV | Tema | Estado | Resumen | Fuentes | Motivo / Nota | reviewBy | Decidió |
|-----|------|--------|---------|---------|---------------|----------|---------|
| ADV-054 | getHarnessInstallPlan único en harness-sync.js | adopted | `getHarnessInstallPlan` se define ÚNICAMENTE en `src/lib/harness-sync.js`; `agent-sync.js` importa, no reexporta. | Contrato de diseño v6 | Evitar duplicación de lógica del plan de instalación | 2027-01-15 | ccusi |
| ADV-055 | baseDir inyectable en funciones que escriben/verifican HOME | adopted | Toda función que toca HOME recibe `baseDir` inyectable. En `--json` o `CI=1` sin `--home`/`baseDir` → `HOME_REQUIRED` (FAIL, exit 2). | Contrato de diseño v6 | Autosuficiencia: tests y CI nunca leen HOME real | 2027-01-15 | ccusi |
| ADV-056 | Oráculo de EOL = `git check-attr eol` | adopted | No lectura naive de `.gitattributes`. Normalización LF es el mecanismo único; no se reescriben assets existentes por EOL. | Contrato de diseño v6 | Consistencia de EOL cross-platform | 2027-01-15 | ccusi |
| ADV-057 | setup.js NO instala check-agents.mjs en ~/.agents | adopted | Corregida la nota desactualizada en docs/decisions.md. setup.js no modela esa copia. | Contrato de diseño v6 | check-agents.mjs es un script de repo, no un asset instalado | 2027-01-15 | ccusi |
| ADV-058 | Pin de cardinalidad en harness-pin.json | adopted | `sharedDocs: 9`, `promptRoles: 10`, `promptBodies: 10`, `sharedInstalledAssets: 10`. | Contrato de diseño v6 | Sustituye hardcodear `promptRoles.length !== 10` | 2027-01-15 | ccusi |
| ADV-059 | HARNESS_SHARED_DOCS = 9 entradas ricas | adopted | 8 de `harness/shared/` + `MEMORIA.md` (src fuera de shared/); `AGENTS.md` con `preserveIfExists: true`, `userOwned: true`. `goldfish.ps1` condicional `platform: 'cline'` (10º asset, no cuenta en las 9). | Contrato de diseño v6 | Tabla única de docs compartidas | 2027-01-15 | ccusi |
| ADV-060 | getHarnessInstallPlan con 4 categorías | adopted | docs shared, platform files (opencode/kilo/cline), prompt bodies (catálogo, no se copian verbatim), configs USER_OWNED. | Contrato de diseño v6 | Plan versionado y verificable | 2027-01-15 | ccusi |
| ADV-061 | parseAgentFrontmatter con TextDecoder fatal | adopted | Decodifica `Buffer` exclusivamente con `new TextDecoder('utf-8', { fatal: true })`; tolera BOM y CRLF; strings crudos; `null` sin bloque `---`; throw `FRONTMATTER_INVALID_UTF8` solo si UTF-8 inválido. | Contrato de diseño v6 | Parseo determinista y seguro de frontmatter | 2027-01-15 | ccusi |
| ADV-062 | writeFileAtomic / writeFileWithBackup | adopted | `writeFileAtomic`: tmp-<pid>-<rand> + `fs.move`. `writeFileWithBackup`: copia a `.agents/.backup/<ts>/<relpath>` (no `.bak`). `EACCES`/`EBUSY` → `FILE_LOCKED` WARN. `.manifest.json` siempre vía `writeFileAtomic`. | Contrato de diseño v6 | Escritura atómica y backups únicos | 2027-01-15 | ccusi |
| ADV-063 | setup-manifest.js v2 plan-based | adopted | `SKIP_DIRS`/`.backup`, `SKIP_FILES`/`.manifest.json`, `SKIP_EXTENSIONS`/`.bak` desde módulo único. `createPlanManifest(baseDir, plan)` único escritor v2. `createManifest` walk-based deprecado. `verifyManifest` detecta v1 (`MANIFEST_LEGACY`) y v2 stale (`MANIFEST_INVALIDATED`). `USER_OWNED` excluido por archivo, drift → WARN nunca FAIL. | Contrato de diseño v6 | Manifiesto versionado y verificable | 2027-01-15 | ccusi |
| ADV-064 | setup.js inyecta baseDir, elimina backupExisting | adopted | `buildDefaultConfigs(baseDir)` reemplaza `HOME_POSIX`; `installSharedDocs` itera `HARNESS_SHARED_DOCS`; `backupExisting` eliminado; `setup` delega en `applyHome` sin recursión ni doble backup/manifest. | Contrato de diseño v6 | baseDir inyectable en todas las escrituras | 2027-01-15 | ccusi |
| ADV-065 | comando `agents-sync` con schema estable | adopted | `--check-repo`, `--check-home`, `--apply-home`, `--dry-run`, `--home`, `--json`. `agentsSync` retorna `Promise<number>` (0/1/2), nunca muta `process.exitCode`; `cli.js` lo asigna. `--json` emite schema v1 validable contra `agents-sync-report.schema.json`. | Contrato de diseño v6 | CLI de sincronización de assets | 2027-01-15 | ccusi |
| ADV-066 | Tabla de decisión canónica de códigos | adopted | 31 códigos enumerados (`OK`, `HOME_REQUIRED`, ..., `PRESERVED_USER_OWNED`) con condición, severidad, exit (0/1/2) y acción. `codes-closure.test.js` verifica cada fila y cada ruta de emisión. | Contrato de diseño v6 | Códigos sin ambigüedad ni duplicados | 2027-01-15 | ccusi |

