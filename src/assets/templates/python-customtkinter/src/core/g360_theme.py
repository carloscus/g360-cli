"""Tema G360 para CustomTkinter (desktop).

Los colores se leen de ``src/core/g360_tokens.py`` (generado por
``g360 tokens``). Este modulo solo adapta los tokens a los roles que usa la
app: no hay paleta escrita a mano. Los hex que aparecen son solo de helpers
de mezcla/opacidad, nunca una paleta propia.

    from core.g360_theme import G360Theme
    theme = G360Theme()   # misma API que antes
"""

import logging
from pathlib import Path

_logger = logging.getLogger("g360.app")

try:
    from core.g360_tokens import TOKENS
except ImportError as _exc:  # pragma: no cover
    raise ImportError(
        "Faltan los design tokens (src/core/g360_tokens.py). "
        "Generalos con: g360 tokens --project ."
    ) from _exc


def _mix(a: str, b: str, ratio: float) -> str:
    """Mezcla dos colores hex (ratio 0 = a, 1 = b)."""

    def channels(value):
        value = value.lstrip("#")
        if len(value) == 3:
            value = "".join(c * 2 for c in value)
        return [int(value[i : i + 2], 16) for i in (0, 2, 4)]

    ca, cb = channels(a), channels(b)
    mixed = [round(ca[i] * (1 - ratio) + cb[i] * ratio) for i in range(3)]
    return "#" + "".join(f"{c:02X}" for c in mixed)


def _rgba(hex_color: str, opacity: float) -> str:
    """Color hex con alpha en formato #RRGGBBAA."""
    value = hex_color.lstrip("#")
    if len(value) == 8:
        return f"#{value.upper()}"
    alpha = int(max(0.0, min(1.0, opacity)) * 255)
    return f"#{alpha:02X}{value.upper()}"


_TOKENS_DARK = TOKENS["dark"]


def _token(role: str) -> str:
    return _TOKENS_DARK[role]


class G360Theme:
    def __init__(self, skill_path=None):
        self._search_paths(skill_path)
        self._load_colors()
        self._load_effects()

    def _search_paths(self, skill_path):
        if skill_path and Path(skill_path).exists():
            self.config_path = Path(skill_path)
            return
        candidates = [
            Path("skill.json"),
            Path("src/core/skill.json"),
            Path(__file__).resolve().parent.parent.parent / "skill.json",
            Path(__file__).resolve().parent / "skill.json",
            Path(__file__).resolve().parent.parent
            / "g360"
            / "skills"
            / "customtkinter-desktop.json",
        ]
        for c in candidates:
            if c.exists():
                self.config_path = c
                return
        raise FileNotFoundError(
            "skill.json not found. Run: g360 init <name> --skill customtkinter-desktop"
        )

    def _load_colors(self):
        # Los tokens son la fuente de verdad de los colores; el skill.json solo
        # se consulta para metadatos (brand, build, signature).
        import json

        with open(self.config_path, encoding="utf-8") as f:
            self.config = json.load(f)
        tokens = _TOKENS_DARK
        self.bg = tokens["bg"]
        self.surface = tokens["surface"]
        self.accent = tokens["accent"]
        self.accent_strong = tokens["accentStrong"]
        self.accent_bright = tokens["accentBright"]
        self.accent_soft = tokens["accentSoft"]
        self.on_accent = tokens["onAccent"]
        self.text = tokens["text"]
        self.muted = tokens["textMuted"]
        self.border = tokens["border"]
        self.info = tokens["info"]
        self.success = tokens["success"]
        self.warning = tokens["warning"]
        self.error = tokens["error"]
        self.overlay = tokens["overlay"]
        self.brand = self.config.get("brand", "g360")

    def _load_effects(self):
        effects = self.config.get("effects", {})
        self.glassmorphism = effects.get("glassmorphism", True)
        self.blur = effects.get("blur", "12px")
        self.rounded = int(effects.get("rounded", "12px").replace("px", ""))

    def apply_ctk(self):
        import customtkinter as ctk

        ctk.set_appearance_mode("dark")
        ctk.set_default_color_theme("green")

    def build_name(self):
        build_cfg = self.config.get("build", {})
        return build_cfg.get("name", "G360-App")

    def glass_frame(self, parent, **kwargs):
        import customtkinter as ctk

        kwargs.setdefault("fg_color", self.surface)
        kwargs.setdefault("corner_radius", self.rounded)
        if self.glassmorphism:
            kwargs.setdefault("border_width", 1)
            kwargs.setdefault("border_color", f"{self.accent}40")
        return ctk.CTkFrame(parent, **kwargs)

    def accent_button(self, parent, text="", command=None, **kwargs):
        import customtkinter as ctk

        hover = _mix(self.accent, "#000000", 0.15)
        return ctk.CTkButton(
            parent,
            text=text,
            command=command,
            fg_color=self.accent,
            text_color=self.bg,
            hover_color=hover,
            corner_radius=8,
            **kwargs,
        )

    def styled_label(self, parent, text="", size=14, color=None, **kwargs):
        import customtkinter as ctk

        return ctk.CTkLabel(
            parent,
            text=text,
            font=("Segoe UI", size),
            text_color=color or self.text,
            **kwargs,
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
