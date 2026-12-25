/**
 * @file src/lib/task-finish.js
 * @description Core local-only de `g360 task finish` (Q-028c-2a, chunk 1):
 * dry-run, verificación, commit en la rama del worktree y COLA `en revision`.
 * También exporta resolvedores y utilidades de COLA reutilizadas por el
 * finish remoto (Q-028c-2b, `src/lib/task-remote.js`) sin duplicar lógica.
 *
 * Restricciones de este chunk:
 * - Sin escrituras remotas, sin merge real y sin push real: merge/push y
 *   limpieza solo se PLANIFICAN (siempre `executed: false`).
 * - `dryRun`: ejecuta la verificación y arma el plan, pero no commitea ni
 *   escribe COLA.md ni borra nada.
 * - Sin `console.log` ni `process.exit` (la capa comando traduce el resultado).
 * - Errores de precondición/verificación -> exitCode 2 estructurado; solo
 *   excepciones inesperadas escapan.
 */

import fs from 'fs-extra';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  TaskError,
  resolveWorkspace,
  readTaskMetadataFile,
  parseColaRows,
  defaultGitRunner,
  normalizeTaskId,
  validateRepoName,
  branchNamesEqual,
  validateBranchSyntax,
  findColaHeaderMap,
  ensureContained,
  assertNoSymlinkComponents,
  splitLinesKeepEol,
  joinLinesKeepEol,
  replaceColaCell,
  sha256,
  lstatOrNull,
  gitDetail,
  TASK_METADATA_DIR,
  TASK_STATE_IN_PROGRESS,
} from './task.js';
import { redactToken } from './apipush/gh-shell.js';

export const TASK_STATE_IN_REVIEW = 'en revision';
export const TASK_STATE_HECHA = 'hecha';
export const DEFAULT_VERIFY_TIMEOUT_MS = 600000;
export const VERIFY_OUTPUT_MAX_LINES = 30;
export const STREAM_TAIL_MAX_CHARS = 64 * 1024;

/**
 * Recorta la salida de verificación a las últimas `maxLines` líneas para
 * evitar volcar megabytes en `plan.verify` o en el mensaje de error.
 * Antepone una marca con la cantidad de líneas omitidas.
 * @param {string} text
 * @param {number} [maxLines]
 * @returns {string}
 */
export function truncateVerifyOutput(text, maxLines = VERIFY_OUTPUT_MAX_LINES) {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  const lines = raw.split(/\r?\n/);
  if (lines.length <= maxLines) return raw;
  const omitted = lines.length - maxLines;
  return `[... ${omitted} líneas omitidas ...]\n${lines.slice(-maxLines).join('\n')}`;
}

/**
 * Acumula un stream reteniendo solo los últimos `maxChars` caracteres.
 * El truncado de líneas visible se hace después con `truncateVerifyOutput`;
 * esto evita guardar megabytes en memoria durante la verificación.
 * @param {string} current
 * @param {string} chunk
 * @param {number} maxChars
 * @returns {string}
 */
function appendTailBounded(current, chunk, maxChars) {
  if (chunk.length >= maxChars) return chunk.slice(chunk.length - maxChars);
  if (current.length + chunk.length <= maxChars) return current + chunk;
  return current.slice(current.length + chunk.length - maxChars) + chunk;
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

/**
 * Planifica la limpieza de una tarea (solo enumeración; en Q-028c-2a nunca se
 * ejecuta). Incluye worktree, rama git (`branch -d`), metadatos (borrar tras
 * `hecha`), COLA -> `hecha` y workspace Herdr si HERDR_ENV=1.
 * @param {Object} params
 * @param {string} params.repoDir
 * @param {string} params.worktreeDir
 * @param {string} params.branch
 * @param {string} params.metadataPath
 * @param {string} params.colaPath
 * @param {string} params.taskId
 * @param {string} params.repo
 * @param {Object} [params.env]
 * @returns {Object}
 */
export function planTaskCleanup({
  repoDir,
  worktreeDir,
  branch,
  metadataPath,
  colaPath,
  taskId,
  repo,
  env = process.env,
}) {
  const steps = [
    {
      kind: 'worktree',
      target: worktreeDir,
      command: `git -C "${repoDir}" worktree remove "${worktreeDir}"`,
      executed: false,
    },
    {
      kind: 'branch',
      target: branch,
      command: `git -C "${repoDir}" branch -d "${branch}"`,
      executed: false,
    },
    {
      kind: 'metadata',
      target: metadataPath,
      action: 'delete-after-done',
      when: TASK_STATE_HECHA,
      executed: false,
    },
    {
      kind: 'cola',
      target: colaPath,
      taskId,
      from: TASK_STATE_IN_REVIEW,
      to: TASK_STATE_HECHA,
      action: 'update-cell',
      when: TASK_STATE_HECHA,
      executed: false,
    },
  ];
  const targets = [worktreeDir, branch, metadataPath, colaPath];
  if (env && env.HERDR_ENV === '1') {
    const label = `g360/${repo}`;
    // Solo string de plan (`executed: false`): no se ejecuta en este chunk. La
    // sintaxis del subcomando se validará contra el Herdr instalado en runtime
    // cuando la limpieza se implemente/ejecute.
    steps.push({
      kind: 'herdr-workspace',
      target: label,
      condition: 'HERDR_ENV=1',
      command: `herdr workspace close --label "${label}"`,
      executed: false,
    });
    targets.push(label);
  }
  return {
    planned: true,
    executed: false,
    requiresApproval: true,
    taskId,
    repo,
    targets,
    steps,
  };
}

// ---------------------------------------------------------------------------
// Comando de verificación desde AGENTS.md
// ---------------------------------------------------------------------------

/**
 * Extrae el comando de verificación de la sección "Verificación" de un
 * AGENTS.md: toma el primer bloque de código cercado y une sus líneas útiles
 * con `&&` (ignora comentarios `#`/`//` y líneas vacías).
 * @param {string} agentsText
 * @returns {string|null}
 */
export function extractVerifyCommand(agentsText) {
  const lines = String(agentsText ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i].match(/^(#{1,6})\s+(.+?)\s*$/);
    if (!heading) continue;
    if (!/verificaci[oó]n/i.test(heading[2])) continue;
    const level = heading[1].length;
    let inFence = false;
    const block = [];
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      const nextHeading = line.match(/^(#{1,6})\s+/);
      if (!inFence && nextHeading && nextHeading[1].length <= level) break;
      if (/^\s*```/.test(line)) {
        if (!inFence) {
          inFence = true;
          block.length = 0;
          continue;
        }
        const cmd = block
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('#') && !l.startsWith('//'))
          .join(' && ');
        if (cmd) return cmd;
        inFence = false;
        continue;
      }
      if (inFence) block.push(line);
    }
  }
  return null;
}

/**
 * Mata el árbol de procesos de `child`: en Windows `taskkill /T /F /PID`
 * (mata shell + descendientes); en POSIX `SIGKILL` al grupo (`-pid`) cuando
 * el runner spawneó detached, con fallback a `child.kill()`. Sin esto, el
 * shell muere pero sus hijos (p. ej. el `node` de la verificación) quedan
 * vivos y retienen stdout/stderr.
 * @param {import('node:child_process').ChildProcess} child
 */
export function killProcessTree(child) {
  if (!child || typeof child.pid !== 'number' || child.pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch {
      // taskkill no disponible: cae al kill del proceso raíz
    }
    try {
      child.kill();
    } catch {
      // el proceso ya terminó
    }
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // el proceso ya terminó
    }
  }
}

/**
 * Runner de shell por defecto: spawn con shell para soportar `&&`, timeout y
 * sin interacción. `options.runShell` permite inyectar uno en tests.
 * En POSIX se spawnea detached para tener grupo de procesos propio y poder
 * matar el árbol completo en timeout (`killProcessTree`).
 *
 * Riesgo aceptado: `shell: true` ejecuta texto arbitrario. El comando viene
 * de la sección `Verificación` del `AGENTS.md` del worktree (repo del
 * usuario) o de `--verify` explícito; el worktree es dedicado a la tarea, con
 * el mismo nivel de confianza que correr la suite del repo a mano.
 * @param {string} command
 * @param {{cwd?:string, timeoutMs?:number}} [opts]
 * @returns {Promise<{code:number, stdout:string, stderr:string, timedOut?:boolean}>}
 */
export function defaultShellRunner(command, opts = {}) {
  const { cwd, timeoutMs = DEFAULT_VERIFY_TIMEOUT_MS } = opts;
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
      child = spawn(command, {
        cwd,
        shell: true,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' },
      });
    } catch (err) {
      finish({ code: 1, stdout: '', stderr: err.message });
      return;
    }
    child.stdout.on('data', (d) => {
      stdout = appendTailBounded(stdout, d.toString(), STREAM_TAIL_MAX_CHARS);
    });
    child.stderr.on('data', (d) => {
      stderr = appendTailBounded(stderr, d.toString(), STREAM_TAIL_MAX_CHARS);
    });
    child.on('error', (err) => {
      finish({ code: err.code === 'ENOENT' ? 127 : 1, stdout, stderr: err.message });
    });
    child.on('close', (code) => finish({ code: code ?? 1, stdout, stderr }));
    timer = setTimeout(() => {
      killProcessTree(child);
      finish({
        code: 124,
        stdout,
        stderr: `timeout de ${timeoutMs}ms ejecutando verificacion`,
        timedOut: true,
      });
    }, Math.max(1, timeoutMs));
  });
}

// ---------------------------------------------------------------------------
// Localizar metadatos de la tarea por task-id (sin repo como parámetro)
// ---------------------------------------------------------------------------

function findTaskMetadata(root, normalizedId) {
  const treesBase = path.join(root, 'projects', '.trees');
  const st = lstatOrNull(treesBase);
  if (!st) {
    throw new TaskError(
      `No existe "${treesBase}". Corré "g360 workspace init" y luego "g360 task start".`
    );
  }
  if (st.isSymbolicLink()) {
    throw new TaskError(`"${treesBase}" es un symlink/junction; se rechaza.`);
  }
  if (!st.isDirectory()) {
    throw new TaskError(`"${treesBase}" existe pero no es un directorio.`);
  }
  const matches = [];
  for (const entry of fs.readdirSync(treesBase, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const repo = entry.name;
    validateRepoName(repo);
    const tasksDir = path.join(treesBase, repo, TASK_METADATA_DIR);
    const tst = lstatOrNull(tasksDir);
    if (!tst) continue;
    if (tst.isSymbolicLink()) {
      throw new TaskError(`Metadatos: "${tasksDir}" es un symlink/junction; se rechaza.`);
    }
    if (!tst.isDirectory()) {
      throw new TaskError(`Metadatos: "${tasksDir}" existe pero no es un directorio.`);
    }
    const metadataPath = path.join(tasksDir, `${normalizedId}.json`);
    const mst = lstatOrNull(metadataPath);
    if (!mst) continue;
    if (mst.isSymbolicLink()) {
      throw new TaskError(`Metadatos: "${metadataPath}" es un symlink/junction; se rechaza.`);
    }
    if (!mst.isFile()) {
      throw new TaskError(`Metadatos: "${metadataPath}" existe pero no es un archivo.`);
    }
    matches.push({ repo, tasksDir, metadataPath });
  }
  if (matches.length === 0) {
    throw new TaskError(
      `No hay metadatos para la tarea "${normalizedId}" bajo "${treesBase}/<repo>/.tasks/". ` +
        'Iniciá la tarea con "g360 task start <repo> <task-id>".'
    );
  }
  if (matches.length > 1) {
    throw new TaskError(
      `Metadatos ambiguos para "${normalizedId}": ${matches
        .map((m) => m.metadataPath)
        .join(', ')}. Dejá un solo repo con esa tarea.`
    );
  }
  return matches[0];
}

// ---------------------------------------------------------------------------
// COLA: planificación de `en curso` -> `en revision` (in-place + CAS)
// ---------------------------------------------------------------------------

/**
 * Resuelve el índice de la columna Estado desde el header de la tabla COLA.
 * Decisión de diseño (se mantiene): si no hay header con "ID" y "Estado" NO
 * se cae a "última columna" por heurística; se aborta con TaskError (exit 2),
 * porque editar por posición una tabla con columnas extra/renombradas puede
 * corromper otra celda de la fila. Documentado en docs/commands.md.
 * @param {Array<{text:string}>} lines
 * @param {{idRaw:string}} row
 * @returns {number}
 */
function findEstadoColumnIndex(lines, row) {
  const map = findColaHeaderMap(lines);
  const hasEstadoColumn =
    map &&
    typeof map.estadoIdx === 'number' &&
    map.estadoIdx >= 0 &&
    Array.isArray(map.labels) &&
    map.labels[map.estadoIdx] === 'estado';
  if (!hasEstadoColumn) {
    // Sin header con "Estado" no se adivina por posición ni se cae a la última
    // columna: editar por posición podría corromper otra celda de la fila.
    throw new TaskError(
      'COLA.md no tiene una tabla con header "ID" y "Estado": no se puede identificar la ' +
        `columna Estado de la fila "${row.idRaw}". ` +
        'Restaurá el header de la tabla (columnas ID y Estado) y reejecutá "g360 task finish".'
    );
  }
  return map.estadoIdx;
}

/**
 * Preflight CAS: verifica que COLA.md no cambió desde la lectura inicial.
 * Se llama antes de commitear para no dejar un commit creado si el CAS falla.
 * @param {string} colaPath
 * @param {string} sourceHash
 */
function assertColaUnchanged(colaPath, sourceHash) {
  const st = lstatOrNull(colaPath);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw new TaskError(`COLA.md no es un archivo regular en "${colaPath}".`);
  }
  const current = fs.readFileSync(colaPath, 'utf8');
  if (sha256(current) !== sourceHash) {
    throw new TaskError(
      `COLA.md cambió entre la lectura y la escritura (modificación concurrente) en "${colaPath}". ` +
        'No se creó commit ni se modificó COLA. Reintentá "g360 task finish".'
    );
  }
}

/**
 * Actualiza el estado de metadatos de forma atómica (temp + chmod + rename),
 * preservando el modo del archivo original. Devuelve true si escribió.
 * Exportada para reuso por `task-remote.js` (metadata -> `hecha` en finish remoto).
 * @param {string} metadataPath
 * @param {string} nextState
 * @returns {boolean}
 */
export function writeMetadataStateAtomic(metadataPath, nextState) {
  const st = lstatOrNull(metadataPath);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw new TaskError(
      `Metadatos: "${metadataPath}" no es un archivo regular; no se puede actualizar el estado.`
    );
  }
  const existing = readTaskMetadataFile(metadataPath);
  if (String(existing.state || '').trim().toLowerCase() === nextState) return false;
  const content = JSON.stringify({ ...existing, state: nextState }, null, 2) + '\n';
  const tmpPath = path.join(
    path.dirname(metadataPath),
    `.${path.basename(metadataPath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  try {
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', flag: 'wx' });
    fs.chmodSync(tmpPath, st.mode & 0o7777);
    fs.renameSync(tmpPath, metadataPath);
  } catch (err) {
    try {
      if (lstatOrNull(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // el temporal puede no existir si falló antes de crearse
    }
    throw new TaskError(
      `No se pudieron actualizar los metadatos "${metadataPath}": ${err.message}. ` +
        'Reejecutá "g360 task finish".'
    );
  }
  return true;
}

/**
 * Planifica el cambio de Estado de la fila de la tarea a `en revision`
 * (sin escribir). Solo acepta `en curso` (o `en revision` idempotente).
 * @param {string} content
 * @param {{taskId:string, repo:string}} opts
 * @returns {{content:string, changed:boolean, action:'unchanged'|'update', sourceHash:string, rowId:string}}
 */
export function planColaRevision(content, { taskId, repo }) {
  const normalizedId = normalizeTaskId(taskId);
  const sourceHash = sha256(content);
  const rows = parseColaRows(content);
  const matches = rows.filter((r) => r.idNorm === normalizedId);
  if (matches.length === 0) {
    throw new TaskError(`COLA.md no tiene fila para la tarea "${normalizedId}".`);
  }
  if (matches.length > 1) {
    throw new TaskError(`COLA.md tiene filas duplicadas para la tarea "${normalizedId}".`);
  }
  const row = matches[0];
  if (!row.repos.some((r) => r.toLowerCase() === String(repo).toLowerCase())) {
    throw new TaskError(
      `COLA.md tiene la tarea "${row.idRaw}" pero su Repo (${row.repos.join(', ') || 'vacío'}) ` +
        `no incluye "${repo}".`
    );
  }
  const estado = String(row.estado).trim();
  const estadoLower = estado.toLowerCase();
  if (estadoLower === TASK_STATE_IN_REVIEW) {
    return { content, changed: false, action: 'unchanged', sourceHash, rowId: row.idRaw };
  }
  if (estadoLower !== TASK_STATE_IN_PROGRESS) {
    throw new TaskError(
      `COLA.md: la tarea "${row.idRaw}" está en estado "${estado}", se esperaba ` +
        `"${TASK_STATE_IN_PROGRESS}" para pasarla a "${TASK_STATE_IN_REVIEW}".`
    );
  }
  const lines = splitLinesKeepEol(content);
  const estadoIdx = findEstadoColumnIndex(lines, row);
  const original = lines[row.lineIndex].text;
  const updated = replaceColaCell(original, estadoIdx, TASK_STATE_IN_REVIEW);
  if (updated === original) {
    throw new TaskError(
      `COLA.md: no se pudo editar in-place la celda Estado de "${row.idRaw}".`
    );
  }
  lines[row.lineIndex].text = updated;
  return {
    content: joinLinesKeepEol(lines),
    changed: true,
    action: 'update',
    sourceHash,
    rowId: row.idRaw,
  };
}

// beforeRename es un seam de inyección (parámetro, nunca global). Se invoca
// SOLO en el camino real, ANTES del segundo re-chequeo (CAS) y del
// fs.renameSync. Permite al test simular otro proceso escribiendo COLA.md para
// que el segundo CAS detecte la modificación y lance TaskError. En producción
// nunca se pasa: el default es no-op y no altera el comportamiento.
export function writeColaAtomic(colaPath, plan, { beforeRename } = {}) {
  const dir = path.dirname(colaPath);
  const tmpPath = path.join(
    dir,
    `.${path.basename(colaPath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  const cleanupTemp = () => {
    try {
      if (lstatOrNull(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // el temporal puede no existir si falló antes de crearse
    }
  };
  try {
    const originalSt = lstatOrNull(colaPath);
    if (!originalSt || originalSt.isSymbolicLink() || !originalSt.isFile()) {
      throw new TaskError(`COLA.md no es un archivo regular en "${colaPath}".`);
    }
    const current = fs.readFileSync(colaPath, 'utf8');
    if (sha256(current) !== plan.sourceHash) {
      throw new TaskError(
        `COLA.md cambió entre la lectura y la escritura (modificación concurrente) en "${colaPath}". ` +
          'Reintentá "g360 task finish".'
      );
    }
    fs.writeFileSync(tmpPath, plan.content, { encoding: 'utf8', flag: 'wx' });
    fs.chmodSync(tmpPath, originalSt.mode & 0o7777);
    // Punto de inyección para tests: ejercita el segundo CAS (ventana TOCTOU).
    // Se invoca ANTES del segundo re-chequeo para que éste detecte una
    // modificación concurrente de COLA.md; en producción nunca se pasa.
    if (typeof beforeRename === 'function') beforeRename();
    const currentAgain = fs.readFileSync(colaPath, 'utf8');
    if (sha256(currentAgain) !== plan.sourceHash) {
      throw new TaskError(
        `COLA.md cambió entre la lectura y la escritura (modificación concurrente) en "${colaPath}". ` +
          'Reintentá "g360 task finish".'
      );
    }
    fs.renameSync(tmpPath, colaPath);
  } catch (err) {
    cleanupTemp();
    if (err instanceof TaskError) throw err;
    if (['EPERM', 'EACCES', 'EBUSY'].includes(err && err.code)) {
      throw new TaskError(
        `No se pudo escribir COLA.md de forma atómica (${err.code}: archivo bloqueado o abierto en un editor). ` +
          `Cerrá el editor que lo tenga abierto y reejecutá "g360 task finish". Ruta: ${colaPath}`
      );
    }
    throw new TaskError(
      `No se pudo escribir COLA.md "${colaPath}": ${err.message}. Reejecutá "g360 task finish".`
    );
  }
}

// ---------------------------------------------------------------------------
// Finish: subfunciones (contexto, verificación, commit, COLA/metadata, planes)
// ---------------------------------------------------------------------------

function createEmptyPlan() {
  return {
    workspaceDir: null,
    repo: null,
    taskId: null,
    branch: null,
    worktreeDir: null,
    metadataPath: null,
    colaPath: null,
    verify: null,
    commit: null,
    metadata: null,
    cola: null,
    merge: null,
    push: null,
    cleanup: null,
  };
}

/**
 * Resuelve y valida el contexto de la tarea (workspace, COLA, metadatos,
 * worktree con contención/symlinks, rama actual del worktree y precondición
 * COLA). Read-only: no escribe nada. Va completando `plan` a medida que
 * valida para que un error temprano conserve lo ya resuelto.
 * Exportado para reuso por `task-remote.js` (preflight read-only del finish
 * remoto).
 * @returns {Promise<{root:string, projectsDir:string, colaPath:string, metadataPath:string, meta:Object, worktreePath:string, colaPlan:Object}>}
 */
export async function resolveFinishContext({ workspaceDir, normalizedId, runGit, plan }) {
  const root = resolveWorkspace(workspaceDir ?? '.');
  plan.workspaceDir = root;
  const projectsDir = path.join(root, 'projects');
  const colaPath = path.join(projectsDir, 'COLA.md');
  plan.colaPath = colaPath;

  const colaSt = lstatOrNull(colaPath);
  if (!colaSt || colaSt.isSymbolicLink() || !colaSt.isFile()) {
    throw new TaskError(`COLA.md no existe o no es archivo regular en "${colaPath}".`);
  }

  const { metadataPath } = findTaskMetadata(root, normalizedId);
  plan.metadataPath = metadataPath;
  const meta = readTaskMetadataFile(metadataPath);
  if (normalizeTaskId(meta.taskId) !== normalizedId) {
    throw new TaskError(
      `Metadatos en "${metadataPath}" pertenecen a task-id "${meta.taskId}", no a "${normalizedId}".`
    );
  }
  validateRepoName(meta.repo);
  validateBranchSyntax(meta.branch);
  plan.repo = meta.repo;
  plan.branch = meta.branch;
  plan.worktreeDir = meta.worktree;

  // `meta.worktree` se usa como cwd y destino de git: debe ser absoluto,
  // quedar dentro del árbol de worktrees del repo y no tener symlink/junction
  // en ningún componente desde la raíz del workspace (defensa en profundidad
  // contra junctions en `.trees/<repo>` o intermedios).
  const treesRepoDir = path.join(projectsDir, '.trees', meta.repo);
  if (!path.isAbsolute(meta.worktree)) {
    throw new TaskError(
      `Worktree de metadatos inválido: "${meta.worktree}" debe ser una ruta absoluta dentro de "${treesRepoDir}".`
    );
  }
  const worktreePath = ensureContained(treesRepoDir, meta.worktree, 'Worktree de metadatos');
  // Defensa en profundidad: cada componente desde la raíz del workspace hasta
  // el worktree se valida con lstat (symlink/junction), incluidos intermedios
  // como `.trees/<repo>`; se rechaza si cualquiera es symlink/junction.
  assertNoSymlinkComponents(worktreePath, root);
  plan.worktreeDir = worktreePath;
  const worktreeSt = lstatOrNull(worktreePath);
  if (!worktreeSt || worktreeSt.isSymbolicLink() || !worktreeSt.isDirectory()) {
    throw new TaskError(
      `El worktree de la tarea "${normalizedId}" no existe, es symlink/junction o no es directorio: "${worktreePath}".`
    );
  }

  const branchRes = await runGit(['-C', worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: worktreePath,
  });
  if (!branchRes || branchRes.code !== 0) {
    throw new TaskError(
      `No se pudo leer la rama del worktree "${worktreePath}": ${gitDetail(branchRes)}`
    );
  }
  const currentBranch = String(branchRes.stdout || '').trim();
  if (!branchNamesEqual(currentBranch, meta.branch)) {
    throw new TaskError(
      `El worktree "${worktreePath}" está en la rama "${currentBranch}", ` +
        `no en "${meta.branch}" (rama registrada en metadatos).`
    );
  }

  // Precondición COLA (sin escribir todavía).
  const colaRaw = fs.readFileSync(colaPath, 'utf8');
  const colaPlan = planColaRevision(colaRaw, { taskId: normalizedId, repo: meta.repo });

  return { root, projectsDir, colaPath, metadataPath, meta, worktreePath, colaPlan };
}

/**
 * Resuelve el comando de verificación: `--verify` explícito o la sección
 * "Verificación" del `AGENTS.md` del worktree.
 * Exportado para reuso por `task-remote.js` (misma fuente que el verify local;
 * --verify la pisa).
 */
export function resolveVerifyCommand({ verifyCmd, worktreePath }) {
  if (typeof verifyCmd === 'string' && verifyCmd.trim()) return verifyCmd.trim();
  const agentsPath = path.join(worktreePath, 'AGENTS.md');
  const agentsSt = lstatOrNull(agentsPath);
  if (!agentsSt || agentsSt.isSymbolicLink() || !agentsSt.isFile()) {
    throw new TaskError(
      `No se encontró AGENTS.md en el worktree "${worktreePath}" para leer el comando de verificación. ` +
        'Pasá --verify "<comando>".'
    );
  }
  const cmd = extractVerifyCommand(fs.readFileSync(agentsPath, 'utf8'));
  if (!cmd) {
    throw new TaskError(
      `AGENTS.md en "${agentsPath}" no declara un comando en la sección "Verificación". ` +
        'Agregalo o pasá --verify "<comando>".'
    );
  }
  return cmd;
}

/**
 * Ejecuta la verificación en el worktree y completa `plan.verify`. Si falla o
 * hace timeout lanza TaskError (exit 2) antes de cualquier escritura.
 */
async function runVerify({ verifyCmd, worktreePath, normalizedId, runShell, verifyTimeoutMs, plan }) {
  const cmd = resolveVerifyCommand({ verifyCmd, worktreePath });
  const shellRes = await runShell(cmd, { cwd: worktreePath, timeoutMs: verifyTimeoutMs });
  const verifyCode = shellRes && typeof shellRes.code === 'number' ? shellRes.code : 1;
  const verifyOk = verifyCode === 0 && !(shellRes && shellRes.timedOut);
  plan.verify = {
    cmd,
    executed: true,
    ok: verifyOk,
    code: verifyCode,
    timedOut: Boolean(shellRes && shellRes.timedOut),
    stdout: redactToken(truncateVerifyOutput((shellRes && shellRes.stdout) || '')),
    stderr: redactToken(truncateVerifyOutput((shellRes && shellRes.stderr) || '')),
  };
  if (!verifyOk) {
    const detail = plan.verify.timedOut ? `timeout (${verifyTimeoutMs}ms)` : `exit ${verifyCode}`;
    throw new TaskError(
      `Verificación falló (${detail}) para "${normalizedId}": ${cmd}. ` +
        `Salida: ${plan.verify.stderr || plan.verify.stdout || 'sin salida'}`
    );
  }
}

/**
 * Planifica el commit y, si no es dry-run y hay cambios, commitea en la rama
 * del worktree.
 */
async function applyCommit({ meta, worktreePath, normalizedId, dryRun, runGit, plan, warnings }) {
  const statusRes = await runGit(['-C', worktreePath, 'status', '--porcelain'], {
    cwd: worktreePath,
  });
  if (!statusRes || statusRes.code !== 0) {
    throw new TaskError(`git status falló en "${worktreePath}": ${gitDetail(statusRes)}`);
  }
  const dirty = String(statusRes.stdout || '').trim().length > 0;
  const commitMessage = `chore(task): finish ${normalizedId}`;
  plan.commit = {
    planned: true,
    executed: false,
    branch: meta.branch,
    message: commitMessage,
    changed: dirty,
    command: dirty
      ? `git -C "${worktreePath}" add -A && git -C "${worktreePath}" commit -m "${commitMessage}"`
      : null,
  };
  if (!dirty) {
    warnings.push(`SIN_CAMBIOS: el worktree "${worktreePath}" no tiene cambios para commitear.`);
    return;
  }
  if (dryRun) return;
  // Riesgo aceptado: `add -A` no filtra secretos ni artefactos; el
  // worktree está dedicado a la tarea y el contenido es el que el agente
  // dejó para commitear (revisable antes con `task finish --dry-run`).
  const addRes = await runGit(['-C', worktreePath, 'add', '-A'], { cwd: worktreePath });
  if (!addRes || addRes.code !== 0) {
    throw new TaskError(`git add falló en "${worktreePath}": ${gitDetail(addRes)}`);
  }
  const commitRes = await runGit(['-C', worktreePath, 'commit', '-m', commitMessage], {
    cwd: worktreePath,
  });
  if (!commitRes || commitRes.code !== 0) {
    throw new TaskError(`git commit falló en "${worktreePath}": ${gitDetail(commitRes)}`);
  }
  plan.commit.executed = true;
}

/**
 * Aplica COLA -> `en revision` (solo sin dry-run). Si la escritura falla tras
 * el commit, reporta estado parcial explícito.
 */
function applyCola({ dryRun, colaPath, colaPlan, plan, beforeColaRename }) {
  plan.cola = {
    planned: colaPlan.action === 'update',
    action: colaPlan.action,
    from: TASK_STATE_IN_PROGRESS,
    to: TASK_STATE_IN_REVIEW,
    executed: false,
    path: colaPath,
  };
  if (dryRun || !colaPlan.changed) return;
  try {
    writeColaAtomic(colaPath, colaPlan, {
      beforeRename: beforeColaRename,
    });
  } catch (err) {
    if (err instanceof TaskError || (err && err.name === 'TaskError')) {
      // El commit ya existe: reportar estado parcial explícito.
      const commitInfo = plan.commit && plan.commit.executed
        ? `El commit "${plan.commit.message}" ya quedó en la rama "${plan.commit.branch}".`
        : 'No se creó commit.';
      throw new TaskError(
        `Estado parcial: ${commitInfo} COLA.md NO se actualizó: ${err.message} ` +
          'Los metadatos no cambiaron. Revisá la rama y reejecutá "g360 task finish" cuando COLA esté estable.'
      );
    }
    throw err;
  }
  plan.cola.executed = true;
}

/**
 * Metadata -> `en revision` (estado transitorio; `assertNoOtherMetadata` solo
 * bloquea `en curso`, así que un nuevo start del mismo repo no queda
 * bloqueado). Se escribe recién cuando COLA quedó aplicada.
 */
function applyMetadata({ dryRun, metadataPath, meta, plan }) {
  const metadataAlreadyInReview =
    String(meta.state || '').trim().toLowerCase() === TASK_STATE_IN_REVIEW;
  plan.metadata = {
    path: metadataPath,
    from: meta.state || null,
    to: TASK_STATE_IN_REVIEW,
    planned: !metadataAlreadyInReview,
    executed: false,
  };
  if (dryRun || metadataAlreadyInReview) return;
  try {
    const changedMeta = writeMetadataStateAtomic(metadataPath, TASK_STATE_IN_REVIEW);
    plan.metadata.executed = changedMeta;
  } catch (err) {
    // Commit y COLA ya quedaron aplicados: sin contexto, el error original
    // dejaría la tarea en un estado parcial indistinguible de un fallo previo.
    throw new TaskError(
      `Estado parcial: el commit y COLA ya quedaron aplicados; los metadatos NO se actualizaron: ` +
        `${err.message}. Revisá la rama y reejecutá "g360 task finish" cuando los metadatos sean corregibles.`
    );
  }
}

/**
 * Planifica el cambio de Estado de la fila de la tarea a `hecha` (sin escribir).
 * Estados aceptados: `en revision` -> `hecha`; si ya está `hecha` -> unchanged
 * (idempotente). Cualquier otro estado ('en curso', etc.) -> TaskError
 * accionable. Reutiliza `findEstadoColumnIndex`/`replaceColaCell` y
 * `writeColaAtomic` (interna) con el sourceHash RELEÍDO del archivo fresco.
 * @param {string} content
 * @param {{taskId:string, repo:string}} opts
 * @returns {{content:string, changed:boolean, action:'unchanged'|'update', sourceHash:string, rowId:string}}
 */
export function planColaHecha(content, { taskId, repo }) {
  const normalizedId = normalizeTaskId(taskId);
  const sourceHash = sha256(content);
  const rows = parseColaRows(content);
  const matches = rows.filter((r) => r.idNorm === normalizedId);
  if (matches.length === 0) {
    throw new TaskError(`COLA.md no tiene fila para la tarea "${normalizedId}".`);
  }
  if (matches.length > 1) {
    throw new TaskError(`COLA.md tiene filas duplicadas para la tarea "${normalizedId}".`);
  }
  const row = matches[0];
  if (!row.repos.some((r) => r.toLowerCase() === String(repo).toLowerCase())) {
    throw new TaskError(
      `COLA.md tiene la tarea "${row.idRaw}" pero su Repo (${row.repos.join(', ') || 'vacío'}) ` +
        `no incluye "${repo}".`
    );
  }
  const estado = String(row.estado).trim();
  const estadoLower = estado.toLowerCase();
  if (estadoLower === TASK_STATE_HECHA) {
    return { content, changed: false, action: 'unchanged', sourceHash, rowId: row.idRaw };
  }
  if (estadoLower !== TASK_STATE_IN_REVIEW) {
    throw new TaskError(
      `COLA.md: la tarea "${row.idRaw}" está en estado "${estado}", se esperaba ` +
        `"${TASK_STATE_IN_REVIEW}" para pasarla a "${TASK_STATE_HECHA}".`
    );
  }
  const lines = splitLinesKeepEol(content);
  const estadoIdx = findEstadoColumnIndex(lines, row);
  const original = lines[row.lineIndex].text;
  const updated = replaceColaCell(original, estadoIdx, TASK_STATE_HECHA);
  if (updated === original) {
    throw new TaskError(
      `COLA.md: no se pudo editar in-place la celda Estado de "${row.idRaw}".`
    );
  }
  lines[row.lineIndex].text = updated;
  return {
    content: joinLinesKeepEol(lines),
    changed: true,
    action: 'update',
    sourceHash,
    rowId: row.idRaw,
  };
}

/**
 * Aplica COLA -> `hecha` (solo sin dry-run). Lee el archivo fresco para obtener
 * el sourceHash actual (CAS contra lo que hay en disco ahora, no contra un hash
 * viejo) y escribe atómicamente. Idempotente: si ya está `hecha` no escribe.
 * @param {Object} params
 * @param {string} params.colaPath
 * @param {string} params.taskId
 * @param {string} params.repo
 * @param {boolean} [params.dryRun=false]
 * @returns {{action:'unchanged'|'update', executed:boolean, changed:boolean}}
 */
export function applyColaHecha({ colaPath, taskId, repo, dryRun = false }) {
  const current = fs.readFileSync(colaPath, 'utf8');
  const plan = planColaHecha(current, { taskId, repo });
  if (dryRun || !plan.changed) {
    return { action: plan.action, executed: false, changed: plan.changed };
  }
  writeColaAtomic(colaPath, plan);
  return { action: plan.action, executed: true, changed: true };
}

/**
 * Resuelve la rama destino del merge desde `origin/HEAD` (read-only) con
 * fallback a `main`. No asume que el checkout principal esté en esa rama.
 * Exportado para reuso por `task-remote.js` (misma lógica que el finish local).
 * @returns {Promise<{branch:string, source:string}>}
 */
export async function resolveTargetBranch({ repoDir, runGit }) {
  const res = await runGit(
    ['-C', repoDir, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'],
    { cwd: repoDir }
  );
  if (res && res.code === 0) {
    const ref = String(res.stdout || '').trim();
    const match = ref.match(/^refs\/remotes\/[^/]+\/(.+)$/);
    if (match && match[1]) return { branch: match[1], source: 'origin/HEAD' };
  }
  return { branch: 'main', source: 'default (fallback: main)' };
}

/**
 * Arma los planes de merge, push y limpieza (siempre `executed: false`).
 * Preflight read-only del checkout principal: si no está en `targetBranch`
 * no se aborta, se avisa en warnings y en `plan.merge.note`.
 */
async function planMergePushCleanup({ ctx, normalizedId, env, runGit, plan, warnings }) {
  const { projectsDir, meta, worktreePath, metadataPath, colaPath } = ctx;
  const repoDir = path.join(projectsDir, meta.repo);
  const { branch: targetBranch, source: targetSource } = await resolveTargetBranch({
    repoDir,
    runGit,
  });
  const repoHeadRes = await runGit(['-C', repoDir, 'rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: repoDir,
  });
  const checkoutBranch =
    repoHeadRes && repoHeadRes.code === 0 ? String(repoHeadRes.stdout || '').trim() : null;
  const checkoutMatchesTarget = checkoutBranch === targetBranch;
  if (!checkoutMatchesTarget) {
    const detalle = checkoutBranch
      ? `el checkout "${repoDir}" está en "${checkoutBranch}"`
      : `no se pudo leer la rama del checkout "${repoDir}" (${gitDetail(repoHeadRes)})`;
    warnings.push(
      `${detalle}: checkout no está en la rama de la tarea; el plan asume ${targetBranch}. ` +
        'Verificá la rama antes de ejecutar el merge.'
    );
  }
  plan.merge = {
    planned: true,
    executed: false,
    requiresApproval: true,
    branch: meta.branch,
    targetBranch,
    targetBranchSource: targetSource,
    repoDir,
    checkoutBranch,
    checkoutMatchesTarget,
    note:
      `Merge target: ${targetBranch} (resuelto desde ${targetSource}); ` +
      (checkoutMatchesTarget
        ? `el checkout principal "${repoDir}" está en ${targetBranch}.`
        : `checkout no está en la rama de la tarea; el plan asume ${targetBranch} en "${repoDir}".`) +
      ' Verificá la rama antes de ejecutar el comando.',
    command: `git -C "${repoDir}" merge --no-ff "${meta.branch}"`,
  };
  plan.push = {
    planned: true,
    executed: false,
    requiresApproval: true,
    branch: meta.branch,
    command: `git -C "${repoDir}" push origin "${meta.branch}"`,
  };
  plan.cleanup = planTaskCleanup({
    repoDir,
    worktreeDir: worktreePath,
    branch: meta.branch,
    metadataPath,
    colaPath,
    taskId: normalizedId,
    repo: meta.repo,
    env,
  });
}

// ---------------------------------------------------------------------------
// Finish
// ---------------------------------------------------------------------------

/**
 * Cierra localmente una tarea: verifica, commitea en la rama del worktree y
 * actualiza COLA a `en revision`. Merge/push/limpieza solo se planifican.
 * @param {Object} params
 * @param {string} params.workspaceDir
 * @param {string} params.taskId
 * @param {boolean} [params.dryRun=false]
 * @param {boolean} [params.yes=false]
 * @param {string} [params.verifyCmd]
 * @param {Function} [params.runGit]
 * @param {Function} [params.runShell]
 * @param {number} [params.verifyTimeoutMs]
 * @param {Object} [params.env] - entorno (HERDR_ENV) para el plan de limpieza
 * @returns {Promise<{status:'dry-run'|'ok'|'error', exitCode:number, plan:Object, colaAction:string|null, warnings:string[]}>}
 */
export async function finishTask(params = {}) {
  const {
    workspaceDir,
    taskId,
    dryRun = false,
    yes = false,
    verifyCmd,
    runGit = defaultGitRunner,
    runShell = defaultShellRunner,
    verifyTimeoutMs = DEFAULT_VERIFY_TIMEOUT_MS,
    env = process.env,
    // beforeColaRename: seam de inyección (parámetro, nunca global). Se invoca
    // SOLO en el camino real, ANTES del segundo re-chequeo (CAS) y del rename
    // sobre COLA.md. Permite a los tests ejercitar el segundo CAS. En
    // producción nunca se pasa; el default es no-op y no altera el comportamiento.
    beforeColaRename,
  } = params;

  const warnings = [];
  const plan = createEmptyPlan();
  let colaAction = null;
  const fail = (message) => ({
    status: 'error',
    exitCode: 2,
    plan: { ...plan, error: message },
    colaAction,
    warnings: [...warnings, message],
  });

  try {
    const normalizedId = normalizeTaskId(taskId);
    plan.taskId = normalizedId;

    if (!Number.isFinite(verifyTimeoutMs) || verifyTimeoutMs <= 0) {
      throw new TaskError(
        `--verify-timeout inválido (${verifyTimeoutMs}): debe ser un número de milisegundos mayor a 0.`
      );
    }
    if (!dryRun && !yes) {
      throw new TaskError(
        'finish requiere aprobación humana explícita: pasá --yes para aplicar ' +
          '(o --dry-run para ver el plan sin cambios).'
      );
    }

    const ctx = await resolveFinishContext({ workspaceDir, normalizedId, runGit, plan });
    colaAction = ctx.colaPlan.action;

    await runVerify({
      verifyCmd,
      worktreePath: ctx.worktreePath,
      normalizedId,
      runShell,
      verifyTimeoutMs,
      plan,
    });

    // Preflight CAS antes de commitear: si COLA cambió durante la verificación,
    // se aborta sin crear commit (evita commit huérfano con finish en error).
    if (!dryRun && ctx.colaPlan.changed) {
      assertColaUnchanged(ctx.colaPath, ctx.colaPlan.sourceHash);
    }

    await applyCommit({
      meta: ctx.meta,
      worktreePath: ctx.worktreePath,
      normalizedId,
      dryRun,
      runGit,
      plan,
      warnings,
    });
    applyCola({ dryRun, colaPath: ctx.colaPath, colaPlan: ctx.colaPlan, plan, beforeColaRename });
    applyMetadata({ dryRun, metadataPath: ctx.metadataPath, meta: ctx.meta, plan });
    await planMergePushCleanup({ ctx, normalizedId, env, runGit, plan, warnings });

    return {
      status: dryRun ? 'dry-run' : 'ok',
      exitCode: 0,
      plan,
      colaAction,
      warnings,
    };
  } catch (err) {
    if (err instanceof TaskError || (err && err.name === 'TaskError')) {
      return fail(err.message);
    }
    throw err;
  }
}
