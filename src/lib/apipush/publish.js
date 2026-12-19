/**
 * @file src/lib/apipush/publish.js
 * @description Secuencia de publicación vía GitHub REST API (solo --apply).
 * Recibe la función `gh` como parámetro (DI) para que los tests no usen
 * red ni `gh` real. Nunca force:true. Cualquier mismatch de SHA aborta
 * sin tocar la ref hasta el paso 4.
 */

import { treeOf } from './git-objects.js';
import { redactToken } from './gh-shell.js';

/**
 * Error de publicación con contexto de qué paso falló y si se tocó la ref.
 */
class PublishError extends Error {
  constructor(message, { step, refTouched = false, retryable = false } = {}) {
    super(message);
    this.name = 'PublishError';
    this.step = step;
    this.refTouched = refTouched;
    this.retryable = retryable;
  }
}

/**
 * Ejecuta la secuencia de publicación.
 * @param {Object} plan - plan de buildPlan
 * @param {Function} gh - (endpoint, method, body) => Promise<res> (DI)
 * @param {Object} opts - { remoteMainSha, remoteDestSha, apply }
 * @returns {Promise<Object>} resultado
 */
export async function publish(plan, gh, opts = {}) {
  const { apply = false } = opts;
  const slug = plan.slug;
  const head = plan.head;
  const branch = plan.branchName;

  // Paso 1: GET /repos/{slug}/git/ref/heads/<base> → comparar con origin/<base> local.
  const remoteBase = await gh(`repos/${slug}/git/ref/heads/${plan.base}`, 'GET');
  const remoteBaseShaValue = remoteBase.object.sha;
  if (remoteBaseShaValue !== plan.baseSha) {
    throw new PublishError(
      `SHA remoto de ${plan.base} (${remoteBaseShaValue.substring(0,7)}) != origin/${plan.base} local (${plan.baseSha.substring(0,7)}).`,
      { step: 'ref-base' }
    );
  }

  // Paso 2: GET matching-refs → idempotencia o --ff.
  const refs = await gh(`repos/${slug}/git/matching-refs/heads/${branch}`, 'GET');
  const existing = Array.isArray(refs) ? refs.find((r) => r.ref === `refs/heads/${branch}`) : null;

  if (existing) {
    if (existing.object.sha === head) {
      // Idempotente: ref ya == HEAD. Saltar upload/creación de ref, seguir con PR si corresponde (ADV-003).
      return { step: 'ref-exists-equal', ref: existing.ref, sha: existing.object.sha, skipped: true, published: false };
    }
    // Distinto SHA: abortar salvo --ff (C3: subir commits antes del PATCH).
    if (plan.ff) {
      const remoteSha = existing.object.sha;
      const isBaseOrInRange = remoteSha === plan.baseSha || plan.commits.some((c) => c.sha === remoteSha);
      if (!isBaseOrInRange) {
        throw new PublishError(
          `--ff: el SHA remoto de ${branch} (${remoteSha.substring(0,7)}) no es la base ${plan.base} (${plan.baseSha.substring(0,7)}) ni un commit del rango local. Abortando.`,
          { step: 'ff-validate' }
        );
      }
      await uploadCommits(plan, gh, slug);
      const patched = await gh(`repos/${slug}/git/refs/heads/${branch}`, 'PATCH', { sha: head, force: false });
      return { step: 'ref-ff-patched', ref: `refs/heads/${branch}`, sha: patched.object.sha, published: true };
    }
    throw new PublishError(
      `La rama remota ${branch} ya existe en ${existing.object.sha.substring(0,7)} (local ${head.substring(0,7)}). Usa --ff para fast-forward o publica en otra rama.`,
      { step: 'ref-exists-diff' }
    );
  }

  // No --apply: dry-run terminó (solo lecturas GET).
  if (!apply) {
    return { step: 'dry-run-complete', published: false, commits: plan.commits.length };
  }

  // Subir blobs/trees/commits de todo el rango (más viejo → más nuevo), con asserts de SHA.
  await uploadCommits(plan, gh, slug);

  // Paso 4: POST /git/refs. Nunca force:true. Ante 422, releer ref remota y abortar con estado.
  let refRes;
  try {
    refRes = await gh(`repos/${slug}/git/refs`, 'POST', { ref: `refs/heads/${branch}`, sha: head });
  } catch (e) {
    if (e.exitCode === 422) {
      const current = await gh(`repos/${slug}/git/matching-refs/heads/${branch}`, 'GET');
      const currentSha = (Array.isArray(current) ? current.find((r) => r.ref === `refs/heads/${branch}`) : null)?.object?.sha;
      throw new PublishError(
        `422 al crear ref ${branch}: la ref remota ya está en ${currentSha?.substring(0,7) ?? 'desconocido'} (se esperaba ${head.substring(0,7)}). Relea el estado remoto y vuelve a intentar.`,
        { step: 'ref-create', refTouched: true, retryable: true }
      );
    }
    throw e;
  }
  if (refRes.object.sha !== head) {
    throw new PublishError(`Ref creada con SHA inesperado: ${refRes.object.sha} (esperado ${head})`, { step: 'ref-create', refTouched: true });
  }

  return { step: 'ref-created', ref: `refs/heads/${branch}`, sha: head, published: true };
}

/**
 * Sube blobs/trees/commits de todo plan.commits (más viejo → más nuevo),
 * con asserts de SHA en cada paso. Usado tanto por creación como por --ff.
 * @param {Object} plan
 * @param {Function} gh
 * @param {string} slug
 */
async function uploadCommits(plan, gh, slug) {
  const parentsByCommit = {};
  for (let ci = 0; ci < plan.commits.length; ci++) {
    parentsByCommit[plan.commits[ci].sha] = ci === 0 ? plan.baseSha : plan.commits[ci - 1].sha;
  }

  for (let ci = 0; ci < plan.commits.length; ci++) {
    const info = plan.commits[ci];
    const parentSha = parentsByCommit[info.sha];
    const parentTree = await getTreeOf(plan.cwd, parentSha);
    const localTree = await getTreeOf(plan.cwd, info.sha);

    // Construir entradas del tree.
    const entries = [];
    const uploads = [];
    for (const e of plan.entries[ci].entries) {
      if (e.delete) {
        entries.push({ path: e.path, mode: e.mode, type: e.type, sha: null });
      } else {
        uploads.push(e);
      }
    }

    // Validar límite de entradas antes de tocar blobs (ADV-011: aborta antes de leer blobs).
    const totalEntries = plan.entries[ci].entries.length;
    if (totalEntries > 1000) {
      throw new PublishError(
        `Más de 1000 entradas en el tree del commit ${info.sha.substring(0,7)}: push-api v1 no soporta chunking.`,
        { step: 'tree-entries' }
      );
    }

    // Subir blobs nuevos (cache por sha).
    const blobCache = new Map();
    for (const e of uploads) {
      let remoteSha = blobCache.get(e.sha);
      if (!remoteSha) {
        const buf = await readBlob(plan.cwd, e.sha);
        const res = await gh(`repos/${slug}/git/blobs`, 'POST', { content: buf.toString('base64'), encoding: 'base64' });
        if (res.sha !== e.sha) {
          throw new PublishError(`Blob SHA mismatch en ${e.path}: local ${e.sha} remoto ${res.sha}`, { step: 'blob' });
        }
        remoteSha = res.sha;
        blobCache.set(e.sha, remoteSha);
      }
      entries.push({ path: e.path, mode: e.mode, type: 'blob', sha: remoteSha });
    }

    // POST /git/trees → assert SHA == commit^{tree}.
    const treeRes = await gh(`repos/${slug}/git/trees`, 'POST', { base_tree: parentTree, tree: entries });
    if (treeRes.sha !== localTree) {
      throw new PublishError(`Tree SHA mismatch en commit ${info.sha.substring(0,7)}: local ${localTree} remoto ${treeRes.sha}`, { step: 'tree' });
    }

    // POST /git/commits → assert SHA == commit local.
    const commitRes = await gh(`repos/${slug}/git/commits`, 'POST', {
      message: info.message,
      tree: treeRes.sha,
      parents: info.parents,
      author: info.author,
      committer: info.committer,
    });
    if (commitRes.sha !== info.sha) {
      throw new PublishError(`Commit SHA mismatch: local ${info.sha} remoto ${commitRes.sha}`, { step: 'commit' });
    }
  }
}

/**
 * SHA del tree de un commit (local).
 * @param {string} cwd
 * @param {string} commit
 * @returns {Promise<string>}
 */
async function getTreeOf(cwd, commit) {
  return treeOf(cwd, commit);
}

/**
 * Contenido de un blob como Buffer.
 * @param {string} cwd
 * @param {string} sha
 * @returns {Promise<Buffer>}
 */
async function readBlob(cwd, sha) {
  const { gitBuf } = await import('./git-objects.js');
  return gitBuf(cwd, ['cat-file', 'blob', sha]);
}
