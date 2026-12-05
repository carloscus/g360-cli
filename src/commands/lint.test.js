import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { lint } from './lint.js';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const logs = [];
const originalLog = console.log;
const originalError = console.error;

beforeEach(() => {
  logs.length = 0;
  console.log = (...args) => logs.push(args.join(' '));
  console.error = (...args) => logs.push(args.join(' '));
});

afterEach(() => {
  console.log = originalLog;
  console.error = originalError;
});

describe('lint command', () => {
  it('exporta una función lint', async () => {
    const mod = await import('./lint.js');
    expect(mod).toHaveProperty('lint');
    expect(typeof mod.lint).toBe('function');
  });

  it('detecta variables camelCase incorrectas en proyectos Flet (JS)', async () => {
    const tmpDir = path.join(__dirname, '__tmp_lint_flet');
    await fs.ensureDir(tmpDir);
    const file = path.join(tmpDir, 'MainPage.js');
    // nombre de variable genérico (en lista GENERIC_NAMES) + nombre con mayúsculas inicial que rompe camelCase
    await fs.writeFile(file, 'const result = 1;\nlet Data = 2;\n', 'utf8');

    await lint(tmpDir, { level: 'naming' });

    const output = logs.join('\n');
    expect(output).toContain('result') || output.toContain('Data') || output.toContain('generic-variable') || output.toContain('function-naming');

    await fs.remove(tmpDir);
  });

  it('no da falso positivo en comentarios/docstrings', async () => {
    const tmpDir = path.join(__dirname, '__tmp_lint_comments');
    await fs.ensureDir(tmpDir);
    const file = path.join(tmpDir, 'clean.js');
    // Solo comentarios con nombres que no seguirían camelCase, sin código real
    await fs.writeFile(file, '// esto_es_un_comentario\n/* Variable_En_Comentario */\nconst variableValida = 1;\n', 'utf8');

    await lint(tmpDir, { level: 'naming' });

    const output = logs.join('\n');
    // No debe reportar los nombres dentro de comentarios como hallazgos
    expect(output).not.toContain('esto_es_un_comentario');
    expect(output).not.toContain('Variable_En_Comentario');

    await fs.remove(tmpDir);
  });

  it('soporta flag --fix (auto-correct) — lista sin modificar nada por ahora', async () => {
    const tmpDir = path.join(__dirname, '__tmp_lint_fix');
    await fs.ensureDir(tmpDir);
    const file = path.join(tmpDir, 'script.js');
    await fs.writeFile(file, 'const result = 1;\n', 'utf8');

    await lint(tmpDir, { level: 'naming', fix: true });

    const output = logs.join('\n');
    // lint ejecuta y reporta hallazgos; --fix no rompe la ejecución
    expect(output).toContain('result') || expect(output).toContain('Puntaje') || output.length > 0;

    await fs.remove(tmpDir);
  });

  it('retorna hallazgos críticos cuando hay errores de sintaxis JS', async () => {
    const tmpDir = path.join(__dirname, '__tmp_lint_critical');
    await fs.ensureDir(tmpDir);
    const file = path.join(tmpDir, 'broken.js');
    await fs.writeFile(file, 'function foo( { \n', 'utf8');

    await lint(tmpDir, { level: 'syntax' });

    const output = logs.join('\n');
    expect(output).toContain('syntax-error') || expect(output).toContain('críticos') || expect(output).toContain('Error de sintaxis');

    await fs.remove(tmpDir);
  });

  describe('H5 level handling', () => {
    it('lint naming produces different output than lint all', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-naming-'));
      fs.writeFileSync(path.join(tmpDir, 'test.js'), 'const result = 1;\nlet Data = 2;\n', 'utf8');
      const logsNaming = [];
      const logsAll = [];
      const origLog = console.log;
      const origError = console.error;
      console.log = (...args) => logsNaming.push(args.join(' '));
      console.error = (...args) => logsNaming.push(args.join(' '));
      try {
        await lint(tmpDir, { targetPath: tmpDir, level: 'naming' });
      } finally {
        console.log = (...args) => logsAll.push(args.join(' '));
        console.error = (...args) => logsAll.push(args.join(' '));
      }
      try {
        await lint(tmpDir, { targetPath: tmpDir, level: 'all' });
      } finally {
        console.log = origLog;
        console.error = origError;
        fs.removeSync(tmpDir);
      }
      const outNaming = logsNaming.join('\n');
      const outAll = logsAll.join('\n');
      expect(outNaming).not.toBe(outAll);
    });

    it('lint syntax produces different output than lint all', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-syntax-'));
      fs.writeFileSync(path.join(tmpDir, 'test.js'), 'const result = 1;\n', 'utf8');
      const logsSyntax = [];
      const logsAll = [];
      const origLog = console.log;
      const origError = console.error;
      console.log = (...args) => logsSyntax.push(args.join(' '));
      console.error = (...args) => logsSyntax.push(args.join(' '));
      try {
        await lint(tmpDir, { level: 'syntax' });
      } finally {
        console.log = (...args) => logsAll.push(args.join(' '));
        console.error = (...args) => logsAll.push(args.join(' '));
      }
      try {
        await lint(tmpDir, { level: 'all' });
      } finally {
        console.log = origLog;
        console.error = origError;
        fs.removeSync(tmpDir);
      }
      const outSyntax = logsSyntax.join('\n');
      const outAll = logsAll.join('\n');
      expect(outSyntax).not.toBe(outAll);
    });

    it('lint without args defaults to all', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-noargs-'));
      const origCwd = process.cwd();
      const logs = [];
      const origLog = console.log;
      const origError = console.error;
      console.log = (...args) => logs.push(args.join(' '));
      console.error = (...args) => logs.push(args.join(' '));
      process.chdir(tmpDir);
      try {
        await lint();
      } finally {
        console.log = origLog;
        console.error = origError;
        process.chdir(origCwd);
        fs.removeSync(tmpDir);
      }
      const output = logs.join('\n');
      expect(output).toContain('Naming');
    });

    it('lint naming with project uses specified directory', async () => {
      const logs = [];
      const origLog = console.log;
      const origError = console.error;
      console.log = (...args) => logs.push(args.join(' '));
      console.error = (...args) => logs.push(args.join(' '));
      try {
        await lint('naming', { project: './src' });
      } finally {
        console.log = origLog;
        console.error = origError;
      }
      const output = logs.join('\n');
      expect(output).toContain('src');
    });

    it('lint backward compat with level in options', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
      const logs = [];
      const origLog = console.log;
      const origError = console.error;
      console.log = (...args) => logs.push(args.join(' '));
      console.error = (...args) => logs.push(args.join(' '));
      try {
        await lint(tmpDir, { level: 'naming' });
      } finally {
        console.log = origLog;
        console.error = origError;
        fs.removeSync(tmpDir);
      }
      const output = logs.join('\n');
      expect(output).toContain('Naming');
    });

    it('lint all with targetPath uses specified directory', async () => {
      const logs = [];
      const origLog = console.log;
      const origError = console.error;
      console.log = (...args) => logs.push(args.join(' '));
      console.error = (...args) => logs.push(args.join(' '));
      try {
        await lint('all', { targetPath: './src' });
      } finally {
        console.log = origLog;
        console.error = origError;
      }
      const output = logs.join('\n');
      expect(output).toContain('src');
    });

    it('lint handles invalid argument types without crash', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-invalid-'));
      const origCwd = process.cwd();
      const origLog = console.log;
      const origError = console.error;
      process.chdir(tmpDir);
      try {
        // lint(123) -> no crash, defaults to all
        const logs1 = [];
        console.log = (...args) => logs1.push(args.join(' '));
        console.error = (...args) => logs1.push(args.join(' '));
        await lint(123, { targetPath: tmpDir });
        const out1 = logs1.join('\n');
        expect(out1).toContain('Naming');
        expect(out1).toContain('Naming');

        // lint(null) -> no crash, defaults to all
        const logs2 = [];
        console.log = (...args) => logs2.push(args.join(' '));
        console.error = (...args) => logs2.push(args.join(' '));
        await lint(null, { targetPath: tmpDir });
        const out2 = logs2.join('\n');
        expect(out2).toContain('Naming');
        expect(out2).toContain('Naming');

        // lint('naming', 42) -> level='naming', targetPath='.'
        const logs3 = [];
        console.log = (...args) => logs3.push(args.join(' '));
        console.error = (...args) => logs3.push(args.join(' '));
        await lint('naming', 42);
        const out3 = logs3.join('\n');
        expect(out3).toContain('Naming');

        // lint('naming', { targetPath: 42 }) -> targetPath fallback to '.'
        const logs4 = [];
        console.log = (...args) => logs4.push(args.join(' '));
        console.error = (...args) => logs4.push(args.join(' '));
        await lint('naming', { targetPath: 42 });
        const out4 = logs4.join('\n');
        expect(out4).toContain('Naming');

        // lint('naming', { level: 'invalid' }) -> level='naming' (ignores invalid)
        const logs5 = [];
        console.log = (...args) => logs5.push(args.join(' '));
        console.error = (...args) => logs5.push(args.join(' '));
        await lint('naming', { level: 'invalid' });
        const out5 = logs5.join('\n');
        expect(out5).toContain('Naming');
      } finally {
        console.log = origLog;
        console.error = origError;
        process.chdir(origCwd);
        fs.removeSync(tmpDir);
      }
    });
  });
});
