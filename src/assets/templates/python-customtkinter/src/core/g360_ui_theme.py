"""G360 UI Theme helper.

Generado por `g360 tokens` â€” no editar a mano.
Lee el diccionario de Tokens en src/core/g360_tokens.py (no duplica valores).

API minima:
    from core.g360_ui_theme import color, space, radius
    color('accent')              # tema por defecto (dark)
    color('accent', 'light')     # tema explícito
    space('md')                  # espacio por nombre
    radius()                     # radio base
"""

try:
    from .g360_tokens import TOKENS
except ImportError:
    from g360_tokens import TOKENS


_SPACE_ALIASES = {
    'xs': 'spaceXs', 'sm': 'spaceSm', 'md': 'spaceMd', 'lg': 'spaceLg',
    'xl': 'spaceXl', '2xs': 'space2xs', '2xl': 'space2xl', '3xl': 'space3xl',
}
_RADIUS_ALIASES = {
    'radius': 'radius', 'sm': 'radiusSm', 'lg': 'radiusLg', 'full': 'radiusFull',
}
_FONT_SIZE_ALIASES = {
    'fontSize': 'fontSize', 'xs': 'fontSizeXs', 'sm': 'fontSizeSm',
    'md': 'fontSizeMd', 'lg': 'fontSizeLg', 'xl': 'fontSizeXl',
    '2xl': 'fontSize2xl',
}


def _resolve(aliases, role, prefix):
    if role in aliases:
        return aliases[role]
    if role.startswith(prefix):
        return role
    return role


def _theme(theme):
    if theme not in ('dark', 'light'):
        raise ValueError(f"tema invalido: {theme}. Usa 'dark' o 'light'.")
    return theme


def color(role, theme=None):
    """Devuelve el valor de un token de color para un tema."""
    import os
    env_theme = os.environ.get('G360_UI_THEME')
    if theme is None:
        theme = env_theme if env_theme in ('dark', 'light') else "dark"
    t = _theme(theme)
    return TOKENS[t][role]


def space(role='md'):
    """Devuelve un token de espacio (xs, sm, md, lg, xl, 2xs, 2xl, 3xl)."""
    return TOKENS['dark'][_resolve(_SPACE_ALIASES, role, 'space')]


def radius(role='radius'):
    """Devuelve el radio base o un radio con sufijo (radiusSm, radiusLg, radiusFull)."""
    return TOKENS['dark'][_resolve(_RADIUS_ALIASES, role, 'radius')]


def font(role='font'):
    """Devuelve una pila de fuentes."""
    return TOKENS['dark'][role]


def font_size(role='fontSize'):
    """Devuelve el tamano de fuente."""
    return TOKENS['dark'][_resolve(_FONT_SIZE_ALIASES, role, 'fontSize')]


def chart(index=1, theme='dark'):
    """Devuelve un color de la paleta categorica (indice 1-based)."""
    return TOKENS['chart'][theme][index - 1]


def roles(theme='dark'):
    """Devuelve todos los nombres de rol de un tema."""
    return list(TOKENS[theme].keys())


def all_tokens(theme='dark'):
    """Devuelve el diccionario completo de un tema."""
    return dict(TOKENS[theme])


__all__ = ['color', 'space', 'radius', 'font', 'font_size', 'chart', 'roles', 'all_tokens']
