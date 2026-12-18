import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { EventEmitter } from 'events';

vi.mock('child_process', () => ({
  spawn: vi.fn(),
}));

import { spawn } from 'child_process';
import { captureFletApp, estaDentroDelProyecto } from '../lib/flet-capture.js';

describe('flet-capture', () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-capture-test-'));
    spawn.mockReset();
    spawn.mockImplementation(() => {
      const proc = new EventEmitter();
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      proc.kill = vi.fn();
      proc.on = proc.addListener.bind(proc);
      setTimeout(() => proc.emit('close', 0), 0);
      return proc;
    });
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  it('propaga G360_UI_* y usa env allowlist (sin secretos)', async () => {
    const entry = path.join(tmpDir, 'main.py');
    const output = path.join(tmpDir, 'out.png');
    await fs.writeFile(entry, '');
    await fs.writeFile(output, 'x');

    process.env.ANTHROPIC_API_KEY = 'sk-secret';
    process.env.G360_UI_STATE = 'loading';
    process.env.G360_UI_THEME = 'dark';
    process.env.G360_UI_VIEWPORT = 'desktop 1440x900';
    process.env.FLET_SECRET_KEY = 'secret-123';
    process.env.FLET_PORT = '8550';

    await captureFletApp({ entry, output, uiState: 'loading', theme: 'dark', viewport: 'desktop 1440x900' });

    const calledEnv = spawn.mock.calls[0][2].env;
    expect(calledEnv.G360_UI_STATE).toBe('loading');
    expect(calledEnv.G360_UI_THEME).toBe('dark');
    expect(calledEnv.G360_UI_VIEWPORT).toBe('desktop 1440x900');
    expect(calledEnv.ANTHROPIC_API_KEY).toBeUndefined();
    expect(calledEnv.OPENAI_API_KEY).toBeUndefined();
    expect(calledEnv.GITHUB_TOKEN).toBeUndefined();
    expect(calledEnv.FLET_SECRET_KEY).toBeUndefined();
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.G360_UI_STATE;
    delete process.env.G360_UI_THEME;
    delete process.env.G360_UI_VIEWPORT;
    delete process.env.FLET_SECRET_KEY;
    delete process.env.FLET_PORT;
  });

  it('pasa --ready-timeout al spawn cuando readyTimeout > 0', async () => {
    const entry = path.join(tmpDir, 'main.py');
    const output = path.join(tmpDir, 'out.png');
    await fs.writeFile(entry, '');
    await fs.writeFile(output, 'x');

    await captureFletApp({ entry, output, readyTimeout: 10000 });

    const args = spawn.mock.calls[0][1];
    expect(args).toContain('--ready-timeout');
    expect(args).toContain('10');
  });

  it('no pasa --ready-timeout cuando es 0 o undefined (compat)', async () => {
    const entry = path.join(tmpDir, 'main.py');
    const output = path.join(tmpDir, 'out.png');
    await fs.writeFile(entry, '');
    await fs.writeFile(output, 'x');

    await captureFletApp({ entry, output, readyTimeout: 0 });

    const args = spawn.mock.calls[0][1];
    expect(args).not.toContain('--ready-timeout');
  });

  it('rechaza entrypoint fuera de projectDir', async () => {
    const outside = path.join(os.tmpdir(), 'fuera.py');
    await fs.writeFile(outside, '');
    const output = path.join(tmpDir, 'out.png');

    const res = await captureFletApp({ entry: outside, output, projectDir: tmpDir });

    expect(res.ok).toBe(false);
    expect(res.stderr).toContain('fuera del proyecto');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('rechaza salida fuera de projectDir', async () => {
    const entry = path.join(tmpDir, 'main.py');
    const outside = path.join(os.tmpdir(), 'fuera.png');
    await fs.writeFile(entry, '');

    const res = await captureFletApp({ entry, output: outside, projectDir: tmpDir });

    expect(res.ok).toBe(false);
    expect(res.stderr).toContain('fuera del proyecto');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('mantiene compatibilidad sin projectDir (no valida confinamiento)', async () => {
    const entry = path.join(os.tmpdir(), 'cualquier.py');
    const output = path.join(os.tmpdir(), 'cualquier.png');
    await fs.writeFile(entry, '');
    await fs.writeFile(output, 'x');

    const res = await captureFletApp({ entry, output });
    expect(res.ok).toBe(true);
    expect(spawn).toHaveBeenCalled();
  });

  describe('estaDentroDelProyecto (symlinks de ancestros)', () => {
    it('camino feliz: ruta dentro del proyecto -> true', () => {
      const inside = path.join(tmpDir, 'src', 'main.py');
      expect(estaDentroDelProyecto(inside, tmpDir)).toBe(true);
    });

    it('ruta fuera del proyecto -> false', () => {
      const outside = path.join(os.tmpdir(), 'fuera.py');
      expect(estaDentroDelProyecto(outside, tmpDir)).toBe(false);
    });

    it('ruta dentro de symlink a dir fuera del proyecto -> false (FIX-3)', () => {
      const fuera = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-capture-fuera-'));
      const linkDir = path.join(tmpDir, 'link');
      try {
        if (process.platform === 'win32') {
          fs.symlinkSync(fuera, linkDir, 'junction');
        } else {
          fs.symlinkSync(fuera, linkDir, 'dir');
        }
      } catch (err) {
        throw new Error(`No se pudo crear symlink/junction para test: ${err.message}`);
      }
      const dentroDelLink = path.join(linkDir, 'out.png');
      expect(estaDentroDelProyecto(dentroDelLink, tmpDir)).toBe(false);
      fs.removeSync(fuera);
    });
  });
});
