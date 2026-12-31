/**
 * @file src/lib/harness-write.test.js
 * @description Tests para harness-write.js (writeFileAtomic, writeFileWithBackup).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { writeFileAtomic, writeFileWithBackup } from './harness-write.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('harness-write — writeFileAtomic', () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-write-atomic-'));
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  it('escribe contenido UTF-8 y deja el archivo en destino (no queda .tmp)', async () => {
    const dest = path.join(tmpDir, 'sub', 'archivo.txt');
    const contenido = 'hola mundo UTF-8: áéíóú';
    await writeFileAtomic(dest, contenido);

    expect(fs.existsSync(dest)).toBe(true);
    expect(fs.readFileSync(dest, 'utf8')).toBe(contenido);
    // No debe quedar archivo .tmp suelto
    const entries = await fs.readdir(tmpDir, { recursive: true });
    const tmpEntries = entries.filter((e) => e.includes('.tmp-'));
    expect(tmpEntries).toEqual([]);
  });

  it('sobrescribe un archivo existente de forma atómica', async () => {
    const dest = path.join(tmpDir, 'archivo.txt');
    await fs.writeFile(dest, 'viejo', 'utf8');
    await writeFileAtomic(dest, 'nuevo contenido');
    expect(fs.readFileSync(dest, 'utf8')).toBe('nuevo contenido');
  });
});

describe('harness-write — writeFileWithBackup', () => {
  let tmpHome;
  let ts;

  beforeEach(async () => {
    tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-write-backup-'));
    ts = '20260101T000000';
  });

  afterEach(async () => {
    await fs.remove(tmpHome);
  });

  it('copia el existente a .agents/.backup/<ts>/<relpath> y luego escribe (no .bak)', async () => {
    const dest = path.join(tmpHome, '.agents', 'HANDOFF.md');
    await fs.ensureDir(path.dirname(dest));
    await fs.writeFile(dest, 'contenido viejo', 'utf8');

    const resultado = await writeFileWithBackup(dest, 'contenido nuevo', {
      baseDir: tmpHome,
      ts,
      dryRun: false,
    });

    expect(resultado.wrote).toBe(true);
    expect(fs.readFileSync(dest, 'utf8')).toBe('contenido nuevo');
    // backup existe (no .bak)
    const backupPath = path.join(tmpHome, '.agents', '.backup', ts, 'HANDOFF.md');
    expect(fs.existsSync(backupPath)).toBe(true);
    expect(fs.readFileSync(backupPath, 'utf8')).toBe('contenido viejo');
  });

  it('no crea .bak archivos', async () => {
    const dest = path.join(tmpHome, '.agents', 'AGENTS.md');
    await fs.ensureDir(path.dirname(dest));
    await fs.writeFile(dest, 'viejo', 'utf8');

    await writeFileWithBackup(dest, 'nuevo', { baseDir: tmpHome, ts, dryRun: false });

    const bak = path.join(tmpHome, '.agents', 'AGENTS.md.bak');
    expect(fs.existsSync(bak)).toBe(false);
  });

  it('dryRun no escribe nada', async () => {
    const dest = path.join(tmpHome, '.agents', 'HANDOFF.md');
    await fs.ensureDir(path.dirname(dest));
    await fs.writeFile(dest, 'viejo', 'utf8');

    const resultado = await writeFileWithBackup(dest, 'nuevo', {
      baseDir: tmpHome,
      ts,
      dryRun: true,
    });

    expect(resultado.wrote).toBe(false);
    expect(fs.readFileSync(dest, 'utf8')).toBe('viejo');
  });

  it('escritura normal → wrote:true, locked:false (happy-path)', async () => {
    const dest = path.join(tmpHome, '.agents', 'HANDOFF.md');
    await fs.ensureDir(path.dirname(dest));
    await fs.writeFile(dest, 'viejo', 'utf8');

    const resultado = await writeFileWithBackup(dest, 'nuevo', {
      baseDir: tmpHome,
      ts,
      dryRun: false,
    });
    expect(resultado.wrote).toBe(true);
    expect(resultado.locked).toBe(false);
    expect(fs.readFileSync(dest, 'utf8')).toBe('nuevo');
  });
});
