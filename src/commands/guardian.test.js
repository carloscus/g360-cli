/**
 * @file src/commands/guardian.test.js
 * @description Tests para el comando guardian (Fase D).
 * Write-gate, --mode, --json, --context y exit codes.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import { guardian } from './guardian.js';

const capturar = async (fn) => {
  const logs = [];
  const originalLog = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  let code;
  try {
    code = await fn();
  } finally {
    console.log = originalLog;
  }
  return { code, output: logs.join('\n') };
};

let tmpDir;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(require('os').tmpdir(), 'g360-guardian-cli-test-'));
});

afterEach(async () => {
  await fs.remove(tmpDir);
});

describe('comando guardian', () => {
  it('modo informativo default => codigo 0', async () => {
    const { code } = await capturar(() => guardian({ aprobadoPor: 'ana', aplicado: true }));
    expect(code).toBe(0);
  });

  it('modo bloqueante => codigo 1', async () => {
    const { code } = await capturar(() =>
      guardian({ mode: 'bloqueante', aprobadoPor: 'ana', aplicado: true })
    );
    expect(code).toBe(1);
  });

  it('aprobado_por vacio lanza error', async () => {
    let threw = false;
    try {
      await guardian({ aprobadoPor: '' });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it('salida JSON incluye write-gate y aplicado_por human', async () => {
    const { output } = await capturar(() =>
      guardian({ json: true, aprobadoPor: 'ana', aplicado: true })
    );
    const parsed = JSON.parse(output);
    expect(parsed.gate.aplicado_por).toBe('human');
    expect(parsed.gate.detectado).toBe(true);
    expect(parsed.gate.aplicado).toBe(true);
  });

  it('con --context incluye context_manifest', async () => {
    const { output } = await capturar(() =>
      guardian({ json: true, context: true, aprobadoPor: 'ana', aplicado: true })
    );
    const parsed = JSON.parse(output);
    expect(parsed).toHaveProperty('context_manifest');
    expect(typeof parsed.context_manifest.generado_en).toBe('string');
  });

  it('sin --context no incluye context_manifest', async () => {
    const { output } = await capturar(() =>
      guardian({ json: true, aprobadoPor: 'ana', aplicado: true })
    );
    const parsed = JSON.parse(output);
    expect(parsed).not.toHaveProperty('context_manifest');
  });

  it('artefacto_destino validado contra destino_raiz en JSON', async () => {
    const { output } = await capturar(() =>
      guardian({
        json: true,
        aprobadoPor: 'ana',
        aplicado: true,
        artefactoDestino: 'src/cli.js',
        destinoRaiz: process.cwd(),
      })
    );
    const parsed = JSON.parse(output);
    expect(parsed.gate.artefacto_destino).toBe('src/cli.js');
  });

  describe('persistencia del sidecar (Fase C)', () => {
    it('cuando --aplicado se pasa, escribe .g360/guardian/writes.json', async () => {
      await capturar(() =>
        guardian({
          aprobadoPor: 'ana',
          aplicado: true,
          aprobadoEn: '2026-01-01T00:00:00.000Z',
          generadoEn: '2026-01-01T00:00:00.000Z',
          destinoRaiz: tmpDir,
        })
      );

      const sidecar = path.join(tmpDir, '.g360', 'guardian', 'writes.json');
      const contenido = await fs.readJson(sidecar);
      expect(contenido.aplicado).toBe(true);
      expect(contenido.aplicado_por).toBe('human');
      expect(contenido.aprobado_por).toBe('ana');
      expect(contenido.aprobado_en).toBe('2026-01-01T00:00:00.000Z');
      expect(contenido.detectado).toBe(true);
    });

    it('cuando --aplicado sin --aprobado-por lanza error', async () => {
      let threw = false;
      try {
        await capturar(() => guardian({ aplicado: true }));
      } catch {
        threw = true;
      }
      expect(threw).toBe(true);
    });

    it('incluye artefacto_destino y destino_raiz cuando se proveen', async () => {
      await capturar(() =>
        guardian({
          aprobadoPor: 'ana',
          aplicado: true,
          artefactoDestino: 'src/cli.js',
          destinoRaiz: tmpDir,
        })
      );

      const sidecar = path.join(tmpDir, '.g360', 'guardian', 'writes.json');
      const contenido = await fs.readJson(sidecar);
      expect(contenido.artefacto_destino).toBe('src/cli.js');
      expect(contenido.destino_raiz).toBe(tmpDir);
    });

    it('sin --aplicado no escribe el sidecar', async () => {
      await capturar(() => guardian({ aprobadoPor: 'ana', aplicado: false }));
      const sidecar = path.join(tmpDir, '.g360', 'guardian', 'writes.json');
      const existe = await fs.pathExists(sidecar);
      expect(existe).toBe(false);
    });
  });
});
