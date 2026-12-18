# Kit Flet G360

Kit de 8 componentes Flet (AppShell, PageHeader, KpiCard, DataTable, FormSet,
Modal, Toast, Estados) que consumen **unicamente** tokens G360 via
`from core.g360_ui_theme import color, space, radius`. Sin colores hex/rgb
literales ni dependencias nuevas (solo `flet`, ya pinado en el template).

El kit se copia al proyecto consumidor con `g360 ui init --project` (copia
versionada, sin symlinks, sin paquete npm nuevo). Manifiesto: `kit.json`
(seccion `stacks.flet`).

## Instalacion del helper de tema

El archivo `src/core/g360_ui_theme.py` lo emite `g360 tokens` (stack python).
No editar a mano. Expone:

```python
from core.g360_ui_theme import color, space, radius
color('accent')        # tema por defecto (dark)
color('accent', 'light')
space('md')            # '16px'
radius()               # radio base
```

## Estado de UI (ADV-010)

`g360_ui_state.py` lee `G360_UI_STATE` (data|loading|empty|error, default
`data`), `G360_UI_THEME` (dark|light, default `dark`) y
`G360_UI_VIEWPORT` (desktop 1440x900 | mobile 390x844). Devuelve
`{state, theme, viewport, width, height}` con helpers `is_*`.

La app consumidora debe imprimir `G360_UI_READY` por stdout cuando el estado
esta listo; `flet-capture` espera ese marcador (timeout configurable).

```python
from g360_ui_state import read_ui_state

ui = read_ui_state()  # lee os.environ (G360_UI_STATE/THEME/VIEWPORT)
print('G360_UI_READY', flush=True)
```

## Componentes y mapeo vs kit web

| # | Componente Flet | Web (Lit) tag | Props principales |
|---|-----------------|---------------|-------------------|
| 1 | `AppShell` | `<g360-app-shell>` | `page, nav, brand, active_id, footer_signature` |
| 2 | `PageHeader` | `<g360-page-header>` | `title, subtitle, actions[], breadcrumb[]` |
| 3 | `KpiCard` | `<g360-kpi-card>` | `label, value, delta?, trend?, hint?` |
| 4 | `DataTable` | `<g360-data-table>` | `columns[], rows, filters[], on_export, loading, empty_text` |
| 5 | `FormSet` | `<g360-form-set>` | `fields[], on_submit, submit_label` |
| 6 | `Modal` | `<g360-modal>` | `open, title, content, on_close` |
| 7 | `Toast` | `<g360-toast>` | `page, message, kind, duration` (default 4000ms) |
| 8 | `States` | `<g360-states>` | `state, label, title, message, action_label, retry_label` |

Los nombres de props son los mismos que el kit web (adaptados a snake_case en
Python). Los eventos web se convierten en callbacks `on_*` (p.ej. `on_submit`,
`on_retry`, `on_close`, `on_export`).

## Uso

```python
import flet as ft
from g360_ui_state import read_ui_state
from g360_flet_kit import AppShell, PageHeader, KpiCard

ui = read_ui_state()
print('G360_UI_READY', flush=True)

def main(page: ft.Page):
    page.add(
        AppShell(page, nav=[{'id':'inicio','label':'Inicio'}],
                 brand='G360', footer_signature='© G360 2026'),
        PageHeader(title='Panel', subtitle='Resumen'),
        KpiCard(label='Ventas', value='1.2M', delta='+12%', trend='up'),
    )

ft.app(main)
```

## Tokens consumidos

Cada componente lee solo de `g360_ui_theme`: `color('*')`, `space('*')`,
`radius('*')`. Roles usados: `bg, surface, surfaceAlt, border, borderStrong,
text, textMuted, textPrimary, accent, accentHover, onAccent, success, warning,
error, info, surface-1/2/3` segun componente. Nunca colores literales.

## Distribucion

`g360 ui init --project` copia `src/assets/kit/flet/` + escribe `ui.json`
(`{kitVersion, tokenSchema, adapter:'flet'}`). `g360 ui update --dry-run`
muestra diff antes de escribir. Actualizar = commit explicito por repo.
