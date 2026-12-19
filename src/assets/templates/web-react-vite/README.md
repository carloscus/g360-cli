# Mi Proyecto G360 (React + Vite)

> Aplicación web G360 con React + Vite que consume los web components Lit del kit G360.

## Quick Start

```bash
npm ci
npm run dev
```

## Verificación

```bash
npm ci && npm run build
```

## Estructura

- `src/main.jsx` — entrada: registra los web components Lit del kit y monta React.
- `src/App.jsx` — shell + page header + KPI + tabla con datos demo.
- `src/ui/kit/*.js` — web components Lit del kit G360 (copiados, versión 1.0.0).
- `src/core/skill.json` — identidad de la plantilla (skill `react-web`).
- `src/styles/g360-tokens.css` — tokens G360 v2 (generados por `g360 tokens`).
- `src/styles/main.css` — solo `var(--g360-*)`, sin colores literales.

## Kit consumido

Los componentes Lit se importan como módulos JS (`<g360-app-shell>`, `<g360-page-header>`, `<g360-kpi-card>`, `<g360-data-table>`) y se usan como elementos personalizados desde JSX. Solo usan `var(--g360-*)`.

---

**Marca**: G360 · **Signature**: powered by G360
