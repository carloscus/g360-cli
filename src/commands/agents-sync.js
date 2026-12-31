/**
 * @file src/commands/agents-sync.js
 * @description
 * Comando `g360 agents-sync`: sincronización versionada y verificable de
 * assets del harness de agentes/prompts/docs.
 *
 * Opciones:
 *   --check-repo   Verificar assets del harness en el repo (read-only).
 *   --check-home   Verificar manifest v2 del home (read-only).
 *   --apply-home   Aplicar plan de instalación en home (escribe docs + manifest).
 *   --dry-run      Solo previsualizar (no escribir).
 *   --home <dir>   Directorio base inyectable (requerido en --json / CI=1).
 *   --json         Salida JSON pura en stdout (schema agents-sync-report v1).
 *
 * El action retorna un número de salida (0/1/2) y cli.js lo asigna a
 * process.exitCode. Nunca muta process.exitCode dentro del módulo.
 */

import { agentsSync } from '../lib/agent-sync.js';

/**
 * @param {Object} options
 * @returns {Promise<number>} Exit code (0/1/2).
 */
export async function agentsSyncCommand(options = {}) {
  return agentsSync(options);
}
