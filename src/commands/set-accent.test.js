/**
 * @file set-accent.test.js
 * @description Tests honestos del comando set-accent. Usa un proyecto temporal
 * (fs.mkdtemp/fs.remove) con un skill.json de fixture. Verifica el efecto en
 * el fixture y el error claro con familia invalida. No toca el repo real.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

let tmpDir;
let consoleLogSpy;
let consoleErrorSpy;

function captureConsole() {
  consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
}

function restoreConsole() {
  consoleLogSpy?.mockRestore();
  consoleErrorSpy?.mockRestore();
}

async function importSetAccent() {
  const mod = await import('./set-accent.js');
  return mod;
}

function writeSkill(overrides = {}) {
  const skill = { skill: 'mi-app', accentFamily: 'emerald', colors: {}, ...overrides };
  fs.writeJsonSync(path.join(tmpDir, 'skill.json'), skill, { spaces: 2 });
  return skill;
}

describe('set-accent command', () => {
  beforeEach(() => {
    vi.resetModules();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-accent-'));
    captureConsole();
  });

  afterEach(() => {
    fs.removeSync(tmpDir);
    restoreConsole();
  });

  it('exporta la funcion setAccent', async () => {
    const { setAccent } = await importSetAccent();
    expect(typeof setAccent).toBe('function');
  });

  describe('familia invalida', () => {
    it('imprime mensaje claro y familias disponibles, sin modificar el proyecto', async () => {
      writeSkill();
      const { setAccent } = await importSetAccent();
      await setAccent('no-existe', { project: tmpDir, dryRun: true });

      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('no-existe');
      expect(output).toContain('Familias disponibles');
      // Familias no-legacy aparecen (emerald, cyan, azure, ...)
      expect(output).toContain('emerald');
      // No toca el skill.json
      const skill = fs.readJsonSync(path.join(tmpDir, 'skill.json'));
      expect(skill.accentFamily).toBe('emerald');
    });
  });

  describe('familia valida con dry-run', () => {
    it('muestra los cambios que se aplicarian y no escribe skill.json', async () => {
      const original = writeSkill({ colors: { accent: '#000000' } });
      const { setAccent } = await importSetAccent();
      await setAccent('cyan', { project: tmpDir, dryRun: true, mode: 'dark' });

      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('DRY RUN');
      expect(output).toContain('22d3ee'); // accent de cyan
      // No escribe nada
      const skill = fs.readJsonSync(path.join(tmpDir, 'skill.json'));
      expect(skill.accentFamily).toBe('emerald');
      expect(skill.colors.accent).toBe('#000000');
    });
  });

  describe('familia valida aplicada (escritura real en fixture)', () => {
    it('reescribe skill.json con la familia y los tokens de accent', async () => {
      writeSkill({ colors: { bg: '#0b1220', text: '#f0f4f8' } });
      const { setAccent } = await importSetAccent();
      await setAccent('emerald', { project: tmpDir, dryRun: false, mode: 'dark' });

      const skill = fs.readJsonSync(path.join(tmpDir, 'skill.json'));
      expect(skill.accentFamily).toBe('emerald');
      expect(skill.colors.accent).toBe('#00d084');
      expect(skill.updatedAt).toBeDefined();
      // refreshTokens se importa dynamicamente y se ejecuta contra el fixture (sin escribir fuera de tmp)
      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('aplicada');
    });
  });

  describe('proyecto sin skill.json', () => {
    it('reporte error claro sin romper', async () => {
      // tmpDir vacio, sin skill.json
      const { setAccent } = await importSetAccent();
      await setAccent('emerald', { project: tmpDir, dryRun: false });

      const output = [...consoleLogSpy.mock.calls, ...consoleErrorSpy.mock.calls]
        .map((c) => c.join(' ')).join('\n');
      expect(output).toContain('No se encontro skill.json');
    });
  });
});
