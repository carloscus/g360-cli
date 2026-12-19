/**
 * @file token-check.test.js
 * @description Tests de checkTokens: detección de drift, errores de resolución
 * y no-escritura de archivos.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { checkTokens } from './token-check.js';
import { writeTokens, readProjectSkill } from './token-generator.js';

let tmpDir;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-check-'));
});

afterEach(() => {
  fs.removeSync(tmpDir);
});

function makeWebProject(skill = 'moderno') {
  fs.writeFileSync(path.join(tmpDir, 'package.json'), '{}');
  fs.writeFileSync(
    path.join(tmpDir, 'skill.json'),
    JSON.stringify({ skill, accentFamily: 'emerald' })
  );
}

describe('checkTokens', () => {
  it('devuelve ok:true cuando los archivos coinciden con la resolución', async () => {
    makeWebProject();
    const { written } = writeTokens(tmpDir, { skill: 'moderno' });
    expect(written.length).toBeGreaterThan(0);

    const result = await checkTokens(tmpDir, { skill: 'moderno' });

    expect(result.ok).toBe(true);
    expect(result.drift).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  it('detecta drift cuando se modifica un valor del archivo existente', async () => {
    makeWebProject();
    writeTokens(tmpDir, { skill: 'moderno' });

    const cssPath = path.join(tmpDir, 'src/styles/g360-tokens.css');
    const original = fs.readFileSync(cssPath, 'utf8');
    const mtimeBefore = fs.statSync(cssPath).mtimeMs;

    // Modificar un valor (acento) para forzar drift.
    const modified = original.replace(/--g360-accent: #00d084;/g, '--g360-accent: #ff0000;');
    fs.writeFileSync(cssPath, modified, 'utf8');

    const result = await checkTokens(tmpDir, { skill: 'moderno' });

    expect(result.ok).toBe(false);
    expect(result.drift.length).toBeGreaterThan(0);
    const cssDrift = result.drift.find((item) => item.file.endsWith('g360-tokens.css'));
    expect(cssDrift).toBeDefined();
    expect(cssDrift.stack).toBe('web');
    expect(Array.isArray(cssDrift.lines)).toBe(true);
    expect(cssDrift.lines.length).toBeGreaterThan(0);
  });

  it('no modifica ni toca los archivos (contenido y mtime intactos)', async () => {
    makeWebProject();
    writeTokens(tmpDir, { skill: 'moderno' });

    const cssPath = path.join(tmpDir, 'src/styles/g360-tokens.css');
    const before = fs.readFileSync(cssPath, 'utf8');
    const mtimeBefore = fs.statSync(cssPath).mtimeMs;

    await checkTokens(tmpDir, { skill: 'moderno' });

    const after = fs.readFileSync(cssPath, 'utf8');
    const mtimeAfter = fs.statSync(cssPath).mtimeMs;

    expect(after).toBe(before);
    expect(mtimeAfter).toBe(mtimeBefore);
  });

  it('reporta error de resolución (exit 2) para skill desconocido', async () => {
    makeWebProject('no-existe');

    const result = await checkTokens(tmpDir, { skill: 'no-existe' });

    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0].message).toMatch(/Skill desconocido/);
    expect(result.drift).toEqual([]);
  });

  it('reporta error de resolución para familia de acento desconocida', async () => {
    makeWebProject();
    writeTokens(tmpDir, { skill: 'moderno' });

    const result = await checkTokens(tmpDir, { skill: 'moderno', accentFamily: 'no-existe' });

    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0].message).toMatch(/acento desconocida/);
  });

  it('reporta archivo faltante como drift (no como error)', async () => {
    makeWebProject();
    writeTokens(tmpDir, { skill: 'moderno' });

    // Borrar el archivo CSS para simular que falta.
    fs.removeSync(path.join(tmpDir, 'src/styles/g360-tokens.css'));

    const result = await checkTokens(tmpDir, { skill: 'moderno' });

    expect(result.ok).toBe(false);
    const cssDrift = result.drift.find((item) => item.file.endsWith('g360-tokens.css'));
    expect(cssDrift).toBeDefined();
    expect(cssDrift.missing).toBe(true);
    expect(cssDrift.lines).toEqual([]);
  });

  it('es injectable: acepta config precargada', async () => {
    makeWebProject();
    writeTokens(tmpDir, { skill: 'moderno' });

    const { loadDesignConfig } = await import('./token-generator.js');
    const config = loadDesignConfig();

    const result = await checkTokens(tmpDir, { skill: 'moderno', config });

    expect(result.ok).toBe(true);
  });

  // W3: writeTokens emite ademas g360_ui_theme.py (python) y
  // g360-tokens.tailwind.css (tailwind v4); checkTokens debe verificar ambos.
  it('W3: detecta drift en g360_ui_theme.py de python', async () => {
    fs.writeFileSync(path.join(tmpDir, 'package.json'), '{}');
    fs.writeFileSync(path.join(tmpDir, 'pyproject.toml'), '[project]\nname="demo"\n');
    writeTokens(tmpDir, { skill: 'moderno' });

    const uiThemePath = path.join(tmpDir, 'src', 'core', 'g360_ui_theme.py');
    const original = fs.readFileSync(uiThemePath, 'utf8');
    fs.writeFileSync(uiThemePath, original.replace('color(role, theme=None)', 'color(role, theme=None) // modificado'), 'utf8');

    const result = await checkTokens(tmpDir, { skill: 'moderno' });

    expect(result.ok).toBe(false);
    const drift = result.drift.find((item) => item.file.endsWith('g360_ui_theme.py'));
    expect(drift).toBeDefined();
    expect(drift.stack).toBe('python');
  });

  it('W3: detecta drift en g360-tokens.tailwind.css cuando hay tailwind v4', async () => {
    fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ devDependencies: { tailwindcss: '^4.0.0' } }));
    fs.writeFileSync(
      path.join(tmpDir, 'skill.json'),
      JSON.stringify({ skill: 'moderno', accentFamily: 'emerald' })
    );
    writeTokens(tmpDir, { skill: 'moderno' });

    const tailwindPath = path.join(tmpDir, 'src', 'styles', 'g360-tokens.tailwind.css');
    const original = fs.readFileSync(tailwindPath, 'utf8');
    fs.writeFileSync(tailwindPath, original.replace('--color-g360-accent', '--color-g360-accent-modificado'), 'utf8');

    const result = await checkTokens(tmpDir, { skill: 'moderno' });

    expect(result.ok).toBe(false);
    const drift = result.drift.find((item) => item.file.endsWith('g360-tokens.tailwind.css'));
    expect(drift).toBeDefined();
    expect(drift.stack).toBe('tailwind');
  });
});
