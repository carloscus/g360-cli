/**
 * @file deck-brand.js
 * Resolucion de tema/paleta para `g360 slides`.
 *
 * Precedencia (E1/E2):
 *   1. --theme (CLI) — whitelist: g360 | nombres de g360-skills.json | cipsa
 *   2. frontmatter `theme`
 *   3. deteccion tipo pptx.js desde skill.json del directorio del deck/proyecto
 *   4. g360 (default)
 *
 * Colores: brand.json `colours` (fallback `colors`) del directorio del deck o
 * del proyecto. Solo hex/rgb/hsl/rgba/hsla simples validos; cualquier otro
 * valor se ignora con warning y se usa el default del tema.
 * Puro en lo referente a resolucion; lee fs solo para skill.json/brand.json
 * (inyectable via opciones para tests).
 */

import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  contrastRatio,
  parseColor as ccParseColor,
} from './color-contrast.js';
import { DEFAULTS } from './deck-defaults.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SKILLS_PATH = path.join(__dirname, '..', 'assets', 'config', 'g360-skills.json');
const BRAND_PATH = path.join(__dirname, '..', 'assets', 'brand', 'brand.json');

/** Tema por defecto si no se resuelve nada. */
export const DEFAULT_THEME = DEFAULTS.theme;

/** Whitelist de temas permitidos (E2). Se construye dinamicamente. */
export function buildThemeWhitelist() {
  const names = new Set([DEFAULT_THEME, 'cipsa']);
  try {
    const skills = fs.readJsonSync(SKILLS_PATH);
    for (const s of skills.skills || []) {
      if (s.name) names.add(s.name);
    }
  } catch {}
  return names;
}

/** Valida si un nombre de tema esta en la whitelist. */
export function isThemeAllowed(name) {
  return buildThemeWhitelist().has(name);
}

/** Deteccion de marca desde skill.json (patron pptx.js). */
export function detectBrandFromSkill(skill) {
  if (!skill || typeof skill !== 'object') return null;
  const brand = skill.brand;
  if (typeof brand === 'string') return brand;
  const skillName = skill.skill || '';
  if (/^cipsa/i.test(skillName)) return 'cipsa';
  return null;
}

/**
 * Lee brand.json de un directorio. Devuelve { colours|colors, ... } o null.
 * @param {Object} fs - fs-extra (inyectable en tests)
 * @param {string} dir
 */
export function readBrandJson(fs, dir) {
  for (const name of ['brand.json']) {
    const p = path.join(dir, name);
    try {
      if (fs.existsSyncSync ? fs.existsSyncSync(p) : fs.existsSync(p)) {
        const data = fs.readJsonSync ? fs.readJsonSync(p) : fs.readJson(p);
        return data;
      }
    } catch {}
  }
  return null;
}

/** Valida y normaliza un valor de color (E2). Devuelve string o null. */
export function normalizeColor(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  // Rechaza cualquier cosa que parezca CSS crudo / inyeccion
  if (/[;{}\n\r]/.test(s)) return null;
  if (/\b(url|@import|<script|<\s*style|expression\()\b/i.test(s)) return null;
  const parsed = ccParseColor(s);
  if (!parsed) return null;
  // Reconstruir forma canonica (hex para opaco, rgba para alfa<1)
  if (parsed.a === 1) {
    return `#${((parsed.r << 16) | (parsed.g << 8) | parsed.b).toString(16).padStart(6, '0')}`;
  }
  return `rgba(${parsed.r},${parsed.g},${parsed.b},${parsed.a})`;
}

/**
 * Extrae paleta de colores validos de brand.json (colours primero, colors fallback).
 * Devuelve { ok, colors: {...}, warnings: [] }.
 */
export function extractBrandColors(brand) {
  const warnings = [];
  const colors = {};
  if (!brand || typeof brand !== 'object') return { colors, warnings };
  const src = brand.colours !== undefined ? brand.colours : brand.colors;
  if (!src || typeof src !== 'object') return { colors, warnings };
  for (const [key, val] of Object.entries(src)) {
    const norm = normalizeColor(val);
    if (norm === null) {
      warnings.push(`brand.json: color "${key}" invalido; se ignora y se usa el default del tema.`);
    } else {
      colors[key] = norm;
    }
  }
  return { colors, warnings };
}

/** Paletas base por tema (roles CSS). Deterministas, sin @import. */
const BASE_PALETTES = {
  g360: {
    name: 'G360',
    mode: 'light',
    bg: '#FFFFFF',
    surface: '#F3F5F9',
    border: '#E3E8F0',
    text: '#0F172A',
    textMuted: '#475569',
    accent: '#047857',
    accentStrong: '#047857',
    accentBright: '#34D399',
    accentSoft: '#ECFDF5',
    onAccent: '#FFFFFF',
    success: '#15803D',
    warning: '#B45309',
    error: '#DC2626',
    info: '#0369A1',
  },
  cipsa: {
    name: 'CIPSA',
    mode: 'light',
    bg: '#FFFFFF',
    surface: '#F8FAF9',
    border: '#C8E6D8',
    text: '#1F2937',
    textMuted: '#475569',
    accent: '#008254',
    accentStrong: '#0B6B47',
    accentBright: '#34D399',
    accentSoft: '#F0FDF4',
    onAccent: '#FFFFFF',
    success: '#22C55E',
    warning: '#B45309',
    error: '#DC2626',
    info: '#0369A1',
  },
};

/**
 * Resuelve el tema efectivo.
 * @param {Object} opts - { cliTheme, frontmatterTheme, skillDir, deckDir, fs, warnings }
 * @returns {{theme: string, source: string, allowed: boolean}}
 */
export function resolveTheme(opts = {}) {
  const warnings = opts.warnings || [];
  const whitelist = buildThemeWhitelist();
  let theme = opts.cliTheme;
  let source = 'cli';
  if (!theme || !whitelist.has(theme)) {
    theme = opts.frontmatterTheme;
    source = 'frontmatter';
  }
  if (!theme || !whitelist.has(theme)) {
    theme = detectBrandFromSkill(opts.skill);
    source = 'skill';
  }
  if (!theme || !whitelist.has(theme)) {
    theme = DEFAULT_THEME;
    source = 'default';
  }
  const allowed = whitelist.has(theme);
  if (opts.cliTheme && !whitelist.has(opts.cliTheme)) {
    warnings.push(`--theme "${opts.cliTheme}" no permitido; se usa "${theme}".`);
  }
  return { theme, source, allowed };
}

/**
 * Construye el mapa de variables CSS del tema resuelto.
 * @param {string} theme - nombre del tema (ya validado)
 * @param {Object} brandColors - colores validos extraídos de brand.json
 * @returns {Object} mapa rol -> valor CSS
 */
export function buildThemeVars(theme, brandColors = {}) {
  const base = { ...(BASE_PALETTES[theme] || BASE_PALETTES.g360) };
  // brand colors sobrerescriben roles validos (solo los que mapean)
  const roleMap = {
    bg: 'bg', surface: 'surface', border: 'border', text: 'text',
    textMuted: 'textMuted', accent: 'accent', accentStrong: 'accentStrong',
    accentBright: 'accentBright', accentSoft: 'accentSoft', onAccent: 'onAccent',
    success: 'success', warning: 'warning', error: 'error', info: 'info',
  };
  for (const [key, val] of Object.entries(brandColors)) {
    const role = roleMap[key];
    if (role) base[role] = val;
  }
  return base;
}

/** Valida contraste AA del tema sobre sus fondos (E4). Devuelve {ok, issues}. */
export function validateThemeContrast(vars) {
  const issues = [];
  const pairs = [
    ['text', 'bg'],
    ['text', 'surface'],
    ['textMuted', 'surface'],
    ['onAccent', 'accent'],
  ];
  for (const [fg, bg] of pairs) {
    const r = contrastRatio(vars[fg], vars[bg]);
    if (r === null) continue;
    const required = fg === 'onAccent' ? 3 : 4.5;
    if (r < required) {
      issues.push({ pair: `${fg}/${bg}`, ratio: Number(r.toFixed(2)), required });
    }
  }
  return { ok: issues.length === 0, issues };
}

/** Resuelve el directorio que contiene brand.json: walk-up acotado desde deckDir.
 *  Para en la raiz del proyecto (deteccion de .git) o tras MAX_LEVELS niveles,
 *  y nunca sube por encima de la raiz del disco. Evita leer C:\brand.json etc. */
export const MAX_BRAND_LEVELS = 5

export function findBrandDir(deckDir) {
  let dir = deckDir
  const root = path.parse(deckDir).root
  let levels = 0
  while (levels < MAX_BRAND_LEVELS) {
    try {
      if (fs.existsSync(path.join(dir, '.git'))) return dir
      if (fs.existsSync(path.join(dir, 'brand.json'))) return dir
    } catch {}
    if (dir === root) break
    const next = path.dirname(dir)
    if (next === dir) break
    dir = next
    levels++
  }
  return deckDir;
}
