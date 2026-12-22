# Mi Proyecto G360 Migracion

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="g360/brand/g360/logotypes/logo-g360-light.svg">
  <img alt="G360" height="64" src="g360/brand/g360/logotypes/logo-g360-dark.svg">
</picture>

> Migracion de tkinter/CustomTkinter a Flet con el ecosistema G360

## Quick Start

```bash
uv sync
uv run python src/main.py
```

## Estructura del Proyecto

```mermaid
flowchart TD
    UI["UI<br/>Flet widgets"]
    Migrate["Migration<br/>migrate_tkinter.py"]
    Core["Core<br/>business logic"]
    Theme["Theme<br/>G360Theme"]

    UI --> Core
    UI --> Theme
    Migrate --> UI
```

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
from core.components.g360_signature import g360_footer
page.add(g360_footer())
```

---

**Marca**: G360 · **Isotipo**: 3 puntos + chevron `>`
**Signature**: powered by G360 · **Powered by**: [g360-signature](https://github.com/carloscus/g360-signature)