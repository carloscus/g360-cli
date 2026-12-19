/**
 * @file src/lib/memoria-io.test.js
 * @description Tests unitarios para lectura/escritura atómica de archivos de memoria.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import {
  leerTextoSeguro,
  escribirTextoAtomico,
  escribirJsonAtomico,
  tieneBom,
  nombreArchivoSeguro,
} from './memoria-io.js';

let dir;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(require('os').tmpdir(), 'g360-memoria-io-'));
});

afterEach(async () => {
  await fs.remove(dir);
});

describe('leerTextoSeguro', () => {
  it('lee contenido UTF-8 sin BOM', async () => {
    const file = path.join(dir, 'a.md');
    await fs.writeFile(file, 'hola mundo\n');
    const texto = await leerTextoSeguro(file);
    expect(texto).toBe('hola mundo\n');
  });

  it('elimina BOM inicial si lo tiene', async () => {
    const file = path.join(dir, 'b.md');
    await fs.writeFile(file, '\uFEFFcon bom\n');
    const texto = await leerTextoSeguro(file);
    expect(texto.charCodeAt(0)).not.toBe(0xFEFF);
    expect(texto).toBe('con bom\n');
  });

  it('reemplaza U+FFFD por ?', async () => {
    const file = path.join(dir, 'c.md');
    await fs.writeFile(file, 'antes\uFFFDdespues\n');
    const texto = await leerTextoSeguro(file);
    expect(texto).not.toContain('\uFFFD');
    expect(texto).toBe('antes?despues\n');
  });
});

describe('escribirTextoAtomico', () => {
  it('escribe y lee de vuelta el mismo contenido', async () => {
    const file = path.join(dir, 'sub', 'x.md');
    await escribirTextoAtomico(file, 'contenido prueba\n');
    const leído = await fs.readFile(file, 'utf8');
    expect(leído).toBe('contenido prueba\n');
  });

  it('no deja archivo temporal al finalizar', async () => {
    const file = path.join(dir, 'y.md');
    await escribirTextoAtomico(file, 'z\n');
    const entries = await fs.readdir(dir);
    const tmp = entries.filter((e) => e.startsWith('.tmp-'));
    expect(tmp).toEqual([]);
  });
});

describe('escribirJsonAtomico', () => {
  it('escribe JSON y es leíble', async () => {
    const file = path.join(dir, 'data.json');
    await escribirJsonAtomico(file, { a: 1, b: [2, 3] });
    const leído = await fs.readJson(file);
    expect(leído).toEqual({ a: 1, b: [2, 3] });
  });
});

describe('tieneBom', () => {
  it('detecta BOM en archivo que lo tiene', async () => {
    const file = path.join(dir, 'bom.md');
    await fs.writeFile(file, '\uFEFFx\n');
    expect(await tieneBom(file)).toBe(true);
  });

  it('devuelve false para archivo sin BOM', async () => {
    const file = path.join(dir, 'nobom.md');
    await fs.writeFile(file, 'x\n');
    expect(await tieneBom(file)).toBe(false);
  });

  it('devuelve false si el archivo no existe', async () => {
    expect(await tieneBom(path.join(dir, 'no-existe.md'))).toBe(false);
  });
});

describe('nombreArchivoSeguro', () => {
  it('genera nombre seguro con id + slug del título', () => {
    const nombre = nombreArchivoSeguro('550e8400-e29b-41d4-a716-446655440000', 'Mi Nota: ¡Prueba!');
    expect(nombre).toMatch(/^550e8400-e29b-41d4-a716-446655440000-/);
    expect(nombre).toMatch(/\.md$/);
    expect(nombre).not.toMatch(/[^a-z0-9\-\.]/);
  });
});
