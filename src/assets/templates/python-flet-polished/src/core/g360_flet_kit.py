"""
g360_flet_kit.py — Kit minimo de componentes Flet (8) para G360.

API analoga al kit web (Lit) adaptada a Flet. Todos los componentes consumen
tokens unicamente via `from core.g360_ui_theme import color, space, radius`
(helper generado por `g360 tokens` para stack python). Ningun color literal
hex/rgb/nombrado en este archivo.

Componentes:
  AppShell(page, nav, brand, active_id, footer_signature) -> ft.Column
  PageHeader(title, subtitle, actions, breadcrumb) -> ft.Container
  KpiCard(label, value, delta, trend, hint) -> ft.Container
  DataTable(columns, rows, filters, on_export, loading, empty_text) -> ft.Column
  FormSet(fields, on_submit, submit_label) -> ft.Column
  Modal(open, title, content, on_close) -> ft.AlertDialog (overlay)
  Toast(page, message, kind, duration) -> ft.SnackBar
  States(state, label, title, message, action_label, retry_label) -> ft.Container

Uso:
    from g360_flet_kit import AppShell, PageHeader, KpiCard, DataTable, \
        FormSet, Modal, Toast, States
    from g360_ui_state import read_ui_state

    ui = read_ui_state()  # lee G360_UI_STATE/THEME/VIEWPORT
    page.add(AppShell(page, nav=[...], brand="G360"))

La app debe imprimir `G360_UI_READY` por stdout cuando el estado esta listo
(flet-capture espera ese marcador, ADV-010).
"""

from __future__ import annotations

import os
from typing import Callable, Optional

import flet as ft

try:
    from .g360_ui_theme import color, space, radius
except ImportError:
    try:
        from g360_ui_theme import color, space, radius
    except ImportError:
        from core.g360_ui_theme import color, space, radius  # noqa: E402


# ---------------------------------------------------------------------------
# Utilidades internas (tokens, sin literales)
# ---------------------------------------------------------------------------

def _px(token_value: str) -> int:
    """Convierte un token de espacio (p. ej. '16px') a int de pixeles."""
    return int(str(token_value).replace('px', ''))


def _padding_all(role: str = 'md') -> ft.padding.Padding:
    return ft.Padding.all(_px(space(role)))


def _padding_hv(horizontal_role: str, vertical_role: str) -> ft.padding.Padding:
    return ft.padding.Padding(
        _px(space(horizontal_role)),
        _px(space(vertical_role)),
        _px(space(horizontal_role)),
        _px(space(vertical_role)),
    )


def _border_side(color_role: str, width: int = 1) -> ft.BorderSide:
    return ft.BorderSide(width, color(color_role))


def _radius(role: str = 'radius') -> float:
    return float(_px(radius(role)))


# ---------------------------------------------------------------------------
# 1. AppShell — nav lateral colapsable, brand, contenido, firma
# ---------------------------------------------------------------------------

class AppShell(ft.Container):
    """
    Maqueton de app: sidebar colapsable (< bpLg), brand, contenido por
    activeId y firma de pie siempre visible.

    Parametros:
        page: ft.Page de la app.
        nav: lista de {id, label, icon}.
        brand: texto de marca.
        active_id: id del elemento activo.
        footer_signature: texto de pie (siempre visible).
    """

    def __init__(
        self,
        page: ft.Page,
        nav: Optional[list] = None,
        brand: str = 'G360',
        active_id: str = '',
        footer_signature: str = '',
    ):
        super().__init__(expand=True)
        self._page = page
        self.nav = nav or []
        self.brand = brand
        self.active_id = active_id
        self.footer_signature = footer_signature
        self.collapsed = False

        self.nav_rail = ft.NavigationRail(
            selected_index=None,
            label_type=ft.NavigationRailLabelType.ALL,
            min_width=100,
            min_extended_width=260,
            group_alignment=0,
            destinations=[
                ft.NavigationRailDestination(
                    icon=ft.Icons.HOME if i == 0 else ft.Icons.SETTINGS,
                    label=item.get('label', item['id']),
                )
                for i, item in enumerate(self.nav)
            ],
            on_change=self._on_nav_change,
            bgcolor=color('surface'),
        )

        self._content_area = ft.Container(
            content=ft.Text('Selecciona una opcion del menu',
                            color=color('textMuted')),
            expand=True,
            padding=_padding_all('md'),
        )

        self.sidebar = ft.Container(
            content=ft.Column([
                ft.Container(
                    content=ft.Text(brand, weight=ft.FontWeight.W_600,
                                    color=color('text'),
                                    size=_px(space('lg'))),
                    padding=_padding_hv('md', 'md'),
                    border=ft.Border(bottom=ft.BorderSide(1, color('border'))),
                ),
                ft.Container(content=self.nav_rail, expand=True),
            ], spacing=0, expand=True),
            width=260,
            bgcolor=color('surface'),
            border=ft.Border(right=ft.BorderSide(1, color('border'))),
        )

        # Colapso del sidebar en mobile (< bpLg): nave usable en pantallas
        # angostas (390px) sin aplastar el contenido ni la marca.
        viewport = os.environ.get('G360_UI_VIEWPORT', '')
        page_width = getattr(self._page, 'width', None) if self._page else None
        is_mobile = (viewport == 'mobile') or (page_width is not None and page_width < 1024)
        if is_mobile:
            self.sidebar.width = 86
            self.nav_rail.label_type = ft.NavigationRailLabelType.NONE
            self.nav_rail.min_width = 72
            self.nav_rail.min_extended_width = 72
            # Ocultar bloque de brand para no aplastarlo en el sidebar estrecho.
            self.sidebar.content.controls[0].visible = False

        self.footer = ft.Container(
            content=ft.Text(footer_signature,
                            color=color('textMuted'),
                            size=_px(space('xs'))),
            padding=_padding_hv('sm', 'md'),
            border=ft.Border(top=ft.BorderSide(1, color('border'))),
            bgcolor=color('surface'),
        )

        self.content = ft.Column(
            controls=[
                ft.Container(
                    content=ft.Row(
                        controls=[self.sidebar, self._content_area],
                        expand=True,
                        spacing=0,
                        vertical_alignment=ft.CrossAxisAlignment.STRETCH,
                    ),
                    expand=True,
                ),
                self.footer,
            ],
            spacing=0,
            expand=True,
        )
        self.expand = True

    def _on_nav_change(self, e: ft.ControlEvent):
        idx = e.control.selected_index
        if idx is not None and idx < len(self.nav):
            self.active_id = self.nav[idx].get('id', str(idx))
            self._page.update()


# ---------------------------------------------------------------------------
# 2. PageHeader — titulo, subtitulo, acciones a derecha, breadcrumb
# ---------------------------------------------------------------------------

class PageHeader(ft.Container):
    """Cabecera de pagina: titulo, subtitulo, acciones a la derecha, breadcrumb."""

    def __init__(
        self,
        title: str = '',
        subtitle: str = '',
        actions: Optional[list] = None,
        breadcrumb: Optional[list] = None,
    ):
        super().__init__()
        actions = actions or []
        breadcrumb = breadcrumb or []

        crumbs = ft.Row(
            controls=[
                ft.Text(b.get('label', b.get('id', '')),
                        color=color('textMuted'),
                        size=_px(space('xs')))
                for b in breadcrumb
            ],
            spacing=4,
        )

        action_ctrls = []
        for a in actions:
            action_ctrls.append(
                ft.TextButton(
                    a.get('label', a.get('id', '')),
                    on_click=a.get('on_click'),
                    style=ft.ButtonStyle(color=color('accent')),
                )
            )

        self.content = ft.Container(
            content=ft.Column([
                ft.Row(
                    controls=[crumbs] if breadcrumb else [],
                    spacing=4,
                ),
                ft.Row(
                    controls=[
                        ft.Container(
                            content=ft.Text(title, weight=ft.FontWeight.W_700,
                                            color=color('text'),
                                            size=_px(space('lg')),
                                            no_wrap=False),
                            expand=True,
                        ),
                        *action_ctrls,
                    ],
                    vertical_alignment=ft.CrossAxisAlignment.CENTER,
                ),
                ft.Text(subtitle, color=color('textMuted'),
                        size=_px(space('sm')))
                if subtitle else ft.Container(),
            ], spacing=4),
            padding=_padding_hv('md', 'sm'),
            border=ft.Border(bottom=ft.BorderSide(1, color('border'))),
            bgcolor=color('surface'),
        )


# ---------------------------------------------------------------------------
# 3. KpiCard — label, value, delta, trend, hint (valor en fontMono)
# ---------------------------------------------------------------------------

class KpiCard(ft.Container):
    """Tarjeta KPI: label, valor (fontMono), delta con color de estado."""

    def __init__(
        self,
        label: str = '',
        value: str = '',
        delta: str = '',
        trend: str = 'neutral',
        hint: str = '',
    ):
        super().__init__()
        delta_color = {
            'up': color('success'),
            'down': color('error'),
            'neutral': color('textMuted'),
        }.get(trend, color('textMuted'))

        self.content = ft.Column(
            controls=[
                ft.Text(label, size=11, color=color('textMuted'),
                        weight=ft.FontWeight.W_500),
                ft.Container(height=4),
                ft.Text(value, size=22, weight=ft.FontWeight.W_700,
                        color=color('text'),
                        font_family='JetBrains Mono'),
                ft.Container(height=2),
                ft.Text(delta, size=12, color=delta_color,
                        weight=ft.FontWeight.W_600) if delta else ft.Container(),
                ft.Text(hint, size=10, color=color('textMuted')) if hint else ft.Container(),
            ],
            spacing=0,
            horizontal_alignment=ft.CrossAxisAlignment.START,
        )
        self.padding = _padding_all('md')
        self.bgcolor = color('surface')
        self.border_radius = _radius()
        self.border = ft.Border.all(1, color('border'))


# ---------------------------------------------------------------------------
# 4. DataTable — columnas, filas, filtros basicos, export, loading, empty
# ---------------------------------------------------------------------------

class DataTable(ft.Column):
    """Tabla de datos con columnas, filas, filtros declarativos y export."""

    def __init__(
        self,
        columns: Optional[list] = None,
        rows: Optional[list] = None,
        filters: Optional[list] = None,
        on_export: Optional[Callable] = None,
        loading: bool = False,
        empty_text: str = 'Sin datos',
    ):
        super().__init__()
        columns = columns or []
        rows = rows or []
        filters = filters or []

        filter_chips = []
        for f in filters:
            filter_chips.append(
                ft.Container(
                    content=ft.Text(f.get('label', f['id']),
                                    size=11, color=color('textMuted')),
                    padding=ft.Padding.symmetric(horizontal=8, vertical=6),
                    border_radius=_radius(),
                    bgcolor=color('surfaceAlt'),
                    border=ft.Border.all(1, color('border')),
                )
            )

        header_cells = [
            ft.DataColumn(
                ft.Text(c.get('label', c['id']),
                        weight=ft.FontWeight.W_600,
                        color=color('textMuted'),
                        size=_px(space('sm')))
            )
            for c in columns
        ]

        data_rows = []
        for row in rows:
            cells = []
            for c in columns:
                val = row.get(c['id'], '')
                cells.append(
                    ft.DataCell(
                        ft.Text(str(val),
                                color=color('text'),
                                size=_px(space('md')))
                    )
                )
            data_rows.append(ft.DataRow(cells))

        table = ft.DataTable(
            columns=header_cells,
            rows=data_rows,
            heading_row_height=_px(space('md')),
            data_row_min_height=_px(space('md')),
            data_row_max_height=_px(space('md')),
        )

        export_btn = ft.IconButton(
            icon=ft.Icons.DOWNLOAD,
            tooltip='Exportar CSV',
            on_click=lambda _: on_export() if on_export else None,
            icon_color=color('accent'),
        )

        self.controls = [
            ft.Row(
                controls=[*filter_chips, ft.Container(expand=True), export_btn],
                vertical_alignment=ft.CrossAxisAlignment.CENTER,
            ),
            ft.Container(
                content=table if not loading else ft.ProgressRing(),
                expand=True,
                padding=_padding_all('sm'),
            ),
            ft.Text(empty_text, color=color('textMuted'),
                    visible=not loading and not rows),
        ]
        self.expand = True


# ---------------------------------------------------------------------------
# 5. FormSet — fields, on_submit, submit_label (error por campo + resumen)
# ---------------------------------------------------------------------------

class FormSet(ft.Column):
    """Formulario: lista de campos, validacion por campo y boton de envio."""

    def __init__(
        self,
        fields: Optional[list] = None,
        on_submit: Optional[Callable] = None,
        submit_label: str = 'Enviar',
    ):
        super().__init__()
        fields = fields or []
        self._field_ctrls = {}
        self.errors: dict[str, str] = {}

        field_controls = []
        for f in fields:
            fid = f['id']
            tf = ft.TextField(
                label=f.get('label', fid),
                hint_text=f.get('hint', ''),
                password=f.get('type') == 'password',
                border_color=color('border'),
                focused_border_color=color('accent'),
                text_size=_px(space('md')),
            )
            self._field_ctrls[fid] = tf
            error_txt = ft.Text('', color=color('error'), size=11, visible=False)
            field_controls.extend([tf, error_txt])

        self.content = ft.Column(
            controls=[
                *field_controls,
                ft.Container(height=12),
                ft.Button(submit_label,
                    on_click=lambda _: self._submit(on_submit),
                    style=ft.ButtonStyle(
                        bgcolor=color('accent'),
                        color=color('onAccent'),
                        shape=ft.RoundedRectangleBorder(
                            radius=_radius('radiusSm')),
                    ),
                ),
            ],
            spacing=6,
        )
        self.padding = _padding_all('md')
        self.bgcolor = color('surface')
        self.border_radius = _radius()
        self.border = ft.Border.all(1, color('border'))

    def _submit(self, on_submit: Optional[Callable]):
        datos = {fid: c.value for fid, c in self._field_ctrls.items()}
        if on_submit:
            on_submit(datos)

    def set_field_error(self, field_id: str, message: str):
        self.errors[field_id] = message
        if field_id in self._field_ctrls:
            idx = list(self._field_ctrls.keys()).index(field_id) * 2 + 1
            err = self.content.controls[idx]
            err.value = message
            err.visible = bool(message)
            self.update()


# ---------------------------------------------------------------------------
# 6. Modal — open, title, content, on_close (AlertDialog / overlay)
# ---------------------------------------------------------------------------

class Modal(ft.AlertDialog):
    """Modal: titulo, contenido, cierre con boton cerrar."""

    def __init__(
        self,
        open: bool = False,
        title: str = '',
        content: Optional[ft.Control] = None,
        on_close: Optional[Callable] = None,
    ):
        super().__init__()
        self.modal_open = open
        self.title = ft.Text(title, color=color('text'),
                             weight=ft.FontWeight.W_700)
        self.content = content or ft.Container()
        self.actions = [
            ft.TextButton('Cerrar',
                          on_click=lambda _: self._cerrar(on_close),
                          style=ft.ButtonStyle(color=color('accent')))
        ]
        self.actions_alignment = ft.MainAxisAlignment.END
        self.bgcolor = color('surface')

    def _cerrar(self, on_close: Optional[Callable]):
        self.modal_open = False
        if on_close:
            on_close()
        self.update()


# ---------------------------------------------------------------------------
# 7. Toast — message, kind, duration (SnackBar, zToast)
# ---------------------------------------------------------------------------

class Toast:
    """Toast apilable: mensaje, tipo (info/success/warning/error), duracion."""

    DURATION_DEFAULT = 4000  # ms = token durationToast
    KIND_COLORS = {
        'info': color('info'),
        'success': color('success'),
        'warning': color('warning'),
        'error': color('error'),
    }

    def __init__(
        self,
        page: ft.Page,
        message: str = '',
        kind: str = 'info',
        duration: Optional[int] = None,
    ):
        self.page = page
        self.snack = ft.SnackBar(
            content=ft.Text(message, color=color('onAccent') if kind == 'success'
                            else color('text')),
            bgcolor=self.KIND_COLORS.get(kind, color('info')),
            duration=duration or self.DURATION_DEFAULT,
        )
        if hasattr(page, 'show_dialog'):
            page.show_dialog(self.snack)
        elif hasattr(page, 'open'):
            page.open(self.snack)


# ---------------------------------------------------------------------------
# 8. States — empty_state, loading_overlay, error_state
# ---------------------------------------------------------------------------

class States(ft.Container):
    """Estados de UI: data (contenido), loading, empty, error."""

    def __init__(
        self,
        state: str = 'data',
        label: str = 'Cargando…',
        title: str = '',
        message: str = '',
        action_label: str = 'Accion',
        retry_label: str = 'Reintentar',
        on_retry: Optional[Callable] = None,
        on_action: Optional[Callable] = None,
        content: Optional[ft.Control] = None,
    ):
        super().__init__()
        self.state = state
        self.on_retry = on_retry
        self.on_action = on_action

        self._loading = ft.Container(
            content=ft.Column([
                ft.ProgressRing(width=40, height=40, color=color('accent')),
                ft.Container(height=12),
                ft.Text(label, color=color('text')),
            ], horizontal_alignment=ft.CrossAxisAlignment.CENTER, spacing=0),
            bgcolor=color('bg'),
            expand=True,
            alignment=ft.Alignment.CENTER,
        )

        self._empty = ft.Container(
            content=ft.Column([
                ft.Text(title or 'Sin datos disponibles',
                        color=color('textMuted'),
                        weight=ft.FontWeight.W_600,
                        size=_px(space('lg'))),
                ft.Text(message or 'No hay datos para mostrar',
                        color=color('textMuted'), size=13),
                ft.Button(action_label or 'Accion',
                                  on_click=lambda _: self._accion(on_action),
                                  style=ft.ButtonStyle(color=color('accent')))
                if action_label else ft.Container(),
            ], horizontal_alignment=ft.CrossAxisAlignment.CENTER, spacing=12),
            visible=False,
        )

        self._error = ft.Container(
            content=ft.Column([
                ft.Text(title or 'Error',
                        color=color('error'),
                        weight=ft.FontWeight.W_600,
                        size=_px(space('lg'))),
                ft.Text(message or 'Ocurrio un error',
                        color=color('text'), size=13),
                ft.Button(retry_label or 'Reintentar',
                                  on_click=lambda _: self._reintentar(on_retry),
                                  style=ft.ButtonStyle(bgcolor=color('error'),
                                                       color=color('onAccent')))
                if retry_label else ft.Container(),
            ], horizontal_alignment=ft.CrossAxisAlignment.CENTER, spacing=12),
            visible=False,
        )

        self.content = ft.Column(
            controls=[
                content or ft.Container(),
                self._loading,
                self._empty,
                self._error,
            ],
            spacing=0,
            expand=True,
        )
        self.expand = True
        self._aplicar_estado(state)

    def _aplicar_estado(self, state: str):
        self._loading.visible = (state == 'loading')
        self._empty.visible = (state == 'empty')
        self._error.visible = (state == 'error')
        try:
            self.update()
        except RuntimeError:
            pass  # control aun no agregado a la page

    def set_state(self, state: str):
        self.state = state
        self._aplicar_estado(state)

    def _reintentar(self, on_retry: Optional[Callable]):
        if on_retry:
            on_retry()

    def _accion(self, on_action: Optional[Callable]):
        if on_action:
            on_action()
