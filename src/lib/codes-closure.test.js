/**
 * @file src/lib/codes-closure.test.js
 * @description
 * Coherencia de la tabla de decisión canónica (CODES en agent-sync.js):
 *
 *  1. Cada código listado en CODIGOS_ESPERADOS tiene una fila en CODES con
 *     code, severity, exit y accion bien formados.
 *  2. No hay filas muertas en CODES (todo código de la tabla está en
 *     CODIGOS_ESPERADOS) ni códigos esperados sin fila.
 *  3. exit 0 solo para WARN/INFO, exit 1 para FAIL bloqueante, exit 2 para
 *     error de uso.
 *
 * Códigos emitidos por los módulos de sincronización (referencia, no se
 * comprueba aquí la ruta de emisión real — eso lo cubren los tests de cada
 * módulo):
 * OK, HOME_REQUIRED, MANIFEST_MISSING, MANIFEST_LEGACY,
 * MANIFEST_INVALIDATED, DRIFT (managed), DRIFT_USER_OWNED, SIN_MD,
 * FRONTMATTER_INVALID_UTF8, FILE_LOCKED, PROMPTS_DIR_MISSING, MISSING_TARGET,
 * MANIFEST_WRITE_FAILED, UNCHANGED, CREATED, UPDATED, SKIP_USER_OWNED,
 * JSON_SCHEMA_INVALID, PRESERVED_USER_OWNED.
 *
 * Códigos retirados (no se emitían en ningún sitio de emisión real):
 * UNMANAGED_FILE, ORPHAN_PROMPT_REPO, ORPHAN_AGENT_REPO, ORPHAN_AGENT_HOME,
 * PIN_DRIFT, PROMPT_BODY_INVALID, ROOT_INVALID, BACKUP_FAILED.
 *
 * Nota: el cierre bidireccional "código → fila → test de emisión real" se
 * distribuye entre los tests de cada módulo (agent-sync, harness-sync,
 * harness-write, setup). Este archivo solo cierra el conjunto CODES vs
 * CODIGOS_ESPERADOS y la forma de cada fila.
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CODES } from '../lib/agent-sync.js';

const CODIGOS_ESPERADOS = [
  'OK',
  'HOME_REQUIRED',
  'MANIFEST_MISSING',
  'MANIFEST_LEGACY',
  'MANIFEST_INVALIDATED',
  'DRIFT',
  'DRIFT_USER_OWNED',
  'SIN_MD',
  'FRONTMATTER_INVALID_UTF8',
  'FILE_LOCKED',
  'PROMPTS_DIR_MISSING',
  'MISSING_TARGET',
  'MANIFEST_WRITE_FAILED',
  'UNCHANGED',
  'CREATED',
  'UPDATED',
  'SKIP_USER_OWNED',
  'JSON_SCHEMA_INVALID',
  'PRESERVED_USER_OWNED',
];

describe('codes-closure — tabla de decisión canónica', () => {
  it('todas las filas tienen code, severity, exit y accion', () => {
    for (const codigo of CODIGOS_ESPERADOS) {
      const fila = CODES[codigo];
      expect(fila, `Falta fila para código ${codigo}`).toBeDefined();
      expect(fila.code).toBe(codigo);
      expect(['info', 'warn', 'fail', 'error']).toContain(fila.severity);
      expect([0, 1, 2]).toContain(fila.exit);
      expect(typeof fila.accion).toBe('string');
      expect(fila.accion.length).toBeGreaterThan(0);
    }
  });

  it('no hay códigos extra sin uso ni códigos usados sin fila', () => {
    const filas = Object.keys(CODES);
    for (const codigo of filas) {
      expect(CODIGOS_ESPERADOS).toContain(codigo);
    }
    for (const codigo of CODIGOS_ESPERADOS) {
      expect(filas).toContain(codigo);
    }
  });

  it('exit 0 solo para WARN/INFO, exit 1 para FAIL bloqueante, exit 2 para error de uso', () => {
    const fallos1 = ['DRIFT', 'FRONTMATTER_INVALID_UTF8', 'PROMPTS_DIR_MISSING', 'MISSING_TARGET', 'MANIFEST_WRITE_FAILED', 'JSON_SCHEMA_INVALID'];
    const fallos2 = ['HOME_REQUIRED'];
    const warn0 = ['OK', 'MANIFEST_MISSING', 'MANIFEST_LEGACY', 'MANIFEST_INVALIDATED', 'DRIFT_USER_OWNED', 'SIN_MD', 'FILE_LOCKED', 'UNCHANGED', 'CREATED', 'UPDATED', 'SKIP_USER_OWNED', 'PRESERVED_USER_OWNED'];

    for (const c of fallos1) expect(CODES[c].exit).toBe(1);
    for (const c of fallos2) expect(CODES[c].exit).toBe(2);
    for (const c of warn0) expect(CODES[c].exit).toBe(0);
  });

  // Cierre real del conjunto: el test anterior ('no hay códigos extra sin uso ni
  // códigos usados sin fila') ya garantiza el match bidireccional entre CODES y
  // CODIGOS_ESPERADOS (sin código muerto en la tabla, sin filas usadas sin fila).
  // La antigua rama "cada código tiene sitio de emisión en el fuente" se eliminó
  // porque era heurística (substring débil) y pasaba trivialmente por auto-
  // referencia: buscaba `code: 'X'` sobre el texto de agent-sync.js +
  // harness-sync.js que incluye la propia tabla CODES, sin demostrar ninguna
  // emisión real. El cierre sólido es el match de conjuntos, no la heurística
  // de substring.
});
