import fs from 'fs-extra';
import path from 'path';

/* ------------------------------------------------------------------ */
/*  g360 lint design — motor de lint de diseño                        */
/*                                                                    */
/*  Detecta colores literales (hex 3/4/6/8, rgb(a)(, hsl(a)(, colores
    nombrados CSS) fuera de los tokens de G360, y "px magicos" en
    propiedades de espacio (padding/margin/gap/font-size/border-radius)
    cuando no estan envueltos en var() ni en la allowlist de valores.
    Exporta funciones puras + un runner inyectable para usarlo como
    motor del corpus metrico (conteo de criticos por repo). */
/* ------------------------------------------------------------------ */

/** Extensiones por stack (sin node_modules|dist|build|target|.g360). */
export const DESIGN_LINT_GLOBS = [
  '**/*.css',
  '**/*.svelte',
  '**/*.astro',
  '**/*.{jsx,tsx,js,ts}',
  '**/*.py',
  '**/*.rs',
  '**/*.go',
];

/** Carpetas excluidas siempre. */
export const DESIGN_LINT_EXCLUDE_DIRS = [
  'node_modules',
  'dist',
  'build',
  'target',
  '.g360',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.git',
  '.next',
  '.svelte-kit',
  '.nuxt',
  '.output',
  '.cache',
  '.parcel-cache',
  '.turbo',
  'coverage',
];

/** Nombres de colores CSS (lista fija, documented). Se excluyen transparent/currentColor/inherit (valores permitidos por el navegador). */
export const CSS_NAMED_COLORS = new Set([
  'aliceblue','antiquewhite','aqua','aquamarine','azure','beige','bisque','black','blanchedalmond',
  'blue','blueviolet','brown','burlywood','cadetblue','chartreuse','chocolate','coral','cornflowerblue',
  'cornsilk','crimson','cyan','darkblue','darkcyan','darkgoldenrod','darkgray','darkgreen','darkgrey',
  'darkkhaki','darkmagenta','darkolivegreen','darkorange','darkorchid','darkred','darksalmon','darkseagreen',
  'darkslateblue','darkslategray','darkslategrey','darkturquoise','darkviolet','deeppink','deepskyblue',
  'dimgray','dimgrey','dodgerblue','firebrick','floralwhite','forestgreen','fuchsia','gainsboro','ghostwhite',
  'gold','goldenrod','gray','green','greenyellow','grey','honeydew','hotpink','indianred','indigo','ivory',
  'khaki','lavender','lavenderblush','lawngreen','lemonchiffon','lightblue','lightcoral','lightcyan',
  'lightgoldenrodyellow','lightgray','lightgreen','lightgrey','lightpink','lightsalmon','lightseagreen',
  'lightskyblue','lightslategray','lightslategrey','lightsteelblue','lightyellow','lime','limegreen',
  'linen','magenta','maroon','mediumaquamarine','mediumblue','mediumorchid','mediumpurple','mediumseagreen',
  'mediumslateblue','mediumspringgreen','mediumturquoise','mediumvioletred','midnightblue','mintcream',
  'mistyrose','moccasin','navajowhite','navy','oldlace','olive','olivedrab','orange','orangered','orchid',
  'palegoldenrod','palegreen','paleturquoise','palevioletred','papayawhip','peachpuff','peru','pink','plum',
  'powderblue','purple','red','rosybrown','royalblue','saddlebrown','salmon','sandybrown','seagreen','seashell',
  'sienna','silver','skyblue','slateblue','slategray','slategrey','snow','springgreen','steelblue','tan',
  'teal','thistle','tomato','turquoise','violet','wheat','white','whitesmoke','yellow','yellowgreen',
]);

/** Propiedades de color cuyo valor custom property debe empezar con --g360-. */
export const COLOR_PROPS = new Set([
  'background','background-color','background-image','border','border-color',
  'border-top-color','border-right-color','border-bottom-color','border-left-color',
  'outline-color','color','fill','stroke','caret-color','text-decoration-color',
]);

/** Propiedades donde px crudo fuera de var()/allowlist es importante. */
export const PX_PROPS = new Set([
  'padding','padding-top','padding-right','padding-bottom','padding-left',
  'margin','margin-top','margin-right','margin-bottom','margin-left',
  'gap','font-size','border-radius','border-top-left-radius','border-top-right-radius',
  'border-bottom-right-radius','border-bottom-left-radius',
]);

/** Valores permitidos (allowlist de valores). */
export const ALLOWED_VALUES = new Set(['0', '1px', '50%', '100%', 'auto']);

/** Regex: color hex 3/4/6/8 (con # opcional al inicio de token/valor). */
const HEX_RE = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

/** Regex: rgb/rgba/hsl/hsla. */
const RGB_RE = /(?:rgba?|hsla?)\(\s*[^)]*\)/gi;

/** Regex: var(--..., fallback) — captura el fallback. */
const VAR_FALLBACK_RE = /var\(\s*--[a-zA-Z0-9_-]+(?:\s*,\s*)?([^)]*)\)/gi;

/** Regex: colores nombrados como palabra entera. */
const NAMED_COLOR_RE = /\b([A-Za-z][A-Za-z]+)\b/g;

/** Regex: custom property --g360-... */
const G360_VAR_RE = /var\(\s*--g360-[a-zA-Z0-9_-]+/;

/** Regex: var(...) cualquier custom property. */
const ANY_VAR_RE = /var\(\s*--[a-zA-Z0-9_-]+/g;

/** Regex: px crudo (numero + px no dentro de var). */
const RAW_PX_RE = /\b(\d+(?:\.\d+)?)px\b/g;

/** Regex: calc(...). */
const CALC_RE = /calc\s*\([^)]*\)/gi;

/** Regex: valor entre comillas (para no analizar dentro de strings). */
const QUOTED_RE = /(["'])(?:(?=(\\?))\2.)*?\1/g;

/** Nivel de severidad. */
export const SEVERITY = { CRITICAL: 'critical', IMPORTANT: 'important' };

/** Ejecuta .test() sobre un regex con flag g sin que lastIndex contamine llamadas subsiguientes. */
function testRe(re, str) {
  re.lastIndex = 0;
  return re.test(str);
}

/** Ejecuta .matchAll() sobre un regex con flag g sin que lastIndex contamine llamadas subsiguientes. */
function matchAllRe(re, str) {
  re.lastIndex = 0;
  return str.matchAll(re);
}

/**
 * Lee el archivo design-lint.allow y devuelve {paths: string[], configErrors: string[]}.
 * Wildcards (asterisco o doble asterisco) -> error de configuracion (no se aplica).
 * @param {string} projectDir
 * @returns {{paths: string[], configErrors: string[]}}
 */
export function readAllowlist(projectDir) {
  const allowFile = path.join(projectDir, 'design-lint.allow');
  const paths = [];
  const configErrors = [];
  if (!fs.existsSync(allowFile)) return { paths, configErrors };
  const content = fs.readFileSync(allowFile, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.includes('*')) {
      configErrors.push(`design-lint.allow: wildcard no permitido en "${line}"`);
      continue;
    }
    paths.push(line);
  }
  return { paths, configErrors };
}

/**
 * Indica si una ruta relativa está exenta (artefacto generado por g360 tokens)
 * o allowlisted (literal o prefijo).
 * @param {string} relPath
 * @param {Object} ctx - {exemptPaths: string[], allowPaths: string[]}
 * @returns {boolean}
 */
function isExemptOrAllowed(relPath, ctx) {
  const { exemptPaths, allowPaths } = ctx;
  const normalized = relPath.split(path.sep).join('/');
  for (const ex of exemptPaths) {
    const exNorm = ex.split(path.sep).join('/');
    if (normalized === exNorm || normalized.startsWith(exNorm + '/')) return true;
  }
  for (const allowed of allowPaths) {
    const allowedNorm = allowed.split(path.sep).join('/').replace(/\/+$/, '');
    if (normalized === allowedNorm || normalized.startsWith(allowedNorm + '/')) return true;
  }
  return false;
}

/**
 * Determina si un valor de custom property (dentro de var(...)) empieza con --g360-.
 * @param {string} value
 * @returns {boolean}
 */
function isG360Var(value) {
  return testRe(G360_VAR_RE, value);
}

/**
 * Determina si un valor es un token (var(--g360-...)) o valor permitido.
 * @param {string} value
 * @returns {boolean}
 */
function isAllowedValue(value) {
  const trimmed = value.trim();
  if (ALLOWED_VALUES.has(trimmed)) return true;
  if (testRe(CALC_RE, trimmed)) return true;
  if (isG360Var(trimmed)) return true;
  return false;
}

/**
 * Elimina bloques de comentarios CSS (inicio-fin de bloque) para no falsos positivos.
 * @param {string} css
 * @returns {string}
 */
function stripComments(css) {
  return css.replace(new RegExp('\\/\\*[\\s\\S]*?\\*\\/', 'g'), '');
}

/**
 * Elimina strings (entre comillas) para no analizar colores dentro.
 * @param {string} css
 * @returns {string}
 */
function stripStrings(css) {
  // m es el match completo (con comillas). Mantener las comillas en los bordes y
  // rellenar el interior con espacios para preservar longitudes y números de línea.
  return css.replace(QUOTED_RE, (m) => m[0] + ' '.repeat(m.length - 2) + m[m.length - 1]);
}

/**
 * Evalua un valor de propiedad CSS para decidir findings.
 * Devuelve [{severity, rule, message}].
 * @param {string} prop
 * @param {string} value
 * @param {number} line
 * @returns {Array<{severity, rule, message}>}
 */
export function evaluateValue(prop, value, line) {
  const findings = [];

  // Quitar comentarios/strings del valor (defensivo).
  const clean = stripStrings(stripComments(value));

  // Colores nombrados + hex + rgb/rgba/hsl/hsla como valor literal directo.
  const colorCandidates = [];

  // Hex.
  for (const match of matchAllRe(HEX_RE, clean)) {
    colorCandidates.push({ text: match[0], index: match.index });
  }

  // rgb/rgba/hsl/hsla.
  for (const match of matchAllRe(RGB_RE, clean)) {
    colorCandidates.push({ text: match[0], index: match.index });
  }

  // Colores nombrados: palabra entera que coincida con la lista (evitar
  // transparent/currentColor/inherit y palabras comunes de CSS). El valor ya
  // vino separado del "prop:" por el parser, así que un nombre de color como
  // valor completo es un literal.
  for (const match of matchAllRe(NAMED_COLOR_RE, clean)) {
    const name = match[1].toLowerCase();
    if (CSS_NAMED_COLORS.has(name) && !['transparent', 'currentcolor', 'inherit'].includes(name)) {
      colorCandidates.push({ text: match[0], index: match.index });
    }
  }

  for (const { text } of colorCandidates) {
    findings.push({
      severity: SEVERITY.CRITICAL,
      rule: 'no-literal-color',
      message: `Color literal "${text}" en "${prop}: ${value}"`,
      line,
    });
  }

  // var(--x, #fff): el fallback literal cuenta como crítico salvo que sea
  // otro token o valor permitido.
  for (const match of matchAllRe(VAR_FALLBACK_RE, clean)) {
    const full = match[0];
    const fallback = (match[1] ?? '').trim();
    if (!fallback) continue;
    // Si el fallback empieza con var(--g360-) u otro var(), es otro token.
    if (testRe(ANY_VAR_RE, fallback)) continue;
    if (isAllowedValue(fallback)) continue;
    // Si el fallback contiene un color literal, ya se reportó arriba; si no,
    // es un valor no permitido (p. ej. un numero px crudo) -> importante en prop de color.
    const hasColor = testRe(HEX_RE, fallback) || testRe(RGB_RE, fallback) || testRe(NAMED_COLOR_RE, fallback);
    if (!hasColor && COLOR_PROPS.has(prop)) {
      findings.push({
        severity: SEVERITY.CRITICAL,
        rule: 'no-literal-color',
        message: `Fallback literal de var() en "${prop}: ${value}"`,
        line,
      });
    }
  }

  return findings;
}

/**
 * Analiza una regla CSS (prop: valor) dentro de un bloque de estilo.
 * @param {string} prop
 * @param {string} value
 * @param {number} line
 * @returns {Array<{severity, rule, message}>}
 */
export function analyzeDeclaration(prop, value, line) {
  const findings = [];

  // (b) Propiedad de color con custom property que no empieza con --g360-.
  if (COLOR_PROPS.has(prop)) {
    const varMatches = [...matchAllRe(ANY_VAR_RE, value)];
    for (const m of varMatches) {
      const varToken = m[0];
      const inner = varToken.slice('var('.length, -1);
      const name = inner.split(',')[0].trim();
      if (!name.startsWith('--g360-')) {
        findings.push({
          severity: SEVERITY.IMPORTANT,
          rule: 'non-g360-color-var',
          message: `Propiedad de color "${prop}" usa "${varToken}" (no es token --g360-*)`,
          line,
        });
      }
    }
    findings.push(...evaluateValue(prop, value, line));
  }

  // (a) px crudo en padding|margin|gap|font-size|border-radius fuera de var()/allowlist.
  if (PX_PROPS.has(prop)) {
    const cleanValue = stripStrings(stripComments(value));
    // Si el valor esta completamente envuelto en var(...) o es permitido, ok.
    const trimmed = cleanValue.trim();
    if (isAllowedValue(trimmed)) return findings;
    if (testRe(ANY_VAR_RE, trimmed) && !RAW_PX_RE.test(trimmed.replace(/var\([^)]*\)/g, ''))) return findings;

    for (const match of matchAllRe(RAW_PX_RE, cleanValue)) {
      // Verificar que el px no esté dentro de un var().
      const before = cleanValue.slice(0, match.index);
      const openVars = (before.match(/var\(/g) ?? []).length;
      const closeVars = (before.match(/\)/g) ?? []).length;
      if (openVars > closeVars) continue; // dentro de var()
      findings.push({
        severity: SEVERITY.IMPORTANT,
        rule: 'no-raw-px',
        message: `px crudo "${match[0]}" en "${prop}: ${value}" (usar var(--g360-*) o valor permitido)`,
        line,
      });
    }
  }

  return findings;
}

/**
 * Parsea bloques de estilo CSS (incluidos <style> y style="...") y devuelve
 * declaraciones {prop, value, line}.
 * @param {string} css
 * @param {number} baseLine
 * @returns {Array<{prop, value, line}>}
 */
function parseStyleDeclarations(css, baseLine = 1) {
  const declarations = [];
  const lines = css.split(/\r?\n/);
  let inBlock = false;
  let currentLine = baseLine;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    currentLine = baseLine + i;

    // Detectar apertura de bloque CSS o <style ...>
    if (!inBlock) {
      if (/<style\b[^>]*>/i.test(line)) { inBlock = true; }
      // Bloque CSS: selector {
      const brace = line.indexOf('{');
      if (brace !== -1) { inBlock = true; }
    } else {
      // Cierre de bloque </style> o }
      if (/<\/style>/i.test(line)) { inBlock = false; }
      const closeBrace = line.indexOf('}');
      if (closeBrace !== -1) { inBlock = false; }
    }

    // Declaraciones prop: valor (dentro y fuera de bloques, para aceptar
    // reglas sueltas como "background: #0b1220;" sin llaves envolventes).
    // Se quitan los atributos style="..." / style='...' para no re-detectar
    // sus propiedades (el parser de estilos inline las maneja aparte).
    const lineForDecls = line.replace(/style\s*=\s*(["'])(.*?)\1/gi, ' ');
    const declMatches = lineForDecls.matchAll(/([a-zA-Z-]+)\s*:\s*([^;}]*)/g);
    for (const m of declMatches) {
      declarations.push({
        prop: m[1].trim().toLowerCase(),
        value: m[2].trim(),
        line: currentLine,
      });
    }

    // Estilos inline style="prop: valor; prop: valor" dentro de HTML/JSX/etc.
    const inlineMatches = line.matchAll(/style\s*=\s*(["'])(.*?)\1/gi);
    for (const m of inlineMatches) {
      const inlineValue = m[2];
      const inlineDecls = inlineValue.matchAll(/([a-zA-Z-]+)\s*:\s*([^;]*)/g);
      for (const dm of inlineDecls) {
        declarations.push({
          prop: dm[1].trim().toLowerCase(),
          value: dm[2].trim(),
          line: currentLine,
        });
      }
    }
  }

  return declarations;
}

/**
 * Analiza el contenido de un archivo segun su extension y devuelve findings.
 * @param {string} content
 * @param {string} ext
 * @param {number} baseLine
 * @returns {Array<{severity, rule, message, line}>}
 */
export function analyzeContent(content, ext, baseLine = 1) {
  const findings = [];

  if (ext === '.py') {
    // Python: ft.Text(color="#00d084") -> crítico; theme.color("text") -> ok.
    // Cualquier color literal (hex/nombrado/rgb) asignado a color= o bg= es crítico.
    const colorAssignRe = /(?:color|bg|background|fill|stroke)\s*=\s*(["'])(.*?)\1/gi;
    for (const match of content.matchAll(colorAssignRe)) {
      const value = match[2];
      if (testRe(HEX_RE, value) || testRe(RGB_RE, value)) {
        const line = content.slice(0, match.index).split(/\r?\n/).length;
        findings.push({
          severity: SEVERITY.CRITICAL,
          rule: 'no-literal-color',
          message: `Color literal "${value}" asignado a "${match[1]}" en Python`,
          line,
        });
      }
    }
    // theme.color("text") / g360_theme.color(...) -> ok, no se reporta.
    return findings;
  }

  if (ext === '.rs' || ext === '.go') {
    // Rust/Go: hex en strings o constantes de color.
    for (const match of matchAllRe(HEX_RE, content)) {
      const line = content.slice(0, match.index).split(/\r?\n/).length;
      findings.push({
        severity: SEVERITY.CRITICAL,
        rule: 'no-literal-color',
        message: `Color literal hex "${match[0]}"`,
        line,
      });
    }
    return findings;
  }

  // CSS / Svelte / Astro / JS / TS / JSX / TSX: parsear bloques de estilo.
  const cleaned = stripComments(content);
  const declarations = parseStyleDeclarations(cleaned, baseLine);
  for (const decl of declarations) {
    findings.push(...analyzeDeclaration(decl.prop, decl.value, decl.line));
  }

  return findings;
}

/**
 * Devuelve los archivos a lintar segun globs del stack, excluyendo
 * node_modules|dist|build|target|.g360 y exentos (artefactos generados).
 * @param {string} projectDir
 * @param {Object} ctx - {exemptPaths: string[], allowPaths: string[]}
 * @returns {string[]} rutas absolutas
 */
function collectFiles(projectDir, ctx) {
  const files = [];
  const exts = ['.css', '.svelte', '.astro', '.jsx', '.tsx', '.js', '.ts', '.py', '.rs', '.go'];

  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (DESIGN_LINT_EXCLUDE_DIRS.includes(entry.name)) continue;
        walk(full);
      } else {
        const ext = path.extname(entry.name);
        if (!exts.includes(ext)) continue;
        const rel = path.relative(projectDir, full);
        if (isExemptOrAllowed(rel, ctx)) continue;
        files.push(full);
      }
    }
  }

  walk(projectDir);
  return files;
}

/**
 * Runner del linter de diseño. Inyectable: recibe fsLike para tests/métricas.
 * @param {string} projectDir
 * @param {Object} options - {strict?: boolean, fsLike?: Object}
 * @returns {{findings: Array, summary: {critical, important, files}, configErrors: string[], exitCode: number}}
 */
export function runDesignLint(projectDir, options = {}) {
  const { strict = false, fsLike } = options;
  const { paths: allowPaths, configErrors } = readAllowlist(projectDir);

  // Exentos: artefactos generados por g360 tokens (TOKEN_TARGETS + json + theme py).
  const exemptPaths = [
    'src/styles/g360-tokens.css',
    'src/styles/g360-tokens.tailwind.css',
    'src/core/g360_tokens.py',
    'internal/theme/tokens.go',
    'src-tauri/src/theme.rs',
    'g360-tokens.json',
    'src/core/g360_ui_theme.py',
  ];

  const ctx = { exemptPaths, allowPaths };
  const files = collectFiles(projectDir, ctx);

  const findings = [];
  for (const file of files) {
    const content = fsLike ? fsLike.readFileSync(file, 'utf8') : fs.readFileSync(file, 'utf8');
    const rel = path.relative(projectDir, file).split(path.sep).join('/');
    const ext = path.extname(file);
    const fileFindings = analyzeContent(content, ext);
    for (const f of fileFindings) {
      findings.push({ file: rel, ...f });
    }
  }

  const critical = findings.filter((f) => f.severity === SEVERITY.CRITICAL);
  const important = findings.filter((f) => f.severity === SEVERITY.IMPORTANT);
  const exitCode = critical.length > 0 || (strict && important.length > 0) ? 1 : 0;

  return {
    findings,
    summary: { files: files.length, critical: critical.length, important: important.length },
    configErrors,
    exitCode,
  };
}

export default {
  DESIGN_LINT_GLOBS,
  DESIGN_LINT_EXCLUDE_DIRS,
  CSS_NAMED_COLORS,
  COLOR_PROPS,
  PX_PROPS,
  ALLOWED_VALUES,
  SEVERITY,
  readAllowlist,
  analyzeContent,
  analyzeDeclaration,
  evaluateValue,
  parseStyleDeclarations,
  collectFiles,
  runDesignLint,
};
