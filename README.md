# g360-cli

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/assets/brand/g360/logotypes/logo-g360-light.svg">
  <img alt="G360" height="64" src="src/assets/brand/g360/logotypes/logo-g360-dark.svg">
</picture>

> CLI tool for bootstrapping G360 projects with standardized structure, assets, and identity

[![npm version](https://img.shields.io/npm/v/g360-cli?color=00d084&label=version)](https://www.npmjs.com/package/g360-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![npm downloads](https://img.shields.io/npm/dm/g360-cli?color=94a3b8)](https://www.npmjs.com/package/g360-cli)

## Verificación

Un solo comando deja el repo listo y verifica que todo esté en verde:

```bash
npm ci && npm test
node scripts/validate-assets.js
```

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

## Índice canónico

Tabla tema → documento → contenido. Una fila por cada heading H2–H4 de `git show main:README.md` (133 filas).

| Tema | Documento destino | Contenido |
|------|-------------------|-----------|
| [¿Cómo está organizado el proyecto?](#cómo-está-organizado-el-proyecto) | README | Sección del README |
| Tabla de Contenidos | — | — |
| [Descripción](#descripción) | README | Sección del README |
| [Tecnologías](#tecnologías) | README | Sección del README |
| [Características](#características) | README | Sección del README |
| Versión | — | — |
| [Instalación](#instalación) | README | Sección del README |
| [Requisitos](#requisitos) | README | Sección del README |
| [Instalación global](#instalación-global) | README | Sección del README |
| [Verificar instalación](#verificar-instalación) | README | Sección del README |
| [Publicar nueva versión](#publicar-nueva-versión) | README | Sección del README |
| [Publicar una versión antigua como legacy (ej. 1.22.3)](#publicar-una-versión-antigua-como-legacy-ej-1223) | README | Sección del README |
| [Inicio Rápido](#inicio-rápido) | README | Sección del README |
| [Comandos](#comandos) | README | Sección del README |
| [`g360 init`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 set-skill`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 tokens`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 contracts`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 mcp`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 ui`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 ui check [path]`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 ui init [path]`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 ui update [path]`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 convert`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 signature`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 bring`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 bring harness`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 bring ingestion`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360-core` — Módulos principales](#g360-core---módulos-principales) | README | Sección del README |
| [`commercial_engine.py`](https://github.com/carloscus/g360-cli/blob/main/BUSINESS_RULES.md) | BUSINESS_RULES.md | Detalle en BUSINESS_RULES.md |
| [`batch_processor.py`](#batch_processorpy) | README | Sección del README |
| [`g360 list`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 memory`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 present`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 audit`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 appdata audit`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 sync-check`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 workspace`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 uninstall`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 guardian`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 push-api`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 agents`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 agents-sync`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Sincroniza assets del harness de agentes/prompts/docs (manifest v2 plan-based) |
| [`g360 clean`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 health`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 update`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 config`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 setup`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 scan`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 validate`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 ingest`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 models`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [Plantillas](#plantillas) | README | Sección del README |
| [python-flet-polished â­ (Estandar actual)](https://github.com/carloscus/g360-cli/blob/main/README.md) | README | Sección del README |
| [web-pwa](#web-pwa) | README | Sección del README |
| [lit-web](#lit-web) | README | Sección del README |
| [solid-web](#solid-web) | README | Sección del README |
| [svelte-web](#svelte-web) | README | Sección del README |
| [web-pwa (React)](#web-pwa-react) | README | Sección del README |
| [python-cli](#python-cli) | README | Sección del README |
| [python-flet (LEGACY)](#python-flet-legacy) | README | Sección del README |
| [python-flet-migrate](#python-flet-migrate) | README | Sección del README |
| [python-customtkinter](#python-customtkinter) | README | Sección del README |
| [Componentes](#componentes) | README | Sección del README |
| [g360-signature](#g360-signature) | README | Sección del README |
| [G360DragModal](#g360dragmodal) | README | Sección del README |
| [Skills](#skills) | README | Sección del README |
| [corporativo](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [corporativo-movil](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [corporativo-g360](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [corporativo-g360-movil](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [moderno](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [moderno-movil](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [minimalista](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [custom](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [flet-desktop](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [flet-desktop-corporativo](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [cipsa](#cipsa) | README | Sección del README |
| [cipsa-movil](#cipsa-movil) | README | Sección del README |
| [flet-desktop-polished](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [react-web](#react-web) | README | Sección del README |
| [solid-web](#solid-web) | README | Sección del README |
| [svelte-web](#svelte-web) | README | Sección del README |
| [lit-web](#lit-web) | README | Sección del README |
| [customtkinter](#customtkinter) | README | Sección del README |
| [Ejemplos de uso](#ejemplos-de-uso) | README | Sección del README |
| [Convenciones de Nombres](#convenciones-de-nombres) | README | Sección del README |
| [Clases UI](https://github.com/carloscus/g360-cli/blob/main/FLET-NAMING-CONVENTIONS.md) | FLET-NAMING-CONVENTIONS.md | Detalle en FLET-NAMING-CONVENTIONS.md |
| [Funciones/Metodos](https://github.com/carloscus/g360-cli/blob/main/FLET-NAMING-CONVENTIONS.md) | FLET-NAMING-CONVENTIONS.md | Detalle en FLET-NAMING-CONVENTIONS.md |
| [Archivos](https://github.com/carloscus/g360-cli/blob/main/FLET-NAMING-CONVENTIONS.md) | FLET-NAMING-CONVENTIONS.md | Detalle en FLET-NAMING-CONVENTIONS.md |
| [Configuración](#configuración) | README | Sección del README |
| [g360-manifest.json](#g360-manifestjson) | README | Sección del README |
| [Configuración Global](#configuración-global) | README | Sección del README |
| [API](#api) | README | Sección del README |
| [Módulo Principal](#módulo-principal) | README | Sección del README |
| [Estructura](#estructura) | README | Sección del README |
| [Scripts](#scripts) | README | Sección del README |
| [Testing](#testing) | README | Sección del README |
| [Contribución](#contribución) | README | Sección del README |
| [Licencia](#licencia) | README | Sección del README |
| [Ecosistema G360](#ecosistema-g360) | README | Sección del README |
| [Identidad Visual G360](#identidad-visual-g360) | README | Sección del README |
| [Herramientas Relacionadas](#herramientas-relacionadas) | README | Sección del README |
| [`g360 addon`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 docs`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 lint`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 tokens --check`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 review`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 pptx`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 slides`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [`g360 report` — CSV/JSON tabular a HTML vivo autocontenido](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md) | docs/commands.md | Detalle en docs/commands.md |
| [Integracion con OpenCode](#integracion-con-opencode) | README | Sección del README |
| [Archivo de Skill](#archivo-de-skill) | README | Sección del README |
| [Configuración de OpenCode](#configuración-de-opencode) | README | Sección del README |
| [Uso con OpenCode](#uso-con-opencode) | README | Sección del README |
| [Ejemplos de Interacción](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [Crear Nuevo Proyecto](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [Agregar Componente](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [Validar Compliance](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [Recursos Disponibles](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [Skills de Identidad Visual](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [Snippets de Código](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [Plantillas de Proyecto](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [Actualización del Skill](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [Referencias](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md) | G360-CLI-SKILL.md | Detalle en G360-CLI-SKILL.md |
| [Sistema Multiagente](#sistema-multiagente) | README | Sección del README |
| [Instalación rápida](#instalación-rápida) | README | Sección del README |
| [Agentes desplegados](#agentes-desplegados) | README | Sección del README |
| [Niveles de complejidad](#niveles-de-complejidad) | README | Sección del README |
| [Uso desde un repo](#uso-desde-un-repo) | README | Sección del README |
| [Protocolo de migraciones](#protocolo-de-migraciones) | README | Sección del README |
| [Verificación](#verificación-1) | README | Sección del README |
| [Archivos instalados](#archivos-instalados) | README | Sección del README |
| [Enlaces](#enlaces) | README | Sección del README |
| Advanced Testing (v2.1.0) | — | — |
| Property-Based Testing (fast-check) | — | — |
| Fuzzing de Seguridad | — | — |
| End-to-End (E2E) Tests | — | — |
| Validación Cross-Repo | — | — |

## ¿Cómo está organizado el proyecto?

```mermaid
flowchart TD
    CLI["g360 CLI<br/>cli.js"]
    CMD["Comandos<br/>init · bring · audit · lint · review · tokens · ui · contracts · mcp · clean · convert · docs · pptx · slides · report · ingest · scan · validate · setup"]
    LIB["Librerías<br/>manifest · auditor · validator · logger"]
    ASSETS["Assets<br/>templates · brand · signature · ingestion · harness"]
    PY["g360-core (PyPI)<br/>commercial_engine · pipeline · batch_processor"]
    ERP["Datos ERP<br/>.xls · .xlsx · .csv"]
    IA["Sistema Multiagente<br/>orchestrator · architect · proposer · adversary · evaluator · reviewer · security-auditor · data-specialist · qa-specialist · guardian"]

    CLI --> CMD
    CMD --> LIB
    CMD --> ASSETS
    CMD --> PY
    PY --> ERP
    ASSETS --> IA
```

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
# → 2.9.0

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

## Comandos

La referencia completa de comandos (`g360 <cmd>`, opciones y ejemplos) se movió a [`docs/commands.md`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md).

### `g360 workspace bootstrap [dir]`

Clona los repositorios declarados en `<dir>/workspace.catalog.json` bajo
`<dir>/projects/<name>`, **a menos que exista un `workspace.json` v2 válido**,
en cuyo caso `workspace.json` v2 es la fuente exclusiva y tiene precedencia
total sobre el catálogo (el catálogo no se lee ni se valida). Todo el plano se
valida antes de escribir o clonar. `workspace.json` v1 nunca se modifica: si
existe se valida (inválido => exit 2) y tras clonar se reutilizan
`initWorkspace`/`syncWorkspace`. Al final corre `auditWorkspaceInformative`
informativa como librería (no cambia el exit; omite repos sin `node_modules`
para no dar falso rojo; fallo interno => aviso).

**Precedencia de fuentes (Q-028d-2):** `workspace.json` v2 válido gana sobre
`workspace.catalog.json`; el catálogo no se fusiona con el manifest v2 y
`bootstrap` **no modifica** `workspace.json`. `sync` preserva `workspace.json`
byte a byte y acepta v1 y v2 (`repos[]` no es consumido por `sync`); `init`
sigue emitiendo `workspace.json` v1. No hay migración automática v1→v2 ni
`init --v2`. El campo `branch` es metadata; `bootstrap` no lo usa para clonar.

| Opción | Descripción | Default |
|--------|-------------|---------|
| `[dir]` | Directorio destino (prioridad sobre `--dir`) | `.` |
| `--dir <ruta>` | Alternativa a `[dir]` | `.` |
| `--dry-run` | Previsualizar sin clonar ni escribir | `false` |
| `--yes` | Saltar confirmación | `false` |

- **Catálogo y límites:** `{ "version": 1, "repos": [{ "name", "url" }] }`
  (sin `branch` ni `schemaVersion`); ejemplo en
  `src/assets/workspace/examples/workspace.catalog.json` (`version: 1`,
  `repos: []`). Catálogo ausente => 0 clones + aviso, exit 0. Límites:
  <=256 KB y <=200 repos. `name` kebab-case; destinos fijos
  `<dir>/projects/<name>`; rechaza nombres reservados de Windows y duplicados
  case-insensitive.
- **Seguridad:** URLs solo `https://host/ruta`, `ssh://git@host[:puerto]/ruta`
  (user `git` sin password) o `git@host:ruta`; rechaza `file://`, `git://`,
  `ftp://`, `http://`, rutas locales/Windows, credenciales, query, fragment,
  whitespace, opciones git y `::`/`ext::`. Los mensajes de validación
  temprana sanitizan la URL impresa (sin userinfo) en todas las ramas
  (espacios, nulos, `::`, opción `-`, ruta local, backslash, query/fragment y
  scp-style sin `://`, p. ej. `user:secret@host:repo` => `host:repo`), y
  plan/clone solo usan URL sanitizada. `lstat` de la raíz destino y de cada
  destino (incl. `projects/` y templates/archivos gestionados) y re-lstat
  padre/destino inmediatamente antes de cada clone; symlink/junction => aborta.
  Nunca crea el destino antes de clonar; `projects/` se crea con `mkdirSync`
  solo tras plan y confirmación (no en `--dry-run`). Git con `spawn`
  (`shell:false`, `cwd`, `windowsHide:true`), timeout 120s y allowlist exacta:
  `--version`, `rev-parse --show-toplevel`, `config --get remote.origin.url`,
  `clone <url> <dest>`; entorno reducido (mínimo) sin `GIT_*`, no interactivo,
  `protocol.file.allow=never`, `core.hooksPath=`. La detección de herramientas
  (`--version`) usa el mismo entorno mínimo, no hereda `process.env`.
- **Idempotencia:** repo existente con origin equivalente => `unchanged` (si
  cambia el transporte se reporta `origin equivalente (transporte distinto)`);
  origin distinto => exit 2 sin destruir; directorio vacío existente => se
  clona normalmente; directorio parcial no vacío sin `.git` => exit 2 sin
  borrar. `--dry-run` con errores de plan reporta y sale 2; sin errores reporta
  también el plan de init/sync del workspace (archivos que se crearían /
  actualizarían / preservarían) sin escribir. En ejecución real con éxito se
  presenta el resultado de init/sync (`Workspace init|sync`, entradas y
  contadores), no solo los fallos. Confirma una sola vez si hay clones (TTY
  con `node:readline` ESM); `--yes` la salta; 0 clones => sin prompt; sin TTY
  y sin `--yes` => exit 2. Contadores separados `cloned`, `unchanged`,
  `failed`, `skipped`, `originMismatch`, `errors`; `failed` se suma a `errors`
  y no cae en `skipped`; la auditoría informativa final corre solo en real y
  con exit 0, e imprime su resumen (auditados / omitidos / con fallos) sin
  cambiar el exit.

| Código | Significado |
|--------|-------------|
| `0` | OK: catálogo ausente (0 clones + aviso), 0 clones, dry-run sin errores de plan, o todos clonados / sin cambios. |
| `2` | Error de uso (`--bogus`), catálogo o `workspace.json` inválidos (v1 o v2), error de plan (origin distinto, parcial sin `.git`, symlink/junction), dry-run con errores de plan, `git`/`node` ausentes, sin TTY y sin `--yes`, confirmación cancelada o clone fallido. |

#### Regenerar el catálogo (`seed-workspace-catalog`)

El asset `src/assets/workspace/examples/workspace.catalog.json` se regenera desde los checkouts locales bajo `projects/` sin red:

```bash
node scripts/seed-workspace-catalog.mjs --projects <dir> --output <file> [--check]
# o bien
npm run seed:workspace-catalog   # repo-only: scripts/ no viaja en el paquete npm
```

Lee `git remote -v` y las refs locales de cada repo, valida nombre/URL/branch y escribe JSON determinista (LF, `\n` final). Un repo con `.git` pero sin origin fetch se excluye con aviso `SKIP` (ej. `g360-ventas-reportes` del ecosistema). El campo `branch` es metadata; `bootstrap` no lo usa para clonar. Códigos de salida: `0` escrito/idéntico, `1` difiere o no existe (`--check`), `2` error. El gate `node scripts/validate-assets.js` valida el resultado contra `src/schemas/workspace-catalog-schema.json`. Detalle en [`docs/commands.md`](docs/commands.md) sección `g360 seed-workspace-catalog`.

### `g360 task start|status`

Gestiona tareas del workspace **solo local** (sin fetch/push/merge).
`start` crea worktree+rama en `projects/.trees/<repo>/<rama>`, escribe
metadatos fuera del worktree en `projects/.trees/<repo>/.tasks/<id>.json`
(excepción operativa bajo `.trees/`, no versionada), actualiza la fila de
`projects/COLA.md` a `en curso` (edición in-place de la celda Estado) y,
solo con `HERDR_ENV=1`, intenta abrir Herdr (fallo => warning, exit 0).
`status` muestra worktrees registrados en Git, metadatos, COLA y discrepancias
sin modificar nada.

```bash
g360 task start <repo> <task-id> [--branch <rama>] [--dir <ruta>] [--dry-run]
g360 task status [--dir <ruta>]
```

| Opción (`start`) | Descripción | Default |
|------------------|-------------|---------|
| `<repo>` | Repo bajo `projects/` en kebab-case minúsculas (debe existir y ser repo git; si no, `g360 workspace bootstrap`) | - |
| `<task-id>` | ID de tarea (normalizado: lowercase, no-alfanuméricos -> `-`, trim `-`) | - |
| `--branch <rama>` | Rama a crear | `feat/<task-id-normalizado>-task` |
| `--dir <ruta>` | Punto de partida; se asciende hasta `workspace.json` v1 válido | `.` |
| `--dry-run` | Valida y planifica sin escribir ni invocar Herdr | `false` |

- **Workspace:** `--dir`/cwd se resuelve ascendiendo hasta `workspace.json` v1
  (sin symlink/junction en la ruta); si no hay workspace válido => exit 2.
- **Idempotente y auto-reparable:** la segunda invocación con mismo repo/task-id
  no duplica rama ni worktree; repara rama sin worktree o metadatos faltantes;
  si la rama/identidad difiere, aborta (exit 2). Si la base (`HEAD` registrada)
  cambió, no aborta: conserva la base de los metadatos, reporta el warning
  `BASE_CHANGED` y continúa con exit 0 (la auto-reparación sigue operativa
  aunque `main` haya avanzado). Una
  sola tarea `en curso` por repo (COLA —Repo separado por coma— y metadatos
  `en curso`; los históricos no bloquean). COLA se escribe de forma atómica
  (temp+rename, CAS por hash) y respeta escapes `\|`; IDs duplicados => exit 2.
- **Herdr:** solo con `HERDR_ENV=1`; sondea disponibilidad/capacidad antes de
  abrir (timeout total <=3s) y reporta `opened` o `degraded` con motivo.
- **Códigos de salida:** `0` ok / `2` error de uso o validación / `1` solo
  excepción inesperada. `task status` es read-only (reporta discrepancias con
  exit 0).
- **Guardian / finish:** `start`/`status` no verifican, commitean, mergean ni
  publican. `g360 task finish` (Q-028c-2a, abajo) es Nivel C con aprobación
  humana explícita (`--yes` o `--dry-run`) y solo hace local: verifica,
  commitea y pasa COLA a `en revision`; merge/push/limpieza solo se planifican.

Detalle completo en [`docs/commands.md`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md).

### `g360 task finish`

Cierra **localmente** una tarea iniciada con `g360 task start` (Q-028c-2a):
ejecuta la verificación del repo, commitea los cambios en la rama del worktree
y pasa `projects/COLA.md` de `en curso` a `en revision`. Merge, push y limpieza
solo se **planifican** (no se ejecutan ni se escribe en remotos).

```bash
g360 task finish <task-id> [--dir <ruta>] [--dry-run] [--yes] [--verify <cmd>] [--verify-timeout <ms>] [--local] [--remote]
```

| Opción | Descripción | Default |
|--------|-------------|---------|
| `<task-id>` | ID de tarea (normalizado; busca metadatos en `projects/.trees/<repo>/.tasks/`) | - |
| `--dir <ruta>` | Punto de partida; asciende hasta `workspace.json` v1 válido | `.` |
| `--dry-run` | Ejecuta la verificación y muestra los planes sin commitear ni escribir COLA | `false` |
| `--yes` | Aprobación humana explícita para aplicar (commit + COLA `en revision`) | `false` |
| `--verify <cmd>` | Comando de verificación (pisa la sección `Verificación` de `AGENTS.md`) | `AGENTS.md` del worktree |
| `--verify-timeout <ms>` | Timeout de la verificación en milisegundos (entero > 0) | `600000` |
| `--local` | Modo local (default, no cambia el comportamiento) | `true` |
| `--remote` | Finish remoto (Q-028c-2b): sin `--yes` (o `--dry-run`) imprime el PLAN remoto (0 gh, 0 escrituras). Con `--yes`: finish local (verify → commit → COLA `en revision`) y publica la rama de la tarea (NUNCA main/master) + PR hacia main + verify-remote + COLA `hecha` (sin borrado: worktree, rama y metadatos se conservan con PR abierto), solo si todo remoto sale OK. Rechaza `--merge`/`--ff-main`/`--allow-main` (exit 2 "requiere fila propia") y `--remote --local` (exit 2). | `false` |

- **Aprobación:** sin `--yes` ni `--dry-run` sale 2 sin ejecutar nada.
- **Verificación:** `--verify` o primer bloque de la sección `Verificación` de
  `AGENTS.md` del worktree (líneas unidas con `&&`); si falla o hace timeout
  (600000 ms default; `--verify-timeout`) => exit 2, sin commit ni cambios en COLA.
- **Commit:** en la rama registrada del worktree; si no hay cambios reporta
  `sin cambios` y no commitea.
- **COLA:** celda Estado in-place `en curso` -> `en revision` (atómica,
  temp+rename, CAS por hash); `en revision` es idempotente (`unchanged`).
- **Planes dry-run:** merge (`git merge --no-ff`), push (`git push origin
  <rama>`) y limpieza (`worktree` + metadatos) siempre `executed: false`; se
  muestran pero requieren aprobación y quedan para chunks posteriores.
- **Exit codes:** `0` ok / `dry-run` / `sin cambios`; `2` error de uso o
  validación (`--remote` incluido); `1` solo excepción inesperada.

Detalle completo en [`docs/commands.md`](https://github.com/carloscus/g360-cli/blob/main/docs/commands.md).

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

## Skills

Los skills definen el estilo visual, dispositivo y signature del proyecto.

### cipsa

Proyectos con marca CIPSA - favicon CIPSA rojo, logo corporativo, signature "powered by G360".

### cipsa-movil

Apps móviles con marca CIPSA - favicon CIPSA rojo, logo corporativo, enfoque móvil.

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

> Los skills duplicados (corporativo, flet-desktop-polished y otros) ya están documentados en [G360-CLI-SKILL.md](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md).

## Convenciones de Nombres

Las aplicaciones G360 siguen un sistema de nomenclatura estandarizado para ser identificables y consistentes en el ecosistema.

> Tablas detalladas de clases UI, funciones/métodos y archivos: ver [FLET-NAMING-CONVENTIONS.md](https://github.com/carloscus/g360-cli/blob/main/FLET-NAMING-CONVENTIONS.md).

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

## Reglas de negocio

Las reglas de negocio (clasificación comercial, precio efectivo, cruce de documentos) viven en [BUSINESS_RULES.md](https://github.com/carloscus/g360-cli/blob/main/BUSINESS_RULES.md), junto con `commercial_engine.py`.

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

### g360-core - Módulos principales

El paquete Python `g360-core` (publicado en PyPI) contiene `commercial_engine.py` (reglas de negocio, detalle en BUSINESS_RULES.md) y `batch_processor.py`:

#### `batch_processor.py`

| Función | Propósito |
|---------|-----------|
| `read_erp_file()` | Punto único de lectura: .xls (xlrd), .xlsx (openpyxl), .csv. `dtype=str` preserva ceros a la izquierda |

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
| `npm test` | Ejecutar tests con Vitest |
| `npm run prepublishOnly` | Validación antes de publicar en npm (tests + schemas + files + versión) |

## Testing

```bash
npm test            # Vitest
npm run test:watch  # Modo watch
npm run test:ui     # UI interactiva
npm run test:coverage
```

**Cobertura actual (v2.9.0):**
- `commands/`: init, bring, list, audit, set-skill, addon, push-api, sync-check, appdata, uninstall
- `lib/`: manifest, validator, asset-validator, python_runner, ui-review, version-sync, mcp-protocol, hygiene
- **124 archivos / 2319 tests passing**

---

Metodología de testing (absorbe Advanced Testing):
- **Property-Based Testing (fast-check)**: invariantes generando cientos de casos automáticamente.
- **Fuzzing de Seguridad**: path traversal, command injection, encoding attacks.
- **End-to-End (E2E)**: flujo completo contra repos temporales (setup → bring harness → audit).
- **Validación Cross-Repo**: repos downstream validados contra `g360 audit`.

## Contribución

1. Fork el repositorio
2. Crea una rama (`git checkout -b feature/nueva-funcion`)
3. Commit tus cambios (`git commit -m 'Agregar nueva función'`)
4. Push a la rama (`git push origin feature/nueva-funcion`)
5. Abre un Pull Request

---

## Licencia

MIT License - ver [LICENSE](LICENSE) para más detalles.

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

> Los duplicados de G360-CLI-SKILL.md (ejemplos de interacción, recursos, snippets, plantillas, actualización, referencias) se mantienen únicamente en [G360-CLI-SKILL.md](https://github.com/carloscus/g360-cli/blob/main/G360-CLI-SKILL.md).

## Sistema Multiagente

g360-cli incluye el comando `setup` para instalar la configuración global del sistema multiagente G360 en tu máquina. El sistema se basa en el método **Elefante–Goldfish** y despliega 10 agentes especializados en OpenCode, Kilo y Cline.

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
| `orchestrator` | Clasifica nivel A/B/C, invoca agentes, consolida reporte | opencode-go/glm-5.3-flash | `#high` | ✓ primary | ✓ primary | — |
| `architect` | Implementa código según especificación | nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b | `#none` | ✓ subagent | ✓ g360-architect | — |
| `proposer` | Produce la especificación técnica (no implementa) | nvidia/stepfun-ai/step-5-preview | `#medium` | ✓ subagent | ✓ g360-proposer | — |
| `adversary` | Ataca suposiciones de specs/plans antes de implementar | nvidia/minimaxai/minimax-m3.1-flash | `#none` | ✓ subagent | ✓ g360-adversary | — |
| `reviewer` | Revisa diff aislado vs criterio de aceptación (Goldfish) | opencode-go/glm-5.3 | `#max` | ✓ subagent | ✓ g360-reviewer | goldfish.ps1 |
| `evaluator` | Consolida reportes del nivel, emite veredicto + recomendación | opencode-go/qwen3.8-flash | `#xhigh` | ✓ subagent | ✓ g360-evaluator | — |
| `security-auditor` | Busca credenciales, CVEs, rupturas de contrato | opencode/deepseek-v4.1-flash-free | `#low` | ✓ subagent | ✓ g360-security-auditor | — |
| `data-specialist` | Audita schemas, migraciones, contratos de datos | opencode/deepseek-v4.1-flash-free | `#low` | ✓ subagent | ✓ g360-data-specialist | — |
| `qa-specialist` | Ejecuta tests, valida equivalencia y visual | agnes/agnes-2.5-flash | `-` | ✓ subagent | ✓ g360-qa-specialist | — |
| `guardian` | Contralor de encargo y evidencia (pre-vuelo/cierre), read-only | opencode-go/minimax-m3.1-flash | `#high` | ✓ subagent | ✓ g360-guardian | — |

> Las variantes (`#none`, `#low`, `#medium`, `#high`, `#xhigh`, `#max`; `-` = sin variante) controlan el nivel de razonamiento ampliado por modelo. Se asignan según coste del error: reviewer → `#max` (gate crítico), evaluator → `#xhigh`, proposer → `#medium`, orchestrator → `#high`, auditores → `#low`, implementación/QA → `#none`. Ver `docs/decisions.md`.
>
> La fuente canónica de modelos base, variantes y fallbacks es `src/assets/harness/shared/MODELOS.md` (reflejada por el gate `modelos-doc-sync`). El snapshot versionado vive en `src/assets/config/model-catalog.snapshot.json` y se regenera con `npm run models:refresh` (mantenimiento manual con red, nunca parte de `npm test`). Ver `docs/models-providers.md`.

### Niveles de complejidad

| Nivel | Qué es | Flujo | Gate |
|---|---|---|---|
| **A** | Mantenimiento ligero (typo, estilo, dep menor) | architect (implementa) → qa-specialist (verificación) | Ninguno |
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

Para actualizaciones de frameworks (Flet, React, Svelte, etc.) con breaking changes, consultar `~/.agents/MIGRACIONES.md`. Este archivo existe en `src/assets/harness/shared/` y `g360 setup` instala todos los docs canónicos (`HANDOFF.md`, `MODELOS.md`, `MULTIAGENTE.md`, `MIGRACIONES.md`, `GLOSARIO.md`, `GUARDIAN.md`, `MEMORIA.md`, `sync-rules.ps1`; `AGENTS.md` solo si no existe). El protocolo cubre: diagnóstico de breaking changes, estrategia de compatibilidad (sin shims automáticos), migración incremental por componentes, y rollback plan.

### Verificación

```bash
opencode api get /api/agent    # OpenCode
kilo agent list                 # Kilo
g360 setup --dry-run           # Preview sin escribir
g360 setup --keep-config       # Reinstala preservando tu config de máquina (default)
npm run models:refresh         # Regenera el snapshot del catálogo de modelos (mantenimiento manual con red; no parte de `npm test`)
```

### Archivos instalados

| Destino | Contenido |
|---|---|
| `~/.config/opencode/opencode.json` | 10 agentes + permisos (shape V2) + variantes de modelo |
| `~/.config/opencode/agents/*.md` | Prompts de cada agente con modelo+variante (incluye proposer, evaluator, adversary) |
| `~/.config/opencode/skills/orchestrate/SKILL.md` | Flujo A/B/C + handoff |
| `~/.config/kilo/kilo.jsonc` | Agentes g360-* (shape V1) |
| `~/.agents/HANDOFF.md` | Metodología elefante-goldfish |
| `~/.agents/MULTIAGENTE.md` | Documentación del sistema + reglas de autonomía |
| `~/.agents/MODELOS.md` | Catálogo de modelos base, variantes y fallbacks (canónico) |
| `~/.agents/MIGRACIONES.md` | Protocolo de migraciones de frameworks |
| `~/.agents/GUARDIAN.md` | Reglas del agente guardian (contralor de encargo) |
| `~/.agents/GLOSARIO.md` | Glosario de términos del ecosistema G360 |
| `~/.agents/MEMORIA.md` | Convención del vault de memoria compartida |
| `~/.agents/sync-rules.ps1` | Sincroniza reglas locales con las globales |
| `~/.agents/goldfish.ps1` | Revisor emulado para Cline |
| `~/.agents/.manifest.json` | Hashes SHA-256 de integridad (ver `g360 audit --agents`) |

> Decisiones de arquitectura y niveles: ver [docs/decisions.md](https://github.com/carloscus/g360-cli/blob/main/docs/decisions.md).

### `g360 agents-sync` — Sincronización de assets del harness

`g360 agents-sync` verifica y aplica la sincronización versionada y verificable de los
assets del sistema multiagente (docs compartidas, platform files, cuerpos de prompt y
configs de usuario), usando un manifiesto v2 plan-based en
`<baseDir>/.agents/.manifest.json`.

| Opción | Descripción |
|--------|-------------|
| `--check-repo` | Verifica que el repo tenga los assets del harness (prompts, shared, agents). Read-only. |
| `--check-home` | Verifica que el home tenga un manifest v2 válido sin drift gestionado. Read-only. |
| `--apply-home` | Aplica el plan de instalación en home (escribe docs + platform + manifest v2 atómico). |
| `--dry-run` | Solo previsualiza (no escribe). |
| `--home <dir>` | Directorio base inyectable (requerido con `--json` / `CI=1` sin `--home`). |
| `--json` | Salida JSON pura en stdout (schema `agents-sync-report` v1). |

**Gates y comportamiento:**
- `HOME_REQUIRED` (exit 2) si `--json` o `CI=1` sin `--home`/`baseDir`: nunca se lee `HOME` real en ese modo.
- `MANIFEST_LEGACY` / `MANIFEST_INVALIDATED` → WARN (exit 0), nunca se saltea la verificación.
- `DRIFT_USER_OWNED` → WARN (exit 0): configs de usuario (`.agents/AGENTS.md`, `.config/opencode/opencode.json`, `.config/kilo/kilo.jsonc`) nunca se sobrescriben.
- `DRIFT` (managed) → FAIL (exit 1): archivo gestionado modificado desde el setup.
- `FILE_LOCKED` (EACCES/EBUSY) → WARN (exit 0): no se sobrescribe ese archivo.
- `--apply-home --dry-run` hace 0 escrituras. Cada archivo existente se respalda en
  `.agents/.backup/<ts>/<relpath>` (nunca `.bak`) antes de escribirse.
- Segunda corrida es idempotente: todos los archivos `UNCHANGED`.

**Pin de cardinalidad** (`src/assets/config/harness-pin.json`):
- `sharedDocs: 9` (8 de `src/assets/harness/shared/` + `MEMORIA.md`)
- `promptRoles: 10`, `promptBodies: 10`, `sharedInstalledAssets: 10`
- `goldfish.ps1` es la 10ª entrada condicional (`platform: cline`), no cuenta entre las 9.

**EOL:** el oráculo es `git check-attr eol` (no lectura naive de `.gitattributes`).
Normalización LF es el mecanismo único; no se reescriben assets existentes por EOL.

## Enlaces

- [npm](https://www.npmjs.com/package/g360-cli)
- [GitHub](https://github.com/carloscus/g360-cli)
- [Documentación](#índice-canónico)
- [Reportar Issue](https://github.com/carloscus/g360-cli/issues)
---

**Marca**: G360 · Microherramientas para apoyo CRM y datos en escritorio
**Isotipo**: 3 puntos verticales paralelos (gris-verde-gris) + chevron `>`
**Signature**: G360 by ccusi (`mode: own`, definido en `brand/g360/signature`)
**Powered by**: [g360-signature](https://github.com/carloscus/g360-signature)

> Identidad generada desde `src/assets/brand/brand.json` (Brand System v2.0.0).
> El logo arriba usa `<picture>` con `prefers-color-scheme` para light/dark.

