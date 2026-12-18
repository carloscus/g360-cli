/**
 * @file deck-defaults.js
 * Valores por defecto embebidos del parser/render de `.deck.md`.
 * Se usan cuando el proyecto no provee skill.json, brand.json ni tokens.
 * Todo aca es determinista: sin Date, sin random, sin paths absolutos.
 */

export const DEFAULTS = {
  /** Tema de marca por defecto (whitelist de deck-brand). */
  theme: 'g360',
  /** Canvas por defecto para slides sin `Canvas:`. */
  canvas: 'paper',
  /** Layout por defecto cuando falta o es invalido. */
  layout: 'title-content',
  /** Titulo del documento cuando falta. */
  title: 'Diapositiva',
  /** Numero maximo de imagenes embebidas (total). */
  maxTotalImagesMB: 6,
  /** Tamano maximo por imagen (MB). */
  maxImageMB: 2,
  /** Umbral de densidad del cuerpo (palabras). */
  bodyDensityWords: 40,
  /** Umbral de densidad de tabla (filas). */
  tableDensityRows: 8,
  /** Firma de pie de pagina. */
  signature: 'G360',
};

/** Layouts validos v1. */
export const LAYOUTS = new Set([
  'title',
  'statement',
  'title-content',
  'section',
  'two-column',
  'composed',
]);

/** Blocks validos v1. */
export const BLOCKS = new Set([
  'card-grid',
  'process',
  'stat-row',
  'table',
  'comparison',
  'icon-list',
  'timeline',
  'freeform',
]);

/** Claves de slide reconocidas (canonicas, lower-case). Incluye left/right
 *  (two-column) aunque solo sean significativas en ese layout. */
export const SLIDE_KEYS = new Set([
  'layout', 'canvas', 'title', 'subtitle', 'statement', 'body', 'brief',
  'notes', 'block', 'image', 'left', 'right',
]);

/** Claves de frontmatter reconocidas (sin warning si desconocidas). */
export const FRONTMATTER_KEYS = new Set([
  'deck', 'title', 'subtitle', 'date', 'author', 'theme', 'brand',
  'audience', 'register', 'structure', 'motif',
]);
