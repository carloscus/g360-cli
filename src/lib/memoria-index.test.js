/**
 * @file src/lib/memoria-index.test.js
 * @description Tests unitarios para parseo/validación de INDEX.md del vault de memoria.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import {
  parseIndex,
  leerIndex,
  serializarEntradaIndex,
  generarContenidoIndex,
  validarEntradaIndex,
  resolverRutaNotaSegura,
} from './memoria-index.js';

const VALID_ID = '550e8400-e29b-41d4-a716-446655440000';

let dir;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(require('os').tmpdir(), 'g360-memoria-index-'));
});

afterEach(async () => {
  await fs.remove(dir);
});

describe('parseIndex', () => {
  it('devuelve entradas vacías para contenido vacío', () => {
    const r = parseIndex('');
    expect(r.entradas).toEqual([]);
    expect(r.advertencias).toEqual([]);
  });

  it('parsea líneas válidas dentro de la sección Notas', () => {
    const contenido = [
      '# Índice de memoria compartida (G360)',
      '',
      '## Notas',
      '',
      `${VALID_ID}|nota|abierto|notas/abc.md|Mi nota`,
      '',
    ].join('\n');
    const r = parseIndex(contenido);
    expect(r.entradas).toHaveLength(1);
    expect(r.entradas[0].id).toBe(VALID_ID);
    expect(r.entradas[0].titulo).toBe('Mi nota');
  });

  it('ignora líneas fuera de la sección Notas', () => {
    const contenido = [
      '# Índice',
      '',
      '## Otras',
      '',
      `${VALID_ID}|nota|abierto|notas/abc.md|Mi nota`,
      '',
      '## Notas',
      '',
    ].join('\n');
    const r = parseIndex(contenido);
    expect(r.entradas).toEqual([]);
  });

  it('descarta líneas con id inválido (no UUID v4)', () => {
    const contenido = [
      '## Notas',
      '',
      'no-es-un-uuid|nota|abierto|notas/abc.md|Mi nota',
      '',
    ].join('\n');
    const r = parseIndex(contenido);
    expect(r.entradas).toEqual([]);
    expect(r.advertencias.length).toBeGreaterThan(0);
  });

  it('descarta líneas con ruta absoluta o traversal', () => {
    const contenido = [
      '## Notas',
      '',
      `${VALID_ID}|nota|abierto|C:\abs\oluto.md|Mi nota`,
      `${VALID_ID}|nota|abierto|notas/../escape.md|Mi nota`,
      '',
    ].join('\n');
    const r = parseIndex(contenido);
    expect(r.entradas).toEqual([]);
  });

  it('serializarEntradaIndex produce el formato pipe', () => {
    const linea = serializarEntradaIndex({
      id: VALID_ID,
      tipo: 'decision',
      estado: 'abierto',
      ruta: 'notas/abc.md',
      titulo: 'Mi nota',
    });
    expect(linea).toBe(`${VALID_ID}|decision|abierto|notas/abc.md|Mi nota`);
  });

  it('generarContenidoIndex incluye cabecera y sección Notas', () => {
    const contenido = generarContenidoIndex([
      { id: VALID_ID, tipo: 'nota', estado: 'abierto', ruta: 'notas/a.md', titulo: 'A' },
    ]);
    expect(contenido).toContain('## Notas');
    expect(contenido).toContain(`${VALID_ID}|nota|abierto|notas/a.md|A`);
    expect(contenido).toContain('derivado');
  });
});

describe('leerIndex', () => {
  it('devuelve entradas vacías si el archivo no existe', async () => {
    const r = await leerIndex(path.join(dir, 'no-existe.md'));
    expect(r.entradas).toEqual([]);
  });

  it('lee y parsea un INDEX.md real', async () => {
    const indexPath = path.join(dir, 'INDEX.md');
    await fs.writeFile(
      indexPath,
      [
        '# Índice de memoria compartida (G360)',
        '',
        '## Notas',
        '',
        `${VALID_ID}|nota|abierto|notas/a.md|Nota A`,
        '',
      ].join('\n'),
    );
    const r = await leerIndex(indexPath);
    expect(r.entradas).toHaveLength(1);
    expect(r.entradas[0].titulo).toBe('Nota A');
  });
});

describe('validarEntradaIndex', () => {
  it('acepta una entrada válida', () => {
    const errores = validarEntradaIndex({
      id: VALID_ID,
      tipo: 'bug',
      estado: 'resuelto',
      ruta: 'notas/a.md',
      titulo: 'Título',
    });
    expect(errores).toEqual([]);
  });

  it('rechaza id inválido', () => {
    const errores = validarEntradaIndex({
      id: 'no-uuid',
      tipo: 'nota',
      estado: 'abierto',
      ruta: 'notas/a.md',
      titulo: 'T',
    });
    expect(errores.length).toBeGreaterThan(0);
  });

  it('rechaza ruta absoluta', () => {
    const errores = validarEntradaIndex({
      id: VALID_ID,
      tipo: 'nota',
      estado: 'abierto',
      ruta: 'C:\abs.md',
      titulo: 'T',
    });
    expect(errores.some((e) => e.includes('ruta'))).toBe(true);
  });
});

describe('resolverRutaNotaSegura', () => {
  let vaultDir;

  beforeEach(async () => {
    vaultDir = path.join(dir, 'vault');
    await fs.ensureDir(vaultDir);
  });

  it('resuelve una ruta relativa segura dentro del vault', () => {
    const absoluta = resolverRutaNotaSegura(vaultDir, 'notas/a.md');
    expect(absoluta).toBe(path.resolve(vaultDir, 'notas', 'a.md'));
  });

  it('rechaza rutas absolutas', () => {
    expect(() => resolverRutaNotaSegura(vaultDir, 'C:\abs.md')).toThrow();
  });

  it('rechaza segmentos .. (path traversal)', () => {
    expect(() => resolverRutaNotaSegura(vaultDir, 'notas/../fuera.md')).toThrow();
  });

  it('rechaza backslashes', () => {
    expect(() => resolverRutaNotaSegura(vaultDir, 'notas\\a.md')).toThrow();
  });

  it('rechaza rutas fuera del vault', () => {
    expect(() => resolverRutaNotaSegura(vaultDir, '../../fuera.md')).toThrow();
  });
});
