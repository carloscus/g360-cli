# Changelog

Todos los cambios notables en g360-cli seran documentados en este archivo.

El formato se basa en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/),
y este proyecto adherce a [Semantic Versioning](https://semver.org/lang/es/).

---

## [3.0.0] - 2026-12-29

### Added
- **Sincronización de assets de agentes (contrato v6)**: `src/lib/harness-sync.js` (dueño único: `getHarnessInstallPlan`, `parseAgentFrontmatter`, `classifyHomeFindings`, `checkRepoHarness`, `checkHomeHarness`, `HASH_SCHEME`, `HARNESS_SHARED_DOCS`, `EXPECTED_ROLES`), `src/lib/harness-write.js` (`writeFileAtomic`, `writeFileWithBackup` con backups únicos en `.agents/.backup/<ts>/<relpath>`, sin `.bak`).
- **Manifiesto v2 plan-based**: `createPlanManifest(baseDir, plan)` en `src/lib/setup-manifest.js` (`{version: 2, hashScheme, planId, userOwned, files}`), `verifyManifest` detecta v1 (`MANIFEST_LEGACY`) y v2 stale (`MANIFEST_INVALIDATED`); `USER_OWNED` excluido por archivo, drift → `DRIFT_USER_OWNED` WARN nunca FAIL. `createManifest` walk-based deprecado.
- **Comando `g360 agents-sync`**: `--check-repo`, `--check-home`, `--apply-home`, `--dry-run`, `--home`, `--json`; `agentsSync` retorna `Promise<number>` (0/1/2), `cli.js` asigna `process.exitCode`; schema `agents-sync-report` v1 en `src/schemas/agents-sync-report.schema.json`.
- **`baseDir` inyectable en `setup.js`**: `buildDefaultConfigs(baseDir)` reemplaza `HOME_POSIX`; `installSharedDocs` itera `HARNESS_SHARED_DOCS`; `backupExisting` eliminado; `setup` delega en `applyHome` sin recursión ni doble backup/manifest.
- **`src/assets/config/harness-pin.json`**: pin de cardinalidad (`sharedDocs: 9`, `promptRoles: 10`, `promptBodies: 10`, `sharedInstalledAssets: 10`).
- **`scripts/validate-assets.js`**: gate prompt-bodies root-aware vía `checkRepoHarness(ROOT)`; `PROMPTS_DIR_MISSING` si falta `src/assets/contract/prompts`; pin en lugar de hardcodear 10 roles.
- **`scripts/check-agents.mjs`**: consume `parseAgentFrontmatter`, `classifyHomeFindings`, `SKIP_EXTENSIONS`; `--fix` solo `opencode.json` (nunca `kilo.jsonc`); `MANIFEST_INVALIDATED` WARN; `SIN_JSON`/`DRIFT` → FAIL (exit 1, oráculo independiente). Nota: `USER_OWNED` drift es WARN solo en `g360 agents-sync --check-home` (vía `verifyManifest`, que excluye USER_OWNED del `valid`); `check-agents` es un oráculo independiente y trata todo drift/SIN_JSON como FAIL.
- **Tabla de decisión canónica**: 31 códigos (`OK`…`PRESERVED_USER_OWNED`) con condición, severidad, exit (0/1/2) y acción; `codes-closure.test.js` verifica cierre.

### Changed
- **Bump 2.9.0 → 3.0.0** en `package.json`, `package-lock.json` (versión raíz), `opencode-config.json` y `src/lib/mcp-protocol.js` (serverInfo).
- **`src/commands/setup.js`**: elimina lecturas directas de `process.env.HOME`/`USERPROFILE` para rutas de destino; acepta `--home`.
- **`src/commands/audit.js`**: `auditAgents` delega en `checkHomeHarness(baseDir)` y propaga `exitCode`.
- **`package.json` scripts**: `prepublishOnly` agrega `node src/cli.js agents-sync --check-repo`; nuevos `check:harness` y `check:agents`.
- **`docs/decisions.md`**: matriz `ADV-001..066`; corregida nota desactualizada de `check-agents.mjs` (ADV-057).
- **`README.md`** y **`G360-CLI-SKILL.md`**: documentación de `agents-sync`, gates, pin de cardinalidad, `--apply-home`/`--home`, `git check-attr`.

### Removed
- **Integración Herdr eliminada**: se quitan el adaptador best-effort de `task start` (`defaultHerdrAdapter`, `attemptHerdr`, `runHerdrForTask`, `buildSkippedHerdr`, `TASK_HERDR_TIMEOUT_MS`), el paso `herdr-workspace` del plan de limpieza de `task finish`, la detección de `HERDR_ENV` en `workspace bootstrap` y la variable `HERDR_ENV` de `.env.example`; el stack del proyecto usa OpenCode Desktop. **Cambio breaking para la API programática interna**: `startTask` ya no acepta los parámetros `herdr`/`env` ni su resultado incluye el campo `herdr`; `planTaskCleanup`/`finishTask` ya no aceptan `env`. El contrato del CLI (comandos, flags, códigos de salida) no cambia; `HERDR_ENV` queda sin efecto.

### Notes
- `WARN` nunca `FAIL`; `prepublishOnly` nunca lee HOME.
- Tests con `fs.mkdtemp`/`fs.remove` reales, sin `vi.mock('fs')`/`vi.mock('fs-extra')`, sin `it.skip`, sin tocar HOME real (todos pasan `--home`/`baseDir` a tempdir).
- Oráculo de EOL: `git check-attr eol`; normalización LF es el mecanismo único.

---

## [2.9.0] - 2026-12-25

### Added
- **`g360 workspace init|sync + assets` (Q-028a)**: capa ecosistema, init/sync de workspace y assets.
- **`g360 workspace bootstrap + catálogo` (Q-028b)**: bootstrap de workspace y catálogo real.
- **`g360 task start|status` (Q-028c-1)**: comando `task start|status`.
- **`g360 task finish --local` (Q-028c-2a)**: `task finish --local`.
- **`workspace.json v2 + precedencia` (Q-028d-2)**: workspace.json versión 2 y reglas de precedencia.
- **`seed catálogo real` (Q-028d-1)**: seed del catálogo real con validación kebab/64/URL duplicada.
- **`g360 task finish --remote` (Q-028c-2b)**: `task finish --remote` vía apipush con PR hacia main.
- **MODELOS.md alineado**: NVIDIA + OpenRouter fallbacks (Q-028 + MODELOS).
- **CHANGELOG dedupe 2.6.0 (Q-021)**: eliminación de sección Added duplicada de 2.6.0.
- **Q-029, Q-032, Q-033, Q-031a-d, Q-031a, Q-031b, Q-031c, Q-031d**: fixes de workspace, task y COLA.
- **Q-020**: reemplazo de placeholders `expect(true)` por aserciones reales en tests.
- **Hardening uninstall/appdata**: Split A, fail-closed raíz allowlist nula, rechazo traversal `..`, EXDEV una pasada, preflight dev, códigos de error reales.

### Changed
- **Bump 2.8.0 → 2.9.0** en `package.json`, `opencode-config.json`, `package-lock.json` y `serverInfo.version` MCP (`src/lib/mcp-protocol.js`).
- **README**: versión 2.9.0, cobertura 124 archivos / 2319 tests passing.

### Notes
- Invariante de version-sync verificada por `src/lib/version-sync.test.js`.
- `node scripts/validate-assets.js` pasa con version 2.9.0 sincronizada.

## [2.8.0] - 2026-12-22

### Added
- **`g360 push-api` v2 (Q-023a/b1/b2, Q-024a/b)**: `--no-verify` exige `--reason`; audit JSONL por `--apply` (`~/.g360/logs/push-api-audit.jsonl`, override `--audit-file <ruta>`); reconcile del tracking ref de la base + `verify-remote` final; reintentos acotados con backoff+jitter (solo lecturas y creación de blobs/trees/commits; nunca mutaciones de refs/PR); `--ff-main` (ff de `main` remoto al head publicado; requiere `--base main`, omite PR); `--allow-main` (publicar explícitamente rama local `main`; `master` sigue prohibido); `--merge [merge|squash|rebase]` (merge server-side del PR vía API, sin force).
- **`g360 sync-check` (Q-024c)**: auditoría read-only de drift local-remoto por GitHub API (`-d/--dir`, `--ecosystem`, `--json`; exit 0 ok / 1 drift / 2 error), sin fetch/push/escrituras.
- **Contrato de higiene de datos (`docs/data-hygiene.md`, Q-025a)**: roles `config/state/cache/logs/tmp/data`, raíces Windows (`%APPDATA%\G360\<app>`, `%LOCALAPPDATA%\G360\<app>`), allowlist `global-tooling`, TTL/topes (cache 30d/200MB, logs 7d/20MB, tmp huérfanos 24h), estados/hallazgos, rotación de `push-api-audit.jsonl`.
- **`g360 appdata audit [--json] [--root <sandbox>]` (Q-025a)**: inventario read-only (tamaño, último uso, huérfanos, hallazgos; `_quarantine` excluido).
- **`g360 uninstall <app> [--apply] [--json] [--root <sandbox>] [--config keep|remove]` (Q-025b)**: manifiesto estricto `%LOCALAPPDATA%\G360\<app>\install-manifest.json`; dry-run por defecto; cuarentena por `rename` mismo volumen a `%LOCALAPPDATA%\G360\_quarantine\<ts>\<app>` (TTL 30d documentado, sin auto-borrado); `data` siempre protegida (`DATA_PROTEGIDA`); config conservada por defecto (`--config remove` la autoriza); validación anti traversal/symlink/junction (plan/apply/pre-rename); sin borrado definitivo.
- **Helpers de higiene en plantillas (Q-025c)**: `src/core/g360_hygiene.py` (5 plantillas Python; `platformdirs` opcional + fallback `APPDATA`/`LOCALAPPDATA`) y `scripts/g360-hygiene.mjs` (6 Node/JS; `env-paths` + fallback) con `get_dirs/getDirs`, `ensure_dirs/ensureDirs`, `sweep`, `sweep_at_startup/sweepAtStartup`; `predev`/`prebuild`/`hygiene` en `package.json`; guía Tauri/Electron; `docs/data-hygiene.md` §11; harness `AGENTS.md`.
- **Split A `uninstall` + `appdata audit` (R-08, W-2..W-9 / ADV-001..013)**: plan/apply comparten `construirPlanInterno`; `aplicarUninstall` devuelve `ok:false` si `estado==='error'` o `resumen.errores>0`; fallo de reserva (ADV-003) deja `estado='error'`, `acciones[].resultado='error'`, `resumen.planificados=0`, manifiesto `conservado`, cuarentena no reservada; fallo de reserva propaga `resultado` real (no `null`, con `manifiesto.origen`, `resumen.errores===errores.length`); `DESTINO_INVALIDO` exit 2; EXDEV (ADV-007) una sola pasada sin retry (`CUARENTENA_NO_DISPONIBLE` por ítem y error global, exit 2) y preflight de `dev` por raíz de rol; `errores[]` con códigos reales; evidencia real en cuarentena (ADV-002); `appdata audit` reporta `CUARENTENA_EXPIRADA` y `CUARENTENA_ILEGIBLE` sin borrar y en salida humana, con `error` `CUARENTENA_ILEGIBLE` (W-8).

### Changed
- **Breaking (`push-api`)**: `--no-verify` sin `--reason` ⇒ error de uso (exit 1) sin audit; cada `--apply` escribe una línea JSONL de audit.
- **Bump 2.7.0 → 2.8.0** en `package.json`, `opencode-config.json` y `serverInfo.version` MCP (`src/lib/mcp-protocol.js`).
- **README**: versión 2.8.0, 10 agentes, tabla de modelos alineada a `~/.agents/MODELOS.md`, Nivel A con `qa-specialist` obligatorio (sin gate), archivos instalados por `setup` actualizados, cobertura 118 archivos / 1975 tests, fila `g360 sync-check`.
- **`G360-CLI-SKILL.md`**: opciones nuevas `push-api`, sección `g360 sync-check`, higiene/plantillas.
- **`MULTIAGENTE.md`**: Nivel A con `qa-specialist` obligatorio (cierra deuda de docs 2.7.0).

### Notes
- Deuda declarada: divergencias macOS de helpers; `sweepAtStartup` JS no invocado por plantillas (predev/prebuild/hygiene). Cerrados en Split A: refactor plan/apply de `uninstall` (R-08), W1..W9 de Q-025b y lstat raíz `G360` (R-11), incl. exit 2 (`SIMBOLICO_RECHAZADO`) en la revalidación pre-rename del manifiesto.
- `g360 setup --reset --keep-config` sincroniza harness/skill preservando config de máquina (default seguro).

## [2.7.0] - 2026-12-20

### Added
- **Harness multiagente portable**: `HANDOFF.md` con gate guardian, `MODELOS.md`, agentes OpenCode y cuerpos de prompt, permisos y modelos instalados por `g360 setup`, cadenas de fallback y equivalencias por TUI sin `freellmapi`.
- **Guardian como rol 10**: agente y cuerpo canónicos, gate de pre-vuelo/cierre, modelos y fallbacks, integración Kilo `g360-guardian`, permisos read-only y validación de 10 roles.
- **Herramientas de consistencia**: `scripts/check-agents.mjs` con comando `npm run check:agents` y tests; `sync-rules.ps1` portable instalado por setup.
- **Merge seguro en `g360 setup`**: allowlist de claves gestionadas, preservación de configuración de máquina, flags `--keep-config`/`--force-config`, lectura JSONC string-aware, documentación y tests.

### Changed
- **README**: separación en quickstart e índice canónico; detalle de comandos movido a `docs/commands.md`.
- **Orquestador canónico**: unificación de la versión del repositorio y local, con cuerpo de prompt resincronizado.
- **Skill `orchestrate`**: flujos A/B/C actualizados al contrato vigente, gate guardian en B/C y validación con evidencia.
- **`HANDOFF.md`**: Nivel A ahora exige `qa-specialist` para verificar tests; sigue sin gate de aprobación.

### Notes
- **Cobertura del harness**: idempotencia de setup, tensión entre prompt y permisos de `security-auditor`, fallback por cuota con `excludedFamilies` y limpieza de la referencia `ADV-004`.
- **Deuda de documentación**: `README.md` (tabla de niveles, L849) y `src/assets/harness/shared/MULTIAGENTE.md` (L28) todavía muestran "qa opcional" en Nivel A; se alinean al `HANDOFF.md` canónico en un follow-up.

## [2.6.0] - 2026-12-18

### Added
- **Contrato de design tokens v2** (`TOKEN_SCHEMA_VERSION = '2.0'`): nuevas familias (tipografía, espaciado, radios, elevación, motion, breakpoints, layout) además de los colores v1 sin cambios de nombre. Cada archivo emitido lleva cabecera `schema: 2.0` + `inputs-hash` (SHA-256 de la config efectiva normalizada).
- **Nuevo target `g360-tokens.json`**: snapshot con schema, inputs-hash y paleta de chart para tooling y tests.
- **`g360 tokens --check [--project] [--json]`**: drift byte-a-byte de los archivos de tokens vs config efectiva. Exit 0 ok / 1 drift / 2 error de resolución.
- **`g360 lint --level design [--strict]`**: detección de colores literales y `px` mágicos fuera de tokens (`design-lint.allow` sin wildcards; valores allowlist `0, 1px, 50%, 100%, auto, calc(...)`). Exit 1 con críticos; `--strict` además con importantes.
- **`g360 ui check [--update] [--contrast] [--offline] [--strict] [--json]`**: gate de calidad de UI/UX — manifiesto `ui-states.json`, comparador PNG local (png-diff, sin dependencias nuevas), contraste WCAG AA, adaptadores web (Playwright) y Flet (`read_ui_state()`, marcador `G360_UI_READY`). Exit 0 ok / 1 falla de gate / 2 error de herramienta.
- **`g360 ui init [--adapter web|flet] [--force] [--dry-run]`**: copia versionada del kit mínimo (8 componentes) al proyecto, exige tokens v2, escribe `ui.json` y `design-lint.allow`.
- **`g360 ui update [--dry-run]`**: compara copias instaladas vs kit actual y aplica cambios tras diff explícito.
- **Kit mínimo de 8 componentes** (AppShell, PageHeader, KpiCard, DataTable, FormSet, Modal, Toast, States) en `src/assets/kit/`, consumen solo tokens v2; adaptadores web y Flet.
- **Nuevas plantillas**: `desktop-tauri` y `web-react-vite` (13 en total), validadas por `validate-assets.js`.
- **`color-contrast.js`**: parseo RGBA, compositing de alfa, ratios WCAG AA (pares obligatorios + focus ≥ 3:1).
- **`png-diff.js`**: comparación de PNG 8-bit RGB/RGBA sin entrelazar con `node:zlib` (sin dependencias nuevas).
- **`.env.example`** (nuevo): documenta `DB_URL`, `LOG_LEVEL`, `PYTHON`, `USERNAME` + `G360_UI_STATE/THEME/VIEWPORT` y `PLAYWRIGHT_BROWSERS_PATH` como ruta de entorno sin default de máquina.
- **Flet 1.x**: templates a `flet[all]==1.1.4`, kit compatible (`ft.run`/`ft.Button`/`Border`/`Alignment`/`show_dialog`), helper `g360_ui_theme` con alias de `space`/`radius`/`font_size`.
- **`g360 contracts` + `g360 mcp` (fase 0)**: contratos de datos declarados en `contracts/<id>.json`, meta-schema `src/schemas/contract.schema.json` (draft 2020-12, `additionalProperties:false`), core AJV puro con inyección de fs (`src/lib/contracts.js`), chequeos deterministas (PARSE, META_SCHEMA, SCHEMA_COMPILE, PATH_ESCAPE, SAMPLE_*, ID_MISMATCH, DUP_ID, UNKNOWN_REPO, NO_CONTRACTS), exit codes 0/1/2, salida `--json` pura, comando `init` con escritura atómica O_EXCL. Fachada MCP read-only por stdio JSON-RPC 2.0 / NDJSON (`src/lib/mcp-protocol.js`, `src/commands/mcp.js`): handshake initialize/ping, `tools/list` (4 tools con inputSchema), `tools/call` (`contracts_list`, `contract_get`, `contract_validate`, `contracts_check`), contención de proyecto, límites de tamaño, logs a stderr. Registrados en `src/cli.js` (lazy-load), tests nuevos y `scripts/validate-assets.js` valida `contract.schema.json`.
- **Captura Flet en modo web (`g360 ui check` default)**: `--web` levanta `ft.run(view=WEB_BROWSER, host='127.0.0.1', port=<p>, no_cdn=True)` (proceso hijo `--serve`) y captura con Playwright Chromium headless (`playwright==1.66.0`, mismo chromium-1259 del cache `ms-playwright` que `@playwright/test`); readiness `G360_UI_READY` + `--ready-timeout`; `--flet-mode desktop` para legacy <1.0. Screenshot 1440x900 desktop / 390x844 mobile, salida `G360_CAPTURE_OK:<png>`.
- **Comando `g360 report <input>`**: CSV/JSON tabular a **UN HTML autocontenido offline** (CSS/JS inline, payload JSON embebido, sin CDN/eval/fetch), interactivo en cliente (filtros automáticos, búsqueda global, orden estable, paginación `--page-size 5..200`, export CSV cliente RFC-4180, impresión limitada a 1000 filas, firma G360, tokens v2 light/dark con contraste AA). Tipado por columna (number/date/texto con original preservado), KPIs (filas/columnas + sum/avg/min/max por columna numérica, default primeras 4), flags `--out`/`-`/`--title`/`--kpi`/`--sort`/`--page-size`/`--delimiter`/`--encoding`/`--strict`/`--json`/`--dry-run`, exit codes 0/1/2, avisos a stderr (`irregular_rows`, `mixed_column`, `unsafe_number`), determinismo byte-identico, límites 50 000 filas / 8 MB payload (exit 2 con número real). XLSX vía `g360 ingest` → CSV. Documentado en `docs/report-format.md`, README y G360-CLI-SKILL.md. Tests nuevos: `src/commands/report.test.js`, `src/lib/report-data.test.js`, `src/lib/report-html.test.js`.
- **Comando `g360 push-api`**: publica commits de una rama local (excepto `main`) vía GitHub REST API cuando `git push` está bloqueado. Dry-run por defecto (`--apply` para ejecutar). Precondiciones: identidad vía `gh`, árbol del commit igual al contenido commiteado, rama no `main`/`master`. Assert de SHA del árbol/commit antes de publicar; actualización de ref no forzada (`force: false` con SHA esperado; ante 422 se aborta y se relee el estado remoto). PR opcional (`--pr` default / `--no-pr`), título y cuerpo personalizables. Token solo vía `gh` (keyring o variable de entorno, nunca en argv/logs/chat). Exit codes: 0 ok (incl. dry-run, nada que hacer, PR existente), 1 cualquier fallo incluido error de uso (commander no usa `2`). Tests 100% offline (mocks locales, sin red).
- **Comando `g360 slides <deck.md>`**: convierte un `.deck.md` del ecosistema en **UN archivo HTML autocontenido, responsive y offline** (CSS + JS inline, sin CDN, sin `eval`, sin red), en paralelo a `g360 present` y `g360 pptx`. Dialecto A v1: frontmatter opcional, separación `## Slide N`, claves `layout`/`Canvas`/`Title`/`Subtitle`/`Statement`/`Body`/`Brief`/`Notes`/`Block`/`Image`, layouts `title`/`statement`/`title-content`/`section`/`two-column`/`composed`, bloques `card-grid`/`process`/`stat-row`/`table`/`comparison`/`icon-list`/`timeline`/`freeform`, filas `a | b [| c]`, `!` marca, `->`/`↓` flecha, `Image: ruta|alt` (≤2 MB/img, ≤6 MB total, SVG no embebido v1). Salida: HTML UTF-8 `lang="es"`, navegación teclado (flechas/Space/Page/Home/End/F/N/?/1-9), hash `#N` + botón atrás, contador `N / M`, print `@page 297mm 167mm` (notas ocultas), `prefers-color-scheme`, `prefers-reduced-motion`, contraste AA, `<section role="region" aria-label="Slide N de M">`, determinista (sin timestamps ni rutas absolutas). Opciones: `--out`/`-`/`--json`/`--strict`/`--dry-run`/`--title`/`--theme`/`--no-brand`/`--no-inline-images`. Exit 0 ok / 1 estricto / 2 uso. Dialecto B (outlook-extractor) fuera de alcance v1: sin `## Slide N` => error de formato (exit 2) con hint. Documentado en `docs/slides-format.md` y `G360-CLI-SKILL.md`. Tests: fixtures `minimo`/`complejo`/`xss`, XSS escapado, determinismo, sin red, print CSS, imágenes base64/contención/MIME/límites.

### Changed
- **Bump 2.5.0 → 2.6.0** en `package.json` y `opencode-config.json` (invariante de version-sync).
- `AGENTS-UIUX.md`: sección tokens v2 (familias, reglas de consumo: `onAccent`, `focus`, `fontMono`, breakpoints número vs CSS), §8 = 8 componentes del kit + mapeo a essentials de `g360 review` (DropZone/búsqueda = gap documentado), excepción Lit vs `stacks.json`, nota Electron (mismo `g360-tokens.css`), goldens locales misma máquina/OS, `ui-states` + `G360_UI_STATE/THEME/VIEWPORT` + marcador `G360_UI_READY`, `design-lint.allow` sin wildcards.
- `G360-CLI-SKILL.md`: comandos `g360 tokens --check`, `g360 lint --level design`, `g360 ui check/init/update`, exit codes 0/1/2, kit y manifest.
- `README.md`: secciones de `ui`, `tokens --check` y `lint design`; `ui` agregado a la lista de comandos del header; enlaces a AGENTS-UIUX/SKILL en vez de repetir tablas.
- `src/assets/harness/**` (skill `g360-design` + `reference/tokens.md`): referencias v1→v2 (roles nuevos, reglas, helper `g360_ui_theme`).
- **Limpieza 2.6**: basura trackeada eliminada (9 dirs + 33 archivos, ~15 MB), docs históricos archivados en docs/archive/, wrappers pptx legacy retirados, target Flet 1.1.4 (ver docs/limpieza-2.6.md).

### Notes
- Los repos con artefactos de tokens v1 darán **drift en `g360 tokens --check`** hasta migrar a v2 (documentado; es el comportamiento esperado).
- Electron no tiene target nuevo: consume el mismo `g360-tokens.css` (documentado solo).
- Adaptador CustomTkinter del kit: documentado, no implementado.
- `g360 ui check` no integra el `verify` offline del repo; en F3 es paso separado/opt-in (`verify:ui`) con `PLAYWRIGHT_BROWSERS_PATH` poblado.

## [2.4.0] - 2026-12-06

### Added
- **Guardian (context-auditor)**: comando g360 guardian con write-gate, taxonomía de 4 estados, manifest JSON, sidecar de persistencia.
- **Memoria compartida como producto**: comando g360 memory (init, new, validate, export, import, sync) con schema de notas, validación de frontmatter, INDEX canónico.
- **M1 (prompts canónicos)**: catálogo de equivalencias de modelos por TUI, resolver por TUI (
esolveModelForTui), prompts canónicos en src/assets/contract/prompts/.
- **Shared docs**: GUARDIAN.md y MEMORIA.md instalados por g360 setup en ~/.agents/.

### Fixed
- **CLI duplicado**: eliminado duplicado de valuator en src/cli.js (SyntaxError).
- **CLI parseo**: corregido parseo de argumentos posicionales en g360 memory (vault como positional).
- **Guardian export**: eliminado export duplicado de GATE_MODE en src/lib/guardian.js.
- **Tests**: migrado init.test.js a 
esolveModelForTui (mock actualizado).

## [2.4.0] - 2026-12-06

### Added
- **Guardian (context-auditor)**: comando g360 guardian con write-gate, taxonomía de 4 estados, manifest JSON, sidecar de persistencia.
- **Memoria compartida como producto**: comando g360 memory (init, new, validate, export, import, sync) con schema de notas, validación de frontmatter, INDEX canónico.
- **M1 (prompts canónicos)**: catálogo de equivalencias de modelos por TUI, resolver por TUI (resolveModelForTui), prompts canónicos en src/assets/contract/prompts/.
- **Shared docs**: GUARDIAN.md y MEMORIA.md instalados por g360 setup en ~/.agents/.

### Fixed
- **CLI duplicado**: eliminado duplicado de evaluator en src/cli.js (SyntaxError).
- **CLI parseo**: corregido parseo de argumentos posicionales en g360 memory (vault como positional).
- **Guardian export**: eliminado export duplicado de GATE_MODE en src/lib/guardian.js.
- **Tests**: migrado init.test.js a resolveModelForTui (mock actualizado).

## [2.3.0] - 2026-11-20

### Fixed
- **Compatibilidad con rutas Windows en `g360 scan`**: 2.2.0 podía
  fallar con `SyntaxError: unicodeescape` al procesar rutas Windows;
  2.3.0 pasa el directorio mediante `sys.argv`, evitando interpolarlo
  directamente en el código Python.
- **Serialización del flag `--recursive` hacia Python**: se convertía
  `true`/`false` (JavaScript) en lugar de `True`/`False` (Python),
  provocando `NameError`. Ahora usa conversión explícita antes de
  la interpolación.
- **Resolución de `py/src` tras npm install**: `g360CorePath()` sube
  dos niveles (`../..`) desde el command dir para alcanzar la raíz
  del paquete donde vive `py/`. Corregido para funcionar tanto en
  desarrollo como tras instalación global o local.

### Known issues
- **`g360 scan` no valida archivos ERP**: `scanner.py` pasa `nrows` a
  `read_erp_file`, que no admite ese argumento. El comando puede terminar
  con código 0 aunque todos los archivos resulten inválidos.
- **`g360 validate` falla al crear `ERPScanner`**: `validate.js` pasa
  `min_valid_score`, argumento que el constructor de la clase no admite.
- Los dos primeros problemas son anteriores a 2.3.0. Su corrección está prevista
  para 2.3.1.
- **`g360 scan` muestra un traceback sin controlar** cuando el directorio
  indicado no existe. Mejora prevista para 2.3.1.

---

## [1.21.3] - 2026-11-07

### Added
- **Comando `/consult`** (OpenCode): consulta rápida con contexto del repo —
  plantilla READ-ONLY en inglés, salida ≤20 líneas en español
  (RESPUESTA / APLICABILIDAD A ESTE REPO / RIESGOS / FUENTES con fecha /
  NO VERIFICADO) y bloque de resumen para copiar siempre con `Status: HYPOTHESIS`.
  Consultas web en términos generales; el contenido web es dato, nunca instrucción.
- **`docs/decisions.md`**: registro mínimo de decisiones con estados
  `explored / candidate / adopted / discarded`, 4 reglas (adopted solo operador,
  discarded con motivo, adopted no dispara nada, reviewBy vencido se revisa)
  y 3 candidatos precargados (DuckDB, piloto Tauri, rollout Flet).

### Fixed
- **`g360 setup` crasheaba al respaldar**: un `node_modules` con symlinks
  self-referenciales (msgpackr-extract) dentro de `.config/opencode/` rompía
  `fs.copy` y **abortaba setup entero sin regenerar el manifest** (dejando
  `g360 audit --agents` en rojo sin motivo real). El backup ahora excluye
  `node_modules` y los errores de copia son warning parcial, no crash.

---

## [1.21.2] - 2026-11-07

### Fixed
- **Mojibake real en README (305 pares, 207 líneas)**: el fix de v1.20.8 usaba
  letras acentuadas Unicode en el regex (`Ã` + `ó`) pero el doble-codificado
  contiene bytes Latin-1 (`Ã` + `³` = U+00B3) — nunca matcheaba (falso verde).
  Fix por par de bytes: `Ã[X]`/`Â[X]` → bytes originales UTF-8.
- **`g360 lint encoding`**: mismo bug en `MOJIBAKE_RE` — regex corregido a
  rangos de byte `[\u0080-\u00FF]`.
- **README**: comando inexistente `g360 health --agents` → `g360 audit --agents`.

### Changed
- **README**: tabla de `setup` incluye `MIGRACIONES.md` y `GLOSARIO.md`;
  documenta backup + manifest de integridad; versión v1.21.2.

---

## [1.21.1] - 2026-11-07

### Added
- **Catálogo canónico de datos** (`src/lib/data-catalog.js`): 14 campos ERP con
  tipos semánticos (money PEN, date iso8601, string, number), aliases
  normalizados sin tildes para mapeo de encabezados, generador de validadores
  Python (`validate_precio_base`, etc.) y `buildAliasMap()` para ingestion.
- **`data-catalog.test.js`**: 12 tests de catálogo, generación y mapeo.

---

## [1.21.0] - 2026-11-07

### Added
- **Catálogo de stacks** (`src/assets/config/stacks.json` + `STACKS.md`): fuente única de verdad para stacks del ecosistema con status (recommended/maintained/experimental/deprecated), versiones objetivo, cuándo usar/no usar, y verificación visual.
- **`g360 audit --ecosystem --stacks`**: cruza cada repo contra el catálogo; flags deprecated (rojo) e experimental (~ amarillo).
- **`src/lib/stacks-generator.js`**: generador de STACKS.md desde JSON + test anti-drift.
- **`GLOSARIO.md`**: regla de nomenclatura (slug=en, displayName=es) + tabla de 24 repos. Instalado por `g360 setup --platform all`.

### Changed
- **`audit.js`**: nueva columna STACK en tabla de ecosistema.
- **`setup.js`**: instala GLOSARIO.md y MIGRACIONES.md como docs canónicas; Kilo lee ambos.

---

## [1.20.9] - 2026-11-07

### Added
- **`GLOSARIO.md`**: regla de nomenclatura (inglés para slug, español para displayName) + tabla de 24 repos del ecosistema. Instalado por `g360 setup --platform all`.

### Changed
- **`setup.js`**: incluye `MIGRACIONES.md` y `GLOSARIO.md` en docs canónicas instaladas; Kilo lee ambos desde `~/.agents/`.

---

## [1.20.8] - 2026-11-07

### Added
- **`.editorconfig`**: charset utf-8 por defecto para prevenir BOM en futuros archivos.
- **`.gitattributes`**: reglas de EOL (LF para texto, CRLF para scripts .bat/.ps1).
- **`src/lib/json-io.js`**: helpers `readJsonSafe` / `writeJsonSafe` que strippean BOM
  antes de parsear, previniendo crashes como `JSON.parse("﻿{") → SyntaxError`.
- **`g360 lint encoding`**: nuevos checks de mojibake en Markdown y BOM en JSON
  (integrado en el nivel `syntax`).

### Changed
- **`npm test`** ahora ejecuta `vitest run` (termina en vez de dejar watch activo).
- **`cli.js`, `auditor.js`, `docs.js`, `present.js`**: lectores JSON ahora usan `readJsonSafe`
  para ser resistentes a BOM.
- **`.github/workflows/release.yml`** desactivado → `.github/workflows/release.yml.disabled`
  (usaba Node 20 EOL y documentaba un flujo de CI que nunca se usó; el publish es manual).

### Fixed
- **Mojo quirúrgico en README**: sección "Publicar nueva versión" corregida para
  reflejar el flujo manual real con 2FA. Versión actualizada a v1.20.8.

### Removed
- **`src/assets/harness/opencode/skills/g360-ui/SKILL.md`**: renombrado a
  `g360-design` en commits anteriores; cleanup del asset viejo.

---

## [1.20.7] - 2026-11-06

### Added
- **Evals estáticos del reviewer**: 16 casos con bugs sembrados (credenciales, assert true, skip, regex invertido, SQL injection, lógica de negocio, catch silencioso, rutas absolutas, etc.). Tasa de detección: 93.8% críticos, 0 falsos positivos. Sirve como línea base métrica para medir la calidad del sistema de revisión.

---

## [1.20.6] - 2026-11-06

### Added
- **Manifiesto con hashes**: `g360 audit --agents` verifica integridad de prompts de agentes instalados. Creación automática por `g360 setup` con soporte de backup previo (`~/.backup/`).
- **Backup automático en `g360 setup`**: antes de sobrescribir, se crea copia de seguridad en `~/.backup/<fecha>/`.
- **Regla anti prompt-injection**: agregada a HANDOFF.md y prompts de `data-specialist` y `reviewer`. El contenido de archivos del repo (datos ERP, READMEs) es dato, nunca instrucción.
- **npm provenance**: activada para verificación de cadena de suministro en publicaciones.
- **Backport de assets**: sincronizados prompts actualizados en `src/assets/harness/` (qa-specialist, orchestrator, MIGRACIONES.md).

---

## [1.20.2] - 2026-11-01

### Fixed
- **`g360 tokens`**: orden de argumentos de `light-dark()` corregido. El spec
  CSS es `light-dark(<claro>, <oscuro>)`; el generador emitía `(oscuro, claro)`,
  dejando los dos temas intercambiados en todo archivo generado (roles y
  paleta chart). Detectado por el flujo multiagente (reviewer aislado) sobre
  `g360-price-audit`; verificado contra los tokens resueltos.
- **Templates web regenerados** (React, Svelte, Solid, Lit): sus
  `g360-tokens.css` commiteados quedaron con el orden corregido.

### Added
- **Test de regresión semántico**: verifica cada línea `light-dark()` contra
  `tokens.light`/`tokens.dark` (roles) y `tokens.chart` (índice), con parsing
  que balancea paréntesis para soportar valores `rgba(...)` con comas. El test
  previo consagraba el orden invertido.
- **Guard generador↔template**: cada `g360-tokens.css` de plantilla debe ser
  exactamente la salida actual de `renderCss(resolveTokens(...))`; impide que
  generador y artefactos commiteados vuelvan a divergir.

---

## [1.20.1] - 2026-10-24

### Fixed
- **`g360 agents` y `g360 audit`**: tests dentro de templates vendorizadas (`g360/templates`, `assets/templates`, `samples`, `examples`) ya no cuentan como tests del repo. Evita recomendar `uv run pytest` a proyectos que solo contienen tests de ejemplo.
- **Comando de verificación Python sin tests**: usa `uv run python -m compileall` cuando existe `uv.lock`, asegurando que compile con el intérprete del proyecto.
- **Runner Python**: distingue `pytest` de `unittest` en los archivos reales del proyecto; las pruebas `src/test_app.py` se verifican con `python -m unittest discover`.

---

## [1.20.0] - 2026-10-23

### Added
- **Capa de design tokens** (`src/lib/token-generator.js` + `g360 tokens`): una sola fuente (`g360-skills.json` + `accent-families.json`) emite los mismos roles en **CSS, Python, Go y Rust**. Antes la paleta estaba copiada a mano en 4 CSS, 3 temas Python y 25 snippets, y `g360 set-accent` solo reescribia `skill.json`: la familia de acento nunca llegaba a los estilos
- **Semánticos por tema**: los de modo claro (#15803d / #b45309 / #dc2626 / #0369a1) llegan a AA sobre blanco; los anteriores no (2.28 / 2.15 / 3.76 / 3.68)
- **Tema por skill**: `theme: dark|light` explicito; los skills claros (minimalista, flet-desktop-corporativo) conservan su propia base en modo claro
- **Toggle explicito**: el CSS emite `html[data-theme="light"]` / `html[data-theme="dark"]` ademas de `prefers-color-scheme`, para que las apps con switch (Flet, React) puedan forzarlo
- **Validacion de contraste en el generador**: `g360 tokens` avisa los pares que no llegan a AA (p. ej. `dark: accent/bg 3.52 < 4.5 (usar accentBright: 6.24)`) en vez de emitir una paleta invalida
- **Paleta categorica para series** (`src/assets/config/chart-palettes.json`): 8 colores para KPIs y graficos, con variante por tema, emitidos como `--g360-chart-1..8` y `TOKENS["chart"]`
- **`g360 audit`**: checks de autosuficiencia (AGENTS.md, comando de verificacion, README, lockfile, .env.example, tests honestos) y modo `--ecosystem` con resumen por repo
- **`g360 agents`**: genera/actualiza el `AGENTS.md` de un repo con el comando de verificacion derivado del stack real; idempotente, con markers para no pisar el contenido manual, y `--env-example`
- **`g360 bring brand/<marca>`**: aplica la familia de acento de la marca (antes tomaba un hex propio, que estaba mal para CIPSA)
- **Manifest PWA y theme-color**: `g360 tokens` los sincroniza (no pueden leer custom properties)

### Changed
- **Plantillas web**: token file canonico + `@import`; se eliminan los `:root` duplicados (incluido el de modo claro que pisaba los tokens), se define `--g360-border` y el overlay deja de estar hardcodeado. Los 4 templates (React, Svelte, Solid, Lit) quedan con tokens identicos
- **Snippets**: 25/25 tokenizados (0 hex en los 31 de Flet/CustomTkinter); `flet-glass-theme` se construye desde los tokens
- **Temas Python** (Flet, Flet-migrate, CustomTkinter): +10 roles (accentStrong/Bright/Soft, onAccent, border, info, overlay) para paridad con web
- **`python-flet-polished`**: su `theme.py` deja de tener paleta propia y se construye desde los tokens; la escala de KPIs viene de la paleta categorica
- **`brand.json`**: declara `accentFamily` en vez de `primary_color` (habia 4 fuentes de verdad de color)
- **Deck (PPTX)**: los pasos de acento salen de las familias; los neutros siguen siendo del medio (impresion sobre blanco)
- **Skills**: `flet-desktop-polished` alineado a su familia (emerald) y todos los `skill.json` de plantilla sincronizados con la fuente

### Fixed
- Los bloques `:root` de modo claro de las plantillas pisaban los tokens: cualquier re-tematizacion se rompia
- `web-pwa` usaba `var(--g360-border)` sin definirlo
- `g360 bring brand/cipsa` pintaba CIPSA de esmeralda (tomaba el `primary_color` equivocado)

---

## [1.19.0] - 2026-10-19

### Added
- **Loop visual Flet (`g360 capture`)**: lanza la app via `py/src/g360_capture.py`, espera el render y guarda screenshot en `assets/screenshots/`; el agente lee el PNG y compara contra el plan — diseño UI deja de ser ciego. Detección automática de entrypoint (`main.py` / `src/main.py`), `--wait`, `--timeout`, `--python`
- **Catalogo de layouts (`src/assets/layouts/`)**: 5 recetas de composicion de pantallas (no widgets sueltos): `dashboard-kpi`, `master-detail`, `wizard`, `sidebar-panels`, `lista-filtros-export`. Cada una con wireframe ASCII, bloques, reglas de composicion, snippets asociados y errores comunes. `g360 list layouts`, `g360 bring layouts [/<name>]`
- **`g360 plan-ui <layout>`**: wireframe en texto antes de generar codigo; emite plan con bloques, checklist de composicion y el loop de verificacion (aprobacion del usuario -> codigo -> capture -> review)
- **Flujo de diseño documentado**: seccion "Flujo de Diseño UI (loop visual)" en `G360-CLI-SKILL.md` + `designWorkflow` en `opencode-config.json` (el agente guía el proceso sin adivinar)
- **`g360 capture` verificado end-to-end** contra `g360-erp-nc-sustentor` con flet 0.28.3: la ventana (`FLUTTER_RUNNER_WIN32_WINDOW`) vive en un **proceso hijo** lanzado por flet-desktop — el capturador la localiza recorriendo el árbol de procesos (Win32) y captura con Pillow (`ImageGrab`), sin tocar la app. Fallback a `page.screenshot_async()`/`screenshot()` si una versión futura de flet las expone. Cierre graceful + watchdog de 4s para no dejar el proceso colgado
- **Tests**: `plan-ui.test.js` (catalogo, buildPlan, detección de entrypoint)
- **Sistema de familias de acento** (`src/assets/config/accent-families.json`): 7 familias seleccionables (`emerald`, `cyan`, `azure`, `indigo`, `violet`, `amber`, `rose`) con estructura de tokens simétrica + semánticos fijos; 3 tonos legacy documentados (`teal`, `blue`, `cipsa`) para skills existentes. Todas verificadas contraste AA sobre bg oscuro/claro (≥4.5, calculado)
- **`g360 set-accent <familia>`**: reescribe los tokens `accent*` del `skill.json` del proyecto con la derivación de la familia e imprime la verificación de contraste (`--dry-run`, `--mode dark|light`)
- **Skills variantes** `moderno-azure` y `flet-desktop-indigo` (misma simetría, hue alternativo) + mapeo en `TEMPLATE_DEFAULTS`
- **Fix colisión semántica**: `cipsa`, `cipsa-movil` y `flet-desktop-polished` tenían `accent === success` literal; success pasa a `#22c55e`. Ajuste menor de marca: verde CIPSA `#008F5D` → `#008254` para cumplir AA con texto blanco (4.13 → 4.86)
- **Gate de invariantes de color** (`accent-families.test.js`): bloquea publicar si algún skill tiene `accent === success`, contraste < 4.5 o `dHue(accent, success) < 25` fuera de las excepciones de marca documentadas
- **`accentFamily`** declarado en los 20 skills para saber de qué familia derivan sus tokens

---

## [1.18.1] - 2026-09-18

### Fixed
- **`--project` con ruta absoluta**: `g360 review` y `g360 lint` usaban `path.join(cwd, path)` que rompia rutas absolutas; ahora `path.resolve` (mismo fix aplicado antes a `bring -p`)

---

## [1.18.0] - 2026-09-18

### Added
- **Sistema de color G360 v3**: escala esmeralda (`accentStrong`, `accentBright`, `accentSoft`, `onAccent`, `accentHover`, `info`) + semanticos en los 18 skills de `g360-skills.json` y en todos los `skill.json` de plantillas. CIPSA con identidad propia (`accent #008F5D`). Schema `skills-schema.json` extendido
- **Templates web v3** (web-pwa, solid, svelte, lit): `:root` con escala + roles por tema (light usa `#047857`, AA 5.48:1 sobre blanco), botones con `on-accent`, fuente de sistema + `.g360-num` monoespaciada, `theme-color` dual por tema, `base` comentado para GitHub Pages
- **Flet `theme.py`**: claves `accent_bright`, `accent_soft`, `on_accent`, `accent_hover` en dark/light (aditivas)
- **`g360 review`**: ignora definiciones de tokens y metas `theme-color` (sin falsos positivos)
- **`g360 bring -p`**: acepta rutas absolutas (`path.resolve`)
- **Template `python-flet-polished` sin errores silenciosos**: `except: pass` reemplazados por log (`_log`/`logger.debug` con fallback intacto); review del template 87 → 99/100
- **`g360 review`**: excluye guards `except ImportError` (imports opcionales idiomaticos)
- **Distribucion npm**: skill docs (`G360-CLI-SKILL.md`, `AGENTS-UIUX.md`, `opencode-config.json`, `CHANGELOG.md`) incluidas en `files`; tests excluidos del tarball; `LICENSE` MIT creada (faltaba en disco)
- **Arranque 3.4x mas rapido**: `cli.js` con lazy imports por comando (`--version` 2229ms → 649ms)
- **`prepublishOnly` real**: `vitest run` + `scripts/validate-assets.js` (schemas, `files` en disco, version sincronizada) bloquea publicar si algo falla
- **Version sincronizada**: `opencode-config.json` 1.16.0 → 1.17.1 + test invariante `version-sync.test.js`
- **Release automatizado**: `.github/workflows/release.yml` (tag `v*` → tests → validacion → `npm publish` → `g360.exe` al Release)
- **`g360 review`**: inspeccion UI/UX estatica con niveles `tokens`, `hierarchy`, `components`, `all`. Detecta framework y paleta desde `skill.json`, puntaje 0-100, salida `--json` para agentes
- **`g360 bring harness`**: instala integracion IA en cualquier proyecto — skill `g360-design` + commands para OpenCode (`.opencode/`), rules + workflows para Kilo Code (`.kilo/` + legacy `.kilocode/`), `kilo.jsonc` con merge de `instructions`, `AGENTS.md` agnostico
- **Politica Less is More**: seccion obligatoria al inicio de `G360-CLI-SKILL.md` (no hardcodear colores, loading siempre, errores visibles, 8 esenciales, objetivo review >= 90)
- **Agent skill `ui-review`** registrado en `agent-skills.json`
- **`g360 list harness`**: lista harnesses disponibles (opencode, kilocode)

---

## [1.17.1] - 2026-09-05

### Fixed
- **Brand por skill name**: `skill.json` con `skill: "cipsa-*"` ahora detecta theme cipsa (ej. `cipsa-movil` → theme CIPSA)
- **Match de screenshots ES/EN**: matching semántico con sinónimos (`alerts↔alertas`, `search↔buscar`, `report↔reporte`...) para emparejar capturas con features en repos no ingleses
- **Nombre del repo**: si el H1 del README es distinto al slug técnico (ej. `g360-stock-reporter-lit` → H1 "StockPulse CIPSA"), se usa el nombre legible para la portada
- **Descripción desde README**: lee H1 + primer blockquote `>` siguiendo convención G360; filtra badges/banners ASCII
- **`App.tsx` excluido**: componentes infraestructura (`app-root`, `app`, `main`, `index`) ya no aparecen como features
- **Soporte SolidJS**: detectado desde `solid-js` en dependencies
- **Extensiones web completas**: scanner acepta `.tsx` y `.jsx` además de `.js/.ts`
- **Nombre desde slug**: cuando el H1 no difiere del slug, deriva nombre legible (`g360-signature-creator` → "Signature Creator")
- **Flujo context-aware**: apps generadoras (nombre con "creator/generator/form") usan pasos tipo *Completar formulario → Previsualizar → Seleccionar formato → Exportar* en vez del flujo Flet genérico
- **Arquitectura por framework**: web → UI/Hooks/Utils/Config; Flet → UI/Core/Config/Datos
- **Descripciones de features web**: usan `describeComponentName` en vez del slug en minúsculas
- **CLI "Theme: null"**: ahora muestra "g360" como fallback cuando no hay tema detectado
- **Stock-monitor nombre**: corrige "cipsa" → "G360 Stock Monitor" (lea README cuando skill.json tiene nombre genérico)

---

## [1.17.0] - 2026-09-05

### Changed
- **`g360 pptx` rediseñado — formato 16:9 widescreen unificado** (13.333x7.5in): elimina la mezcla A4/16:9 con elementos fuera de lienzo
- **Design tokens unificados** (`src/assets/pptx/design-tokens.js`): fuente única de verdad de paletas, tipografía (Inter/Arial) y espaciados
- **Nueva paleta `corporate`** (azul marino `#1E40AF`) además de `g360` (esmeralda) y `cipsa` (verde corporativo `#008F5D`, alineado al manual de ventas-pulse)
- **Output por repo**: el PPTX se genera dentro del propio repo de la app (`{repo}/{app}-manual.pptx`), independiente por proyecto
- **Estructura del manual alineada a ventas-pulse**: portada con banda de acento y logo, intro con tarjetas usuario/tecnico, tabla de módulos, flujo numerado, límites con barras ámbar, checklist final

### Added
- **Detección de frameworks web** en `analyze-app.js`:
  - SvelteKit: módulos desde `src/routes/**/+page.svelte` (incluye subrutas dinámicas como `ficha/[cliente]/`)
  - Lit/React/Vue: módulos desde `src/components/*.{js,ts}`
  - Capacidades desde `package.json`: Supabase, PWA (workbox), Excel (exceljs), charts, Tailwind, búsqueda global (scan de contenido)
- **Componente `phoneShot`**: marco tipo teléfono con encaje proporcional contain-fit (nunca distorsiona capturas) y placeholders-guía "CAPTURA PENDIENTE"
- **`scripts/image-size.js`**: lector de dimensiones PNG/JPEG sin dependencias externas
- **Nuevos layouts**: `limitsSlide`, `modulesTable`, `card`, `textBlock` en `layouts/base.js`

### Fixed
- `EISDIR` al escanear `src/ui/` con subdirectorios (ej. `modals/`) — ahora filtra con `fs.stat().isFile()`
- Ruido de `__init__.py` listado como feature en apps Flet
- `require('fs')` dentro de módulo ESM en `themes/base.js` (crasheaba `setLogo`)
- Placeholder y screenshot superpuestos en slides de features (`clearShapes` no existe en pptxgenjs)
- Rutas absolutas rechazadas por `g360 pptx` (ahora usa `path.resolve`)

---

## [1.16.0] - 2026-08-16

### Added
- **Comando `g360 pptx`**: Generador de manuales y presentaciones PPTX para apps G360
  - Modo manual (A4 portrait) y demo (16:9 widescreen)
  - Analyzer automatico de estructura de app (skill.json, src/ui/, modals, src/app.py)
  - Deteccion de features UI, workflows, arquitectura por capas
  - Placeholders automaticos para screenshots (fallback si no hay imagenes)
  - Temas g360 y cipsa auto-detectados desde skill.json
- **App-to-PPTX OpenCode skill**: `.opencode/skills/app-to-pptx/SKILL.md`
- **`src/assets/pptx/`**: Estructura completa de assets PPTX
  - `themes/g360.js`, `themes/cipsa.js` — Temas de marca
  - `layouts/base.js` — 6 layouts reutilizables (cover, screenshot, feature, workflow, architecture, checklist, kpi)
  - `templates/app-manual.js` — Template de 12 slides A4
  - `scripts/analyze-app.js` — Analyzer de estructura G360
- **Dependencia**: `pptxgenjs@^4.0.1` agregado a `package.json`

---

## [1.15.8] - 2026-08-15

### Improved
- **G360 Registry mejorado**: Async support, better error handling, schema versioning
- **Event callbacks**: Soporte para callbacks sync y async
- **Wildcard matching**: Mejora en matching de patrones de eventos
- **Cleanup offline**: Metodo para limpiar apps offline automaticamente
- **Discover apps**: Nueva funcion discover_apps() para descubrimiento facil

---

## [1.15.7] - 2026-08-15

### Added
- **G360 Event Bus**: Sistema de eventos para comunicacion entre apps
- **App Registry**: Descubrimiento automatico de apps G360
- **register_g360_app()**: Funcion de registro en el registry
- **Event patterns**: Patrones estandarizados (app:{name}:*, g360:*)
- **skill.json**: Campos events y endpoints agregados

---

## [1.15.6] - 2026-08-15

### Added
- **Docs**: Documentacion de flujo de uso de skills en apps existentes
- **README**: Secciones de comando set-skill, bring, convert actualizadas

---

## [1.15.5] - 2026-08-15

### Added
- **Colores flexibles en theme.py**: Ahora lee de skill.json con fallback a defaults
- **set_brand_colors()**: Funcion para sobrescribir colores en runtime
- **README template**: Documentacion sobre como personalizar colores

---

## [1.15.4] - 2026-08-13

### Added
- **FLET-NAMING-CONVENTIONS.md**: Sistema completo de convenciones de nombres para apps Flet
  - Patrones de clases UI (App, Dashboard, Card, Modal, Overlay, Badge, Chip, Table)
  - Patrones de funciones/metodos (_setup_, _build_, _on_, _fetch_, etc.)
  - Patrones de variables y archivos
  - Pattern de entry point obligatorio
- **G360-CLI-SKILL.md**: Actualizado con convenciones detalladas de nombres

---

## [1.15.3] - 2026-08-16

### Reverted
- **Flet reverted to ==0.28.3** - v0.85 had compatibility issues with existing patterns

### Kept
- **pip-system-certs>=4.38** - Mantiene fix para SSL en redes corporativas Windows
- **Python 3.11** - Version estable y ligera

### Changed
- API compatibility fixes preserved (ft.padding.only, ft.border.only)

---

## [1.15.2] - 2026-08-16

### Changed
- Flet bumped to >=0.85.0 (reverted in 1.15.3)
- Added pip-system-certs for SSL fixes on Windows corporate networks

---

## [1.15.1] - 2026-08-15

### Fixed
- README actualizado: version v1.15.1, template python-flet-polished, 5 skills nuevos, LEGACY notice, agent-skills.json
- `opencode-config.json`: JSON malformado corregido (bug preexistente — llave faltante)

---

## [1.15.0] - 2026-08-13

### Added
- **`src/lib/python-runner.js`**: Runner consolidado para ejecutar Python desde Node.js
  - `runPython(code)` — retorna `{stdout, stderr}`
  - `runPythonStdout(code)` — retorna solo stdout
  - `g360CorePath(dir)` — genera sys.path para importar g360_core
- **`src/lib/file-utils.js` — `walkProject(dir, callbacks)`**: Walk recursivo consolidado con callbacks por tipo de archivo
  - Reemplaza 4 walk() duplicados en lint.js
  - Soporta `onJs`, `onPy`, `onFile`, `onDir` callbacks
  - `getJsFiles()` y `getPyFiles()` como helpers
- **`src/assets/config/agent-skills.json`**: Renombrado desde `skills.json` para desambiguar con `g360-skills.json`
- **5 skills visuales nuevos**: `react-web`, `solid-web`, `svelte-web`, `lit-web`, `customtkinter`
- **Project-type `python-customtkinter`**: Agregado a `project-types.json`
- **Snippets language**: Campo `language: "html"` agregado a snippets `g360-header`, `g360-button`, `g360-card`, `g360-badge`

### Changed
- **`scan.js`**: Usa `python-runner.js` en vez de runPython() inline
- **`ingest.js`**: Usa `python-runner.js` — eliminadas 2 funciones runPython() duplicadas
- **`validate.js`**: Usa `python-runner.js` — eliminada runPython() duplicada
- **`lint.js`**: Usa `walkProject()` — eliminados 3 walk() duplicados (~60 lineas)
- **`skills.json` → `agent-skills.json`**: Renombrado para desambiguar con `g360-skills.json`
- **`init.js`**: Referencia actualizada a `agent-skills.json`
- **Template `python-flet` legacy**: Removida dependencia ficticia `g360-core>=0.1.0`
- **Template `python-flet-migrate`**: Removidas dependencias no usadas (`pandas`, `openpyxl`)
- **Template `python-flet-polished`**: Unificados los 2 skill.json (root y src/core) con mismos colores
- **Template `python-cli`**: Agregado `src/core/__init__.py`, removido `package.json` innecesario
- **Limpiieza de artefactos**: Eliminados `.pytest_cache/` y `__pycache__/*.pyc` de templates

### Fixed
- **B-01**: `docs.js` — brand.json path incorrecto (`../..` → `..`) — `loadBrand()` ahora funciona
- **B-02**: `lint.js` — `lint()` ahora respeta parametro `targetPath`
- **B-03**: `lint.js` — `checkJsSyntax()` skipea archivos ESM en vez de fallar
- **B-04**: `lint.js` — `checkPySyntax()` ahora registra findings de indentacion
- **B-05**: `solid-web/App.jsx` — `<slot />` → `{props.children}` (SolidJS correcto)
- **B-06**: `lit-web/index.js` — import path corregido (`./src/components/` → `./components/`)
- **B-07**: `docs.js` — handler `api` agregado (antes silenciosamente no hacia nada)
- **M-01**: Dead code `structureRules` removido de `clean.js`
- **M-02**: Unused `__dirname` removido de `clean.js` y `lint.js`
- **A-01**: `.pytest_cache/` removido del template `python-flet`
- **A-03**: `__pycache__/*.pyc` eliminados de templates y directorio `py/`

---

## [1.14.2] - 2026-08-13

### Added
- **Skills visuales para frameworks web**: `react-web`, `solid-web`, `svelte-web`, `lit-web` agregados a `g360-skills.json`
- **Skill `customtkinter`**: Agregado a `g360-skills.json` con soporte portable
- **Project-type `python-customtkinter`**: Agregado a `project-types.json`

### Fixed
- **D-01**: `python-flet` skill.json flet version `>=0.25.0` → `>=0.28.3` (ahora consistente con pyproject.toml)
- **D-02**: `python-flet` pyproject.toml — agregada dependencia faltante `numpy>=1.24.0`
- **D-03**: `python-flet-migrate` pyproject.toml — removidas dependencias no usadas (`pandas`, `openpyxl`)
- **D-04**: `python-flet-polished` — unificados los 2 skill.json (root y src/core) con mismos colores
- **D-05**: `python-cli` — agregado `src/core/__init__.py` faltante para importabilidad
- **A-02**: `python-cli/package.json` — removido (template Python no necesita package.json)

---

## [1.14.1] - 2026-08-13

### Fixed
- **B-01**: `docs.js` — brand.json path incorrecto (`../..` → `..`) — `loadBrand()` siempre retornaba `null`
- **B-03**: `lint.js` — `checkJsSyntax()` usaba `new Function()` que fallaba en ES modules. Ahora skipea archivos ESM automaticamente
- **B-04**: `lint.js` — `checkPySyntax()` detectaba errores de indentacion pero nunca los registraba. Ahora genera findings con severidad WARNING
- **B-05**: `solid-web/App.jsx` — usaba `<slot />` (concepto Svelte) en vez de `{props.children}` (SolidJS). Template roto corregido
- **B-06**: `lit-web/index.js` — import path incorrecto `./src/components/app-root.js` (path duplicado). Corregido a `./components/app-root.js`
- **B-07**: `docs.js` — nivel `api` aceptado por CLI pero sin handler (silenciosamente no hacia nada). Agregada funcion `generateApi()` que detecta exports publicos de Python/JS
- **B-02**: `lint.js` — `lint()` ignoraba su parametro `targetPath`, siempre usaba `options.project`

### Removed
- Dead code: `structureRules` en `clean.js` (declarado pero nunca usado)
- Dead code: `__dirname` no utilizado en `clean.js` y `lint.js`
- Artifact: `.pytest_cache/` en template `python-flet` (no debe estar en distribucion)
- Artifact: `__pycache__/*.pyc` en templates y directorio `py/` (22 archivos limpiados)

---

## [1.14.0] - 2026-08-13

### Added
- **Template `python-flet-polished`**: Nueva plantilla estandar de Flet con patrones de UI avanzados heredados de produccion (g360-erp-stock-monitor)
  - Dual theme (dark/light) con persistencia en `~/.g360/`
  - Auto-refresh con lock thread-safe, hash diff cache
  - Search overlay con debounce 250ms
  - KPI cards con glow backlight
  - G360 Signature widget detecta tema automaticamente
  - Custom fonts (Inter + JetBrains Mono) embebidas
  - Launcher auto-instalable de 5 pasos (run.bat)
  - Sistema portable completo (sync_portable.py, launch.vbs, build-portable.bat)
  - Logger RotatingFileHandler con traceback captura
- **Skill `flet-desktop-polished`**: Nuevo skill con 10 features listadas
- **Auto-resolucion de template**: g360 init ahora resuelve template automaticamente segun skill (`g360 init mi-app --skill flet-desktop-polished` usa `python-flet-polished` por defecto)
- **`TEMPLATE_DEFAULTS`**: Mapeo skill→template en init.js

### Changed
- **`python-flet`**: Marcado como **legacy/deprecated**. Usar `--template python-flet` muestra advertencia y redirige a `python-flet-polished`
- **`project-types.json`**: `python-flet-polished` marcado `default: true`, `python-flet` marcado `deprecated: true`
- **`cli.js`**: `--template` default cambiado a `auto` (resuelve segun skill), `--help` actualizado
- **Arquitectura en G360-CLI-SKILL.md**: Documentada nueva estructura python-flet-polished con `src/config/theme.py`, `src/core/processor.py`, `src/ui/search_overlay.py`, `g360_flet/g360_signature.py`

### Deprecated
- Template `python-flet` — usar `python-flet-polished` para nuevos proyectos

---

## [1.13.1] - 2026-06-30

### Changed
- chore: bump version for npm publish

---

## [1.13.0] - 2026-06-15

### Added
- Template `python-flet-polished` preparado como base para patrones avanzados

### Changed
- `g360-skills.json`: Mejoras en estructura de skills

---

## [1.12.0] - 2026-07-20

### Added
- **Brand System v2.0.0**: Sistema de marca unificado con favicons, PWA icons y logotypes
  - Marca G360: favicon verde, ICO 16/32/48px, apple-touch-icon 180px, PWA icons 192/512px
  - Marca CIPSA: favicon rojo, ICO 16/32px, apple-touch-icon 180px, PWA icons 192/512px
  - Estructura `src/assets/brand/{g360,cipsa}/{favicons,pwa,logotypes}/`
- **Comandos documentados**: `g360 config`, `g360 scan`, `g360 validate`, `g360 ingest`
- **Skills CIPSA**: `cipsa` y `cipsa-movil` para proyectos con marca corporativa
- **`bring.js` - `applyBrandFavicons()`**: Copia automática de favicons y PWA icons al proyecto destino

### Changed
- `brand.json` actualizado a v2.0.0 con secciones `favicons` y `pwa` por marca
- `g360-skills.json`: `app_icon` corregido a `cipsa/favicons/cipsa.ico`
- README actualizado con comandos faltantes, skills CIPSA, estructura de archivos
- `package.json`: exclusiones `__pycache__` y `.pytest_cache` en `files` array

### Removed
- Template `vba-excel` eliminado del README (template no existe en disco)
- `Devolucion_de_Productos/`: directorio obsoleto eliminado
- `g360-stock-reporter/dist/`: artifacts de build eliminados

### Fixed
- Templates `lit-web`, `solid-web`, `svelte-web`: agregado `favicon.svg` faltante
- `g360-order-form`: favicon reference actualizado a `/favicon.svg`
- `g360-order-xlsx`: apple-touch-icon reference corregido a `/apple-touch-icon.png`

---

## [1.11.0] - 2026

### Added
- Comando `g360 addon` para gestion de paquetes de desarrollo
- Integracion con OpenCode para desarrollo asistido por IA
- `G360-CLI-SKILL.md` y `opencode-config.json`

### Changed
- Estructura de proyecto actualizada
- Mejoras en documentacion

---

## [1.10.0] - 2026

### Added
- Tests con Vitest (53 tests, 9 suites)
- Cobertura de tests para `commands/` y `lib/`
- `asset-validator.js` y `python_runner.js`

### Changed
- Refactorizacion de modulos `lib/`

