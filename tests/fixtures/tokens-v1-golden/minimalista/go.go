// Package theme contiene los design tokens de G360.
//
// Generado por `g360 tokens` â€” no editar a mano.
// Skill: minimalista | acento: blue
package theme

// Tokens del tema oscuro (default).
const (
    Bg = "#0b1220"
    Surface = "#151e2e"
    SurfaceAlt = "#1c2941"
    Overlay = "rgba(11, 18, 32, 0.90)"
    Border = "rgba(255, 255, 255, 0.10)"
    BorderStrong = "rgba(255, 255, 255, 0.18)"
    Text = "#f0f4f8"
    TextMuted = "#94a3b8"
    TextInverse = "#0b1220"
    Accent = "#2563eb"
    AccentStrong = "#1d4ed8"
    AccentBright = "#60a5fa"
    AccentSoft = "rgba(37, 99, 235, 0.12)"
    AccentHover = "#60a5fa"
    OnAccent = "#ffffff"
    Success = "#22c55e"
    Warning = "#f59e0b"
    Error = "#ef4444"
    Info = "#3b82f6"
    Glass = "rgba(21, 30, 46, 0.75)"
    Blur = "0px"
    Radius = "8px"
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
        Surface = "#f5f5f5"
        SurfaceAlt = "#eef2f7"
        Overlay = "rgba(255, 255, 255, 0.92)"
        Border = "rgba(0, 0, 0, 0.10)"
        BorderStrong = "rgba(0, 0, 0, 0.18)"
        Text = "#1f2937"
        TextMuted = "#6b7280"
        TextInverse = "#ffffff"
        Accent = "#2563eb"
        AccentStrong = "#2563eb"
        AccentBright = "#2563eb"
        AccentSoft = "rgba(37, 99, 235, 0.12)"
        AccentHover = "#2563eb"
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
	"surface": "#151e2e",
	"surfaceAlt": "#1c2941",
	"overlay": "rgba(11, 18, 32, 0.90)",
	"border": "rgba(255, 255, 255, 0.10)",
	"borderStrong": "rgba(255, 255, 255, 0.18)",
	"text": "#f0f4f8",
	"textMuted": "#94a3b8",
	"textInverse": "#0b1220",
	"accent": "#2563eb",
	"accentStrong": "#1d4ed8",
	"accentBright": "#60a5fa",
	"accentSoft": "rgba(37, 99, 235, 0.12)",
	"accentHover": "#60a5fa",
	"onAccent": "#ffffff",
	"success": "#22c55e",
	"warning": "#f59e0b",
	"error": "#ef4444",
	"info": "#3b82f6",
	"glass": "rgba(21, 30, 46, 0.75)",
	"blur": "0px",
	"radius": "8px",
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
	"surface": "#f5f5f5",
	"surfaceAlt": "#eef2f7",
	"overlay": "rgba(255, 255, 255, 0.92)",
	"border": "rgba(0, 0, 0, 0.10)",
	"borderStrong": "rgba(0, 0, 0, 0.18)",
	"text": "#1f2937",
	"textMuted": "#6b7280",
	"textInverse": "#ffffff",
	"accent": "#2563eb",
	"accentStrong": "#2563eb",
	"accentBright": "#2563eb",
	"accentSoft": "rgba(37, 99, 235, 0.12)",
	"accentHover": "#2563eb",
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
