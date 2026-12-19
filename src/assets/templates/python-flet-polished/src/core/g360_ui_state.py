"""
g360_ui_state.py — Lectura pura del estado de UI para apps Flet (ADV-010).

Lee las variables de entorno propagadas por flet-capture:
  G360_UI_STATE  -> data | loading | empty | error   (default 'data')
  G360_UI_THEME  -> dark | light                     (default 'dark')
  G360_UI_VIEWPORT -> desktop (1440x900) | mobile (390x844)

Devuelve un dict con {state, theme, viewport, width, height} y helpers
is_data/is_loading/is_empty/is_error/is_dark/is_light/is_desktop/is_mobile.

Funciones puras, solo stdlib. La app consumidora imprime `G360_UI_READY`
por stdout una vez que el estado esta listo (flet-capture espera ese marcador).

Uso:
    from g360_ui_state import read_ui_state
    state = read_ui_state()  # lee os.environ por defecto
    # o con entorno inyectado para tests:
    state = read_ui_state(env={'G360_UI_STATE': 'loading', 'G360_UI_THEME': 'light'})
"""

from __future__ import annotations

import os
from typing import Dict, Optional

# Estados validos de UI (manifiesto ui-states.json, version 1.0).
VALID_STATES = ('data', 'loading', 'empty', 'error')
DEFAULT_STATE = 'data'

# Temas validos.
VALID_THEMES = ('dark', 'light')
DEFAULT_THEME = 'dark'

# Viewports validos -> (ancho, alto).
VIEWPORTS: Dict[str, tuple[int, int]] = {
    'desktop': (1440, 900),
    'mobile': (390, 844),
}
DEFAULT_VIEWPORT = 'desktop'

MARCADOR_LISTO = 'G360_UI_READY'


def _normalizar_estado(valor: Optional[str]) -> str:
    """Devuelve el estado normalizado o el default si no es valido."""
    if not isinstance(valor, str):
        return DEFAULT_STATE
    v = valor.strip().lower()
    return v if v in VALID_STATES else DEFAULT_STATE


def _normalizar_tema(valor: Optional[str]) -> str:
    """Devuelve el tema normalizado o el default si no es valido."""
    if not isinstance(valor, str):
        return DEFAULT_THEME
    v = valor.strip().lower()
    return v if v in VALID_THEMES else DEFAULT_THEME


def _normalizar_viewport(valor: Optional[str]) -> tuple[str, int, int]:
    """Devuelve (nombre_viewport, ancho, alto) o el default."""
    if not isinstance(valor, str):
        nombre = DEFAULT_VIEWPORT
    else:
        nombre = valor.strip().lower()
        if nombre not in VIEWPORTS:
            nombre = DEFAULT_VIEWPORT
    ancho, alto = VIEWPORTS[nombre]
    return nombre, ancho, alto


def read_ui_state(env: Optional[Dict[str, str]] = None) -> dict:
    """
    Lee el estado de UI desde variables de entorno.

    Args:
        env: Diccionario de variables de entorno. Si es None se usa os.environ.
             Útil para tests deterministas.

    Returns:
        dict con claves:
            state    : 'data' | 'loading' | 'empty' | 'error'
            theme    : 'dark' | 'light'
            viewport : 'desktop' | 'mobile'
            width    : ancho en px del viewport
            height   : alto en px del viewport
    """
    fuentes = env if env is not None else os.environ

    state = _normalizar_estado(fuentes.get('G360_UI_STATE'))
    theme = _normalizar_tema(fuentes.get('G360_UI_THEME'))
    viewport, width, height = _normalizar_viewport(fuentes.get('G360_UI_VIEWPORT'))

    return {
        'state': state,
        'theme': theme,
        'viewport': viewport,
        'width': width,
        'height': height,
    }


# ---------------------------------------------------------------------------
# Helpers booleanos (is_*)
# ---------------------------------------------------------------------------

def is_data(state: dict) -> bool:
    return state['state'] == 'data'


def is_loading(state: dict) -> bool:
    return state['state'] == 'loading'


def is_empty(state: dict) -> bool:
    return state['state'] == 'empty'


def is_error(state: dict) -> bool:
    return state['state'] == 'error'


def is_dark(state: dict) -> bool:
    return state['theme'] == 'dark'


def is_light(state: dict) -> bool:
    return state['theme'] == 'light'


def is_desktop(state: dict) -> bool:
    return state['viewport'] == 'desktop'


def is_mobile(state: dict) -> bool:
    return state['viewport'] == 'mobile'
