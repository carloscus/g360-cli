import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { convert } from './convert.js';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';

describe('convert command', () => {
  let tmpDir;
  let originalCwd;
  let logs;
  let originalLog;
  let originalError;
  let backupCountBefore;

  const capture = (...args) => logs.push(args.join(' '));

  const listRecursive = (dir) => {
    const out = [];
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else out.push(full);
      }
    };
    walk(dir);
    return out;
  };

  const countConvertBackups = () =>
    fs.readdirSync(os.tmpdir()).filter(
      (e) => e.startsWith('g360-convert-') && e.includes('-g360-backup-')
    ).length;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-convert-'));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    logs = [];
    originalLog = console.log;
    originalError = console.error;
    console.log = capture;
    console.error = capture;
    backupCountBefore = countConvertBackups();
    // baseline 0: elimina backups hermanos previos de runs anteriores
    for (const entry of fs.readdirSync(os.tmpdir())) {
      if (
        entry.startsWith('g360-convert-') &&
        entry.includes('-g360-backup-')
      ) {
        await fs.remove(path.join(os.tmpdir(), entry));
      }
    }
    backupCountBefore = countConvertBackups(); // 0
  });

  afterEach(async () => {
    console.log = originalLog;
    console.error = originalError;
    process.chdir(originalCwd);
    await fs.remove(tmpDir);
    // limpia backups hermanos creados por este archivo de test (fuera de tmpDir)
    for (const entry of fs.readdirSync(os.tmpdir())) {
      if (
        entry.startsWith('g360-convert-') &&
        entry.includes('-g360-backup-')
      ) {
        await fs.remove(path.join(os.tmpdir(), entry));
      }
    }
    expect(countConvertBackups()).toBe(backupCountBefore);
  });

  const logText = () => logs.join('\n');

  it('path inexistente: mensaje de error y retorna', async () => {
    await convert('no-existe', { skill: 'corporativo-movil' });

    expect(logText()).toContain('no existe');
  });

  it('dryRun imprime plan DRY RUN y NO modifica archivos', async () => {
    await fs.ensureDir(path.join(tmpDir, 'src'));
    await fs.writeJson(path.join(tmpDir, 'package.json'), {
      name: 'mi-proyecto',
      dependencies: { react: '^18.0.0', 'react-dom': '^18.0.0' },
    });
    await fs.writeFile(path.join(tmpDir, 'index.html'), '<html></html>');
    await fs.writeFile(path.join(tmpDir, 'src', 'App.jsx'), 'export default App');

    const antes = listRecursive(tmpDir);

    await convert('.', { skill: 'corporativo-movil', dryRun: true });

    const despues = listRecursive(tmpDir);

    expect(logText()).toContain('DRY RUN');
    expect(logText()).toContain('PREVIEW');
    // estructura de archivos sin cambios (solo lectura)
    expect(JSON.stringify(antes)).toBe(JSON.stringify(despues));
  });

  it('cambio SAFE (create) aplica y crea skill.json + g360-theme.css sin tocar App.jsx', async () => {
    await fs.ensureDir(path.join(tmpDir, 'src'));
    await fs.writeJson(path.join(tmpDir, 'package.json'), {
      name: 'mi-proyecto',
      dependencies: { react: '^18.0.0' },
    });
    await fs.writeFile(path.join(tmpDir, 'src', 'App.jsx'), 'export default App');

    const appAntes = fs.readFileSync(path.join(tmpDir, 'src', 'App.jsx'), 'utf8');

    await convert('.', { skill: 'corporativo-movil', force: true });

    expect(fs.existsSync(path.join(tmpDir, 'src', 'core', 'skill.json'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'src', 'styles', 'g360-theme.css'))).toBe(true);
    expect(logText()).toContain('Convert completado');

    const appDespues = fs.readFileSync(path.join(tmpDir, 'src', 'App.jsx'), 'utf8');
    expect(appDespues).toBe(appAntes); // App.jsx queda intacto (no es dangerous modify en este fixture)

    const skill = await fs.readJson(path.join(tmpDir, 'src', 'core', 'skill.json'));
    expect(skill.skill).toBe('corporativo-movil');
    const css = await fs.readFile(path.join(tmpDir, 'src', 'styles', 'g360-theme.css'), 'utf8');
    expect(css).toContain('--g360-bg');
  });

  it('backup: true crea carpeta de backup y no deja basura fuera de tmp', async () => {
    await fs.ensureDir(path.join(tmpDir, 'src'));
    await fs.writeJson(path.join(tmpDir, 'package.json'), {
      name: 'mi-proyecto',
      dependencies: { react: '^18.0.0' },
    });

    await convert('.', { skill: 'corporativo-movil', force: true, backup: true });

    const entries = await fs.readdir(path.dirname(tmpDir));
    const backup = entries.find(e => e.startsWith(path.basename(tmpDir) + '-g360-backup-'));
    expect(backup).toBeDefined();
    expect(fs.existsSync(path.join(path.dirname(tmpDir), backup, 'package.json'))).toBe(true);
  });

  it('cambios DANGEROUS sin force y sin dryRun rechazan y no modifican', async () => {
    await fs.ensureDir(path.join(tmpDir, 'src'));
    await fs.writeJson(path.join(tmpDir, 'package.json'), {
      name: 'mi-proyecto',
      dependencies: { react: '^18.0.0' },
    });
    await fs.writeFile(path.join(tmpDir, 'src', 'App.jsx'), 'export default App');

    await convert('.', { skill: 'corporativo-movil' });

    expect(logText()).toContain('Cambios peligrosos detectados');
    // skill.json no debe haberse creado (no aplicó nada)
    expect(fs.existsSync(path.join(tmpDir, 'src', 'core', 'skill.json'))).toBe(false);
  });
});
