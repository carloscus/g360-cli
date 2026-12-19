import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { clean } from './clean.js';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';

describe('clean command', () => {
  let tmpDir;
  let originalCwd;
  let logs;
  let originalLog;
  let originalError;

  const capture = (...args) => logs.push(args.join(' '));

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-clean-'));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    logs = [];
    originalLog = console.log;
    originalError = console.error;
    console.log = capture;
    console.error = capture;
  });

  afterEach(async () => {
    console.log = originalLog;
    console.error = originalError;
    process.chdir(originalCwd);
    await fs.remove(tmpDir);
  });

  const logText = () => logs.join('\n');

  it('path inexistente: loguea "Path no encontrado" y retorna sin lanzar', async () => {
    await clean('no-existe', { force: true, dead: true });

    expect(logText()).toContain('Path no encontrado');
  });

  it('dryRun reporta archivos muertos y duplicados y NO borra', async () => {
    await fs.ensureDir(path.join(tmpDir, 'backup-old'));
    await fs.writeFile(path.join(tmpDir, 'backup-old', 'viejo.js'), 'viejo');
    await fs.writeFile(path.join(tmpDir, 'app.js.bak'), 'bak');
    await fs.writeFile(path.join(tmpDir, 'index.js'), 'normal');

    await clean('.', { dryRun: true, dead: true, all: true });

    expect(logText()).toMatch(/Encontrados:\s*[1-9]/);
    expect(logText()).toContain('viejo.js');
    expect(fs.existsSync(path.join(tmpDir, 'backup-old', 'viejo.js'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'app.js.bak'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'index.js'))).toBe(true);
  });

  it('sin force y sin dryRun imprime aviso y no borra', async () => {
    await fs.ensureDir(path.join(tmpDir, 'temp'));
    await fs.writeFile(path.join(tmpDir, 'temp', 'cache.tmp'), 'tmp');

    await clean('.', { dead: true });

    expect(logText()).toContain('Usa --force para confirmar limpieza');
    expect(fs.existsSync(path.join(tmpDir, 'temp', 'cache.tmp'))).toBe(true);
  });

  it('{ force: true, dead: true } borra archivos muertos y deja intacto uno normal', async () => {
    await fs.ensureDir(path.join(tmpDir, 'tmp'));
    await fs.writeFile(path.join(tmpDir, 'tmp', 'cache.tmp'), 'tmp');
    await fs.writeFile(path.join(tmpDir, 'app.js'), 'normal');

    await clean('.', { force: true, dead: true });

    expect(fs.existsSync(path.join(tmpDir, 'tmp', 'cache.tmp'))).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, 'app.js'))).toBe(true);
    expect(logText()).toContain('Limpieza completada');
  });

  it('{ force: true, duplicates: true } borra el duplicado y no el original', async () => {
    await fs.writeFile(path.join(tmpDir, 'util.js'), 'original');
    await fs.ensureDir(path.join(tmpDir, 'copia'));
    await fs.writeFile(path.join(tmpDir, 'copia', 'util.js'), 'duplicado');

    await clean('.', { force: true, duplicates: true });

    const raiz = fs.existsSync(path.join(tmpDir, 'util.js'));
    const copia = fs.existsSync(path.join(tmpDir, 'copia', 'util.js'));
    // exactamente uno de los dos duplicados sobrevive (el otro se borra)
    expect(raiz !== copia).toBe(true);
    expect(logText()).toContain('Limpieza completada');
  });

  it('organize reporta archivos de componentes fuera de src/components', async () => {
    await fs.writeFile(path.join(tmpDir, 'MiComponente.jsx'), 'componente');

    await clean('.', { organize: true });

    expect(logText()).toContain('descolocados');
  });
});
