/**
 * @file src/lib/apipush/plan.js
 * @description Construye el plan de publicación (dry-run por defecto):
 * valida precondiciones locales y resuelve el rango de commits + entradas
 * de tree, sin hacer escrituras remotas. Las lecturas GET remotas (SHA de
 * main, matching-refs) se hacen en publish (decisión ADV-001: dry-run puede
 * leer pero nunca escribir).
 */

import { objectExists, isAncestor, revParse, treeOf, parseCommit, diffNameStatus, treeEntry } from './git-objects.js';
import { branchNamesEqual } from '../task.js';

import { execFileSync } from 'node:child_process';

const ALLOWED_MODES = new Set(['100644', '100755', '120000']);

/**
 * Error de precondición con mensaje accionable.
 * Se exporta para que otras capas (publish) puedan lanzar el mismo tipo.
 */
export class PreconditionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PreconditionError';
    this.isPrecondition = true;
  }
}

/**
 * Resuelve el slug owner/name desde --repo o desde el remote origin.
 * @param {string} cwd
 * @param {string} [repo]
 * @returns {string}
 */
export function resolveSlug(cwd, repo) {
  if (repo) return repo.trim();
  let remote;
  try {
    remote = execGit(cwd, ['remote', 'get-url', 'origin']);
  } catch {
    throw new PreconditionError('No se encontró remote origin y no se pasó --repo. No se puede resolver owner/name.');
  }
  const slug = parseSlug(remote);
  if (!slug) throw new PreconditionError(`No se pudo parsear owner/name desde el remote origin: ${remote}`);
  return slug;
}

function execGit(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).toString('utf8').trim();
}

/**
 * Parsea slug owner/name desde URL https o ssh.
 * @param {string} url
 * @returns {string|null}
 */
function parseSlug(url) {
  const m = url.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (!m) return null;
  return `${m[1]}/${m[2]}`;
}

/**
 * Precondición para --ff-main: solo tiene sentido con --base main.
 * @param {Object} opts
 * @param {string} opts.base
 * @param {boolean} opts.ffMain
 * @throws {PreconditionError} si ffMain === true y base !== 'main'
 */
export function assertFfMainBase({ base, ffMain }) {
  if (ffMain === true && base !== 'main') {
    throw new PreconditionError(`--ff-main requiere --base main (recibido "${base}").`);
  }
}

/**
 * Valida precondiciones pre-apply y devuelve el plan de publicación.
 * @param {Object} opts
 * @param {string} opts.cwd - repo local
 * @param {string} [opts.repo]
 * @param {string} [opts.branch] - rama local (default HEAD)
 * @param {string} [opts.base='main'] - rama base (default main)
 * @param {boolean} [opts.dryRun=true]
 * @param {string} [opts.verify] - comando de verificación (explícito)
 * @param {boolean} [opts.noVerify] - omitir verificación explícito
 * @param {boolean} [opts.ff] - permitir fast-forward de la rama destino
 * @param {boolean} [opts.ffMain] - avanzar main remoto por fast-forward (requiere --base main)
 * @param {boolean} [opts.allowMain] - permitir publicar explícitamente la rama local main
 * @param {boolean} [opts.pr] - crear PR (default true)
 * @param {string} [opts.prTitle]
 * @param {string} [opts.prBody]
 * @returns {Object} plan
 */
export function buildPlan(opts = {}) {
  const cwd = opts.cwd || process.cwd();
  const base = opts.base || 'main';
  const ffMain = opts.ffMain === true;
  const allowMain = opts.allowMain === true;

  // FF-11: --ff-main exige --base main. Se valida antes de cualquier lectura
  // remota/gh (sin API), por lo que corre igual en dry-run y en apply.
  assertFfMainBase({ base, ffMain });

  const headSha = revParse(cwd, 'HEAD');

  // Rama destino (nombre). Default = rama actual vía symbolic-ref (detached → error).
  // --branch se pasa como NOMBRE (no SHA): se valida que refs/heads/<branch> exista.
  let branchName;
  if (opts.branch) {
    try {
      revParse(cwd, [`refs/heads/${opts.branch}`]);
      branchName = opts.branch;
    } catch {
      throw new PreconditionError(`No existe la rama local refs/heads/${opts.branch}.`);
    }
  } else {
    try {
      branchName = execGit(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
    } catch {
      throw new PreconditionError('HEAD está detached; no se puede determinar la rama local.');
    }
  }
  const branch = branchName;

  // 2. Rama destino main/master: reglas de bloqueo (FF-02, FF-04).
  if (branchNamesEqual(branchName, 'main')) {
    // main solo se publica si --allow-main es explícito; --ff-main no aplica a main.
    if (allowMain !== true) {
      throw new PreconditionError(`No se puede publicar la rama "main": publicar main/master está prohibido. Usa --allow-main solo si la publicación directa de main es explícita e intencional.`);
    }
    if (ffMain === true) {
      throw new PreconditionError(`--ff-main no se puede usar al publicar la rama main. Usa --allow-main --ff para publicar main directamente.`);
    }
  }
  if (branchNamesEqual(branchName, 'master')) {
    // master está siempre prohibido: --allow-main solo habilita main, nunca master.
    throw new PreconditionError(`No se puede publicar la rama "master": publicar master está prohibido (--allow-main solo habilita main).`);
  }

  // 3. Árbol limpio + HEAD attached.
  const status = execGit(cwd, ['status', '--porcelain', '--untracked-files=all']);
  if (status.length > 0) {
    throw new PreconditionError('Árbol de trabajo no limpio. Commitea o descarta los cambios antes de publicar.');
  }

  // 4. --base existe localmente (refs/remotes/origin/<base>) y es ancestro de HEAD.
  const baseRef = `refs/remotes/origin/${base}`;
  let baseSha;
  try {
    baseSha = revParse(cwd, baseRef);
  } catch {
    throw new PreconditionError(`No existe refs/remotes/origin/${base} localmente. Haz git fetch primero.`);
  }
  if (!isAncestor(cwd, baseSha, branch)) {
    // Mensaje neutro: buildPlan también corre en dry-run, donde no se consultó
    // el remoto, así que no se asume que la base remota avanzó o divergió.
    throw new PreconditionError(`${base} (${baseSha.substring(0,7)}) no es ancestro de ${branchName} (${headSha.substring(0,7)}). Ejecuta git fetch origin y rebase/merge origin/${base} en ${branchName} antes de publicar.`);
  }

  // Rango de commits (más viejo → más nuevo).
  const commits = execGit(cwd, ['rev-list', '--reverse', `${baseSha}..${branch}`]).split('\n').filter(Boolean);
  if (commits.length === 0) {
    return {
      cwd, branch, branchName, base, baseSha, head: headSha, commits: [],
      entries: [], remoteDestSha: null, dryRun: opts.dryRun !== false,
      empty: true, verifyCmd: resolveVerify(opts), ff: opts.ff === true,
      ffMain, allowMain,
      pr: opts.pr !== false, prTitle: opts.prTitle, prBody: opts.prBody,
    };
  }
  if (commits[commits.length - 1] !== headSha) {
    throw new PreconditionError(`HEAD (${headSha.substring(0,7)}) no es el último commit del rango ${base}..${branchName}.`);
  }

  // 6. Cada commit: 1 padre, sin gpgsig, parseable.
  const commitInfos = [];
  for (const sha of commits) {
    const info = parseCommit(cwd, sha);
    if (info.parents.length !== 1) {
      throw new PreconditionError(`Commit ${sha.substring(0,7)} tiene ${info.parents.length} padres (merge). Solo se soportan commits con 1 padre.`);
    }
    commitInfos.push(info);
  }

  // 7. Verify (ADV-005).
  const verifyCmd = resolveVerify(opts);

  // 8. Modos permitidos, sin submodules/gpgsig/>100MB, ≤1000 entradas/tree.
  const entriesPlan = [];
  for (let ci = 0; ci < commitInfos.length; ci++) {
    const info = commitInfos[ci];
    const parent = ci === 0 ? baseSha : commitInfos[ci - 1].sha;
    const changes = diffNameStatus(cwd, parent, info.sha);
    const commitEntries = [];
    for (const ch of changes) {
      if (ch.code === 'D' || ch.code === 'R') {
        const oldPath = ch.code === 'R' ? ch.oldPath : ch.path;
        const e = treeEntry(cwd, parent, oldPath);
        if (e.mode === '160000') throw new PreconditionError(`Submodule/gitlink en ${oldPath}: no soportado por push-api.`);
        commitEntries.push({ path: oldPath, mode: e.mode, type: e.type, sha: null, delete: true });
      }
      if (ch.code !== 'D') {
        const e = treeEntry(cwd, info.sha, ch.path);
        if (e.mode === '160000') throw new PreconditionError(`Submodule/gitlink en ${ch.path}: no soportado por push-api.`);
        if (!ALLOWED_MODES.has(e.mode)) {
          throw new PreconditionError(`Modo no soportado ${e.mode} en ${ch.path} (commit ${info.sha.substring(0,7)}).`);
        }
        if (e.type !== 'blob') throw new PreconditionError(`Tipo no soportado ${e.type} en ${ch.path}.`);
        const size = Number(execGit(cwd, ['cat-file', '-s', e.sha]));
        if (size > 100 * 1024 * 1024) {
          throw new PreconditionError(`Blob >100MB en ${ch.path} (${Math.round(size / 1024 / 1024)} MB): abortar pre-subida.`);
        }
        commitEntries.push({ path: ch.path, mode: e.mode, type: 'blob', sha: e.sha, delete: false });
      }
    }
    if (commitEntries.length > 1000) {
      throw new PreconditionError(`Más de 1000 entradas en el tree del commit ${info.sha.substring(0,7)}: push-api v1 no soporta chunking.`);
    }
    entriesPlan.push({ commit: info.sha, parent, entries: commitEntries, message: info.message, author: info.author, committer: info.committer });
  }

  // SHA remoto previo de la rama destino (para reporte), si existe localmente.
  let remoteDestSha = null;
  try {
    remoteDestSha = revParse(cwd, `refs/remotes/origin/${branchName}`);
  } catch {
    // rama destino no existe remoto aún: creación nueva
  }

  return {
    cwd, branch, branchName, base, baseSha, head: headSha, commits: commitInfos,
    entries: entriesPlan, remoteDestSha, dryRun: opts.dryRun !== false,
    empty: false, verifyCmd, ff: opts.ff === true, pr: opts.pr !== false,
    ffMain, allowMain,
    prTitle: opts.prTitle, prBody: opts.prBody,
  };
}

function resolveVerify(opts) {
  if (opts.noVerify || opts.verify === false) return null; // omitido explícito; se advierte en publish
  if (opts.verify) return opts.verify;
  throw new PreconditionError('Falta --verify <comando> o --no-verify. Ejemplo: --verify "npm test" o --no-verify para omitir (no recomendado).');
}


