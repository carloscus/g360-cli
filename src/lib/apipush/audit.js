/**
 * @file src/lib/apipush/audit.js
 * @description Audit log JSONL para `g360 push-api --apply`.
 * Una línea por apply, redactando tokens (tokens de GitHub en el cuerpo de la
 * entrada). Nunca escribe al home real en tests: se inyecta `--audit-file`
 * bajo un mkdtemp. La ruta por defecto vive bajo el home del usuario.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redactToken } from './gh-shell.js';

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
 * @param {string} file
 * @param {Object} entry
 * @returns {void}
 */
export function appendAuditLog(file, entry) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const line = redactToken(JSON.stringify(entry)) + '\n';
  fs.appendFileSync(file, line, 'utf8');
}
