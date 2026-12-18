//! schema: 2.0
//! inputs-hash: a594727000c3

//! Design tokens de G360.
//!
//! Generado por `g360 tokens` â€” no editar a mano.
//! Skill: react-web | acento: emerald

/// Tokens del tema oscuro (default).
pub mod dark {
    pub const bg: &str = "#0b1220";
    pub const surface: &str = "#1a2332";
    pub const surface_Alt: &str = "#1c2941";
    pub const overlay: &str = "rgba(11, 18, 32, 0.90)";
    pub const border: &str = "rgba(255, 255, 255, 0.10)";
    pub const border_Strong: &str = "rgba(255, 255, 255, 0.18)";
    pub const text: &str = "#f0f4f8";
    pub const text_Muted: &str = "#94a3b8";
    pub const text_Inverse: &str = "#0b1220";
    pub const accent: &str = "#00d084";
    pub const accent_Strong: &str = "#047857";
    pub const accent_Bright: &str = "#34d399";
    pub const accent_Soft: &str = "rgba(0, 208, 132, 0.12)";
    pub const accent_Hover: &str = "#34d399";
    pub const accent_Active: &str = "#ffffff";
    pub const on_Accent: &str = "#06281c";
    pub const focus: &str = "#047857";
    pub const success: &str = "#22c55e";
    pub const warning: &str = "#f59e0b";
    pub const error: &str = "#ef4444";
    pub const info: &str = "#3b82f6";
    pub const success_Soft: &str = "rgba(34, 197, 94, 0.12)";
    pub const warning_Soft: &str = "rgba(245, 158, 11, 0.12)";
    pub const error_Soft: &str = "rgba(239, 68, 68, 0.12)";
    pub const info_Soft: &str = "rgba(59, 130, 246, 0.12)";
    pub const glass: &str = "rgba(21, 30, 46, 0.75)";
    pub const blur: &str = "12px";
    pub const radius: &str = "12px";
    pub const radius_Sm: &str = "8px";
    pub const radius_Lg: &str = "20px";
    pub const radius_Full: &str = "999px";
    pub const font: &str = "system-ui, -apple-system, 'Segoe UI', sans-serif";
    pub const font_Mono: &str = "'JetBrains Mono', 'Consolas', monospace";
    pub const font_Size: &str = "14px";
    pub const font_Size_Xs: &str = "12px";
    pub const font_Size_Sm: &str = "13px";
    pub const font_Size_Md: &str = "14px";
    pub const font_Size_Lg: &str = "16px";
    pub const font_Size_Xl: &str = "20px";
    pub const font_Size2xl: &str = "28px";
    pub const line_Height_Tight: &str = "1.25";
    pub const line_Height_Normal: &str = "1.5";
    pub const font_Weight_Medium: &str = "500";
    pub const font_Weight_Semibold: &str = "600";
    pub const space_Xs: &str = "4px";
    pub const space_Sm: &str = "8px";
    pub const space_Md: &str = "16px";
    pub const space_Lg: &str = "24px";
    pub const space_Xl: &str = "32px";
    pub const space2xs: &str = "2px";
    pub const space2xl: &str = "48px";
    pub const space3xl: &str = "64px";
    pub const hover_Overlay: &str = "rgba(255, 255, 255, 0.08)";
    pub const pressed_Overlay: &str = "rgba(255, 255, 255, 0.12)";
    pub const disabled_Bg: &str = "rgba(255, 255, 255, 0.05)";
    pub const disabled_Text: &str = "rgba(255, 255, 255, 0.40)";
    pub const shadow1: &str = "0 1px 2px rgba(0, 0, 0, 0.10)";
    pub const shadow2: &str = "0 4px 6px rgba(0, 0, 0, 0.10)";
    pub const shadow3: &str = "0 10px 15px rgba(0, 0, 0, 0.10)";
    pub const duration_Fast: &str = "120ms";
    pub const duration_Base: &str = "200ms";
    pub const duration_Slow: &str = "320ms";
    pub const duration_Toast: &str = "4000ms";
    pub const ease_Standard: &str = "cubic-bezier(0.4, 0, 0.2, 1)";
    pub const ease_Emphasized: &str = "cubic-bezier(0.4, 0, 1, 1)";
    pub const bp_Sm: u32 = 640;
    pub const bp_Md: u32 = 768;
    pub const bp_Lg: u32 = 1024;
    pub const bp_Xl: u32 = 1280;
    pub const bp2xl: u32 = 1536;
    pub const control_Height_Sm: u32 = 32;
    pub const control_Height_Md: u32 = 40;
    pub const control_Height_Lg: u32 = 48;
    pub const z_Dropdown: u32 = 40;
    pub const z_Modal: u32 = 50;
    pub const z_Toast: u32 = 60;
    pub const surface_Inset: &str = "#1c2941";
    pub const divider: &str = "rgba(255, 255, 255, 0.10)";
}

/// Tokens del tema claro.
pub mod light {
    pub const bg: &str = "#ffffff";
    pub const surface: &str = "#f8fafc";
    pub const surface_Alt: &str = "#eef2f7";
    pub const overlay: &str = "rgba(255, 255, 255, 0.92)";
    pub const border: &str = "rgba(0, 0, 0, 0.10)";
    pub const border_Strong: &str = "rgba(0, 0, 0, 0.18)";
    pub const text: &str = "#1e293b";
    pub const text_Muted: &str = "#64748b";
    pub const text_Inverse: &str = "#ffffff";
    pub const accent: &str = "#047857";
    pub const accent_Strong: &str = "#047857";
    pub const accent_Bright: &str = "#00d084";
    pub const accent_Soft: &str = "rgba(0, 208, 132, 0.12)";
    pub const accent_Hover: &str = "#047857";
    pub const accent_Active: &str = "#047857";
    pub const on_Accent: &str = "#ffffff";
    pub const focus: &str = "#047857";
    pub const success: &str = "#15803d";
    pub const warning: &str = "#b45309";
    pub const error: &str = "#dc2626";
    pub const info: &str = "#0369a1";
    pub const success_Soft: &str = "rgba(34, 197, 94, 0.10)";
    pub const warning_Soft: &str = "rgba(245, 158, 11, 0.10)";
    pub const error_Soft: &str = "rgba(239, 68, 68, 0.10)";
    pub const info_Soft: &str = "rgba(59, 130, 246, 0.10)";
    pub const glass: &str = "rgba(255, 255, 255, 0.75)";
    pub const blur: &str = "16px";
    pub const radius: &str = "16px";
    pub const radius_Sm: &str = "8px";
    pub const radius_Lg: &str = "20px";
    pub const radius_Full: &str = "999px";
    pub const font: &str = "system-ui, -apple-system, 'Segoe UI', sans-serif";
    pub const font_Mono: &str = "'JetBrains Mono', 'Consolas', monospace";
    pub const font_Size: &str = "14px";
    pub const font_Size_Xs: &str = "12px";
    pub const font_Size_Sm: &str = "13px";
    pub const font_Size_Md: &str = "14px";
    pub const font_Size_Lg: &str = "16px";
    pub const font_Size_Xl: &str = "20px";
    pub const font_Size2xl: &str = "28px";
    pub const line_Height_Tight: &str = "1.25";
    pub const line_Height_Normal: &str = "1.5";
    pub const font_Weight_Medium: &str = "500";
    pub const font_Weight_Semibold: &str = "600";
    pub const space_Xs: &str = "4px";
    pub const space_Sm: &str = "8px";
    pub const space_Md: &str = "16px";
    pub const space_Lg: &str = "24px";
    pub const space_Xl: &str = "32px";
    pub const space2xs: &str = "2px";
    pub const space2xl: &str = "48px";
    pub const space3xl: &str = "64px";
    pub const hover_Overlay: &str = "rgba(0, 0, 0, 0.08)";
    pub const pressed_Overlay: &str = "rgba(0, 0, 0, 0.12)";
    pub const disabled_Bg: &str = "rgba(0, 0, 0, 0.05)";
    pub const disabled_Text: &str = "rgba(0, 0, 0, 0.40)";
    pub const shadow1: &str = "0 1px 2px rgba(0, 0, 0, 0.10)";
    pub const shadow2: &str = "0 4px 6px rgba(0, 0, 0, 0.10)";
    pub const shadow3: &str = "0 10px 15px rgba(0, 0, 0, 0.10)";
    pub const duration_Fast: &str = "120ms";
    pub const duration_Base: &str = "200ms";
    pub const duration_Slow: &str = "320ms";
    pub const duration_Toast: &str = "4000ms";
    pub const ease_Standard: &str = "cubic-bezier(0.4, 0, 0.2, 1)";
    pub const ease_Emphasized: &str = "cubic-bezier(0.4, 0, 1, 1)";
    pub const bp_Sm: u32 = 640;
    pub const bp_Md: u32 = 768;
    pub const bp_Lg: u32 = 1024;
    pub const bp_Xl: u32 = 1280;
    pub const bp2xl: u32 = 1536;
    pub const control_Height_Sm: u32 = 32;
    pub const control_Height_Md: u32 = 40;
    pub const control_Height_Lg: u32 = 48;
    pub const z_Dropdown: u32 = 40;
    pub const z_Modal: u32 = 50;
    pub const z_Toast: u32 = 60;
    pub const surface_Inset: &str = "#eef2f7";
    pub const divider: &str = "rgba(0, 0, 0, 0.10)";
}

/// Paleta categorica para series de datos (tema oscuro).
pub mod chart_dark {
    pub const CHART_1: &str = "#06b6d4";
    pub const CHART_2: &str = "#8b5cf6";
    pub const CHART_3: &str = "#0ea5e9";
    pub const CHART_4: &str = "#6366f1";
    pub const CHART_5: &str = "#ec4899";
    pub const CHART_6: &str = "#f59e0b";
    pub const CHART_7: &str = "#ef4444";
    pub const CHART_8: &str = "#f97316";
}

/// Paleta categorica para series de datos (tema claro).
pub mod chart_light {
    pub const CHART_1: &str = "#0891b2";
    pub const CHART_2: &str = "#7c3aed";
    pub const CHART_3: &str = "#0284c7";
    pub const CHART_4: &str = "#4f46e5";
    pub const CHART_5: &str = "#db2777";
    pub const CHART_6: &str = "#b45309";
    pub const CHART_7: &str = "#dc2626";
    pub const CHART_8: &str = "#ea580c";
}

/// Tokens del tema oscuro como pares (nombre, valor).
pub const DARK: &[(&str, &str)] = &[
    ("bg", bg),
    ("surface", surface),
    ("surfaceAlt", surface_Alt),
    ("overlay", overlay),
    ("border", border),
    ("borderStrong", border_Strong),
    ("text", text),
    ("textMuted", text_Muted),
    ("textInverse", text_Inverse),
    ("accent", accent),
    ("accentStrong", accent_Strong),
    ("accentBright", accent_Bright),
    ("accentSoft", accent_Soft),
    ("accentHover", accent_Hover),
    ("accentActive", accent_Active),
    ("onAccent", on_Accent),
    ("focus", focus),
    ("success", success),
    ("warning", warning),
    ("error", error),
    ("info", info),
    ("successSoft", success_Soft),
    ("warningSoft", warning_Soft),
    ("errorSoft", error_Soft),
    ("infoSoft", info_Soft),
    ("glass", glass),
    ("blur", blur),
    ("radius", radius),
    ("radiusSm", radius_Sm),
    ("radiusLg", radius_Lg),
    ("radiusFull", radius_Full),
    ("font", font),
    ("fontMono", font_Mono),
    ("fontSize", font_Size),
    ("fontSizeXs", font_Size_Xs),
    ("fontSizeSm", font_Size_Sm),
    ("fontSizeMd", font_Size_Md),
    ("fontSizeLg", font_Size_Lg),
    ("fontSizeXl", font_Size_Xl),
    ("fontSize2xl", font_Size2xl),
    ("lineHeightTight", line_Height_Tight),
    ("lineHeightNormal", line_Height_Normal),
    ("fontWeightMedium", font_Weight_Medium),
    ("fontWeightSemibold", font_Weight_Semibold),
    ("spaceXs", space_Xs),
    ("spaceSm", space_Sm),
    ("spaceMd", space_Md),
    ("spaceLg", space_Lg),
    ("spaceXl", space_Xl),
    ("space2xs", space2xs),
    ("space2xl", space2xl),
    ("space3xl", space3xl),
    ("hoverOverlay", hover_Overlay),
    ("pressedOverlay", pressed_Overlay),
    ("disabledBg", disabled_Bg),
    ("disabledText", disabled_Text),
    ("shadow1", shadow1),
    ("shadow2", shadow2),
    ("shadow3", shadow3),
    ("durationFast", duration_Fast),
    ("durationBase", duration_Base),
    ("durationSlow", duration_Slow),
    ("durationToast", duration_Toast),
    ("easeStandard", ease_Standard),
    ("easeEmphasized", ease_Emphasized),
    ("surfaceInset", surface_Inset),
    ("divider", divider),
    ("chart1", CHART_1),
    ("chart2", CHART_2),
    ("chart3", CHART_3),
    ("chart4", CHART_4),
    ("chart5", CHART_5),
    ("chart6", CHART_6),
    ("chart7", CHART_7),
    ("chart8", CHART_8),
];

/// Tokens del tema claro como pares (nombre, valor).
pub const LIGHT: &[(&str, &str)] = &[
    ("bg", bg),
    ("surface", surface),
    ("surfaceAlt", surface_Alt),
    ("overlay", overlay),
    ("border", border),
    ("borderStrong", border_Strong),
    ("text", text),
    ("textMuted", text_Muted),
    ("textInverse", text_Inverse),
    ("accent", accent),
    ("accentStrong", accent_Strong),
    ("accentBright", accent_Bright),
    ("accentSoft", accent_Soft),
    ("accentHover", accent_Hover),
    ("accentActive", accent_Active),
    ("onAccent", on_Accent),
    ("focus", focus),
    ("success", success),
    ("warning", warning),
    ("error", error),
    ("info", info),
    ("successSoft", success_Soft),
    ("warningSoft", warning_Soft),
    ("errorSoft", error_Soft),
    ("infoSoft", info_Soft),
    ("glass", glass),
    ("blur", blur),
    ("radius", radius),
    ("radiusSm", radius_Sm),
    ("radiusLg", radius_Lg),
    ("radiusFull", radius_Full),
    ("font", font),
    ("fontMono", font_Mono),
    ("fontSize", font_Size),
    ("fontSizeXs", font_Size_Xs),
    ("fontSizeSm", font_Size_Sm),
    ("fontSizeMd", font_Size_Md),
    ("fontSizeLg", font_Size_Lg),
    ("fontSizeXl", font_Size_Xl),
    ("fontSize2xl", font_Size2xl),
    ("lineHeightTight", line_Height_Tight),
    ("lineHeightNormal", line_Height_Normal),
    ("fontWeightMedium", font_Weight_Medium),
    ("fontWeightSemibold", font_Weight_Semibold),
    ("spaceXs", space_Xs),
    ("spaceSm", space_Sm),
    ("spaceMd", space_Md),
    ("spaceLg", space_Lg),
    ("spaceXl", space_Xl),
    ("space2xs", space2xs),
    ("space2xl", space2xl),
    ("space3xl", space3xl),
    ("hoverOverlay", hover_Overlay),
    ("pressedOverlay", pressed_Overlay),
    ("disabledBg", disabled_Bg),
    ("disabledText", disabled_Text),
    ("shadow1", shadow1),
    ("shadow2", shadow2),
    ("shadow3", shadow3),
    ("durationFast", duration_Fast),
    ("durationBase", duration_Base),
    ("durationSlow", duration_Slow),
    ("durationToast", duration_Toast),
    ("easeStandard", ease_Standard),
    ("easeEmphasized", ease_Emphasized),
    ("surfaceInset", surface_Inset),
    ("divider", divider),
    ("chart1", CHART_1),
    ("chart2", CHART_2),
    ("chart3", CHART_3),
    ("chart4", CHART_4),
    ("chart5", CHART_5),
    ("chart6", CHART_6),
    ("chart7", CHART_7),
    ("chart8", CHART_8),
];
