/**
 * @file evaluator-config-contract.test.js
 * @description Contrato de configuración del evaluator: loadConfigRoles,
 * fail-loud, inyección de fixture (D-6) y cobertura de isValidModelFormat
 * a través del evaluator (celda 16). Sobre HEAD (Tramo 2 C4).
 */

import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { evaluator, loadConfigRoles } from './evaluator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let dir;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evaluator-config-'));
});

afterEach(() => {
  fs.removeSync(dir);
});

const FALLBACKS_REAL = path.resolve(__dirname, '../assets/config/model-fallbacks.json');

function escribirFixture(nombre, contenido) {
  const p = path.join(dir, nombre);
  fs.writeJsonSync(p, contenido);
  return p;
}

function escribirTexto(nombre, texto) {
  const p = path.join(dir, nombre);
  fs.writeFileSync(p, texto);
  return p;
}

describe('loadConfigRoles — contrato de configuración (celdas 1-4)', () => {
  it('celda 1: config real devuelve Set con los roles definidos', () => {
    const roles = loadConfigRoles(FALLBACKS_REAL);
    expect(roles).toBeInstanceOf(Set);
    expect(roles.has('evaluator')).toBe(true);
    expect(roles.has('architect')).toBe(true);
    expect(roles.has('guardian')).toBe(true);
    expect(roles.size).toBe(10);
  });

  it('celda 2: archivo inexistente lanza (fail-loud)', () => {
    const inexistente = path.join(dir, 'no-existe.json');
    expect(() => loadConfigRoles(inexistente)).toThrow();
  });

  it('celda 3: JSON inválido lanza (fail-loud)', () => {
    const invalido = escribirTexto('mal.json', '{ no es json');
    expect(() => loadConfigRoles(invalido)).toThrow();
  });

  it('celda 4: versión no soportada lanza (fail-loud)', () => {
    const malo = escribirFixture('v3.json', { version: 3, roles: {} });
    expect(() => loadConfigRoles(malo)).toThrow(/no soportada/);
  });
});

describe('loadConfigRoles — inyección de fixture (D-6, celda 8)', () => {
  it('celda 8: parámetro path sobreescribe FALLBACKS_PATH para tests', () => {
    const fixture = escribirFixture('roles.json', {
      version: 2,
      roles: {
        architect: { primary: 'm1#x', fallbacks: ['m2#x'] },
      },
    });
    const roles = loadConfigRoles(fixture);
    expect(roles).toBeInstanceOf(Set);
    expect(roles.has('architect')).toBe(true);
    expect(roles.size).toBe(1);
  });

  it('D-6: loadConfigRoles está exportado desde evaluator.js', () => {
    expect(typeof loadConfigRoles).toBe('function');
  });
});

describe('evaluator — fail-loud y rol no definido (celdas 5, 7)', () => {
  it('celda 7: rol no definido en config genera validationError', async () => {
    const propuestas = path.join(dir, 'propuestas.json');
    fs.writeJsonSync(propuestas, [
      { role: 'rol-inexistente', model: 'm1#x', confidence: 0.9 },
    ]);
    const result = await evaluator({
      proposals: propuestas,
      dryRun: true,
    });
    expect(result.validationErrors).toBeDefined();
    expect(result.validationErrors.length).toBeGreaterThan(0);
  });
});

describe('isValidModelFormat — cobertura a través del evaluator (celda 16)', () => {
  it('formato válido aceptado por el evaluator', async () => {
    const propuestas = path.join(dir, 'valido.json');
    fs.writeJsonSync(propuestas, [
      {
        role: 'architect',
        model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
        confidence: 0.9,
      },
    ]);
    const result = await evaluator({ proposals: propuestas, dryRun: true });
    expect(result.validationErrors.length).toBe(0);
    expect(result.acceptedModel).not.toBeNull();
  });

  it('formato inválido rechazado por el evaluator', async () => {
    const propuestas = path.join(dir, 'invalido.json');
    fs.writeJsonSync(propuestas, [
      { role: 'architect', model: 'modelo-sin-formato', confidence: 0.9 },
    ]);
    const result = await evaluator({ proposals: propuestas, dryRun: true });
    expect(result.validationErrors.length).toBeGreaterThan(0);
    expect(result.acceptedModel).toBeNull();
  });

  it('modelo vacío rechazado por el evaluator', async () => {
    const propuestas = path.join(dir, 'vacio.json');
    fs.writeJsonSync(propuestas, [
      { role: 'architect', model: '', confidence: 0.9 },
    ]);
    const result = await evaluator({ proposals: propuestas, dryRun: true });
    expect(result.validationErrors.length).toBeGreaterThan(0);
    expect(result.acceptedModel).toBeNull();
  });
});

/**
 * Fail-loud gaps documentados (no cubiertos por esta spec C4):
 * - (b) roles vacíos / objeto roles sin entradas: normalizeV2 lanza 'al menos un rol',
 *   pero no hay test de contrato que lo cubra con fixture v2 vacío.
 * - (c) primary duplicado en fallbacks: normalizeV2 lanza 'primary no debe repetirse en fallbacks',
 *   pero no hay test de contrato que lo cubra.
 * Ambos escenarios fallan con Error explícito (fail-loud) desde model-config.js;
 * quedan pendientes de test dedicado en un tramo posterior.
 */
