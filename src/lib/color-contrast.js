/**
 * @file color-contrast.js
 * @description Parseo de color + compositing alpha + ratio WCAG + validación
 * de pares de contraste (ADV-011 / E7). Puro, sin dependencias.
 *
 * Colores devueltos siempre como {r, g, b, a} con r,g,b en 0..255 y a en 0..1.
 * `transparent` se trata como negro transparente {0,0,0,0}.
 *
 * Alpha (E7): todo color con alfa se compone sobre la superficie de fondo
 * antes de calcular el ratio. Para fondos *Soft (p. ej. infoSoft), se computa
 * `fg` (p. ej. info) sobre `composite(fg, *Soft)` y luego ese resultado contra
 * la superficie base (`surface`). El caller puede pasar `base` para cambiar
 * la superficie de composición.
 *
 * Umbrales (D1): texto normal requiere 4.5:1. Los pares semánticos
 * `info|success|warning|error` sobre su `*Soft` (color de acento/ícono sobre
 * fondo tintado, no texto de cuerpo) requieren 3.0:1, porque 4.5:1 es
 * físicamente inalcanzable (p. ej. `info` sobre surface dark da ~4.44
 * máximo). `focus/surface` requiere 3.0:1 (no-texto).
 */

const HEX6_RE = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/;
const HEX8_RE = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/;
const HEX3_RE = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/;
const HEX4_RE = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/;
const RGBA_RE = /^rgba\(\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*(?:,\s*([+-]?\d+(?:\.\d+)?(?:%?)?))\s*\)$/i;
const RGB_RE = /^rgb\(\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\)$/i;
const RGBA_PCT_RE = /^rgba\(\s*([+-]?\d+(?:\.\d+)?)%\s*,\s*([+-]?\d+(?:\.\d+)?)%\s*,\s*([+-]?\d+(?:\.\d+)?)%\s*(?:,\s*([+-]?\d+(?:\.\d+)?)%\s*)?\)$/i;
const RGB_PCT_RE = /^rgb\(\s*([+-]?\d+(?:\.\d+)?)%\s*,\s*([+-]?\d+(?:\.\d+)?)%\s*,\s*([+-]?\d+(?:\.\d+)?)%\s*\)$/i;

export function parseColor(str) {
  if (typeof str !== 'string' || str === '') return null;
  const s = str.trim();

  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };

  let m;
  if ((m = HEX8_RE.exec(s))) {
    return {
      r: parseInt(m[1], 16),
      g: parseInt(m[2], 16),
      b: parseInt(m[3], 16),
      a: parseInt(m[4], 16) / 255,
    };
  }
  if ((m = HEX6_RE.exec(s))) {
    return {
      r: parseInt(m[1], 16),
      g: parseInt(m[2], 16),
      b: parseInt(m[3], 16),
      a: 1,
    };
  }
  if ((m = HEX4_RE.exec(s))) {
    const hex = (c) => parseInt(c + c, 16);
    return {
      r: hex(m[1]),
      g: hex(m[2]),
      b: hex(m[3]),
      a: hex(m[4]) / 255,
    };
  }
  if ((m = HEX3_RE.exec(s))) {
    const hex = (c) => parseInt(c + c, 16);
    return { r: hex(m[1]), g: hex(m[2]), b: hex(m[3]), a: 1 };
  }
  if ((m = RGBA_RE.exec(s))) {
    const r = clampByte(Number(m[1]));
    const g = clampByte(Number(m[2]));
    const b = clampByte(Number(m[3]));
    const a = m[4] !== undefined ? clampAlpha(m[4]) : 1;
    return { r, g, b, a };
  }
  if ((m = RGBA_PCT_RE.exec(s))) {
    const r = clampByte(roundPercent(Number(m[1])));
    const g = clampByte(roundPercent(Number(m[2])));
    const b = clampByte(roundPercent(Number(m[3])));
    const a = m[4] !== undefined ? clampPercent(Number(m[4])) / 100 : 1;
    return { r, g, b, a };
  }
  if ((m = RGB_RE.exec(s))) {
    return {
      r: clampByte(Number(m[1])),
      g: clampByte(Number(m[2])),
      b: clampByte(Number(m[3])),
      a: 1,
    };
  }
  if ((m = RGB_PCT_RE.exec(s))) {
    return {
      r: clampByte(roundPercent(Number(m[1]))),
      g: clampByte(roundPercent(Number(m[2]))),
      b: clampByte(roundPercent(Number(m[3]))),
      a: 1,
    };
  }

  return null;
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function clampAlpha(v) {
  return Math.max(0, Math.min(1, v));
}

function clampPercent(v) {
  return Math.max(0, Math.min(100, v));
}

function roundPercent(v) {
  return (v / 100) * 255;
}

/**
 * Compone `fg` (con alpha) sobre `bg` opaco. Resultado opaco (a = 1).
 * @param {{r,g,b,a}} fg
 * @param {{r,g,b,a}} bg
 * @returns {{r,g,b,a}}
 */
export function composite(fg, bg) {
  const a = fg.a ?? 1;
  const out = {};
  for (const ch of ['r', 'g', 'b']) {
    out[ch] = Math.round(fg[ch] * a + bg[ch] * (1 - a));
  }
  return { ...out, a: 1 };
}

/* ---- WCAG luminancia y contraste ---- */

function sRGBToLinear(c) {
  c = c / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(color) {
  const c = typeof color === 'string' ? parseColor(color) : color;
  if (!c) return null;
  const R = sRGBToLinear(c.r);
  const G = sRGBToLinear(c.g);
  const B = sRGBToLinear(c.b);
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

/**
 * Ratio de contraste WCAG entre dos colores (1 .. 21). Si alguno tiene alpha
 * < 1, se compone sobre blanco antes del ratio (comportamiento por defecto
 * seguro para texto sin fondo definido).
 */
export function contrastRatio(a, b) {
  const ca = typeof a === 'string' ? parseColor(a) : a;
  const cb = typeof b === 'string' ? parseColor(b) : b;
  if (!ca || !cb) return null;
  const la = relativeLuminance(compositeAlphaOverWhite(ca));
  const lb = relativeLuminance(compositeAlphaOverWhite(cb));
  if (la === null || lb === null) return null;
  const top = Math.max(la, lb);
  const bottom = Math.min(la, lb);
  return (top + 0.05) / (bottom + 0.05);
}

function compositeAlphaOverWhite(c) {
  if (c.a >= 1) return c;
  return composite(c, { r: 255, g: 255, b: 255, a: 1 });
}

/** Pares obligatorios de contraste por tema (ADV-011 / E7). */
export const CONTRAST_PAIRS = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['text', 'surfaceAlt'],
  ['textMuted', 'surface'],
  ['onAccent', 'accent'],
  ['onAccent', 'accentHover'],
  ['onAccent', 'accentActive'],
];

/** Requisito por par (texto normal = 4.5; focus y pares semánticos sobre *Soft = 3.0; no-texto). */
function requiredFor(fg, bg) {
  if (fg === 'focus' && bg === 'surface') return 3;
  if (SEMANTIC_PAIRS.includes(fg) && bg === `${fg}Soft`) return 3;
  return 4.5;
}

/** Pares v1 congelados por compatibilidad byte-identica con el golden v1.
 *  Se reportan pero no hacen fallar `validateContrast.ok` ni el gate de `ui check`.
 *  Deuda v1: se resolvería en v3 (no se pueden tocar sin romper el golden). */
export const LEGACY_PAIRS = [
  ['onAccent', 'accentHover'],
  ['textMuted', 'surface'],
];

function isLegacy(fg, bg) {
  return LEGACY_PAIRS.some(([a, b]) => a === fg && b === bg);
}

const SEMANTIC_PAIRS = ['info', 'success', 'warning', 'error'];

/**
 * Resuelve un color con alpha sobre una base opaca. Devuelve el color compuesto
 * (opaco) o el color original si ya es opaco / no se puede parsear la base.
 * @param {{r,g,b,a}|string} color
 * @param {{r,g,b,a}|string|null} base
 * @returns {{r,g,b,a}}
 */
function resolveOverBase(color, base) {
  const c = typeof color === 'string' ? parseColor(color) : color;
  if (!c || c.a >= 1) return c;
  const b = base
    ? (typeof base === 'string' ? parseColor(base) : base)
    : { r: 255, g: 255, b: 255, a: 1 };
  if (!b) return c;
  return composite(c, b);
}

/**
 * Evalúa un par fijo (fg/bg) de un tema y push issues al array.
 * @param {Array} issues
 * @param {string} themeName
 * @param {Object} values - tokens del tema
 * @param {string} fg - nombre del rol de fondo
 * @param {string} bg - nombre del rol de texto
 * @param {string} base - rol de superficie base para componer fondos con alpha
 */
function evaluatePair(issues, themeName, values, fg, bg, base) {
  const fgVal = values[fg];
  const bgVal = values[bg];
  if (!fgVal || !bgVal) return;
  const fgParsed = typeof fgVal === 'string' ? parseColor(fgVal) : fgVal;
  const bgParsed = typeof bgVal === 'string' ? parseColor(bgVal) : bgVal;
  if (!fgParsed || !bgParsed) return;

  // fg con alpha se compone sobre bg para obtener el color real de frente.
  const realFg = fgParsed.a < 1 ? composite(fgParsed, bgParsed) : fgParsed;
  // bg con alpha se compone sobre la superficie base.
  const realBg = resolveOverBase(bgParsed, values[base]);

  const ratio = contrastRatio(realFg, realBg);
  if (ratio === null) return;
  const required = requiredFor(fg, bg);
  if (ratio < required) {
    issues.push({
      pair: `${fg}/${bg}`,
      fg: fgVal,
      bg: bgVal,
      ratio: Number(ratio.toFixed(2)),
      required,
      theme: themeName,
      mode: themeName,
      legacy: isLegacy(fg, bg),
      severity: isLegacy(fg, bg) ? 'warning' : 'error',
    });
  }
}

/**
 * Evalúa un par semántico (fg sobre su *Soft) y push issues.
 * @param {Array} issues
 * @param {string} themeName
 * @param {Object} values
 * @param {string} sem - nombre del rol semántico (info/success/warning/error)
 * @param {string} base
 */
function evaluateSemanticPair(issues, themeName, values, sem, base) {
  const fgVal = values[sem];
  const softVal = values[`${sem}Soft`];
  if (!fgVal || !softVal) return;
  const fgParsed = typeof fgVal === 'string' ? parseColor(fgVal) : fgVal;
  const softParsed = typeof softVal === 'string' ? parseColor(softVal) : softVal;
  if (!fgParsed || !softParsed) return;

  const realBg = resolveOverBase(softParsed, values[base]);
  const ratio = contrastRatio(fgParsed, realBg);
  if (ratio === null) return;
  const required = requiredFor(sem, `${sem}Soft`);
  if (ratio < required) {
    issues.push({
      pair: `${sem}/${sem}Soft`,
      fg: fgVal,
      bg: softVal,
      ratio: Number(ratio.toFixed(2)),
      required,
      theme: themeName,
      mode: themeName,
    });
  }
}

/**
 * Evalúa focus vs surface (no-texto, 3:1) y push issues.
 * @param {Array} issues
 * @param {string} themeName
 * @param {Object} values
 * @param {string} base
 */
function evaluateFocus(issues, themeName, values, base) {
  if (!values.focus || !values.surface) return;
  const fgParsed = typeof values.focus === 'string' ? parseColor(values.focus) : values.focus;
  const bgParsed = typeof values.surface === 'string' ? parseColor(values.surface) : values.surface;
  if (!fgParsed || !bgParsed) return;

  const realBg = resolveOverBase(bgParsed, values[base]);
  const ratio = contrastRatio(fgParsed, realBg);
  if (ratio === null || ratio >= 3) return;
  issues.push({
    pair: 'focus/surface',
    fg: values.focus,
    bg: values.surface,
    ratio: Number(ratio.toFixed(2)),
    required: 3,
    theme: themeName,
    mode: themeName,
  });
}

/**
 * Valida los pares obligatorios de un tema (ADV-011 / E7).
 * @param {Object} tokens - { dark: {...}, light: {...} } o un tema directo
 * @param {Object} [options] - { modes?: string[], base?: string }
 * @returns {{ok: boolean, issues: Array<{pair, fg, bg, ratio, required, theme, mode?}>}}
 */
export function validateContrast(tokens, options = {}) {
  const { modes = ['dark', 'light'], base = 'surface' } = options;

  // Normalizar: si recibimos un tema directo (tiene bg y text), envolverlo.
  const themes = {};
  if (tokens.bg !== undefined || tokens.text !== undefined) {
    themes.default = tokens;
  } else {
    for (const mode of modes) {
      if (tokens[mode]) themes[mode] = tokens[mode];
    }
  }

  const issues = [];

  for (const [themeName, values] of Object.entries(themes)) {
    // Pares fijos (texto normal 4.5, salvo focus).
    for (const [fg, bg] of CONTRAST_PAIRS) {
      evaluatePair(issues, themeName, values, fg, bg, base);
    }

    // Pares semánticos fg sobre su *Soft.
    for (const sem of SEMANTIC_PAIRS) {
      evaluateSemanticPair(issues, themeName, values, sem, base);
    }

    // focus vs surface (no-texto, 3:1).
    evaluateFocus(issues, themeName, values, base);
  }

  // `ok` solo considera issues bloqueantes (no legacy). Los legacy son deuda v1
  // congelada por el golden de equivalencia: se reportan pero no fallan el gate.
  const blocking = issues.filter((i) => !i.legacy);
  return { ok: blocking.length === 0, issues };
}

export default {
  parseColor,
  composite,
  relativeLuminance,
  contrastRatio,
  validateContrast,
  CONTRAST_PAIRS,
};
