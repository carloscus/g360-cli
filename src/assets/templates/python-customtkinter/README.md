# Mi Proyecto G360 CustomTkinter

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="g360/brand/g360/logotypes/logo-g360-light.svg">
  <img alt="G360" height="64" src="g360/brand/g360/logotypes/logo-g360-dark.svg">
</picture>

> Aplicacion de escritorio G360 con CustomTkinter (tema oscuro)

## Quick Start

```bash
uv sync
uv run python src/main.py
```

## Estructura del Proyecto

```mermaid
flowchart TD
    UI["UI<br/>CustomTkinter"]
    Core["Core<br/>business logic"]
    Theme["Theme<br/>G360Theme"]

    UI --> Core
    UI --> Theme
```

## Theme y Colores

| Token | Color | Uso |
|---|---|---|
| `bg` | `#0b1220` | Fondo principal |
| `surface` | `#1a2332` | Cards, contenedores |
| `accent` | `#00d084` | Verde G360 primary |
| `text` | `#f0f4f8` | Texto principal |

## Identidad de Marca

| Elemento | Valor |
|---|---|
| Marca | G360 |
| Color primario | `#00d084` |
| Signature mode | `powered` |
| Signature text | "powered by G360" |

## Higiene de datos

Los datos de la app viven bajo `%APPDATA%\G360\<app>` (config, roaming) y
`%LOCALAPPDATA%\G360\<app>` (state, cache, logs, tmp, data, local). El helper
`src/core/g360_hygiene.py` expone `get_dirs(app)`, `ensure_dirs(app)` y
`sweep(app, ...)` (TTL: cache 30d, logs 7d, tmp 24h; topes: cache 200MB, logs
20MB). `sweep_at_startup()` se llama al arranque del entrypoint
(`src/main.py`) de forma best-effort: nunca borra config/state/data y no
interrumpe el flujo. `platformdirs` se declara en `pyproject.toml`; si no
estara instalado, el helper usa `APPDATA`/`LOCALAPPDATA` (o `~/.config` /
`~/.local/share` fuera de Windows).

## Footer

```python
# Logo embebido como base64 (sin archivos externos)
from core.g360_theme import G360Theme
theme = G360Theme()
logo = theme.logo_base64()
```

---

**Marca**: G360 · **Isotipo**: 3 puntos + chevron `>`
**Signature**: powered by G360 · **Powered by**: [g360-signature](https://github.com/carloscus/g360-signature)