/**
 * @file flet-capture.js
 * @description Loop visual para apps Flet: lanza la app via g360_capture.py,
 * espera el primer render y guarda un screenshot para que el agente lo revise.
 * Soporta el protocolo de estados del `g360 ui check` (ADV-010): propaga
 * G360_UI_STATE/THEME/VIEWPORT, espera el marcador G360_UI_READY con timeout,
 * usa env con allowlist y confina --entry/--out al proyecto.
 * @author @carloscus
 * @version 1.1.0
 */

import { spawn } from 'child_process';
import fs from 'fs-extra';
import { realpathSync } from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CAPTURE_SCRIPT = path.join(__dirname, '../../py/src/g360_capture.py');

// Claves de entorno permitidas al proceso Python (allowlist). No se hereda
// process.env completo para evitar filtrar secretos (ANTHROPIC/OPENAI/GITHUB…).
const ENV_ALLOWLIST = [
  'PATH',
  'SystemRoot',
  'SYSTEMROOT',
  'PATHEXT',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOME',
  'PYTHON',
  'PYTHONPATH',
  'PYTHONIOENCODING',
  'VIRTUAL_ENV',
  'APPDATA',
  'LOCALAPPDATA',
  'FLET_ARGS',
  'FLET_PORT',
];

// Claves G360_UI_* que se propagan cuando vienen (nunca secretos).
const UI_STATE_KEYS = ['G360_UI_STATE', 'G360_UI_THEME', 'G360_UI_VIEWPORT'];

/**
 * Detecta el entrypoint Flet de un proyecto.
 * Orden: main.py en raiz, src/main.py, luego --entry explicito.
 * @param {string} projectDir
 * @param {string|null} entryOverride
 * @returns {string|null} ruta absoluta al entrypoint
 */
export function detectFletEntry(projectDir, entryOverride = null) {
  if (entryOverride) {
    const p = path.isAbsolute(entryOverride) ? entryOverride : path.join(projectDir, entryOverride);
    return fs.existsSync(p) ? p : null;
  }
  for (const candidate of ['main.py', path.join('src', 'main.py')]) {
    const p = path.join(projectDir, candidate);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Resuelve el ancestro existente más cercano de `dirPath` usando realpath.
 * Sirve para caminos que todavia no existen (output): sube hasta encontrar
 * un ancestro existente y lo resuelve siguiendo symlinks de directorios
 * intermedios.
 * @param {string} dirPath
 * @returns {string}
 */
function realpathAncestor(dirPath) {
  let cursor = path.resolve(dirPath);
  while (true) {
    try {
      return realpathSync(cursor);
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return cursor;
      }
      cursor = parent;
    }
  }
}

/**
 * Valida que una ruta absoluta quede dentro de projectDir.
 * Rechaza rutas con `..` que escapen o absolutas fuera del proyecto.
 * Usa realpath del ancestro existente más cercano (para output que aún no
 * existe) y realpath de projectDir, comparando con path.relative.
 * @param {string} absPath ruta absoluta candidata
 * @param {string} projectDir directorio del proyecto (absoluto)
 * @returns {boolean}
 */
export function estaDentroDelProyecto(absPath, projectDir) {
  const projectReal = realpathAncestor(projectDir);
  const absReal = realpathAncestor(absPath);
  const rel = path.relative(projectReal, absReal);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Construye el entorno del proceso Python a partir del allowlist, sumando
 * las claves G360_UI_* que lleguen. No incluye secretos.
 * @param {Object} opts { uiState, theme, viewport }
 * @returns {Object} entorno filtrado
 */
function buildEnv({ uiState, theme, viewport } = {}) {
  const env = {};
  for (const key of ENV_ALLOWLIST) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  if (uiState !== undefined) env.G360_UI_STATE = uiState;
  if (theme !== undefined) env.G360_UI_THEME = theme;
  if (viewport !== undefined) env.G360_UI_VIEWPORT = viewport;
  return env;
}

/**
 * Ejecuta la captura. Resuelve con { ok, output, stderr } (nunca lanza por
 * exit code != 0: el caller decide).
 * @param {Object} opts
 * @param {string} opts.entry - Ruta absoluta al entrypoint
 * @param {string} opts.output - Ruta absoluta al PNG de salida
 * @param {string} [opts.projectDir] - Directorio del proyecto (confinamiento de entry/output)
 * @param {number} [opts.wait=3] - Segundos de espera tras render
 * @param {number} [opts.timeout=45000] - Hard timeout en ms
 * @param {string} [opts.pythonPath] - Interprete Python (default: PYTHON env o python3/python)
 * @param {string} [opts.uiState] - valor de G360_UI_STATE
 * @param {string} [opts.theme] - valor de G360_UI_THEME
 * @param {string} [opts.viewport] - valor de G360_UI_VIEWPORT
 * @param {number} [opts.readyTimeout] - ms para esperar G360_UI_READY (0 = sin espera)
 * @param {string} [opts.mode] - 'web'|'desktop' (default 'desktop' para llamadas directas)
 * @returns {Promise<{ok: boolean, output: string, stderr: string}>}
 */
export function captureFletApp({
  entry,
  output,
  projectDir,
  wait = 3,
  timeout = 45000,
  pythonPath,
  uiState,
  theme,
  viewport,
  readyTimeout,
  mode = 'desktop',
}) {
  let pyExec = pythonPath || process.env.PYTHON;
  let projectAbs;
  if (!pyExec && projectDir) {
    projectAbs = path.resolve(projectDir);
    const venvPy = path.join(
      projectAbs,
      process.platform === 'win32'
        ? '.venv' + path.sep + 'Scripts' + path.sep + 'python.exe'
        : '.venv' + path.sep + 'bin' + path.sep + 'python',
    );
    if (fs.existsSync(venvPy)) pyExec = venvPy;
  }
  if (!pyExec) pyExec = process.platform === 'win32' ? 'python' : 'python3';

  // --- Confinamiento: entry y output dentro de projectDir (si se pasa) ---
  if (projectDir) {
    if (!projectAbs) projectAbs = path.resolve(projectDir);
    const entryAbs = path.resolve(entry);
    const outputAbs = path.resolve(output);
    if (!estaDentroDelProyecto(entryAbs, projectAbs)) {
      return Promise.resolve({
        ok: false,
        output,
        stderr: `Entrypoint fuera del proyecto: ${entryAbs} (debe estar dentro de ${projectAbs})`,
      });
    }
    if (!estaDentroDelProyecto(outputAbs, projectAbs)) {
      return Promise.resolve({
        ok: false,
        output,
        stderr: `Salida fuera del proyecto: ${outputAbs} (debe estar dentro de ${projectAbs})`,
      });
    }
  }

  const args = [
    CAPTURE_SCRIPT,
    entry,
    '--out', output,
    '--wait', String(wait),
    '--timeout', String(Math.ceil(timeout / 1000)),
  ];
  if (readyTimeout && readyTimeout > 0) {
    args.push('--ready-timeout', String(Math.ceil(readyTimeout / 1000)));
  }
  // Modo web: agregar --web para que g360_capture.py use ft.run(WEB_BROWSER)
  // + Playwright (entregable desktop desarrollado en vista web, flet 1.x).
  if (mode === 'web') {
    args.push('--web');
  }

  return new Promise((resolve) => {
    const proc = spawn(pyExec, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: buildEnv({ uiState, theme, viewport }),
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill();
      resolve({ ok: false, output, stderr: `Timeout tras ${timeout}ms` });
    }, timeout);

    proc.stdout?.on('data', (d) => { stdout += d.toString(); });
    proc.stderr?.on('data', (d) => { stderr += d.toString(); });

    proc.on('close', (code) => {
      clearTimeout(timer);
      const ok = fs.existsSync(output);
      resolve({ ok, output, stderr: ok ? stderr : (stderr || stdout || `exit code ${code}`) });
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, output, stderr: `No se pudo lanzar Python: ${err.message}` });
    });
  });
}
