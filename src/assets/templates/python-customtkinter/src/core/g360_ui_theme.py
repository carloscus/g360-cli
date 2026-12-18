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


def _theme(theme):
    if theme not in ('dark', 'light'):
        raise ValueError(f"tema invalido: {theme}. Usa 'dark' o 'light'.")
    return theme


def color(role, theme=None):
    """Devuelve el valor de un token de color para un tema."""
    t = _theme(theme if theme is not None else "dark")
    return TOKENS[t][role]


def space(role='md'):
    """Devuelve un token de espacio (xs, sm, md, lg, xl, 2xs, 2xl, 3xl)."""
    return TOKENS['dark'][role]


def radius(role='radius'):
    """Devuelve el radio base o un radio con sufijo (radiusSm, radiusLg, radiusFull)."""
    return TOKENS['dark'][role]


def font(role='font'):
    """Devuelve una pila de fuentes."""
    return TOKENS['dark'][role]


def font_size(role='fontSize'):
    """Devuelve el tamano de fuente."""
    return TOKENS['dark'][role]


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
