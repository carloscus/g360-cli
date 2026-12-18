"""G360Theme — shim de migracion (v2).

DEPRECADO: este modulo es solo un puente de compatibilidad para
python-flet-migrate. Toda la logica de colores/espaciado ahora vive en
`src/core/g360_tokens.py` (emitido por `g360 tokens`) y se consume a traves
del helper funcional `src/core/g360_ui_theme.py` (color/space/radius).

Migracion pendiente: reemplazar G360Theme por consumir directamente
g360_ui_theme y eliminar este shim. No editar a mano salvo para el shim.

Mantiene la API de G360Theme (atributos bg, surface, accent, ... y metodos
container/accent_button/styled_text/logo_component/footer_signature/build_name)
delegando los colores en g360_tokens para no duplicar paleta.
"""

from __future__ import annotations

import base64
from pathlib import Path

# Tokens generados por `g360 tokens` (fuente unica de colores).
from core.g360_tokens import TOKENS  # noqa: E402
# Helper funcional v2 (color/space/radius leen de TOKENS sin duplicar valores).
from core.g360_ui_theme import color as _color  # noqa: E402

_MODE = 'dark'  # tema por defecto del shim; mantener hasta la migracion plena.


def _tok(role: str) -> str:
    return TOKENS[_MODE][role]


class G360Theme:
    """Shim: atributos de color leen de g360_tokens (sin hex propios)."""

    def __init__(self, skill_path=None):
        # skill_path se mantiene por compatibilidad de firma; los colores ya
        # no se leen de skill.json (migracion pendiente a tokens v2).
        self.skill_path = skill_path
        self._search_paths(skill_path)
        self._load_colors()
        self._load_effects()
        self._load_logo()

    def _search_paths(self, skill_path):
        if skill_path and Path(skill_path).exists():
            self.config_path = Path(skill_path)
            return
        candidates = [
            Path("skill.json"),
            Path("src/core/skill.json"),
            Path(__file__).resolve().parent.parent.parent / "skill.json",
            Path(__file__).resolve().parent / "skill.json",
        ]
        for c in candidates:
            if c.exists():
                self.config_path = c
                return
        self.config_path = None

    def _load_colors(self):
        # Colores desde g360_tokens (nunca hex literales aqui).
        self.bg = _tok("bg")
        self.surface = _tok("surface")
        self.accent = _tok("accent")
        self.accent_strong = _tok("accentStrong")
        self.accent_bright = _tok("accentBright")
        self.accent_soft = _tok("accentSoft")
        self.on_accent = _tok("onAccent")
        self.text = _tok("text")
        self.muted = _tok("textMuted")
        self.border = _tok("border")
        self.info = _tok("info")
        self.success = _tok("success")
        self.warning = _tok("warning")
        self.error = _tok("error")
        self.overlay = _tok("overlay")
        self.brand = "g360"

        # config (para signature/build) si existe skill.json
        self.config = {}
        if self.config_path and self.config_path.exists():
            import json

            with open(self.config_path, encoding="utf-8") as f:
                self.config = json.load(f)

    def _load_effects(self):
        effects = self.config.get("effects", {})
        self.glassmorphism = effects.get("glassmorphism", True)
        self.blur = effects.get("blur", "12px")
        try:
            self.rounded = int(str(effects.get("rounded", "12px")).replace("px", ""))
        except (ValueError, AttributeError):
            self.rounded = 12

    def _load_logo(self):
        logo_name = (self.config.get("guidelines") or {}).get("logo")
        if not logo_name:
            logo_name = "logo-g360-dark.svg"
        paths = [
            Path("assets/images") / logo_name,
            Path(__file__).resolve().parent.parent.parent / "assets" / "images" / logo_name,
        ]
        self._logo_path = None
        for p in paths:
            if p.exists():
                self._logo_path = p
                break
        self._logo_b64 = None

    def logo_src(self, page=None):
        if self._logo_path and self._logo_path.exists():
            return str(self._logo_path)
        return None

    def logo_base64(self):
        if self._logo_b64:
            return self._logo_b64
        if self._logo_path and self._logo_path.exists():
            raw = self._logo_path.read_bytes()
            ext = self._logo_path.suffix.lower()
            mime = "image/svg+xml" if ext == ".svg" else f"image/{ext[1:]}"
            self._logo_b64 = f"data:{mime};base64,{base64.b64encode(raw).decode()}"
            return self._logo_b64
        return None

    def build_name(self):
        build_cfg = self.config.get("build", {})
        return build_cfg.get("name", "G360-App")

    def logo_component(self, height=40):
        import flet as ft

        src = self.logo_base64()
        if src:
            return ft.Image(src_base64=src, height=height, fit=ft.ImageFit.CONTAIN)
        return ft.Text(
            self.build_name(), size=18, weight=ft.FontWeight.BOLD, color=self.accent
        )

    def container(self, content=None, **kwargs):
        kwargs.setdefault("bgcolor", self.surface)
        kwargs.setdefault("border_radius", self.rounded)
        kwargs.setdefault("padding", 15)
        if self.glassmorphism and "shadow" not in kwargs:
            import flet as ft

            kwargs["shadow"] = ft.BoxShadow(
                spread_radius=1,
                blur_radius=20,
                color=f"{self.accent}20",
            )
        import flet as ft

        return ft.Container(content=content, **kwargs)

    def accent_button(self, text="", on_click=None, **kwargs):
        import flet as ft

        return ft.ElevatedButton(
            text=text,
            on_click=on_click,
            style=ft.ButtonStyle(
                bgcolor=self.accent,
                color=self.bg,
                shape=ft.RoundedRectangleBorder(radius=8),
                padding=15,
            ),
            **kwargs,
        )

    def styled_text(self, value="", size=14, color=None, weight=None, **kwargs):
        import flet as ft

        return ft.Text(
            value=value,
            size=size,
            color=color or self.text,
            weight=weight,
            **kwargs,
        )

    def loading_overlay(self, message="Cargando..."):
        import flet as ft

        return ft.Container(
            content=ft.Column(
                [
                    ft.ProgressRing(width=48, height=48, color=self.accent),
                    ft.Container(height=16),
                    ft.Text(message, size=16, color=self.text),
                ],
                horizontal_alignment=ft.CrossAxisAlignment.CENTER,
                alignment=ft.MainAxisAlignment.CENTER,
            ),
            bgcolor=f"{self.bg}E0",
            expand=True,
            alignment=ft.alignment.center,
            visible=False,
        )

    def footer_signature(self):
        import flet as ft

        mode = self.config.get("signature", {}).get("mode", "powered")
        text = self.config.get("signature", {}).get("text", "powered by G360")
        return ft.Container(
            content=ft.Row(
                [
                    self.logo_component(height=16),
                    ft.Container(width=8),
                    ft.Text(text, size=10, color=self.muted),
                ],
                alignment=ft.MainAxisAlignment.CENTER,
            ),
            padding=8,
            bgcolor=self.surface,
        )

    @property
    def as_dict(self):
        return {
            "bg": self.bg,
            "surface": self.surface,
            "accent": self.accent,
            "text": self.text,
            "muted": self.muted,
            "success": self.success,
            "warning": self.warning,
            "error": self.error,
            "brand": self.brand,
        }
