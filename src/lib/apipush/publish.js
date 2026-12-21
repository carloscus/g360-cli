/**
 * @file src/lib/apipush/publish.js
 * @description Secuencia de publicación vía GitHub REST API (solo --apply).
 * Recibe la función `gh` como parámetro (DI) para que los tests no usen
 * red ni `gh` real. Nunca force:true. Cualquier mismatch de SHA aborta
 * sin tocar la ref hasta el paso 4.
 */

import { treeOf, objectExists, refSha, updateRef, isAncestor } from './git-objects.js';
import { PreconditionError } from './plan.js';
import { redactToken } from './gh-shell.js';

/**
 * SHA válido de 40 caracteres hex (commit/object de git).
 */
const SHA40 = /^[0-9a-f]{40}$/;
function esSha40(sha) {
  return typeof sha === 'string' && SHA40.test(sha);
}

/**
 * Error de publicación con contexto de qué paso falló y si se tocó la ref.
 */
export class PublishError extends Error {
  constructor(message, { step, refTouched = false, retryable = false } = {}) {
    super(message);
    this.name = 'PublishError';
    this.step = step;
    this.refTouched = refTouched;
    this.retryable = retryable;
  }
}

/**
 * Ejecuta la secuencia de publicación (solo --apply; el caller decide aplicar
 * o no antes de invocar; `apply` se ignora internamente para retrocompatibilidad
 * con callers que aún lo pasen).
 * @param {Object} plan - plan de buildPlan
 * @param {Function} gh - (endpoint, method, body) => Promise<res> (DI)
 * @param {Object} opts - { remoteDestSha }
 * @returns {Promise<Object>} resultado
 */
export async function publish(plan, gh, opts = {}) {
  const slug = plan.slug;
  const head = plan.head;
  const branch = plan.branchName;

  // Paso 1: GET /repos/{slug}/git/ref/heads/<base> → comparar con origin/<base> local.
  // D3: validar que la respuesta traiga un object.sha válido (40 hex) antes de
  // usarlo, para lanzar PublishError (step ref-base) en vez de TypeError.
  const remoteBase = await gh(`repos/${slug}/git/ref/heads/${plan.base}`, 'GET');
  const remoteBaseShaValue = remoteBase && remoteBase.object ? remoteBase.object.sha : undefined;
  if (!esSha40(remoteBaseShaValue)) {
    throw new PublishError(
      `No se pudo leer un SHA remoto válido para la base ${plan.base} (GET repos/${slug}/git/ref/heads/${plan.base}): respuesta sin object.sha válido.`,
      { step: 'ref-base' }
    );
  }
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

/**
 * Reconoce el ref de seguimiento local de la base con el SHA remoto.
 * Siempre iguala al remoto (downgrade incluido si retrocedió); el guard de
 * ancestría de buildPlan es la red de seguridad. Mutar el tracking antes de
 * validar buildPlan es aceptable e idempotente. Nunca toca refs/heads/*.
 * @param {Object} opts
 * @param {string} opts.cwd
 * @param {string} opts.slug - owner/name
 * @param {string} opts.base - rama base (ej. main)
 * @param {Function} opts.gh - (endpoint, method, body) => Promise (DI)
 * @returns {Promise<{remoteBaseSha:string, changed:boolean}>}
 */
export async function reconcileBaseTrackingRef({ cwd, slug, base, gh }) {
  const endpoint = `repos/${slug}/git/ref/heads/${base}`;
  let res;
  try {
    res = await gh(endpoint, 'GET');
  } catch (err) {
    const detalle = redactToken(err.message || String(err));
    throw new PreconditionError(`No se pudo obtener el SHA remoto de la base ${base} desde ${endpoint}: ${detalle}`);
  }
  if (!res || !res.object || typeof res.object.sha !== 'string' || !esSha40(res.object.sha)) {
    throw new PreconditionError(`No se pudo obtener el SHA remoto de la base ${base} desde ${endpoint}.`);
  }
  const remoteBaseSha = res.object.sha;
  const sha7 = remoteBaseSha.substring(0, 7);
  const trackingRef = `refs/remotes/origin/${base}`;

  const localSha = refSha(cwd, trackingRef);
  if (localSha === remoteBaseSha) {
    return { remoteBaseSha, changed: false };
  }

  // Falta o difiere: el objeto remoto debe existir localmente antes de mover el tracking.
  if (!objectExists(cwd, remoteBaseSha)) {
    throw new PreconditionError(`El SHA remoto de ${base} (${sha7}) no existe localmente. Ejecuta git fetch origin y vuelve a intentar.`);
  }

  try {
    updateRef(cwd, trackingRef, remoteBaseSha);
  } catch (err) {
    throw new PreconditionError(`No se pudo reconciliar ${trackingRef} con ${sha7}: ${err.message}. Ejecuta git fetch origin y vuelve a intentar.`);
  }

  return { remoteBaseSha, changed: true };
}

/**
 * Actualiza el ref de seguimiento remoto de la rama publicada al SHA dado.
 * Lanza PublishError si git rechaza la actualización.
 * @param {Object} plan
 * @param {string} sha - SHA de 40 hex (HEAD publicado)
 * @returns {void}
 */
export function updateBranchTrackingRef(plan, sha) {
  const sha7 = sha.substring(0, 7);
  const ref = `refs/remotes/origin/${plan.branchName}`;
  try {
    updateRef(plan.cwd, ref, sha);
  } catch (err) {
    throw new PublishError(
      `La ref remota se verificó, pero no se pudo actualizar ${ref} a ${sha7}: ${err.message}`,
      { step: 'tracking-ref', refTouched: true }
    );
  }
}

/**
 * Verifica que la ref remota publicada apunte al SHA esperado.
 * Lanza PublishError si el GET falla, no tiene object.sha de 40 hex, o el SHA difiere.
 * @param {Object} plan
 * @param {Function} gh - (endpoint, method, body) => Promise (DI)
 * @param {string} expectedSha - SHA esperado de 40 hex
 * @returns {Promise<{endpoint:string, ref:string, sha:string}>}
 */
export async function verifyRemoteRef(plan, gh, expectedSha) {
  const endpoint = `repos/${plan.slug}/git/ref/heads/${plan.branchName}`;
  const branch = plan.branchName;
  const expected7 = expectedSha.substring(0, 7);
  let res;
  try {
    res = await gh(endpoint, 'GET');
  } catch (err) {
    throw new PublishError(
      `No se pudo verificar la ref remota refs/heads/${branch} tras publicar (GET ${endpoint}): ${err.message}`,
      { step: 'verify-remote', refTouched: true }
    );
  }
  const actual = res && res.object && typeof res.object.sha === 'string' ? res.object.sha : null;
  if (!esSha40(actual)) {
    throw new PublishError(
      `No se pudo verificar la ref remota refs/heads/${branch} tras publicar (GET ${endpoint}): respuesta sin object.sha`,
      { step: 'verify-remote', refTouched: true }
    );
  }
  const actual7 = actual.substring(0, 7);
  if (actual !== expectedSha) {
    throw new PublishError(
      `Verify-remote falló: refs/heads/${branch} está en ${actual7} (esperado ${expected7}) según GET ${endpoint}.`,
      { step: 'verify-remote', refTouched: true }
    );
  }
  return { endpoint, ref: res.ref || `refs/heads/${branch}`, sha: actual };
}

/**
 * --ff-main: avanza refs/heads/main remoto al SHA del head publicado por
 * fast-forward no forzado (force: false). Nunca toca refs/heads/* localmente;
 * solo actualiza el tracking ref refs/remotes/origin/main. El PATCH no se
 * reintenta ante error (gh-shell.js tampoco reintenta PATCH).
 *
 * Secuencia: precondiciones → GET main remoto (validar object.sha) → comparar
 * con plan.baseSha → isAncestor(baseSha, head) → PATCH main {sha:head, force:false}
 * → GET post PATCH (verify-remote) → updateMainTrackingRef.
 *
 * @param {Object} plan - plan de buildPlan (base, branchName, baseSha, head, cwd, slug)
 * @param {Function} gh - (endpoint, method, body) => Promise (DI)
 * @returns {Promise<{endpoint:string, ref:string, from:string, to:string}>}
 */
export async function fastForwardMain(plan, gh) {
  if (plan.base !== 'main') {
    throw new PublishError(
      `--ff-main requiere --base main (recibido "${plan.base}"). No se modificó main.`,
      { step: 'ff-main', refTouched: false }
    );
  }
  if (plan.branchName === 'main') {
    throw new PublishError(
      `--ff-main no se puede usar al publicar la rama main. Usa --allow-main --ff para publicar main directamente.`,
      { step: 'ff-main', refTouched: false }
    );
  }
  if (!esSha40(plan.baseSha)) {
    throw new PublishError(
      `--ff-main: plan.baseSha inválido (${plan.baseSha}). No se modificó main.`,
      { step: 'ff-main', refTouched: false }
    );
  }
  if (!esSha40(plan.head)) {
    throw new PublishError(
      `--ff-main: plan.head inválido (${plan.head}). No se modificó main.`,
      { step: 'ff-main', refTouched: false }
    );
  }

  const endpoint = `repos/${plan.slug}/git/ref/heads/main`;
  const patchEndpoint = `repos/${plan.slug}/git/refs/heads/main`;
  const base7 = plan.baseSha.substring(0, 7);
  const head7 = plan.head.substring(0, 7);
  const branch = plan.branchName;

  // Leer main remoto y validar object.sha de 40 hex.
  let mainRes;
  try {
    mainRes = await gh(endpoint, 'GET');
  } catch (err) {
    const detalle = redactToken(err.message || String(err));
    throw new PublishError(
      `No se pudo leer el SHA remoto de main desde ${endpoint}: ${detalle}`,
      { step: 'ff-main', refTouched: false }
    );
  }
  const mainRemoteSha = mainRes && mainRes.object && typeof mainRes.object.sha === 'string' ? mainRes.object.sha : null;
  if (!esSha40(mainRemoteSha)) {
    throw new PublishError(
      `No se pudo leer el SHA remoto de main desde ${endpoint}: respuesta sin object.sha válido.`,
      { step: 'ff-main', refTouched: false }
    );
  }

  // Comparar con plan.baseSha (el SHA que buildPlan resolvió como base).
  if (mainRemoteSha !== plan.baseSha) {
    const actual7 = mainRemoteSha.substring(0, 7);
    const esperado7 = base7;
    throw new PublishError(
      `La ref remota main cambió antes de --ff-main: actual ${actual7}, esperado ${esperado7}. La rama ${branch} ya quedó publicada; main no se modificó (no se ejecutó el PATCH de main). Revisa el estado remoto y vuelve a ejecutar el comando.`,
      { step: 'ff-main', refTouched: false }
    );
  }

  // isAncestor(baseSha, head): main base debe ser ancestro del head publicado.
  if (!isAncestor(plan.cwd, plan.baseSha, plan.head)) {
    throw new PublishError(
      `--ff-main: main base (${base7}) no es ancestro de ${branch} (${head7}). No se modificó main.`,
      { step: 'ff-main', refTouched: false }
    );
  }

  // PATCH main (force: false). Ante CUALQUIER error: releer UNA vez y abortar sin reintentar.
  try {
    await gh(patchEndpoint, 'PATCH', { sha: plan.head, force: false });
  } catch (err) {
    throw await rereadMainAfterPatchFailure(plan, gh, err, endpoint, head7);
  }

  // Verify-remote post PATCH: GET main debe ser == head.
  const postRes = await verifyMainPostFfMain(plan, gh, endpoint, head7);

  // Actualizar tracking ref local (nunca refs/heads/*).
  updateMainTrackingRef(plan, plan.head);

  return {
    endpoint,
    ref: 'refs/heads/main',
    from: plan.baseSha,
    to: plan.head,
  };
}

/**
 * Ante error del PATCH de main: releer main UNA vez y abortar sin reintentar.
 * Devuelve el PublishError (el caller lo lanza). Si la relectura GET falla,
 * se agrega el detalle "No se pudo releer main tras el error del PATCH".
 * @param {Object} plan
 * @param {Function} gh
 * @param {Error} err - error original del PATCH (redactado en el mensaje)
 * @param {string} endpoint
 * @param {string} head7
 * @returns {Promise<PublishError>}
 */
async function rereadMainAfterPatchFailure(plan, gh, err, endpoint, head7) {
  const detalle = redactToken(err.message || String(err));
  let actual7 = 'desconocido';
  let releerExtra = '';
  try {
    const res = await gh(endpoint, 'GET');
    const actual = res && res.object && typeof res.object.sha === 'string' ? res.object.sha : null;
    actual7 = actual ? actual.substring(0, 7) : 'desconocido';
  } catch (reErr) {
    const detalleReleer = redactToken(reErr.message || String(reErr));
    releerExtra = ` No se pudo releer main tras el error del PATCH: ${detalleReleer}.`;
  }
  return new PublishError(
    `El PATCH de main falló (${detalle}); tras releer, refs/heads/main está en ${actual7} (esperado ${head7}). No se reintentó el PATCH. Revisa el estado remoto y vuelve a ejecutar el comando.${releerExtra}`,
    { step: 'ff-main', refTouched: true }
  );
}

/**
 * GET post-PATCH de main: debe devolver object.sha == plan.head. Si no,
 * PublishError step 'ff-main' refTouched:true.
 * @param {Object} plan
 * @param {Function} gh
 * @param {string} endpoint
 * @param {string} head7
 * @returns {Promise<{sha:string}>}
 */
async function verifyMainPostFfMain(plan, gh, endpoint, head7) {
  let res;
  try {
    res = await gh(endpoint, 'GET');
  } catch (err) {
    const detalle = redactToken(err.message || String(err));
    throw new PublishError(
      `No se pudo verificar main tras el PATCH (verify-remote de --ff-main): ${detalle}.`,
      { step: 'ff-main', refTouched: true }
    );
  }
  const actual = res && res.object && typeof res.object.sha === 'string' ? res.object.sha : null;
  const actual7 = actual ? actual.substring(0, 7) : 'desconocido';
  if (actual !== plan.head) {
    throw new PublishError(
      `Verify-remote de --ff-main falló: refs/heads/main está en ${actual7} (esperado ${head7}) según GET ${endpoint}.`,
      { step: 'ff-main', refTouched: true }
    );
  }
  return { sha: actual };
}

/**
 * Actualiza el tracking ref local refs/remotes/origin/main al SHA dado.
 * Nunca toca refs/heads/main.
 * @param {Object} plan
 * @param {string} sha - SHA de 40 hex (head publicado)
 * @returns {void}
 */
export function updateMainTrackingRef(plan, sha) {
  const sha7 = sha.substring(0, 7);
  const ref = 'refs/remotes/origin/main';
  try {
    updateRef(plan.cwd, ref, sha);
  } catch (err) {
    throw new PublishError(
      `No se pudo actualizar refs/remotes/origin/main a ${sha7}: ${err.message}`,
      { step: 'ff-main-tracking-ref', refTouched: true }
    );
  }
}
