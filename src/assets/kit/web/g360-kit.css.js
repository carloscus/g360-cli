/**
 * @file g360-kit.css.js
 * @description Estilos compartidos del kit web G360. Solo usa var(--g360-*) +
 * valores permitidos (0, 1px, 50%, 100%, auto, calc). Ningún color literal.
 * Importar como `import { css as kitCss } from './g360-kit.css.js'` y
 * componer con `css` de lit dentro de cada componente.
 */

export const css = {
  // Variables base del kit (nombres de token, sin valores).
  root: `
    :host {
      display: block;
      box-sizing: border-box;
      font-family: var(--g360-font);
      color: var(--g360-text);
      font-size: var(--g360-font-size-md);
      line-height: var(--g360-line-height-normal);
    }
  `,

  // Utilidades comunes aplicables a cualquier componente del kit.
  util: `
    .g360-card {
      background: var(--g360-surface);
      border: 1px solid var(--g360-border);
      border-radius: var(--g360-radius);
      padding: var(--g360-space-md);
    }
    .g360-btn {
      background: var(--g360-accent);
      color: var(--g360-on-accent);
      border: none;
      border-radius: var(--g360-radius-sm);
      padding: var(--g360-space-xs) var(--g360-space-sm);
      font-size: var(--g360-font-size-sm);
      font-weight: var(--g360-font-weight-medium);
      cursor: pointer;
      transition: background var(--g360-duration-base) var(--g360-ease-standard);
    }
    .g360-btn:hover { background: var(--g360-accent-hover); }
    .g360-btn:focus-visible {
      outline: 2px solid var(--g360-focus);
      outline-offset: 2px;
    }
    .g360-btn:disabled {
      background: var(--g360-disabled-bg);
      color: var(--g360-disabled-text);
      cursor: not-allowed;
    }
    .g360-num { font-family: var(--g360-font-mono); font-variant-numeric: tabular-nums; }
    .g360-muted { color: var(--g360-text-muted); font-size: var(--g360-font-size-xs); }
    .g360-stack { display: flex; flex-direction: column; gap: var(--g360-space-xs); }
    .g360-row { display: flex; align-items: center; gap: var(--g360-space-sm); }
    .g360-space-sm { margin: var(--g360-space-sm); }
  `,
};
