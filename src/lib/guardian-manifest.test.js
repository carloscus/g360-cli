/**
 * @file src/lib/guardian-manifest.test.js
 * @description Tests del shape de manifiesto del guardian (Fase B).
 * reglas_evaluadas[], write_gates[], eventos[], catalogo_version.
 */

import { describe, it, expect } from 'vitest';
import {
  CATALOGO_VERSION,
  buildGuardianManifest,
  buildEventosDesdeBloques,
} from './guardian-manifest.js';
import { parseMarkdown } from './guardian-parser.js';

describe('CATALOGO_VERSION', () => {
  it('expuesta como string no vacía', () => {
    expect(typeof CATALOGO_VERSION).toBe('string');
    expect(CATALOGO_VERSION.length).toBeGreaterThan(0);
  });
});

describe('buildEventosDesdeBloques', () => {
  it('genera un evento por señal detectada', () => {
    const bloques = parseMarkdown('> una cita\n```js\nconst x = 1;\n```\n## Ejemplo de uso');
    const eventos = buildEventosDesdeBloques({
      rutaFuente: 'docs/readme.md',
      bloques,
    });
    expect(eventos.length).toBeGreaterThan(0);
    for (const e of eventos) {
      expect(e).toMatchObject({
        tipo: 'senal_detectada',
        ruta_fuente: 'docs/readme.md',
        senal: expect.any(String),
        detalle_id: expect.stringMatching(/^evt-\d+$/),
      });
    }
  });

  it('detalle_id secuencial y sin duplicados', () => {
    const bloques = parseMarkdown('> cita\n> otra cita');
    const eventos = buildEventosDesdeBloques({ rutaFuente: 'a.md', bloques });
    const ids = eventos.map((e) => e.detalle_id);
    expect([...new Set(ids)].length).toBe(ids.length);
  });

  it('sin bloques => array vacio', () => {
    const eventos = buildEventosDesdeBloques({ rutaFuente: 'a.md', bloques: [] });
    expect(eventos).toEqual([]);
  });
});

describe('buildGuardianManifest', () => {
  const reglasEvaluadas = [
    {
      id: 'regla-a',
      capa: 'repo',
      obligatoriedad: 'mandatoria',
      estado: 'EVIDENCIA_APLICA',
      aplicable: true,
      reasonCode: undefined,
    },
    {
      id: 'regla-b',
      capa: 'global',
      obligatoriedad: 'opcional',
      estado: 'NO_VERIFICADO',
      aplicable: false,
      reasonCode: 'SIN_EVIDENCIA',
    },
  ];

  const writeGates = [
    {
      detectado: true,
      aplicado: true,
      aprobado_por: 'ana',
      aprobado_en: '2026-01-01T00:00:00.000Z',
      aplicado_por: 'human',
      artefacto_destino: 'docs/readme.md',
      destino_raiz: '.',
    },
  ];

  const eventos = [
    {
      tipo: 'senal_detectada',
      ruta_fuente: 'docs/readme.md',
      senal: 'blockquote',
      detalle_id: 'evt-1',
    },
  ];

  it('incluye catalogo_version', () => {
    const m = buildGuardianManifest({
      reglas_evaluadas: reglasEvaluadas,
      write_gates: writeGates,
      eventos,
    });
    expect(m.catalogo_version).toBe(CATALOGO_VERSION);
  });

  it('reglas_evaluadas con id, capa, obligatoriedad, estado, aplicable y reason_code', () => {
    const m = buildGuardianManifest({
      reglas_evaluadas: reglasEvaluadas,
      write_gates: [],
      eventos: [],
    });
    expect(m.reglas_evaluadas).toHaveLength(2);
    const a = m.reglas_evaluadas[0];
    expect(a).toMatchObject({
      id: 'regla-a',
      capa: 'repo',
      obligatoriedad: 'mandatoria',
      estado: 'EVIDENCIA_APLICA',
      aplicable: true,
    });
    // sin reasonCode => no incluye reason_code
    expect(a.reason_code).toBeUndefined();
    const b = m.reglas_evaluadas[1];
    expect(b.reason_code).toBe('SIN_EVIDENCIA');
  });

  it('write_gates separada con los campos requeridos', () => {
    const m = buildGuardianManifest({
      reglas_evaluadas: [],
      write_gates: writeGates,
      eventos: [],
    });
    expect(m.write_gates).toHaveLength(1);
    const g = m.write_gates[0];
    expect(g).toMatchObject({
      detectado: true,
      aplicado: true,
      aprobado_por: 'ana',
      aprobado_en: '2026-01-01T00:00:00.000Z',
      aplicado_por: 'human',
      artefacto_destino: 'docs/readme.md',
      destino_raiz: '.',
    });
  });

  it('eventos con tipo, ruta_fuente, senal, detalle_id', () => {
    const m = buildGuardianManifest({
      reglas_evaluadas: [],
      write_gates: [],
      eventos,
    });
    expect(m.eventos).toHaveLength(1);
    expect(m.eventos[0]).toMatchObject({
      tipo: 'senal_detectada',
      ruta_fuente: 'docs/readme.md',
      senal: 'blockquote',
      detalle_id: 'evt-1',
    });
  });

  it('generado_en inyectable', () => {
    const fijo = '2026-06-01T00:00:00.000Z';
    const m = buildGuardianManifest({
      reglas_evaluadas: [],
      write_gates: [],
      eventos: [],
      generado_en: fijo,
    });
    expect(m.generado_en).toBe(fijo);
  });

  it('no muta los arrays de entrada', () => {
    const reglasCopia = [...reglasEvaluadas];
    const gatesCopia = [...writeGates];
    const eventosCopia = [...eventos];
    buildGuardianManifest({ reglas_evaluadas: reglasEvaluadas, write_gates: writeGates, eventos });
    expect(reglasEvaluadas).toEqual(reglasCopia);
    expect(writeGates).toEqual(gatesCopia);
    expect(eventos).toEqual(eventosCopia);
  });
});
