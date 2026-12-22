/**
 * @file src/lib/apipush/audit.js
 * @description Audit log JSONL para `g360 push-api --apply`.
 * Una línea por apply, redactando tokens (tokens de GitHub en el cuerpo de la
 * entrada). Nunca escribe al home real en tests: se inyecta `--audit-file`
 * bajo un mkdtemp. La ruta por defecto vive bajo el home del usuario.
 *
 * Rotación (Q-025a, F-02/F-08/F-09/F-10): antes de cada append, si el activo
 * superó 7 días o tamaño_activo + bytes_línea > 20 MB, se rota el activo a un
 * hermano `push-api-audit-<ts>-<pid>-<rand>.jsonl` y luego se appende al activo
 * nuevo. Best-effort: si lock/rotación falla, se apende igual sin lanzar; solo
 * el append puede lanzar (absorbido por writeAudit). Lock atómico con 'wx',
 * staleness por mtime, espera acotada, sin liveness-check de PID.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redactToken } from './gh-shell.js';
import {
  appendAuditLog as appendAuditLogHygiene,
  assertActiveNotSymlink,
} from '../hygiene/maintenance.js';

const MEGABYTE = 1024 * 1024;

/**
 * Resuelve la ruta del archivo de audit.
 * Si se pasa `auditFile` se resuelve contra el cwd del proceso (NO contra --dir;
 * documentarlo en el README/docs). Si no, default bajo el home del usuario:
 * ~/.g360/logs/push-api-audit.jsonl
 * @param {string} [auditFile]
 * @returns {string}
 */
export function resolveAuditFile(auditFile) {
  if (auditFile) {
    return path.resolve(process.cwd(), auditFile);
  }
  return path.join(os.homedir(), '.g360', 'logs', 'push-api-audit.jsonl');
}

/**
 * Añade una entrada como una línea JSONL, redacting tokens.
 * Crea el directorio padre si falta. La línea sigue siendo JSON válido tras
 * redactar (redactToken solo reemplaza subcadenas de token por un literal).
 * Mantiene firma de 2 argumentos (file, entry) para compatibilidad. Acepta
 * `options?` como tercer argumento para inyectar reloj/topes/lock en pruebas.
 * @param {string} file
 * @param {Object} entry
 * @param {Object} [options]
 * @returns {void}
 */
export function appendAuditLog(file, entry, options) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const line = redactToken(JSON.stringify(entry)) + '\n';

  // Opciones de rotación (inyectables en pruebas). Si no se pasan, se usa
  // best-effort contra el archivo real.
  const opts = {};
  if (options) {
    if (typeof options.nowMs === 'number') opts.nowMs = options.nowMs;
    if (typeof options.maxBytes === 'number') opts.maxBytes = options.maxBytes;
    if (typeof options.maxAgeMs === 'number') opts.maxAgeMs = options.maxAgeMs;
    if (typeof options.lockStaleMs === 'number') opts.lockStaleMs = options.lockStaleMs;
    if (typeof options.lockTimeoutMs === 'number') opts.lockTimeoutMs = options.lockTimeoutMs;
  }

  // Tope: si la línea sola supera 20 MB, se apende igual (best-effort, sin loop).
  const lineBytes = Buffer.byteLength(line, 'utf8');
  const tope = typeof opts.maxBytes === 'number' ? opts.maxBytes : 20 * MEGABYTE;
  if (lineBytes > tope) {
    // Forzar sin rotación: el tope es best-effort, la línea se apende igual.
    assertActiveNotSymlink(file);
    fs.appendFileSync(file, line, 'utf8');
    return;
  }

  appendAuditLogHygiene(file, entry, { ...opts, line });
}
