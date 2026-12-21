/**
 * @file src/lib/apipush/pr.js
 * @description Creación/report de PR tras publicar y merge server-side del PR.
 * head = branch (sin forks en v1).
 * 422 already exists ⇒ GET y reportar PR existente (no error).
 */

import { redactToken } from './gh-shell.js';

/**
 * SHA válido de 40 caracteres hex (commit/object de git).
 */
const SHA40 = /^[0-9a-f]{40}$/;
function esSha40(sha) {
  return typeof sha === 'string' && SHA40.test(sha);
}

/**
 * Valida que `method` sea uno de merge|squash|rebase.
 * @param {string} method
 * @throws {Error} si el método no es válido
 */
function validarMergeMethod(method) {
  if (!['merge', 'squash', 'rebase'].includes(method)) {
    throw new Error(`Método de merge inválido: ${method}.`);
  }
}

/**
 * Crea o reporta un PR.
 * @param {Object} plan
 * @param {Function} gh - (endpoint, method, body) => Promise<res> (DI)
 * @param {string} headSha
 * @returns {Promise<{created: boolean, number: number|null, htmlUrl: string|null, existing: boolean}>}
 */
export async function ensurePr(plan, gh, headSha) {
  const slug = plan.slug;
  const head = `${plan.owner}:${plan.branchName}`; // owner:branch
  const base = plan.base;
  const title = plan.prTitle || firstLine(plan.commits[plan.commits.length - 1].message);
  const body = plan.prBody || defaultBody(plan.commits);

  // Búsqueda de PR existente: GET /repos/{slug}/pulls?state=open&head=<owner>:<branch>&base=<base> (ADV-014).
  const qs = `state=open&head=${encodeURIComponent(head)}&base=${encodeURIComponent(base)}`;
  let existing;
  try {
    const list = await gh(`repos/${slug}/pulls?${qs}`, 'GET');
    existing = Array.isArray(list) ? list.find((p) => p.head.ref === plan.branchName && p.base.ref === base) : null;
  } catch (err) {
    // Si el endpoint falla por red, reintento no automático; propagamos.
    throw err;
  }

  if (existing) {
    return { created: false, existing: true, number: existing.number, htmlUrl: existing.html_url };
  }

  // POST /pulls {head, base, title, body}. 422 already exists ⇒ GET y reportar.
  try {
    const created = await gh(`repos/${slug}/pulls`, 'POST', { head, base, title, body });
    return { created: true, existing: false, number: created.number, htmlUrl: created.html_url };
  } catch (err) {
    const msg = redactToken(err.message || String(err));
    if (err.exitCode === 422 || /already exists/i.test(msg)) {
      // Releer y reportar PR existente.
      const list = await gh(`repos/${slug}/pulls?${qs}`, 'GET');
      const found = Array.isArray(list) ? list.find((p) => p.head.ref === plan.branchName && p.base.ref === base) : null;
      if (found) return { created: false, existing: true, number: found.number, htmlUrl: found.html_url };
      throw new Error(`PR ya existe (422) pero no se localizó al releer: ${msg}`);
    }
    throw err;
  }
}

function firstLine(message) {
  return message.split('\n')[0] || '(sin título)';
}

function defaultBody(commits) {
  const last = commits[commits.length - 1];
  const lines = commits.map((c) => `- ${c.sha.substring(0, 7)} ${firstLine(c.message)}`);
  return `Commits publicados:\n\n${lines.join('\n')}\n\nHead: ${last.sha.substring(0, 7)}`;
}

/**
 * Mergea un PR server-side vía GitHub REST API.
 * Ejecuta exactamente UN `PUT repos/{slug}/pulls/{number}/merge`
 * con body `{ sha: headSha, merge_method: method }` (sin force/bypass/commit_title/message).
 * No reintenta el PUT ante error.
 *
 * Clasificación de error: `err.exitCode === 405/409/404` o fallback regex
 * /\bHTTP\s+(405|409|404)\b/ en el mensaje (doble clasificación).
 *
 * @param {Object} plan - plan de buildPlan (tiene `slug`)
 * @param {Function} gh - (endpoint, method, body) => Promise<res> (DI)
 * @param {Object} params - { number, method, headSha, logEvidence }
 * @param {number} params.number - número del PR
 * @param {'merge'|'squash'|'rebase'} params.method
 * @param {string} params.headSha - SHA del head del PR (40 hex)
 * @param {Function} params.logEvidence - función de evidencias
 * @returns {Promise<{merged: boolean, sha: string, message: string}>}
 */
export async function mergePullRequest(plan, gh, { number, method, headSha, logEvidence }) {
  if (!Number.isInteger(number) || number <= 0) {
    throw new Error(`Número de PR inválido para merge: ${number}.`);
  }
  validarMergeMethod(method);
  if (!esSha40(headSha)) {
    throw new Error(`SHA de head inválido para merge del PR #${number}: ${headSha}.`);
  }

  const endpoint = `repos/${plan.slug}/pulls/${number}/merge`;
  const body = { sha: headSha, merge_method: method };
  let res;
  try {
    res = await gh(endpoint, 'PUT', body);
  } catch (err) {
    const exitCode = err?.exitCode ?? err?.status;
    const detalle = redactToken(err.message || String(err));

    // Doble clasificación: exitCode o regex HTTP 405/409/404 en el mensaje.
    let classified = null;
    if (exitCode === 405 || exitCode === 409 || exitCode === 404) classified = exitCode;
    else {
      const m = detalle.match(/\bHTTP\s+(405|409|404)\b/);
      if (m) classified = Number(m[1]);
    }

    if (classified === 405) {
      let checksDetail = '';
      try {
        const checkRuns = await gh(`repos/${plan.slug}/commits/${headSha}/check-runs?per_page=100`, 'GET');
        const runs = Array.isArray(checkRuns?.check_runs) ? checkRuns.check_runs : [];
        if (runs.length === 0) {
          checksDetail = '\n  Sin check-runs reportados.';
        } else {
          checksDetail = '\n' + runs.map((r) => `  - ${r.name}: ${r.status ?? 'desconocido'} / ${r.conclusion ?? 'sin conclusión'}`).join('\n');
        }
      } catch (getErr) {
        checksDetail = `\nNo se pudieron leer los check-runs: ${redactToken(getErr.message || String(getErr))}.`;
      }
      const sha7 = headSha.substring(0, 7);
      throw new Error(
        `Checks del head ${sha7} (GET repos/${plan.slug}/commits/${headSha}/check-runs?per_page=100):${checksDetail}\nMerge abortado (405): GitHub no permite mergear el PR #${number} (checks pendientes, protección de rama, o el método ${method} no está habilitado en la rama base). No se reintentó el PUT. ${detalle}`
      );
    }
    if (classified === 409) {
      throw new Error(
        `Merge abortado (409): conflicto o el head del PR #${number} cambió (esperado ${headSha.substring(0, 7)}). No se reintentó el PUT. ${detalle}`
      );
    }
    if (classified === 404) {
      throw new Error(
        `Merge abortado (404): el PR #${number} no se encontró o no es accesible. No se reintentó el PUT. ${detalle}`
      );
    }
    throw new Error(`Merge falló para el PR #${number}: ${detalle}. No se reintentó el PUT.`);
  }

  if (res && res.merged === true && esSha40(res.sha)) {
    return { merged: true, sha: res.sha, message: res.message ?? 'Merge aplicado.' };
  }
  throw new Error(`Respuesta inválida al mergear el PR #${number}: se esperaba merged=true y un SHA de 40 caracteres. El merge pudo haberse aplicado.`);
}

/**
 * Verifica que `refs/heads/main` remoto apunte al SHA esperado tras el merge.
 * GET `repos/{slug}/git/ref/heads/main`; valida object.sha de 40 hex.
 * No reintenta el GET.
 *
 * @param {Object} plan - plan de buildPlan (tiene `slug`)
 * @param {Function} gh - (endpoint, method, body) => Promise<res> (DI)
 * @param {Object} params - { number, expectedSha }
 * @param {number} params.number - número del PR
 * @param {string} params.expectedSha - SHA esperado en main tras el merge (40 hex)
 * @returns {Promise<{endpoint: string, sha: string}>}
 */
export async function verifyMergedMain(plan, gh, { number, expectedSha }) {
  if (!esSha40(expectedSha)) {
    throw new Error(`SHA esperado inválido para verifyMergedMain del PR #${number}: ${expectedSha}.`);
  }
  const endpoint = `repos/${plan.slug}/git/ref/heads/main`;
  let res;
  try {
    res = await gh(endpoint, 'GET');
  } catch (err) {
    const detalle = redactToken(err.message || String(err));
    throw new Error(`No se pudo verificar main tras el merge del PR #${number}: ${detalle}. El merge pudo haberse aplicado; no se reintentó el PUT.`);
  }
  const actual = res && res.object && typeof res.object.sha === 'string' ? res.object.sha : null;
  if (!esSha40(actual)) {
    throw new Error(`No se pudo verificar main tras el merge del PR #${number}: respuesta sin object.sha válido (GET ${endpoint}). El merge pudo haberse aplicado; no se reintentó el PUT.`);
  }
  const actual7 = actual.substring(0, 7);
  const esperado7 = expectedSha.substring(0, 7);
  if (actual !== expectedSha) {
    throw new Error(`Verify-remote falló tras el merge: refs/heads/main está en ${actual7} (esperado ${esperado7}) según GET ${endpoint}. El merge pudo haberse aplicado.`);
  }
  return { endpoint, sha: actual };
}
