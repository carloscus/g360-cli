/**
 * @file src/lib/task-remote.js
 * @description `g360 task finish --remote` (Q-028c-2b): plan remoto sin gh ni
 * escrituras, y aplicación remota (publicar rama + PR hacia main +
 * verify-remote + COLA `hecha`) solo si TODO lo remoto salió OK.
 *
 * Alcance (vinculante):
 * - `--remote` sin `--yes` (o con `--dry-run`) = PLAN remoto: 0 llamadas gh,
 *   0 escrituras, sin verificación local.
 * - `--remote --yes` = finish local (verify → commit → COLA `en revision` +
 *   metadata) y DESPUÉS publicación remota: publicar rama (NUNCA main/master)
 *   + PR hacia main + verify-remote + COLA `hecha` + metadata `hecha`,
 *   solo si TODO lo remoto salió OK.
 * - FUERA: --merge, --ff-main, --allow-main (rechazo exit 2 "requiere fila
 *   propia"), force, borrado de refs remotas, release.
 * - NUNCA se borra worktree/rama/metadatos con PR abierto; fallo posterior a
 *   publicar conserva todo y reporta estado parcial. Nunca se anuncia ni se
 *   ejecuta borrado de worktree/rama/metadatos en texto/help/docs.
 *
 * Diseño:
 * - Todo mensaje al usuario y campo `error` del audit pasa por `redactToken`;
 *   nunca interpola `err.stderr`/`err.stdout` crudos.
 * - Cualquier fallo MANEJADO -> exitCode 2; 1 solo excepción inesperada
 *   escapa (convención del comando task).
 * - `runGit` inyectable para tests offline (git real en tmp, sin red).
 * - Audit best-effort: si falla writeAudit -> warning explícito (no silencio).
 *   Comparte `~/.g360/logs/push-api-audit.jsonl` con push-api (mismo
 *   resolveAuditFile); no se cambia el path.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  TaskError,
  defaultGitRunner,
  normalizeTaskId,
  validateBranchSyntax,
  branchNamesEqual,
  readTaskMetadataFile,
} from './task.js';
import {
  resolveFinishContext,
  resolveVerifyCommand,
  resolveTargetBranch,
  planColaRevision,
  planColaHecha,
  applyColaHecha,
  writeMetadataStateAtomic,
  TASK_STATE_IN_REVIEW,
  TASK_STATE_HECHA,
} from './task-finish.js';
import { buildPlan } from './apipush/plan.js';
import {
  publish,
  reconcileBaseTrackingRef,
  updateBranchTrackingRef,
  verifyRemoteRef,
} from './apipush/publish.js';
import { ensurePr } from './apipush/pr.js';
import { ghUser, redactToken } from './apipush/gh-shell.js';
import { resolveAuditFile, appendAuditLog } from './apipush/audit.js';

// Slug owner/name válido: owner/repo sin caracteres que rompan endpoints.
const SLUG_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
// Caracteres que rompen endpoints de GitHub en una rama.
const BRANCH_BAD_CHARS = /[#%?&]/;

/** Cap de caracteres del `reason` que se graba en audit (solo audit). */
const REASON_CAP = 500;

/** Nombre del archivo de audit por defecto (misma convención que push-api). */
export const DEFAULT_AUDIT_FILE = resolveAuditFile();

/**
 * Capa `reason` a `REASON_CAP` y agrega `[...]` si se truncó.
 * @param {string} reason
 * @returns {string}
 */
function capReason(reason) {
  const r = String(reason ?? '').trim();
  if (r.length <= REASON_CAP) return r;
  return r.slice(0, REASON_CAP) + ' [...]';
}

function gitDetail(res) {
  const text = String((res && (res.stderr || res.stdout)) || '').trim();
  return text || 'sin salida';
}

/**
 * Valida el slug y la rama antes de cualquier llamada gh. Lanza TaskError
 * (exit 2) si no son válidos.
 * @param {string} slug
 * @param {string} branch
 * @returns {void}
 */
export function validateSlugAndBranch(slug, branch) {
  if (!SLUG_RE.test(slug)) {
    throw new TaskError(`Slug inválido "${slug}": se esperaba owner/name (p. ej. carloscus/g360-cli).`);
  }
  if (branchNamesEqual(branch, 'main') || branchNamesEqual(branch, 'master')) {
    throw new TaskError(
      `No se puede publicar la rama "${branch}": publicar main/master está prohibido.`
    );
  }
  if (BRANCH_BAD_CHARS.test(branch)) {
    throw new TaskError(
      `Rama "${branch}" contiene caracteres no permitidos para endpoints de GitHub (# % ? &).`
    );
  }
  validateBranchSyntax(branch);
}

/**
 * Lee el estado actual de la fila de la tarea en COLA.md.
 * @param {string} colaPath
 * @param {{taskId:string, repo:string}} opts
 * @returns {string|null} estado normalizado (lowercase) o null si no hay fila.
 */
function leerEstadoCola(colaPath, { taskId, repo }) {
  const normalizedId = normalizeTaskId(taskId);
  const content = fs.readFileSync(colaPath, 'utf8');
  const rows = parseColaRowsSafe(content);
  const matches = rows.filter((r) => r.idNorm === normalizedId);
  if (matches.length === 0) return null;
  const row = matches[0];
  if (!row.repos.some((r) => r.toLowerCase() === String(repo).toLowerCase())) return null;
  return String(row.estado || '').trim().toLowerCase() || null;
}

/**
 * Parsea filas de COLA.md sin lanzar si la tabla carece de header Estado.
 * Se usa solo para leer el estado actual (revalidación), no para editar.
 * @param {string} content
 * @returns {Array<{estado:string, idNorm:string, repos:Array<string>}>}
 */
function parseColaRowsSafe(content) {
  const lines = String(content).split(/\r?\n/);
  const map = findColaHeaderMapSafe(lines);
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/^\s*\|/.test(line)) continue;
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 3) continue;
    const idRaw = cells[1];
    if (!idRaw || /^ID$/i.test(idRaw)) continue;
    const estadoIdx = map && typeof map.estadoIdx === 'number' ? map.estadoIdx : cells.length - 1;
    const estado = cells[estadoIdx] || '';
    const repos = (cells[2] || '').split(/[;,]/).map((r) => r.trim()).filter(Boolean);
    rows.push({ estado, idNorm: normalizeTaskIdSafe(idRaw), repos });
  }
  return rows;
}

function findColaHeaderMapSafe(lines) {
  const headerIdx = lines.findIndex((l) => /^\|\s*ID\s*\|/.test(l));
  if (headerIdx < 0) return null;
  const headerCells = lines[headerIdx].split('|').map((c) => c.trim().toLowerCase());
  const estadoIdx = headerCells.indexOf('estado');
  return { estadoIdx: estadoIdx >= 0 ? estadoIdx : null };
}

function normalizeTaskIdSafe(idRaw) {
  try {
    return normalizeTaskId(idRaw);
  } catch {
    return String(idRaw ?? '').toLowerCase();
  }
}

/**
 * Preflight read-only del contexto remoto: rechaza rama main/master
 * (case-insensitive) y resuelve el slug (`resolveSlug` reutilizando el
 * resolvedor de contexto de task-finish.js) ANTES de cualquier llamada gh.
 * No usa gh; no muta refs. Acepta COLA `en curso` o `en revision` (deja la
 * COLA en `en revision` si venía `en curso`, idempotente si ya lo está).
 * @param {Object} params
 * @param {string} params.workspaceDir
 * @param {string} params.taskId
 * @param {Function} [params.runGit]
 * @returns {Promise<{root, projectsDir, colaPath, metadataPath, meta, worktreePath, colaPlan, slug, owner, repo}>}
 */
export async function preflightRemoteContext({ workspaceDir, taskId, runGit = defaultGitRunner }) {
  const normalizedId = normalizeTaskId(taskId);
  const plan = {};
  const ctx = await resolveFinishContext({ workspaceDir, normalizedId, runGit, plan });
  const { meta, worktreePath, repo, colaPath } = ctx;
  const branch = meta.branch;

  // Seguridad M-2: nunca publicar main/master (case-insensitive).
  if (branchNamesEqual(branch, 'main') || branchNamesEqual(branch, 'master')) {
    throw new TaskError(
      `No se puede publicar la rama "${branch}": publicar main/master está prohibido. ` +
        'Usá una rama propia de la tarea (feat/...) y reejecutá "g360 task finish --remote".'
    );
  }
  validateBranchSyntax(branch);

  // COLA: aceptar `en curso` (pasa a `en revision`) o `en revision` (idempotente).
  // planColaRevision (dentro de resolveFinishContext) solo PLANIFICA el cambio;
  // la escritura real a COLA ocurre en finishTask/applyCola (transacción local)
  // o en applyColaHecha (transacción remota). Nunca se reescribe dos veces.

  // Resolver slug desde el remote origin (misma lógica que buildPlan.resolveSlug,
  // pero read-only y antes de cualquier llamada gh).
  const repoDir = path.join(ctx.projectsDir, meta.repo);
  const remoteRes = await runGit(['-C', repoDir, 'remote', 'get-url', 'origin'], {
    cwd: repoDir,
  });
  if (!remoteRes || remoteRes.code !== 0) {
    throw new TaskError(
      `No se encontró remote origin en "${repoDir}" y no se pasó --repo. ` +
        'No se puede resolver owner/name para publicar.'
    );
  }
  const url = String(remoteRes.stdout || '').trim();
  const m = url.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (!m) {
    throw new TaskError(`No se pudo parsear owner/name desde el remote origin: ${redactToken(url)}`);
  }
  const slug = `${m[1]}/${m[2]}`;
  if (!SLUG_RE.test(slug)) {
    throw new TaskError(`Slug inválido "${slug}": se esperaba owner/name (p. ej. carloscus/g360-cli).`);
  }
  const owner = slug.split('/')[0];

  return {
    root: ctx.root,
    projectsDir: ctx.projectsDir,
    colaPath: ctx.colaPath,
    metadataPath: ctx.metadataPath,
    meta,
    worktreePath: ctx.worktreePath,
    colaPlan: ctx.colaPlan,
    slug,
    owner,
    repo: meta.repo,
  };
}

/**
 * Revalida que la COLA esté en `en revision` justo antes de publicar.
 * Se llama tras el finish local (que deja COLA en `en revision`) y ANTES de
 * cualquier llamada API de publicación. Si no está en `en revision` ->
 * TaskError (exit 2), sin publicar, COLA intacta.
 * @param {string} colaPath
 * @param {{taskId:string, repo:string}} opts
 * @returns {void}
 */
export function revalidarColaEnRevision(colaPath, { taskId, repo }) {
  const estado = leerEstadoCola(colaPath, { taskId, repo });
  if (estado !== TASK_STATE_IN_REVIEW) {
    const detalle = estado === null ? 'no tiene fila para esta tarea' : `estado "${estado}"`;
    throw new TaskError(
      `COLA.md: la tarea "${normalizeTaskId(taskId)}" está ${detalle}; se esperaba "${TASK_STATE_IN_REVIEW}" ` +
        'para publicar. Ejecutá primero "g360 task finish --yes" (modo local, deja COLA en revision) ' +
        'o verificá la COLA.'
    );
  }
}

/**
 * Planifica el finish remoto sin gh ni escrituras. El árbol puede estar sucio:
 * se construye con git local (rev-parse/rev-list/symbolic-ref/remote get-url).
 * Las lecturas de HEAD / status / rev-list se hacen sobre el WORKTREE de la
 * tarea (donde vive la rama feat/...); `refs/remotes/origin/<base>` se lee del
 * repo principal (los refs remotos se comparten entre worktrees de un mismo repo).
 * @param {Object} params
 * @param {string} params.taskId
 * @param {string} params.repo - nombre local del repo
 * @param {string} params.repoDir - repo principal (para refs/remotes/origin/*)
 * @param {string} params.worktreeDir - worktree de la tarea (para HEAD, status, rev-list)
 * @param {string} params.branch - rama de la tarea
 * @param {string} params.base - rama base (resolveTargetBranch)
 * @param {string} params.slug - owner/name
 * @param {string} params.owner - owner del slug
 * @param {Function} [params.runGit]
 * @param {string} [params.verifyCmd] - comando de verificación (heredado del finish local)
 * @returns {Promise<{status:'plan'|'error', exitCode:number, plan:Object, warnings:string[], error?:string}>}
 */
export async function planRemoteFinish({
  taskId,
  repo,
  repoDir,
  worktreeDir,
  branch,
  base,
  slug,
  owner,
  runGit = defaultGitRunner,
  verifyCmd,
}) {
  const warnings = [];
  const normalizedId = normalizeTaskId(taskId);
  let dirty;

  // F-01: base === 'main' (resuelto con la misma lógica del finish local)
  // ANTES de buildPlan. SI base !== 'main' -> error exit 2, 0 gh/escrituras.
  const resolvedBase = await resolveTargetBranch({ repoDir, runGit });
  if (resolvedBase.branch !== 'main') {
    return {
      status: 'error',
      exitCode: 2,
      plan: { taskId: normalizedId, repo, slug, owner, branch, base: resolvedBase.branch },
      warnings,
      error: `Seguridad M-2: la rama base "${resolvedBase.branch}" no es "main". ` +
        'No se abre PR contra otra base. Usá un repo cuya base remota sea main.',
    };
  }
  base = resolvedBase.branch;

  // dirty: git status --porcelain no vacío (sobre el worktree de la tarea).
  const statusRes = await runGit(['-C', worktreeDir, 'status', '--porcelain'], {
    cwd: worktreeDir,
  });
  if (!statusRes || statusRes.code !== 0) {
    return {
      status: 'error',
      exitCode: 2,
      plan: { taskId: normalizedId, repo, slug, owner, branch, base },
      warnings,
      error: `git status falló en "${worktreeDir}": ${gitDetail(statusRes)}`,
    };
  }
  dirty = String(statusRes.stdout || '').trim().length > 0;
  if (dirty) {
    const n = String(statusRes.stdout || '').trim().split(/\r?\n/).filter(Boolean).length;
    warnings.push(`hay ${n} cambios sin commitear que se commitearán y publicarán con --yes`);
  }

  // head: rev-parse HEAD del worktree de la tarea (donde vive la rama feat/...).
  const headRes = await runGit(['-C', worktreeDir, 'rev-parse', 'HEAD'], { cwd: worktreeDir });
  if (!headRes || headRes.code !== 0) {
    return {
      status: 'error',
      exitCode: 2,
      plan: { taskId: normalizedId, repo, slug, owner, branch, base },
      warnings,
      error: `No se pudo leer HEAD del worktree "${worktreeDir}": ${gitDetail(headRes)}`,
    };
  }
  const headSha = String(headRes.stdout || '').trim();

  // baseSha: rev-parse refs/remotes/origin/<base> (del repo principal).
  const baseRefRes = await runGit(
    ['-C', repoDir, 'rev-parse', `refs/remotes/origin/${base}`],
    { cwd: repoDir }
  );
  if (!baseRefRes || baseRefRes.code !== 0) {
    return {
      status: 'error',
      exitCode: 2,
      plan: { taskId: normalizedId, repo, slug, owner, branch, base },
      warnings,
      error: `No existe refs/remotes/origin/${base} localmente. Ejecutá "git fetch origin" y reintentá.`,
    };
  }
  const baseSha = String(baseRefRes.stdout || '').trim();

  // commits: rev-list --reverse baseSha..head (sobre el worktree de la tarea).
  const revListRes = await runGit(
    ['-C', worktreeDir, 'rev-list', '--reverse', `${baseSha}..${headSha}`],
    { cwd: worktreeDir }
  );
  if (!revListRes || revListRes.code !== 0) {
    return {
      status: 'error',
      exitCode: 2,
      plan: { taskId: normalizedId, repo, slug, owner, branch, base },
      warnings,
      error: `git rev-list falló en "${worktreeDir}": ${gitDetail(revListRes)}`,
    };
  }
  const commits = String(revListRes.stdout || '').trim().split(/\s+/).filter(Boolean);

  const verify = verifyCmd ? { cmd: verifyCmd, executed: false } : null;

  // F-07: plan estable (proyección). Sin entries, cwd, repoDir, worktreeDir,
  // ff*, ffMain, allowMain. verify indica cmd y executed.
  const plan = {
    taskId: normalizedId,
    repo,
    slug,
    owner,
    branch,
    base,
    head: headSha,
    baseSha,
    commitCount: commits.length,
    verify,
    dirty,
    empty: commits.length === 0,
    dryRun: false,
    pr: true,
  };

  return { status: 'plan', exitCode: 0, plan, warnings };
}

/**
 * Aplica el finish remoto: publicar rama + PR hacia main + verify-remote +
 * COLA `hecha` + metadata `hecha`, solo si TODO lo remoto salió OK.
 * NUNCA borra worktree/rama/metadatos con PR abierto.
 * @param {Object} params
 * @param {string} params.taskId
 * @param {string} params.repo - nombre local del repo
 * @param {string} params.repoDir - repo principal
 * @param {string} params.worktreeDir - worktree de la tarea
 * @param {string} params.branch - rama de la tarea
 * @param {string} params.base - rama base (main)
 * @param {string} params.metadataPath
 * @param {string} params.colaPath
 * @param {string} params.verifyCmd - comando de verificación (STRING del finish local)
 * @param {string} params.reason - motivo (audit; cap 500)
 * @param {string} [params.auditFile] - ruta audit JSONL (default push-api-audit.jsonl)
 * @param {Function} [params.gh = ghApi] - (endpoint, method, body) => Promise (DI)
 * @param {Function} [params.runGit = defaultGitRunner]
 * @param {string} [params.slug] - owner/name ya resuelto (evita repetir preflight; W6)
 * @param {string} [params.owner] - owner ya resuelto (evita repetir preflight; W6)
 * @param {string} [params.actor] - login de gh ya resuelto (evita repetir ghUser; W6)
 * @returns {Promise<{status:'ok'|'error'|'noop', exitCode:number, plan, pr, verify, audit, warnings, error}>}
 */
export async function applyRemoteFinish({
  taskId,
  repo,
  repoDir,
  worktreeDir,
  branch,
  base,
  metadataPath,
  colaPath,
  verifyCmd,
  reason,
  auditFile,
  gh,
  runGit = defaultGitRunner,
  // Contexto ya resuelto por el llamador (task finish --remote --yes). Cuando se
  // pasan, se salta la resolución de slug/owner y la verificación de sesión gh
  // para no duplicar preflight ni ghUser (W6).
  slug: slugParam,
  owner: ownerParam,
  actor: actorParam,
}) {
  const warnings = [];
  const normalizedId = normalizeTaskId(taskId);
  const ghApi = gh;
  const auditPath = auditFile || DEFAULT_AUDIT_FILE;
  let actor = actorParam ?? null;
  let step = null;
  let outcome = 'failed';
  let prResult = null;
  let verifyResult = 'not-run';
  let publishStep = null;
  let slug = slugParam ?? null;
  let owner = ownerParam ?? null;
  let remotePrevSha = { base: null, branch: null };
  let plan;

  const baseAudit = () => ({
    operation: 'task-finish-remote',
    taskId: normalizedId,
    ts: new Date().toISOString(),
    actor,
    repo,
    slug,
    branch,
    base,
    remotePrevSha: { ...remotePrevSha },
    head: null,
    commits: 0,
    reason: redactToken(capReason(reason)),
    publishStep,
    pr: prResult ? { number: prResult.number, url: prResult.url } : null,
    verify: verifyResult,
    outcome,
    step,
    error: null,
  });

  const writeAudit = async (entry) => {
    try {
      appendAuditLog(auditPath, entry);
    } catch (err) {
      // F-12: si falla escribir audit -> warning explícito, nunca cambia el exit.
      warnings.push(`No se pudo escribir el audit JSONL ("${auditPath}"): ${redactToken(err.message || String(err))}.`);
    }
  };

  try {
    // (1) resolveSlug (local) → slug, owner; validar slug y branch.
    // Si el llamador ya resolvió slug/owner (task finish --remote --yes),
    // no se repite preflightRemoteContext (W6: 1 sola vez).
    let ctx;
    if (!slug || !owner) {
      try {
        ctx = await preflightRemoteContext({
          workspaceDir: path.dirname(repoDir),
          taskId: normalizedId,
          runGit,
        });
        slug = ctx.slug;
        owner = ctx.owner;
      } catch (err) {
        if (err instanceof TaskError) {
          step = 'preflight';
          outcome = 'failed';
          throw err;
        }
        throw err;
      }
    }
    validateSlugAndBranch(slug, branch);

    // C2 / F-01: validar base === 'main' (resuelto desde origin/HEAD) ANTES de
    // buildPlan/cualquier publicación. Si origin/HEAD no es main -> exit 2,
    // 0 llamadas gh/escrituras.
    const resolvedBase = await resolveTargetBranch({ repoDir, runGit });
    if (resolvedBase.branch !== 'main') {
      const err = new TaskError(
        `Seguridad M-2: la rama base "${resolvedBase.branch}" no es "main". ` +
          'No se abre PR contra otra base.'
      );
      step = 'preflight';
      outcome = 'failed';
      throw err;
    }

    // F-02: revalidar COLA == `en revision` ANTES de cualquier llamada API de
    // publicación (incluida la sesión gh). Si no está en `en revision` ->
    // exit 2 sin publicar, COLA intacta, 0 llamadas gh.
    try {
      revalidarColaEnRevision(colaPath, { taskId: normalizedId, repo });
    } catch (err) {
      step = 'preflight';
      outcome = 'failed';
      throw err;
    }

    // (2) ghUser(gh) preflight: verificar sesión de gh antes de cualquier escritura.
    // Si el llamador ya resolvió actor (task finish --remote --yes), no se
    // repite ghUser (W6: 1 sola vez).
    let login = actor;
    if (!login) {
      try {
        const user = await ghUser(ghApi);
        login = user && user.login ? String(user.login) : null;
      } catch (err) {
        step = 'preflight';
        outcome = 'failed';
        actor = null;
        throw new TaskError(
          `Sin sesión de gh: no se pudo obtener el usuario autenticado. gh api user falló: ${redactToken(err.message || String(err))}. Autenticá con "gh auth login" y reintentá.`
        );
      }
    }
    actor = login;

    // (3) reconcileBaseTrackingRef: si el SHA remoto de la base no existe
    // localmente -> exit 2 accionable "git fetch origin y reintentá".
    let reconcile;
    try {
      reconcile = await reconcileBaseTrackingRef({ cwd: repoDir, slug, base, gh: ghApi });
      remotePrevSha.base = reconcile.remoteBaseSha;
    } catch (err) {
      // F-04: PreconditionError (y cualquier error de reconcile) -> exit 2.
      step = 'reconcile';
      outcome = 'failed';
      throw err;
    }

    // (4) buildPlan (F-01: base ya validada === 'main' en preflight/plan).
    plan = buildPlan({
      cwd: worktreeDir,
      repo: slug,
      branch,
      base,
      dryRun: false,
      verify: verifyCmd,
      pr: true,
      ff: false,
      ffMain: false,
      allowMain: false,
    });
    Object.assign(plan, { slug, owner });
    Object.assign(plan, {
      taskId: normalizedId,
      repo, // nombre local del repo (contrato de salida del plan)
      dirty: false, // buildPlan exige árbol limpio; si llegó hasta aquí, no hay cambios sin commitear
      commitCount: plan.commits.length,
    });
    remotePrevSha.branch = plan.remoteDestSha;

    // F-10: rango vacío => outcome noop, exit 0, COLA queda como está (no auto-hecha).
    if (plan.empty) {
      step = 'plan';
      outcome = 'noop';
      const warn = `La rama "${branch}" está igualada a "${base}": no hay nada que publicar; la tarea queda en revisión.`;
      warnings.push(warn);
      const auditEntry = {
        ...baseAudit(),
        slug,
        owner,
        step: 'plan',
        actor: login,
        head: plan.head,
        commits: plan.commits.length,
        verify: 'not-run',
        outcome: 'noop',
      };
      await writeAudit(auditEntry);
      return {
        status: 'noop',
        exitCode: 0,
        plan: planProjection(plan),
        pr: null,
        verify: 'not-run',
        audit: auditEntry,
        warnings,
      };
    }

    // (5) publish(plan, gh).
    let publishResult;
    try {
      step = 'publish';
      publishResult = await publish(plan, ghApi, {});
      publishStep = publishResult.step;
    } catch (err) {
      step = 'publish';
      outcome = 'failed';
      const isPublishError = err && err.name === 'PublishError';
      const refTouched = isPublishError && err.refTouched === true;
      const msg = refTouched
        ? `La rama "${branch}" QUEDÓ PUBLICADA en remoto (el paso de publicación tocó la ref), pero falló un paso posterior: ${redactToken(err.message || String(err))}`
        : `Fallo al publicar la rama "${branch}": ${redactToken(err.message || String(err))}`;
      throw new TaskError(msg);
    }

    // (6) verifyRemoteRef(plan, gh, plan.head).
    try {
      step = 'verify-remote';
      await verifyRemoteRef(plan, ghApi, plan.head);
      verifyResult = 'ok';
    } catch (err) {
      step = 'verify-remote';
      outcome = 'failed';
      verifyResult = 'failed';
      throw new TaskError(
        `verify-remote falló para "${branch}": ${redactToken(err.message || String(err))}`
      );
    }

    // (7) updateBranchTrackingRef(plan, plan.head).
    // No es crítico para ramas de tarea (no-main): el tracking remoto queda
    // intacto. Si falla, solo warning.
    try {
      updateBranchTrackingRef(plan, plan.head);
    } catch (err) {
      warnings.push(`No se pudo actualizar el tracking ref de "${branch}": ${redactToken(err.message || String(err))}`);
    }

    // (8) ensurePr(plan, gh, plan.head).
    let pr;
    try {
      step = 'pr';
      pr = await ensurePr(plan, ghApi, plan.head);
      prResult = {
        created: pr.created,
        existing: pr.existing,
        number: pr.number,
        url: pr.htmlUrl,
      };
    } catch (err) {
      step = 'pr';
      outcome = 'failed';
      verifyResult = 'ok';
      const msg = `La rama "${branch}" QUEDÓ PUBLICADA, pero falló crear/reportar el PR hacia "${base}": ${redactToken(err.message || String(err))}`;
      throw new TaskError(msg);
    }

    // (9) outcome ok.
    outcome = publishResult.skipped ? 'already-published' : 'published';

    // (10) SOLO si verify + PR OK: cierre de COLA `hecha` (CAS, idempotente).
    // applyColaHecha lanza TaskError si la COLA no está en `en revision`.
    // Seteamos step antes de llamar para que, si falla, el audit registre
    // 'cola-hecha' (y no quede stale en 'pr').
    step = 'cola-hecha';
    let colaHecha = false;
    try {
      const colaResult = applyColaHecha({ colaPath, taskId: normalizedId, repo });
      colaHecha = colaResult.executed || colaResult.action === 'unchanged';
    } catch (err) {
      // Error real: la operación no se completó. Propagar (exit 2), conservar todo.
      throw err;
    }

    // (11) metadata.state -> `hecha` (F-06), atómico/CAS. Si falla, reportar
    // estado parcial + warning (no rompe el exit si COLA ya pasó a hecha).
    let metadataHecha = false;
    try {
      const meta = readTaskMetadataFile(metadataPath);
      const yaHecha = String(meta.state || '').trim().toLowerCase() === TASK_STATE_HECHA;
      if (!yaHecha) {
        writeMetadataStateAtomic(metadataPath, TASK_STATE_HECHA);
      }
      metadataHecha = true;
    } catch (err) {
      warnings.push(`No se pudo actualizar los metadatos a "${TASK_STATE_HECHA}": ${redactToken(err.message || String(err))}. COLA quedó en "${TASK_STATE_HECHA}"; revisá los metadatos.`);
    }

    // (12) NO hay borrado: worktree, rama y metadatos se conservan con PR abierto.

    const finalEntry = {
      ...baseAudit(),
      slug,
      owner,
      step: null,
      actor: login,
      head: plan.head,
      commits: plan.commits.length,
      verify: verifyResult,
      outcome,
      publishStep,
      pr: prResult ? { number: prResult.number, url: prResult.url, existing: prResult.existing } : null,
    };
    await writeAudit(finalEntry);

    return {
      status: 'ok',
      exitCode: 0,
      plan: planProjection(plan),
      pr: prResult ? { number: prResult.number, url: prResult.url, existing: prResult.existing } : null,
      verify: verifyResult,
      audit: finalEntry,
      warnings,
    };
  } catch (err) {
    // F-04: PreconditionError (buildPlan/reconcile) y PublishError (publish/
    // verify/pr) son errores manejados => exit 2, no excepción inesperada (1).
    const isManagedError =
      err instanceof TaskError ||
      err?.name === 'PreconditionError' ||
      err?.name === 'PublishError';
    if (isManagedError) {
      const entry = {
        ...baseAudit(),
        step: step || 'preflight',
        actor,
        error: redactToken(err.message || String(err)),
        outcome: step ? 'failed' : outcome,
        slug,
        owner,
        head: plan ? plan.head : null,
        commits: plan ? plan.commits.length : 0,
        verify: verifyResult,
        pr: prResult ? { number: prResult.number, url: prResult.url, existing: prResult.existing } : null,
        publishStep,
      };
      await writeAudit(entry);
      return {
        status: 'error',
        exitCode: 2,
        plan: null,
        pr: prResult ? { number: prResult.number, url: prResult.url, existing: prResult.existing } : null,
        verify: verifyResult,
        audit: entry,
        warnings,
        error: redactToken(err.message || String(err)),
      };
    }
    throw err;
  }
}

/**
 * Proyección estable del plan para salida pública (F-07). Sin entries,
 * cwd, repoDir, worktreeDir, ff*, ffMain, allowMain.
 * @param {Object} plan
 * @returns {Object}
 */
export function planProjection(plan) {
  const verify = plan.verify
    ? { cmd: plan.verify.cmd, executed: plan.verify.executed }
    : plan.verifyCmd
      ? { cmd: plan.verifyCmd, executed: false }
      : null;
  return {
    taskId: plan.taskId,
    repo: plan.repo,
    slug: plan.slug,
    owner: plan.owner,
    branch: plan.branch,
    base: plan.base,
    head: plan.head,
    baseSha: plan.baseSha,
    commitCount: plan.commitCount,
    verify,
    dirty: plan.dirty,
    empty: plan.empty,
    dryRun: plan.dryRun,
    pr: plan.pr,
  };
}
