import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';
import { contrastRatio, hueOf, luminance } from './accent-families.js';
import { detectEnvVars, walkFiles } from './env-detector.js';

/**
 * Generador de design tokens.
 *
 * Fuente unica: `src/assets/config/g360-skills.json` (skill + paleta) y
 * `src/assets/config/accent-families.json` (familias de acento).
 *
 * Antes, cada plantilla repetia la paleta a mano (4 CSS + 3 temas Python +
 * 25 snippets), y `g360 set-accent` solo reescribia `skill.json`: las
 *styles se quedaban con el verde original. Con esta capa, la familia de
 * acento llega a TODOS los stacks y los componentes quedan simetricos.
 *
 * Roles emitidos (mismo nombre en todos los stacks):
 *   bg, surface, surfaceAlt, overlay, border, borderStrong,
 *   text, textMuted, textInverse,
 *   accent, accentStrong, accentBright, accentSoft, accentHover, onAccent,
 *   success, warning, error, info,
 *   glass, blur, radius, radiusSm,
 *   font, fontMono, fontSize,
 *   spaceXs, spaceSm, spaceMd, spaceLg, spaceXl
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = path.join(__dirname, '..', 'assets', 'config');
export const ASSETS_DIR = path.join(__dirname, '..', 'assets');
export const TEMPLATES_DIR = path.join(ASSETS_DIR, 'templates');

/** Paleta categorica por defecto (series de datos). */
const DEFAULT_CHART_PALETTE = {
  dark: ['#06b6d4', '#8b5cf6', '#0ea5e9', '#6366f1', '#ec4899', '#f59e0b', '#ef4444', '#f97316'],
  light: ['#0891b2', '#7c3aed', '#0284c7', '#4f46e5', '#db2777', '#b45309', '#dc2626', '#ea580c']
};

/** Versión del schema de tokens emitidos. */
export const TOKEN_SCHEMA_VERSION = '2.0';

/** Ruta al archivo de defaults neutros (sustituye NEUTRAL_DEFAULTS hardcodeados). */
export const TOKEN_DEFAULTS_PATH = path.join(CONFIG_DIR, 'token-defaults.json');

/** Roles numéricos que se emiten como número (sin unidad) en Py/Go/Rust/JSON
 *  y como string con "px" en CSS. */
export const NUMERIC_ROLES = new Set([
  'bpSm', 'bpMd', 'bpLg', 'bpXl', 'bp2xl',
  'controlHeightSm', 'controlHeightMd', 'controlHeightLg',
  'zDropdown', 'zModal', 'zToast'
]);

/** Roles de alias CSS v1 (valor fijo del tema oscuro) que se emiten
 *  junto al nombre canónico. */
export const CSS_ALIASES = {
  textMuted: ['muted'],
  radius: ['rounded'],
  surface: ['surface-1'],
  surfaceAlt: ['surface-2'],
  surfaceInset: ['surface-3'],
  fontSize: ['font-size-md']
};

/** Roles de chart emitidos en todos los targets. */
export const CHART_ROLES = ['chart1', 'chart2', 'chart3', 'chart4', 'chart5', 'chart6', 'chart7', 'chart8'];

/** Roles y su valor por defecto (dark). Los valores neutros se leen ahora de
 *  token-defaults.json; esta lista conserva solo los roles de color del v1
 *  para que la resolución no dependa de defaults hardcodeados. */
export const TOKEN_ROLES = [
  'bg', 'surface', 'surfaceAlt', 'overlay',
  'border', 'borderStrong',
  'text', 'textMuted', 'textInverse',
  'accent', 'accentStrong', 'accentBright', 'accentSoft', 'accentHover', 'accentActive', 'onAccent', 'focus',
  'success', 'warning', 'error', 'info',
  'successSoft', 'warningSoft', 'errorSoft', 'infoSoft',
  'glass', 'blur', 'radius', 'radiusSm', 'radiusLg', 'radiusFull',
  'font', 'fontMono', 'fontSize', 'fontSizeXs', 'fontSizeSm', 'fontSizeMd', 'fontSizeLg', 'fontSizeXl', 'fontSize2xl',
  'lineHeightTight', 'lineHeightNormal', 'fontWeightMedium', 'fontWeightSemibold',
  'spaceXs', 'spaceSm', 'spaceMd', 'spaceLg', 'spaceXl', 'space2xs', 'space2xl', 'space3xl',
  'hoverOverlay', 'pressedOverlay', 'disabledBg', 'disabledText',
  'shadow1', 'shadow2', 'shadow3',
  'durationFast', 'durationBase', 'durationSlow', 'durationToast', 'easeStandard', 'easeEmphasized',
  'bpSm', 'bpMd', 'bpLg', 'bpXl', 'bp2xl',
  'controlHeightSm', 'controlHeightMd', 'controlHeightLg',
  'zDropdown', 'zModal', 'zToast',
  'surfaceInset', 'divider'
];

/** Contraste minimo (WCAG AA) para texto sobre fondo. */
export const MIN_CONTRAST = 4.5;

/** Destinos por stack. */
export const TOKEN_TARGETS = {
  web: 'src/styles/g360-tokens.css',
  tailwind: 'src/styles/g360-tokens.tailwind.css',
  python: 'src/core/g360_tokens.py',
  go: 'internal/theme/tokens.go',
  rust: 'src-tauri/src/theme.rs',
  json: 'g360-tokens.json'
};

/** Destino del helper funcional de UI para Python (ademas de g360_tokens.py). */
export const PYTHON_UI_THEME = 'src/core/g360_ui_theme.py';

/**
 * @returns {{skills: Object[], families: Object, semantics: Object, bases: Object, charts: Object, chartRoles: Object, tokenDefaults: Object}}
 */
export function loadDesignConfig() {
  const skills = fs.readJsonSync(path.join(CONFIG_DIR, 'g360-skills.json')).skills ?? [];
  const accent = fs.readJsonSync(path.join(CONFIG_DIR, 'accent-families.json'));
  const charts = fs.readJsonSync(path.join(CONFIG_DIR, 'chart-palettes.json'));
  const tokenDefaults = fs.readJsonSync(TOKEN_DEFAULTS_PATH);

  return {
    skills,
    families: accent.families ?? {},
    semantics: accent.semantics ?? {},
    bases: accent.bases ?? {},
    charts: charts.palettes ?? {},
    chartRoles: charts.roles ?? {},
    tokenDefaults
  };
}

/**
 * Devuelve los defaults neutros de un tema desde token-defaults.json.
 * @param {Object} config - Config de diseño cargada
 * @param {'dark'|'light'} theme - Tema
 * @returns {Object} Defaults neutros del tema
 */
export function getNeutralDefaults(config, theme) {
  return config.tokenDefaults?.[theme] ?? {};
}

/**
 * Detecta la version mayor de Tailwind del proyecto (null si no usa Tailwind).
 * @param {string} projectDir - Directorio del proyecto
 * @returns {number|null} Version mayor
 */
export function detectTailwindVersion(projectDir) {
  const pkgPath = path.join(projectDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;

  try {
    const pkg = fs.readJsonSync(pkgPath);
    const declared = pkg.devDependencies?.tailwindcss ?? pkg.dependencies?.tailwindcss;
    if (!declared) return null;
    const major = parseInt(String(declared).replace(/[^\d.]/g, ''), 10);
    return Number.isNaN(major) ? null : major;
  } catch {
    return null;
  }
}

/**
 * Resuelve el juego de tokens canonico (dark + light) de un skill.
 *
 * Precedencia (de mayor a menor; cada nivel pisa solo las claves que define):
 *   0. Flags CLI (--skill, --accent)
 *   1. Overrides del proyecto skill.json (bg, surface, text, muted, semanticos, theme, signature, effects)
 *   2. Skill del catalogo g360-skills.json
 *   3. FAMILIA de acento (siempre provee accent*, onAccent, focus; colors.accent del skill/proyecto se ignora)
 *   4. Defaults neutros de token-defaults.json
 *
 * @param {Object} options - Opciones
 * @param {string} [options.skill] - Nombre del skill (g360-skills.json)
 * @param {string} [options.accentFamily] - Familia de acento a forzar
 * @param {Object} [options.config] - Config ya cargada (para tests)
 * @param {Object} [options.colors] - Paleta propia del proyecto (nivel 1)
 * @returns {Object} Tokens, efectos, firma, tema e inputs (config efectiva normalizada)
 */
export function resolveTokens(options = {}) {
  const config = options.config ?? loadDesignConfig();
  const skillName = options.skill;
  const skill = skillName
    ? config.skills.find((item) => item.name === skillName)
    : null;

  if (skillName && !skill && !options.colors) {
    throw new Error(`Skill desconocido: "${skillName}". Disponibles: ${config.skills.map((s) => s.name).join(', ')}`);
  }

  // Nivel 1: overrides del proyecto (skill.json). colors.accent se ignora para
  // los tokens de acento: siempre provienen de la familia (nivel 3).
  // Clonar para no mutar el objeto del caller (delete projectColors.accent).
  // Se mantiene `null` (no `{}`) cuando no hay overrides para que la cadena
  // `??` con skillColors siga funcionando como en v1.
  const projectColors = options.colors ? { ...options.colors } : null;
  const projectAccent = projectColors?.accent;
  if (projectColors) delete projectColors.accent;

  const skillColors = skill?.colors ?? {};
  const skillAccent = skillColors.accent;
  const skillColorsWithoutAccent = { ...skillColors };
  delete skillColorsWithoutAccent.accent;

  // `colors` respeta la precedencia v1: proyecto pisa al skill (projectColors
  // si esta presente, de lo contrario los colores del skill).
  const colors = projectColors ?? skillColors ?? {};

  const effects = skill?.effects ?? { glassmorphism: true, blur: '16px', rounded: '16px' };

  // Nivel 3: familia de acento. Si no se pide ni esta en el skill, se infiere
  // por tono (usando el accent del skill solo para inferencia, no para el valor).
  let familyName = options.accentFamily ?? skill?.accentFamily ?? null;
  let inferred = false;

  if (options.accentFamily && !config.families[options.accentFamily]) {
    throw new Error(`Familia de acento desconocida: "${options.accentFamily}"`);
  }

  if (!familyName || !config.families[familyName]) {
    familyName = inferFamily(skillAccent ?? projectAccent ?? '#00d084', config.families);
    inferred = true;
  }

  const family = config.families[familyName];
  if (!family) {
    throw new Error(`Familia de acento desconocida: "${familyName}"`);
  }

  const semantics = config.semantics ?? {};
  const baseDark = config.bases?.dark ?? { bg: '#0b1220', surface: '#151e2e', text: '#f0f4f8', muted: '#94a3b8' };
  const baseLight = config.bases?.light ?? { bg: '#ffffff', surface: '#f8fafc', text: '#1e293b', muted: '#64748b' };

  // Tema principal del skill.
  const primaryTheme = skill?.theme ?? inferTheme((projectColors?.bg ?? skillColors.bg ?? baseDark.bg));
  const darkNeutral = projectColors?.dark ?? skill?.dark ?? (primaryTheme === 'dark' ? colors : baseDark);
  const lightNeutral = projectColors?.light ?? skill?.light ?? (primaryTheme === 'light' ? colors : baseLight);

  const semanticDark = semantics.dark ?? semantics ?? {};
  const semanticLight = semantics.light ?? semantics ?? {};

  const neutralDark = getNeutralDefaults(config, 'dark');
  const neutralLight = getNeutralDefaults(config, 'light');

  // Nivel 4 (defaults) se aplica primero; niveles 1 y 2 pisan encima.
  // Nivel 3 (familia) SIEMPRE provee accent*, onAccent, focus.
  const dark = {
    ...neutralDark,
    bg: darkNeutral.bg ?? baseDark.bg,
    surface: darkNeutral.surface ?? baseDark.surface,
    text: darkNeutral.text ?? baseDark.text,
    textMuted: darkNeutral.muted ?? baseDark.muted,
    // Accento siempre de la familia: colors.accent del skill/proyecto se ignora.
    accent: family.accent,
    accentStrong: family.accentStrong,
    accentBright: family.accentBright,
    accentSoft: family.accentSoft,
    accentHover: family.accentBright,
    accentActive: family.accent,
    onAccent: family.onAccent,
    // focus: rol de acento (spec 6.3 default = accent). Usa accentBright en
    // dark (sobre surface oscuro) y accentStrong en light (sobre surface
    // claro), verificado por el orquestador en la matriz 20 skills × 2 temas.
    focus: family.accentBright,
    // v1: semanticDark tiene prioridad sobre los colores de proyecto/skill.
    success: semanticDark.success ?? colors.success ?? '#22c55e',
    warning: semanticDark.warning ?? colors.warning ?? '#f59e0b',
    error: semanticDark.error ?? colors.error ?? '#ef4444',
    info: semanticDark.info ?? colors.info ?? '#3b82f6',
    successSoft: neutralDark.successSoft,
    warningSoft: neutralDark.warningSoft,
    errorSoft: neutralDark.errorSoft,
    infoSoft: neutralDark.infoSoft,
    blur: effects.blur ?? neutralDark.blur,
    radius: effects.rounded ?? neutralDark.radius,
    radiusSm: neutralDark.radiusSm,
    radiusLg: neutralDark.radiusLg,
    radiusFull: neutralDark.radiusFull,
    surfaceInset: neutralDark.surfaceInset,
    divider: neutralDark.divider ?? neutralDark.border,
    hoverOverlay: neutralDark.hoverOverlay,
    pressedOverlay: neutralDark.pressedOverlay,
    disabledBg: neutralDark.disabledBg,
    disabledText: neutralDark.disabledText,
    font: neutralDark.font,
    fontMono: neutralDark.fontMono,
    fontSize: neutralDark.fontSize,
    fontSizeXs: neutralDark.fontSizeXs,
    fontSizeSm: neutralDark.fontSizeSm,
    fontSizeMd: neutralDark.fontSizeMd,
    fontSizeLg: neutralDark.fontSizeLg,
    fontSizeXl: neutralDark.fontSizeXl,
    fontSize2xl: neutralDark.fontSize2xl,
    lineHeightTight: neutralDark.lineHeightTight,
    lineHeightNormal: neutralDark.lineHeightNormal,
    fontWeightMedium: neutralDark.fontWeightMedium,
    fontWeightSemibold: neutralDark.fontWeightSemibold,
    spaceXs: neutralDark.spaceXs,
    spaceSm: neutralDark.spaceSm,
    spaceMd: neutralDark.spaceMd,
    spaceLg: neutralDark.spaceLg,
    spaceXl: neutralDark.spaceXl,
    space2xs: neutralDark.space2xs,
    space2xl: neutralDark.space2xl,
    space3xl: neutralDark.space3xl,
    shadow1: neutralDark.shadow1,
    shadow2: neutralDark.shadow2,
    shadow3: neutralDark.shadow3,
    durationFast: neutralDark.durationFast,
    durationBase: neutralDark.durationBase,
    durationSlow: neutralDark.durationSlow,
    durationToast: neutralDark.durationToast,
    easeStandard: neutralDark.easeStandard,
    easeEmphasized: neutralDark.easeEmphasized,
    bpSm: neutralDark.bpSm,
    bpMd: neutralDark.bpMd,
    bpLg: neutralDark.bpLg,
    bpXl: neutralDark.bpXl,
    bp2xl: neutralDark.bp2xl,
    controlHeightSm: neutralDark.controlHeightSm,
    controlHeightMd: neutralDark.controlHeightMd,
    controlHeightLg: neutralDark.controlHeightLg,
    zDropdown: neutralDark.zDropdown,
    zModal: neutralDark.zModal,
    zToast: neutralDark.zToast
  };

  const light = {
    ...neutralLight,
    ...{ surfaceAlt: neutralLight.surfaceAlt, overlay: neutralLight.overlay, border: neutralLight.border, borderStrong: neutralLight.borderStrong, textInverse: neutralLight.textInverse, glass: neutralLight.glass },
    bg: lightNeutral.bg ?? baseLight.bg,
    surface: lightNeutral.surface ?? baseLight.surface,
    text: lightNeutral.text ?? baseLight.text,
    textMuted: lightNeutral.muted ?? baseLight.muted,
    accent: family.accentLight ?? family.accent,
    accentStrong: family.accentLight ?? family.accentStrong,
    accentBright: family.accent,
    accentSoft: family.accentSoft,
    accentHover: family.accentLight ?? family.accentStrong,
    accentActive: family.accentLight ?? family.accent,
    onAccent: family.onAccentLight ?? family.onAccent,
    // focus: light usa accentStrong (sobre surface claro).
    focus: family.accentStrong,
    success: semanticLight.success ?? '#15803d',
    warning: semanticLight.warning ?? '#b45309',
    error: semanticLight.error ?? '#dc2626',
    info: semanticLight.info ?? '#0369a1',
    successSoft: neutralLight.successSoft,
    warningSoft: neutralLight.warningSoft,
    errorSoft: neutralLight.errorSoft,
    infoSoft: neutralLight.infoSoft,
    hoverOverlay: neutralLight.hoverOverlay,
    pressedOverlay: neutralLight.pressedOverlay,
    disabledBg: neutralLight.disabledBg,
    disabledText: neutralLight.disabledText,
    font: neutralLight.font,
    fontMono: neutralLight.fontMono,
    fontSize: neutralLight.fontSize,
    fontSizeXs: neutralLight.fontSizeXs,
    fontSizeSm: neutralLight.fontSizeSm,
    fontSizeMd: neutralLight.fontSizeMd,
    fontSizeLg: neutralLight.fontSizeLg,
    fontSizeXl: neutralLight.fontSizeXl,
    fontSize2xl: neutralLight.fontSize2xl,
    lineHeightTight: neutralLight.lineHeightTight,
    lineHeightNormal: neutralLight.lineHeightNormal,
    fontWeightMedium: neutralLight.fontWeightMedium,
    fontWeightSemibold: neutralLight.fontWeightSemibold,
    spaceXs: neutralLight.spaceXs,
    spaceSm: neutralLight.spaceSm,
    spaceMd: neutralLight.spaceMd,
    spaceLg: neutralLight.spaceLg,
    spaceXl: neutralLight.spaceXl,
    space2xs: neutralLight.space2xs,
    space2xl: neutralLight.space2xl,
    space3xl: neutralLight.space3xl,
    radiusLg: neutralLight.radiusLg,
    radiusFull: neutralLight.radiusFull,
    shadow1: neutralLight.shadow1,
    shadow2: neutralLight.shadow2,
    shadow3: neutralLight.shadow3,
    durationFast: neutralLight.durationFast,
    durationBase: neutralLight.durationBase,
    durationSlow: neutralLight.durationSlow,
    durationToast: neutralLight.durationToast,
    easeStandard: neutralLight.easeStandard,
    easeEmphasized: neutralLight.easeEmphasized,
    bpSm: neutralLight.bpSm,
    bpMd: neutralLight.bpMd,
    bpLg: neutralLight.bpLg,
    bpXl: neutralLight.bpXl,
    bp2xl: neutralLight.bp2xl,
    controlHeightSm: neutralLight.controlHeightSm,
    controlHeightMd: neutralLight.controlHeightMd,
    controlHeightLg: neutralLight.controlHeightLg,
    zDropdown: neutralLight.zDropdown,
    zModal: neutralLight.zModal,
    zToast: neutralLight.zToast,
    surfaceInset: neutralLight.surfaceInset,
    divider: neutralLight.divider ?? neutralLight.border
  };

  // Inputs: config efectiva normalizada para hash y --check.
  const inputs = normalizeInputs({
    schema: TOKEN_SCHEMA_VERSION,
    skill: { name: skill?.name ?? skillName ?? null, theme: primaryTheme },
    accentFamily: familyName,
    bases: config.bases ?? { dark: baseDark, light: baseLight },
    overrides: projectColors,
    semantics: { dark: semanticDark, light: semanticLight },
    charts: config.charts?.g360 ?? { dark: DEFAULT_CHART_PALETTE.dark, light: DEFAULT_CHART_PALETTE.light },
    tokenDefaults: { version: config.tokenDefaults?.version ?? '1.0.0', hash: hashObject(config.tokenDefaults ?? {}) }
  });

  const tokens = {
    dark,
    light,
    chart: {
      dark: config.charts?.g360?.dark ?? DEFAULT_CHART_PALETTE.dark,
      light: config.charts?.g360?.light ?? DEFAULT_CHART_PALETTE.light
    },
    effects,
    signature: skill?.signature ?? { mode: 'powered', text: 'powered by G360' },
    skill: skill?.name ?? skillName ?? null,
    accentFamily: familyName,
    accentFamilyInferred: inferred,
    theme: primaryTheme,
    inputs
  };

  tokens.issues = validateTokens(tokens);

  return tokens;
}

/**
 * Normaliza el objeto de entrada para el hash: claves ordenadas, valores
 * canonicos (breakpoints y control heights como numeros, hex en minuscula,
 * campos ausentes omitidos).
 * @param {Object} obj - Objeto a normalizar
 * @returns {string} JSON canonico sin espacios
 */
export function normalizeInputs(obj) {
  return JSON.stringify(canonicalize(obj));
}

/**
 * Convierte un objeto a su forma canonica recursivamente (keys ordenadas,
 * valores sin null, breakpoints/control heights como numeros).
 * @param {Object} value - Valor a canonizar
 * @returns {Object} Valor canonico
 */
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const result = {};
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v === null || v === undefined) continue;
      result[key] = canonicalize(v);
    }
    return result;
  }
  return value;
}

/**
 * Calcula el hash sha256 (12 caracteres) de un objeto.
 * @param {Object} obj - Objeto a hashear
 * @returns {string} Hash de 12 caracteres
 */
export function hashObject(obj) {
  return createHash('sha256').update(JSON.stringify(canonicalize(obj))).digest('hex').slice(0, 12);
}

/**
 * Genera la cabecera machine-readable para un archivo emitido.
 * @param {string} commentOpen - Abre comentario (ej. '/*')
 * @param {string} commentLine - Prefijo de linea (ej. ' *')
 * @param {string} commentClose - Cierra comentario (ej. ' /asterisco-diagonal')
 * @param {Object} inputs - Inputs normalizados (objeto, no string)
 * @returns {string} Cabecera completa
 */
export function generateHeader(commentOpen, commentLine, commentClose, inputs) {
  const hash = hashObject(inputs);
  const lines = [
    `${commentOpen} schema: ${TOKEN_SCHEMA_VERSION}`,
    `${commentLine} inputs-hash: ${hash}`
  ];
  return `${lines.join('\n')}${commentClose}\n`;
}

/**
 * Infiere el tema (dark/light) a partir del color de fondo.
 * @param {string} bg - Color de fondo
 * @returns {'dark'|'light'}
 */
export function inferTheme(bg) {
  if (!bg || !bg.startsWith('#') || bg.length < 7) return 'dark';
  return luminance(bg) > 0.45 ? 'light' : 'dark';
}

/**
 * Elige `accentActive` de modo que contraste con `onAccent` (texto sobre el
 * botón activo). Si `onAccent` es oscuro, `accentActive` debe ser claro (blanco)
 * y viceversa. Rompe el empate entre familias cuyo `onAccent` es blanco
 * (teal/cipsa/minimalista) y las que lo son oscuro (emerald).
 * @param {string} onAccent
 * @param {string} accentBright
 * @returns {string}
 */
function pickAccentActive(onAccent, accentBright) {
  return luminance(onAccent) < 0.5 ? '#ffffff' : accentBright;
}

/**
 * Elige la familia de acento mas cercana por tono (hue).
 * @param {string} accent - Color del acento
 * @param {Object} families - Familias disponibles
 * @returns {string} Nombre de la familia
 */
export function inferFamily(accent, families) {
  if (!accent || !accent.startsWith('#')) return 'emerald';

  const hue = hueOf(accent);
  let best = 'emerald';
  let bestDistance = Infinity;

  for (const [name, family] of Object.entries(families)) {
    const distance = Math.min(Math.abs(hue - family.hue), 360 - Math.abs(hue - family.hue));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = name;
    }
  }

  return best;
}

/**
 * Valida los pares de color que importan (WCAG AA) en cada tema.
 * @param {Object} tokens - Tokens resueltos
 * @returns {string[]} Avisos legibles
 */
export function validateTokens(tokens) {
  const issues = [];

  for (const mode of ['dark', 'light']) {
    const values = tokens[mode];
    const pairs = [
      ['text', 'bg'],
      ['textMuted', 'bg'],
      ['accent', 'bg'],
      ['onAccent', 'accent'],
      ['success', 'bg'],
      ['warning', 'bg'],
      ['error', 'bg'],
      ['info', 'bg']
    ];

    for (const [foreground, background] of pairs) {
      const ratio = contrastRatio(values[foreground], values[background]);
      if (ratio >= MIN_CONTRAST) continue;

      // El acento puede apoyarse en su tono bright: es la regla documentada.
      if (foreground === 'accent' && values.accentBright
        && contrastRatio(values.accentBright, values[background]) >= MIN_CONTRAST) {
        issues.push(
          `${mode}: accent/bg ${ratio.toFixed(2)} < ${MIN_CONTRAST} `
          + `(usar accentBright: ${contrastRatio(values.accentBright, values[background]).toFixed(2)})`
        );
        continue;
      }

      issues.push(`${mode}: ${foreground}/${background} ${ratio.toFixed(2)} < ${MIN_CONTRAST}`);
    }
  }

  return issues;
}

/**
 * Normaliza un color a hex en minuscula (rgba queda igual).
 * @param {string} value - Color
 * @returns {string}
 */
function normalizeColor(value) {
  if (typeof value !== 'string') return value;
  return value.replace(/#([0-9a-fA-F]{3,8})\b/g, (_, hex) => `#${hex.toLowerCase()}`);
}

/**
 * Formatea un valor para CSS: los roles numericos (breakpoints, control
 * heights, z-index) se emiten como string con unidad cuando corresponde.
 * @param {string} role - Nombre del rol
 * @param {string|number} value - Valor del token
 * @returns {string} Valor listo para CSS
 */
function cssValue(role, value) {
  if (NUMERIC_ROLES.has(role) && typeof value === 'number') return `${value}px`;
  return String(value);
}

/**
 * Emite las custom properties CSS.
 *
 * Cada rol se emite dos veces: el valor oscuro como fallback y despues
 * `light-dark()` (Chrome 123+, Safari 17.5+, Firefox 120+). Si el navegador
 * no soporta `light-dark()`, la declaracion invalida y queda el fallback.
 *
 * El tema lo decide `color-scheme`: `dark light` sigue la preferencia del
 * sistema, y un toggle de app se hace con `html[data-theme="light"]`.
 *
 * Cada archivo arranca con una cabecera machine-readable (schema + inputs-hash)
 * que NO entra en el computo del hash.
 *
 * @param {Object} tokens - Tokens resueltos
 * @returns {string} Contenido CSS
 */
export function renderCss(tokens) {
  const header = generateHeader('/*', ' *', ' */', tokens.inputs);
  const block = (values, indent = '  ') => TOKEN_ROLES
    .filter((role) => values[role] !== undefined)
    .flatMap((role) => {
      const lines = [];
      const dark = normalizeColor(cssValue(role, values[role]));
      const light = normalizeColor(cssValue(role, tokens.light[role]));
      lines.push(`${indent}--g360-${kebab(role)}: ${dark};`);
      if (dark !== light) {
        // CSS: light-dark(<valor en tema claro>, <valor en tema oscuro>).
        lines.push(`${indent}--g360-${kebab(role)}: light-dark(${light}, ${dark});`);
      }
      for (const alias of CSS_ALIASES[role] ?? []) {
        lines.push(`${indent}--g360-${alias}: ${dark};`);
      }
      return lines;
    })
    .join('\n');

  const chartBlock = (values, indent = '  ') => (values ?? [])
    .flatMap((color, index) => {
      const dark = normalizeColor(color);
      const light = normalizeColor(tokens.chart?.light?.[index] ?? color);
      const lines = [`${indent}--g360-chart-${index + 1}: ${dark};`];
      if (dark !== light) {
        lines.push(`${indent}--g360-chart-${index + 1}: light-dark(${light}, ${dark});`);
      }
      return lines;
    })
    .join('\n');

  return `${header}
/* ============================================
 * G360 Design Tokens
 * Generado por \`g360 tokens\` — no editar a mano.
 * Skill: ${tokens.skill ?? 'default'} | acento: ${tokens.accentFamily} | tema: ${tokens.theme ?? 'dark'}
 *
 * Tema: \`color-scheme\` decide. \`dark light\` = sigue al sistema.
 * Toggle manual: <html data-theme="light"> (o "dark").
 * ============================================ */

:root {
  color-scheme: dark light;

${block(tokens.dark)}
${chartBlock(tokens.chart?.dark)}
}

html[data-theme="light"] { color-scheme: light; }
html[data-theme="dark"] { color-scheme: dark; }
`;
}

/**
 * Emite el bloque `@theme` de Tailwind v4 (CSS-first: el tema vive en CSS,
 * no en un tailwind.config.js). Importar este archivo despues de "tailwindcss".
 * @param {Object} tokens - Tokens resueltos
 * @returns {string} Contenido CSS
 */
/** Roles que son color (emitidos como --color-g360-* en el @theme de Tailwind).
 *  No-color roles (shadows, breakpoints, z-index, duraciones, fuentes, radios,
 *  espacios, blur) se excluyen de --color-g360-*. */
const COLOR_ROLES = [
  'bg', 'surface', 'surfaceAlt', 'overlay',
  'border', 'borderStrong',
  'text', 'textMuted', 'textInverse',
  'accent', 'accentStrong', 'accentBright', 'accentSoft', 'accentHover', 'accentActive', 'onAccent', 'focus',
  'success', 'warning', 'error', 'info',
  'successSoft', 'warningSoft', 'errorSoft', 'infoSoft',
  'glass', 'divider'
];

export function renderTailwindTheme(tokens) {
  const header = generateHeader('/*', ' *', ' */', tokens.inputs);

  const colorRoles = COLOR_ROLES.filter((role) => tokens.dark[role] !== undefined);

  const colors = colorRoles
    .map((role) => `  --color-g360-${kebab(role)}: var(--g360-${kebab(role)});`)
    .join('\n');

  const chart = (tokens.chart?.dark ?? [])
    .map((_, index) => `  --color-g360-chart-${index + 1}: var(--g360-chart-${index + 1});`)
    .join('\n');

  return `${header}
/* ============================================
 * G360 Design Tokens — tema Tailwind v4
 * Generado por \`g360 tokens\` — no editar a mano.
 *
 * Uso (en el CSS principal del proyecto):
 *   @import "tailwindcss";
 *   @import "./styles/g360-tokens.tailwind.css";
 *
 * A partir de aca: bg-g360-accent, text-g360-muted, border-g360-border, ...
 * ============================================ */

@theme {
${colors}
${chart}

  --font-g360: var(--g360-font);
  --font-g360-mono: var(--g360-font-mono);
  --radius-g360: var(--g360-radius);
  --radius-g360-sm: var(--g360-radius-sm);
  --spacing-g360-xs: var(--g360-space-xs);
  --spacing-g360-sm: var(--g360-space-sm);
  --spacing-g360-md: var(--g360-space-md);
  --spacing-g360-lg: var(--g360-space-lg);
  --spacing-g360-xl: var(--g360-space-xl);
}
`;
}
/**
 * Emite un modulo Python con el snapshot de tokens.
 * @param {Object} tokens - Tokens resueltos
 * @returns {string} Contenido Python
 */
export function renderPython(tokens) {
  const dict = (values) => TOKEN_ROLES
    .filter((role) => values[role] !== undefined)
    .map((role) => `    "${role}": ${JSON.stringify(values[role])},`)
    .join('\n');

  const chartDict = ['dark', 'light']
    .map((mode) => `        "${mode}": [${(tokens.chart?.[mode] ?? []).map((color) => JSON.stringify(color)).join(', ')}],`)
    .join('\n');

  const header = generateHeader('"""', ' ', ' """', tokens.inputs);

  return `${header}
"""G360 Design Tokens.

Generado por \`g360 tokens\` â€” no editar a mano.
Snapshot estatico: tras cambiar la familia de acento, regenerar con
\`g360 tokens --project <ruta>\`.

Los roles son los mismos que en CSS, Go y Rust, para que los componentes
sean simetricos entre stacks.
"""

SKILL = ${JSON.stringify(tokens.skill)}
ACCENT_FAMILY = ${JSON.stringify(tokens.accentFamily)}

TOKENS = {
    "dark": {
${dict(tokens.dark)}
    },
    "light": {
${dict(tokens.light)}
    },
    "chart": {
${chartDict}
    },
}
`;
}

/**
 * Emite constantes Go.
 * @param {Object} tokens - Tokens resueltos
 * @returns {string} Contenido Go
 */
export function renderGo(tokens) {
  const consts = (values) => TOKEN_ROLES
    .filter((role) => values[role] !== undefined)
    .map((role) => {
      const value = values[role];
      // Los roles numericos se emiten como numero puro en Go (const sin comillas).
      if (NUMERIC_ROLES.has(role) && typeof value === 'number') {
        return `    ${goConst(role)} = ${value}`;
      }
      return `    ${goConst(role)} = ${JSON.stringify(value)}`;
    })
    .join('\n');

  const pairs = (values) => TOKEN_ROLES
    .filter((role) => values[role] !== undefined)
    .map((role) => {
      const value = values[role];
      // Dark()/Light() son map[string]string: los roles numericos se
      // stringifican para respetar el tipo del mapa.
      const rendered = NUMERIC_ROLES.has(role) && typeof value === 'number'
        ? JSON.stringify(String(value))
        : JSON.stringify(value);
      return `\t${JSON.stringify(role)}: ${rendered},`;
    })
    .join('\n');

  const chartConsts = (values) => (values ?? [])
    .map((color, index) => `    Chart${index + 1} = ${JSON.stringify(color)}`)
    .join('\n');

  const chartPairs = (values) => (values ?? [])
    .map((color, index) => `\t${JSON.stringify(`chart${index + 1}`)}: ${JSON.stringify(color)},`)
    .join('\n');

  const header = generateHeader('//', '//', '', tokens.inputs);

  return `${header}
// Package theme contiene los design tokens de G360.
//
// Generado por \`g360 tokens\` â€” no editar a mano.
// Skill: ${tokens.skill ?? 'default'} | acento: ${tokens.accentFamily}
package theme

// Tokens del tema oscuro (default).
const (
${consts(tokens.dark)}
)

// Tokens del tema claro.
const (
${consts(tokens.light).replace(/^/gm, '    ')}
)

// Paleta categorica para series de datos (tema oscuro).
const (
${chartConsts(tokens.chart?.dark)}
)

// Paleta categorica para series de datos (tema claro).
const (
${chartConsts(tokens.chart?.light).replace(/^/gm, '    ')}
)

// Dark devuelve el mapa de tokens del tema oscuro.
func Dark() map[string]string {
	return map[string]string{
${pairs(tokens.dark)}
${chartPairs(tokens.chart?.dark)}
	}
}

// Light devuelve el mapa de tokens del tema claro.
func Light() map[string]string {
	return map[string]string{
${pairs(tokens.light)}
${chartPairs(tokens.chart?.light)}
	}
}
`;
}

/**
 * Emite constantes Rust.
 * @param {Object} tokens - Tokens resueltos
 * @returns {string} Contenido Rust
 */
export function renderRust(tokens) {
  const consts = (values) => TOKEN_ROLES
    .filter((role) => values[role] !== undefined)
    .map((role) => {
      const value = values[role];
      // Los roles numericos (breakpoints, control heights, z-index) se emiten
      // como numero puro en Rust (u32), sin comillas.
      if (NUMERIC_ROLES.has(role) && typeof value === 'number') {
        return `pub const ${rustConst(role)}: u32 = ${value};`;
      }
      return `pub const ${rustConst(role)}: &str = ${JSON.stringify(value)};`;
    })
    .join('\n');

  const pairs = (values) => TOKEN_ROLES
    .filter((role) => values[role] !== undefined && !NUMERIC_ROLES.has(role))
    .map((role) => `    ("${role}", ${rustConst(role)}),`)
    .join('\n');

  const chartConsts = (values) => (values ?? [])
    .map((color, index) => `pub const CHART_${index + 1}: &str = ${JSON.stringify(color)};`)
    .join('\n');

  const chartPairs = (values) => (values ?? [])
    .map((color, index) => `    ("chart${index + 1}", CHART_${index + 1}),`)
    .join('\n');

  const header = generateHeader('//!', '//!', '', tokens.inputs);

  return `${header}
//! Design tokens de G360.
//!
//! Generado por \`g360 tokens\` â€” no editar a mano.
//! Skill: ${tokens.skill ?? 'default'} | acento: ${tokens.accentFamily}

/// Tokens del tema oscuro (default).
pub mod dark {
${consts(tokens.dark).replace(/^/gm, '    ')}
}

/// Tokens del tema claro.
pub mod light {
${consts(tokens.light).replace(/^/gm, '    ')}
}

/// Paleta categorica para series de datos (tema oscuro).
pub mod chart_dark {
${chartConsts(tokens.chart?.dark).replace(/^/gm, '    ')}
}

/// Paleta categorica para series de datos (tema claro).
pub mod chart_light {
${chartConsts(tokens.chart?.light).replace(/^/gm, '    ')}
}

/// Tokens del tema oscuro como pares (nombre, valor).
pub const DARK: &[(&str, &str)] = &[
${pairs(tokens.dark)}
${chartPairs(tokens.chart?.dark)}
];

/// Tokens del tema claro como pares (nombre, valor).
pub const LIGHT: &[(&str, &str)] = &[
${pairs(tokens.light)}
${chartPairs(tokens.chart?.light)}
];
`;
}

/**
 * Emite los tokens en JSON válido para consumo por cualquier stack/herramienta.
 *
 * Estructura:
 *   schema        - version del schema de tokens (TOKEN_SCHEMA_VERSION)
 *   inputs-hash   - hash sha256 (12 caracteres) de los inputs normalizados,
 *                   mismo contrato que la cabecera de los otros targets
 *   dark / light  - roles resueltos por tema (mismo formato que CSS/Py/Go/Rust)
 *   chart         - paleta categorica por tema
 *
 * Los roles numericos (breakpoints, control heights, z-index) se emiten como
 * numero puro (sin unidad), a diferencia de CSS que les agrega "px".
 * @param {Object} tokens - Tokens resueltos
 * @returns {string} JSON valido, parseable por JSON.parse
 */
export function renderJson(tokens) {
  const numericRoles = new Set(NUMERIC_ROLES);

  const byMode = (mode) => {
    const result = {};
    for (const role of TOKEN_ROLES) {
      const value = tokens[mode]?.[role];
      if (value === undefined) continue;
      result[role] = numericRoles.has(role) && typeof value === 'number'
        ? value
        : value;
    }
    return result;
  };

  const output = {
    schema: TOKEN_SCHEMA_VERSION,
    'inputs-hash': hashObject(tokens.inputs),
    dark: byMode('dark'),
    light: byMode('light'),
    chart: {
      dark: tokens.chart?.dark ?? [],
      light: tokens.chart?.light ?? []
    }
  };

  return `${JSON.stringify(output, null, 2)}\n`;
}

/**
 * Emite el helper funcional de UI para Python (src/core/g360_ui_theme.py).
 *
 * Lee el diccionario de g360_tokens.py (no duplica valores) y expone una API
 * minima funcional: color(role, theme), space(role), radius(), etc. El tema
 * por defecto es dark; se puede pasar 'light' como segundo parametro.
 * @param {Object} tokens - Tokens resueltos
 * @returns {string} Contenido Python
 */
export function renderPythonUiTheme(tokens) {
  const themeDefault = tokens.theme ?? 'dark';

  return `"""G360 UI Theme helper.

Generado por \`g360 tokens\` â€” no editar a mano.
Lee el diccionario de Tokens en src/core/g360_tokens.py (no duplica valores).

API minima:
    from core.g360_ui_theme import color, space, radius
    color('accent')              # tema por defecto (dark)
    color('accent', 'light')     # tema explícito
    space('md')                  # espacio por nombre
    radius()                     # radio base
"""

try:
    from .g360_tokens import TOKENS
except ImportError:
    from g360_tokens import TOKENS


_SPACE_ALIASES = {
    'xs': 'spaceXs', 'sm': 'spaceSm', 'md': 'spaceMd', 'lg': 'spaceLg',
    'xl': 'spaceXl', '2xs': 'space2xs', '2xl': 'space2xl', '3xl': 'space3xl',
}
_RADIUS_ALIASES = {
    'radius': 'radius', 'sm': 'radiusSm', 'lg': 'radiusLg', 'full': 'radiusFull',
}
_FONT_SIZE_ALIASES = {
    'fontSize': 'fontSize', 'xs': 'fontSizeXs', 'sm': 'fontSizeSm',
    'md': 'fontSizeMd', 'lg': 'fontSizeLg', 'xl': 'fontSizeXl',
    '2xl': 'fontSize2xl',
}


def _resolve(aliases, role, prefix):
    if role in aliases:
        return aliases[role]
    if role.startswith(prefix):
        return role
    return role


def _theme(theme):
    if theme not in ('dark', 'light'):
        raise ValueError(f"tema invalido: {theme}. Usa 'dark' o 'light'.")
    return theme


def color(role, theme=None):
    """Devuelve el valor de un token de color para un tema.
    Sin theme explicito usa G360_UI_THEME si esta definido ('dark'/'light');
    si no, el default del skill (themeDefault).
    """
    import os
    env_theme = os.environ.get('G360_UI_THEME')
    if theme is None:
        theme = env_theme if env_theme in ('dark', 'light') else ${JSON.stringify(themeDefault)}
    t = _theme(theme)
    return TOKENS[t][role]


def space(role='md'):
    """Devuelve un token de espacio (xs, sm, md, lg, xl, 2xs, 2xl, 3xl)."""
    return TOKENS['dark'][_resolve(_SPACE_ALIASES, role, 'space')]


def radius(role='radius'):
    """Devuelve el radio base o un radio con sufijo (radiusSm, radiusLg, radiusFull)."""
    return TOKENS['dark'][_resolve(_RADIUS_ALIASES, role, 'radius')]


def font(role='font'):
    """Devuelve una pila de fuentes."""
    return TOKENS['dark'][role]


def font_size(role='fontSize'):
    """Devuelve el tamano de fuente."""
    return TOKENS['dark'][_resolve(_FONT_SIZE_ALIASES, role, 'fontSize')]


def chart(index=1, theme='dark'):
    """Devuelve un color de la paleta categorica (indice 1-based)."""
    return TOKENS['chart'][theme][index - 1]


def roles(theme='dark'):
    """Devuelve todos los nombres de rol de un tema."""
    return list(TOKENS[theme].keys())


def all_tokens(theme='dark'):
    """Devuelve el diccionario completo de un tema."""
    return dict(TOKENS[theme])


__all__ = ['color', 'space', 'radius', 'font', 'font_size', 'chart', 'roles', 'all_tokens']
`;
}

/**
 * Detecta los stacks presentes en un proyecto y el archivo destino de tokens.
 * @param {string} projectDir - Directorio del proyecto
 * @returns {Array<{stack: string, file: string}>} Destinos
 */
export function detectTokenTargets(projectDir) {
  const has = (rel) => fs.existsSync(path.join(projectDir, rel));
  const targets = [];

  // Python: si hay pyproject/requirements/main.py, es Python (aunque tenga src/).
  const isPython = has('pyproject.toml') || has('requirements.txt') || has('main.py') || has('run.py');
  // Web: package.json o index.html (un src/ solo no alcanza).
  const isWeb = has('package.json') || has('index.html');

  if (isWeb && !isPython) {
    targets.push({ stack: 'web', file: TOKEN_TARGETS.web });
  }
  if (isPython) {
    targets.push({ stack: 'python', file: TOKEN_TARGETS.python });
  }
  if (has('go.mod')) {
    targets.push({ stack: 'go', file: TOKEN_TARGETS.go });
  }
  if (has('Cargo.toml') || has('src-tauri')) {
    targets.push({ stack: 'rust', file: TOKEN_TARGETS.rust });
  }

  // JSON: destino universal, siempre disponible (raiz del proyecto).
  targets.push({ stack: 'json', file: TOKEN_TARGETS.json });

  return targets;
}

/**
 * Conecta el archivo de tokens con las hojas de estilo del proyecto.
 *
 * Transformacion quirurgica:
 *  1. De cada bloque `:root` se retiran SOLO las variables de paleta que
 *     define el token file; las propias de la app se conservan.
 *  2. Se agrega el `@import` al principio del archivo (CSS exige que los
 *     imports precedan a las reglas; un `@import` en el medio se ignora).
 *  3. El bloque de modo claro se elimina solo si define paleta (si no,
 *     pisaria los tokens).
 *
 * @param {string} projectDir - Directorio del proyecto
 * @param {Object} tokens - Tokens resueltos
 * @param {Object} [options] - Opciones
 * @param {boolean} [options.dryRun=false] - No escribir
 * @param {string} [options.css] - CSS renderizado (para dry-run)
 * @returns {Array<{file: string, changes: string[], missing: string[]}>} Hojas tocadas
 */
export function wireCss(projectDir, tokens, options = {}) {
  const tokenFile = path.join(projectDir, TOKEN_TARGETS.web);
  // En dry-run el archivo no existe todavia: se usa el contenido renderizado.
  const tokenCss = options.css
    ?? (fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8') : renderCss(tokens));
  if (!tokenCss) return [];

  const paletteVars = new Set(
    [...tokenCss.matchAll(/(--g360-[a-z0-9-]+)\s*:/g)].map((match) => match[1])
  );

  const isStylesheet = (file) =>
    file.endsWith('.css') &&
    // Los archivos generados por la herramienta no se rewirian.
    !['g360-tokens.css', 'g360-tokens.tailwind.css'].includes(path.basename(file)) &&
    // Artefactos de build y galeria de plantillas: no se tocan.
    !file.split(path.sep).some((part) => ['g360', '_app', 'dist', 'build', 'out', '.svelte-kit', '.next'].includes(part));

  const stylesheets = walkFiles(projectDir, {
    maxFiles: 200,
    maxDepth: 4,
    filter: isStylesheet
  });

  // Variables definidas en cualquier parte del proyecto (para no falsos positivos).
  const definedAnywhere = new Set(paletteVars);
  for (const file of stylesheets) {
    const content = fs.readFileSync(file, 'utf8');
    for (const match of content.matchAll(/(--[a-z0-9-]+)\s*:/g)) definedAnywhere.add(match[1]);
  }

  const touched = [];

  for (const file of stylesheets) {
    const original = fs.readFileSync(file, 'utf8');
    if (!original.includes('--g360-')) continue;

    const importPath = `./${path
      .relative(path.dirname(file), tokenFile)
      .split(path.sep)
      .join('/')}`;

    let content = original;
    const changes = [];

    // 1. Retirar de cada :root las variables de paleta (las de la app quedan).
    content = content.replace(/:root\s*\{([^}]*)\}/g, (match, body) => {
      const kept = body
        .split(';')
        .filter((declaration) => {
          const name = declaration.match(/(--[a-z0-9-]+)\s*:/i)?.[1];
          return !name || !paletteVars.has(name);
        })
        .map((declaration) => declaration.trim())
        .filter(Boolean);

      if (kept.length === 0) {
        changes.push(':root de paleta eliminado');
        return '';
      }

      changes.push(`:root sin paleta (${kept.length} variable(s) propias conservadas)`);
      return `:root {\n  ${kept.join(';\n  ')};\n}`;
    });

    // 2. Modo claro: se elimina solo si define paleta.
    content = content.replace(
      /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root\s*\{([^}]*)\}\s*\}/g,
      (match, body) => {
        const definesPalette = [...body.matchAll(/(--g360-[a-z0-9-]+)\s*:/g)]
          .some((found) => paletteVars.has(found[1]));
        if (!definesPalette) return match;
        changes.push(':root de modo claro eliminado');
        return '';
      }
    );

    // 3. Import al principio del archivo (CSS exige imports antes de las reglas).
    if (!content.includes(`@import '${importPath}'`)) {
      const importStatement = `@import '${importPath}';`;
      const charset = content.match(/^@charset[^;]*;\s*/);
      const offset = charset ? charset[0].length : 0;
      content = content.slice(0, offset) + importStatement + '\n' + content.slice(offset);
      changes.push('@import agregado al inicio');
    }

    // 4. Variables usadas y no definidas ni en los tokens ni en el proyecto.
    const used = new Set(
      [...content.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1])
    );
    const missing = [...used].filter((name) => !definedAnywhere.has(name));
    if (missing.length > 0) changes.push(`sin definir: ${missing.join(', ')}`);

    if (content === original) continue;

    if (!options.dryRun) {
      fs.writeFileSync(file, content, 'utf8');
    }

    touched.push({ file: path.relative(projectDir, file), changes, missing });
  }

  return touched;
}
/**
 * Sincroniza los archivos que no pueden leer custom properties: el manifest
 * de la PWA y los meta theme-color del index.html.
 * @param {string} projectDir - Directorio del proyecto
 * @param {Object} tokens - Tokens resueltos
 * @returns {Array<{file: string, changes: string[]}>} Archivos tocados
 */
export function patchWebMeta(projectDir, tokens) {
  const touched = [];

  // --- manifest.json de la PWA ---
  const manifestPaths = ['public/manifest.json', 'manifest.json', 'src/manifest.json'];
  for (const rel of manifestPaths) {
    const manifestPath = path.join(projectDir, rel);
    if (!fs.existsSync(manifestPath)) continue;

    try {
      const manifest = fs.readJsonSync(manifestPath);
      const changes = [];

      if (manifest.theme_color && manifest.theme_color !== tokens.dark.accent) {
        changes.push(`theme_color ${manifest.theme_color} -> ${tokens.dark.accent}`);
        manifest.theme_color = tokens.dark.accent;
      }
      if (manifest.background_color && manifest.background_color !== tokens.dark.bg) {
        changes.push(`background_color ${manifest.background_color} -> ${tokens.dark.bg}`);
        manifest.background_color = tokens.dark.bg;
      }

      if (changes.length > 0) {
        fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
        touched.push({ file: rel, changes });
      }
    } catch {
      // Un manifest invalido no debe romper la emision de tokens.
    }
    break;
  }

  // --- index.html: meta theme-color ---
  const indexPath = path.join(projectDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    const original = fs.readFileSync(indexPath, 'utf8');
    const updated = original.replace(
      /<meta\s+name="theme-color"([^>]*?)content="#[0-9a-fA-F]{6}"([^>]*?)\/?>/g,
      (match, before, after) => {
        const isLight = /prefers-color-scheme:\s*light/i.test(before);
        const color = isLight ? tokens.light.accent : tokens.dark.accent;
        return `<meta name="theme-color"${before}content="${color}"${after}/>`;
      }
    );

    if (updated !== original) {
      fs.writeFileSync(indexPath, updated, 'utf8');
      touched.push({ file: 'index.html', changes: ['meta theme-color actualizado'] });
    }
  }

  return touched;
}

/**
 * Escribe los archivos de tokens del proyecto.
 * @param {string} projectDir - Directorio del proyecto
 * @param {Object} options - Opciones
 * @param {string} [options.skill] - Skill a aplicar
 * @param {string} [options.accentFamily] - Familia de acento
 * @param {boolean} [options.dryRun=false] - No escribir
 * @param {Object} [options.config] - Config de diseÃ±o precargada
 * @returns {{written: Array, tokens: Object, patched: Array}}
 */
export function writeTokens(projectDir, options = {}) {
  const tokens = resolveTokens(options);
  const targets = options.targets ?? detectTokenTargets(projectDir);
  const written = [];
  const notes = [];

  const renderers = {
    web: renderCss,
    python: renderPython,
    go: renderGo,
    rust: renderRust,
    json: renderJson
  };

  for (const target of targets) {
    const renderer = renderers[target.stack];
    if (!renderer) continue;

    const filePath = path.join(projectDir, target.file);
    const content = renderer(tokens);

    if (!options.dryRun) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, content, 'utf8');
    }

    written.push({ stack: target.stack, file: target.file, path: filePath });

    // Python: ademas de g360_tokens.py, emitir el helper funcional de UI.
    // Nunca toca ni crea g360_theme.py (legacy con clase G360Theme).
    if (target.stack === 'python' && !options.dryRun) {
      const uiThemePath = path.join(projectDir, PYTHON_UI_THEME);
      fs.mkdirSync(path.dirname(uiThemePath), { recursive: true });
      fs.writeFileSync(uiThemePath, renderPythonUiTheme(tokens), 'utf8');
      written.push({ stack: 'python', file: PYTHON_UI_THEME, path: uiThemePath });
    }
  }

  // Tailwind v4 es CSS-first: el tema se emite como bloque @theme aparte.
  // En v3 el proyecto usa tailwind.config.js y este archivo no aplica.
  const tailwindMajor = detectTailwindVersion(projectDir);
  if (tailwindMajor !== null && targets.some((item) => item.stack === 'web')) {
    if (tailwindMajor >= 4) {
      const tailwindPath = path.join(projectDir, TOKEN_TARGETS.tailwind);
      if (!options.dryRun) {
        fs.mkdirSync(path.dirname(tailwindPath), { recursive: true });
        fs.writeFileSync(tailwindPath, renderTailwindTheme(tokens), 'utf8');
      }
      written.push({
        stack: 'tailwind',
        file: TOKEN_TARGETS.tailwind,
        path: tailwindPath,
        note: 'Tailwind v4: importar despues de "tailwindcss"'
      });
    } else {
      notes.push(
        `Tailwind v${tailwindMajor}: el tema va en tailwind.config.js (no se emite @theme)`
      );
    }
  }

  // Manifest PWA y theme-color: no pueden leer custom properties.
  let patched = [];
  if (targets.some((target) => target.stack === 'web')) {
    if (options.dryRun) {
      patched = [];
    } else {
      patched = patchWebMeta(projectDir, tokens);
    }
  }

  // Conectar el token file con las hojas de estilo del proyecto.
  let wired = [];
  if (options.wireCss && targets.some((target) => target.stack === 'web')) {
    wired = wireCss(projectDir, tokens, { dryRun: options.dryRun, css: renderCss(tokens) });
  }

  return { written, tokens, patched, wired, notes };
}

/**
 * Lee el skill.json de un proyecto (si existe) para heredar skill y acento.
 * @param {string} projectDir - Directorio del proyecto
 * @returns {{skill: string|null, accentFamily: string|null}}
 */
export function readProjectSkill(projectDir) {
  for (const rel of ['skill.json', 'src/core/skill.json']) {
    const filePath = path.join(projectDir, rel);
    if (!fs.existsSync(filePath)) continue;
    try {
      const skill = fs.readJsonSync(filePath);
      return {
        skill: skill.skill ?? skill.name ?? null,
        accentFamily: skill.accentFamily ?? null,
        colors: skill.colors ?? null,
        theme: skill.theme ?? null
      };
    } catch {
      return { skill: null, accentFamily: null, colors: null, theme: null };
    }
  }
  return { skill: null, accentFamily: null, colors: null, theme: null };
}

/**
 * kebab-case para nombres CSS.
 * @param {string} value - Nombre del rol
 * @returns {string}
 */
function kebab(value) {
  return value.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * Nombre de constante Go.
 * @param {string} role - Nombre del rol
 * @returns {string}
 */
function goConst(role) {
  const pascal = role.charAt(0).toUpperCase() + role.slice(1);
  return pascal.replace(/[A-Z]/g, (letter) => letter);
}

/**
 * Nombre de constante Rust.
 * @param {string} role - Nombre del rol
 * @returns {string}
 */
function rustConst(role) {
  return role.replace(/[A-Z]/g, (letter) => `_${letter.toUpperCase()}`);
}

export default {
  resolveTokens,
  renderCss,
  renderPython,
  renderGo,
  renderRust,
  renderJson,
  renderPythonUiTheme,
  detectTokenTargets,
  writeTokens,
  readProjectSkill,
  loadDesignConfig,
  TOKEN_ROLES,
  TOKEN_TARGETS,
  PYTHON_UI_THEME
};
