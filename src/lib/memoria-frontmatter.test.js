/**
 * @file src/lib/memoria-frontmatter.test.js
 * @description Tests unitarios para parseo/validación del frontmatter YAML de notas de memoria.
 */
import { describe, it, expect } from 'vitest';
import {
  parseFrontmatter,
  validarFrontmatter,
  validarConcordancia,
  generarFrontmatter,
  extraerId,
} from './memoria-frontmatter.js';

const CONENIDO_VALIDO = [
  '---',
  'id: 550e8400-e29b-41d4-a716-446655440000',
  'tipo: decision',
  'estado: abierto',
  'titulo: Mi nota',
  'resumen: Resumen de prueba.',
  'updated_at: 2026-12-05T10:00:00Z',
  '---',
  '',
  '# Mi nota',
  '',
  'Cuerpo de la nota.',
].join('\n');

describe('parseFrontmatter', () => {
  it('extrae datos y cuerpo de un frontmatter válido', () => {
    const r = parseFrontmatter(CONENIDO_VALIDO);
    expect(r.tieneFrontmatter).toBe(true);
    expect(r.datos.id).toBe('550e8400-e29b-41d4-a716-446655440000');
    expect(r.datos.tipo).toBe('decision');
    expect(r.datos.titulo).toBe('Mi nota');
    expect(r.cuerpo).toContain('# Mi nota');
    expect(r.hallazgos).toEqual([]);
  });

  it('devuelve tieneFrontmatter false si no empieza con ---', () => {
    const r = parseFrontmatter('# Solo un título\n\ncuerpo');
    expect(r.tieneFrontmatter).toBe(false);
    expect(r.hallazgos[0].tipo).toBe('error');
    expect(r.hallazgos[0].mensaje).toContain('frontmatter');
  });

  it('detecta bloque sin cierre', () => {
    const r = parseFrontmatter('---\nid: x\n\ncuerpo');
    expect(r.tieneFrontmatter).toBe(false);
    expect(r.hallazgos[0].mensaje).toContain('cierre');
  });
});

describe('validarFrontmatter', () => {
  it('no produce hallazgos para frontmatter válido', () => {
    const r = parseFrontmatter(CONENIDO_VALIDO);
    const hallazgos = validarFrontmatter(r.datos);
    expect(hallazgos).toEqual([]);
  });

  it('reporta campos requeridos faltantes', () => {
    const hallazgos = validarFrontmatter({});
    const errores = hallazgos.filter((h) => h.tipo === 'error');
    expect(errores.length).toBeGreaterThan(0);
    expect(errores.some((e) => e.mensaje.includes('id'))).toBe(true);
    expect(errores.some((e) => e.mensaje.includes('titulo'))).toBe(true);
  });

  it('valida id como UUID v4 estricto', () => {
    const hallazgos = validarFrontmatter({
      id: 'no-es-uuid',
      updated_at: '2026-12-05T10:00:00Z',
      titulo: 'T',
      resumen: 'R',
    });
    expect(hallazgos.some((h) => h.mensaje.includes('UUID v4'))).toBe(true);
  });

  it('valida updated_at como ISO 8601', () => {
    const hallazgos = validarFrontmatter({
      id: '550e8400-e29b-41d4-a716-446655440000',
      updated_at: 'no-es-fecha',
      titulo: 'T',
      resumen: 'R',
    });
    expect(hallazgos.some((h) => h.mensaje.includes('ISO 8601'))).toBe(true);
  });

  it('rechaza tipo inválido', () => {
    const hallazgos = validarFrontmatter({
      id: '550e8400-e29b-41d4-a716-446655440000',
      tipo: 'invalido',
      estado: 'abierto',
      titulo: 'T',
      resumen: 'R',
      updated_at: '2026-12-05T10:00:00Z',
    });
    expect(hallazgos.some((h) => h.mensaje.includes('tipo inválido'))).toBe(true);
  });

  it('rechaza estado inválido', () => {
    const hallazgos = validarFrontmatter({
      id: '550e8400-e29b-41d4-a716-446655440000',
      tipo: 'nota',
      estado: 'invalido',
      titulo: 'T',
      resumen: 'R',
      updated_at: '2026-12-05T10:00:00Z',
    });
    expect(hallazgos.some((h) => h.mensaje.includes('estado inválido'))).toBe(true);
  });

  it('marca campos extra como warning (no error)', () => {
    const hallazgos = validarFrontmatter({
      id: '550e8400-e29b-41d4-a716-446655440000',
      tipo: 'nota',
      estado: 'abierto',
      titulo: 'T',
      resumen: 'R',
      updated_at: '2026-12-05T10:00:00Z',
      campoDesconocido: 'x',
    });
    const warnings = hallazgos.filter((h) => h.tipo === 'warning');
    expect(warnings.some((w) => w.mensaje.includes('campoDesconocido'))).toBe(true);
    const errores = hallazgos.filter((h) => h.tipo === 'error');
    expect(errores).toEqual([]);
  });
});

describe('validarConcordancia', () => {
  const indexEntrada = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    tipo: 'nota',
    estado: 'abierto',
    ruta: 'notas/a.md',
    titulo: 'Mi nota',
  };

  it('no produce hallazgos cuando todo coincide', () => {
    const fm = { ...indexEntrada, resumen: 'R', updated_at: '2026-12-05T10:00:00Z' };
    expect(validarConcordancia(fm, indexEntrada)).toEqual([]);
  });

  it('reporta id no coincidente como error', () => {
    const fm = { id: 'otro-id', tipo: 'nota', estado: 'abierto', titulo: 'Mi nota' };
    const hallazgos = validarConcordancia(fm, indexEntrada);
    expect(hallazgos.some((h) => h.tipo === 'error' && h.mensaje.includes('id no coincide'))).toBe(true);
  });

  it('reporta tipo no coincidente como warning', () => {
    const fm = { id: indexEntrada.id, tipo: 'bug', estado: 'abierto', titulo: 'Mi nota' };
    const hallazgos = validarConcordancia(fm, indexEntrada);
    expect(hallazgos.some((h) => h.tipo === 'warning' && h.mensaje.includes('tipo no coincide'))).toBe(true);
  });
});

describe('generarFrontmatter', () => {
  it('genera un bloque delimitado por --- con los campos ordenados', () => {
    const fm = generarFrontmatter({
      id: '550e8400-e29b-41d4-a716-446655440000',
      tipo: 'nota',
      estado: 'abierto',
      titulo: 'Mi nota',
      resumen: 'Resumen.',
    });
    expect(fm.startsWith('---')).toBe(true);
    expect(fm.endsWith('---')).toBe(true);
    expect(fm).toContain('id: "550e8400-e29b-41d4-a716-446655440000"');
    expect(fm).toContain('titulo: Mi nota');
  });
});

describe('extraerId', () => {
  it('devuelve el id si existe', () => {
    expect(extraerId({ id: 'abc' })).toBe('abc');
  });
  it('devuelve null si no hay id', () => {
    expect(extraerId({})).toBe(null);
  });
});
