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

  describe('nivel design (F0b-1)', () => {
    it('VALID_LEVELS incluye design y encoding (bug fix)', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-valid-levels-'));
      fs.writeFileSync(path.join(tmpDir, 'app.css'), 'background: var(--g360-surface);\n', 'utf8');
      for (const level of ['design', 'encoding']) {
        const result = await lint(level, { targetPath: tmpDir });
        expect(result.exitCode).toBe(0);
      }
      fs.removeSync(tmpDir);
    });

    it('lint design en archivo sin hallazgos -> exitCode 0', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-ok-'));
      fs.writeFileSync(path.join(tmpDir, 'app.css'), 'background: var(--g360-surface); padding: 0;\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir });
      expect(result.exitCode).toBe(0);
      fs.removeSync(tmpDir);
    });

    it('lint design con color literal -> exitCode 1 y hallazgo crítico', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-crit-'));
      fs.writeFileSync(path.join(tmpDir, 'app.css'), 'background: #0b1220;\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir });
      expect(result.exitCode).toBe(1);
      const output = logs.join('\n');
      expect(output).toContain('no-literal-color');
      fs.removeSync(tmpDir);
    });

    it('lint design con padding crudo -> hallazgo importante', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-imp-'));
      fs.writeFileSync(path.join(tmpDir, 'app.css'), 'padding: 20px;\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir });
      expect(result.exitCode).toBe(0);
      const output = logs.join('\n');
      expect(output).toContain('no-raw-px');
      fs.removeSync(tmpDir);
    });

    it('lint design --strict con padding crudo -> exitCode 1', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-strict-'));
      fs.writeFileSync(path.join(tmpDir, 'app.css'), 'padding: 20px;\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir, strict: true });
      expect(result.exitCode).toBe(1);
      fs.removeSync(tmpDir);
    });

    it('lint design con fallback literal de var() -> crítico', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-var-'));
      fs.writeFileSync(path.join(tmpDir, 'app.css'), 'border-color: var(--g360-border, #fff);\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir });
      expect(result.exitCode).toBe(1);
      fs.removeSync(tmpDir);
    });

    it('lint design var(--g360-border) sin fallback -> ok', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-varok-'));
      fs.writeFileSync(path.join(tmpDir, 'app.css'), 'border: 1px solid var(--g360-border);\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir });
      expect(result.exitCode).toBe(0);
      fs.removeSync(tmpDir);
    });

    it('lint design ft.Text(color="#00d084") python -> crítico', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-py-'));
      fs.writeFileSync(path.join(tmpDir, 'app.py'), 'ft.Text(color="#00d084")\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir });
      expect(result.exitCode).toBe(1);
      fs.removeSync(tmpDir);
    });

    it('lint design theme.color("text") python -> ok', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-pyok-'));
      fs.writeFileSync(path.join(tmpDir, 'app.py'), 'ft.Text(color=theme.color("text"))\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir });
      expect(result.exitCode).toBe(0);
      fs.removeSync(tmpDir);
    });

    it('lint design respeta exentos (g360-tokens.json, node_modules)', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-exempt-'));
      fs.writeFileSync(path.join(tmpDir, 'g360-tokens.json'), '{"schema":"2.0"}\n', 'utf8');
      fs.mkdirSync(path.join(tmpDir, 'node_modules', 'lib'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'node_modules', 'lib', 'x.css'), 'background: #ff0000;\n', 'utf8');
      fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'src', 'app.css'), 'background: #ff0000;\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir });
      expect(result.exitCode).toBe(1);
      const output = logs.join('\n');
      expect(output).toContain('src/app.css');
      expect(output).not.toContain('node_modules');
      expect(output).not.toContain('g360-tokens.json');
      fs.removeSync(tmpDir);
    });

    it('lint design con allowlist wildcard se rechaza (config error)', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-allow-'));
      fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'src', 'app.css'), 'background: #ff0000;\n', 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'design-lint.allow'), 'src/styles/*.css\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir });
      const output = logs.join('\n');
      expect(output).toContain('wildcard');
      fs.removeSync(tmpDir);
    });

    it('lint design con allowlist path literal exime el archivo', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-design-allowok-'));
      fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'src', 'app.css'), 'background: #ff0000;\n', 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'design-lint.allow'), 'src/app.css\n', 'utf8');
      const result = await lint('design', { targetPath: tmpDir });
      expect(result.exitCode).toBe(0);
      fs.removeSync(tmpDir);
    });
  });
});
