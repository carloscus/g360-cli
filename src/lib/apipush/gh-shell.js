/**
 * @file src/lib/apipush/gh-shell.js
 * @description Wrapper alrededor del ejecutable `gh` para llamar a la
 * GitHub REST API. Solo permite pasar el token via `gh` (keyring/env);
 * nunca lee, imprime ni acepta un token por argumento.
 *
 * Soporta reintentos con backoff acotado (máx 3 intentos) solo para GET y
 * para POST a `repos/{owner}/{repo}/git/{blobs,trees,commits}`. Nunca se
 * reintentan PATCH, POST a `git/refs` ni `pulls`, ni 4xx.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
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

// Máximo de intentos (incluye el primero). Dos sleeps entre los 3 intentos.
const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 250;

// Códigos de error de red reconocibles de Node.js.
const NETWORK_CODES = new Set([
  'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN',
  'ECONNREFUSED', 'ECONNABORTED', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH',
]);

// Mensajes de error de red (case-insensitive).
const NETWORK_MESSAGE = /connection reset|timed ?out|timeout|ECONNRESET|ETIMEDOUT|could not resolve host|failed to connect|connection refused|broken pipe|unreachable|socket hang up/i;

// Status HTTP embebido en el texto de `gh` (p. ej. `gh: ... (HTTP 429)`).
const HTTP_STATUS = /\bHTTP\s+(\d{3})\b/;

/**
 * Endpoints POST que SÍ son reintentables (operaciones idempotentes de solo
 * escritura de objetos git). Todo lo demás (refs, pulls, PATCH, etc.) nunca
 * se reintenta.
 * @type {RegExp}
 */
const RETRYABLE_POST_ENDPOINT = /^repos\/[^/]+\/[^/]+\/git\/(blobs|trees|commits)$/;

/**
 * Sleep síncrono y portable. Bloquea el hilo aprox. `ms` milisegundos sin
 * depender de `setTimeout` (que es async) ni de temporizadores de red.
 * Inyectable en tests.
 * @param {number} ms
 */
export function defaultSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Extrae un status HTTP embebido en el mensaje/stderr/stdout del error de `gh`.
 * @param {Error} err
 * @returns {number|null}
 */
function extractHttpStatus(err) {
  const text = [err?.message, err?.stderr, err?.stdout].filter(Boolean).join(' ');
  const m = text.match(HTTP_STATUS);
  return m ? Number(m[1]) : null;
}

/**
 * Determina si un error de `gh` es reintentable, combinando método/endpoint
 * con la clasificación del error.
 * @param {string} method
 * @param {string} endpoint
 * @param {Error} err
 * @returns {boolean}
 */
function isRetryableError(method, endpoint, err) {
  // Solo GET y POST a objetos git son candidatos.
  if (method === 'GET') {
    // candidato: se clasifica el error abajo.
  } else if (method === 'POST' && RETRYABLE_POST_ENDPOINT.test(endpoint)) {
    // candidato: se clasifica el error abajo.
  } else {
    // PATCH, PUT, DELETE, POST a refs/pulls/cualquier otro: nunca reintentar.
    return false;
  }

  const status = extractHttpStatus(err);
  const exitCode = err?.exitCode ?? err?.status;

  // Cortocircuito 4xx: un 4xx nunca se reintenta, aunque el stderr contenga
  // una frase tipo red (ej. `... (HTTP 400) — connection reset`).
  if (status !== null && status !== 429 && status < 500) return false;

  // Reintentar si HTTP 429 o 5xx (también por exitCode/status de gh).
  if (status === 429 || (status !== null && status >= 500 && status <= 599)) return true;
  if (exitCode === 429 || (typeof exitCode === 'number' && exitCode >= 500 && exitCode <= 599)) return true;

  // Reintentar si es error de red reconocible (por código o por mensaje).
  if (NETWORK_CODES.has(err?.code)) return true;
  const text = [err?.message, err?.stderr].filter(Boolean).join(' ');
  if (NETWORK_MESSAGE.test(text)) return true;

  return false;
}

/**
 * Crea una función `ghApi(endpoint, method = 'GET', body = null)` con
 * reintentos y backoff acotados. `exec`, `sleep` y `random` son inyectables
 * para que los tests no usen red ni esperen de verdad.
 * @param {Object} params
 * @param {Function} [params.exec] - execFileSync compatible (default real)
 * @param {Function} [params.sleep] - sleep sincrono (default defaultSleep)
 * @param {Function} [params.random] - generador [0,1) (default Math.random)
 * @returns {Function}
 */
export function createGhApi({ exec = execFileSync, sleep = defaultSleep, random = Math.random } = {}) {
  return function ghApi(endpoint, method = 'GET', body = null) {
    let tmpFile = null;
    if (body !== null) {
      // El archivo temporal del body se crea UNA vez por llamada y se reusa
      // en todos los intentos; se borra en finally (siempre, aunque haya
      // return temprano por éxito).
      tmpFile = path.join(
        os.tmpdir(),
        `g360-push-api-body-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.json`
      );
      // wx: falla si el archivo ya existe (nombre único, sin sobrescritura accidental).
      try {
        fs.writeFileSync(tmpFile, JSON.stringify(body), { encoding: 'utf8', flag: 'wx' });
      } catch (err) {
        // Reintentar con un sufijo adicional ante colisión remota.
        tmpFile = path.join(
          os.tmpdir(),
          `g360-push-api-body-${process.pid}-${Date.now()}-${crypto.randomBytes(8).toString('hex')}.json`
        );
        fs.writeFileSync(tmpFile, JSON.stringify(body), { encoding: 'utf8', flag: 'wx' });
      }
    }

    let lastErr = null;
    let firstErr = null;
    let attempts = 0;
    let lastRetryable = false;

    try {
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        attempts = attempt;
        const args = ['api', endpoint, '--method', method, '-H', 'Accept: application/vnd.github+json'];
        if (tmpFile) {
          args.push('-H', 'Content-Type: application/json', '--input', tmpFile);
        }
        try {
          const out = exec('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
          const trimmed = out.trim();
          if (!trimmed.length) return null;
          return JSON.parse(trimmed);
        } catch (err) {
          if (!firstErr) firstErr = err;
          lastErr = err;
          lastRetryable = isRetryableError(method, endpoint, err);
          // Si no es reintentable o es el último intento, se termina sin dormir.
          if (!lastRetryable || attempt === MAX_ATTEMPTS) break;
          // Backoff: base 250 * 2^(intento-1) * jitter[0.5, 1.5].
          const delay = Math.round(BASE_DELAY_MS * Math.pow(2, attempt - 1) * (0.5 + random()));
          sleep(delay);
        }
      }
    } finally {
      // Borrar el archivo temporal del body una sola vez, al final de la
      // llamada (se ejecuta incluso ante return temprano por éxito).
      if (tmpFile) {
        try { fs.rmSync(tmpFile, { force: true }); } catch { /* ignore */ }
      }
    }

    // Construir el error final preservando exitCode (de err.status), stdout y
    // stderr. El mensaje incluye método, endpoint, nº de intentos,
    // clasificación si fue reintentable y el mensaje original (redactado).
    const e = buildFinalError(method, endpoint, attempts, firstErr, lastErr, lastRetryable);
    throw e;
  };
}

/**
 * Construye el Error que se lanza al agotar los intentos (o al no reintentar).
 * Preserva exitCode (de err.status), stdout y stderr. El mensaje incluye
 * método, endpoint, nº de intentos, clasificación si fue reintentable y el
 * mensaje original (redactado), más el stderr si lo hay.
 * @param {string} method
 * @param {string} endpoint
 * @param {number} attempts
 * @param {Error|null} firstErr - primer error capturado (mensaje original)
 * @param {Error|null} lastErr - último error (para exitCode/stdout/stderr)
 * @param {boolean} retryable
 * @returns {Error}
 */
function buildFinalError(method, endpoint, attempts, firstErr, lastErr, retryable) {
  const original = redactToken(firstErr?.message || String(firstErr));
  const plural = attempts !== 1 ? 's' : '';
  const retryTag = retryable ? ' (error reintentable, agotados los reintentos)' : '';
  let message = `${method} ${endpoint} falló tras ${attempts} intento${plural}${retryTag}: ${original}`;
  if (lastErr?.stderr) {
    const stderrRedacted = redactToken(lastErr.stderr);
    const flat = stderrRedacted.replace(/\n/g, ' ').trim();
    if (flat && !message.includes(flat)) message += '\n' + stderrRedacted;
  }
  const e = new Error(message);
  if (lastErr) {
    e.stdout = lastErr.stdout;
    e.stderr = lastErr.stderr;
    e.exitCode = lastErr.status;
  }
  return e;
}

export const ghApi = createGhApi();

/**
 * Preflight de identidad: `gh api user`. Lanza si no hay sesión válida.
 * `gh` es inyectable (default `ghApi`) para que los tests no usen red ni
 * `gh` real. Único caller: push-api.js:257 y task-remote.js (preflight remoto).
 * @param {Function} [gh] - (endpoint, method, body) => Promise (default ghApi)
 * @returns {Promise<{login: string}>}
 */
export async function ghUser(gh = ghApi) {
  return await gh('user');
}
