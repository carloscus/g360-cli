/**
 * @file modelos-doc-sync.test.js
 * @description Gate offline: MODELOS.md debe reflejar exactamente
 * model-fallbacks.json (10 roles, primario + fallbacks en orden) y las
 * familias de architect y reviewer deben ser distintas. No usa red.
 *
 * Los tests de drift copian MODELOS.md a un directorio temporal (mkdtemp) y
 * pasan paths inyectables al helper, de modo que nunca mutan el asset real
 * y no compiten con validate-assets.test.js.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import {
  compararModelosDoc,
  lineaOk,
  ejecutarGate,
  extractFamily,
  loadModelosDocTable,
  loadFallbacksFromJson,
} from './modelos-doc-sync.js';

const MODELOS_PATH = path.resolve(
  __dirname,
  '..',
  'assets',
  'harness',
  'shared',
  'MODELOS.md'
);

const FALLBACKS_PATH = path.resolve(
  __dirname,
  '..',
  'assets',
  'config',
  'model-fallbacks.json'
);

let tmpDir;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'modelos-doc-sync-test-'));
});

afterEach(() => {
  fs.removeSync(tmpDir);
});

function modelosTmp() {
  return path.join(tmpDir, 'MODELOS.md');
}

describe('modelos-doc-sync — gate MODELOS.md == model-fallbacks.json', () => {
  it('MODELOS.md coincide con model-fallbacks.json (10 roles, sin drift)', () => {
    const resultado = compararModelosDoc(FALLBACKS_PATH, MODELOS_PATH);
    expect(resultado.ok).toBe(true);
    expect(resultado.drift).toEqual([]);
  });

  it('lineaOk emite la línea canónica del gate', () => {
    expect(lineaOk()).toBe(
      'modelos-doc-sync: MODELOS.md == model-fallbacks.json (10 roles)'
    );
  });

  it('ejecutarGate imprime la línea de éxito cuando no hay drift', () => {
    const { ok, lineas } = ejecutarGate(FALLBACKS_PATH, MODELOS_PATH);
    expect(ok).toBe(true);
    expect(lineas.some((l) => l.includes('modelos-doc-sync: MODELOS.md == model-fallbacks.json (10 roles)'))).toBe(true);
  });

  it('detecta drift si MODELOS.md falta un rol', () => {
    const original = fs.readFileSync(MODELOS_PATH, 'utf8');
    const modificada = original.replace(/\| guardian \|[\s\S]*?\n/, '');
    fs.writeFileSync(modelosTmp(), modificada);
    const resultado = compararModelosDoc(FALLBACKS_PATH, modelosTmp());
    expect(resultado.ok).toBe(false);
    expect(resultado.drift.length).toBeGreaterThan(0);
  });

  it('detecta drift si un modelo de una fila difiere del JSON', () => {
    const original = fs.readFileSync(MODELOS_PATH, 'utf8');
    const modificada = original.replace(
      /\| orchestrator \| opencode-go\/glm-5\.3-flash#high /,
      '| orchestrator | opencode-go/glm-9.9-flash#high '
    );
    fs.writeFileSync(modelosTmp(), modificada);
    const resultado = compararModelosDoc(FALLBACKS_PATH, modelosTmp());
    expect(resultado.ok).toBe(false);
    expect(resultado.drift.some((d) => d.includes('orchestrator[0]'))).toBe(true);
  });
});

describe('modelos-doc-sync — familia architect vs reviewer distinta', () => {
  it('extractFamily extrae el último segmento antes de #', () => {
    expect(extractFamily('opencode/hy4-flash-free#high')).toBe('hy4-flash-free');
    expect(extractFamily('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none')).toBe('nemotron-3.5-super-vl-120b-a12b');
    expect(extractFamily('opencode-go/minimax-m3.1-flash#high')).toBe('minimax-m3.1-flash');
    expect(extractFamily(null)).toBe(null);
  });

  it('las familias de architect y reviewer no se intersectan (cadena completa)', () => {
    const json = loadFallbacksFromJson(FALLBACKS_PATH);
    const familiaArchitect = new Set((json.architect || []).map((m) => extractFamily(m)).filter(Boolean));
    const familiaReviewer = new Set((json.reviewer || []).map((m) => extractFamily(m)).filter(Boolean));
    const interseccion = [...familiaArchitect].filter((f) => familiaReviewer.has(f));
    expect(interseccion).toEqual([]);
  });
});

describe('modelos-doc-sync — parseo de la tabla de MODELOS.md', () => {
  it('lee las 10 roles con primario + fallbacks (5 entradas cada una)', () => {
    const tabla = loadModelosDocTable(MODELOS_PATH);
    const roles = Object.keys(tabla).sort();
    expect(roles.length).toBe(10);
    for (const rol of roles) {
      expect(tabla[rol].length).toBe(5); // primario + 4 fallbacks
    }
  });

  it('el primario de architect en la doc es nemotron y sus fallbacks no incluyen agnes-3.0-flash', () => {
    const tabla = loadModelosDocTable(MODELOS_PATH);
    expect(tabla.architect[0]).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
    const familiasArchitect = tabla.architect.map((m) => m.split('#')[0].split('/').pop());
    expect(familiasArchitect).not.toContain('agnes-3.0-flash');
  });
});
