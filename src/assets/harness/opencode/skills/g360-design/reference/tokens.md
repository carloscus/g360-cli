# Tokens G360 v2 — Consulta en Runtime

Este archivo describe cómo obtener los tokens de diseño del proyecto en runtime (contrato v2).
**Nunca hardcodear colores** en el skill; leer desde la fuente de verdad.

## Fuente de verdad

Los tokens se emiten desde `g360-skills.json` + `accent-families.json` + `token-defaults.json` del g360-cli, con precedencia:
flags CLI (`--skill`, `--accent`) > overrides del proyecto (`skill.json`) > skill del catálogo > familia > defaults neutros (`token-defaults.json`). `TOKEN_SCHEMA_VERSION = '2.0'`.

Cada archivo emitido lleva cabecera `schema: 2.0` + `inputs-hash` (SHA-256 de la config efectiva normalizada).

## Cómo leer los tokens

### Opción A: Usar la CLI (recomendado)

```powershell
# Emitir/ver los tokens del proyecto actual
g360 tokens

# Verificar que los archivos de tokens estén sincronizados (drift)
g360 tokens --check

# Salida JSON para CI
g360 tokens --check --json
```

### Opción B: Leer los archivos emitidos por stack

| Stack | Archivo | Cómo se consume |
|-------|---------|-----------------|
| Web (React/Svelte/Solid/Lit/PWA) | `src/styles/g360-tokens.css` | `var(--g360-*)` |
| Tailwind v4 | `src/styles/g360-tokens.tailwind.css` | utilidades `bg-g360-*`, `text-g360-*` |
| Python (Flet/CustomTkinter) | `src/core/g360_tokens.py` | `TOKENS["rol"]` |
| Helper Flet (nuevo v2) | `src/core/g360_ui_theme.py` | `color('surface')`, `space('md')`, `radius()`, `build_name()`, `footer_signature()` |
| Go | `internal/theme/tokens.go` | `theme.Accent` |
| Rust / Tauri | `src-tauri/src/theme.rs` | `theme::dark::ACCENT` |
| JSON (tooling/tests) | `g360-tokens.json` | snapshot + schema + inputs-hash + chart |

El emisor Python **nunca** escribe `g360_theme.py` (legacy con clase `G360Theme`, intacto). El helper funcional v2 es `g360_ui_theme.py`; `python-flet-polished` migra a él y `python-flet-migrate` trae shim de compat.

## Roles v2 (además de los v1, que se mantienen sin cambios de nombre)

| Familia | Roles nuevos (default) |
|---------|------------------------|
| Superficie | `surfaceInset` (surface-3, por tema) |
| Borde | `divider` (= border) |
| Acento | `accentActive` (por tema), `focus` (= accent) |
| Estado | `successSoft`, `warningSoft`, `errorSoft`, `infoSoft` (rgba por tema) |
| Interacción | `hoverOverlay` (8%), `pressedOverlay` (12%), `disabledBg`, `disabledText` (por tema) |
| Tipografía | `fontSizeXs/Sm/Md/Lg/Xl/2xl` (12/13/14/16/20/28px), `lineHeightTight 1.25`, `lineHeightNormal 1.5`, `fontWeightMedium 500`, `fontWeightSemibold 600` |
| Espaciado | `space2xs 2`, `space2xl 48`, `space3xl 64` (+ `spaceXs..Xl`) |
| Radios | `radiusLg 20px`, `radiusFull 999px` (+ `radiusSm 8`, `radius 16`) |
| Elevación | `shadow1/2/3` (por tema) |
| Motion | `durationFast 120ms`, `durationBase 200ms`, `durationSlow 320ms`, `durationToast 4000ms`, `easeStandard`, `easeEmphasized` |
| Breakpoints | `bpSm 640`, `bpMd 768`, `bpLg 1024`, `bpXl 1280`, `bp2xl 1536` (CSS: string con unidad `640px`; JS/Py/Go/Rust/JSON: número px sin unidad) |
| Layout | `controlHeightSm/Md/Lg = 32/40/48px`; `zDropdown 40`, `zModal 50`, `zToast 60` |

**Reglas de consumo:** texto sobre acento usa SIEMPRE `onAccent`; foco = `focus` (nunca `outline:none` sin reemplazo); `fontMono` solo números/KPIs/código.

## Familias de acento

Definidas en `accent-families.json` del g360-cli. Familias: `emerald`, `cyan`, `azure`, `indigo`, `violet`, `amber`, `rose` (y legacy `teal`, `blue`, `cipsa`).

Para cambiar: `g360 set-accent <familia> --project <ruta>`.

## Semánticos fijos

Invariantes en todas las familias y temas: `success #22c55e`, `warning #f59e0b`, `error #ef4444`, `info #3b82f6`. Nunca sobrescribirlos.

## Reglas de aplicación

1. **Siempre** leer tokens desde los archivos emitidos o la CLI (`g360 tokens`).
2. **Nunca** escribir un hex de memoria en el código del proyecto.
3. **Si falta un token**, agregarlo al generador (`src/lib/token-generator.js`) y reemitir, no hardcodearlo.
4. **Para cambiar identidad**: `g360 set-accent <familia>` reescribe tokens de todos los stacks.
5. **Un componente debe funcionar en todos los stacks**: si un rol existe en CSS, tiene que existir en Python/Go/Rust con el mismo nombre.
6. **Electron**: consume el mismo `g360-tokens.css` (no hay target propio).
