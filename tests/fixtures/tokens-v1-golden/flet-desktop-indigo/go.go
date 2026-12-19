// Package theme contiene los design tokens de G360.
//
// Generado por `g360 tokens` â€” no editar a mano.
// Skill: flet-desktop-indigo | acento: indigo
package theme

// Tokens del tema oscuro (default).
const (
    Bg = "#0b1220"
    Surface = "#1a2332"
    SurfaceAlt = "#1c2941"
    Overlay = "rgba(11, 18, 32, 0.90)"
    Border = "rgba(255, 255, 255, 0.10)"
    BorderStrong = "rgba(255, 255, 255, 0.18)"
    Text = "#f0f4f8"
    TextMuted = "#94a3b8"
    TextInverse = "#0b1220"
    Accent = "#818cf8"
    AccentStrong = "#4f46e5"
    AccentBright = "#a5b4fc"
    AccentSoft = "rgba(129, 140, 248, 0.12)"
    AccentHover = "#a5b4fc"
    OnAccent = "#0b1220"
    Success = "#22c55e"
    Warning = "#f59e0b"
    Error = "#ef4444"
    Info = "#3b82f6"
    Glass = "rgba(21, 30, 46, 0.75)"
    Blur = "12px"
    Radius = "12px"
    RadiusSm = "8px"
    Font = "system-ui, -apple-system, 'Segoe UI', sans-serif"
    FontMono = "'JetBrains Mono', 'Consolas', monospace"
    FontSize = "14px"
    SpaceXs = "4px"
    SpaceSm = "8px"
    SpaceMd = "16px"
    SpaceLg = "24px"
    SpaceXl = "32px"
)

// Tokens del tema claro.
const (
        Bg = "#ffffff"
        Surface = "#f8fafc"
        SurfaceAlt = "#eef2f7"
        Overlay = "rgba(255, 255, 255, 0.92)"
        Border = "rgba(0, 0, 0, 0.10)"
        BorderStrong = "rgba(0, 0, 0, 0.18)"
        Text = "#1e293b"
        TextMuted = "#64748b"
        TextInverse = "#ffffff"
        Accent = "#4338ca"
        AccentStrong = "#4338ca"
        AccentBright = "#818cf8"
        AccentSoft = "rgba(129, 140, 248, 0.12)"
        AccentHover = "#4338ca"
        OnAccent = "#ffffff"
        Success = "#15803d"
        Warning = "#b45309"
        Error = "#dc2626"
        Info = "#0369a1"
        Glass = "rgba(255, 255, 255, 0.75)"
        Blur = "16px"
        Radius = "16px"
        RadiusSm = "8px"
        Font = "system-ui, -apple-system, 'Segoe UI', sans-serif"
        FontMono = "'JetBrains Mono', 'Consolas', monospace"
        FontSize = "14px"
        SpaceXs = "4px"
        SpaceSm = "8px"
        SpaceMd = "16px"
        SpaceLg = "24px"
        SpaceXl = "32px"
)

// Paleta categorica para series de datos (tema oscuro).
const (
    Chart1 = "#06b6d4"
    Chart2 = "#8b5cf6"
    Chart3 = "#0ea5e9"
    Chart4 = "#6366f1"
    Chart5 = "#ec4899"
    Chart6 = "#f59e0b"
    Chart7 = "#ef4444"
    Chart8 = "#f97316"
)

// Paleta categorica para series de datos (tema claro).
const (
        Chart1 = "#0891b2"
        Chart2 = "#7c3aed"
        Chart3 = "#0284c7"
        Chart4 = "#4f46e5"
        Chart5 = "#db2777"
        Chart6 = "#b45309"
        Chart7 = "#dc2626"
        Chart8 = "#ea580c"
)

// Dark devuelve el mapa de tokens del tema oscuro.
func Dark() map[string]string {
	return map[string]string{
	"bg": "#0b1220",
	"surface": "#1a2332",
	"surfaceAlt": "#1c2941",
	"overlay": "rgba(11, 18, 32, 0.90)",
	"border": "rgba(255, 255, 255, 0.10)",
	"borderStrong": "rgba(255, 255, 255, 0.18)",
	"text": "#f0f4f8",
	"textMuted": "#94a3b8",
	"textInverse": "#0b1220",
	"accent": "#818cf8",
	"accentStrong": "#4f46e5",
	"accentBright": "#a5b4fc",
	"accentSoft": "rgba(129, 140, 248, 0.12)",
	"accentHover": "#a5b4fc",
	"onAccent": "#0b1220",
	"success": "#22c55e",
	"warning": "#f59e0b",
	"error": "#ef4444",
	"info": "#3b82f6",
	"glass": "rgba(21, 30, 46, 0.75)",
	"blur": "12px",
	"radius": "12px",
	"radiusSm": "8px",
	"font": "system-ui, -apple-system, 'Segoe UI', sans-serif",
	"fontMono": "'JetBrains Mono', 'Consolas', monospace",
	"fontSize": "14px",
	"spaceXs": "4px",
	"spaceSm": "8px",
	"spaceMd": "16px",
	"spaceLg": "24px",
	"spaceXl": "32px",
	"chart1": "#06b6d4",
	"chart2": "#8b5cf6",
	"chart3": "#0ea5e9",
	"chart4": "#6366f1",
	"chart5": "#ec4899",
	"chart6": "#f59e0b",
	"chart7": "#ef4444",
	"chart8": "#f97316",
	}
}

// Light devuelve el mapa de tokens del tema claro.
func Light() map[string]string {
	return map[string]string{
	"bg": "#ffffff",
	"surface": "#f8fafc",
	"surfaceAlt": "#eef2f7",
	"overlay": "rgba(255, 255, 255, 0.92)",
	"border": "rgba(0, 0, 0, 0.10)",
	"borderStrong": "rgba(0, 0, 0, 0.18)",
	"text": "#1e293b",
	"textMuted": "#64748b",
	"textInverse": "#ffffff",
	"accent": "#4338ca",
	"accentStrong": "#4338ca",
	"accentBright": "#818cf8",
	"accentSoft": "rgba(129, 140, 248, 0.12)",
	"accentHover": "#4338ca",
	"onAccent": "#ffffff",
	"success": "#15803d",
	"warning": "#b45309",
	"error": "#dc2626",
	"info": "#0369a1",
	"glass": "rgba(255, 255, 255, 0.75)",
	"blur": "16px",
	"radius": "16px",
	"radiusSm": "8px",
	"font": "system-ui, -apple-system, 'Segoe UI', sans-serif",
	"fontMono": "'JetBrains Mono', 'Consolas', monospace",
	"fontSize": "14px",
	"spaceXs": "4px",
	"spaceSm": "8px",
	"spaceMd": "16px",
	"spaceLg": "24px",
	"spaceXl": "32px",
	"chart1": "#0891b2",
	"chart2": "#7c3aed",
	"chart3": "#0284c7",
	"chart4": "#4f46e5",
	"chart5": "#db2777",
	"chart6": "#b45309",
	"chart7": "#dc2626",
	"chart8": "#ea580c",
	}
}
