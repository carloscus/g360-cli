/**
 * @file registry.test.js
 * @description Tests honestos del comando registry. Usa el catalogo real
 * (src/assets/config/catalog.json) sin escribir en el repo ni mockear fs.
 * El unico camino que llama process.exit(1) es --all sin --external.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let consoleLogSpy;
let consoleErrorSpy;
let processExitSpy;

function captureConsole() {
  consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
}

function restoreConsole() {
  consoleLogSpy?.mockRestore();
  consoleErrorSpy?.mockRestore();
}

function captureProcessExit() {
  processExitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit called');
  });
}

function restoreProcessExit() {
  processExitSpy?.mockRestore();
}

async function importRegistry() {
  const mod = await import('./registry.js');
  return mod;
}

describe('registry command', () => {
  beforeEach(() => {
    vi.resetModules();
    captureConsole();
    captureProcessExit();
  });

  afterEach(() => {
    restoreConsole();
    restoreProcessExit();
  });

  it('exporta la funcion registry', async () => {
    const { registry } = await importRegistry();
    expect(typeof registry).toBe('function');
  });

  describe('listado normal (sin opciones)', () => {
    it('imprime cabecera, repos con roles y contadores finales', async () => {
      const { registry } = await importRegistry();
      await registry({});

      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('G360 Registry');
      expect(output).toContain('repos |');
      expect(output).toContain('providers |');
      expect(output).toContain('apis |');
      expect(output).toContain('apps |');
      // g360-cli es infra y debe aparecer listado
      expect(output).toContain('g360-cli');
    });
  });

  describe('--external', () => {
    it('lista externos registrados (vacio en este repo) sin salir con error', async () => {
      const { registry } = await importRegistry();
      await registry({ external: false });

      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('No hay externals.');
      expect(processExitSpy).not.toHaveBeenCalled();
    });
  });

  describe('--all sin --external', () => {
    it('hace process.exit(1) con mensaje de error', async () => {
      const { registry } = await importRegistry();

      await expect(registry({ all: true })).rejects.toThrow('process.exit called');
      expect(processExitSpy).toHaveBeenCalledWith(1);
      const errorOutput = consoleErrorSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(errorOutput).toContain('--all requires --external');
    });
  });

  describe('--schema', () => {
    it('imprime schema de un repo existente', async () => {
      const { registry } = await importRegistry();
      await registry({ schema: 'g360-cli' });

      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('Schema: g360-cli');
      expect(output).toContain('Role:');
    });

    it('reporte "No encontrado" para schema inexistente sin error', async () => {
      const { registry } = await importRegistry();
      await registry({ schema: 'no-existe-repo' });

      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('No encontrado: no-existe-repo');
      expect(processExitSpy).not.toHaveBeenCalled();
    });
  });

  describe('--cross', () => {
    it('muestra consumidores de una API (con o sin consumidores)', async () => {
      const { registry } = await importRegistry();
      await registry({ cross: 'g360-ventas-api' });

      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('Cross-API: g360-ventas-api');
      expect(processExitSpy).not.toHaveBeenCalled();
    });
  });
});
