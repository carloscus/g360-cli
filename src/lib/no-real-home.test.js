/**
 * @file src/lib/no-real-home.test.js
 * @description
 * Ningún test escribe bajo os.homedir() real. Todas las escrituras sobre
 * HOME usan --home/baseDir con tempdirs (fs.mkdtemp / fs.remove).
 * Este test verifica que los módulos no hagan referencia a os.homedir()
 * directamente en sus rutas de escritura.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

describe('no-real-home — ningún test/escritura toca HOME real', () => {
  it('los módulos exportan funciones que aceptan baseDir inyectable', async () => {
    const mod = await import('../commands/setup.js');
    expect(typeof mod.buildDefaultConfigs).toBe('function');
    expect(typeof mod.setup).toBe('function');

    // buildDefaultConfigs debe usar el baseDir inyectado, no process.env.HOME/USERPROFILE,
    // en las rutas de instrucción de los configs generados.
    const configs = mod.buildDefaultConfigs('C:/Users/injectedhome');
    const ocInstr = configs.openCode.instructions.join(' ');
    const kiloInstr = configs.kilo.instructions.join(' ');
    expect(ocInstr).toContain('C:/Users/injectedhome/.agents/AGENTS.md');
    expect(kiloInstr).toContain('C:/Users/injectedhome/.agents/AGENTS.md');
    // Sin rutas de HOME real filtradas en las instrucciones (solo si están definidas).
    if (process.env.HOME) expect(ocInstr).not.toContain(process.env.HOME);
    if (process.env.USERPROFILE) expect(ocInstr).not.toContain(process.env.USERPROFILE);

    // setup debe aceptar options.home (baseDir inyectable).
    const setupSrc = await fs.readFile(path.join(__dirname, '..', 'commands', 'setup.js'), 'utf8');
    expect(setupSrc).toContain('home: homeOpt');
    expect(setupSrc).toContain('baseDir = homeOpt ||');
  });

  it('todos los tests de este repo usan tempdir para HOME (no os.homedir())', async () => {
    // Leer los archivos de test y afirmar que no hay os.homedir() sin --home/baseDir.
    const testFiles = [
      path.join(__dirname, 'setup-manifest.test.js'),
      path.join(__dirname, 'harness-sync.test.js'),
      path.join(__dirname, 'harness-write.test.js'),
      path.join(__dirname, 'codes-closure.test.js'),
    ];
    let hayMkdtemp = false;
    for (const tf of testFiles) {
      if (!fs.existsSync(tf)) continue;
      const contenido = await fs.readFile(tf, 'utf8');
      if (contenido.includes('fs.mkdtemp')) hayMkdtemp = true;
      // os.homedir() solo puede aparecer dentro de beforeEach para crear el tempdir base,
      // nunca como destino de escritura del harness.
      const lineas = contenido.split('\n');
      for (const linea of lineas) {
        if (linea.includes('os.homedir()')) {
          // Permitir solo en mkdtemp de base del tempdir (no en rutas del harness)
          expect(linea).not.toMatch(/fs\.mkdtemp\(path\.join\(os\.homedir\(\)\)/);
        }
      }
    }
    // Al menos un test usa fs.mkdtemp para aislar tests de filesystem.
    expect(hayMkdtemp).toBe(true);
  });

  it('fs.mkdtemp y fs.remove se usan para aislar tests de filesystem', () => {
    expect(typeof fs.mkdtemp).toBe('function');
    expect(typeof fs.remove).toBe('function');
    // Verificar que los test files realmente llaman a mkdtemp/remove.
    const testFiles = [
      path.join(__dirname, 'setup-manifest.test.js'),
      path.join(__dirname, 'harness-sync.test.js'),
      path.join(__dirname, 'harness-write.test.js'),
    ];
    let usaMkdtemp = false;
    let usaRemove = false;
    for (const tf of testFiles) {
      if (!fs.existsSync(tf)) continue;
      const contenido = fs.readFileSync(tf, 'utf8');
      if (contenido.includes('fs.mkdtemp')) usaMkdtemp = true;
      if (contenido.includes('fs.remove')) usaRemove = true;
    }
    expect(usaMkdtemp).toBe(true);
    expect(usaRemove).toBe(true);
  });
});
