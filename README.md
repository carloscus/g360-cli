# g360-cli

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/assets/brand/g360/logotypes/logo-g360-light.svg">
  <img alt="G360" height="64" src="src/assets/brand/g360/logotypes/logo-g360-dark.svg">
</picture>

> CLI tool for bootstrapping G360 projects with standardized structure, assets, and identity

[![npm version](https://img.shields.io/npm/v/g360-cli?color=00d084&label=version)](https://www.npmjs.com/package/g360-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![npm downloads](https://img.shields.io/npm/dm/g360-cli?color=94a3b8)](https://www.npmjs.com/package/g360-cli)

## ¿Cómo está organizado el proyecto?

```mermaid
flowchart TD
    CLI["g360 CLI<br/>cli.js"]
    CMD["Comandos<br/>init · bring · audit · lint · review · tokens · ui · contracts · mcp · clean · convert · docs · pptx · slides · report · ingest · scan · validate · setup"]
    LIB["Librerías<br/>manifest · auditor · validator · logger"]
    ASSETS["Assets<br/>templates · brand · signature · ingestion · harness"]
    PY["g360-core (PyPI)<br/>commercial_engine · pipeline · batch_processor"]
    ERP["Datos ERP<br/>.xls · .xlsx · .csv"]
    IA["Sistema Multiagente<br/>orchestrator · architect · proposer · adversary · evaluator · reviewer · security-auditor · data-specialist · qa-specialist"]

    CLI --> CMD
    CMD --> LIB
    CMD --> ASSETS
    CMD --> PY
    PY --> ERP
    ASSETS --> IA
```

## Tabla de Contenidos

- [Descripción](#descripción)
- [Características](#características)
- [Tecnologías](#tecnologías)
- [Instalación](#instalación)
- [Inicio Rápido](#inicio-rápido)
- [Comandos](#comandos)
- [Plantillas](#plantillas)
- [Componentes](#componentes)
- [Skills](#skills)
- [Convenciones de Nombres](#convenciones-de-nombres)
- [Configuración](#configuración)
- [API](#api)
- [Estructura](#estructura)
- [Reglas de negocio](#reglas-de-negocio)
- [Scripts](#scripts)
- [Testing](#testing)
- [Contribución](#contribución)
- [Licencia](#licencia)
- [Ecosistema G360](#ecosistema-g360)
- [Integración con OpenCode](#integración-con-opencode)
- [Sistema Multiagente](#sistema-multiagente)
- [Guardian](#guardian)
- [Push API](#push-api)

---

## Descripción

CLI tool para el ecosistema G360 que permite inicializar proyectos con estructura estándar, gestionar assets embebidos, y asegurar compliance mediante auditoría automática. Forma parte del núcleo del ecosistema y está disponible como paquete global de npm.

**Tipo**: CLI Tool / Scaffolding / Generator  
**Plataforma**: Node.js >= 18.0.0  
**Distribución**: npm global (`npm install -g g360-cli`)

---

## Tecnologías

- **Runtime**: Node.js >= 18.0.0
- **Lenguaje**: JavaScript (ESModules)
- **CLI Framework**: Commander 14.x
- **UI**: Chalk 5.x (colores), Ora 9.x (spinners), Inquirer 13.x (prompts)
- **Filesystem**: fs-extra 11.x
- **Build**: pkg 5.8.1 (portable .exe)
- **Distribución**: npm global

---

## Características

- **Inicialización rápida** - Crea proyectos G360 con estructura estándar
- **Gestión de assets** - Trae componentes, skills y plantillas embebidas
- **Ingesta ERP** - Normaliza `.xls/.xlsx` de SAP, StarSoft, Spring con `g360 bring ingestion`
- **Motor de clasificación comercial** - `commercial_engine` clasifica documentos en VENTA/DEVOLUCION/AJUSTE con subtipos (PRECIO_LINEA, CARGO_FIJO, SIN_BASE)
- **Precio efectivo** - PRECIO_BASE, RECARGO_UNITARIO y PRECIO_EFECTIVO separan precio físico de ajustes financieros FAE
- **Paquete Python** - `g360-core` en PyPI para pipelines de datos independientes
- **Auditoría** - Verifica compliance de proyectos G360
- **Lint** - Nomenclatura, duplicados y sintaxis con puntaje 0-100
- **Review UI** - Tokens de diseño, jerarquía tipográfica y 8 componentes esenciales (`g360 review`, objetivo >= 90)
- **Harness IA** - Skill + commands para OpenCode y rules + workflows para Kilo Code (`g360 bring harness`)
- **Color System v3** - Escala esmeralda con roles por tema (AA en light y dark), identidad CIPSA propia
- **Limpieza** - Elimina assets embebidos antes de deployment
- **Multi-plantilla** - Web (Lit, Solid, Svelte, PWA, React), Python (CLI, Flet â­, Flet Polished â­, CustomTkinter, Migration)
- **Flet Polished** - Template estandar con dual theme, auto-refresh, hash cache, search debounce, KPI glow, G360 signature, portable launcher
- **Brand System v2.0.0** - Sistema de marca unificado con favicons, PWA icons, logotypes para G360 y CIPSA
- **Modo portable** - Proyectos Python con ejecución directa (sin PyInstaller)
- **Modo offline** - Funciona sin conexión usando assets cacheados
- **Preview** - Dry-run para previsualizar cambios

---

## Versión

**Current: 2.2.0** — [Ver en npm](https://www.npmjs.com/package/g360-cli)

---

## Instalación

### Requisitos

- Node.js >= 18.0.0
- npm >= 8.0.0

### Instalación global

```bash
npm install -g g360-cli
```

### Verificar instalación

```bash
g360 --version
# â†’ 2.6.0

g360 health
```

### Publicar nueva versión

La versión que se publica es la de `package.json` (fuente canónica), no la del
tag de git. Antes de publicar, sincronizar `opencode-config.json` con la misma
versión de `package.json`; de lo contrario `validate-assets.js` y el test de
version-sync fallan y bloquean el release.

```bash
# 1. Sincronizar opencode-config.json con package.json (misma versión)
#    Ambos deben declarar exactamente la misma versión (ej. 2.0.0).

# 2. Lanzar gate de publication (sin red, local)
npm test           # vitest run
node scripts/validate-assets.js

# 3. Publicar. --tag usa dist-tags (latest / legacy / next / beta),
#    NO valores semver.
npm publish --access public --tag latest   # versión actual (ej. 2.0.0)
npm publish --access public --tag legacy   # versión antigua (ej. 1.22.3)

# 4. Verificar dist-tags publicados
npm view g360-cli dist-tags
```

#### Publicar una versión antigua como legacy (ej. 1.22.3)

Desde el tag correspondiente, en un worktree separado:

```bash
# worktree del tag (ruta fuera del checkout, ver AGENTS.md del workspace)
git worktree add ../g360-cli-legacy v1.22.3
cd ../g360-cli-legacy
npm ci
npm test
node scripts/validate-assets.js
npm publish --access public --tag legacy
```

La publicación es **manual** (sin CI). El workflow anterior se desactivó porque
usaba Node 20 (EOL) y nunca se ejecutó en la práctica. Para futuros releases
con CI + provenance, ver ítem de deuda: *trusted publishing con OIDC*.

---

## Inicio Rápido

```bash
# 1. Inicializar nuevo proyecto
g360 init mi-proyecto

# 2. Entrar al proyecto
cd mi-proyecto

# 3. Traer assets G360
g360 bring

# 4. Ver estructura
g360 present

# 5. Auditar proyecto
g360 audit

# 6. Limpiar antes de deploy
g360 clean
```

---

## Comandos

### `g360 init`

Inicializa un nuevo proyecto G360.

```bash
g360 init <nombre> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-t, --template <tipo>` | Tipo de plantilla (default: auto segun skill) | `auto` |
| `-s, --skill <skill>` | Skill a usar | `corporativo-movil` |
| `-d, --dir <ruta>` | Directorio destino | `.` |
| `--dry-run` | Previsualizar sin crear | `false` |
| `--force` | Sobrescribir existente | `false` |
| `--brand` | Aplicar marca G360 (logo, colores, firma) después de init | `false` |

**Ejemplos:**

```bash
# Proyecto Lit para cliente móvil
g360 init mi-proyecto --template lit-web --skill corporativo-movil

# Proyecto Solid para herramienta propia
g360 init mi-herramienta --template solid-web --skill moderno-movil

# Proyecto SvelteKit minimalista
g360 init mi-script --template svelte-web --skill minimalista

# Crear proyecto con marca G360 aplicada automáticamente
g360 init mi-proyecto --brand
```

---

### `g360 set-skill`

Cambia el skill del proyecto actual.

```bash
g360 set-skill <skill> [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--verbose` | Mostrar detalles |
| `--force` | Sobrescribir skill existente |

**Ejemplos:**

```bash
# Cambiar a skill corporativo para PC
g360 set-skill corporativo

# Cambiar a skill moderno para móvil
g360 set-skill moderno-movil

# Ver detalles del skill
g360 set-skill corporativo-g360 --verbose
```

---

### `g360 tokens`

Emite los **design tokens** del proyecto en el formato de cada stack. Es la
puente entre la fuente de diseño y el código: las plantillas ya no llevan la
paleta escrita a mano, la reciben de acá.

```bash
g360 tokens [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--skill <name>` | Skill a aplicar (por defecto, el del `skill.json`) |
| `--accent <familia>` | Familia de acento a aplicar |
| `--dry-run` | Previsualizar sin escribir |
| `--verbose` | Mostrar todos los tokens |

**Destinos por stack:**

| Stack | Archivo generado |
|-------|------------------|
| Web (React, Svelte, Solid, Lit, PWA) | `src/styles/g360-tokens.css` |
| Tailwind v4 (CSS-first) | `src/styles/g360-tokens.tailwind.css` (bloque `@theme`) |
| Python (Flet, CustomTkinter) | `src/core/g360_tokens.py` |
| Go | `internal/theme/tokens.go` |
| Rust / Tauri | `src-tauri/src/theme.rs` |

**Roles emitidos** (idénticos en todos los stacks, para que los componentes
sean simétricos):

```text
bg · surface · surfaceAlt · overlay · border · borderStrong
text · textMuted · textInverse
accent · accentStrong · accentBright · accentSoft · accentHover · onAccent
success · warning · error · info
glass · blur · radius · radiusSm
font · fontMono · fontSize · spaceXs..spaceXl
```

En CSS se emiten como `--g360-*` (más los alias `--g360-muted` y
`--g360-rounded` que ya usaban las plantillas y proyectos existentes).

**Temas con `light-dark()`**: cada rol se declara dos veces —el valor oscuro
como fallback y `light-dark(oscuro, claro)`— así funciona en navegadores sin
`light-dark()` y el toggle real es `color-scheme`:

```css
:root { color-scheme: dark light; }   /* sigue al sistema */
html[data-theme="light"] { color-scheme: light; }   /* toggle de la app */
```

**Tailwind**: con v4 (CSS-first) se emite además el bloque `@theme`, que
expone los tokens como utilidades (`bg-g360-accent`, `text-g360-muted`,
`border-g360-border`). En v3 el tema sigue en `tailwind.config.js` y la CLI lo
avisa.

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--skill <name>` | Skill a aplicar (por defecto, el del `skill.json`) |
| `--accent <familia>` | Familia de acento a aplicar |
| `--wire-css` | Conectar el token file con las hojas de estilo del proyecto |
| `--dry-run` | Previsualizar sin escribir |
| `--verbose` | Mostrar todos los tokens |

`--wire-css` es quirúrgico: de cada bloque `:root` retira **solo** las
variables de paleta (las propias de la app se conservan), agrega el `@import`
al principio del archivo (CSS exige que los imports precedan a las reglas) y
elimina el bloque de modo claro únicamente si define paleta. No toca
artefactos de build ni la galería `g360/`.

**Ejemplos:**

```bash
g360 tokens
g360 tokens ./mi-proyecto --skill react-web
g360 tokens --accent cyan --dry-run
```

`g360 set-skill` y `g360 set-accent` reemiten los tokens automáticamente: la
familia de acento llega a los estilos, no solo al `skill.json`.

---

### `g360 contracts`

Descubre, valida, chequea y scaffolea **contratos de datos G360** (JSON Schema /
AJV, offline, read-only). Los contratos viven en `contracts/<id>.json` del
repo y se valida el envelope con `src/schemas/contract.schema.json`.

```bash
g360 contracts check [path] [--strict] [--json]
g360 contracts list  [path] [--json]
g360 contracts validate <archivo.json> --contract <id> [path] [--json]
g360 contracts init  <id> [path] [--force] [--dry-run]
```

**Acciones:**

| Acción | Descripción |
|--------|-------------|
| `check` | Gate de validación: parse, meta-schema, compilación AJV, contención de rutas, muestras, drift de versión, IDs duplicados. Exit 0 ok / 1 hallazgos de gate / 2 error de herramienta. `--strict` además falla con hallazgos importantes. |
| `list` | Lista contratos descubiertos (id, versión, productores, consumidores, estado). |
| `validate` | Valida un dato JSON contra un contrato en memoria. Exit 0 válido / 1 inválido / 2 error. |
| `init` | Scaffolea `contracts/<id>.json`. Exit 2 si ya existe sin `--force`. `--dry-run` no escribe. |

**Salida `--json` (pura, sin banners):**

```json
{ "schemaVersion": "1.0.0", "exitCode": 0, "project": ".",
  "contracts": [{ "id": "...", "file": "contracts/....json", "version": "...",
    "producers": [], "consumers": [], "status": "ok" }],
  "findings": [{ "severity": "critical", "contract": "...", "code": "...",
    "message": "...", "file": "...", "detail": "..." }],
  "summary": { "contracts": 1, "critical": 0, "important": 0, "minor": 0 } }
```

---

### `g360 mcp`

Servidor **MCP read-only** por stdio (JSON-RPC 2.0 / NDJSON) para agentes. No
es subcomando de `contracts`.

```bash
g360 mcp
```

**Herramientas (4, read-only):** `contracts_list`, `contract_get`,
`contract_validate`, `contracts_check`. Cada una con `inputSchema`.

**Lifecycle:** `initialize` → `notifications/initialized` → `ping` →
`tools/list` → `tools/call`. Errores JSON-RPC: `-32700` (parse), `-32601`
(método desconocido), `-32602` (params inválidos / contención), `-32603`
(interno). `stdout` solo lleva frames del protocolo; los logs van a `stderr`.

**Configuración OpenCode (forma verificada, `servers`):**

```json
{ "mcp": { "servers": { "g360": { "type": "local", "command": ["g360", "mcp"], "cwd": "<repo>" } } } }
```

---

### `g360 ui`

Gate de calidad de UI/UX: manifiesto `ui-states.json`, capturas vs goldens, contraste WCAG AA y kit mínimo de componentes. Detalle completo: ver [`AGENTS-UIUX.md`](./AGENTS-UIUX.md) y [`G360-CLI-SKILL.md`](./G360-CLI-SKILL.md).

#### `g360 ui check [path]`

Valida el manifiesto de estados de UI, compara capturas contra goldens (adaptador web con Playwright o adaptador Flet) y opcionalmente valida contraste WCAG AA.

```bash
g360 ui check [path] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--update` | Actualiza goldens faltantes desde los shots (nunca silencioso; falla si `CI=1`) | `false` |
| `--contrast` | Valida contraste WCAG AA (dark y light) de los tokens del proyecto | `false` |
| `--offline` | No instala browsers; falla si faltan en caché (`PLAYWRIGHT_BROWSERS_PATH`) | `false` |
| `--strict` | Falla si falta el manifiesto `ui-states.json` | `false` |
| `--json` | Salida en JSON | `false` |

**Exit codes:** `0` OK / `1` falla de gate (diff, contraste, estado sin captura, o `--strict` sin manifiesto) / `2` error de herramienta (falta adaptador/browser/app, PNG no soportado).

**Ejemplos:**

```bash
# Gate completo (shots + contraste)
g360 ui check --contrast

# Sin instalar browsers (CI offline)
g360 ui check --offline --contrast

# Establecer baseline de goldens (revisar diff en el PR)
g360 ui check --update

# Salida JSON para CI
g360 ui check --json --strict
```

#### `g360 ui init [path]`

Copia versionada del kit mínimo (web o flet) al proyecto, exige tokens v2, escribe `ui.json` y `design-lint.allow`.

```bash
g360 ui init [path] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--adapter <web\|flet>` | Forzar adaptador (por defecto se detecta) | detectado |
| `--force` | Sobrescribir archivos del kit y `ui.json` existentes | `false` |
| `--dry-run` | Previsualizar sin escribir archivos | `false` |
| `--json` | Salida en JSON | `false` |

**Exit codes:** `0` OK / `2` error (directorio no encontrado, tokens v2 ausentes, conflicto).

**Ejemplos:**

```bash
# Inicializar kit web detectado automáticamente
g360 ui init

# Inicializar kit Flet
g360 ui init --adapter flet

# Previsualizar sin escribir
g360 ui init --dry-run
```

#### `g360 ui update [path]`

Compara copias instaladas del kit vs el kit actual y aplica los cambios tras un diff explícito.

```bash
g360 ui update [path] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--dry-run` | Previsualizar cambios sin escribir archivos | `false` |
| `--json` | Salida en JSON | `false` |

**Ejemplos:**

```bash
# Ver qué cambiaría sin aplicar
g360 ui update --dry-run

# Aplicar cambios del kit
g360 ui update
```

---

### `g360 convert`

Convierte un proyecto existente a identidad G360.

```bash
g360 convert [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-s, --skill <skill>` | Skill a aplicar | `corporativo-movil` |
| `--dry-run` | Previsualizar sin aplicar | `false` |
| `--restructure` | Reestructurar archivos | `false` |
| `--force` | Forzar cambios peligrosos | `false` |
| `--backup` | Crear backup antes | `false` |

**Ejemplos:**

```bash
# Preview de cambios
g360 convert . --dry-run

# Convertir proyecto existente
g360 convert ./mi-proyecto --skill corporativo

# Con backup automático
g360 convert . --skill moderno --backup

# Forzar cambios peligrosos
g360 convert . --skill corporativo-movil --force
```

---

### `g360 signature`

Instala el componente de firma oficial G360 en proyectos web o Flet.

**Origen del asset:** los archivos se sincronizan del repo `g360-signature`
(v1.2.0) a `src/assets/signature/` (index.js, g360_flet/g360_signature.py,
g360_flet/__init__.py + manifest.json con sha256). El gate
`node scripts/validate-assets` verifica que existan y que los hashes coincidan;
para actualizar: `node scripts/sync-signature-assets.mjs --source
<ruta-del-repo-g360-signature> [--check]`.

```bash
g360 signature install [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-p, --path <ruta>` | Ruta al proyecto (contiene index.html) | `.` |
| `--force` | Reinstalar si ya existe / sobrescribir | `false` |
| `--mode <modo>` | `powered` o `own` | `powered` |
| `--version <ver>` | Atributo version del componente | (ninguno) |
| `--position <pos>` | Posicion web (bottom-right, bottom-left, bottom-center, footer-right, footer-left) o flet (sidebar, footer, fixed-bottom, header) | `bottom-right` |
| `--interactive` | Elegir modo y posicion por consola | `false` |

**Convencion web:**

- Si el proyecto tiene carpeta `public/`: se copia solo el asset local a
  `public/g360-signature.js` y se inserta
  `<script type="module" src="/g360-signature.js"></script>` (offline-first,
  sin `g360-signature/` ni carpeta flet).
- Si no hay `public/`: se copia `src/assets/signature/` a `g360-signature/`
  e inserta `<script src="g360-signature/index.js"></script>`.
- El componente `<g360-signature mode="..." version="..." style="...">` se
  inserta antes de `</body>` con la posicion elegida.

**Flet:**

- Copia `g360_flet/g360_signature.py` a `src/core/components/g360_signature.py`
  (Flet >= 1.0), crea `__init__.py` y agrega import + llamada en `src/main.py`.

**Ejemplos:**

```bash
# Web con public/ (convencion actual)
g360 signature install --path ./mi-proyecto

# Web legacy (sin public/)
g360 signature install --path ./mi-proyecto --position bottom-left

# Flet (pyproject.toml con flet)
g360 signature install --path ./mi-app-flet --position footer --mode own --version 1.0

# Forzar reinstalacion
g360 signature install --force
```

---

### `g360 bring`

Trae assets G360 al proyecto actual.

```bash
g360 bring [asset] [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `-p, --path <ruta>` | Ruta destino |
| `--dry-run` | Previsualizar |
| `--force` | Sobrescribir |

**Ejemplos:**

```bash
# Traer todos los assets
g360 bring

# Traer solo componentes
g360 bring components

# Traer solo skills
g360 bring skills

# Traer engine específico
g360 bring engine/g360-skill-audit

# Traer ingestion module ERP a proyecto Flet existente
g360 bring ingestion

# Instalar integracion IA (OpenCode + Kilo Code)
g360 bring harness
g360 bring harness/opencode   # solo OpenCode (.opencode/)
g360 bring harness/kilocode   # solo Kilo Code (.kilo/ + legacy .kilocode/)
```

### `g360 bring harness`

Instala los archivos de integracion con harnesses de IA en el proyecto actual.

```bash
g360 bring harness [opciones]
```

**Scopes:** `harness` (todo), `harness/opencode`, `harness/kilocode`

**Archivos instalados:**

| Destino | Contenido |
|---------|-----------|
| `src/assets/harness/opencode/skills/g360-design/SKILL.md` | Skill orquestador de diseño (politica Less is More + tokens dinamicos) |
| `src/assets/harness/opencode/commands/g360-review.md` | Slash command de revision UI |
| `src/assets/harness/opencode/commands/g360-ship.md` | Slash command del pipeline completo |
| `.kilo/rules/g360-*.md` | Rules de politica + naming (Kilo Code) |
| `.kilo/commands/g360-*.md` | Workflows de revision y ship |
| `.kilocode/rules/` | Copia legacy para compatibilidad |
| `kilo.jsonc` | `instructions` (merge, no sobrescribe) |
| `AGENTS.md` | Guia agnostica (solo si no existe) |

### `g360 bring ingestion`

Instala el módulo de normalización de datos ERP en proyectos Flet.

```bash
g360 bring ingestion [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `-p, --path <ruta>` | Ruta al proyecto |
| `--dry-run` | Previsualizar |
| `--force` | Sobrescribir archivos existentes |

**Archivos instalados:**
- `src/core/ingestion.py` — Normalización de datos (estabilizar_excel_crudo)
- `src/ui/ingestion_panel.py` — Panel Flet para carga de archivos

**Importación (auto-detects pip â†’ local):**
```python
# Si g360-core está instalado via pip â†’ from g360_core.ingestion import ...
# Si no â†’ from core.ingestion import ...
from ui.ingestion_panel import IngestionPanel
```

El paquete pip acompañante `g360-core` se publica en PyPI:
```bash
pip install g360-core
```

### `g360-core` — Módulos principales

#### `commercial_engine.py`

Motor de lógica de negocio para clasificación documental. Ãšnica fuente de verdad para reglas comerciales.

| Función | Propósito |
|---------|-----------|
| `classify_base()` | Clasificación primaria: VENTA, DEVOLUCION, AJUSTE |
| `build_invoice_index()` | Índice de facturas para cruce de referencias |
| `resolve_document_relationships()` | Asigna SUBTIPO_AJUSTE (PRECIO_LINEA, CARGO_FIJO, SIN_BASE) |
| `calculate_prices()` | PRECIO_BASE, RECARGO_UNITARIO, PRECIO_EFECTIVO |
| `parse_referencia()` | Descompone REFERENCIA "F01/204-56287" en tipo/serie/número |

**Clasificación de documentos** (`classify_base` â†’ primero, `resolve_document_relationships` â†’ después para AJUSTE):
```
TPO_DOC          CANTIDAD   â†’  CATEGORIA_OP   SUBTIPO_AJUSTE (cruce vs índice)
F01/BDI/F03/...  cualquiera â†’  VENTA          —
NC*              â‰  0        â†’  DEVOLUCION     —
NC*              = 0        â†’  AJUSTE         (ver reglas de cruce abajo)
ND*              cualquiera â†’  AJUSTE         (ver reglas de cruce abajo)
```
Subtipos de AJUSTE (`resolve_document_relationships` cruza `REFERENCIA` contra `build_invoice_index`):
```
Clave con SKU coincide   CANTIDAD_FAE = 0            â†’ CARGO_FIJO
Clave con SKU coincide   CANTIDAD_FAE â‰ˆ CANT_FACT    â†’ PRECIO_LINEA
Clave con SKU coincide   CANTIDAD_FAE < CANT_FACT    â†’ PRECIO_PARCIAL
Clave con SKU coincide   CANTIDAD_FAE > CANT_FACT    â†’ SIN_BASE
Clave no coincide        CANTIDAD_FAE = 1            â†’ CARGO_FIJO
Clave no coincide        CANTIDAD_FAE â‰  1            â†’ SIN_BASE
Sin facturas en dataset  —                            â†’ SIN_BASE (todo AJUSTE)
```
> Ver detalle completo en [`BUSINESS_RULES.md`](./BUSINESS_RULES.md).

#### `batch_processor.py`

| Función | Propósito |
|---------|-----------|
| `read_erp_file()` | Punto único de lectura: .xls (xlrd), .xlsx (openpyxl), .csv. `dtype=str` preserva ceros a la izquierda |

---

### `g360 list`

Lista assets disponibles.

```bash
g360 list [tipo] [opciones]
```

**Tipos:**

| Tipo | Descripción |
|------|-------------|
| `templates` | Lista de plantillas |
| `components` | Lista de componentes |
| `skills` | Lista de skills |
| `ingestion` | Módulo de ingesta ERP |
| `all` | Todo (por defecto) |

**Ejemplos:**

```bash
# Listar todo
g360 list

# Solo plantillas
g360 list templates

# Solo componentes
g360 list components

# Salida JSON
g360 list --json
```

---

### `g360 memory`

Gestiona el **vault de memoria compartida como producto**: un directorio de notas en Markdown (una por decisión, bug, postmortem, riesgo o nota) con frontmatter YAML validable y un `INDEX.md` derivado que las indexa todas. El vault es el producto de memoria: lo genera y lo mantiene el equipo, no el asistente.

```bash
g360 memory <subcomando> [vault] [opciones]
```

**Subcomandos:**

| Subcomando | Qué hace |
|---|---|
| `init [vault]` | Crea `notas/` y `INDEX.md` vacío en el vault |
| `new <titulo>` | Crea una nota con frontmatter y la registra en INDEX |
| `validate [vault]` | Valida frontmatter y concordancia con INDEX |
| `export [vault] --out <archivo>` | Exporta notas a JSON |
| `import <archivo> [vault]` | Importa notas desde JSON (usa `--dry-run` para prever) |
| `sync [vault]` | Regenera `INDEX.md` desde las notas existentes |

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--tipo <tipo>` | Tipo de nota: bug, decision, postmortem, seguridad, nota | `nota` |
| `--estado <estado>` | Estado: abierto, resuelto, riesgo-identificado, desplegado-pendiente-de-push, pendiente-de-push | `abierto` |
| `--resumen <texto>` | Resumen de la nota (para `new`) | `` |
| `--autor <nombre>` | Autor de la nota | `agente` |
| `--archivo <ruta>` | Archivo JSON de origen/destino (para `import`/`export`) | `` |
| `--out <ruta>` | Archivo de salida para `export` | `memoria-export.json` |
| `--dry-run` | Previsualizar sin escribir archivos | `false` |
| `--force` | Sobrescribir / importar aunque exista id duplicado | `false` |

**Ruta del vault** (se resuelve en este orden):

1. Argumento `[vault]` del comando.
2. Variable de entorno `G360_MEMORIA_VAULT`.
3. Default: `<cwd>/.memoria` (directorio oculto dentro del proyecto actual).

**Ejemplos:**

```bash
# Inicializar vault en <cwd>/.memoria
g360 memory init

# Crear una nota de decisión
g360 memory new "Decisión de arquitectura" --tipo decision --estado abierto --resumen "Usar Flet para el escritorio"

# Validar todas las notas del vault
g360 memory validate

# Exportar notas a JSON
g360 memory export --out memoria-backup.json

# Importar notas (previsualizar sin escribir)
g360 memory import memoria-backup.json --dry-run

# Vault explícito
g360 memory init C:\proyectos\mi-repo\.memoria
g360 memory validate C:\proyectos\mi-repo\.memoria
```

Cada nota tiene frontmatter obligatorio (`id` UUID v4, `updated_at`, `titulo`, `resumen`) y `tipo`/`estado` con vocabulario controlado (ver `src/schemas/memoria-schema.json`). El `INDEX.md` es derivado: nunca se edita a mano; se regenera con `g360 memory sync`.

Todos los subcomandos aceptan `--dry-run` para previsualizar sin escribir.

---

### `g360 present`

Imprime el árbol de estructura del proyecto y, si existe, su `g360-manifest.json` (nombre, plantilla, versión). **No genera presentaciones.** Para presentaciones usar `g360 slides` (HTML desde `.deck.md`) o `g360 pptx` (PowerPoint).

```bash
g360 present [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--depth <n>` | Profundidad máxima | `3` |

**Ejemplo:**

```bash
g360 present
g360 present ./mi-proyecto --depth 2
```

---

### `g360 audit`

Audita el proyecto para compliance G360 **y autosuficiencia**: que el repo pueda
compilar, ejecutarse y probarse sin el asistente y sin red.

```bash
g360 audit [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--verbose` | Salida detallada |
| `--no-autonomy` | Omitir los checks de autosuficiencia |
| `--ecosystem` | Auditar todos los repos bajo `<ruta>/projects` y mostrar un resumen |
| `--agents` | Verificar integridad de los prompts de agentes instalados (ver abajo) |
| `--context` | Incluir `context_manifest` en la salida JSON |
| `--mode <modo>` | Modo de gate: `informativo` (default) o `bloqueante` |

**Verificación de integridad de agentes (`--agents`):**

```bash
g360 audit --agents
# → verifica que los prompts de agentes no fueron alterados
# → requiere `g360 setup --platform all` (crea ~/.agents/.manifest.json)
```

Compara los hashes SHA-256 guardados en `~/.agents/.manifest.json` contra
los archivos instalados (`~/.agents/`, `~/.config/opencode/`, `~/.config/kilo/`).
Si un prompt cambió desde el setup, lista las rutas y falla; si el cambio es
intencional, regenerá el manifest con `g360 setup --platform all`.

**Checks de autosuficiencia:**

| Check | Falla | Aviso |
|-------|-------|-------|
| `AGENTS.md` | No existe | — |
| Comando de verificación | No se declara en `AGENTS.md` | Solo está en el README |
| `README.md` | No existe | — |
| Lockfile | — | Declara dependencias sin lockfile |
| `.env.example` | — | El código lee variables de entorno sin documentar |
| Tests honestos | — | Hay `skip` / `xfail` / `todo` en archivos de test |

**Check de stack (`g360 audit`):**

El check `stack` verifica que el proyecto use el toolkit correcto para su stack declarado, citando `stacks.json` y `project-types.json`:

- `desktop-flet`: detecta imports de `customtkinter`/`ctkinter` (mezcla de toolkits) y la versión de Flet declarada en `pyproject.toml`/`requirements.txt` contra el target del catálogo (Flet 1.1.4).
- Los hallazgos se emiten como `warning` y **no cambian el código de salida** (exit code); son informativos por defecto.

Criterio: `git clone <repo>` + un comando â‡’ la app levanta y los tests pasan,
sin red y sin intervención humana.

**Ejemplo:**

```bash
g360 audit
g360 audit ./mi-proyecto --verbose
g360 audit --ecosystem C:\ruta\G360-ecosystem
```

**Salida en modo ecosistema:**

```text
Proyecto                     STACK   AGENTS  VERIF   README  LOCK    ENV     TESTS   Estado
-------------------------------------------------------------------------------------------
g360-price-audit             node    âœ“       âœ“       âœ“       âœ“       âœ“       âœ“       ok
g360-ventas-pulse            python  âœ—       !       âœ“       âœ“       âœ“       âœ“       fail
```

---

### `g360 guardian`

Ejecuta el write-gate del agente guardian (auditor de contexto). Evalúa y
registra la aplicación de reglas guardian. Cuando se pasa `--aplicado`,
persiste el write-gate en `.g360/guardian/writes.json` (sidecar de filesystem
real). `--aprobado-por` es requerido cuando `--aplicado` se pasa.

```bash
g360 guardian [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--mode <modo>` | Modo de gate: `informativo` o `bloqueante` | `informativo` |
| `--json` | Salida resultado como JSON | `false` |
| `--context` | Incluir `context_manifest` en la salida | `false` |
| `--aprobado-por <nombre>` | Quién aprobó la aplicación (requerido con --aplicado) | — |
| `--aplicado` | Marca la regla como aplicada y persiste el sidecar | `false` |
| `--artefacto-destino <ruta>` | Ruta del artefacto destino | — |
| `--destino-raiz <ruta>` | Raíz para validar contención del artefacto | — |
| `--aprobado-en <iso>` | Timestamp ISO de aprobación (inyectable) | ahora |
| `--generado-en <iso>` | Timestamp de generación (inyectable) | ahora |

**Exit codes:** `0` (informativo) / `1` (bloqueante con fallo).

**Ejemplos:**

```bash
# Modo informativo (default), salida de texto y persiste el sidecar
g360 guardian --aprobado-por ana --aplicado

# Salida JSON con contexto y persiste el sidecar
g360 guardian --json --context --aprobado-por ana --aplicado

# Modo bloqueante (exit code 1 si hay regla critica fallando)
g360 guardian --mode bloqueante --aprobado-por ana --aplicado
```

La documentación versionada del guardian/write-gate vive en
`src/assets/harness/shared/GUARDIAN.md` e se instala con
`g360 setup` en `~/.agents/GUARDIAN.md`.

---

### `g360 push-api`

Disponible desde `g360-cli` **2.5.0**. Publica commits de una rama local (excepto `main`) vía GitHub REST API cuando
`git push` está bloqueado. **Dry-run por defecto**: nada se escribe en el
remoto a menos que se pase `--apply`.

```bash
g360 push-api [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-d, --dir <ruta>` | Repo git local | `.` |
| `--repo <owner/name>` | Slug remoto (default: parsear `remote origin`) | — |
| `--branch <rama>` | Rama local a publicar (default: rama actual / HEAD) | — |
| `--base <rama>` | Rama base a comparar | `main` |
| `--apply` | Ejecuta la publicación; sin este flag es dry-run | `false` |
| `--pr` | Crear PR tras publicar | `true` |
| `--no-pr` | No crear PR | — |
| `--pr-title <texto>` | Título del PR (default: asunto del último commit) | — |
| `--pr-body <texto>` | Cuerpo del PR (default: resumen determinista de commits del rango) | — |
| `--ff` | Permitir fast-forward de una rama remota existente | `false` |
| `--verify <comando>` | Comando de verificación del repo; debe pasar antes de publicar | — |
| `--no-verify` | Omitir verificación (explícito; se advierte) | `false` |
| `--json` | Salida JSON (plan o resultado) | `false` |

**Exit codes:** `0` ok (incl. dry-run, nada que hacer, PR ya existente) / `1` cualquier fallo, incluido error de uso (commander no usa `2`).

**Ejemplos:**

```bash
# Dry-run default: solo planifica, no escribe nada remoto
g360 push-api

# Publicar rama actual (requiere --apply)
g360 push-api --apply

# Con verificación previa y PR
g360 push-api --apply --verify "npm test"

# Sin PR y sin verificación (no recomendado)
g360 push-api --apply --no-pr --no-verify

# Fast-forward sobre rama remota existente
g360 push-api --apply --ff

# Salida JSON del plan
g360 push-api --json
```

**Notas de seguridad:**

- **Bloqueo duro de `main`/`master`**: nunca se publica sobre `main` ni `master`. Solo ramas de feature.
- **Nunca force**: la actualización de ref es no forzada (`force: false` con el SHA esperado); ante `422` se aborta y se relee el estado remoto.
- **Assert de SHA**: se afirma que el árbol del commit iguala el contenido commiteado (sin cambios sin commitear) antes de publicar.
- **PR opcional**: se publica la rama + PR; el merge y el deploy siguen el flujo normal. Con `--no-pr` se omite el PR.
- **Token solo vía `gh`**: las credenciales salen del keyring de `gh` o de una variable de entorno; nunca del repo, de argv, de logs ni del chat. El token nunca se imprime (`redactToken`).

---

### `g360 agents`

Genera (o actualiza) el `AGENTS.md` de un repo con el comando de verificación
real, derivado del stack: `package.json`, `pyproject.toml`, `uv.lock`,
`go.mod` o `Cargo.toml`.

```bash
g360 agents [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--dry-run` | Simular sin escribir |
| `--force` | Sobrescribir el `AGENTS.md` entero (pierde lo manual) |
| `--ecosystem` | Generar para todos los repos bajo `<ruta>/projects` |

El bloque generado va entre markers `<!-- g360:agents:begin -->` y
`<!-- g360:agents:end -->`: lo que escribas **afuera** de los markers se
conserva, y regenerar es idempotente.

**Ejemplo:**

```bash
g360 agents                              # en el repo actual
g360 agents ./mi-proyecto --dry-run
g360 agents --ecosystem C:\ruta\G360-ecosystem
```

Comandos que detecta por stack:

| Stack | Verificación |
|-------|--------------|
| Node + Vitest/Jest | `npm ci` + `npm test` |
| Node sin script de test | `npm run build && npm run lint` (o los que existan) |
| Python + uv | `uv sync` + `uv run pytest` |
| Python + pip | `pip install -r requirements.txt` + `pytest` |
| Go | `go build ./... && go test ./...` |
| Rust | `cargo build && cargo test` |

---

### `g360 clean`

Limpia código muerto, duplicados y archivos huérfanos del proyecto.

```bash
g360 clean [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--dry-run` | Previsualizar archivos |
| `--force` | Omitir confirmación |
| `--dead` | Eliminar archivos muertos/descontinuados |
| `--duplicates` | Eliminar archivos duplicados |
| `--orphans` | Eliminar archivos huérfanos (sin referencias) |
| `--organize` | Mostrar archivos descolocados |
| `--all` | Ejecutar todas las verificaciones |

**Ejemplos:**

```bash
# Preview de limpieza completa
g360 clean --dry-run --all

# Solo archivos muertos
g360 clean --dead --force

# Solo duplicados
g360 clean --duplicates --force

# Verificar huérfanos (sin eliminar)
g360 clean --orphans --dry-run
```

---

### `g360 health`

Verifica el estado del sistema.

```bash
g360 health [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--verbose` | Info detallada |

**Ejemplo:**

```bash
g360 health
g360 health --verbose
```

---

### `g360 update`

Actualiza g360-cli a la última versión.

```bash
g360 update [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--check` | Solo verificar sin actualizar |

**Ejemplo:**

```bash
# Verificar nueva versión
g360 update --check

# Actualizar
g360 update
```

---

### `g360 config`

Visualiza o modifica la configuración de g360-cli.

```bash
g360 config [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--list` | Listar todas las opciones de configuración |
| `--get <key>` | Obtener valor de una configuración |
| `--set <key=value>` | Establecer un valor de configuración |

**Ejemplos:**

```bash
# Listar configuración disponible
g360 config --list

# Verificar skill actual
g360 config --get skill
```

---

### `g360 setup`

Instala la configuración global del sistema multiagente G360 en tu máquina.

```bash
g360 setup [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--platform <platform>` | Plataforma: opencode, kilo, cline, all | `all` |
| `--reset` | Sobrescribir configuración existente | `false` |
| `--dry-run` | Previsualizar sin escribir | `false` |
| `--model <model>` | Modelo default (reconocido por CLI, sin efecto hasta implementación futura) | `free` |

**Ejemplos:**

```bash
# Instalar todo (OpenCode + Kilo + Cline)
g360 setup

# Solo OpenCode
g360 setup --platform opencode

# Forzar reinstall
g360 setup --platform all --reset

# Preview sin escribir
g360 setup --dry-run

# Usar modelo pago
g360 setup --model paid
```

**Qué instala:**

| Plataforma | Archivos |
|---|---|
| OpenCode | `~/.config/opencode/opencode.json`, `agents/*.md`, `skills/orchestrate/SKILL.md` |
| Kilo | `~/.config/kilo/kilo.jsonc` (shape V1) |
| Cline | `~/.agents/goldfish.ps1` |
| Docs | `~/.agents/HANDOFF.md`, `~/.agents/MULTIAGENTE.md` |

**Además:** antes de escribir, `setup` crea un backup en `~/.backup/<fecha>/`,
y al terminar genera `~/.agents/.manifest.json` (hashes SHA-256 de los archivos
instalados) para verificar integridad con `g360 audit --agents`.

**Verificación:**

```bash
opencode api get /api/agent    # OpenCode
kilo agent list                 # Kilo
g360 audit --agents             # Integridad de prompts instalados
```

> Nota: `--model` es un flag reconocido por la CLI pero actualmente no tiene efecto (dummy). Se acepta con valor `free`/`paid` pero no influye en la instalación. Pendiente de implementar en una versión futura.

---

---

### `g360 scan`

Escanea un directorio para detectar archivos ERP válidos (.xls, .xlsx, .csv).

```bash
g360 scan <directorio> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-r, --recursive` | Buscar recursivamente | `true` |
| `--min-score <n>` | Puntuación mínima de coincidencia | `10` |

**Ejemplos:**

```bash
# Escanear directorio actual
g360 scan .

# Escanear recursivamente con puntuación mínima
g360 scan ./data --min-score 20

# Solo directorio actual (sin recursión)
g360 scan ./exports --no-recursive
```

---

### `g360 validate`

Valida archivos ERP (.xls, .xlsx, .csv) sin procesar completamente.

```bash
g360 validate <archivos...> [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `-r, --recursive` | Buscar recursivamente en directorios |

**Ejemplos:**

```bash
# Validar un archivo
g360 validate factura.xlsx

# Validar múltiples archivos
g360 validate *.xlsx *.xls

# Validar todos los archivos ERP en un directorio
g360 validate ./exports --recursive
```

---

### `g360 ingest`

Procesa archivos ERP y genera un CSV maestro normalizado.

```bash
g360 ingest <input> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-o, --output <archivo>` | Ruta de salida CSV | `maestro_ventas_crm.csv` |

**Archivos de entrada soportados:** `.xls`, `.xlsx`, `.csv`

**Ejemplos:**

```bash
# Procesar un archivo Excel
g360 ingest ventas_sap.xlsx

# Procesar directorio completo
g360 ingest ./exports/ -o consolidado.csv

# Procesar con nombre de salida personalizado
g360 ingest reporte.xlsx -o mi_reporte.csv
```

---

## Plantillas

### python-flet-polished â­ (Estandar actual)

Plantilla desktop Python con Flet — patrones de UI avanzados heredados de produccion.

```
mi-proyecto/
â”œâ”€â”€ main.py
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ app.py
â”‚   â”œâ”€â”€ config/theme.py
â”‚   â”œâ”€â”€ core/constants.py, processor.py
â”‚   â””â”€â”€ ui/dashboard.py, kpi_card.py, search_overlay.py
â”œâ”€â”€ g360_flet/g360_signature.py
â”œâ”€â”€ assets/fonts/, images/, data/
â”œâ”€â”€ run.bat, launch.vbs, build-portable.bat
â”œâ”€â”€ skill.json, pyproject.toml
â””â”€â”€ sync_portable.py
```

### web-pwa

Plantilla Progressive Web App con React.

```
mi-proyecto/
â”œâ”€â”€ index.html
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ main.jsx
â”‚   â”œâ”€â”€ App.jsx
â”‚   â”œâ”€â”€ components/
â”‚   â”‚   â”œâ”€â”€ Header.jsx
â”‚   â”‚   â”œâ”€â”€ FooterSignature.jsx
â”‚   â”‚   â””â”€â”€ LoadingOverlay.jsx
â”‚   â””â”€â”€ styles/main.css
â”œâ”€â”€ vite.config.js
â”œâ”€â”€ package.json
â””â”€â”€ skill.json
```

### lit-web

Plantilla Web Components con Lit.

```
mi-proyecto/
â”œâ”€â”€ index.html
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ index.js
â”‚   â”œâ”€â”€ components/
â”‚   â”‚   â””â”€â”€ app-root.js
â”‚   â””â”€â”€ styles/
â”‚       â””â”€â”€ main.css
â”œâ”€â”€ vite.config.js
â”œâ”€â”€ package.json
â””â”€â”€ skill.json
```

### solid-web

Plantilla con SolidJS.

```
mi-proyecto/
â”œâ”€â”€ index.html
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ index.jsx
â”‚   â”œâ”€â”€ components/
â”‚   â”‚   â””â”€â”€ App.jsx
â”‚   â””â”€â”€ styles/
â”‚       â””â”€â”€ main.css
â”œâ”€â”€ vite.config.js
â”œâ”€â”€ package.json
â””â”€â”€ skill.json
```

### svelte-web

Plantilla con SvelteKit.

```
mi-proyecto/
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ app.html
â”‚   â”œâ”€â”€ app.css
â”‚   â”œâ”€â”€ routes/
â”‚   â”‚   â””â”€â”€ +page.svelte
â”‚   â””â”€â”€ core/
â”‚       â””â”€â”€ skill.json
â”œâ”€â”€ svelte.config.js
â”œâ”€â”€ package.json
â””â”€â”€ skill.json
```

### web-pwa (React)

Plantilla React + Vite con PWA.

```
mi-proyecto/
â”œâ”€â”€ index.html
â”œâ”€â”€ app.js
â”œâ”€â”€ styles.css
â”œâ”€â”€ manifest.json
â””â”€â”€ package.json
```

### python-cli

Plantilla CLI de Python con estructura argparse completa.

```
mi-cli/
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ main.py
â”‚   â””â”€â”€ core/
â”‚       â””â”€â”€ skill.json
â”œâ”€â”€ requirements.txt
â”œâ”€â”€ run.bat
â”œâ”€â”€ build-portable.bat
â””â”€â”€ skill.json
```

### python-flet (LEGACY)

> âš ï¸ **Deprecado** — Usar `python-flet-polished` para nuevos proyectos.

Plantilla GUI de escritorio con **Flet** para apps de contexto ERP.

```
mi-app/
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ main.py                  â† Punto de entrada con IngestionPanel integrado
â”‚   â”œâ”€â”€ core/
â”‚   â”‚   â”œâ”€â”€ ingestion.py         â† Normalizador de datos ERP
â”‚   â”‚   â”œâ”€â”€ g360_theme.py        â† Tema visual G360
â”‚   â”‚   â””â”€â”€ skill.json
â”‚   â”œâ”€â”€ ui/
â”‚   â”‚   â””â”€â”€ ingestion_panel.py   â† Panel Flet para carga .xls/.xlsx
â”‚   â””â”€â”€ export/
â”‚       â””â”€â”€ __init__.py
â”œâ”€â”€ pyproject.toml                â† Dependencias: flet, pandas, g360-core
â”œâ”€â”€ run.bat
â”œâ”€â”€ build.bat
â””â”€â”€ skill.json
```

**Normalización de datos:** La ingesta aplica transformaciones automáticas:
- Parseo de referencias (`F01/201-243065` â†’ tipo, serie, periodo, número)
- Separación de sucursales (nombre + dirección)
- Clasificación de documentos (RUC 11 dígitos / DNI 8 dígitos)
- Normalización monetaria con auto-detección de formato SAP/Spring
- Cantidad + Cantidad FAE â†’ cantidad_total + tipo_transaccion
- **Clasificación comercial**: VENTA / DEVOLUCION / AJUSTE con subtipos PRECIO_LINEA, CARGO_FIJO, SIN_BASE
- **Precio efectivo**: PRECIO_BASE (físico) y RECARGO_UNITARIO (financiero) separados
- Cruce de NC/NDB contra facturas referenciadas para determinar ajustes de precio por línea
- Purga de filas total/general/acumulado
- **Columnas derivadas para UI**: `cliente_label`, `vendedor_label`, `articulo_label`, `linea_label`, etc. (ID - NOMBRE)
- **Cliente completo**: `cliente_full_label` = ID_CLIENTE - DOC_CLIENTE_CLEAN - NOM_CLIENTE
- **Código de factura**: `doc_completo` = TPO_DOC + SERIE_DOC + NRO_DOC (ej: "F204-56287")
- **Precio unitario**: `precio_base` = SOLES / CANTIDAD

### python-flet-migrate

Plantilla para migrar aplicaciones Tkinter/CTkinter a Flet.

```
mi-app/
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ main.py
â”‚   â””â”€â”€ migrate_tkinter.py
â”œâ”€â”€ requirements.txt
â””â”€â”€ skill.json
```

### python-customtkinter

Plantilla GUI de escritorio con **CustomTkinter** (tema oscuro moderno).

```
mi-app/
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ main.py
â”‚   â””â”€â”€ core/
â”‚       â””â”€â”€ skill.json
â”œâ”€â”€ requirements.txt
â”œâ”€â”€ run.bat
â””â”€â”€ build-portable.bat
```

---

## Componentes

### g360-signature

Firma G360 para proyectos web (Web Component).

```html
<!-- Modo para clientes -->
<g360-signature mode="powered"></g360-signature>

<!-- Modo propio -->
<g360-signature mode="own"></g360-signature>

<!-- Con versión -->
<g360-signature mode="powered" version="1.0.0"></g360-signature>
```

**Atributos:**
- `mode`: "own" (G360 by ccusi) o "powered" (powered by G360)
- `version`: Número de versión opcional

**Características:**
- Isotipo: 3 puntos verticales + chevron >
- Colores: #00d084 (verde), #94a3b8 (gris)
- Opacidad: 0.4 por defecto, 1.0 en hover
- Tema: auto-detecta prefers-color-scheme

### G360DragModal

Modal draggable para interfaces.

```jsx
import G360DragModal from './g360/components/G360DragModal.jsx';

G360DragModal({
  isOpen: true,
  title: 'Configuración',
  onClose: () => setOpen(false),
  children: '<p>Contenido del modal</p>'
});
```

---

## Skills

Los skills definen el estilo visual, dispositivo y signature del proyecto.

### corporativo

Proyectos para clientes - estilo corporativo conservador (PC).

### corporativo-movil

Proyectos para clientes - estilo corporativo - enfoque móvil.

### corporativo-g360

Proyectos para clientes con colores G360 vibrantes (PC).

### corporativo-g360-movil

Proyectos para clientes con colores G360 - enfoque móvil.

### moderno

Herramientas propias G360 - estilo innovador (PC).

### moderno-movil

Herramientas propias G360 - estilo innovador (móvil).

### minimalista

Proyectos minimalistas - scripts, CLI, Python.

### custom

Configuración personalizada - colores ajustables.

### flet-desktop

Aplicaciones de escritorio Flet - estilo moderno G360 (PC).

### flet-desktop-corporativo

Aplicaciones Flet para clientes - estilo corporativo conservador.

### cipsa

Proyectos con marca CIPSA - favicon CIPSA rojo, logo corporativo, signature "powered by G360".

### cipsa-movil

Apps móviles con marca CIPSA - favicon CIPSA rojo, logo corporativo, enfoque móvil.

### flet-desktop-polished

App Flet desktop con patrones UI avanzados: dual theme, auto-refresh, hash cache, search debounce, KPI glow, G360 signature widget. **Estandar actual para Flet.**

### react-web

Aplicaciones web con React/JSX - estilo G360 moderno.

### solid-web

Aplicaciones web con SolidJS - estilo G360 moderno.

### svelte-web

Aplicaciones web con Svelte/SvelteKit - estilo G360 moderno.

### lit-web

Aplicaciones web con Lit Web Components - estilo G360 moderno.

### customtkinter

Aplicaciones desktop con CustomTkinter - estilo G360 moderno.

### Ejemplos de uso

```bash
# Al crear proyecto
g360 init mi-proyecto --skill corporativo-movil

# Cambiar skill después
g360 set-skill moderno

# Ver skills disponibles
g360 list skills

# Aplicar marca a proyecto existente
g360 bring brand/cipsa

# Convertir proyecto con nuevo skill
g360 convert . --skill flet-desktop-polished --force
```

---

## Convenciones de Nombres

Las aplicaciones G360 siguen un sistema de nomenclatura estandarizado para ser identificables y consistentes en el ecosistema.

### Clases UI

| Sufijo | Uso | Ejemplo |
|--------|-----|---------|
| `App` | Orquestador principal | `StockMonitorApp`, `G360App` |
| `Dashboard` | Vista principal con KPIs | `SalesDashboard` |
| `Card` | Tarjeta reutilizable | `KpiCard`, `WarehouseCard` |
| `Modal` | Ventana modal | `ExportModal`, `SearchModal` |
| `Overlay` | Capa flotante | `SearchOverlay`, `LoadingOverlay` |
| `Badge` | Indicador pequeno | `HealthBadge` |
| `Chip` | Tag seleccionable | `WarehouseChip` |
| `Table` | Tabla de datos | `ProductTable` |

### Funciones/Metodos

| Prefijo | Uso | Ejemplo |
|---------|-----|---------|
| `_setup_` | Inicializacion | `_setup_page()`, `_setup_theme()` |
| `_build_` | Construccion UI | `_build_header()`, `_build_content()` |
| `_on_` | Event handlers | `_on_click()`, `_on_refresh()` |
| `_fetch_` / `_download_` | Obtencion datos | `_fetch_data()`, `_download_api()` |
| `_load_` / `_save_` | Persistencia | `_load_cache()`, `_save_data()` |
| `_update_` / `_refresh_` | Actualizacion | `_update_ui()`, `_refresh_kpis()` |
| `_show_` / `_hide_` | Visibilidad | `_show_loading()`, `_hide_overlay()` |
| `_toggle_` | Cambio estado | `_toggle_theme()` |
| `_validate_` | Validaciones | `_validate_input()` |

### Archivos

| Capa | Convention | Ejemplo |
|------|------------|---------|
| Entry | `main.py` | `main.py` |
| App | `app.py` | `app.py` |
| Config | `config/*.py` | `theme.py`, `constants.py` |
| Core | `core/*.py` | `processor.py`, `downloader.py` |
| UI | `ui/*.py` | `dashboard.py`, `kpi_card.py` |
| Modals | `ui/modals/*.py` | `export_modal.py` |

> Para mas detalles, ver [`FLET-NAMING-CONVENTIONS.md`](./FLET-NAMING-CONVENTIONS.md)

---

## Configuración

### g360-manifest.json

Archivo de manifiesto del proyecto.

```json
{
  "name": "mi-proyecto",
  "template": "web-pwa",
  "version": "1.0.0",
  "createdAt": "2024-01-01T00:00:00.000Z",
  "assets": [
    {
      "name": "components",
      "addedAt": "2024-01-01T00:00:00.000Z"
    }
  ]
}
```

### Configuración Global

```bash
# Directorio de configuración
~/.g360/

# Assets cacheados
~/.g360/cache/
```

---

## API

### Módulo Principal

```javascript
import { g360 } from 'g360-cli';

await g360.init({ name: 'proyecto', template: 'web-pwa' });
await g360.bring('components');
await g360.audit({ path: '.', verbose: true });
await g360.clean({ path: '.', force: true });
```

---

## Estructura

```
g360-cli/
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ cli.js           # Entrada principal CLI
â”‚   â”œâ”€â”€ commands/         # Comandos (init, bring, audit, scan, validate, ingest, etc.)
â”‚   â”œâ”€â”€ lib/             # Utilidades (assets, auditor, config, logger, validator, etc.)
â”‚   â”œâ”€â”€ schemas/         # Schemas de validación
â”‚   â””â”€â”€ assets/          # Assets embebidos
â”‚       â”œâ”€â”€ templates/    # Plantillas de proyecto
â”‚       â”œâ”€â”€ components/   # Componentes G360
â”‚       â”œâ”€â”€ brand/        # Sistema de marca v2.0.0 (G360 + CIPSA)
â”‚       â”œâ”€â”€ ingestion/    # Módulo de ingesta ERP (bring)
â”‚       â”œâ”€â”€ engine/      # G360 Engine
â”‚       â”œâ”€â”€ snippets/    # Snippets de código reutilizables
â”‚       â””â”€â”€ config/      # Configuraciones (g360-skills.json, agent-skills.json, project-types.json)
â”œâ”€â”€ py/                  # Paquete Python publicable en PyPI
â”‚   â”œâ”€â”€ pyproject.toml   # g360-core
â”‚   â””â”€â”€ src/g360_core/   # commercial_engine.py, pipeline.py, processor.py, batch_processor.py, utils.py
â”œâ”€â”€ package.json
â”œâ”€â”€ CHANGELOG.md
â”œâ”€â”€ README.md
â””â”€â”€ LICENSE
```

---

## Scripts

| Comando | Descripción |
|---------|-------------|
| `npm run build` | Build portable con pkg (g360.exe) |
| `npm run build:portable` | Especificar target node18-win-x64 |
| `npm test` | Ejecutar tests con Vitest (258 tests) |
| `npm run prepublishOnly` | Validación antes de publicar en npm (tests + schemas + files + versión) |

---

## Testing

```bash
npm test            # Vitest — 258 tests
npm run test:watch  # Modo watch
npm run test:ui     # UI interactiva
npm run test:coverage
```

**Cobertura actual (v2.6.0):**
- `commands/`: init, bring, list, audit, set-skill, addon
- `lib/`: manifest, validator, asset-validator, python_runner, ui-review, version-sync
- ****258 passing****

---

## Contribución

1. Fork el repositorio
2. Crea una rama (`git checkout -b feature/nueva-funcion`)
3. Commit tus cambios (`git commit -m 'Agregar nueva función'`)
4. Push a la rama (`git push origin feature/nueva-funcion`)
5. Abre un Pull Request

---

## Licencia

MIT License - ver [LICENSE](LICENSE) para más detalles.

---

## Ecosistema G360

Este proyecto forma parte de la familia de microherramientas **G360** para apoyo CRM y gestión de datos en escritorio, enfocadas en áreas como ventas, finanzas y logística.

### Identidad Visual G360

- **Isotipo**: 3 puntos verticales paralelos (gris-verde-gris) + chevron `>`
- **Colores**: #00d084 (verde), #94a3b8 (gris)
- **Marca**: G360 - Microherramientas para apoyo CRM y datos en escritorio
- **Implementación**: Usar `g360-signature` para branding consistente

### Herramientas Relacionadas

- **[g360-signature](https://github.com/carloscus/g360-signature)**: Web component de branding G360
- **[g360-order-xlsx](https://github.com/carloscus/g360-order-xlsx)**: Procesador de cotizaciones Excel
- **[g360-day-calculator](https://github.com/carloscus/g360-day-calculator)**: Calculadora de días laborables
- **[g360-master-data](https://github.com/carloscus/g360-master-data)**: Gestión de datos maestros

---

### `g360 addon`

Gestión de addons y paquetes de desarrollo.

```bash
g360 addon <comando> [paquete] [opciones]
```

**Comandos:**
- `install <package>` - Instala un addon (core o dev-tool)
- `list` - Lista addons instalados
- `remove <package>` - Desinstala un addon

**Opciones:**
| Opción | Descripción |
|--------|-------------|
| `-p, --path <ruta>` | Ruta destino (default: `.`) |
| `--dry-run` | Previsualizar cambios |
| `--force` | Forzar reinstalación/remoción |

**Ejemplos:**
```bash
# Instalar paquete de diseño (core)
g360 addon install @google/design.md

# Instalar kit de testing (dev)
g360 addon install @g360/testing

# Listar addons
g360 addon list

# Remover addon
g360 addon remove @google/design.md
```

**Registro de addons:**
- 🧪��›ï¸ Core Dev: Van a `dependencies` (producción)
- 🧪��› ï¸ Dev Tools: Van a `devDependencies` (desarrollo)

---

### `g360 docs`

Genera o actualiza la documentación del proyecto.

```bash
g360 docs [level] [opciones]
```

**Niveles:**

| Nivel | Archivo generado | Descripción |
|---|---|---|
| `readme` (default) | `README.md` | Logo, diagrama Mermaid, quick start, identidad, firma |
| `architecture` | `ARCHITECTURE.md` | Diagrama de arquitectura general + flujo de datos |
| `business-rules` | `BUSINESS_RULES.md` | Reglas de negocio (solo Python con commercial_engine) |
| `dependencies` | `docs/generated/dependencies.mmd` | Dependencias entre módulos |
| `classes` | `docs/generated/classes.mmd` | Relaciones entre clases e interfaces |
| `code-graph` | `docs/generated/code_graph.mmd` | Grafo de código (proyectos grandes) |
| `all` | Todos los anteriores | Todos los niveles aplicables |

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--level <nivel>` | Nivel de documentación | `readme` |
| `--project <ruta>` | Ruta del proyecto | `.` |
| `--dry-run` | Previsualizar sin escribir | `false` |

**Ejemplos:**

```bash
# Generar README con diagrama
g360 docs

# Generar toda la documentación
g360 docs --level all

# Generar BUSINESS_RULES para un proyecto Python
g360 docs --level business-rules --project ./mi-proyecto

# Previsualizar sin escribir
g360 docs --level all --dry-run
```

---

### `g360 lint`

Revisa la consistencia de nomenclatura, detecta funciones duplicadas y verifica la sintaxis del proyecto.

```bash
g360 lint [level] [opciones]
```

**Niveles:**

| Nivel | Qué revisa |
|---|---|
| `naming` | Nomenclatura de funciones, clases, variables y archivos |
| `duplicates` | Funciones duplicadas con nombres iguales o diferentes |
| `syntax` | Errores de sintaxis en archivos JS y Python |
| `structure` | Archivos faltantes (README.md, skill.json, manifest) |
| `design` | Colores literales fuera de tokens y `px` mágicos no envueltos en `var(--g360-*)` (ver `AGENTS-UIUX.md`) |
| `all` (default) | Todas las anteriores |

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--level <nivel>` | Nivel de lint | `all` |
| `--project <ruta>` | Ruta del proyecto | `.` |
| `--strict` | Falla también con hallazgos importantes (nivel `design`) | `false` |

**Ejemplos:**

```bash
# Revisar todo el proyecto
g360 lint

# Solo revisar nomenclatura
g360 lint --level naming

# Lint de diseño sin failar por importantes
g360 lint --level design

# Lint de diseño estricto (críticos + importantes)
g360 lint --level design --strict

# Revisar un proyecto específico
g360 lint --project ./mi-proyecto
```

**Puntaje:** `g360 lint` asigna un puntaje de 0 a 100 basado en la cantidad de hallazgos.

**Exit codes:** `0` OK / `1` hallazgos críticos de diseño (y importantes con `--strict`) / `2` error de herramienta.

Detalle de reglas y allowlist (`design-lint.allow` sin wildcards): ver [`AGENTS-UIUX.md`](./AGENTS-UIUX.md).

---

### `g360 tokens --check`

Verifica que los archivos de tokens emitidos (`g360-tokens.css`, `g360_tokens.py`, `tokens.go`, `theme.rs`, `g360-tokens.json`) estén sincronizados con la configuración efectiva del proyecto, sin escribir nada.

```bash
g360 tokens --check [--project <ruta>] [--json]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--project <ruta>` | Ruta del proyecto (default: `.`) |
| `--json` | Salida en JSON (para CI) |

**Exit codes:** `0` sincronizados / `1` drift (lista los roles que difieren) / `2` error de resolución de configuración.

Los repos con artefactos de tokens v1 darán drift hasta migrar a v2 (documentado en `CHANGELOG.md`). Detalle del contrato v2: ver [`AGENTS-UIUX.md`](./AGENTS-UIUX.md).

---


### `g360 review`

Revisa la UI del proyecto: tokens de diseño, jerarquía tipográfica y componentes esenciales. Detecta el framework (Flet, React, Solid, Svelte, Lit, Vue, CustomTkinter) y la paleta desde `skill.json`.

```bash
g360 review [level] [opciones]
```

**Niveles:**

| Nivel | Qué revisa |
|---|---|
| `tokens` | Colores hardcodeados vs paleta de `skill.json`, `rgb()` literales, colores fuera de paleta |
| `hierarchy` | Múltiples `<h1>`, saltos de nivel (H1â†’H3), tamaños fuera de escala 10-64, más de 6 pasos tipográficos |
| `components` | 8 esenciales (header, KPI, tabla, drop-zone, loading, firma, export, búsqueda) + antipatrones (sin loading, errores silenciosos, `print`/`console.log` en UI, archivos >400 líneas) |
| `all` (default) | Todas las anteriores |

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--project <ruta>` | Ruta del proyecto | `.` |
| `--json` | Salida JSON (para agentes) | `false` |

**Ejemplos:**

```bash
# Revisar todo el proyecto
g360 review

# Solo paleta de colores
g360 review tokens

# Salida JSON para un agente
g360 review --json --project ./mi-app
```

**Puntaje:** `g360 review` asigna un puntaje de 0 a 100. Objetivo: >= 90 antes de presentar.

---

### `g360 pptx`

Genera manuales y presentaciones en PowerPoint (.pptx) desde una app G360. Detecta automáticamente el framework (Flet, SvelteKit, Lit, React, Vue), los módulos UI, las capacidades (PWA, Supabase, Excel, búsqueda) y el tema de marca. El archivo se genera **dentro del propio repo de la app**, independiente para cada proyecto.

```bash
g360 pptx [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--mode <tipo>` | Modo de generacion (`manual`, `demo`, `onboarding`) | `manual` |
| `--theme <nombre>` | Tema de marca (`g360`, `cipsa`, `corporate`) | auto-detectado desde `skill.json` |
| `--out <archivo>` | Ruta del archivo de salida | `{repo}/{app-name}-manual.pptx` |
| `--dry-run` | Solo muestra outline sin generar | `false` |

**Modos:**

| Modo | Proposito | Formato |
|------|-----------|---------|
| `manual` | Documentacion de usuario | 16:9 (compartir/imprimir) |
| `demo` | Presentaciones comerciales | 16:9 (proyector/screens) |
| `onboarding` | Guia de inicio rapido | 16:9 |

**Detección automática por framework:**

| Framework | Módulos UI | Capacidad |
|-----------|-----------|-----------|
| Flet | `src/ui/*.py` + `src/ui/modals/` | desde `src/app.py` (auto-refresh, search, export) |
| SvelteKit | `src/routes/**/+page.svelte` (incluye subrutas dinámicas) | desde `package.json` |
| Lit / React / Vue | `src/components/*.js\|ts` | desde `package.json` (supabase, PWA, exceljs, charts, tailwind) |

**Ejemplos:**

```bash
# Generar manual dentro del repo de la app (theme auto-detectado)
g360 pptx ../g360-ventas-pulse

# Manual para app CIPSA (auto-detectado desde skill.json)
g360 pptx ../mi-app --mode manual

# Solo preview del outline
g360 pptx . --dry-run

# Presentacion 16:9 con tema corporate
g360 pptx . --mode demo --theme corporate --out demo.pptx
```

**Estructura generada (16:9 widescreen 13.33x7.5in):**

| # | Slide | Contenido |
|---|-------|-----------|
| 1 | Portada | Nombre + descripcion + tagline + version + logo |
| 2 | ¿Que es? | Descripcion + tarjetas usuario/tecnico + capacidades |
| 3 | Modulos | Tabla de modulos + capturas laterales |
| 4 | Flujo de trabajo | Pasos numerados + capturas |
| 5-N | Features | Una por modulo UI detectado |
| N+1 | Flujos | Modals y workflows (PWA, busqueda en web) |
| N+2 | Arquitectura | Diagrama por capas |
| N+3 | Buenas practicas | Checklist de uso |
| N+4 | Limites conocidos | Solo si el proyecto define `limits` |
| N+5 | Resumen | Sintesis final |

**Screenshots:**

Colocar imagenes en `assets/screenshots/` para inclusion automatica con encaje proporcional (nunca distorsiona):
- `dashboard.png` — vista principal
- `kpi-card.png`, `modal-export.png` — componentes relevantes

Si no hay screenshots, se generan placeholders-guia ("CAPTURA PENDIENTE") que indican que capturar y donde guardarlo.

**Temas disponibles** (design tokens unificados en `design-tokens.js`):

- **`g360`**: Esmeralda `#10B981` sobre slate (default)
- **`cipsa`**: Verde corporativo `#008F5D`, logo CIPSA
- **`corporate`**: Azul marino `#1E40AF`, neutral para apps sin marca

---

### `g360 slides`

Genera un archivo HTML autocontenido, responsive y offline (CSS + JS inline, sin CDN) a partir de un `.deck.md` del ecosistema G360.

```bash
g360 slides <deck.md> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--out <ruta>` | Ruta del HTML de salida | `<dir>/<base>.slides.html` |
| `--out -` | Escribe el HTML puro a stdout | - |
| `--title <texto>` | Título del documento | frontmatter `deck`/`title` |
| `--theme <nombre>` | Tema: `g360` | nombre de `g360-skills.json` | `cipsa` | auto-detectado |
| `--no-brand` | Sin firma/logo ni paleta de marca | `false` |
| `--no-inline-images` | Imágenes por ruta relativa en vez de base64 | `false` |
| `--json` | Resumen JSON `{out, slides, warnings}` a stdout | `false` |
| `--strict` | Cualquier warning => exit 1 | `false` |
| `--dry-run` | Parsea y reporta sin escribir | `false` |

**Códigos de salida:** `0` ok · `1` ejecución (con `--strict`) · `2` uso (archivo inexistente, extensión inválida, formato no reconocido, `--out` no escribible).

**Mutex:** `--json` con `--out -` y `--dry-run` con `--out -` salen con código `2`.

**Formato `.deck.md` (dialecto A v1):**

| Elemento | Sintaxis |
|----------|----------|
| Frontmatter | `---` ... `---` con pares `clave: valor` (`deck`, `title`, `theme`, `date`, `author`, `brand`, `audience`, `register`, `structure`, `motif`) |
| Separador de slide | `## Slide N` (el orden real es de aparición; se reenumera) |
| Layout | `layout: title\|statement\|title-content\|section\|two-column\|composed` |
| Canvas | `Canvas: ink\|paper\|accent` |
| Título / subtítulo | `Title:` / `Subtitle:` |
| Statement | `Statement:` (frase grande, layout statement) |
| Cuerpo | `Body:` con `- ítem` (lista) o párrafo libre |
| Brief / Notes | `Brief:` / `Notes:` (panel oculto, toggle N) |
| Imagen | `Image: ruta\|alt` (relativa al deck) |
| Bloques | `Block: card-grid\|process\|stat-row\|table\|comparison\|icon-list\|timeline\|freeform` |
| Filas de bloque | `celda1 \| celda2 [\| celda3]`; `!` marca celda; `->` o `↓` = flecha vertical |
| Dos columnas | `Left:` / `Right:` (solo `two-column`) |

**Ejemplos:**

```bash
# HTML junto al deck (default)
g360 slides mi-deck.deck.md

# Salida a stdout (HTML puro)
g360 slides mi-deck.deck.md --out -

# Con tema y modo estricto
g360 slides mi-deck.deck.md --theme cipsa --strict

# Resumen JSON sin escribir archivo
g360 slides mi-deck.deck.md --dry-run --json
```

> Seguridad: las imágenes se confinan al directorio del deck (se rechazan rutas absolutas, `..` y symlinks que escapen), el MIME se detecta por magic bytes, SVG no se embebe en v1 y los límites son 2 MB por imagen / 6 MB totales. Todo el contenido del deck se escapa (sin `<a>`, sin `eval`, sin URLs ejecutables).

### `g360 report` — CSV/JSON tabular a HTML vivo autocontenido

Convierte un archivo CSV (RFC-4180) o JSON tabular en **UN archivo HTML autocontenido, interactivo en cliente y offline** (CSS y JS inline, payload JSON embebido, sin CDN, sin `fetch`, sin `eval`/`new Function`), con filtros automáticos, búsqueda global, orden por clic en encabezados, paginación, export CSV cliente, impresión limitada a 1000 filas y firma G360. Tokens v2 light/dark con contraste AA.

```bash
g360 report <input> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `<input>` | Archivo CSV/JSON tabular (obligatorio) | — |
| `-o, --out <ruta\|->` | Ruta de salida HTML; `-` = stdout | `<dir input>/<base>.report.html` |
| `--title <texto>` | Título del reporte | base sin extensión |
| `--kpi <col>` | Columna KPI numérica (repetible; reemplaza selección default) | primeras 4 numéricas |
| `--sort <col[:asc\|desc]>` | Columna y dirección de orden inicial | null |
| `--page-size <N>` | Filas por página (5..200) | 25 |
| `--delimiter <,\|;\|tab>` | Delimitador CSV | detección automática |
| `--encoding <utf8\|latin1>` | Codificación de entrada | utf8 |
| `--strict` | Cualquier aviso → exit 1 | false |
| `--json` | Resumen JSON en stdout | false |
| `--dry-run` | Parsear y reportar sin escribir | false |

**Ejemplos:**

```bash
# Reporte por defecto: genera ventas.report.html junto al CSV
g360 report ventas.csv

# Resumen JSON (el archivo se escribe igual)
g360 report ventas.csv --json --out reporte.html

# Orden inicial descendente por la columna "monto"
g360 report ventas.csv --sort monto:desc --out reporte.html

# Modo estricto: falla si hay avisos de calidad (irregular_rows, mixed_column, unsafe_number)
g360 report ventas.csv --strict

# HTML completo a stdout (sin escribir archivo)
g360 report ventas.csv --out -
```

**Límites y exit codes:** `0` ok · `1` datos (CSV/JSON inválido, sin filas, columna de KPI/sort inexistente o no numérica, `--strict` con avisos) · `2` uso, input inexistente/ilegible, límites (50 000 filas / 8 MB payload embebido) o escritura. Errores a stderr `error: ...`; avisos a stderr `aviso: <code>: <detalle>`. XLSX no es entrada directa: usa `g360 ingest` → CSV y luego `g360 report`.

> Ver detalle completo: [`docs/report-format.md`](./docs/report-format.md).

---

## Integracion con OpenCode

g360-cli incluye integración con **OpenCode** para desarrollo asistido por IA. Esta integración permite que los agentes de IA tengan acceso a los recursos de g360-cli durante el desarrollo.

### Archivo de Skill

El archivo `G360-CLI-SKILL.md` contiene toda la información necesaria para que OpenCode:

- **Recomiende skills apropiados** basándose en el tipo de proyecto
- **Sugiera snippets** relevantes para el contexto de desarrollo
- **Aplique convenciones** del ecosistema G360 automáticamente
- **Genere código** siguiendo los patrones G360
- **Valide compliance** con los estándares G360

### Configuración de OpenCode

El archivo `opencode-config.json` contiene la configuración de integración con OpenCode, incluyendo:

- Rutas a los recursos de g360-cli
- Comandos disponibles para ejecución
- Convenciones de desarrollo del ecosistema
- Configuración de colores y formato

### Uso con OpenCode

Para usar g360-cli con OpenCode:

1. **Asegúrate de tener el repo local**:
   ```bash
   cd "C:\Users\ccusi\Documents\Proyect_Coder\G360-ecosystem\projects\g360-cli"
   ```

2. **Ejecuta comandos g360**:
   ```bash
   node src/cli.js list
   node src/cli.js init <nombre> -t <template> -s <skill>
   ```

3. **OpenCode puede acceder a los recursos**:
   - Skills de identidad visual
   - Snippets de código reutilizables
   - Plantillas de proyecto estandarizadas
   - Componentes G360 predefinidos
   - Convenciones de desarrollo

### Ejemplos de Interacción

#### Crear Nuevo Proyecto

```
Usuario: "Quiero crear una app web para un cliente corporativo"
OpenCode: "Te recomiendo usar el skill 'corporativo-movil' con la plantilla 'web-pwa'. 
¿Quieres que inicialice el proyecto con g360 init mi-proyecto --skill corporativo-movil --template web-pwa?"
```

#### Agregar Componente

```
Usuario: "Necesito un botón con estilo G360"
OpenCode: "Puedo usar el snippet 'g360-button' que incluye los estilos G360 estándar. 
Aquí está el código: <button class='g360-btn'>Click</button>"
```

#### Validar Compliance

```
Usuario: "Verifica si este proyecto cumple con los estándares G360"
OpenCode: "Ejecutaré g360 audit para verificar compliance y te reportaré cualquier problema encontrado."
```

### Recursos Disponibles

#### Skills de Identidad Visual

- `corporativo` - Proyectos para clientes - estilo corporativo conservador (PC)
- `corporativo-movil` - Proyectos para clientes - estilo corporativo - enfoque móvil
- `corporativo-g360` - Proyectos para clientes con colores G360 vibrantes (PC)
- `corporativo-g360-movil` - Proyectos para clientes con colores G360 - enfoque móvil
- `moderno` - Herramientas propias G360 - estilo innovador (PC)
- `moderno-movil` - Herramientas propias G360 - estilo innovador (móvil)
- `minimalista` - Proyectos minimalistas - scripts, CLI, Python
- `custom` - Configuración personalizada - colores ajustables
- `flet-desktop` - Aplicaciones de escritorio Flet - estilo moderno G360 (PC)
- `flet-desktop-corporativo` - Aplicaciones Flet para clientes - estilo corporativo conservador
- `cipsa` - Proyectos con marca CIPSA - favicon CIPSA rojo, logo corporativo
- `cipsa-movil` - Apps móviles con marca CIPSA - enfoque móvil

#### Snippets de Código

**Python CLI**: `cli-argparse-basic`, `cli-subcommands`, `cli-logging`, `cli-config-json`, `cli-progress-bar`, `cli-env-config`, `cli-exit-codes`

**Web Components**: `g360-header`, `g360-button`, `g360-card`, `g360-badge`

**Flet Components**: `flet-page`, `flet-card`, `flet-button`, `flet-nav-rail`, `flet-datatable`, `flet-dialog`, `flet-chart-bar`

#### Plantillas de Proyecto

- `web-pwa` - Progressive Web App with offline support
- `svelte-web` - Svelte web application
- `solid-web` - SolidJS web application
- `lit-web` - Lit web application
- `python-cli` - Python command-line tool
- `python-flet` - Python desktop app with Flet framework
- `python-flet-migrate` - Migrate tkinter/ctkinter app to Flet
- `python-customtkinter` - Python desktop app with CustomTkinter

### Actualización del Skill

Para mantener la integración con OpenCode actualizada:

1. **Sincronizar con g360-cli**: Actualizar `G360-CLI-SKILL.md` cuando se agreguen nuevos skills o snippets
2. **Validar comandos**: Verificar que los comandos de g360-cli funcionen correctamente
3. **Documentar cambios**: Agregar nuevas funcionalidades a la documentación
4. **Testing**: Probar las integraciones con OpenCode regularmente

### Referencias

- **G360-CLI-SKILL.md**: Documentación completa del skill para OpenCode
- **opencode-config.json**: Configuración de integración con OpenCode
- **AGENTS.md**: Guías de desarrollo para agentes en el ecosistema G360

---

## Sistema Multiagente

g360-cli incluye el comando `setup` para instalar la configuración global del sistema multiagente G360 en tu máquina. El sistema se basa en el método **Elefante–Goldfish** y despliega 6 agentes especializados en OpenCode, Kilo y Cline.

### Instalación rápida

```bash
# Instalar g360-cli globalmente
npm install -g g360-cli

# Instalar configuración multiagente
g360 setup --platform all
```

### Agentes desplegados

| Agente | Rol | Modelo base | Variante | OpenCode | Kilo | Cline |
|---|---|---|---|---|---|---|
| `orchestrator` | Clasifica nivel A/B/C, invoca agentes, consolida reporte | opencode/glm-5.3-flash | `#high` | ✓ primary | ✓ primary | — |
| `architect` | Implementa código según especificación | nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b | `#none` | ✓ subagent | ✓ g360-architect | — |
| `proposer` | Produce la especificación técnica (no implementa) | nvidia/stepfun-ai/step-5-preview | `#medium` | ✓ subagent | ✓ g360-proposer | — |
| `adversary` | Ataca suposiciones de specs/plans antes de implementar | nvidia/minimaxai/minimax-m3.1-flash | `#none` | ✓ subagent | ✓ g360-adversary | — |
| `reviewer` | Revisa diff aislado vs criterio de aceptación (Goldfish) | opencode/glm-5.3-flash | `#max` | ✓ subagent | ✓ g360-reviewer | goldfish.ps1 |
| `evaluator` | Consolida reportes del nivel, emite veredicto + recomendación | opencode/qwen3.8-flash | `#xhigh` | ✓ subagent | ✓ g360-evaluator | — |
| `security-auditor` | Busca credenciales, CVEs, rupturas de contrato | opencode/glm-5.3-flash | `#low` | ✓ subagent | ✓ g360-security-auditor | — |
| `data-specialist` | Audita schemas, migraciones, contratos de datos | opencode/glm-5.3-flash | `#low` | ✓ subagent | ✓ g360-data-specialist | — |
| `qa-specialist` | Ejecuta tests, valida equivalencia y visual | nvidia/minimaxai/minimax-m3.1-flash | `#none` | ✓ subagent | ✓ g360-qa-specialist | — |

> Las variantes (`#none`, `#low`, `#high`, `#max`) controlan el nivel de razonamiento ampliado por modelo. Se asignan según coste del error: reviewer → `#max` (gate crítico), orchestrator → `#high`, auditores → `#low`, implementación/QA → `#none`. Ver `docs/decisions.md`.

### Niveles de complejidad

| Nivel | Qué es | Flujo | Gate |
|---|---|---|---|
| **A** | Mantenimiento ligero (typo, estilo, dep menor) | implementa → (qa opcional) | Ninguno |
| **B** | Módulo o funcionalidad nueva | proposer → adversary → architect → reviewer → qa → evaluator → orquestador decide | Reviewer puede bloquear |
| **C** | Estructural (schema, migración, contratos de datos) | data-specialist → proposer → adversary → reviewer ×2 → security-auditor → data-specialist → aprobar humano → architect → qa → evaluator → aprobar humano final | Aprobación obligatoria antes y después |

> Un cambio que toca contratos de datos es **C por definición**, aunque sean 3 líneas.

### Uso desde un repo

Abrir el repo en OpenCode o Kilo e invocar:

```
Usá el agente orchestrator.
Tarea: <descripción concreta>
Repo: <ruta absoluta>
Criterio de aceptación: <criterio verificable>
```

El orquestador clasifica el nivel, invoca los agentes correspondientes y presenta un reporte consolidado antes de cambios estructurales.

### Protocolo de migraciones

Para actualizaciones de frameworks (Flet, React, Svelte, etc.) con breaking changes, consultar `~/.agents/MIGRACIONES.md`. Este archivo existe en `src/assets/harness/shared/` pero **no es copiado automáticamente por `g360 setup`** (solo se instalan `HANDOFF.md` y `MULTIAGENTE.md`). El protocolo cubre: diagnóstico de breaking changes, estrategia de compatibilidad (sin shims automáticos), migración incremental por componentes, y rollback plan.

### Verificación

```bash
opencode api get /api/agent    # OpenCode
kilo agent list                 # Kilo
g360 setup --dry-run           # Preview sin escribir
```

### Archivos instalados

| Destino | Contenido |
|---|---|
| `~/.config/opencode/opencode.json` | 9 agentes + permisos (shape V2) + variantes de modelo |
| `~/.config/opencode/agents/*.md` | Prompts de cada agente con modelo+variante (incluye proposer, evaluator, adversary) |
| `~/.config/opencode/skills/orchestrate/SKILL.md` | Flujo A/B/C + handoff |
| `~/.config/kilo/kilo.jsonc` | Agentes g360-* (shape V1) |
| `~/.agents/HANDOFF.md` | Metodología elefante-goldfish |
| `~/.agents/MULTIAGENTE.md` | Documentación del sistema + reglas de autonomía |
| `~/.agents/goldfish.ps1` | Revisor emulado para Cline |
| `~/.agents/.manifest.json` | Hashes SHA-256 de integridad (ver `g360 audit --agents`) |

---

## Enlaces

- [npm](https://www.npmjs.com/package/g360-cli)
- [GitHub](https://github.com/carloscus/g360-cli)
- [Documentación](#)
- [Reportar Issue](https://github.com/carloscus/g360-cli/issues)
---

**Marca**: G360 · Microherramientas para apoyo CRM y datos en escritorio
**Isotipo**: 3 puntos verticales paralelos (gris-verde-gris) + chevron `>`
**Signature**: G360 by ccusi (`mode: own`, definido en `brand/g360/signature`)
**Powered by**: [g360-signature](https://github.com/carloscus/g360-signature)

> Identidad generada desde `src/assets/brand/brand.json` (Brand System v2.0.0).
> El logo arriba usa `<picture>` con `prefers-color-scheme` para light/dark.


---

## Advanced Testing (v2.1.0)

Esta versión introduce metodologías avanzadas de testing para mayor robustez:

### Property-Based Testing (fast-check)

Verifica invariantes del sistema generando cientos de casos automáticamente:

`ash
npm run test:property  # 6 propiedades verificadas
`

**Propiedades actuales:**
- ersion-sync: package.json y opencode-config.json siempre sincronizados
- platform-enum: --platform solo acepta valores válidos
- uditor-status: Siempre retorna pass/warn/fail
- color-hex-format: Todos los colores en palette son #RRGGBB
- gent-model-format: Modelos siguen formato provider/model
- manifest-integrity: Archivos listados existen en filesystem

### Fuzzing de Seguridad

Tests adversariales que buscan vulnerabilidades:

`ash
npm test  # Incluye 14 casos de fuzzing
`

**Cobertura:**
- **Path traversal**: Detecta intentos de escape con ../, %2f, null bytes
- **Command injection**: Verifica que spawnSync/execSync no interpolen input usuario
- **Encoding attacks**: Prueba double-encoding y Unicode normalization

### End-to-End (E2E) Tests

Flujo completo validado contra repos reales:

`ash
npm test  # 4 tests E2E
`

**Flujos probados:**
1. setup → ring harness → udit en repo temporal
2. Creación estructura G360 sin config global previa
3. Cross-platform path resolution (Windows/Unix)
4. Repo-only mode funciona sin HOME configurado

### Validación Cross-Repo

Los 3 repos downstream validados contra g360 audit:

| Repo | Passed | Failed | Estado |
|------|--------|--------|--------|
| g360-price-audit | 10 | 0 | ✅ Compliant |
| g360-ventas-pulse | 10 | 0 | ✅ Compliant |
| g360-order-xlsx | 10 | 0 | ✅ Compliant |
