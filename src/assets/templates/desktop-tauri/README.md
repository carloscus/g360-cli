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

## Higiene de datos

Los datos de la app viven bajo `%APPDATA%\G360\<app>` (config, roaming) y
`%LOCALAPPDATA%\G360\<app>\{state,cache,logs,tmp,data}` (local). El script
`scripts/g360-hygiene.mjs` (ESM, Node >=18) expone `getDirs(app)`,
`ensureDirs(app)` y `sweep(app, {now, limits})` (TTL: cache 30d, logs 7d, tmp
24h; topes: cache 200MB, logs 20MB; nunca toca config/state/data).

- **Tauri/Rust (runtime desktop):** mapear los dirs con `app.path()` o el crate
  `directories` a `%APPDATA%\G360\<app>` (config) y
  `%LOCALAPPDATA%\G360\<app>\{state,cache,logs,tmp,data}`. Correr `sweep` al
  inicio de la app (en `setup`/`main`) y nunca tocar el rol `data`.
- **Electron:** en el proceso main, usar `app.getPath('appData')`/`app.getPath('userData')`
  o `env-paths` para derivar las mismas raices; correr `sweep` en
  `app.whenReady()`; nunca tocar `data`.
- **Lado Node/dev:** `npm run hygiene` (también se ejecuta en `predev` y
  `prebuild`).
