# G360-CLI Skill para OpenCode

Este skill proporciona acceso a los recursos de g360-cli para desarrollo asistido por IA en OpenCode.

## Descripción

El skill G360-CLI permite a OpenCode acceder a:
- Skills de identidad visual G360
- Snippets de código reutilizables
- Plantillas de proyecto estandarizadas
- Componentes G360 predefinidos
- Convenciones de desarrollo del ecosistema G360

## Politica G360 — Less is More (leer primero)

Toda generacion o refactor de UI obedece estas reglas, sin excepcion:

- NO hardcodear colores. Todo color sale de `skill.json` → `theme` / `var(--g360-*)`.
- NO logica de negocio en UI. `core/` nunca importa el framework UI.
- NO mas de 3 niveles de nesting visual.
- SIEMPRE loading visible en operaciones bloqueantes (fetch, threads, exports).
- SIEMPRE error visible al usuario (toast/SnackBar). Nunca `except: pass` ni `catch {}`.
- NO duplicar componentes. Reusar desde `src/assets/snippets/snippets.json`.
- Un componente por archivo. Archivos UI de maximo 400 lineas.
- Una vista = un solo `<h1>`. Nunca saltar niveles (H1 → H3 prohibido).
- Maximo 6 pasos tipograficos (H1, H2, H3, body, caption, mono).
- Toda app incluye los 8 esenciales: header, KPI card, tabla, drop-zone,
  loading, firma G360, menu export, busqueda.

Verificar con `g360 review` (objetivo >= 90/100) antes de presentar.
En proyectos con harness instalado, el skill `g360-design` (OpenCode) y las
rules `.kilo/rules/g360-*.md` (Kilo Code) aplican esta misma politica.

## Recursos Disponibles

### Skills de Identidad Visual

Los skills definen el estilo visual, dispositivo y signature del proyecto:

- **corporativo** - Proyectos para clientes - estilo corporativo conservador (PC)
- **corporativo-movil** - Proyectos para clientes - estilo corporativo - enfoque móvil
- **corporativo-g360** - Proyectos para clientes con colores G360 vibrantes (PC)
- **corporativo-g360-movil** - Proyectos para clientes con colores G360 - enfoque móvil
- **moderno** - Herramientas propias G360 - estilo innovador (PC)
- **moderno-movil** - Herramientas propias G360 - estilo innovador (móvil)
- **minimalista** - Proyectos minimalistas - scripts, CLI, Python
- **custom** - Configuración personalizada - colores ajustables
- **flet-desktop** - Aplicaciones de escritorio Flet - estilo moderno G360 (PC)
- **flet-desktop-corporativo** - Aplicaciones Flet para clientes - estilo corporativo conservador
- **flet-desktop-polished** - Aplicaciones Flet con patrones UI avanzados (theme dual, auto-refresh, hash cache, search debounce, KPI glow)

### Snippets de Código

#### Python CLI
- `cli-argparse-basic` - Basic argparse CLI structure
- `cli-subcommands` - CLI with subcommands (git-style)
- `cli-logging` - Logging setup for CLI
- `cli-config-json` - Load JSON config file
- `cli-progress-bar` - Progress bar with tqdm
- `cli-env-config` - Environment-based configuration
- `cli-exit-codes` - Exit codes constants

#### Web Components
- `g360-header` - Standard G360 header
- `g360-button` - G360 styled button
- `g360-card` - G360 card component
- `g360-badge` - G360 status badge

#### Flet Components
- `flet-page` - Flet page setup with G360 theme
- `flet-card` - G360 styled Flet Card
- `flet-button` - G360 styled Flet Button
- `flet-nav-rail` - Flet navigation rail for desktop
- `flet-datatable` - Flet DataTable with G360 styling
- `flet-dialog` - Flet modal dialog
- `flet-chart-bar` - Flet bar chart for data visualization
- `flet-chart-line` - LineChart for time series data
- `flet-kpi-card` - Reusable KPI card for dashboards
- `flet-drop-zone` - File upload zone with FilePicker
- `flet-progress-bar` - Styled progress bar for loading states
- `flet-search-field` - Search field with icon
- `flet-tabs` - Tabs for multi-view layouts
- `flet-tooltip` - Rich tooltip on hover
- `flet-pagination` - Pagination control for large tables
- `flet-export-menu` - Export dropdown with PopupMenuButton

#### Pandas / Data Processing
- `pandas-groupby-agg` - Data aggregation with groupby and agg
- `pandas-nc-normalize` - Normalize Notas de Credito from ERP data
- `pandas-calculate-kpi` - Calculate derived KPIs from data
- `pandas-date-range` - Filter DataFrame by date range
- `pandas-gap-analysis` - Gap analysis between catalog and purchases
- `pandas-temporal-compare` - Temporal comparison A vs B period
- `pandas-hhi-index` - Calculate Herfindahl-Hirschman Index

#### Excel / Openpyxl
- `openpyxl-workbook` - Create Excel workbook with G360 styling
- `openpyxl-styled-table` - Write styled table to Excel sheet
- `openpyxl-kpi-sheet` - Create KPI summary sheet with formatting
- `openpyxl-multi-sheet` - Create multi-sheet Excel report

### Plantillas de Proyecto

- **web-pwa** - Progressive Web App with offline support
- **svelte-web** - Svelte web application
- **solid-web** - SolidJS web application
- **lit-web** - Lit web application
- **python-cli** - Python command-line tool
- **python-flet-polished** ⭐ - Python desktop app con Flet — **ESTANDAR ACTUAL** (dual theme, auto-refresh, hash cache, search debounce, KPI glow, G360 signature widget, portable launcher 5 pasos)
- **python-flet** (legacy) - Python desktop app basico con Flet — us `python-flet-polished` para nuevos proyectos
- **python-flet-migrate** - Migrate tkinter/ctkinter app to Flet
- **python-customtkinter** - Python desktop app with CustomTkinter

### Componentes G360

- **g360-signature** - Firma G360 para proyectos web (Web Component)
- **G360DragModal** - Modal draggable para interfaces

## Convenciones de Desarrollo

### Frameworks y Tecnologías

- **SolidJS**: Usa signals y memos en lugar de React hooks
- **File Extensions**: `.jsx` para componentes, `.js` para utilities
- **Imports**: ES6 modules, relative paths preferidos
- **Naming**: camelCase para funciones/variables, PascalCase para componentes, kebab-case para CSS classes
- **Exports**: Both named y default exports para componentes

### Flet Desktop

#### Arquitectura Estandar (python-flet-polished)
```
proyecto-flet/
├── src/
│   ├── core/          # Motor de datos (sin imports de flet)
│   │   ├── constants.py   # URL, rutas, ventana, version
│   │   ├── processor.py   # Logica de negocio (heredar BaseProcessor)
│   │   └── skill.json     # Config del skill aplicado
│   ├── config/
│   │   └── theme.py       # Paleta dual dark/light + persistencia
│   ├── ui/
│   │   ├── dashboard.py   # Layout base: sidebar, KPIs, search overlay
│   │   ├── kpi_card.py    # Card reutilizable con glow backlight
│   │   └── search_overlay.py  # Buscador flotante con debounce
│   └── app.py             # Orquestador: cache, auto-refresh, shutdown
├── g360_flet/
│   └── g360_signature.py  # Widget isotipo G360 (detecta tema auto)
├── assets/
│   ├── fonts/             # Inter + JetBrains Mono Variable
│   ├── images/            # Logos e iconos
│   └── data/              # Datos de muestra + cache runtime
├── skill.json             # Skill G360 aplicado
├── run.bat                # Launcher 5 pasos auto-instalable
├── launch.vbs             # Lanzador minimizado (sin consola)
├── build-portable.bat     # Build EXE standalone con PyInstaller
├── sync_portable.py       # Sincroniza a carpeta portable
└── requirements.txt       # Dependencias
```

#### Convenciones de Nombres (Completo)

**Clases UI** — PascalCase con sufijos identificadores:
| Sufijo | Uso | Ejemplo | Archivo |
|--------|-----|---------|---------|
| `App` | Orquestador principal | `StockMonitorApp`, `G360App` | `app.py` |
| `Dashboard` | Vista principal con KPIs | `SalesDashboard` | `dashboard.py` |
| `Card` | Tarjeta reutilizable | `KpiCard`, `WarehouseCard` | `kpi_card.py` |
| `Modal` | Ventana modal | `ExportModal`, `SearchModal` | `export_modal.py` |
| `Overlay` | Capa flotante | `SearchOverlay`, `LoadingOverlay` | `search_overlay.py` |
| `Badge` | Indicador pequeno | `HealthBadge`, `StatusBadge` | `health_badge.py` |
| `Chip` | Tag seleccionable | `WarehouseChip`, `FilterChip` | `filter_chips.py` |
| `Table` | Tabla de datos | `ProductTable`, `TransferTable` | `product_table.py` |
| `Header` | Cabecera | `DashboardHeader` | `dashboard_header.py` |
| `Footer` | Pie de pagina | `AppFooter` | `app_footer.py` |

**Funciones/Metodos** — camelCase con prefijos semanticos:
| Prefijo | Uso | Ejemplo | Contexto |
|---------|-----|---------|----------|
| `_setup_` | Inicializacion | `_setup_page()`, `_setup_theme()` | `__init__` o metodo de setup |
| `_build_` | Construccion UI | `_build_header()`, `_build_content()` | Metodos de construccion |
| `_on_` | Event handlers | `_on_click()`, `_on_refresh()` | Manejo de eventos |
| `_fetch_` / `_download_` | Obtencion datos | `_fetch_data()`, `_download_api()` | HTTP/API calls |
| `_load_` / `_save_` | Persistencia | `_load_cache()`, `_save_data()` | File I/O |
| `_update_` / `_refresh_` | Actualizacion | `_update_ui()`, `_refresh_kpis()` | Refresco de datos |
| `_show_` / `_hide_` | Visibilidad | `_show_loading()`, `_hide_overlay()` | Toggle UI |
| `_toggle_` | Cambio estado | `_toggle_theme()`, `_toggle_filter()` | Switch estados |
| `_validate_` | Validaciones | `_validate_input()` | Check datos |
| `_format_` / `_transform_` | Transformacion | `_format_date()`, `_transform_data()` | Data processing |
| `_confirm_` / `_alert_` | Confirmaciones | `_confirm_exit()`, `_alert_error()` | Dialogs |

**Variables/Attrs** — snake_case con underscore privado:
| Patroón | Uso | Ejemplo | Contexto |
|---------|-----|---------|----------|
| `_ref_componente` | Referencias UI | `_kpi_row`, `_sidebar` | Atributos de widget |
| `_estado` | State interno | `_raw_data`, `_loading` | Estado de la app |
| `_on_accion` | Callbacks | `_on_refresh`, `_on_theme_toggle` | Callbacks registrados |
| `CONSTANTE` | Globales | `WINDOW_WIDTH`, `CACHE_FILE` | Constantes en modulo |

**Archivos** — snake_case por capa:
| Capa | Convention | Ejemplo |
|------|------------|---------|
| Entry | `main.py` | `main.py` |
| App orchestration | `app.py` | `app.py`, `monitor.py` |
| Config/Theme | `config/*.py` | `theme.py`, `constants.py` |
| Core business | `core/*.py` | `processor.py`, `downloader.py`, `models.py` |
| UI components | `ui/*.py` | `dashboard.py`, `kpi_card.py` |
| UI modals | `ui/modals/*.py` | `export_modal.py`, `detail_dialog.py` |
| Export/Report | `export/*.py` | `excel_report.py` |
| Tests | `test_*.py` | `test_app.py`, `test_processor.py` |

**Pattern de Entry Point** (Obligatorio):
```python
def main(page: ft.Page):
    """Entry point estandar G360."""
    app = G360App(page)
    page.on_close = lambda _: app.shutdown() if hasattr(app, "shutdown") else None

if __name__ == "__main__":
    ft.app(main, view=ft.AppView.FLET_APP)
```

#### Theme Colors (skill flet-desktop)
| Token | Color | Uso |
|---|---|---|
| `bg` | `#0b1220` | Fondo principal |
| `surface` | `#1a2332` | Cards, contenedores |
| `accent` | `#00d084` | Verde G360 primary |
| `text` | `#f0f4f8` | Texto principal |
| `muted` | `#94a3b8` | Texto secundario |
| `success` | `#22c55e` | Exito/positivo |
| `warning` | `#f59e0b` | Advertencia |
| `error` | `#ef4444` | Error/peligro |

Los colores se leen desde `skill.json` via `G360Theme` - **nunca hardcodear**.

Ver `AGENTS-UIUX.md` para:
- Patrones de componente por framework (Flet, React, Solid, Svelte, Lit)
- Convenciones de nomenclatura y estructura de archivos
- Threading, loading states, responsive design
- Checklist de calidad UI/UX

#### Build Portable
- **Herramienta**: PyInstaller (onefile, windowed)
- **Requisito**: VC++ Redistributable en PC destino
- **Script**: `build-portable.bat` (auto-detecta/instala uv, Python, VC++ Redist)
- **Output**: `dist/G360-App.exe` (~50-80 MB)
- **PC limpias**: `run.bat` instala uv → Python 3.11 → .venv → dependencias automaticamente

#### Plantilla python-flet-polished (UI Avanzada)
Herada de patrones probados en production (stock-monitor CIPSA). Incluye:

| Patrón | Implementacion | Archivo |
|--------|---------------|---------|
| Dual theme + persistencia | `src/config/theme.py` | `get_colors()`, `load_theme_preference()`, `save_theme_preference()` |
| Auto-refresh con lock | `src/app.py` | `threading.Lock()`, `threading.Event()`, `_auto_refresh_loop()` |
| Cache con hash diff | `src/app.py` | `_hash_data()`, `_data_changed()` — skip rebuild si no cambio |
| Logger RotatingFileHandler | `main.py` | `RotatingFileHandler(maxBytes=2MB, backupCount=3)` |
| Search con debounce 250ms | `src/ui/search_overlay.py` | `asyncio.sleep(0.25)`, flechas ↑↓, Enter selecciona |
| KPI cards con glow | `src/ui/kpi_card.py` | `BoxShadow` + `border` inferior por color semantico |
| G360 Signature widget | `g360_flet/g360_signature.py` | Detecta tema auto (dark/light), isotipo 3 puntos + chevron |
| Launcher 5 pasos | `run.bat` | Verif internet → uv → Python 3.11 → .venv → shortcut → app |
| Sync portable | `sync_portable.py` | Diferencial por mtime/size, elimina obsoletos |
| Fonts embebidas | `assets/fonts/` | Inter + JetBrains Mono Variable |
| Stale data badge | `src/ui/dashboard.py` | Indicador visual cuando datos vienen de cache |
| Shutdown limpio | `main.py` | `page.on_close` → `_auto_refresh_stop.set()` + `join(timeout=3)` |

Uso:
```bash
g360 init mi-app --template python-flet-polished --skill flet-desktop-polished --portable
```

### Formato y Estilo

- **Indentation**: 2 espacios
- **Line Length**: 100 caracteres máximo
- **Quotes**: Single quotes para JavaScript, double para JSX attributes
- **Semicolons**: Requeridos
- **Trailing Commas**: Requeridos en multi-line objects/arrays

### Organización de Imports

```javascript
// 1. SolidJS imports
import { createSignal, createMemo, onMount } from 'solid-js';

// 2. External libraries
import { utils, writeFile } from 'xlsx';

// 3. Internal modules (relative imports)
import { formatCurrency } from '../utils/formatters';
import ProductTable from '../components/ProductTable';

// 4. Styles (at bottom)
import './App.css';
```

### Manejo de Errores

- Usa try-catch para operaciones async
- Proporciona mensajes de error significativos
- Log errores con contexto
- Fallbacks graciosos para errores visibles al usuario

### Performance

- Usa `createMemo` para computaciones costosas
- Evita re-renders innecesarios con proper dependency tracking
- Usa `For` component para listas en lugar de map
- Lazy load componentes pesados cuando sea posible

### Formato de Moneda y Números

- **Locale**: es-PE (Peruvian Spanish)
- **Currency**: S/ para Peruvian Soles
- **Numbers**: Thousands separator comma, decimal point

### Codificación de Colores

- **Stock Status**: Red para agotado, Yellow para bajo stock, Green para disponible
- **G360 Theme**: #00d084 primary, glassmorphism effects

### Design Tokens (nunca hardcodear colores)

Los colores salen de los tokens del proyecto, no de constantes escritas a mano.

| Stack | Archivo de tokens | Cómo se consume |
|-------|-------------------|-----------------|
| Web (React/Svelte/Solid/Lit/PWA) | `src/styles/g360-tokens.css` | `var(--g360-accent)`, `var(--g360-surface)`, ... |
| Tailwind v4 | `src/styles/g360-tokens.tailwind.css` | `bg-g360-accent`, `text-g360-muted`, ... |
| Python (Flet/CustomTkinter) | `src/core/g360_theme.py` | `theme.accent`, `theme.surface`, ... (lee `skill.json`) |
| Go | `internal/theme/tokens.go` | `theme.Accent` |
| Rust / Tauri | `src-tauri/src/theme.rs` | `theme::dark::ACCENT` |

Reglas:

- **Nunca** escribir `#00d084` (ni ningún hex) en un componente: usar el token.
  Si falta un rol, agregarlo al generador (`src/lib/token-generator.js`) y
  reemitir, no hardcodearlo en el componente.
- Para cambiar la identidad: `g360 set-accent <familia>` — reemite los tokens
  de todos los stacks del proyecto.
- Para regenerar: `g360 tokens [ruta]` (+ `--wire-css` para conectar el token
  file con las hojas de estilo del proyecto).
- Un componente debe funcionar igual en todos los stacks: si un rol existe en
  CSS, tiene que existir en Python, Go y Rust con el mismo nombre.
- **Tema**: el CSS declara `color-scheme: dark light` y cada rol con
  `light-dark(oscuro, claro)`. Un toggle de app es
  `html[data-theme="light"] { color-scheme: light; }`. No escribir reglas de
  tema a mano.

### Nombres de Archivos

- Components: PascalCase (ProductTable.jsx)
- Utilities: camelCase (formatCurrency.js)
- Tests: mismo nombre con extensión .test.js
- Styles: kebab-case (.btn-primary)

## Comandos g360-cli Disponibles

### Flujo de Diseño UI (loop visual — usar antes y durante tocar UI)

```bash
# 1. PLANIFICAR (wireframe en texto antes de generar codigo)
g360 plan-ui <layout> --app "Nombre pantalla" --sections "KPIs,Grafico,Tabla" --out UI-PLAN.md

# Layouts: dashboard-kpi, master-detail, wizard, sidebar-panels, lista-filtros-export
# (composiciones, no widgets sueltos — ver: g360 list layouts)

# 2. IMPLEMENTAR siguiendo el plan aprobado

# 3. VER (captura screenshot de la app Flet corriendo)
g360 capture --project <ruta> [--wait 3] [--timeout 45]
# Nota: para el gate/loop visual (goldens + Flet web/Playwright) usar `g360 ui check`;
# `capture` queda para captura ad-hoc (legacy/desktop).

# 4. El agente LEE el PNG, compara contra UI-PLAN.md y corrige desviaciones

# 5. AUDITAR (review estatico, objetivo >= 90/100)
g360 review --project <ruta>
```

**Regla**: UI nueva nunca empieza en codigo. Primero plan-ui (aprobacion),
despues codigo, despues capture + comparacion, despues review. Repetir
hasta que captura == plan y review >= 90.

`g360 evaluator`: evalúa propuestas de modelo/rol (confidence, riesgo, campos requeridos) y sugiere el modelo a usar.
No confundir con el rol `evaluator` del método multiagente.

`g360 models --role <rol> [--reason <motivo>] [--state-file <ruta>] [--record-failure <modelo>] [--reset] [--exclude-family <familia>]... [--json] [--state-summary]`
Resuelve el siguiente modelo valido de la fila de un rol y permite persistir fallos del breaker fuera del repo. Offline y determinista (no ejecuta modelos, no consulta red). Exit 0 resuelto / 2 uso o valor invalido / 3 fila agotada / 1 estado corrupto o I-O. Estado default: `~/.g360/state/model-breaker.json` (sobrescribible con --state-file). `--state-summary` agrega `stateSummary:{failedModels,failedFamilies}` al doc (post-estado en mutantes; no se emite en errores). Ejemplo de override para el evaluador: `g360 models --role architect --reason timeout --record-failure <modelo> --json` y usar el `model` devuelto.

`g360 models report [--role <rol>] [--min-samples <n>] [--outcomes-file <ruta>] [--json]`
Lee el log JSONL de outcomes de modelos (default `~/.g360/logs/model-outcomes.jsonl`, sobrescribible con --outcomes-file; read-only, nunca escribe) y agrega estadisticas por rol/modelo: `{"minSamples":n,"roles":[{"role","model","family","attempts","ok","fail","failedRate","latencyMs":{"p50","p95"},"samples","insufficientData","rank":n|null}]}`. `--role` se valida contra `model-fallbacks.json` (INVALID_ROLE exit 2) y filtra. Sin datos/log ilegible => `{"minSamples":n,"roles":[]}`, exit 0.

`g360 models --record-outcome <ok|timeout|quota|error> --latency-ms <n> [--role <rol>] [--reason <motivo>] [--state-file <ruta>] [--exclude-family <familia>] [--state-summary] [--json] --outcomes-file <ruta>`
Registra un outcome de modelo (requiere --role + --latency-ms entero >= 0). Resuelve el candidato con reglas Q-036b y, si resuelve, apende una linea al log y devuelve el doc Q-036b con `reason` trimeado. Si agota/falla la resolucion, no escribe outcome y conserva el exit/error; nunca modifica el breaker. El outcome se atribuye a la resolucion del momento del registro (pinning por --model = deuda declarada). El formato de linea es `ts,role,model,outcome,latencyMs,reason` (orden fijo, `redactToken` aplicado, rotacion 7d/20MB con prefijo `model-outcomes`). Fallo de append avisa por stderr `warning: no se pudo registrar el outcome (<basename>): <redactado>` sin contaminar stdout ni cambiar el exit.

`g360 models` sigue siendo **offline y determinista**: no ejecuta modelos, no consulta red, no invoca subagentes y no aplica overrides. El catálogo de modelos base se distribuye versionado en `src/assets/config/model-catalog.snapshot.json` (origen: `opencode models`, 1030 ids, 8 proveedores) y se regenera con `npm run models:refresh`, que es **mantenimiento manual del repo con red** y nunca forma parte de `npm test`. Los gates `model-fallbacks-schema`, `model-equivalences-schema`, `modelos-doc-sync` y `model-catalog-snapshot` validan que `model-fallbacks.json` y `model-equivalences.json` solo usen ids presentes en el snapshot y que `model-equivalences.json` sea mirror 1:1 de `model-fallbacks.json` por rol. Ver `docs/models-providers.md`.

### Inicialización de Proyectos

```bash
# Inicializar nuevo proyecto
g360 init <nombre> [opciones]

# Opciones:
# -t, --template <tipo>     Tipo de plantilla (default: web-pwa)
# -s, --skill <skill>       Skill a usar (default: corporativo-movil)
# -d, --dir <ruta>          Directorio destino (default: .)
# --dry-run                 Previsualizar sin crear
# --force                   Sobrescribir existente
```

### Familias de Acento (derivación simétrica)

```bash
# Ver familias disponibles (las 7 seleccionables)
g360 set-accent

# Cambiar la familia del proyecto (reescribe tokens accent* de skill.json)
g360 set-accent <familia> --project <ruta> [--mode dark|light] [--dry-run]

# Familias: emerald, cyan, azure, indigo, violet, amber, rose
```

**Sistema**: misma estructura de tokens en todas las familias (simetría),
semánticos fijos (`success #22c55e`, `warning #f59e0b`, `error #ef4444`,
`info #3b82f6`), solo cambia el hue. Invariantes validadas por test:
contraste AA (≥4.5) y `dHue(accent, success) ≥ 25°` salvo excepciones de
marca (emerald/teal/cipsa, donde `accent === success` sigue prohibido).

### Tokens v2, Lint de diseño y Gate UI

#### `g360 tokens --check [--project <ruta>] [--json]`

Verifica que los archivos de tokens emitidos (`g360-tokens.css`, `g360_tokens.py`, `tokens.go`, `theme.rs`, `g360-tokens.json`) estén sincronizados con la configuración efectiva del proyecto, sin escribir nada.

| Opción | Descripción |
|--------|-------------|
| `--project <ruta>` | Ruta del proyecto (default: `.`) |
| `--json` | Salida en JSON (para CI) |

**Exit codes:** `0` sincronizados / `1` drift (lista los roles que difieren) / `2` error de resolución de configuración.

Los repos con artefactos de tokens v1 dan drift hasta migrar a v2 (documentado en `CHANGELOG.md`).

#### `g360 lint --level design [--strict]`

Nivel de diseño del linter: detecta colores literales fuera de tokens y `px` mágicos no envueltos en `var(--g360-*)`. Usa `design-lint.allow` (solo paths literales o prefijos; **wildcards rechazados**) y valores allowlist `0, 1px, 50%, 100%, auto, calc(...)`.

| Opción | Descripción |
|--------|-------------|
| `--level design` | Activa el nivel de diseño |
| `--strict` | Falla también con hallazgos importantes (no solo críticos) |

**Exit codes:** `0` OK / `1` críticos (y importantes con `--strict`) / `2` error de herramienta.

Reglas de consumo: texto sobre acento usa SIEMPRE `onAccent`; foco = `focus` (nunca `outline:none` sin reemplazo); `fontMono` solo números/KPIs/código. Detalle: ver [`AGENTS-UIUX.md`](./AGENTS-UIUX.md) §13 y §17.

#### `g360 ui check [path] [--update] [--contrast] [--offline] [--strict] [--json]`

Gate de calidad de UI/UX: manifiesto `ui-states.json`, capturas vs goldens (adaptador web con Playwright o adaptador Flet) y contraste WCAG AA opcional.

| Opción | Descripción |
|--------|-------------|
| `--update` | Actualiza goldens faltantes desde los shots (nunca silencioso; falla si `CI=1`) |
| `--contrast` | Valida contraste WCAG AA (dark y light) de los tokens |
| `--offline` | No instala browsers; falla si faltan en caché (`PLAYWRIGHT_BROWSERS_PATH`) |
| `--strict` | Falla si falta el manifiesto `ui-states.json` |
| `--json` | Salida en JSON |

**Exit codes:** `0` OK / `1` falla de gate / `2` error de herramienta.

#### `g360 ui init [path] [--adapter web|flet] [--force] [--dry-run]`

Copia versionada del kit mínimo (web o flet) al proyecto, exige tokens v2, escribe `ui.json` y `design-lint.allow`.

| Opción | Descripción |
|--------|-------------|
| `--adapter <web\|flet>` | Forzar adaptador (por defecto se detecta) |
| `--force` | Sobrescribir archivos del kit y `ui.json` existentes |
| `--dry-run` | Previsualizar sin escribir archivos |
| `--json` | Salida en JSON |

**Exit codes:** `0` OK / `2` error (directorio no encontrado, tokens v2 ausentes, conflicto).

#### `g360 ui update [path] [--dry-run]`

Compara copias instaladas del kit vs el kit actual y aplica cambios tras diff explícito.

| Opción | Descripción |
|--------|-------------|
| `--dry-run` | Previsualizar cambios sin escribir archivos |
| `--json` | Salida en JSON |

**Kit y manifest:** el kit mínimo tiene 8 componentes (AppShell, PageHeader, KpiCard, DataTable, FormSet, Modal, Toast, States) en `src/assets/kit/`, consumen solo tokens v2. `ui.json` registra `kitVersion`, `tokenSchema` y `adapter`.

Detalle completo: ver [`AGENTS-UIUX.md`](./AGENTS-UIUX.md) §14-17.

### Gestión de Skills

```bash
# Cambiar skill del proyecto actual
g360 set-skill <skill> [opciones]

# Opciones:
# --verbose    Mostrar detalles
# --force      Sobrescribir skill existente
```

### Gestión de Assets

```bash
# Traer assets G360 al proyecto actual
g360 bring [asset] [opciones]

# Opciones:
# -p, --path <ruta>    Ruta destino
# --dry-run            Previsualizar
# --force              Sobrescribir

# Skills variantes (misma simetria, otro hue):
#   moderno-azure, flet-desktop-indigo
#
# Assets disponibles:
#   brand               Assets de marca (SVGs, logos, iconos)
#   brand/cipsa         Aplica marca CIPSA + actualiza skill.json
#   brand/g360          Aplica marca G360 + actualiza skill.json
#   components          Componentes UI reutilizables
#   templates           Plantillas de proyecto
#   skills              Skills de identidad visual
#   layouts             Recetas de composicion de pantallas (a g360/layouts/)
#   layouts/<name>      Un layout especifico (ej. layouts/dashboard-kpi)
#   all                 Todo

# Ejemplo: aplicar marca CIPSA a proyecto existente
#   g360 bring brand/cipsa
#   -> Copia assets a g360/brand/cipsa/
#   -> Actualiza skill.json con logo, signature y colores
```

### Listado de Recursos

```bash
# Listar assets disponibles
g360 list [tipo] [opciones]

# Tipos:
# templates    Lista de plantillas
# components   Lista de componentes
# skills       Lista de skills
# snippets     Lista de snippets
# all          Todo (por defecto)

# Opciones:
# --json       Salida JSON
```

### Auditoría y Limpieza

```bash
# Auditar proyecto para compliance G360
g360 audit [ruta] [opciones]

# Opciones:
# --verbose    Salida detallada
# --no-autonomy    Omitir los checks de autosuficiencia
# --context    Incluir context_manifest en la salida JSON
# --mode <modo>    Modo de gate: informativo (default) o bloqueante

# Check de stack:
# - desktop-flet: detecta imports de customtkinter/ctkinter (mezcla de toolkits)
#   y la versión de Flet vs el target de stacks.json (1.0.5). Los hallazgos son
#   warning y no cambian el exit code.

# Limpiar código muerto, duplicados y archivos huérfanos
g360 clean [ruta] [opciones]

# Opciones:
# --dry-run        Previsualizar archivos
# --force          Omitir confirmación
# --dead           Eliminar archivos muertos/descontinuados
# --duplicates     Eliminar archivos duplicados
# --orphans        Eliminar archivos huérfanos
# --organize       Mostrar archivos descolocados
# --all            Ejecutar todas las verificaciones
```

### `g360 agents-sync` — Sincronización de assets del harness

Sincronización versionada y verificable de assets del sistema multiagente (docs
compartidas, platform files, cuerpos de prompt y configs de usuario), con
manifiesto v2 plan-based en `<baseDir>/.agents/.manifest.json`.

```bash
# Verificar assets del repo (read-only)
g360 agents-sync --check-repo

# Verificar manifest v2 del home (read-only)
g360 agents-sync --check-home --home <dir>

# Aplicar plan de instalación en home (escribe docs + platform + manifest v2)
g360 agents-sync --apply-home --home <dir>

# Preview sin escribir
g360 agents-sync --apply-home --home <dir> --dry-run

# Salida JSON pura (schema agents-sync-report v1)
g360 agents-sync --check-home --home <dir> --json
```

| Opción | Descripción |
|--------|-------------|
| `--check-repo` | Verifica assets del harness en el repo. Read-only. |
| `--check-home` | Verifica manifest v2 del home. Read-only. |
| `--apply-home` | Aplica plan de instalación en home. |
| `--dry-run` | Solo previsualiza (0 escrituras). |
| `--home <dir>` | Directorio base inyectable (requerido con `--json` / `CI=1`). |
| `--json` | Salida JSON pura en stdout. |

**Códigos de salida:** `0` ok / `1` drift gestionado (FAIL) / `2` error de uso
(`HOME_REQUIRED` cuando `--json`/`CI=1` sin `--home`). `WARN` nunca `FAIL`.


### Guardian (write-gate del agente guardian)

```bash
# Ejecutar el write-gate del agente guardian (auditor de contexto)
g360 guardian [opciones]

# Opciones:
# --mode <modo>        informativo (default) o bloqueante
# --json               Salida resultado como JSON
# --context            Incluir context_manifest en la salida
# --aprobado-por <nombre>  Quien aprobo la aplicacion (requerido)
# --aplicado           Marca la regla como aplicada
# --artefacto-destino <ruta>  Ruta del artefacto destino
# --destino-raiz <ruta>  Raiz para validar contencion
# --aprobado-en <iso>  Timestamp ISO de aprobacion (inyectable)
# --generado-en <iso>  Timestamp de generacion (inyectable)

# Exit codes: 0 (informativo) / 1 (bloqueante con fallo)

### AppData audit (datos de apps G360)

```bash
# Auditar datos de apps G360 bajo %APPDATA%/%LOCALAPPDATA% (read-only absoluto)
g360 appdata audit [--json] [--root <sandbox>]

# Opciones:
# --json    Salida JSON pura en stdout
# --root    Directorio raíz sandbox para pruebas (no toca rutas reales)
```

Read-only absoluto: solo lstat/readdir, no escribe ni borra. Inventaría apps
`g360/<app>` con estado, roles y hallazgos, más la entrada sintética
`g360/global-tooling`. Reporta cuarentena (sin borrar): `CUARENTENA_EXPIRADA`
(dir `<ts>/<app>` con edad > 30 d) y `CUARENTENA_ILEGIBLE` (no se pudo leer);
precedencia de estado global error > hallazgos > ok. Exit 0 sin hallazgos /
1 hallazgos / 2 error. Detalle: [`docs/data-hygiene.md`](docs/data-hygiene.md).

### g360 uninstall

```bash
# Desinstalar una app G360 con manifiesto y cuarentena (tipo Revo)
g360 uninstall <app> [--apply] [--json] [--root <sandbox>] [--config keep|remove]

# Opciones:
# --apply    Mueve entradas + manifiesto a _quarantine/<ts>/<app>/... (sin --apply es dry-run)
# --json     Salida JSON pura en stdout (un solo documento)
# --root     Directorio raíz sandbox para pruebas (no toca rutas reales %APPDATA%/%LOCALAPPDATA%)
# --config   keep (default) o remove: autoriza eliminación de config. Data siempre se conserva.
```

Dry-run default: planificación 100% lectura, cero escrituras, snapshot intacto.
`--apply` mueve a cuarentena (`_quarantine/<ts>/<app>/...`), nunca borra definitivamente.
Data siempre se conserva (`DATA_PROTEGIDA`) aunque pida `remove`/`ask`. Config default `keep`;
`--config remove` autoriza mover config también. Manifiesto:
`%LOCALAPPDATA%\G360\<app>\install-manifest.json`.
Exits: `0` OK / `1` hallazgos o error parcial conservativo / `2` error (nombre inválido, manifiesto ausente/inválido, symlink, ruta inválida, cuarentena no disponible).
Fallo de reserva (ADV-003): `estado='error'`, `planificados=0`, manifiesto conservado, cuarentena no reservada.
EXDEV (ADV-007): una sola pasada, sin retry; `CUARENTENA_NO_DISPONIBLE` (exit 2) en preflight (dev por raíz de rol) o en rename de entrada/manifiesto. `DESTINO_INVALIDO` exit 2. Fallo de reserva propaga resultado real (no null).
Detalle: [`docs/data-hygiene.md`](docs/data-hygiene.md) §10 y
[`docs/commands.md`](docs/commands.md) sección `### g360 uninstall`.

### Higiene de datos en plantillas (Q-025c)

Las plantillas incluyen helpers de higiene de datos por stack que aplican el
contrato `docs/data-hygiene.md` §1-4:

- **Python** (python-cli, python-customtkinter, python-flet, python-flet-migrate,
  python-flet-polished): `src/core/g360_hygiene.py` con `get_dirs`,
  `ensure_dirs`, `sweep` y `sweep_at_startup()`. El entrypoint de cada plantilla
  llama `sweep_at_startup()` en try/except al arranque. TTL: cache 30d, logs 7d,
  tmp 24h; topes: cache 200MB, logs 20MB. Nunca toca config/state/data.
  `platformdirs>=4.0.0` opcional (fallback APPDATA/LOCALAPPDATA). Guarda de
  entorno: `platformdirs` solo se consulta cuando `environ is os.environ`;
  con `environ` inyectado se resuelve directo por APPDATA/LOCALAPPDATA/XDG.
- **Node/JS** (desktop-tauri, lit-web, solid-web, svelte-web, web-pwa,
  web-react-vite): `scripts/g360-hygiene.mjs` con `getDirs`, `ensureDirs`,
  `sweep` y CLI (`node scripts/g360-hygiene.mjs`). Scripts `hygiene`,
  `predev`, `prebuild` lo ejecutan. `env-paths` declarado con fallback a
  APPDATA/LOCALAPPDATA (o XDG). El CLI deriva el app id con precedencia
  `G360_APP_ID` → `skill.json` (`name`) → `package.json` (`name`) →
  `basename(process.cwd())` (slugificado); `sweepAtStartup()` reusa la misma
  función `derivarAppId(env)`.

Los helpers hacen sweep best-effort, solo archivos regulares, sin
descender symlinks/junctions, sin borrar directorios y nunca tocan
config/state/data. Python: el entrypoint llama `sweep_at_startup()` al arranque.
Node/JS: no hay barrido automático al arranque; se ejecuta vía `npm run hygiene`
o `predev`/`prebuild`, o `sweepAtStartup()` desde el main (Electron/Tauri).
Detalle: [`docs/data-hygiene.md`](docs/data-hygiene.md)
y comandos `g360 appdata audit` / `g360 uninstall`.

### Contratos de datos y MCP

Valida contratos de datos declarados en `contracts/<id>.json` (JSON Schema /
AJV, offline, read-only) y expónlos vía MCP a agentes.

```bash
# Gate de validación (exit 0 ok / 1 hallazgos de gate / 2 error de herramienta)
g360 contracts check [ruta] [--strict] [--json] [--ecosystem <root>]

# Listar contratos descubiertos
g360 contracts list [ruta] [--json]

# Validar un dato contra un contrato (exit 0 válido / 1 inválido / 2 error).
# Soporta solo contratos v1.0.0; aplicado a 1.1.0 devuelve
# FIELD_CONTRACT_VALIDATE_UNSUPPORTED (exit 2).
g360 contracts validate <archivo.json> --contract <id> [ruta] [--json]

# Scaffolear contracts/<id>.json (exit 2 si existe sin --force)
g360 contracts init <id> [ruta] [--force] [--dry-run]

# Generar contracts/usage-index.json para consumidores declarados (Q-026a)
g360 contracts index [ruta] [--ecosystem <root>] [--dry-run] [--force] [--json]
# Servidor MCP read-only por stdio (JSON-RPC 2.0 / NDJSON)
g360 mcp
```

**MCP:** herramientas read-only `contracts_list`, `contract_get`,
`contract_validate`, `contracts_check`, `field_resolve`, `field_usages` con
`inputSchema`. `contracts_check` acepta además `ecosystem` (ruta relativa al
cwd, p. ej. `ecosystem:"."`). Lifecycle:
`initialize` → `notifications/initialized` → `ping` → `tools/list` →
`tools/call`. Errores JSON-RPC: `-32700`, `-32601`, `-32602`, `-32603`.
`stdout` solo frames del protocolo; logs a `stderr`.

**Contratos de campo (Q-026a/Q-026d):** `contracts check --ecosystem <root>` valida todos los contratos del ecosistema (proveedor→consumidor, meta-schema 1.0.0/1.1.0, patrón de repo `^[A-Za-z0-9][A-Za-z0-9._-]*$`, cwd=raíz del ecosistema) y verifica `usage-index.json` de consumidores (`contracts validate` 1.1.0 → exit 2). `contracts index --ecosystem <root>` genera los índices de uso. `field_resolve` resuelve un campo a canonical/tipo/requerido; `field_usages` lee solo `contracts/usage-index.json` (sin `stale`, `usages[].file` no confiable). Detalle: [`docs/field-contracts.md`](docs/field-contracts.md).

**Config OpenCode (forma verificada, `servers`):**

```json
{ "mcp": { "servers": { "g360": { "type": "local", "command": ["g360", "mcp"], "cwd": "<repo>" } } } }
```

### Push API (publicar rama vía GitHub REST API)

Disponible desde `g360-cli` **2.5.0**. Publica commits de una rama local (excepto `main`, salvo `--allow-main`) vía GitHub REST API cuando
`git push` está bloqueado. Dry-run por defecto.

```bash
# Uso
g360 push-api [opciones]

# Opciones:
# -d, --dir <ruta>           Repo git local (default: .)
# --repo <owner/name>        Slug remoto (default: parsear remote origin)
# --branch <rama>            Rama local a publicar (default: HEAD)
# --base <rama>              Rama base a comparar (default: main)
# --apply                    Ejecuta la publicación; sin este flag es dry-run
# --pr                       Crear PR tras publicar (default: true)
# --no-pr                    No crear PR
# --pr-title <texto>         Título del PR (default: asunto del último commit)
# --pr-body <texto>          Cuerpo del PR (default: resumen de commits del rango)
# --ff                       Permitir fast-forward de rama remota existente
# --verify <comando>         Comando de verificación del repo antes de publicar
# --no-verify                Omitir verificación. Requiere --reason (explícito; se advierte)
# --reason <texto>           Motivo obligatorio cuando se usa --no-verify
# --ff-main                  Fast-forward de `main` remoto al head publicado. Requiere --base main; omite PR
# --allow-main               Permite publicar explícitamente rama local `main` (master sigue prohibido)
# --merge [merge|squash|rebase]  Merge server-side del PR vía API, sin force
# --audit-file <ruta>        Archivo JSONL de audit (default: ~/.g360/logs/push-api-audit.jsonl)
# --json                     Salida JSON (plan o resultado)

# Exit codes: 0 ok (incl. dry-run / nada que hacer / PR existente) /
#               1 cualquier fallo, incluido error de uso (commander no usa 2).
# Breaking: `--no-verify` sin `--reason` => error de uso (exit 1) sin audit.
# Cada `--apply` escribe una línea JSONL de audit (reconcile del tracking ref
# de la base + `verify-remote` final; reintentos acotados con backoff+jitter,
# solo lecturas y creación de blobs/trees/commits; nunca mutaciones de refs/PR).

# Ejemplos:
g360 push-api                              # dry-run, solo plan
g360 push-api --apply                      # publicar rama actual
g360 push-api --apply --verify "npm test"  # verificar antes de publicar
g360 push-api --apply --no-pr --no-verify --reason "motivo"  # sin PR, sin verify (con motivo)
g360 push-api --apply --ff                 # fast-forward sobre remoto existente
g360 push-api --apply --ff-main --base main  # ff de main remoto al head publicado
g360 push-api --apply --allow-main         # publicar rama local main explícitamente
g360 push-api --apply --merge squash       # merge server-side del PR (squash)
g360 push-api --apply --audit-file ruta/audit.jsonl  # audit en ruta custom
g360 push-api --json                       # salida JSON del plan

# Seguridad: nunca publicar sobre master, nunca force, token solo vía gh,
# assert de SHA del árbol antes de publicar, PR opcional.
# --no-verify requiere --reason; se advierte de la omisión de verificación.

### g360 sync-check

Auditoría read-only de drift local-remoto por GitHub API. Sin fetch, push ni escrituras.

```bash
g360 sync-check [opciones]

# Opciones:
# -d, --dir <ruta>    Directorio del repo (default: .)
# --ecosystem         Auditar todo el ecosistema G360 (raíz de worktrees)
# --json              Salida JSON pura en stdout

# Exit codes: 0 ok (sin drift) / 1 drift detectado / 2 error de herramienta.
# Read-only absoluto: solo lecturas por GitHub API, sin fetch/push/escrituras.
# Detalle: [`docs/commands.md`](docs/commands.md) sección `### g360 sync-check`.

### `g360 workspace` — inicializa y sincroniza un workspace G360

Crea (o actualiza idempotentemente) la estructura de un workspace G360:
AGENTS.md, WORKTREES.md, README.md, `projects/COLA.md`,
`templates/README_TEMPLATE.md`, `projects/.trees/.gitignore` y `workspace.json` (v1).

```bash
g360 workspace init [dir] [opciones]
g360 workspace sync [dir] [opciones]
```

#### `g360 workspace init [dir]`

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `[dir]` | Directorio destino | `.` |
| `--name <nombre>` | Nombre del workspace | `workspace` |
| `--force` | Actualiza el bloque dentro del marker de archivos gestionados que difieren (sin él se preservan) | `false` |
| `--dry-run` | Previsualizar sin escribir archivos | `false` |

**Comportamiento:**
- Crea `AGENTS.md`, `WORKTREES.md`, `README.md`,
  `templates/README_TEMPLATE.md`, `workspace.json` (v1), `projects/COLA.md`
  (solo si no existe) y `projects/.trees/.gitignore` (con `*`).
- `init` es idempotente: ejecutarlo dos veces da el mismo archivo.
- Archivo existente **sin** marker = `preserved`, nunca se sobrescribe (ni con `--force`).
- `COLA.md` y `workspace.json` nunca se sobrescriben.
- `--dry-run` no crea ni directorios ni archivos.

#### `g360 workspace sync [dir]`

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `[dir]` | Directorio destino | `.` |
| `--dry-run` | Previsualizar sin escribir archivos | `false` |

**Comportamiento:**
- Actualiza solo la **allowlist exacta** dentro de markers:
  `AGENTS.md`, `WORKTREES.md`, `README.md`, `templates/README_TEMPLATE.md`.
- `COLA.md`, `workspace.json`, `projects/.trees/` y extras en `templates/` se preservan.
- Reporta `create` / `update` / `unchanged` / `preserved` por archivo.
- `--dry-run` no escribe nada.
- Precondición: `workspace.json` debe existir y ser válido (v1). Si falta o es inválido, `sync` sale con código 2 sin escribir nada.
- `workspace.json` exige `version: 1`; `remote` permite `""` (placeholder) o string; `additionalProperties: false`. No se infiere URL de catalog.json.

**Códigos de salida:** `0` ok / `2` error de uso o validación (p.ej. `--bogus`, ruta con symlink/junction, destino con `.git` que no es raíz de workspace, `workspace.json` ausente/inválido en `sync`).

**Registro lazy:** el módulo de workspace se importa solo al invocar
`init`/`sync`/`bootstrap`; `g360 --help` no lo importa.

**Detalle:** [`docs/commands.md`](docs/commands.md) sección `### g360 workspace`.

#### `g360 workspace bootstrap [dir]`

Clona los repositorios declarados en el catálogo explícito
`<dir>/workspace.catalog.json` bajo `<dir>/projects/<name>`, **a menos que exista
un `workspace.json` v2 válido**, en cuyo caso `workspace.json` v2 es la fuente
exclusiva y tiene precedencia total sobre el catálogo (el catálogo no se lee ni
se valida). `workspace.json` v1 nunca se modifica por la lib de clone:
`bootstrapAction` valida el v1 existente como precondición (inválido => exit 2)
y, tras clonar con éxito, reutiliza `initWorkspace`/`syncWorkspace` de Q-028a
para mantener la estructura. Al final corre `auditWorkspaceInformative`
(librería, no proceso; no cambia el exit; omite repos sin `node_modules` para
no dar falso rojo; un fallo interno se reporta como aviso).

**Precedencia de fuentes (Q-028d-2):** `workspace.json` v2 válido gana sobre
`workspace.catalog.json`; el catálogo no se fusiona con el manifest v2 y
`bootstrap` **no modifica** `workspace.json`. `sync` preserva `workspace.json`
byte a byte y acepta v1 y v2 (`repos[]` no es consumido por `sync`); `init`
sigue emitiendo `workspace.json` v1. No hay migración automática v1→v2 ni
`init --v2`. El campo `branch` es metadata; `bootstrap` no lo usa para clonar.

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `[dir]` | Directorio destino (prioridad sobre `--dir`) | `.` |
| `--dir <ruta>` | Alternativa a `[dir]` | `.` |
| `--dry-run` | Previsualizar sin clonar ni escribir | `false` |
| `--yes` | Saltar confirmación | `false` |

**Catálogo y límites:**
- `{ "version": 1, "repos": [{ "name", "url" }] }` (sin `branch` ni
  `schemaVersion`). Ejemplo en
  `src/assets/workspace/examples/workspace.catalog.json` (`version: 1`,
  `repos: []`).
- Si el catálogo falta: **0 clones + aviso**, exit 0.
- Límites: <=256 KB, <=200 repos. Validación estructurada (JSON `null` o
  `repos:[null]` => `{valid:false, errors:[...]}`, sin `TypeError`).
- Destino fijo: `<dir>/projects/<name>` (kebab-case). Rechaza nombres
  reservados de Windows y duplicados case-insensitive de `name`/`url`.

**Seguridad:**
- `lstat` de la raíz destino y de cada destino (incl. `projects/` y el propio
  dest) + re-lstat padre/destino inmediatamente antes de cada clone; cualquier
  symlink/junction aborta. Nunca crea el destino antes de clonar; `projects/`
  se crea con `mkdirSync` solo tras plan y confirmación (no en dry-run).
- URLs solo `https://host/ruta`, `ssh://git@host[:puerto]/ruta` (user `git`
  sin password) o `git@host:ruta`. Rechaza `file://`, `git://`, `ftp://`,
  `http://`, rutas locales/Windows, credenciales, query, fragment, whitespace,
  opciones git (`-...`) y `::`/`ext::`. Los mensajes de validación temprana
  sanitizan la URL impresa (sin userinfo) en todas las ramas (espacios, nulos,
  `::`, opción `-`, ruta local, backslash, query/fragment y scp-style sin
  `://`, p. ej. `user:secret@host:repo` => `host:repo`); plan/clone solo usan
  URL sanitizada.
- Git con `spawn` (`shell:false`, `cwd`, `windowsHide:true`) y allowlist
  exacta: `--version`, `rev-parse --show-toplevel`,
  `config --get remote.origin.url`, `clone <url> <dest>`. Entorno reducido
  (mínimo) sin `GIT_*`, no interactivo, `protocol.file.allow=never`,
  `core.hooksPath=`, timeout 120s. La detección de herramientas usa el mismo
  entorno mínimo (no hereda `process.env`), timeout 5s.

**Idempotencia y confirmación:**
- Repo existente con origin equivalente => `unchanged` (si el transporte
  difiere se reporta `origin equivalente (transporte distinto)`). Origin
  distinto => exit 2 sin destruir. Directorio vacío existente => se clona
  normalmente; directorio parcial no vacío sin `.git` => exit 2 sin borrar.
  `--dry-run` con errores de plan reporta y sale 2; sin errores reporta además
  el plan de init/sync del workspace (archivos que se crearían / actualizarían
  / preservarían) sin escribir. En ejecución real con éxito se presenta el
  resultado de init/sync (`Workspace init|sync`, entradas por archivo y
  contadores), no solo los fallos.
- Confirma una sola vez si hay clones (TTY con `node:readline` ESM); `--yes` la
  salta; 0 clones => sin prompt; sin TTY y sin `--yes` => exit 2.
- Resumen con contadores `cloned`, `unchanged`, `failed`, `skipped`,
  `originMismatch`, `errors`; `failed` se suma a `errors` y no cae en
  `skipped`; la auditoría informativa final corre solo en real y con exit 0 e
  imprime su resumen sin cambiar el exit.

**Tabla de exit codes (solo 0 y 2):**

| Código | Significado |
|--------|-------------|
| `0` | OK: catálogo ausente (0 clones + aviso), 0 clones, dry-run sin errores de plan, o todos clonados / sin cambios. |
| `2` | Error de uso (`--bogus`), catálogo o `workspace.json` inválidos (v1 o v2), error de plan (origen distinto, parcial sin `.git`, symlink/junction), dry-run con errores de plan, herramientas duras (`git`/`node`) ausentes, sin TTY y sin `--yes`, confirmación cancelada o clone fallido. |

**Detalle:** [`docs/commands.md`](docs/commands.md) sección `### g360 workspace bootstrap`.

#### Regenerar el catálogo (`seed-workspace-catalog`) — nota para agentes

El asset `src/assets/workspace/examples/workspace.catalog.json` se regenera desde los checkouts locales bajo `projects/` sin red:

```bash
node scripts/seed-workspace-catalog.mjs --projects <dir> --output <file> [--check]
# o bien
npm run seed:workspace-catalog   # repo-only: scripts/ no viaja en el paquete npm
```

- Lee `git remote -v` y las refs locales de cada repo; valida nombre/URL/branch; escribe JSON determinista (LF, `\n` final).
- Un repo con `.git` pero sin origin fetch se excluye con aviso `SKIP` (URL no verificable; ej. `g360-ventas-reportes` del ecosistema).
- `branch` es metadata: `bootstrap` **no lo usa para clonar** en Q-028d-1.
- Códigos de salida: `0` escrito/idéntico, `1` difiere o no existe (`--check`), `2` error.
- Gate: `node scripts/validate-assets.js` valida el asset contra `src/schemas/workspace-catalog-schema.json`.
- Detalle: [`docs/commands.md`](docs/commands.md) sección `### g360 seed-workspace-catalog`.

### `g360 task start|status` — inicia y consulta tareas del workspace

Gestiona tareas **solo local** (sin fetch/push/merge/operaciones remotas).
`start` crea worktree+rama, escribe metadatos y marca la fila de COLA como
`en curso`; `status` es read-only.

```bash
g360 task start <repo> <task-id> [--branch <rama>] [--dir <ruta>] [--dry-run]
g360 task status [--dir <ruta>]
```

**Layout y contrato de verdad:**

```text
projects/COLA.md                              estado de la tarea (fila Estado)
projects/.trees/<repo>/<rama>/                worktree (registro Git)
projects/.trees/<repo>/.tasks/<task-id>.json  metadatos (fuera de todo worktree)
```

- Worktree/rama: registro Git; una rama no puede estar en dos worktrees.
- Estado: fila de `COLA.md` (se edita **solo la celda Estado in-place**; fila
  nueva al final de la primera tabla con header o tabla mínima si no hay).
  Repo se divide por coma para detectar otra tarea `en curso` en el mismo repo.
- Metadatos: `projects/.trees/<repo>/.tasks/<id>.json` (ex `.g360-task.json`,
  fuera del worktree para no ensuciar `git status`). Es una **excepción
  operativa fuera de Git** (bajo `.trees/`, ignorado con `*`). Identifican la
  tarea pero **no prevalecen sobre COLA**.
- **Workspace:** `--dir`/cwd se resuelve ascendiendo hasta `workspace.json` v1
  válido (sin symlink/junction en componentes); sin workspace válido => exit 2.
- **Repo:** kebab-case en minúsculas (rechaza mayúsculas, traversal, rutas
  absolutas y nombres reservados de Windows). En `status`, los repos de filas
  COLA `en curso` se validan antes de `path.join`/`git -C`.
- Si COLA y metadatos discrepan: `status` muestra la discrepancia; `start`
  aborta si la identidad (repo/task-id/rama/worktree) no es reconciliable.
- Normalización task-id: lowercase, no-alfanuméricos -> `-`, colapsar `-+`,
  trim `-`. Rama default `feat/<normalizado>-task`. Rechaza nombres
  reservados de Windows en cada segmento de rama (`CON`, `PRN`, `AUX`, `NUL`,
  `COM1-9`, `LPT1-9`).
- COLA: se respetan escapes `\|`; IDs duplicados => exit 2; se edita solo la
  celda Estado in-place; escritura atómica (temporal + `rename` en el mismo
  directorio) con CAS por hash; error `EPERM`/`EACCES`/`EBUSY` explica cerrar el
  editor y reejecutar `g360 task start` completo.
- Base default: `HEAD` del repo principal al momento del start, guardada en
  metadatos; la idempotencia no re-deriva la base: si `HEAD` difiere de la
  registrada, la reinvocación **no falla**, conserva la base de los metadatos,
  reporta el warning `BASE_CHANGED` y continúa con exit 0 (así la
  auto-reparación sigue operativa aunque `main` haya avanzado). En una creación
  nueva (`created`) no aplica: la base se registra en ese momento.
- Idempotencia y auto-reparación: mismo `(repo, task-id)` + misma rama no
  duplica rama ni worktree ni reescribe metadatos; reconcilia COLA a `en curso`
  si hace falta; rama sin worktree => crea worktree; metadatos faltantes =>
  completa; identidad distinta => exit 2. Si `HEAD` avanzó respecto de la base
  registrada, continúa con exit 0 y warning `BASE_CHANGED`. Solo bloquea otra tarea en estado
  `en curso` (metadatos históricos no; limpieza en Q-028c-2).
- `--dry-run`: valida rutas, workspace, repo git (`rev-parse --show-toplevel`),
  rama, ocupación, metadatos y COLA; reporta el plan sin crear directorios/
  archivos/ramas/worktrees, sin tocar COLA y sin invocar Herdr.
- Herdr (auxiliar): solo con `HERDR_ENV=1` (o adaptador inyectado en tests)
  comprueba disponibilidad/capacidad antes de abrir workspace/tab con cwd
  explícito, timeout total <=3s; no cierra ni mueve tabs; estados `opened` o
  `degraded` con motivo. Un fallo de Herdr deja warning y **exit 0**.
- Guardian / Nivel C: `start`/`status` no hacen verify/commit/merge/push.
  `g360 task finish` (Q-028c-2a, abajo) es Nivel C con aprobación humana
  explícita (`--yes` o `--dry-run`) y solo hace local; merge/push/limpieza solo
  se planifican.

**Exit codes:** `0` ok / `2` error de uso o validación (workspace sin
`workspace.json` v1 válido; repo inexistente, sin `.git` => corré `g360
workspace bootstrap`, o nombre inválido; rama inválida/ocupada; destino
ocupado; otra tarea en curso; ID duplicado en COLA; identidad no
reconciliable; COLA ausente o concurrente; symlink/junction) / `1` solo
excepción inesperada.

**Registro lazy:** el módulo de task se importa solo al invocar `task`;
`g360 --help` no lo importa.

**Detalle:** [`docs/commands.md`](docs/commands.md) sección `### g360 task start|status`.

### `g360 task finish` — cierra la tarea localmente y pasa COLA a `en revision`

Cierra **localmente** una tarea iniciada con `g360 task start` (Q-028c-2a):
ejecuta la verificación del repo, commitea los cambios en la rama del worktree
y pasa la fila de `COLA.md` de `en curso` a `en revision`. Merge, push y
limpieza solo se **planifican** (no se ejecutan ni se escriben remotos).

```bash
g360 task finish <task-id> [--dir <ruta>] [--dry-run] [--yes] [--verify <cmd>] [--verify-timeout <ms>] [--local] [--remote]
```

| Opción | Descripción | Default |
|--------|-------------|---------|
| `<task-id>` | ID de tarea (normalizado; metadatos en `projects/.trees/<repo>/.tasks/`) | - |
| `--dir <ruta>` | Punto de partida; asciende hasta `workspace.json` v1 válido | `.` |
| `--dry-run` | Ejecuta la verificación y muestra el plan sin commitear ni escribir COLA | `false` |
| `--yes` | Aprobación humana explícita para aplicar (commit + COLA `en revision`) | `false` |
| `--verify <cmd>` | Comando de verificación (pisa la sección `Verificación` de `AGENTS.md`) | `AGENTS.md` del worktree |
| `--verify-timeout <ms>` | Timeout de la verificación en milisegundos (entero > 0) | `600000` |
| `--local` | Modo local (default; no cambia el comportamiento) | `true` |
| `--remote` | Finish remoto (Q-028c-2b): sin `--yes` (o `--dry-run`) imprime el PLAN remoto (0 gh, 0 escrituras). Con `--yes`: finish local (verify → commit → COLA `en revision`) y publica la rama de la tarea (NUNCA main/master) + PR hacia main + verify-remote + COLA `hecha` (sin borrar worktree, rama ni metadatos con PR abierto), solo si todo remoto sale OK. Rechaza `--merge`/`--ff-main`/`--allow-main` (exit 2 "requiere fila propia") y `--remote --local` (exit 2). | `false` |

- **Nivel C / aprobación:** sin `--yes` ni `--dry-run` sale 2 sin ejecutar la
  verificación ni escribir nada.
- **Verificación:** `--verify` o primer bloque de la sección `Verificación` de
  `AGENTS.md` del worktree (líneas útiles unidas con `&&`, comentarios
  ignorados). Fallo o timeout (default 600000 ms; ajustable con
  `--verify-timeout`) => exit 2 sin commit y sin tocar COLA. La salida que se
  guarda en `plan.verify` y en el error se trunca a las últimas ~30 líneas
  (marca `[... N líneas omitidas ...]`) para evitar volcados de megabytes.
- **Commit:** en la rama registrada del worktree; si no hay cambios reporta
  `sin cambios` (warning `SIN_CAMBIOS`) y no commitea.
- **Riesgos aceptados:** la verificación corre con `shell: true` porque el
  comando viene del `AGENTS.md` del worktree o de `--verify` explícito; el
  commit usa `git add -A` sin filtro de secretos porque el worktree es
  dedicado a la tarea (revisable con `--dry-run`).
- **COLA:** celda Estado in-place `en curso` -> `en revision` (atómica,
  temp+rename, CAS por hash); si ya está `en revision` es `unchanged`
  (idempotente). Salida muestra la acción (`update`/`unchanged`).
- **Worktree:** `meta.worktree` debe ser absoluto, quedar dentro de
  `projects/.trees/<repo>` (`ensureContained`) y cada componente desde la raíz
  del workspace se valida con `lstat`: cualquier symlink/junction (worktree o
  intermedio) => exit 2 antes de usarlo como `cwd`.
- **Planes dry-run:** merge (`git merge --no-ff`), push (`git push origin
  <rama>`) y limpieza (`worktree` + metadatos) siempre con `executed: false`;
  se presentan pero requieren aprobación y quedan para chunks posteriores.
  El cierre Herdr (`herdr workspace close --label "g360/<repo>"`) solo si
  `HERDR_ENV=1` queda como string de plan (`executed: false`), no se ejecuta;
  su sintaxis se validará contra el Herdr instalado en runtime.
  El merge target es `main` (desde `origin/HEAD` o default) y se asume el
  checkout principal `projects/<repo>` en `main` (`plan.merge.note`).
  `--dry-run` no escribe nada.
- **`--remote --yes`:** finish local + publicación remota (rama + PR hacia main + verify-remote + COLA `hecha`, sin borrar worktree, rama ni metadatos con PR abierto). `--remote` sin `--yes` (o con `--dry-run`) solo imprime el PLAN remoto (0 gh, 0 escrituras). Rechaza `--merge`/`--ff-main`/`--allow-main` (exit 2 "requiere fila propia") y `--remote --local` (exit 2). Nunca publica `main`/`master`.
- **Rendimiento / lazy:** el módulo `commands/task.js` se importa solo al
  invocar `task finish`; `g360 --help` no lo carga.

**Exit codes:** `0` ok (finish aplicado, `--dry-run` con plan válido, o `--remote`
sin `--yes` que imprime el plan) / `2` error de uso (`--bogus`, falta
`<task-id>`), `--remote --local`, `--merge`/`--ff-main`/`--allow-main`, o
validación/verificación (sin `--yes` ni `--dry-run`, workspace, metadatos,
worktree/rama, `AGENTS.md` sin verificación, verificación fallida, COLA
ausente/inválida/concurrente) / `1` solo excepción inesperada.

**Detalle:** [`docs/commands.md`](docs/commands.md) sección `### g360 task finish`.

### `g360 slides` — HTML autocontenido desde `.deck.md`

Convierte un archivo `.deck.md` (DSL G360 v1) en **UN archivo HTML autocontenido, responsive y offline** (CSS y JS inline, sin CDN, sin `eval`, sin red), en paralelo a `g360 present` y `g360 pptx`.

```bash
g360 slides <deck.md> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `<deck.md>` | Ruta al archivo `.deck.md` (obligatorio) | — |
| `-o, --out <ruta>` | Ruta del HTML de salida (default: `<dir>/<base>.slides.html`) | — |
| `--out -` | Escribe solo HTML a stdout (logs/warnings a stderr) | — |
| `--title <texto>` | Título del documento (sobreescribe frontmatter) | — |
| `--theme <nombre>` | Tema: `g360` | nombre de `g360-skills.json` | `cipsa` | auto-detectado |
| `--no-brand` | Sin firma/logo ni paleta de marca (solo tokens base) | false |
| `--no-inline-images` | Imágenes por ruta relativa en vez de base64 | false |
| `--json` | Resumen JSON `{out, slides, warnings}` en stdout | false |
| `--strict` | Cualquier warning => exit 1 | false |
| `--dry-run` | Parsea y reporta sin escribir | false |

**Formato `.deck.md` (dialecto A, v1):**
- Frontmatter opcional entre `---` ... `---` (pares `clave: valor`).
- Separación de slides: línea `## Slide N`.
- Claves por slide (case-insensitive): `layout`, `Canvas`, `Title`, `Subtitle`, `Statement`, `Body`, `Brief`, `Notes`, `Block`, `Image`.
- Layouts: `title`, `statement`, `title-content`, `section`, `two-column` (con `Left:`/`Right:`), `composed`.
- Bloques: `card-grid`, `process`, `stat-row`, `table`, `comparison`, `icon-list`, `timeline`, `freeform`; filas `a | b [| c]`, `!` marca, `->` o `↓` flecha vertical.
- `Image: ruta|alt` (solo PNG/JPEG/GIF/WEBP, ≤2 MB/img, ≤6 MB total, SVG no embebido en v1).

**Salida:** HTML UTF-8, `lang="es"`, `<title>`, navegación por teclado (flechas, Space, PageUp/Down, Home/End, F, N, ?, 1-9), hash `#N` con botón atrás, contador `N / M`, print (`@page 297mm 167mm`, notas ocultas), `prefers-color-scheme`, `prefers-reduced-motion`, contraste AA, `<section role="region" aria-label="Slide N de M">`. Determinista: sin timestamps ni rutas absolutas.

**Exit codes:** `0` ok / `1` ejecución o `--strict` / `2` uso (archivo inexistente, extensión inválida, formato no reconocido, `--json` + `--out -`).

El dialecto B de outlook-extractor (`# Slide N - ...`, YAML anidado) está **fuera de alcance v1**: sin `## Slide N` => error de formato (exit 2) con hint de dialecto.

**Ver detalle completo:** [`docs/slides-format.md`](./docs/slides-format.md).

### `g360 report` — CSV/JSON tabular a HTML vivo autocontenido

Convierte un CSV (RFC-4180) o JSON tabular en **UN archivo HTML autocontenido, interactivo en cliente y offline** (CSS/JS inline, payload JSON embebido, sin CDN/eval/fetch), con filtros automáticos, búsqueda, orden, paginación, export CSV cliente e impresión limitada.

```bash
g360 report <input> [opciones]
```

**Opciones clave:** `<input>` (obligatorio), `--out <ruta|->` (default `<dir>/<base>.report.html`), `--title`, `--kpi <col>` (repetible), `--sort <col[:asc|desc]>`, `--page-size <N>` (5..200, default 25), `--delimiter <,|;|tab>`, `--encoding <utf8|latin1>`, `--strict`, `--json`, `--dry-run`.

**Exit codes:** `0` ok · `1` datos (CSV/JSON inválido, sin filas, columna de KPI/sort inexistente o no numérica, `--strict` con avisos) · `2` uso, input inexistente/ilegible, límites (50 000 filas / 8 MB payload) o escritura. Errores a stderr `error: ...`; avisos a stderr `aviso: <code>: <detalle>` (`irregular_rows`, `mixed_column`, `unsafe_number`).

**No-objetivos v2:** XLSX directo (ruta: `g360 ingest` → CSV), manifiesto `.report.json`, gráficos, moneda/marca, virtualización, folding de acentos, `--filter` CLI, range.

**Ver detalle completo:** [`docs/report-format.md`](./docs/report-format.md).

### Memoria compartida (vault de memoria como producto)

```bash
# Gestionar el vault de memoria compartida (notas, INDEX, export/import)
g360 memory <subcomando> [vault] [opciones]

# Subcomandos:
# init [vault]          Crea notas/ y INDEX.md vacío en el vault
# new <titulo>          Crea una nota con frontmatter y la registra en INDEX
# validate [vault]      Valida frontmatter y concordancia con INDEX
# export [vault] --out  Exporta notas a JSON
# import <archivo>      Importa notas desde JSON (usa --dry-run para prever)
# sync [vault]          Regenera INDEX.md desde las notas existentes

# Opciones:
# --tipo <tipo>         bug, decision, postmortem, seguridad, nota (default: nota)
# --estado <estado>     abierto, resuelto, ... (default: abierto)
# --resumen <texto>     Resumen de la nota (para new)
# --autor <nombre>      Autor de la nota (default: agente)
# --archivo <ruta>      Archivo JSON de origen/destino (import/export)
# --out <ruta>          Archivo de salida para export (default: memoria-export.json)
# --dry-run             Previsualizar sin escribir archivos
# --force               Sobrescribir / importar aunque exista id duplicado

# Ruta del vault:
# 1. Argumento [vault] del comando
# 2. Variable de entorno G360_MEMORIA_VAULT
# 3. Default: <cwd>/.memoria

# Ejemplos:
g360 memory init
g360 memory new "Decisión de arquitectura" --tipo decision --estado abierto
g360 memory validate
g360 memory export --out memoria-backup.json
g360 memory import memoria-backup.json --dry-run
```

### Conversión de Proyectos

```bash
# Convertir proyecto existente a identidad G360
g360 convert [ruta] [opciones]

# Opciones:
# -s, --skill <skill>    Skill a aplicar (default: corporativo-movil)
# --dry-run              Previsualizar sin aplicar
# --restructure          Reestructurar archivos
# --force                Forzar cambios peligrosos
# --backup               Crear backup antes
```

### Firma G360

```bash
# Instalar componente de firma oficial G360
g360 signature install [opciones]

# Opciones:
# -p, --path <ruta>    Ruta al index.html (default: .)
# --force              Reinstalar si ya existe
```

## Integración con OpenCode

### Uso del Skill

Cuando este skill está activo en OpenCode, el asistente de IA puede:

1. **Recomendar skills apropiados** basándose en el tipo de proyecto
2. **Sugerir snippets** relevantes para el contexto de desarrollo
3. **Aplicar convenciones** del ecosistema G360 automáticamente
4. **Generar código** siguiendo los patrones G360
5. **Validar compliance** con los estándares G360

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

#### Aplicar Skill

```
Usuario: "Este proyecto necesita identidad G360"
OpenCode: "Puedo convertir el proyecto actual usando g360 convert con el skill apropiado. 
¿Qué skill prefieres: corporativo, moderno, o flet-desktop?"
```

#### Validar Compliance

```
Usuario: "Verifica si este proyecto cumple con los estándares G360"
OpenCode: "Ejecutaré g360 audit para verificar compliance y te reportaré cualquier problema encontrado."
```

## Configuración del Skill

### Ruta de Recursos

Los recursos de g360-cli se encuentran en:

```
C:\Users\ccusi\Documents\Proyect_Coder\G360-ecosystem\projects\g360-cli\src\assets\
├── config/
│   ├── g360-skills.json    # Skills visuales/branding (corporativo, flet-desktop, etc.)
│   ├── agent-skills.json   # Skills funcionales/agentes (code-audit, backend, data, etc.)
│   ├── snippets.json       # Snippets de codigo
│   └── project-types.json  # Tipos de proyecto
├── snippets/
│   └── snippets.json       # Snippets de código
├── templates/               # Plantillas de proyecto
├── components/              # Componentes reutilizables
└── engine/                  # Motor de procesamiento
```

### Comandos de Ejecución

```bash
# Desde el directorio del repo g360-cli
cd "C:\Users\ccusi\Documents\Proyect_Coder\G360-ecosystem\projects\g360-cli"

# Ejecutar comandos g360
node src/cli.js <comando> [opciones]
```

## Actualización del Skill

Para mantener este skill actualizado:

1. **Sincronizar con g360-cli**: Actualizar este archivo cuando se agreguen nuevos skills o snippets
2. **Validar comandos**: Verificar que los comandos de g360-cli funcionen correctamente
3. **Documentar cambios**: Agregar nuevas funcionalidades a la documentación
4. **Testing**: Probar las integraciones con OpenCode regularmente

## Referencias

- **g360-cli README**: Documentación completa de g360-cli
- **AGENTS.md**: Guías de desarrollo para agentes en el ecosistema G360
- **AGENTS-UIUX.md**: Lineamientos UI/UX por framework (Flet, React, Solid, Svelte, Lit)
- **FLET-DESKTOP-FEEDBACK.md**: Lecciones aprendidas de apps Flet reales
- **G360 Ecosystem**: Documentación del ecosistema G360

## Notas

- Este skill está diseñado para funcionar con OpenCode y proporcionar contexto sobre el ecosistema G360
- Los recursos de g360-cli están disponibles localmente en el repo del proyecto
- Para usar los comandos de g360-cli, asegúrate de estar en el directorio correcto
- Los skills y snippets pueden ser personalizados según las necesidades del proyecto