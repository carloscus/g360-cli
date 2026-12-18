# Mi Proyecto G360 (React + Vite + Tauri v2)

> Aplicacion de escritorio G360 con React + Vite y Tauri v2, usando los tokens
> de diseno G360 v2 (`var(--g360-*)`) y el tema emitido por `src-tauri/src/theme.rs`.

## Quick Start

```bash
npm ci
npm run dev
```

## Verificacion

```bash
npm ci && npm run build
```

## Estructura

- `index.html` — entrada HTML de Vite.
- `src/main.jsx` — entrada React: monta `App` sobre el contenedor de Tauri.
- `src/App.jsx` — shell + encabezado + KPI + tabla con datos demo.
- `src/core/skill.json` — identidad de la plantilla (skill `react-web`).
- `src/styles/g360-tokens.css` — tokens G360 v2 (generados por `g360 tokens`).
- `src/styles/main.css` — solo `var(--g360-*)`, sin colores literales.
- `src-tauri/` — esqueleto minimo de Tauri v2 (`Cargo.toml`, `tauri.conf.json`, `build.rs`, `src/main.rs`).

## Marca

G360 · Signature: powered by G360
