/**
 * @file src/lib/task.js
 * @description Core de `g360 task start|status` (Q-028c-1, Nivel B, M).
 *
 * Contrato de verdad (sin red, solo local):
 * - Worktree y rama: registro Git. Una rama no puede estar ocupada por dos
 *   worktrees.
 * - Estado de tarea: fila de `projects/COLA.md` (estado `en curso`).
 * - Metadatos: `projects/.trees/<repo>/.tasks/<id>.json` (fuera de cualquier
 *   worktree; excepción operativa no versionada). Identifican la tarea pero no
 *   prevalecen sobre COLA.
 * - Herdr: integración auxiliar best-effort; nunca fuente de verdad ni puede
 *   convertir un éxito local en fallo.
 *
 * Resoluciones adversarias aplicadas (ADV-01..ADV-12):
 * - ADV-01: COLA real no es una tabla limpia. Se escanean líneas tipo-fila
 *   (`^\| [^|]+ \|`) en todo el archivo, se edita SOLO la celda Estado in-place
 *   (sin re-serializar todo) y las filas nuevas van al final de la primera
 *   tabla con header (o en una tabla mínima si no hay header). Repo se divide
 *   por coma para detectar otra tarea `en curso` en el mismo repo.
 * - ADV-02: metadatos fuera del worktree en `.trees/<repo>/.tasks/<id>.json`.
 * - ADV-03: rutas absolutas siempre (`git -C <repo-abs>`, destino absoluto) y
 *   primer paso `git rev-parse --show-toplevel` para verificar que el repo es
 *   raíz de repo git (evita anidamientos `.trees/.trees`).
 * - ADV-04: cada segmento de repo y rama se valida contra nombres reservados
 *   de Windows (CON, PRN, AUX, NUL, COM1-9, LPT1-9; case-insensitive).
 * - ADV-05: normalización exacta de task-id: lowercase, no-alfanuméricos -> `-`,
 *   colapsar `-+`, trim `-`. Rama por defecto `feat/<normalizado>-task`.
 * - ADV-06: `projects/<repo>` debe existir y ser repo git (lstat + `.git`
 *   archivo o directorio) antes de crear worktree; si no, error accionable que
 *   menciona `g360 workspace bootstrap`. Otra tarea en curso se detecta en
 *   metadatos y en COLA.
 * - ADV-07: base default = HEAD del repo principal al momento del start,
 *   registrada en metadatos. La idempotencia no re-deriva otra base: si HEAD
 *   difiere de la metadata se registra el warning `BASE_CHANGED` y la
 *   operación idempotente/auto-reparación continúa con exit 0.
 * - ADV-08: escritura de COLA con compare-and-swap (hash del contenido leído;
 *   si cambió antes de escribir -> error de modificación concurrente). EPERM/
 *   EACCES/EBUSY -> error claro con acción (cerrar editor y reintentar).
 * - ADV-09: adaptador Herdr inyectable; default solo con HERDR_ENV=1; timeout
 *   <=3s; `degraded` si Herdr está presente pero sin capacidad. Un fallo de
 *   Herdr solo agrega warning y nunca cambia el exit.
 * - ADV-10: errores manejados lanzan TaskError (el comando traduce a exit 2);
 *   solo excepciones inesperadas quedan como exit 1. `runGit` inyectable.
 * - ADV-11: `--dry-run` valida rutas, repo, rama, ocupación, COLA y planifica
 *   worktree+COLA sin crear directorios/archivos/ramas/worktrees ni Herdr.
 * - ADV-12: registro lazy en src/cli.js; códigos de salida 0/2.
 */

import fs from 'fs-extra';
import fsNative from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { validateWorkspaceManifest } from './workspace-manifest.js';

// ---------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------

export const TASK_METADATA_VERSION = 1;
export const TASK_METADATA_DIR = '.tasks';
export const TASK_STATE_IN_PROGRESS = 'en curso';
export const TASK_STATE_DONE = ['hecha', 'descartada'];
export const TASK_HERDR_TIMEOUT_MS = 3000;
export const TASK_MAX_METADATA_FILES = 500;

/** Patrón kebab-case en minúsculas para nombres de repo (sin mayúsculas). */
export const REPO_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Nombres reservados de Windows (ADV-04). */
export const WINDOWS_RESERVED_NAMES = [
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
];

/** Error manejado de task (se traduce a exit 2 en el comando). */
export class TaskError extends Error {
  /**
   * @param {string} message
   * @param {string} [code]
   */
  constructor(message, code = 'TASK_ERROR') {
    super(message);
    this.name = 'TaskError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Normalización y validación de nombres (ADV-04, ADV-05)
// ---------------------------------------------------------------------------

/**
 * Normalización exacta de task-id (ADV-05): lowercase, no-alfanuméricos por
 * `-`, colapsar `-+`, trim `-`.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeTaskId(raw) {
  if (typeof raw !== 'string') {
    throw new TaskError('task-id inválido: debe ser texto no vacío.');
  }
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!normalized) {
    throw new TaskError(
      `task-id inválido "${raw}": luego de normalizar queda vacío (usá letras o números).`
    );
  }
  return normalized;
}

/**
 * Valida el task-id crudo para poder mostrarlo en la tabla COLA sin romperla.
 * @param {string} raw
 * @returns {string} versión recortada para mostrar
 */
function validateDisplayTaskId(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new TaskError('task-id inválido: debe ser texto no vacío.');
  }
  const display = raw.trim();
  if (/[\r\n|]/.test(display) || /[\u0000-\u001f]/.test(display)) {
    throw new TaskError(
      `task-id inválido "${raw}": no puede contener saltos de línea, pipes ni caracteres de control.`
    );
  }
  return display;
}

/**
 * ¿El segmento es un nombre reservado de Windows? (case-insensitive; también
 * detecta `CON.txt`, etc., porque Windows ignora la extensión).
 * @param {string} segment
 * @returns {boolean}
 */
export function isWindowsReservedName(segment) {
  const base = String(segment).split('.')[0].toUpperCase();
  return WINDOWS_RESERVED_NAMES.includes(base);
}

/**
 * Valida un segmento seguro para ruta Windows/POSIX y reservados (ADV-04).
 * @param {string} segment
 * @param {string} what
 */
function assertSafeSegment(segment, what) {
  if (!segment || segment === '.' || segment === '..') {
    throw new TaskError(`${what} inválido: segmento "${segment}" no permitido.`);
  }
  if (segment.startsWith('.')) {
    throw new TaskError(`${what} inválido "${segment}": un segmento no puede empezar con punto.`);
  }
  if (/[\s\\/:*?"<>|\u0000-\u001f]/.test(segment)) {
    throw new TaskError(
      `${what} inválido "${segment}": contiene caracteres no permitidos en rutas (\`\\ / : * ? " < > |\` o espacios).`
    );
  }
  if (/[. ]$/.test(segment)) {
    throw new TaskError(`${what} inválido "${segment}": no puede terminar en punto o espacio.`);
  }
  if (isWindowsReservedName(segment)) {
    throw new TaskError(
      `${what} inválido "${segment}": es un nombre reservado de Windows (CON, PRN, AUX, NUL, COM1-9, LPT1-9).`
    );
  }
}

/**
 * Valida el nombre de repo (un solo segmento, sin traversal).
 * @param {string} repo
 */
export function validateRepoName(repo) {
  if (typeof repo !== 'string' || repo === '') {
    throw new TaskError('repo inválido: indicá el nombre de un repo bajo projects/.');
  }
  if (repo !== repo.trim()) {
    throw new TaskError(`repo inválido "${repo}": no puede tener espacios al inicio/final.`);
  }
  if (repo.startsWith('-')) {
    throw new TaskError(`repo inválido "${repo}": no puede empezar con "-".`);
  }
  if (repo !== repo.toLowerCase()) {
    throw new TaskError(
      `repo inválido "${repo}": debe ser kebab-case en minúsculas (sin mayúsculas).`
    );
  }
  assertSafeSegment(repo, 'repo');
  if (!REPO_NAME_PATTERN.test(repo)) {
    throw new TaskError(
      `repo inválido "${repo}": debe ser kebab-case en minúsculas (letras minúsculas, dígitos y guiones; p. ej. g360-cli).`
    );
  }
}

/**
 * Valida sintaxis de rama (segmentos seguros + reglas git básicas). La
 * validez final contra git se hace con `git check-ref-format --branch`.
 * @param {string} branch
 */
export function validateBranchSyntax(branch) {
  if (typeof branch !== 'string' || branch === '') {
    throw new TaskError('rama inválida: no puede estar vacía.');
  }
  if (branch !== branch.trim() || /\s/.test(branch)) {
    throw new TaskError(`rama inválida "${branch}": no puede contener espacios.`);
  }
  if (
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.includes('//') ||
    branch.startsWith('-') ||
    branch.endsWith('.') ||
    branch.includes('..') ||
    branch === '@' ||
    branch.includes('@{') ||
    branch.includes('\\')
  ) {
    throw new TaskError(`rama inválida "${branch}": sintaxis git no permitida.`);
  }
  if (/[~^:?*[\]\u0000-\u001f\u007f]/.test(branch)) {
    throw new TaskError(`rama inválida "${branch}": contiene caracteres no permitidos por git.`);
  }
  for (const segment of branch.split('/')) {
    assertSafeSegment(segment, 'rama');
    if (segment.endsWith('.lock')) {
      throw new TaskError(`rama inválida "${branch}": un segmento no puede terminar en ".lock".`);
    }
  }
}

// ---------------------------------------------------------------------------
// Utilidades de filesystem y procesos
// ---------------------------------------------------------------------------

export function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function lstatOrNull(p) {
  try {
    return fsNative.lstatSync(p);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw new TaskError(`No se pudo inspeccionar "${p}": ${err.message}`);
  }
}

/**
 * Compara paths resolviendo absolutos; case-insensitive en Windows.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function pathsEqual(a, b) {
  const ra = path.resolve(String(a));
  const rb = path.resolve(String(b));
  if (process.platform === 'win32') return ra.toLowerCase() === rb.toLowerCase();
  return ra === rb;
}

/**
 * Compara nombres de rama; en Windows el filesystem de refs es
 * case-insensitive, así que el conflicto de destino también (ADV-05).
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function branchNamesEqual(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (process.platform === 'win32') {
    return String(a).toLowerCase() === String(b).toLowerCase();
  }
  return String(a) === String(b);
}

/**
 * Verifica que `target` quede estrictamente dentro de `parent` (sin traversal).
 * @param {string} parent
 * @param {string} target
 * @param {string} what
 * @returns {string} target resuelto
 */
export function ensureContained(parent, target, what) {
  const p = path.resolve(parent);
  const t = path.resolve(target);
  const rel = path.relative(p, t);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new TaskError(
      `${what} fuera del workspace: "${t}" no queda dentro de "${p}" (ruta rechazada).`
    );
  }
  return t;
}

function requireDir(p, label) {
  const st = lstatOrNull(p);
  if (!st) throw new TaskError(`${label} no existe: "${p}".`);
  if (st.isSymbolicLink()) throw new TaskError(`${label} es un symlink/junction: "${p}".`);
  if (!st.isDirectory()) throw new TaskError(`${label} no es un directorio: "${p}".`);
  return st;
}

function requireFile(p, label) {
  const st = lstatOrNull(p);
  if (!st) throw new TaskError(`${label} no existe: "${p}".`);
  if (st.isSymbolicLink()) throw new TaskError(`${label} es un symlink/junction: "${p}".`);
  if (!st.isFile()) throw new TaskError(`${label} no es un archivo: "${p}".`);
  return st;
}

function readTextFile(filePath, label = 'archivo') {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    throw new TaskError(`No se pudo leer ${label} "${filePath}": ${err.message}`);
  }
}

function rejectSymlinkComponent(candidate, resolved) {
  const st = lstatOrNull(candidate);
  if (!st) return false;
  if (st.isSymbolicLink()) {
    throw new TaskError(
      `Ruta rechazada: "${candidate}" es un symlink/junction (componente de "${resolved}").`
    );
  }
  return true;
}

/**
 * Rechaza symlink/junction en los componentes existentes entre `root` y
 * `absPath` (inclusive `root`). Si se pasa `root`, valida solo desde `root`
 * hacia abajo: no recorre `/tmp` -> `/private/tmp` en macOS ni symlinks del
 * sistema/OneDrive ajenos al workspace. Sin `root`, el default es la raíz del
 * filesystem (comportamiento histórico); los llamadores con workspace
 * conocido deben pasar su raíz.
 * @param {string} absPath
 * @param {string} [root] raíz desde la que validar (default: raíz del filesystem)
 * @returns {string} ruta resuelta
 */
export function assertNoSymlinkComponents(absPath, root) {
  const resolved = path.resolve(absPath);
  const base =
    root === undefined || root === null ? path.parse(resolved).root : path.resolve(root);
  const rel = path.relative(base, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new TaskError(`Ruta fuera del workspace: "${resolved}" no queda dentro de "${base}".`);
  }
  // La propia raíz también se valida: si el candidato es un symlink, se rechaza.
  if (!rejectSymlinkComponent(base, resolved)) return resolved;
  let current = base;
  for (const part of rel.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    // Componente aún no existe: ok para escritura.
    if (!rejectSymlinkComponent(current, resolved)) break;
  }
  return resolved;
}

/**
 * Verifica que el directorio real de un repo en projects/ exista con el mismo
 * case que el nombre pedido. En Windows se detecta con comparación
 * case-insensitive; si el directorio real difiere en mayúsculas/minúsculas se
 * rechaza para evitar ambigüedad entre plataformas.
 * @param {string} projectsDir
 * @param {string} repo
 * @returns {string} ruta absoluta del repo
 */
export function verifyRepoDirectoryOnDisk(projectsDir, repo) {
  validateRepoName(repo);
  const resolvedProjects = path.resolve(projectsDir);
  const repoDir = path.join(resolvedProjects, repo);
  if (!fs.existsSync(resolvedProjects)) return repoDir;
  const entries = fs.readdirSync(resolvedProjects);
  if (!entries.includes(repo)) {
    const ciMatch = entries.find((entry) => entry.toLowerCase() === repo.toLowerCase());
    if (ciMatch) {
      throw new TaskError(
        `repo "${repo}" no coincide con el directorio real "${ciMatch}" (diferencia de mayúsculas/minúsculas). ` +
          'Usá el nombre exacto en minúsculas kebab-case.'
      );
    }
  }
  const st = lstatOrNull(repoDir);
  if (st && st.isSymbolicLink()) {
    throw new TaskError(`El repo "${repoDir}" es un symlink/junction; se rechaza.`);
  }
  // En plataformas case-sensitive, lstat + path.resolve del nombre exacto
  // deben coincidir con el directorio real.
  if (st && process.platform !== 'win32' && !entries.includes(repo)) {
    throw new TaskError(
      `repo "${repo}": el directorio real no coincide exactamente en "${resolvedProjects}".`
    );
  }
  return path.resolve(repoDir);
}

/**
 * Resuelve la raíz del workspace ascendiendo desde `startDir` hasta encontrar
 * un `workspace.json` v1 válido y no symlink. Rechaza symlink/junction en
 * `startDir` y en los componentes que cuelgan de la raíz candidata (no recorre
 * desde la raíz del filesystem: `/tmp` en macOS o OneDrive pueden ser symlinks
 * del sistema).
 * @param {string} startDir
 * @returns {string} raíz absoluta del workspace
 */
export function resolveWorkspace(startDir) {
  const start = path.resolve(startDir ?? '.');
  const startSt = lstatOrNull(start);
  if (!startSt) {
    throw new TaskError(
      `El directorio de inicio no existe o no es un directorio: "${start}". Pasá --dir <ruta>.`
    );
  }
  if (startSt.isSymbolicLink()) {
    throw new TaskError(
      `Ruta rechazada: "${start}" es un symlink/junction. Pasá la ruta real del workspace con --dir.`
    );
  }
  if (!startSt.isDirectory()) {
    throw new TaskError(
      `El directorio de inicio no existe o no es un directorio: "${start}". Pasá --dir <ruta>.`
    );
  }
  let current = start;
  const visited = [];
  for (;;) {
    visited.push(current);
    const manifestPath = path.join(current, 'workspace.json');
    const manifestSt = lstatOrNull(manifestPath);
    if (manifestSt) {
      // Validar la raíz candidata y el tramo raíz -> start antes de leer nada.
      assertNoSymlinkComponents(start, current);
      if (manifestSt.isSymbolicLink()) {
        throw new TaskError(
          `workspace.json es un symlink/junction en "${manifestPath}"; se rechaza.`
        );
      }
      if (!manifestSt.isFile()) {
        throw new TaskError(`workspace.json existe pero no es un archivo: "${manifestPath}".`);
      }
      const raw = readTextFile(manifestPath, 'workspace.json');
      let data;
      try {
        data = JSON.parse(raw);
      } catch (err) {
        throw new TaskError(`workspace.json no es JSON válido en "${manifestPath}": ${err.message}`);
      }
      const validation = validateWorkspaceManifest(data);
      if (!validation.valid) {
        throw new TaskError(
          `workspace.json inválido (v1 o v2) en "${manifestPath}": ${validation.errors.join('; ')}. ` +
            'Corregilo o corré "g360 workspace init".'
        );
      }
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new TaskError(
    `No se encontró workspace.json v1 o v2 válido ascendiendo desde "${start}". ` +
      'Corré "g360 workspace init" o pasá --dir apuntando a un workspace G360.'
  );
}

/**
 * Runner git por defecto: spawn sin shell, timeout, no interactivo. `args` ya
 * incluye `-C <ruta-absoluta>` (ADV-03).
 * @param {string[]} args
 * @param {Object} [opts]
 * @param {string} [opts.cwd]
 * @param {number} [opts.timeoutMs]
 * @returns {Promise<{code:number, stdout:string, stderr:string}>}
 */
export function defaultGitRunner(args, opts = {}) {
  const { cwd, timeoutMs = 30000 } = opts;
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let child;
    let timer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    try {
      child = spawn('git', args, {
        cwd,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_ASKPASS: 'echo',
          GIT_SSH_COMMAND: 'ssh -oBatchMode=yes',
        },
      });
    } catch (err) {
      finish({ code: 1, stdout: '', stderr: err.message });
      return;
    }
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('error', (err) => {
      finish({ code: err.code === 'ENOENT' ? 127 : 1, stdout, stderr: err.message });
    });
    child.on('close', (code) => finish({ code: code ?? 1, stdout, stderr }));
    timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // el proceso ya terminó
      }
      finish({ code: 124, stdout, stderr: `timeout de ${timeoutMs}ms ejecutando git` });
    }, timeoutMs);
  });
}

export function gitDetail(res) {
  const text = String((res && (res.stderr || res.stdout)) || '').trim();
  return text || 'sin salida';
}

async function runGitOrThrow(runGit, repoAbs, args, label) {
  const res = await runGit(['-C', repoAbs, ...args], { cwd: repoAbs });
  if (!res || res.code !== 0) {
    throw new TaskError(`git ${args.join(' ')} falló (${label}): ${gitDetail(res)}`);
  }
  return String(res.stdout || '').trim();
}

// ---------------------------------------------------------------------------
// Git: inspección de repo y worktrees
// ---------------------------------------------------------------------------

/**
 * Verifica que `repoDir` sea raíz de un repo git (ADV-03, ADV-06).
 * @param {string} repoDir
 * @param {Function} runGit
 * @returns {Promise<{head:string, toplevel:string}>}
 */
async function assertRepoIsGitRoot(repoDir, runGit) {
  const bootstrapHint =
    'Si falta, corré "g360 workspace bootstrap" (o cloná el repo en projects/) y reintentá.';
  const st = lstatOrNull(repoDir);
  if (!st) {
    throw new TaskError(`El repo no existe en "${repoDir}". ${bootstrapHint}`);
  }
  if (st.isSymbolicLink()) {
    throw new TaskError(`El repo "${repoDir}" es un symlink/junction; se rechaza.`);
  }
  if (!st.isDirectory()) {
    throw new TaskError(`"${repoDir}" existe pero no es un directorio de repo. ${bootstrapHint}`);
  }
  const dotGit = path.join(repoDir, '.git');
  const gitSt = lstatOrNull(dotGit);
  if (!gitSt || gitSt.isSymbolicLink() || (!gitSt.isDirectory() && !gitSt.isFile())) {
    throw new TaskError(
      `"${repoDir}" no es un repo git (falta .git como archivo o directorio). ${bootstrapHint}`
    );
  }
  const toplevel = await runGitOrThrow(
    runGit,
    path.resolve(repoDir),
    ['rev-parse', '--show-toplevel'],
    'verificar raíz del repo'
  );
  if (!pathsEqual(toplevel, repoDir)) {
    throw new TaskError(
      `"${repoDir}" no es la raíz del repo git (git rev-parse --show-toplevel = "${toplevel}"). ` +
        'Pasá un repo raíz bajo projects/ (evita worktrees anidados .trees/.trees).'
    );
  }
  const head = await runGitOrThrow(
    runGit,
    path.resolve(repoDir),
    ['rev-parse', 'HEAD'],
    'leer HEAD base'
  );
  if (!head) {
    throw new TaskError(`El repo "${repoDir}" no tiene HEAD (¿sin commits?); no se puede fijar la base.`);
  }
  return { head, toplevel };
}

/**
 * Parsea `git worktree list --porcelain`.
 * @param {string} text
 * @returns {Array<{path:string, head:string|null, branchRef:string|null, branch:string|null, detached:boolean, bare:boolean}>}
 */
export function parseWorktreeListPorcelain(text) {
  const entries = [];
  let current = null;
  const pushCurrent = () => {
    if (!current) return;
    current.branch = current.branchRef ? current.branchRef.replace(/^refs\/heads\//, '') : null;
    entries.push(current);
    current = null;
  };
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (line.startsWith('worktree ')) {
      pushCurrent();
      current = {
        path: line.slice('worktree '.length).trim(),
        head: null,
        branchRef: null,
        branch: null,
        detached: false,
        bare: false,
      };
    } else if (!current) {
      continue;
    } else if (line.startsWith('HEAD ')) {
      current.head = line.slice('HEAD '.length).trim();
    } else if (line.startsWith('branch ')) {
      current.branchRef = line.slice('branch '.length).trim();
    } else if (line === 'detached') {
      current.detached = true;
    } else if (line === 'bare') {
      current.bare = true;
    } else if (line === '') {
      pushCurrent();
    }
  }
  pushCurrent();
  return entries;
}

async function listRepoWorktrees(repoAbs, runGit) {
  const out = await runGitOrThrow(
    runGit,
    repoAbs,
    ['worktree', 'list', '--porcelain'],
    'listar worktrees'
  );
  return parseWorktreeListPorcelain(out);
}

async function checkBranchFormat(repoAbs, branch, runGit) {
  const res = await runGit(['-C', repoAbs, 'check-ref-format', '--branch', branch], {
    cwd: repoAbs,
  });
  if (!res || res.code !== 0) {
    throw new TaskError(
      `Rama rechazada por git: "${branch}" (${gitDetail(res)}). Usá un nombre de rama válido.`
    );
  }
}

async function branchExists(repoAbs, branch, runGit) {
  const res = await runGit(
    ['-C', repoAbs, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`],
    { cwd: repoAbs }
  );
  if (res && res.code === 0) return true;
  if (res && res.code === 1) return false;
  throw new TaskError(
    `No se pudo verificar si la rama "${branch}" existe: ${gitDetail(res)}`
  );
}

// ---------------------------------------------------------------------------
// COLA: parseo y edición in-place (ADV-01, ADV-08)
// ---------------------------------------------------------------------------

/**
 * Divide una línea por pipes NO escapados (respeta `\|` dentro de celdas).
 * El join con `|` reproduce la línea original exactamente.
 * @param {string} line
 * @returns {string[]}
 */
export function splitUnescapedPipes(line) {
  const parts = [];
  let current = '';
  let escaped = false;
  for (const ch of String(line)) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === '|') {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

export function unescapeCellPipes(text) {
  return String(text).replace(/\\\|/g, '|');
}

/**
 * Divide el contenido preservando el EOL exacto de cada línea.
 * @param {string} content
 * @returns {Array<{text:string, eol:string}>}
 */
export function splitLinesKeepEol(content) {
  const lines = [];
  let i = 0;
  while (i < content.length) {
    const j = content.indexOf('\n', i);
    if (j === -1) {
      lines.push({ text: content.slice(i), eol: '' });
      break;
    }
    let text = content.slice(i, j);
    let eol = '\n';
    if (text.endsWith('\r')) {
      text = text.slice(0, -1);
      eol = '\r\n';
    }
    lines.push({ text, eol });
    i = j + 1;
  }
  return lines;
}

export function joinLinesKeepEol(lines) {
  return lines.map((l) => l.text + l.eol).join('');
}

/**
 * Parsea una línea tipo-fila COLA (`^\| [^|]+ \|`). No interpreta separadores.
 * @param {string} text - línea sin EOL
 * @returns {{rawCells:string[], cells:string[]}|null}
 */
function parseColaRowLine(text) {
  const line = String(text);
  if (!line.startsWith('| ')) return null;
  if (!line.endsWith('|')) return null;
  const parts = splitUnescapedPipes(line);
  if (parts.length < 4) return null;
  if (parts[0].trim() !== '' || parts[parts.length - 1].trim() !== '') return null;
  const rawCells = parts.slice(1, -1);
  const cells = rawCells.map((c) => unescapeCellPipes(c).trim());
  if (cells[0] === '') return null;
  return { rawCells, cells };
}

function isTableSeparator(text) {
  return /^\|[-:\s|]+\|\s*$/.test(text) && text.includes('-');
}

function splitRepoCell(cell) {
  return String(cell || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function tryNormalizeTaskId(raw) {
  try {
    return normalizeTaskId(typeof raw === 'string' ? raw.trim() : '');
  } catch {
    return null;
  }
}

function isHeaderCells(cells) {
  const lower = cells.map((c) => c.toLowerCase());
  return lower.includes('id') && lower.includes('estado');
}

/**
 * Busca la primera tabla con header (ID + Estado) y devuelve su mapa de
 * columnas. Si no hay header, devuelve null (fallback posicional).
 * @param {Array<{text:string,eol:string}>} lines
 * @returns {Object|null}
 */
export function findColaHeaderMap(lines) {
  for (let i = 0; i < lines.length; i++) {
    const row = parseColaRowLine(lines[i].text);
    if (!row || !isHeaderCells(row.cells)) continue;
    const labels = row.cells.map((c) => c.toLowerCase());
    const idIdx = labels.indexOf('id');
    const estadoIdx = labels.indexOf('estado');
    const repoIdxRaw = labels.indexOf('repo');
    return {
      headerIndex: i,
      labels,
      idIdx,
      estadoIdx,
      repoIdx: repoIdxRaw === -1 ? 1 : repoIdxRaw,
      columnCount: row.cells.length,
    };
  }
  return null;
}

/**
 * Parsea todas las filas tipo-tabla de COLA.md (en todo el archivo, ADV-01).
 * @param {string} content
 * @returns {Array<{lineIndex:number, idRaw:string, idNorm:string|null, repos:string[], estado:string, cells:string[]}>}
 */
export function parseColaRows(content) {
  const lines = splitLinesKeepEol(content);
  const map = findColaHeaderMap(lines);
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const row = parseColaRowLine(lines[i].text);
    if (!row) continue;
    if (isHeaderCells(row.cells)) continue;
    const idIdx = map ? map.idIdx : 0;
    const repoIdx = map ? map.repoIdx : 1;
    const estadoIdx = map ? map.estadoIdx : row.cells.length - 1;
    if (row.cells.length <= Math.max(idIdx, repoIdx, estadoIdx)) continue;
    const idRaw = row.cells[idIdx];
    rows.push({
      lineIndex: i,
      idRaw,
      idNorm: tryNormalizeTaskId(idRaw),
      repos: splitRepoCell(row.cells[repoIdx]),
      estado: row.cells[estadoIdx],
      cells: row.cells,
    });
  }
  return rows;
}

/**
 * Reemplaza SOLO la celda indicada conservando el pipe y espacios originales.
 * @param {string} line
 * @param {number} cellIndex
 * @param {string} value
 * @returns {string}
 */
export function replaceColaCell(line, cellIndex, value) {
  const parts = splitUnescapedPipes(line);
  const idx = cellIndex + 1;
  if (idx < 1 || idx >= parts.length - 1) return line;
  const raw = parts[idx];
  if (raw.trim() === '') {
    parts[idx] = ` ${value} `;
  } else {
    const lead = raw.match(/^\s*/)[0];
    const trail = raw.match(/\s*$/)[0];
    parts[idx] = `${lead}${value}${trail}`;
  }
  return parts.join('|');
}

/**
 * Detecta IDs de tarea duplicados en COLA (comparados normalizados). Un
 * duplicado impide editar o reportar estado: se aborta con TaskError.
 * @param {Array<{lineIndex:number,idRaw:string,idNorm:string|null}>} rows
 */
function assertNoDuplicateColaIds(rows) {
  const seen = new Map();
  for (const row of rows) {
    if (!row.idNorm) continue;
    if (seen.has(row.idNorm)) {
      const first = seen.get(row.idNorm);
      throw new TaskError(
        `COLA.md tiene el ID duplicado "${row.idNorm}": filas "${first.idRaw}" (línea ${first.lineIndex + 1}) ` +
          `y "${row.idRaw}" (línea ${row.lineIndex + 1}). Corregí la COLA antes de continuar.`
      );
    }
    seen.set(row.idNorm, row);
  }
}

function assertNoOtherTaskInProgress(rows, repo, targetIdNorm) {
  const repoLower = repo.toLowerCase();
  for (const row of rows) {
    if (String(row.estado).trim().toLowerCase() !== TASK_STATE_IN_PROGRESS) continue;
    if (!row.repos.some((r) => r.toLowerCase() === repoLower)) continue;
    if (row.idNorm && row.idNorm === targetIdNorm) continue;
    throw new TaskError(
      `Ya hay una tarea en curso para el repo "${repo}" en COLA.md: ` +
        `${row.idRaw} (estado "en curso"). Cerrá esa tarea antes de iniciar otra.`
    );
  }
}

function buildRowTextFromHeader(map, displayId, repo) {
  const cells = new Array(map.columnCount).fill('-');
  cells[map.idIdx] = displayId;
  cells[map.repoIdx] = repo;
  const setByLabel = (label, value) => {
    const idx = map.labels.indexOf(label);
    if (idx !== -1) cells[idx] = value;
  };
  setByLabel('area', 'task');
  setByLabel('tarea', 'g360 task start');
  setByLabel('archivos previstos', '-');
  setByLabel('depende de', '-');
  setByLabel('precondicion', '-');
  setByLabel('criterio de hecho', 'creado por g360 task start');
  cells[map.estadoIdx] = TASK_STATE_IN_PROGRESS;
  return `| ${cells.join(' | ')} |`;
}

function buildMinimalColaTable(displayId, repo) {
  return [
    '| ID | Repo | Area | Tarea | Archivos previstos | Depende de | Precondicion | Criterio de hecho | Estado |',
    '|----|------|------|-------|--------------------|------------|--------------|-------------------|--------|',
    `| ${displayId} | ${repo} | task | g360 task start | - | - | - | creado por g360 task start | en curso |`,
  ];
}

function appendRowToFirstHeaderTable(lines, map, rowText, dominantEol) {
  let insertAt = map.headerIndex + 1;
  while (insertAt < lines.length) {
    const text = lines[insertAt].text;
    if (isTableSeparator(text) || parseColaRowLine(text)) {
      insertAt++;
      continue;
    }
    break;
  }
  const newLine = { text: rowText, eol: dominantEol };
  const prev = lines[insertAt - 1];
  if (prev && prev.eol === '') {
    prev.eol = dominantEol;
    newLine.eol = '';
  }
  lines.splice(insertAt, 0, newLine);
  return lines;
}

function appendMinimalTable(content, displayId, repo, dominantEol) {
  const table = buildMinimalColaTable(displayId, repo);
  let text = content;
  if (text.length > 0 && !text.endsWith('\n')) text += dominantEol;
  if (text.length > 0 && !text.endsWith(dominantEol + dominantEol)) {
    text += dominantEol;
  }
  return text + table.join(dominantEol) + dominantEol;
}

/**
 * Planifica el cambio de COLA para dejar la tarea `en curso` (sin escribir).
 * - Fila existente: edita solo la celda Estado in-place.
 * - Fila ausente: agrega al final de la primera tabla con header; si no hay
 *   header, agrega una tabla mínima.
 * @param {string} content
 * @param {Object} opts
 * @param {string} opts.taskId
 * @param {string} opts.repo
 * @returns {{content:string, changed:boolean, action:'unchanged'|'update'|'append', sourceHash:string, rowId:string|null}}
 */
export function planColaInProgress(content, { taskId, repo }) {
  const normalizedId = normalizeTaskId(taskId);
  const displayId = validateDisplayTaskId(taskId);
  const sourceHash = sha256(content);
  const lines = splitLinesKeepEol(content);
  const map = findColaHeaderMap(lines);
  const rows = parseColaRows(content);
  assertNoDuplicateColaIds(rows);

  assertNoOtherTaskInProgress(rows, repo, normalizedId);

  const repoLower = repo.toLowerCase();
  const existingIndex = rows.findIndex((r) => r.idNorm === normalizedId);
  if (existingIndex !== -1) {
    const row = rows[existingIndex];
    if (!row.repos.some((r) => r.toLowerCase() === repoLower)) {
      throw new TaskError(
        `COLA.md ya tiene la tarea ${row.idRaw} pero su Repo (${row.repos.join(', ') || 'vacío'}) ` +
          `no incluye "${repo}". No se modifica una fila de otro repo.`
      );
    }
    const estado = String(row.estado).trim();
    if (estado.toLowerCase() === TASK_STATE_IN_PROGRESS) {
      return {
        content,
        changed: false,
        action: 'unchanged',
        sourceHash,
        rowId: row.idRaw,
      };
    }
    if (TASK_STATE_DONE.includes(estado.toLowerCase())) {
      throw new TaskError(
        `La tarea ${row.idRaw} ya está "${estado}" en COLA.md; no se reinicia automáticamente.`
      );
    }
    const estadoIdx = map ? map.estadoIdx : row.cells.length - 1;
    const original = lines[row.lineIndex].text;
    const updated = replaceColaCell(original, estadoIdx, TASK_STATE_IN_PROGRESS);
    lines[row.lineIndex].text = updated;
    return {
      content: joinLinesKeepEol(lines),
      changed: updated !== original,
      action: updated !== original ? 'update' : 'unchanged',
      sourceHash,
      rowId: row.idRaw,
    };
  }

  const dominantEol = content.includes('\r\n') ? '\r\n' : '\n';
  if (map) {
    const rowText = buildRowTextFromHeader(map, displayId, repo);
    appendRowToFirstHeaderTable(lines, map, rowText, dominantEol);
    return {
      content: joinLinesKeepEol(lines),
      changed: true,
      action: 'append',
      sourceHash,
      rowId: displayId,
    };
  }
  return {
    content: appendMinimalTable(content, displayId, repo, dominantEol),
    changed: true,
    action: 'append',
    sourceHash,
    rowId: displayId,
  };
}

// beforeRename es un seam de inyección (parámetro, nunca global). Se invoca
// SOLO en el camino real (no dryRun / cambió), ANTES del segundo re-chequeo
// (CAS) y del fs.renameSync. Permite al test simular otro proceso escribiendo
// COLA.md para que el segundo CAS detecte la modificación y lance TaskError.
// En producción nunca se pasa: el default es no-op y no altera el comportamiento.
function applyColaPlan(colaPath, plan, { dryRun, beforeRename }) {
  if (dryRun || !plan.changed) return;
  const dir = path.dirname(colaPath);
  const tempPath = path.join(
    dir,
    `.${path.basename(colaPath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  const cleanupTemp = () => {
    try {
      if (lstatOrNull(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // el temporal puede no existir si falló antes de crearse
    }
  };
  try {
    // CAS: el contenido leído debe seguir igual antes de preparar el temporal.
    const originalSt = lstatOrNull(colaPath);
    if (!originalSt || originalSt.isSymbolicLink() || !originalSt.isFile()) {
      throw new TaskError(
        `COLA.md no es un archivo regular en "${colaPath}" (¿symlink o borrado concurrente?). ` +
          'Reintentá g360 task start.'
      );
    }
    const current = readTextFile(colaPath, 'COLA.md');
    if (sha256(current) !== plan.sourceHash) {
      throw new TaskError(
        `COLA.md cambió entre la lectura y la escritura (modificación concurrente) en "${colaPath}". ` +
          'Reintentá g360 task start.'
      );
    }
    fs.writeFileSync(tempPath, plan.content, { encoding: 'utf8', flag: 'wx' });
    // Preservar modo/permisos del original (ACL las hereda del directorio):
    // el rename reemplaza el inodo y sin esto el archivo perdería su modo.
    fs.chmodSync(tempPath, originalSt.mode & 0o7777);
    // Punto de inyección para tests: ejercita el segundo CAS (ventana TOCTOU)
    // entre el re-chequeo y el rename. Se invoca ANTES del segundo CAS para
    // que éste pueda detectar una modificación concurrente de COLA.md; en
    // producción nunca se pasa (default no-op, sin alterar el comportamiento).
    if (typeof beforeRename === 'function') beforeRename();
    // Re-verificación justo antes del rename (ventana TOCTOU mínima: entre este
    // hash y el rename, unos microsegundos, otro proceso podría reescribir
    // COLA.md; no hay lock portable entre procesos en el filesystem).
    const currentAgain = readTextFile(colaPath, 'COLA.md');
    if (sha256(currentAgain) !== plan.sourceHash) {
      throw new TaskError(
        `COLA.md cambió entre la lectura y la escritura (modificación concurrente) en "${colaPath}". ` +
          'Reintentá g360 task start.'
      );
    }
    // Reemplazo atómico en el mismo directorio (mismo volumen).
    fs.renameSync(tempPath, colaPath);
  } catch (err) {
    cleanupTemp();
    if (err instanceof TaskError) throw err;
    if (['EPERM', 'EACCES', 'EBUSY'].includes(err && err.code)) {
      throw new TaskError(
        `No se pudo escribir COLA.md de forma atómica (${err.code}: archivo bloqueado o abierto en un editor). ` +
          `Cerrá el editor que lo tenga abierto y reejecutá "g360 task start" para completar el estado ` +
          `(el worktree y los metadatos ya quedaron creados). Ruta: ${colaPath}`
      );
    }
    throw new TaskError(
      `No se pudo escribir COLA.md "${colaPath}": ${err.message}. ` +
        'Reejecutá "g360 task start" para completar el estado.'
    );
  }
}

// ---------------------------------------------------------------------------
// Metadatos de tarea (ADV-02)
// ---------------------------------------------------------------------------

function serializeMetadata(data) {
  return JSON.stringify(data, null, 2) + '\n';
}

function validateMetadataShape(data, filePath) {
  if (
    !data ||
    typeof data !== 'object' ||
    data.version !== TASK_METADATA_VERSION ||
    typeof data.taskId !== 'string' ||
    typeof data.repo !== 'string' ||
    typeof data.branch !== 'string' ||
    typeof data.base !== 'string' ||
    typeof data.worktree !== 'string'
  ) {
    throw new TaskError(
      `Metadatos de tarea inválidos en "${filePath}": se esperan campos ` +
        'version=1, taskId, repo, branch, base, worktree.'
    );
  }
}

/**
 * Lee y valida un archivo de metadatos. Lanza TaskError si no existe o es
 * inválido.
 * @param {string} filePath
 * @returns {Object}
 */
export function readTaskMetadataFile(filePath) {
  const raw = readTextFile(filePath, 'metadatos de tarea');
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new TaskError(`Metadatos de tarea no son JSON válido "${filePath}": ${err.message}`);
  }
  validateMetadataShape(data, filePath);
  return data;
}

function scanMetadataFiles(tasksDir) {
  const st = lstatOrNull(tasksDir);
  if (!st) return [];
  if (st.isSymbolicLink()) {
    throw new TaskError(`Metadatos: "${tasksDir}" es un symlink/junction; se rechaza.`);
  }
  if (!st.isDirectory()) {
    throw new TaskError(`Metadatos: "${tasksDir}" existe pero no es un directorio.`);
  }
  const names = fs.readdirSync(tasksDir, { withFileTypes: true });
  const files = names
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => path.join(tasksDir, entry.name));
  if (files.length > TASK_MAX_METADATA_FILES) {
    throw new TaskError(
      `Demasiados archivos de metadatos en "${tasksDir}" (>${TASK_MAX_METADATA_FILES}).`
    );
  }
  return files;
}

function readExistingMetadataIfAny(metadataPath) {
  const st = lstatOrNull(metadataPath);
  if (!st) return null;
  if (st.isSymbolicLink()) {
    throw new TaskError(`Metadatos: "${metadataPath}" es un symlink/junction; se rechaza.`);
  }
  if (!st.isFile()) {
    throw new TaskError(`Metadatos: "${metadataPath}" existe pero no es un archivo.`);
  }
  return readTaskMetadataFile(metadataPath);
}

function assertNoOtherMetadata(tasksDir, metadataPath, repo) {
  for (const file of scanMetadataFiles(tasksDir)) {
    if (pathsEqual(file, metadataPath)) continue;
    const other = readTaskMetadataFile(file);
    // Solo bloquea otra tarea realmente `en curso`; metadatos históricos
    // (hecha/descartada) se ignoran. La limpieza queda para Q-028c-2.
    if (String(other.state || '').trim().toLowerCase() !== TASK_STATE_IN_PROGRESS) continue;
    throw new TaskError(
      `Ya existe metadatos de otra tarea para "${repo}": ${other.taskId} ` +
        `(rama "${other.branch}") en "${file}". Una sola tarea por repo.`
    );
  }
}

function writeTaskMetadata(tasksDir, metadataPath, data) {
  const parentSt = lstatOrNull(path.dirname(tasksDir));
  if (parentSt && parentSt.isSymbolicLink()) {
    throw new TaskError(`Metadatos: "${path.dirname(tasksDir)}" es un symlink/junction.`);
  }
  try {
    fs.ensureDirSync(tasksDir);
  } catch (err) {
    throw new TaskError(`No se pudo crear el directorio de metadatos "${tasksDir}": ${err.message}`);
  }
  try {
    fs.writeFileSync(metadataPath, serializeMetadata(data), { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') {
      throw new TaskError(
        `Metadatos de tarea ya existen "${metadataPath}" (¿otra ejecución concurrente?).`
      );
    }
    if (['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) {
      throw new TaskError(
        `No se pudieron escribir metadatos (${err.code}) en "${metadataPath}". Reintentá o revisá permisos.`
      );
    }
    throw new TaskError(`No se pudieron escribir metadatos "${metadataPath}": ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Layout y validaciones del workspace
// ---------------------------------------------------------------------------

function buildLayout(workspaceDir, repo, branch, normalizedId) {
  // Resuelve la raíz ascendiendo hasta workspace.json v1 (sin symlinks).
  const root = resolveWorkspace(workspaceDir ?? '.');
  const projectsDir = path.join(root, 'projects');
  const colaPath = path.join(projectsDir, 'COLA.md');
  const treesBase = path.join(projectsDir, '.trees');
  const repoDir = path.join(projectsDir, repo);
  const treesRepoDir = path.join(treesBase, repo);
  const tasksDir = path.join(treesRepoDir, TASK_METADATA_DIR);
  const metadataPath = path.join(tasksDir, `${normalizedId}.json`);
  const worktreeDir = ensureContained(
    treesRepoDir,
    path.join(treesRepoDir, ...branch.split('/')),
    'Destino del worktree'
  );
  ensureContained(tasksDir, metadataPath, 'Ruta de metadatos');
  return {
    root,
    projectsDir,
    colaPath,
    treesBase,
    repoDir,
    treesRepoDir,
    tasksDir,
    metadataPath,
    worktreeDir,
  };
}

function assertWorkspaceLayout(layout) {
  const rootSt = lstatOrNull(layout.root);
  if (!rootSt) {
    throw new TaskError(
      `La raíz del workspace no existe: "${layout.root}". Pasá --dir <ruta> o corré g360 workspace init.`
    );
  }
  if (rootSt.isSymbolicLink()) {
    throw new TaskError(`La raíz del workspace "${layout.root}" es un symlink/junction; se rechaza.`);
  }
  if (!rootSt.isDirectory()) {
    throw new TaskError(`La raíz del workspace "${layout.root}" no es un directorio.`);
  }
  requireDir(layout.projectsDir, 'Directorio projects');
  requireFile(layout.colaPath, 'COLA.md');
  requireDir(layout.treesBase, 'Directorio projects/.trees');
  for (const target of [
    layout.projectsDir,
    layout.colaPath,
    layout.treesBase,
    layout.repoDir,
    layout.treesRepoDir,
    layout.tasksDir,
    layout.worktreeDir,
  ]) {
    assertNoSymlinkComponents(target, layout.root);
  }
}

function assertDestinationAvailable(layout) {
  const segments = path
    .relative(layout.treesRepoDir, layout.worktreeDir)
    .split(path.sep)
    .filter(Boolean);
  let current = layout.treesRepoDir;
  for (let i = 0; i < segments.length; i++) {
    current = path.join(current, segments[i]);
    const st = lstatOrNull(current);
    if (!st) continue;
    if (st.isSymbolicLink()) {
      throw new TaskError(`Destino bloqueado: "${current}" es un symlink/junction.`);
    }
    if (i < segments.length - 1) {
      if (!st.isDirectory()) {
        throw new TaskError(
          `Destino bloqueado: "${current}" existe pero no es un directorio.`
        );
      }
      continue;
    }
    throw new TaskError(
      `El destino del worktree ya existe: "${layout.worktreeDir}". ` +
        'Revisá si la tarea ya fue iniciada (g360 task status) o elegí otra rama.'
    );
  }
}

// ---------------------------------------------------------------------------
// Herdr: adaptador auxiliar best-effort (ADV-09)
// ---------------------------------------------------------------------------

/**
 * Ejecuta un proceso sin shell con timeout acotado y nunca lanza.
 * @param {string} command
 * @param {string[]} args
 * @param {number} timeoutMs
 * @returns {Promise<{code:number|null, stdout:string, stderr:string, error?:Error, timedOut?:boolean}>}
 */
function runChildProcess(command, args, timeoutMs) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;
    let child;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    try {
      child = spawn(command, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      });
    } catch (err) {
      finish({ code: null, stdout: '', stderr: err.message, error: err });
      return;
    }
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('error', (err) => {
      finish({
        code: err.code === 'ENOENT' ? 127 : 1,
        stdout,
        stderr: err.message,
        error: err,
      });
    });
    child.on('close', (code) => finish({ code: code ?? 1, stdout, stderr }));
    timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ya terminó
      }
      finish({ code: 124, stdout, stderr: `timeout de ${timeoutMs}ms`, timedOut: true });
    }, Math.max(1, timeoutMs));
  });
}

function herdrProbeFailureReason(res, label) {
  if (res.error && res.error.code === 'ENOENT') return 'herdr no encontrado en PATH';
  const detail = String(res.stderr || res.stdout || (res.error && res.error.message) || '').trim();
  if (res.timedOut) return `timeout de sondeo (${label})`;
  return detail || `herdr salió con código ${res.code}`;
}

/**
 * Adaptador Herdr por defecto. Se invoca SOLO con HERDR_ENV=1. Antes de abrir
 * comprueba disponibilidad (`--version`) y capacidad (`workspace create --cwd`)
 * con presupuesto total <=3s; nunca lanza. Estados: `opened` o `degraded`
 * (siempre con `reason` cuando degrada). `options.runChild` es un punto de
 * inyección para tests (CI sin binario herdr); en producción usa spawn.
 * @param {{worktreeDir:string, repo:string, taskId:string, branch:string}} ctx
 * @param {{runChild?:Function, timeoutMs?:number}} [options]
 * @returns {Promise<{ok:boolean, state:'opened'|'degraded', degraded:boolean, reason:string|null}>}
 */
export async function defaultHerdrAdapter(ctx, options = {}) {
  const runChild =
    typeof options.runChild === 'function' ? options.runChild : runChildProcess;
  // El contrato es presupuesto total <=3s. Un override mayor no puede romperlo:
  // si options.timeoutMs es finito y >0, se clampea a TASK_HERDR_TIMEOUT_MS;
  // en caso contrario se usa el default.
  const timeoutMs =
    Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.min(options.timeoutMs, TASK_HERDR_TIMEOUT_MS)
      : TASK_HERDR_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;

  // Envuelve runChild para que nunca lance: un rechazo (throw) se convierte en
  // un resultado degradado ({code: null, error}) que el flujo ya maneja, sin
  // romper el contrato "defaultHerdrAdapter nunca lanza".
  async function safeRunChild(cmd, args, tm) {
    try {
      return await runChild(cmd, args, tm);
    } catch (err) {
      return {
        code: null,
        stdout: '',
        stderr: err && err.message ? String(err.message) : String(err),
        error: err || new Error(String(err)),
      };
    }
  }
  const probeBudget = Math.min(1000, timeoutMs);
  const degraded = (reason) => ({ ok: false, state: 'degraded', degraded: true, reason });

  const availability = await safeRunChild('herdr', ['--version'], probeBudget);
  if (availability.error || availability.code !== 0) {
    return degraded(`Herdr no disponible: ${herdrProbeFailureReason(availability, '--version')}`);
  }
  const remainingForCapability = deadline - Date.now();
  if (remainingForCapability <= 0) {
    return degraded('timeout de sondeo Herdr (<=3s)');
  }
  const capability = await safeRunChild(
    'herdr',
    ['workspace', 'create', '--help'],
    Math.min(1000, remainingForCapability)
  );
  const capabilityText = `${capability.stdout}\n${capability.stderr}`;
  if (
    capability.error ||
    capability.code !== 0 ||
    !/--cwd/i.test(capabilityText)
  ) {
    return degraded(
      `Herdr sin capacidad "workspace create --cwd": ${herdrProbeFailureReason(capability, 'capability')}`
    );
  }
  const remainingForOpen = deadline - Date.now();
  if (remainingForOpen <= 0) {
    return degraded('timeout de sondeo Herdr (<=3s)');
  }
  const open = await safeRunChild(
    'herdr',
    ['workspace', 'create', '--cwd', ctx.worktreeDir, '--label', `g360/${ctx.repo}`],
    remainingForOpen
  );
  if (open.error || open.code !== 0) {
    return degraded(`No se pudo abrir Herdr: ${herdrProbeFailureReason(open, 'workspace create')}`);
  }
  return { ok: true, state: 'opened', degraded: false, reason: null };
}

async function attemptHerdr({ adapter, ctx, worktreeDir }) {
  if (typeof adapter !== 'function') {
    return {
      herdr: {
        attempted: false,
        ok: false,
        degraded: false,
        skipped: true,
        state: 'skipped',
        reason: null,
      },
      warnings: [],
    };
  }
  let res;
  try {
    res = await adapter(ctx);
  } catch (err) {
    res = { ok: false, state: 'degraded', degraded: false, reason: err.message || String(err) };
  }
  if (res && res.ok) {
    return {
      herdr: {
        attempted: true,
        ok: true,
        degraded: false,
        skipped: false,
        state: res.state || 'opened',
        reason: null,
      },
      warnings: [],
    };
  }
  const degraded = Boolean(res && res.degraded);
  const state = (res && res.state) || 'degraded';
  const reason = (res && res.reason) || 'respuesta vacía del adaptador';
  const warning = degraded
    ? `Herdr degradado (${state}): ${reason}. ` +
      `El worktree local quedó creado en "${worktreeDir}".`
    : `No se pudo abrir Herdr: ${reason}. El worktree local quedó creado en "${worktreeDir}"; ` +
      'abrí una sesión manual ahí.';
  return {
    herdr: { attempted: true, ok: false, degraded, skipped: false, state, reason },
    warnings: [warning],
  };
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

function validateExistingMetadata(meta, { repo, normalizedId, branch, head, layout }) {
  if (normalizeTaskId(meta.taskId) !== normalizedId) {
    throw new TaskError(
      `Identidad de tarea no reconcilable: metadatos en "${layout.metadataPath}" ` +
        `pertenecen a task-id "${meta.taskId}", no a "${normalizedId}".`
    );
  }
  if (meta.repo.toLowerCase() !== repo.toLowerCase()) {
    throw new TaskError(
      `Identidad de tarea no reconcilable: metadatos dicen repo "${meta.repo}", se pidió "${repo}".`
    );
  }
  if (!branchNamesEqual(meta.branch, branch)) {
    throw new TaskError(
      `La tarea "${meta.taskId}" ya fue iniciada con rama "${meta.branch}", ` +
        `distinta de la pedida "${branch}". No se duplica ni se re-apunta el worktree.`
    );
  }
  const warnings = [];
  if (meta.base !== head) {
    // HEAD avanzó después del start: no se re-deriva la base registrada y la
    // reinvocación idempotente/auto-reparable debe seguir para poder reparar
    // piezas faltantes (ADV-07). Se reporta como advertencia trazable.
    warnings.push(
      `BASE_CHANGED: la base del repo cambió desde el start de "${meta.taskId}" ` +
        `(metadatos base=${meta.base}, HEAD actual=${head}). Se conserva la base registrada (ADV-07).`
    );
  }
  if (!pathsEqual(meta.worktree, layout.worktreeDir)) {
    throw new TaskError(
      `Identidad de tarea no reconcilable: metadatos apuntan al worktree "${meta.worktree}", ` +
        `pero el destino esperado es "${layout.worktreeDir}".`
    );
  }
  return { warnings };
}

/**
 * Crea un worktree apuntando a una rama ya existente (auto-reparación de
 * criterio 3: rama sin worktree). Requiere que el destino esté libre.
 */
async function attachWorktreeToExistingBranch({ repoAbs, layout, branch, runGit, pruneFirst }) {
  if (pruneFirst) {
    await runGitOrThrow(runGit, repoAbs, ['worktree', 'prune'], 'limpiar worktrees huérfanos');
  }
  assertDestinationAvailable(layout);
  await runGitOrThrow(
    runGit,
    repoAbs,
    ['worktree', 'add', layout.worktreeDir, branch],
    'crear worktree desde rama existente'
  );
  const wtSt = lstatOrNull(layout.worktreeDir);
  if (!wtSt || !wtSt.isDirectory()) {
    throw new TaskError(
      `git worktree add terminó pero el worktree "${layout.worktreeDir}" no existe. Revisá el estado del repo.`
    );
  }
}

/**
 * Auto-reparación con metadatos existentes: si la rama no tiene worktree, lo
 * crea; si el worktree está registrado pero no existe en disco, lo re-crea.
 * La identidad (task-id/repo/rama/base/worktree) ya fue validada antes.
 * @returns {Promise<{repaired:boolean}>}
 */
async function ensureExistingWorktree({ meta, layout, worktrees, repoAbs, runGit, dryRun }) {
  const byBranch = worktrees.find((w) => branchNamesEqual(w.branch, meta.branch));
  const st = lstatOrNull(layout.worktreeDir);
  if (byBranch) {
    if (!pathsEqual(byBranch.path, layout.worktreeDir)) {
      throw new TaskError(
        `Conflicto: la rama "${meta.branch}" está registrada en el worktree "${byBranch.path}", ` +
          `no en "${layout.worktreeDir}". Una rama no puede estar en dos worktrees.`
      );
    }
    if (st && st.isDirectory()) return { repaired: false };
    if (dryRun) {
      assertDestinationAvailable(layout);
      return { repaired: true };
    }
    await attachWorktreeToExistingBranch({
      repoAbs,
      layout,
      branch: meta.branch,
      runGit,
      pruneFirst: true,
    });
    return { repaired: true };
  }
  const branchIsThere = await branchExists(repoAbs, meta.branch, runGit);
  if (!branchIsThere) {
    throw new TaskError(
      `Identidad de tarea no reconciliable: metadatos de "${meta.taskId}" apuntan a la rama "${meta.branch}", ` +
        'pero la rama no existe en Git ni hay worktree registrado. No se puede reparar automáticamente.'
    );
  }
  if (dryRun) {
    assertDestinationAvailable(layout);
    return { repaired: true };
  }
  await attachWorktreeToExistingBranch({
    repoAbs,
    layout,
    branch: meta.branch,
    runGit,
    pruneFirst: false,
  });
  return { repaired: true };
}

function buildTaskMetadata({ normalizedId, displayId, repo, branch, head, layout, now }) {
  return {
    version: TASK_METADATA_VERSION,
    taskId: normalizedId,
    displayId,
    repo,
    branch,
    base: head,
    worktree: layout.worktreeDir,
    cola: layout.colaPath,
    state: TASK_STATE_IN_PROGRESS,
    createdAt: now(),
  };
}

function buildStartResult({
  status,
  action,
  layout,
  repo,
  normalizedId,
  displayId,
  branch,
  base,
  colaAction,
  warnings = [],
  herdr = null,
}) {
  return {
    status,
    action,
    exitCode: 0,
    repo,
    taskId: normalizedId,
    displayId,
    branch,
    base,
    worktreeDir: layout.worktreeDir,
    metadataPath: layout.metadataPath,
    colaPath: layout.colaPath,
    colaAction,
    warnings,
    herdr,
  };
}

async function runHerdrForTask({ herdr, env, repo, normalizedId, branch, layout }) {
  const adapter =
    typeof herdr === 'function'
      ? herdr
      : env && env.HERDR_ENV === '1'
        ? defaultHerdrAdapter
        : null;
  return attemptHerdr({
    adapter,
    ctx: {
      worktreeDir: layout.worktreeDir,
      repo,
      taskId: normalizedId,
      branch,
    },
    worktreeDir: layout.worktreeDir,
  });
}

function buildSkippedHerdr() {
  // Herdr no se invoca en rutas sin worktree nuevo (metadatos existentes o
  // dry-run): se reporta como saltado para que el CLI lo muestre sin fallar.
  return {
    attempted: false,
    ok: false,
    degraded: false,
    skipped: true,
    state: 'skipped',
    reason: null,
  };
}

function buildSkippedResult({
  status,
  action,
  layout,
  repo,
  normalizedId,
  displayIdFinal,
  branch,
  base,
  colaAction,
  warnings,
}) {
  // Las dos ramas sin worktree nuevo (metadatos existentes y dry-run) comparten
  // el mismo herdr saltado y la misma forma de resultado: solo difieren en
  // status/action/base/warnings.
  return buildStartResult({
    status,
    action,
    layout,
    repo,
    normalizedId,
    displayId: displayIdFinal,
    branch,
    base,
    colaAction,
    warnings,
    herdr: buildSkippedHerdr(),
  });
}

async function prepareStartContext({ workspaceDir, repo, taskId, branch: branchOpt, runGit }) {
  // Normalización y validación de identidad antes de tocar el disco.
  const normalizedId = normalizeTaskId(taskId);
  const displayId = validateDisplayTaskId(taskId);
  validateRepoName(repo);
  const branch =
    branchOpt === undefined || branchOpt === null || String(branchOpt) === ''
      ? `feat/${normalizedId}-task`
      : String(branchOpt);
  validateBranchSyntax(branch);

  const layout = buildLayout(workspaceDir ?? '.', repo, branch, normalizedId);
  assertWorkspaceLayout(layout);

  const repoAbs = verifyRepoDirectoryOnDisk(layout.projectsDir, repo);
  const { head } = await assertRepoIsGitRoot(repoAbs, runGit);
  await checkBranchFormat(repoAbs, branch, runGit);
  const worktrees = await listRepoWorktrees(repoAbs, runGit);

  const colaRaw = readTextFile(layout.colaPath, 'COLA.md');
  const colaPlan = planColaInProgress(colaRaw, { taskId: displayId, repo });
  // La COLA manda el ID canónico: si ya hay fila, se usa row.idRaw como
  // displayId en metadatos y resultado. Si el input del usuario es un alias
  // del idRaw de la fila se emite un warning explícito sin rechazar el ID.
  const colaRowId = colaPlan.rowId;
  const esAliasDeCola = Boolean(colaRowId) && colaRowId !== displayId;
  const displayIdFinal = colaRowId || displayId;
  const warningsAlias = esAliasDeCola
    ? [`ID "${displayId}" es alias de "${colaRowId}" (fila COLA); se usa el ID de la COLA.`]
    : [];

  const existingMeta = readExistingMetadataIfAny(layout.metadataPath);
  assertNoOtherMetadata(layout.tasksDir, layout.metadataPath, repo);

  return {
    normalizedId,
    displayId,
    displayIdFinal,
    branch,
    head,
    layout,
    repoAbs,
    worktrees,
    runGit,
    colaPlan,
    warningsAlias,
    existingMeta,
  };
}

function detectRepairPlan({ branch, layout, worktrees, repoAbs, runGit }) {
  const branchWorktree = worktrees.find((w) => branchNamesEqual(w.branch, branch));
  const pathWorktree = worktrees.find((w) => pathsEqual(w.path, layout.worktreeDir));

  // Rama sin worktree (o worktree sin directorio en disco): auto-reparar.
  if (branchWorktree) {
    if (!pathsEqual(branchWorktree.path, layout.worktreeDir)) {
      throw new TaskError(
        `La rama "${branch}" ya está registrada en el worktree "${branchWorktree.path}". ` +
          'No se duplica una rama en dos worktrees.'
      );
    }
    const st = lstatOrNull(layout.worktreeDir);
    if (st && st.isDirectory()) {
      return { needed: true, attachExistingBranch: false, pruneFirst: false };
    }
    return { needed: true, attachExistingBranch: true, pruneFirst: true };
  }
  if (pathWorktree) {
    throw new TaskError(
      `Ya hay un worktree registrado en "${layout.worktreeDir}" ` +
        `(rama "${pathWorktree.branch || 'detached'}"). Elegí otra rama o limpiá ese worktree.`
    );
  }
  assertDestinationAvailable(layout);
  return branchExists(repoAbs, branch, runGit).then((exists) =>
    exists
      ? { needed: true, attachExistingBranch: true, pruneFirst: false }
      : { needed: false, attachExistingBranch: false, pruneFirst: false }
  );
}

async function finalizeStartTask({
  action,
  layout,
  repo,
  normalizedId,
  displayIdFinal,
  branch,
  head,
  base,
  colaPlan,
  now,
  herdr,
  env,
  warningsAlias,
  beforeColaRename,
}) {
  // Metadatos + COLA + Herdr son comunes a reparar y crear: misma secuencia
  // de efectos (metadata → COLA → Herdr → resultado). buildTaskMetadata espera
  // el HEAD del repo como base registrada, no el base del resultado.
  const metadata = buildTaskMetadata({
    normalizedId,
    displayId: displayIdFinal,
    repo,
    branch,
    head,
    layout,
    now,
  });
  writeTaskMetadata(layout.tasksDir, layout.metadataPath, metadata);
  applyColaPlan(layout.colaPath, colaPlan, {
    dryRun: false,
    beforeRename: beforeColaRename,
  });
  const herdrResult = await runHerdrForTask({
    herdr,
    env,
    repo,
    normalizedId,
    branch,
    layout,
  });
  return buildStartResult({
    status: 'ok',
    action,
    layout,
    repo,
    normalizedId,
    displayId: displayIdFinal,
    branch,
    base,
    colaAction: colaPlan.action,
    warnings: [...herdrResult.warnings, ...warningsAlias],
    herdr: herdrResult.herdr,
  });
}

async function runExistingMetaBranch({ ctx, repo, dryRun, runGit, beforeColaRename }) {
  const { warnings: metaWarnings } = validateExistingMetadata(ctx.existingMeta, {
    repo,
    normalizedId: ctx.normalizedId,
    branch: ctx.branch,
    head: ctx.head,
    layout: ctx.layout,
  });
  const { repaired } = await ensureExistingWorktree({
    meta: ctx.existingMeta,
    layout: ctx.layout,
    worktrees: ctx.worktrees,
    repoAbs: ctx.repoAbs,
    runGit,
    dryRun,
  });
  applyColaPlan(ctx.layout.colaPath, ctx.colaPlan, {
    dryRun,
    beforeRename: beforeColaRename,
  });
  const action = repaired ? (dryRun ? 'would-repair' : 'repaired') : 'unchanged';
  return buildSkippedResult({
    status: dryRun ? 'dry-run' : 'ok',
    action,
    layout: ctx.layout,
    repo,
    normalizedId: ctx.normalizedId,
    displayIdFinal: ctx.displayIdFinal,
    branch: ctx.branch,
    base: ctx.existingMeta.base,
    colaAction: ctx.colaPlan.action,
    warnings: [...metaWarnings, ...ctx.warningsAlias],
  });
}

async function runRepairOrCreate({ ctx, repo, dryRun, now, herdr, env, runGit, beforeColaRename }) {
  // Sin metadatos: decidir entre creación nueva y auto-reparación.
  const repair = await detectRepairPlan({
    branch: ctx.branch,
    layout: ctx.layout,
    worktrees: ctx.worktrees,
    repoAbs: ctx.repoAbs,
    runGit,
  });

  if (dryRun) {
    return buildSkippedResult({
      status: 'dry-run',
      action: repair.needed ? 'would-repair' : 'would-create',
      layout: ctx.layout,
      repo,
      normalizedId: ctx.normalizedId,
      displayIdFinal: ctx.displayIdFinal,
      branch: ctx.branch,
      base: ctx.head,
      colaAction: ctx.colaPlan.action,
      warnings: [...ctx.warningsAlias],
    });
  }

  if (repair.needed) {
    if (repair.attachExistingBranch) {
      await attachWorktreeToExistingBranch({
        repoAbs: ctx.repoAbs,
        layout: ctx.layout,
        branch: ctx.branch,
        runGit,
        pruneFirst: repair.pruneFirst,
      });
    }
    return finalizeStartTask({
      action: 'repaired',
      layout: ctx.layout,
      repo,
      normalizedId: ctx.normalizedId,
      displayIdFinal: ctx.displayIdFinal,
      branch: ctx.branch,
      head: ctx.head,
      base: ctx.head,
      colaPlan: ctx.colaPlan,
      now,
      herdr,
      env,
      warningsAlias: ctx.warningsAlias,
      beforeColaRename,
    });
  }

  await runGitOrThrow(
    runGit,
    ctx.repoAbs,
    ['worktree', 'add', '-b', ctx.branch, ctx.layout.worktreeDir, ctx.head],
    'crear worktree'
  );
  const wtSt = lstatOrNull(ctx.layout.worktreeDir);
  if (!wtSt || !wtSt.isDirectory()) {
    throw new TaskError(
      `git worktree add terminó pero el worktree "${ctx.layout.worktreeDir}" no existe. Revisá el estado del repo.`
    );
  }
  return finalizeStartTask({
    action: 'created',
    layout: ctx.layout,
    repo,
    normalizedId: ctx.normalizedId,
    displayIdFinal: ctx.displayIdFinal,
    branch: ctx.branch,
    head: ctx.head,
    base: ctx.head,
    colaPlan: ctx.colaPlan,
    now,
    herdr,
    env,
    warningsAlias: ctx.warningsAlias,
    beforeColaRename,
  });
}

/**
 * Inicia una tarea: crea worktree+rama, metadatos y fila COLA `en curso`.
 * Idempotente por (repo, task-id) y auto-reparable (rama sin worktree,
 * metadatos faltantes). No ejecuta operaciones remotas.
 * @param {Object} params
 * @param {string} params.workspaceDir - raíz del workspace (se resuelve absoluta)
 * @param {string} params.repo - nombre del repo bajo projects/
 * @param {string} params.taskId - ID de tarea
 * @param {string} [params.branch] - rama (default feat/<normalizado>-task)
 * @param {boolean} [params.dryRun=false]
 * @param {Function} [params.runGit] - runner git inyectable
 * @param {Function} [params.herdr] - adaptador Herdr inyectable
 * @param {Object} [params.env] - entorno (HERDR_ENV)
 * @param {Function} [params.now] - reloj inyectable (ISO string)
 * @returns {Promise<Object>}
 */
export async function startTask(params = {}) {
  const {
    workspaceDir,
    repo,
    taskId,
    branch: branchOpt,
    dryRun = false,
    runGit = defaultGitRunner,
    herdr,
    env = process.env,
    now = () => new Date().toISOString(),
    // beforeColaRename: seam de inyección (parámetro, nunca global). Se invoca
    // SOLO en el camino real (no dryRun / cambió), ANTES del segundo re-chequeo
    // (CAS) y del rename sobre COLA.md. Permite a los tests ejercitar el
    // segundo CAS (simular otro proceso escribiendo COLA.md). En producción
    // nunca se pasa; el default es no-op y no altera el comportamiento.
    beforeColaRename,
  } = params;

  const ctx = await prepareStartContext({
    workspaceDir,
    repo,
    taskId,
    branch: branchOpt,
    runGit,
  });

  if (ctx.existingMeta) {
    return runExistingMetaBranch({ ctx, repo, dryRun, runGit, beforeColaRename });
  }
  return runRepairOrCreate({ ctx, repo, dryRun, now, herdr, env, runGit, beforeColaRename });
}

// ---------------------------------------------------------------------------
// Status (read-only)
// ---------------------------------------------------------------------------

function listTreeRepos(treesBase) {
  const st = lstatOrNull(treesBase);
  if (!st || !st.isDirectory()) return [];
  const entries = fs.readdirSync(treesBase, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => entry.name);
}

function isPathUnder(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function collectRepoStatus({ root, treesBase, repo, colaRows, runGit }) {
  const repoDir = verifyRepoDirectoryOnDisk(path.join(root, 'projects'), repo);
  const treesRepoDir = path.join(treesBase, repo);
  const tasksDir = path.join(treesRepoDir, TASK_METADATA_DIR);
  const discrepancies = [];
  const tasks = [];
  const worktrees = [];
  const entries = [];

  // Metadatos
  let metaFiles = [];
  try {
    metaFiles = scanMetadataFiles(tasksDir);
  } catch (err) {
    discrepancies.push({ repo, taskId: null, message: err.message });
  }
  const metas = [];
  for (const file of metaFiles) {
    try {
      metas.push({ file, data: readTaskMetadataFile(file) });
    } catch (err) {
      discrepancies.push({
        repo,
        taskId: path.basename(file, '.json'),
        message: err.message,
      });
    }
  }

  // Worktrees registrados en Git (solo los que cuelgan de .trees/<repo>)
  let gitEntries = [];
  let gitError = null;
  const repoSt = lstatOrNull(repoDir);
  if (!repoSt || !repoSt.isDirectory() || !lstatOrNull(path.join(repoDir, '.git'))) {
    gitError = `"projects/${repo}" no es un repo git; no se pueden listar worktrees.`;
  } else {
    const res = await runGit(
      ['-C', path.resolve(repoDir), 'worktree', 'list', '--porcelain'],
      { cwd: path.resolve(repoDir) }
    );
    if (!res || res.code !== 0) {
      gitError = `git worktree list falló para "${repo}": ${gitDetail(res)}`;
    } else {
      gitEntries = parseWorktreeListPorcelain(res.stdout).filter((w) =>
        isPathUnder(treesRepoDir, w.path)
      );
    }
  }
  if (gitError) {
    discrepancies.push({ repo, taskId: null, message: gitError });
  }

  for (const { data: meta } of metas) {
    const localDiscrepancies = [];
    if (meta.repo.toLowerCase() !== repo.toLowerCase()) {
      localDiscrepancies.push(
        `metadatos dicen repo "${meta.repo}" pero están bajo .trees/${repo}`
      );
    }
    if (!fs.existsSync(meta.worktree)) {
      localDiscrepancies.push(`worktree no existe en disco: "${meta.worktree}"`);
    }
    const gitMatch = gitEntries.find(
      (w) => branchNamesEqual(w.branch, meta.branch) && pathsEqual(w.path, meta.worktree)
    );
    if (gitMatch) {
      // Coincide con el registro Git.
    } else {
      const byBranch = gitEntries.find((w) => branchNamesEqual(w.branch, meta.branch));
      if (byBranch) {
        localDiscrepancies.push(
          `rama "${meta.branch}" registrada en "${byBranch.path}", no en "${meta.worktree}"`
        );
      } else {
        localDiscrepancies.push(
          `Git no registra worktree/rama "${meta.branch}" para "${meta.worktree}"`
        );
      }
    }
    const colaRow = colaRows.find(
      (row) => row.idNorm && row.idNorm === tryNormalizeTaskId(meta.taskId)
    );
    let colaState = null;
    if (!colaRow) {
      localDiscrepancies.push('COLA sin fila para esta tarea');
    } else if (!colaRow.repos.some((r) => r.toLowerCase() === repo.toLowerCase())) {
      colaState = colaRow.estado;
      localDiscrepancies.push(`COLA tiene la tarea para otro repo (${colaRow.repos.join(', ')})`);
    } else {
      colaState = colaRow.estado;
      if (String(colaRow.estado).trim().toLowerCase() !== TASK_STATE_IN_PROGRESS) {
        localDiscrepancies.push(
          `COLA estado "${colaRow.estado}" (esperado "${TASK_STATE_IN_PROGRESS}")`
        );
      }
    }
    tasks.push({
      taskId: meta.taskId,
      repo: meta.repo,
      branch: meta.branch,
      base: meta.base,
      worktree: meta.worktree,
      state: meta.state || null,
      colaState,
      metadataPath: path.join(tasksDir, `${meta.taskId}.json`),
      discrepancies: localDiscrepancies,
    });
    for (const message of localDiscrepancies) {
      discrepancies.push({ repo, taskId: meta.taskId, message });
    }
  }

  for (const entry of gitEntries) {
    const metaMatch = metas.find(({ data }) => pathsEqual(data.worktree, entry.path));
    const taskId = metaMatch ? metaMatch.data.taskId : null;
    let colaEstado = null;
    if (taskId) {
      const norm = tryNormalizeTaskId(taskId);
      const row = colaRows.find(
        (r) =>
          r.idNorm &&
          r.idNorm === norm &&
          r.repos.some((rp) => rp.toLowerCase() === repo.toLowerCase())
      );
      colaEstado = row ? row.estado : null;
    }
    worktrees.push({
      repo,
      path: entry.path,
      branch: entry.branch,
      head: entry.head,
      metadataId: metaMatch ? metaMatch.data.taskId : null,
    });
    entries.push({
      repo,
      branch: entry.branch,
      path: entry.path,
      taskId,
      colaEstado,
    });
  }

  // COLA en curso en este repo sin metadatos asociados.
  for (const row of colaRows) {
    if (String(row.estado).trim().toLowerCase() !== TASK_STATE_IN_PROGRESS) continue;
    if (!row.repos.some((r) => r.toLowerCase() === repo.toLowerCase())) continue;
    const hasMeta = metas.some(
      ({ data }) => tryNormalizeTaskId(data.taskId) === row.idNorm
    );
    if (!hasMeta) {
      discrepancies.push({
        repo,
        taskId: row.idRaw,
        message: `COLA está en curso (${row.idRaw}) pero no hay metadatos en .trees/${repo}/.tasks/`,
      });
    }
  }

  return { repo, worktrees, tasks, entries, discrepancies };
}

/**
 * Estado read-only de tareas/worktrees/COLA. No escribe, no invoca Herdr y no
 * ejecuta operaciones remotas.
 * @param {Object} params
 * @param {string} params.workspaceDir
 * @param {Function} [params.runGit]
 * @returns {Promise<Object>}
 */
export async function statusTask(params = {}) {
  const { workspaceDir, runGit = defaultGitRunner } = params;
  const root = resolveWorkspace(workspaceDir ?? '.');
  const projectsDir = path.join(root, 'projects');
  const colaPath = path.join(projectsDir, 'COLA.md');
  const treesBase = path.join(projectsDir, '.trees');

  requireDir(projectsDir, 'Directorio projects');
  requireFile(colaPath, 'COLA.md');
  requireDir(treesBase, 'Directorio projects/.trees');
  for (const target of [projectsDir, colaPath, treesBase]) {
    assertNoSymlinkComponents(target, root);
  }

  const colaRaw = readTextFile(colaPath, 'COLA.md');
  const colaRows = parseColaRows(colaRaw);
  assertNoDuplicateColaIds(colaRows);

  const repoSet = new Set();
  for (const name of listTreeRepos(treesBase)) {
    validateRepoName(name);
    repoSet.add(name);
  }
  for (const row of colaRows) {
    if (String(row.estado).trim().toLowerCase() !== TASK_STATE_IN_PROGRESS) continue;
    for (const repoName of row.repos) {
      // Validar antes de cualquier path.join/git -C (rechaza '../', rutas
      // absolutas, separadores y nombres reservados).
      validateRepoName(repoName);
      repoSet.add(repoName);
    }
  }
  const repos = [...repoSet].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

  const repoStatuses = [];
  for (const repo of repos) {
    repoStatuses.push(
      await collectRepoStatus({ root, treesBase, repo, colaRows, runGit })
    );
  }

  const discrepancies = repoStatuses.flatMap((r) => r.discrepancies);
  const worktrees = repoStatuses.flatMap((r) => r.worktrees);
  const entries = repoStatuses.flatMap((r) => r.entries);
  const tasks = repoStatuses.flatMap((r) => r.tasks);
  const colaEnCurso = colaRows
    .filter((row) => String(row.estado).trim().toLowerCase() === TASK_STATE_IN_PROGRESS)
    .map((row) => ({
      taskId: row.idRaw,
      repos: row.repos,
      estado: row.estado,
      hasMetadata: tasks.some((t) => tryNormalizeTaskId(t.taskId) === row.idNorm),
    }));

  return {
    status: 'ok',
    exitCode: 0,
    workspaceDir: root,
    colaPath,
    entries,
    repos: repoStatuses,
    worktrees,
    tasks,
    colaEnCurso,
    discrepancies,
    summary: {
      repos: repoStatuses.length,
      worktrees: worktrees.length,
      entries: entries.length,
      tasks: tasks.length,
      colaEnCurso: colaEnCurso.length,
      discrepancies: discrepancies.length,
    },
  };
}
