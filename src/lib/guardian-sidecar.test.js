/**
 * @file src/lib/guardian-sidecar.test.js
 * @description Tests del write-gate persistente (Fase C).
 * Filesystem real (fs.mkdtemp / fs.remove), sin mocks de fs.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { guardarWriteGate } from './guardian-sidecar.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let tmpDir;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(require('os').tmpdir(), 'g360-sidecar-test-'));
});

afterEach(async () => {
  await fs.remove(tmpDir);
});

describe('guardarWriteGate (persistencia real)', () => {
  it('escribe .g360/guardian/writes.json con los campos del write-gate', async () => {
    const gate = {
      aplicado: true,
      aplicado_por: 'human',
      aprobado_por: 'ana',
      aprobado_en: '2026-01-01T00:00:00.000Z',
      detectado: true,
      artefacto_destino: 'src/cli.js',
      destino_raiz: tmpDir,
    };

    const escrito = await guardarWriteGate({ gate, raiz: tmpDir });

    expect(escrito).toBe(path.resolve(tmpDir, '.g360/guardian/writes.json'));
    const contenido = await fs.readJson(escrito);
    expect(contenido.aplicado).toBe(true);
    expect(contenido.aplicado_por).toBe('human');
    expect(contenido.aprobado_por).toBe('ana');
    expect(contenido.aprobado_en).toBe('2026-01-01T00:00:00.000Z');
    expect(contenido.detectado).toBe(true);
    expect(contenido.artefacto_destino).toBe('src/cli.js');
    expect(contenido.destino_raiz).toBe(tmpDir);
  });

  it('aplicado_por default es human', async () => {
    const gate = {
      aplicado: false,
      aplicado_por: 'human',
      aprobado_por: 'luis',
      aprobado_en: '2026-02-02T00:00:00.000Z',
      detectado: false,
    };

    await guardarWriteGate({ gate, raiz: tmpDir });
    const contenido = await fs.readJson(
      path.resolve(tmpDir, '.g360/guardian/writes.json')
    );
    expect(contenido.aplicado_por).toBe('human');
    expect(contenido.aprobado_por).toBe('luis');
    expect(contenido.detectado).toBe(false);
  });

  it('sin artefacto_destino ni destino_raiz no los incluye', async () => {
    const gate = {
      aplicado: true,
      aplicado_por: 'human',
      aprobado_por: 'ana',
      aprobado_en: '2026-03-03T00:00:00.000Z',
      detectado: true,
    };

    await guardarWriteGate({ gate, raiz: tmpDir });
    const contenido = await fs.readJson(
      path.resolve(tmpDir, '.g360/guardian/writes.json')
    );
    expect(contenido).not.toHaveProperty('artefacto_destino');
    expect(contenido).not.toHaveProperty('destino_raiz');
  });

  it('aprobado_por requerido y no vacio lanza error', async () => {
    const gate = {
      aplicado: true,
      aplicado_por: 'human',
      aprobado_por: '',
      aprobado_en: '2026-04-04T00:00:00.000Z',
      detectado: true,
    };

    let threw = false;
    try {
      await guardarWriteGate({ gate, raiz: tmpDir });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it('gate requerido lanza error si no se pasa', async () => {
    let threw = false;
    try {
      await guardarWriteGate({ raiz: tmpDir });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it('crea el directorio .g360/guardian si no existe', async () => {
    const gate = {
      aplicado: true,
      aplicado_por: 'human',
      aprobado_por: 'ana',
      aprobado_en: '2026-05-05T00:00:00.000Z',
      detectado: true,
    };

    await guardarWriteGate({ gate, raiz: tmpDir });
    const existe = await fs.pathExists(
      path.resolve(tmpDir, '.g360/guardian/writes.json')
    );
    expect(existe).toBe(true);
  });
});
