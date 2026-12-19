# Kit web G360 (Lit)

Kit de 8 componentes web (Lit, ESM, sin dependencias nuevas — el consumidor ya
tiene `lit`). Cada componente es un custom element `<g360-*>` autocontenido que
consume **solo** tokens G360 (`var(--g360-*)`). No hay colores hex/rgb/nombrados
ni px mágicos fuera de `var()` salvo los valores permitidos (`0, 1px, 50%, 100%,
auto, calc()`).

## Componentes

| Tag | Componente | Props mínimas | Slots |
|-----|-----------|---------------|-------|
| `<g360-app-shell>` | AppShell | `brand`, `activeId`, `footerSignature`, `nav` (evento `nav-select`) | default |
| `<g360-page-header>` | PageHeader | `title`, `subtitle`, `actions[]`, `breadcrumb[]` (evento `header-action`) | `actions` |
| `<g360-kpi-card>` | KpiCard | `label`, `value`, `delta`, `trend`, `hint` | — |
| `<g360-data-table>` | DataTable | `columns[]`, `rows`, `filters[]`, `onExport`, `loading`, `emptyText` | `filters` |
| `<g360-form-set>` | FormSet | `fields[]`, `onSubmit`, `submitLabel` (evento `form-submit`) | `actions` |
| `<g360-modal>` | Modal | `open`, `title` (evento `modal-close`, cierra con Esc) | default |
| `<g360-toast>` | Toast | `message`, `kind`, `duration` (default token `durationToast`) | — |
| `<g360-states>` | States | `state` (`data|loading|empty|error`), `label`, `title`, `message`, `actionLabel`, `retryLabel` | default, `empty-action`, `error-action` |

`g360-kit.css.js` exporta `css` con utilidades `.g360-*` (card, btn, num,
muted, stack, row) listas para componer con `css` de Lit.

## Property binding (React / Solid / Svelte)

Los componentes se registran como custom elements. En React/Solid/Svelte las
props que son **objetos o arrays** (p.ej. `nav`, `actions`, `breadcrumb`,
`columns`, `rows`, `filters`, `fields`) deben pasarse como **propiedad JS**, no
como atributo HTML:

```jsx
// React — objeto/array por propiedad (no por atributo)
<g360-page-header title="Ventas" actions={[{id:'nuevo',label:'Nuevo'}]}>
```

Los atributos HTML solo aceptan strings/números/booleanos; pasar un objeto por
atributo lo convierte a `"[object Object]"`. Los eventos (`nav-select`,
`header-action`, `form-submit`, `modal-close`, `states-retry`, `states-action`)
se escuchan con `addEventListener` / `onXxx` según el stack.

## Hexágono de tokens

Todo el kit lee del hexágono de tokens G360 (solo `var(--g360-*)`):

- Superficie: `bg`, `surface`, `surface-1/2/3`, `surface-alt`, `overlay`
- Borde: `border`, `border-strong`, `divider`
- Texto: `text`, `text-muted`, `text-inverse`
- Acento: `accent`, `accent-hover`, `accent-active`, `on-accent`, `focus`
- Estado: `success`, `warning`, `error`, `info` y sus `*-soft`
- Interacción: `hover-overlay`, `pressed-overlay`, `disabled-bg`, `disabled-text`
- Tipografía: `font`, `font-mono`, `font-size-*`, `line-height-*`,
  `font-weight-*`
- Espacio: `space-*`, `space2xs`, `space2xl`, `space3xl`
- Radio: `radius`, `radius-sm`, `radius-lg`, `radius-full`
- Elevación: `shadow1/2/3`, `glass`, `blur`
- Movimiento: `duration-fast/base/slow`, `duration-toast`, `ease-*`
- Layout: `bp-*`, `control-height-*`, `z-dropdown/z-modal/z-toast`

## Uso

```js
import './g360-kit.css.js';
import './app-shell.js';
import './page-header.js';
// …

<g360-app-shell brand="G360" footer-signature="© G360 2026">
  <g360-page-header title="Panel" subtitle="Resumen ejecutivo"></g360-page-header>
</g360-app-shell>
```

El kit se copia al proyecto consumidor con `g360 ui init --project` (copia
versionada, sin symlinks, sin paquete npm nuevo). Véase `kit.json` para el
manifiesto de componentes.
