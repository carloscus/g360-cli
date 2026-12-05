import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';

const ROOT = path.resolve(__dirname, '..');

describe('scripts/validate-assets', () => {
  let dir;
  let originalFallbacks;
  let originalFallbacksPath;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-assets-test-'));
    originalFallbacksPath = path.join(ROOT, 'src/assets/config/model-fallbacks.json');
    originalFallbacks = fs.readJsonSync(originalFallbacksPath);
  });

  afterEach(() => {
    // Restaurar el JSON original si se modificó durante la prueba
    try {
      fs.writeJsonSync(originalFallbacksPath, originalFallbacks, { spaces: 2 });
    } catch {}
    fs.removeSync(dir);
  });

  function runValidate() {
    return new Promise((resolve) => {
      const child = spawn('node', [path.join(ROOT, 'scripts/validate-assets.js')], {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d.toString()));
      child.stderr.on('data', (d) => (err += d.toString()));
      child.on('close', (code) => resolve({ code, out, err }));
    });
  }

  it('sale con exit 0 cuando el JSON de fallbacks es válido', async () => {
    const { code, out } = await runValidate();
    expect(code).toBe(0);
    expect(out).toContain('listo para publicar');
  });

  it('sale con exit 1 cuando model-fallbacks.json tiene version invalida', async () => {
    const invalido = { ...originalFallbacks, version: 3 };
    fs.writeJsonSync(originalFallbacksPath, invalido, { spaces: 2 });
    const { code, err } = await runValidate();
    expect(code).toBe(1);
    expect(err).toContain('model-fallbacks-schema');
    expect(err).toContain('version');
  });

  it('sale con exit 1 cuando roles esta vacio (minProperties 1)', async () => {
    const invalido = { ...originalFallbacks, roles: {} };
    fs.writeJsonSync(originalFallbacksPath, invalido, { spaces: 2 });
    const { code, err } = await runValidate();
    expect(code).toBe(1);
    expect(err).toContain('model-fallbacks-schema');
  });

  it('sale con exit 1 cuando un primary tiene whitespace', async () => {
    const invalido = JSON.parse(JSON.stringify(originalFallbacks));
    const rol = Object.keys(invalido.roles)[0];
    invalido.roles[rol].primary = 'modelo con espacio#x';
    fs.writeJsonSync(originalFallbacksPath, invalido, { spaces: 2 });
    const { code, err } = await runValidate();
    expect(code).toBe(1);
    expect(err).toContain('model-fallbacks-schema');
  });
});
