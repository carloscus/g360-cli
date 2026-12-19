/**
 * @file pptx.test.js
 * @description Tests honestos del comando pptx. Usa un directorio temporal
 * real (fs.mkdtemp/fs.remove) con un skill.json de fixture. No mockea fs.
 * Mockea solo los modulos de generacion de PPTX (analyze-app, app-manual) a
 * nivel de modulo. El catch del modo normal hace process.exit(1) -> se espia.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

let tmpDir;
let consoleLogSpy;
let consoleErrorSpy;
let processExitSpy;

let appData = { features: [] };
let pptxResultPath = 'out/manual.pptx';
let generateManualPptxShouldThrow = false;

vi.mock('../assets/pptx/scripts/analyze-app.js', () => ({
  analyzeApp: async () => appData,
}));
vi.mock('../assets/pptx/templates/app-manual.js', () => ({
  generateManualPptx: async () => {
    if (generateManualPptxShouldThrow) throw new Error('fallo pptx');
    return pptxResultPath;
  },
}));

function captureConsole() {
  consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
}

function restoreConsole() {
  consoleLogSpy.mockRestore();
  consoleErrorSpy.mockRestore();
}

function captureProcessExit() {
  processExitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit called');
  });
}

function restoreProcessExit() {
  processExitSpy.mockRestore();
}

async function importPptx() {
  vi.resetModules();
  return await import('./pptx.js');
}

function makeProject(withBrand = true) {
  const skill = { skill: 'cipsa-app' };
  if (withBrand) skill.brand = 'cipsa';
  fs.writeFileSync(path.join(tmpDir, 'skill.json'), JSON.stringify(skill));
}

describe('pptx command', () => {
  beforeEach(() => {
    vi.resetModules();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-pptx-'));
    appData = { features: [] };
    pptxResultPath = 'out/manual.pptx';
    generateManualPptxShouldThrow = false;
    captureConsole();
    captureProcessExit();
  });

  afterEach(() => {
    fs.removeSync(tmpDir);
    restoreConsole();
    restoreProcessExit();
  });

  describe('modo dry-run', () => {
    it('genera outline sin escribir archivos y detecta theme de skill.json', async () => {
      makeProject(true);
      const { pptx } = await importPptx();
      await pptx(tmpDir, { mode: 'manual', dryRun: true });

      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('DRY RUN');
      expect(output).toContain('Theme: cipsa');
      expect(fs.existsSync(path.join(tmpDir, 'manual.pptx'))).toBe(false);
    });

    it('dry-run usa theme g360 por defecto cuando no hay brand ni skill cipsa-*', async () => {
      fs.writeFileSync(path.join(tmpDir, 'skill.json'), JSON.stringify({ skill: 'otra-app' }));
      const { pptx } = await importPptx();
      await pptx(tmpDir, { mode: 'manual', dryRun: true });

      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('Theme: g360');
    });
  });

  describe('modo normal (generacion mockeada)', () => {
    it('genera el pptx y reporta exito', async () => {
      makeProject(true);
      appData = { features: [{ id: 'mod1', name: 'Modulo 1' }] };
      const outPath = path.join(tmpDir, 'out', 'manual.pptx');
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, '');
      pptxResultPath = outPath;
      const { pptx } = await importPptx();
      await pptx(tmpDir, { mode: 'manual' });

      // outPath se pre-crea porque pptx.js:81 hace fs.stat(pptxPath) y fallaría si no existe.
      expect(processExitSpy).not.toHaveBeenCalled();
      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('16:9 widescreen');
      expect(output).toContain('modo manual');
    });

    it('error en generacion llama process.exit(1)', async () => {
      makeProject(true);
      generateManualPptxShouldThrow = true;
      const { pptx } = await importPptx();

      await expect(pptx(tmpDir, { mode: 'manual' })).rejects.toThrow('process.exit called');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });
  });
});
