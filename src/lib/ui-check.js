/**
 * @file ui-check.js
 * @description Núcleo de g360 ui check: validación de manifiesto ui-states,
 * nombres de shots, lista de combos esperados y comparación shots vs golden
 * con comparePng. Puro, inyección de dependencias (fs-like), sin deps nuevas.
 *
 * Diseño DI: las funciones que tocan disco reciben un objeto `fsLike`
 * (por defecto el fs real de node) para que los tests no mocken fs.
 */

import Ajv from 'ajv';
import { existsSync, readFileSync, copyFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { comparePng, PngDiffError } from './png-diff.js';
import { validateContrast } from './color-contrast.js';
import { resolveTokens, readProjectSkill } from './token-generator.js';
import { detectFletEntry } from './flet-capture.js';

const SCHEMA_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'schemas', 'ui-states.schema.json');

/** Nombres de estado válidos. */
export const VALID_STATES = ['data', 'loading', 'empty', 'error'];

/** Temas válidos. */
export const VALID_THEMES = ['dark', 'light'];

/** Viewports válidos (orden determinista). */
export const VALID_VIEWPORTS = ['desktop', 'mobile'];

/** Esquemas prohibidos en route (same-origin relativo). */
const FORBIDDEN_SCHEMES = ['http:', 'https:', 'file:', 'javascript:', 'data:'];

/** Códigos de salida del comando ui check. */
export const EXIT_OK = 0;
export const EXIT_GATE = 1;
export const EXIT_TOOL = 2;

/** Ruta relativa por defecto del manifiesto ui-states. */
export const DEFAULT_MANIFEST_PATH = '.g360/ui-states.json';

/** Shots dir y goldens dir por defecto dentro del proyecto. */
export const DEFAULT_SHOTS_DIR = '.g360/shots';
export const DEFAULT_GOLDENS_DIR = '.g360/golden';

/** Nombre del spec de Playwright que el repo debe declarar. */
export const PLAYWRIGHT_SPEC = 'e2e/g360-ui.spec.ts';

/** Claves de entorno mínimas del SO (mínimos, no secretos). */
const MIN_ENV = (() => {
  const env = {};
  if (process.platform === 'win32') {
    env.SystemRoot = process.env.SystemRoot;
    env.PATH = process.env.PATH;
    env.PATHEXT = process.env.PATHEXT;
    env.TEMP = process.env.TEMP;
    env.TMP = process.env.TMP;
    env.USERPROFILE = process.env.USERPROFILE;
  } else {
    env.PATH = process.env.PATH;
    env.HOME = process.env.HOME;
  }
  return env;
})();

/**
 * Compila el esquema JSON con AJV (una sola vez por módulo).
 * @returns {Function} validador compilado de AJV.
 */
function compileSchema() {
  const ajv = new Ajv({ allErrors: true, strict: false });
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  return ajv.compile(schema);
}

let compiledSchema;

/**
 * Objeto fs-like real (por defecto de checkShots y runCheck).
 */
const REAL_FS = {
  existsSync: (p) => existsSync(p),
  readFileSync: (p) => readFileSync(p),
  readJsonSync: (p) => JSON.parse(readFileSync(p, 'utf8')),
  copyFileSync: (src, dest) => copyFileSync(src, dest),
  pathJoin: (...parts) => join(...parts),
};

/**
 * Valida un manifiesto contra el esquema JSON + chequeos propios.
 * Chequeos propios: route relativa same-origin (sin scheme, sin .., sin
 * absoluta), nombres de estado/tema/viewport saneados, maxDiffRatio en rango.
 * @param {Object} data - contenido del manifiesto ui-states.json.
 * @returns {{valid: boolean, errors: string[]}}
 */
export function validateManifest(data) {
  const errors = [];

  if (!compiledSchema) compiledSchema = compileSchema();
  const schemaValid = compiledSchema(data);
  if (!schemaValid) {
    for (const err of compiledSchema.errors ?? []) {
      errors.push(`schema: ${err.message} (${err.instancePath || 'root'})`);
    }
  }

  // Chequeos propios sobre route (misma política que el adaptador web).
  if (data && Array.isArray(data.states)) {
    for (const state of data.states) {
      if (state.route !== undefined && state.route !== null && state.route !== '') {
        const routeErr = validarRoute(state.route);
        if (routeErr) errors.push(`state "${state.name}": ${routeErr}`);
      }
    }
  }

  // maxDiffRatio rango hard cap (el schema ya limita, pero lo reafirmamos).
  if (data && data.maxDiffRatio !== undefined) {
    if (typeof data.maxDiffRatio !== 'number' || !Number.isFinite(data.maxDiffRatio)) {
      errors.push('maxDiffRatio debe ser un número finito');
    } else if (data.maxDiffRatio < 0 || data.maxDiffRatio > 0.01) {
      errors.push('maxDiffRatio debe estar entre 0 y 0.01');
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Valida que una route sea relativa same-origin: rechaza esquemas
 * (http:, file:, javascript:, ...), rutas absolutas y segmentos ..
 * @param {string} route
 * @returns {string|null} mensaje de error o null si es válida.
 */
function validarRoute(route) {
  if (typeof route !== 'string' || route === '') {
    return 'route debe ser una cadena no vacía';
  }
  const lower = route.toLowerCase();
  for (const scheme of FORBIDDEN_SCHEMES) {
    if (lower.startsWith(scheme)) {
      return `route con esquema prohibido "${scheme}"`;
    }
  }
  if (route.startsWith('/') || route.startsWith('\\')) {
    return 'route no puede ser absoluta';
  }
  const segments = route.split(/[\\/]/);
  for (const seg of segments) {
    if (seg === '..') {
      return 'route no puede contener segmentos ".."';
    }
  }
  if (segments.includes('.')) {
    return 'route no puede contener segmentos "."';
  }
  return null;
}

/**
 * Sanitiza un fragmento de nombre de archivo a [a-z0-9._-].
 * @param {string} value
 * @returns {string}
 */
function sanitizeName(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9._-]/g, '-');
}

/**
 * Nombre de archivo de shot determinista y saneado.
 * Formato: estado--tema--viewport.png (ej. data--dark--desktop.png).
 * @param {string} state
 * @param {string} theme
 * @param {string} viewport
 * @returns {string}
 */
export function shotName(state, theme, viewport) {
  return `${sanitizeName(state)}--${sanitizeName(theme)}--${sanitizeName(viewport)}.png`;
}

/**
 * Lista de combinaciones esperadas {state, theme, viewport, file} a partir
 * del manifiesto. Orden determinista: themes exteriores, estados, viewports.
 * @param {Object} manifest
 * @returns {Array<{state, theme, viewport, file}>}
 */
export function expectedShots(manifest) {
  const shots = [];
  for (const theme of manifest.themes) {
    for (const state of manifest.states) {
      for (const viewport of VALID_VIEWPORTS) {
        shots.push({
          state: state.name,
          theme,
          viewport,
          file: shotName(state.name, theme, viewport),
        });
      }
    }
  }
  return shots;
}

/**
 * Compara un shot contra su golden usando comparePng.
 * @param {Object} fsLike
 * @param {string} shotsDir
 * @param {string} goldensDir
 * @param {Object} shot - {state, theme, viewport, file}
 * @param {number} maxDiffRatio
 * @returns {{state, theme, viewport, file, status, ratio?, diffPixels?, totalPixels?, updated?: boolean}}
 */
function compararShot(fsLike, shotsDir, goldensDir, shot, maxDiffRatio) {
  const shotPath = fsLike.pathJoin(shotsDir, shot.file);
  const goldenPath = fsLike.pathJoin(goldensDir, shot.file);
  const base = {
    state: shot.state,
    theme: shot.theme,
    viewport: shot.viewport,
    file: shot.file,
  };

  if (!fsLike.existsSync(shotPath)) {
    return { ...base, status: 'missing-shot' };
  }

  if (!fsLike.existsSync(goldenPath)) {
    return { ...base, status: 'missing-golden' };
  }

  const shotBuf = fsLike.readFileSync(shotPath);
  const goldenBuf = fsLike.readFileSync(goldenPath);

  let ratio;
  try {
    ratio = comparePng(shotBuf, goldenBuf);
  } catch (err) {
    // Propaga PngDiffError tipado para que el comando mapee a exit 2.
    throw err;
  }

  const ok = ratio.ratio <= maxDiffRatio;
  return {
    ...base,
    status: ok ? 'ok' : 'diff',
    ratio: Number(ratio.ratio.toFixed(6)),
    diffPixels: ratio.diffPixels,
    totalPixels: ratio.totalPixels,
  };
}

/**
 * Chequea todos los shots esperados contra sus goldens.
 *
 * Reglas:
 * - shot faltante -> status 'missing-shot' (fail).
 * - golden faltante -> 'missing-golden' (fail), salvo update=true que copia
 *   shot->golden con fs.copyFileSync y marca `updated: true`.
 * - con ambos -> ratio vs maxDiffRatio; 'ok' o 'diff'.
 * - Con update=true NO borra goldens existentes ajenos; solo crea/overwrite
 *   de los esperados. Documentado: --update nunca borra goldens no esperados.
 * - Errores de PNG no soportado (PngDiffError) se propagan tipados.
 *
 * @param {string} projectDir
 * @param {Object} manifest
 * @param {Object} [options] - {maxDiffRatio?, update?}
 * @returns {{ok: boolean, results: Array, updated: Array<{state,theme,viewport,file}>}}
 */
export function checkShots(projectDir, manifest, { maxDiffRatio = 0.002, update = false } = {}) {
  const fsLike = REAL_FS;
  const shotsDir = join(projectDir, '.g360', 'shots');
  const goldensDir = join(projectDir, '.g360', 'golden');
  const shots = expectedShots(manifest);
  const results = [];
  const updated = [];
  let ok = true;

  for (const shot of shots) {
    try {
      const res = compararShot(fsLike, shotsDir, goldensDir, shot, maxDiffRatio);
      if (res.status === 'missing-golden' && update) {
        const shotPath = fsLike.pathJoin(shotsDir, shot.file);
        const goldenPath = fsLike.pathJoin(goldensDir, shot.file);
        fsLike.copyFileSync(shotPath, goldenPath);
        updated.push({
          state: shot.state,
          theme: shot.theme,
          viewport: shot.viewport,
          file: shot.file,
        });
        results.push({ ...res, status: 'updated', updated: true });
        continue;
      }
      results.push(res);
      if (res.status !== 'ok') ok = false;
    } catch (err) {
      if (err instanceof PngDiffError) throw err;
      ok = false;
      results.push({
        state: shot.state,
        theme: shot.theme,
        viewport: shot.viewport,
        file: shot.file,
        status: 'error',
        error: String(err),
      });
    }
  }

  return { ok, results, updated };
}

/* ========================================================================
   Orquestación de `g360 ui check` (adaptadores inyectables)
   ======================================================================== */

/**
 * Resuelve el manifiesto ui-states.json del proyecto.
 * @param {Object} fsLike
 * @param {string} projectDir
 * @param {string} manifestPath
 * @returns {{manifest: Object, path: string}|{error: string}}
 */
export function resolveManifest(fsLike, projectDir, manifestPath) {
  const manifestPathAbs = resolve(projectDir, manifestPath);
  if (!fsLike.existsSync(manifestPathAbs)) {
    return { error: `Manifiesto ui-states no encontrado: ${manifestPathAbs}. Corré 'g360 ui init' para crearlo.` };
  }
  let manifest;
  try {
    manifest = fsLike.readJsonSync(manifestPathAbs);
  } catch (err) {
    return { error: `Manifiesto ui-states inválido (JSON): ${manifestPathAbs} (${String(err)})` };
  }
  return { manifest, path: manifestPathAbs };
}

/**
 * Adaptador Flet: por cada combo esperado llama captureFletApp inyectado.
 * @param {Object} opts { captureFletApp, projectDir, manifest, shotsDir, uiState, theme, viewport, readyTimeout }
 * @returns {Promise<Array<{state, theme, viewport, file, status, error?}>>}
 */
export async function runFletAdapter({
  captureFletApp,
  projectDir,
  manifest,
  shotsDir,
  entryOverride = null,
  readyTimeout = null,
  mode = 'desktop',
}) {
  const results = [];
  if (typeof captureFletApp !== 'function') {
    throw new Error('Adaptador Flet: captureFletApp no es una función');
  }

  const entry = detectFletEntry(projectDir, entryOverride);
  if (!entry) {
    throw new Error(
      `Adaptador Flet: no se encontró entrypoint Flet (main.py o src/main.py) en ${projectDir}. Usá --entry <archivo.py>.`
    );
  }

  for (const theme of manifest.themes) {
    for (const state of manifest.states) {
      for (const viewport of VALID_VIEWPORTS) {
        const file = shotName(state.name, theme, viewport);
        const output = join(shotsDir, file);
        const res = await captureFletApp({
          entry,
          output,
          projectDir,
          uiState: state.name,
          theme,
          viewport,
          readyTimeout: readyTimeout != null ? readyTimeout : null,
          mode,
        });
        results.push({
          state: state.name,
          theme,
          viewport,
          file,
          status: res.ok ? 'ok' : 'capture-error',
          error: res.ok ? undefined : res.stderr,
        });
      }
    }
  }
  return results;
}

/**
 * Comprueba que el repo web declare @playwright/test y el spec de g360-ui.
 * @param {Object} fsLike
 * @param {string} projectDir
 * @returns {{ok: boolean, missing: string[]}}
 */
export function checkWebPrerequisites(fsLike, projectDir) {
  const missing = [];
  const pkgPath = join(projectDir, 'package.json');
  let pkg;
  try {
    pkg = fsLike.readJsonSync(pkgPath);
  } catch {
    return { ok: false, missing: ['package.json'] };
  }
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  if (!deps['@playwright/test']) {
    missing.push('@playwright/test');
  }
  const specPath = join(projectDir, PLAYWRIGHT_SPEC);
  if (!fsLike.existsSync(specPath)) {
    missing.push(PLAYWRIGHT_SPEC);
  }
  return { ok: missing.length === 0, missing };
}

/**
 * Ejecuta Playwright para capturar shots del repo web.
 * opts.runPlaywright inyectable: (env, cwd, timeout) -> Promise<{ok, stderr, exitCode}>
 * Si no se inyecta, usa spawn real de node.
 * @param {Object} opts
 * @returns {Promise<Array<{state, theme, viewport, file, status, error?}>>}
 */
export async function runWebAdapter({
  runPlaywright,
  projectDir,
  manifest,
  shotsDir,
  timeout = 120000,
  offline = false,
}) {
  const prereq = checkWebPrerequisites(REAL_FS, projectDir);
  if (!prereq.ok) {
    const hint = prereq.missing.includes('@playwright/test')
      ? 'Instalá @playwright/test (g360 ui init o npm i -D @playwright/test).'
      : 'Creá el spec e2e/g360-ui.spec.ts (g360 ui init).';
    throw new Error(`Adaptador Web: faltan requisitos (${prereq.missing.join(', ')}). ${hint}`);
  }

  // Pre-check offline/CI=1: nunca instala browsers. Si falta PLAYWRIGHT_BROWSERS_PATH
  // o no hay browsers en caché, falla con error claro exit 2.
  if (offline || process.env.CI === '1') {
    const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
    if (!browsersPath) {
      throw new Error(
        'Adaptador Web: CI/offline requiere PLAYWRIGHT_BROWSERS_PATH con browsers en caché. No se instalan browsers.'
      );
    }
  }

  const env = { ...MIN_ENV };
  for (const k of ['PATH', 'SystemRoot', 'SYSTEMROOT', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'PYTHONIOENCODING']) {
    if (process.env[k] !== undefined) env[k] = process.env[k];
  }
  env.G360_UI_MANIFEST = resolve(projectDir, '.g360', 'ui-states.json');
  env.G360_UI_SHOTS_DIR = resolve(projectDir, shotsDir);
  if (process.env.PLAYWRIGHT_BROWSERS_PATH !== undefined) {
    env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH;
  }

  const execute = runPlaywright || defaultRunPlaywright;
  const res = await execute(env, projectDir, timeout);

  const shots = expectedShots(manifest);
  const results = [];
  if (!res.ok) {
    // No podemos saber qué shots se capturaron; reportamos todos como capture-error.
    for (const shot of shots) {
      results.push({
        state: shot.state,
        theme: shot.theme,
        viewport: shot.viewport,
        file: shot.file,
        status: 'capture-error',
        error: res.stderr || `Playwright falló (exit ${res.exitCode})`,
      });
    }
    return results;
  }
  for (const shot of shots) {
    results.push({ state: shot.state, theme: shot.theme, viewport: shot.viewport, file: shot.file, status: 'ok' });
  }
  return results;
}

/**
 * Resuelve la CLI de Playwright del proyecto (sin npx, para evitar ENOENT en
 * Windows donde npx.cmd no se encuentra con shell:false).
 * Detecta <projectDir>/node_modules/@playwright/test/cli.js o
 * <projectDir>/node_modules/playwright/cli.js (cualquiera que exista).
 * @param {string} projectDir
 * @returns {string|null} ruta absoluta al cli.js o null si no se encuentra.
 */
export function resolvePlaywrightCLI(projectDir) {
  const candidates = [
    join(projectDir, 'node_modules', '@playwright', 'test', 'cli.js'),
    join(projectDir, 'node_modules', 'playwright', 'cli.js'),
  ];
  for (const cand of candidates) {
    try {
      if (existsSync(cand)) return cand;
    } catch {}
  }
  return null;
}

/**
 * Ejecución real de Playwright (spawn, shell:false, cwd=projectDir, timeout).
 * Usa process.execPath + la CLI de Playwright del proyecto (sin npx).
 * @param {Object} env
 * @param {string} cwd
 * @param {number} timeout
 * @returns {Promise<{ok: boolean, stderr: string, exitCode: number|null}>}
 */
function defaultRunPlaywright(env, cwd, timeout) {
  return new Promise((resolve) => {
    const cli = resolvePlaywrightCLI(cwd);
    if (!cli) {
      return resolve({
        ok: false,
        stderr: `No se encontró la CLI de Playwright en ${cwd} (node_modules/@playwright/test/cli.js o node_modules/playwright/cli.js). Instalá @playwright/test.`,
        exitCode: null,
      });
    }
    const proc = spawn(process.execPath, [cli, 'test', 'e2e/g360-ui.spec.ts'], {
      cwd,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, timeout);

    proc.stdout?.on('data', () => {});
    proc.stderr?.on('data', (d) => { stderr += d.toString(); });

    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !timedOut, stderr, exitCode: timedOut ? null : code ?? null });
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, stderr: `No se pudo lanzar Playwright: ${err.message}`, exitCode: null });
    });
  });
}

/**
 * Valida contraste de los tokens del proyecto para dark y light.
 * @param {Object} fsLike
 * @param {string} projectDir
 * @returns {{ok: boolean, issues: Array, resolved: Object|null}}
 */
export function runContrast(fsLike, projectDir) {
  let resolved;
  try {
    // Resuelve los tokens del proyecto: lee skill.json (skill/accent/colores)
    // igual que `g360 tokens`, y valida dark+light de esos tokens.
    const project = readProjectSkill(projectDir);
    // Sin skill.json se usa el default de `g360 tokens` (igual que commands/tokens.js):
    // el default del repo es 'moderno', para que resolveTokens({}) no tire TypeError
    // al leer projectColors.bg (fue null cuando no hay skill).
    resolved = resolveTokens({
      skill: project.skill ?? 'moderno',
      accentFamily: project.accentFamily ?? undefined,
      colors: project.colors ?? undefined
    });
  } catch (err) {
    return { ok: false, issues: [], error: `No se pudieron resolver tokens del proyecto: ${String(err)}` };
  }

  const tokens = { dark: resolved.dark, light: resolved.light };
  const { ok, issues } = validateContrast(tokens, { modes: ['dark', 'light'], base: 'surface' });
  return { ok, issues, resolved: { dark: resolved.dark, light: resolved.light } };
}

/**
 * Orquesta todo el check: manifiesto -> adaptador (captura) -> checkShots ->
 * (opcional) contraste. Devuelve resultado + código de salida.
 *
 * @param {Object} opts
 * @param {string} opts.projectDir
 * @param {Object} [opts.adapters] - { flet?: {captureFletApp, entryOverride, readyTimeout}, web?: {runPlaywright, timeout} }
 * @param {Object} [opts.options] - { manifestPath, shotsDir, update, strict, offline, contrast, maxDiffRatio }
 * @returns {Promise<{exitCode: number, result: Object}>}
 */
export async function runCheck({
  projectDir = '.',
  adapters = {},
  options = {},
} = {}) {
  const {
    manifestPath = DEFAULT_MANIFEST_PATH,
    shotsDir = DEFAULT_SHOTS_DIR,
    update = false,
    strict = false,
    offline = false,
    contrast = false,
    maxDiffRatio = 0.002,
  } = options;

  const projectAbs = resolve(projectDir);

  // --- 1. Manifiesto ---
  const manifestRes = resolveManifest(REAL_FS, projectAbs, manifestPath);
  if (manifestRes.error) {
    if (strict) {
      return { exitCode: EXIT_GATE, result: { ok: false, error: manifestRes.error, stage: 'manifest' } };
    }
    return { exitCode: EXIT_TOOL, result: { ok: false, error: manifestRes.error, stage: 'manifest' } };
  }
  const manifest = manifestRes.manifest;

  // --- 2. Validar manifiesto ---
  const manifestValidation = validateManifest(manifest);
  if (!manifestValidation.valid) {
    return {
      exitCode: EXIT_TOOL,
      result: { ok: false, error: `Manifiesto inválido: ${manifestValidation.errors.join('; ')}`, stage: 'manifest' },
    };
  }

  const resolvedShotsDir = resolve(projectAbs, shotsDir);

  // --- 3. Captura por adaptador ---
  let captureResults = [];
  try {
    if (manifest.adapter === 'flet') {
      const flet = adapters.flet || {};
      captureResults = await runFletAdapter({
        captureFletApp: flet.captureFletApp,
        projectDir: projectAbs,
        manifest,
        shotsDir: resolvedShotsDir,
        entryOverride: flet.entryOverride ?? null,
        readyTimeout: flet.readyTimeout ?? null,
        // Default Flet = modo web (captura en navegador, flet 1.x + Playwright).
        mode: flet.mode ?? 'web',
      });
    } else if (manifest.adapter === 'web') {
      const web = adapters.web || {};
      captureResults = await runWebAdapter({
        runPlaywright: web.runPlaywright,
        projectDir: projectAbs,
        manifest,
        shotsDir: resolvedShotsDir,
        timeout: web.timeout ?? 120000,
        offline,
      });
    } else {
      return {
        exitCode: EXIT_TOOL,
        result: { ok: false, error: `Adaptador no soportado: ${manifest.adapter}`, stage: 'adapter' },
      };
    }
  } catch (err) {
    return { exitCode: EXIT_TOOL, result: { ok: false, error: String(err), stage: 'adapter' } };
  }

  // Si algún capture falló (capture-error), es falla de herramienta (exit 2) salvo
  // Un capture-error es falla de herramienta (exit 2), no de gate.
  const captureFailed = captureResults.some((r) => r.status === 'capture-error');
  if (captureFailed) {
    const firstErr = captureResults.find((r) => r.error);
    return {
      exitCode: EXIT_TOOL,
      result: { ok: false, error: `Falla de captura: ${firstErr.error || 'desconocido'}`, stage: 'capture', results: captureResults },
    };
  }

  // --update con CI=1 falla (no se regeneran goldens en CI). El guard va ANTES
  // de checkShots/cualquier escritura para que nunca se toquen los goldens.
  if (update && process.env.CI === '1') {
    return {
      exitCode: EXIT_TOOL,
      result: { ok: false, error: '--update no está permitido con CI=1. Regenerá goldens localmente y commiteá.', stage: 'update' },
    };
  }

  // --- 4. checkShots (shots vs goldens) ---
  // maxDiffRatio del manifiesto tiene prioridad sobre el default de CLI.
  const effMaxDiffRatio = manifest.maxDiffRatio ?? 0.002;
  let shotsResult;
  try {
    shotsResult = checkShots(projectAbs, manifest, { maxDiffRatio: effMaxDiffRatio, update });
  } catch (err) {
    if (err instanceof PngDiffError) {
      return { exitCode: EXIT_TOOL, result: { ok: false, error: `PNG no soportado: ${err.message}`, stage: 'shots' } };
    }
    return { exitCode: EXIT_TOOL, result: { ok: false, error: String(err), stage: 'shots' } };
  }

  // --- 5. Contraste (opcional) ---
  let contrastResult = null;
  if (contrast) {
    contrastResult = runContrast(REAL_FS, projectAbs);
    if (contrastResult.error) {
      return { exitCode: EXIT_TOOL, result: { ok: false, error: contrastResult.error, stage: 'contrast' } };
    }
  }

  // --- 6. Determinar código de salida ---
  const gateOk = shotsResult.ok && (!contrastResult || contrastResult.ok);

  return {
    exitCode: gateOk ? EXIT_OK : EXIT_GATE,
    result: {
      ok: gateOk,
      stage: 'complete',
      shots: shotsResult,
      contrast: contrastResult,
      updated: shotsResult.updated,
    },
  };
}
