/**
 * @file src/lib/apipush/pr.js
 * @description Creación/report de PR tras publicar. head = branch (sin forks en v1).
 * 422 already exists ⇒ GET y reportar PR existente (no error).
 */

import { redactToken } from './gh-shell.js';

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
