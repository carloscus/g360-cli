# Mi Proyecto G360 CLI

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="g360/brand/g360/logotypes/logo-g360-light.svg">
  <img alt="G360" height="64" src="g360/brand/g360/logotypes/logo-g360-dark.svg">
</picture>

> Aplicacion CLI G360 con Python y argparse

## Quick Start

```bash
uv sync
uv run python src/main.py --help
```

## Estructura del Proyecto

```mermaid
flowchart TD
    CLI["CLI<br/>argparse"]
    Core["Core<br/>business logic"]
    Config["Config<br/>skill.json"]

    CLI --> Core
    CLI --> Config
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
interrumpe el flujo. `platformdirs` es opcional (`pip install platformdirs`);
si no esta instalado, el helper usa `APPDATA`/`LOCALAPPDATA` (o `~/.config` /
`~/.local/share` fuera de Windows).

## Footer

```
G360 by ccusi
```

---

**Marca**: G360 · **Isotipo**: 3 puntos + chevron `>`
**Signature**: powered by G360 · **Powered by**: [g360-signature](https://github.com/carloscus/g360-signature)