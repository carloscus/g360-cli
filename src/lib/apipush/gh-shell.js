/**
 * @file src/lib/apipush/gh-shell.js
 * @description Wrapper alrededor del ejecutable `gh` para llamar a la
 * GitHub REST API. Solo permite pasar el token via `gh` (keyring/env);
 * nunca lee, imprime ni acepta un token por argumento.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Redacta prefijos de token en un string. Los SHAs de 40 hex NO se
 * redactan (son info legítima del plan).
 * @param {string} text
 * @returns {string}
 */
export function redactToken(text) {
  if (typeof text !== 'string') return text;
  return text.replace(
    // Prefijos de token de GitHub, y valores tras Authorization: / Bearer / token.
    // Los SHAs de 40 hex solos NO se redactan (son info legítima del plan).
    /(ghp_[A-Za-z0-9]+|gho_[A-Za-z0-9]+|ghs_[A-Za-z0-9]+|ghu_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|(?:Authorization\s*[:]?\s*(?:Bearer|token)\s+|Bearer\s+|token\s+)([A-Za-z0-9._-]{20,}))/gi,
    (match, prefix, token) => {
      if (token) return match.slice(0, match.length - token.length) + '***REDACTED***';
      return '***REDACTED***';
    }
  );
}

/**
 * Ejecuta `gh api <endpoint> [--method <m>] [-H ...] [--input <file>]`.
 * Los bodies se escriben en un archivo temporal bajo os.tmpdir() y se
 * borran en finally. Nunca expone el token.
 *
 * @param {string} endpoint - Endpoint de la API (ej. repos/{slug}/git/commits)
 * @param {'GET'|'POST'|'PATCH'|'PUT'|'DELETE'} [method='GET']
 * @param {any} [body] - Cuerpo JSON; se serializa a archivo temporal
 * @returns {Promise<any>} - JSON parseado de stdout, o null si vacío
 */
export function ghApi(endpoint, method = 'GET', body = null) {
  const args = ['api', endpoint, '--method', method, '-H', 'Accept: application/vnd.github+json'];
  let tmpFile = null;
  try {
    if (body !== null) {
      tmpFile = path.join(os.tmpdir(), `g360-push-api-body-${process.pid}-${Date.now()}.json`);
      fs.writeFileSync(tmpFile, JSON.stringify(body), 'utf8');
      args.push('-H', 'Content-Type: application/json', '--input', tmpFile);
    }
    const out = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const trimmed = out.trim();
    if (!trimmed.length) return null;
    return JSON.parse(trimmed);
  } catch (err) {
    let msg = redactToken(err.message || String(err));
    if (err.stderr) msg += '\n' + redactToken(err.stderr);
    const e = new Error(msg);
    e.stdout = err.stdout;
    e.stderr = err.stderr;
    e.exitCode = err.status;
    throw e;
  } finally {
    if (tmpFile) {
      try { fs.rmSync(tmpFile, { force: true }); } catch { /* ignore */ }
    }
  }
}

/**
 * Preflight de identidad: `gh api user`. Lanza si no hay sesión válida.
 * @returns {Promise<{login: string}>}
 */
export async function ghUser() {
  return await ghApi('user');
}
