import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import {
  runDesignLint,
  readAllowlist,
  analyzeContent,
  analyzeDeclaration,
  evaluateValue,
  DESIGN_LINT_GLOBS,
  CSS_NAMED_COLORS,
  COLOR_PROPS,
  PX_PROPS,
  ALLOWED_VALUES,
} from './design-lint.js';

function makeProject(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'design-lint-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

describe('design-lint motor', () => {
  it('expone los globs por stack', () => {
    expect(DESIGN_LINT_GLOBS).toContain('**/*.css');
    expect(DESIGN_LINT_GLOBS).toContain('**/*.svelte');
    expect(DESIGN_LINT_GLOBS).toContain('**/*.astro');
    expect(DESIGN_LINT_GLOBS).toContain('**/*.{jsx,tsx,js,ts}');
    expect(DESIGN_LINT_GLOBS).toContain('**/*.py');
    expect(DESIGN_LINT_GLOBS).toContain('**/*.rs');
    expect(DESIGN_LINT_GLOBS).toContain('**/*.go');
  });

  it('lista fija de colores nombrados excluye transparent/currentColor/inherit', () => {
    expect(CSS_NAMED_COLORS.has('red')).toBe(true);
    expect(CSS_NAMED_COLORS.has('blue')).toBe(true);
    expect(CSS_NAMED_COLORS.has('transparent')).toBe(false);
    expect(CSS_NAMED_COLORS.has('currentColor')).toBe(false);
    expect(CSS_NAMED_COLORS.has('inherit')).toBe(false);
  });

  it('propiedades de color y px estan registradas', () => {
    expect(COLOR_PROPS.has('background')).toBe(true);
    expect(COLOR_PROPS.has('color')).toBe(true);
    expect(COLOR_PROPS.has('border-color')).toBe(true);
    expect(COLOR_PROPS.has('fill')).toBe(true);
    expect(COLOR_PROPS.has('stroke')).toBe(true);
    expect(PX_PROPS.has('padding')).toBe(true);
    expect(PX_PROPS.has('margin')).toBe(true);
    expect(PX_PROPS.has('gap')).toBe(true);
    expect(PX_PROPS.has('font-size')).toBe(true);
    expect(PX_PROPS.has('border-radius')).toBe(true);
    expect(ALLOWED_VALUES.has('0')).toBe(true);
    expect(ALLOWED_VALUES.has('1px')).toBe(true);
    expect(ALLOWED_VALUES.has('50%')).toBe(true);
    expect(ALLOWED_VALUES.has('100%')).toBe(true);
    expect(ALLOWED_VALUES.has('auto')).toBe(true);
  });

  describe('fixtures §9.1 (ok/critico/importante)', () => {
    it('background: var(--g360-surface) -> ok', () => {
      const res = analyzeContent('background: var(--g360-surface);', '.css');
      expect(res).toEqual([]);
    });

    it('color: var(--g360-text-muted, var(--g360-text)) -> ok', () => {
      const res = analyzeContent('color: var(--g360-text-muted, var(--g360-text));', '.css');
      expect(res).toEqual([]);
    });

    it('background: #0b1220 -> critico', () => {
      const res = analyzeContent('background: #0b1220;', '.css');
      expect(res.length).toBe(1);
      expect(res[0].severity).toBe('critical');
      expect(res[0].rule).toBe('no-literal-color');
    });

    it('border-color: var(--g360-border, #fff) -> critico (fallback literal)', () => {
      const res = analyzeContent('border-color: var(--g360-border, #fff);', '.css');
      const critical = res.filter((f) => f.severity === 'critical');
      expect(critical.length).toBeGreaterThan(0);
    });

    it('border: 1px solid var(--g360-border) -> ok', () => {
      const res = analyzeContent('border: 1px solid var(--g360-border);', '.css');
      expect(res).toEqual([]);
    });

    it('padding: 20px -> importante', () => {
      const res = analyzeContent('padding: 20px;', '.css');
      const important = res.filter((f) => f.severity === 'important');
      expect(important.length).toBe(1);
      expect(important[0].rule).toBe('no-raw-px');
    });

    it('padding: 0 / width: 100% -> ok', () => {
      const res = analyzeContent('padding: 0; width: 100%;', '.css');
      expect(res).toEqual([]);
    });

    it('ft.Text(color="#00d084") (Python) -> critico', () => {
      const res = analyzeContent('ft.Text(color="#00d084")', '.py');
      const critical = res.filter((f) => f.severity === 'critical');
      expect(critical.length).toBe(1);
    });

    it('ft.Text(color=theme.color("text")) (Python) -> ok', () => {
      const res = analyzeContent('ft.Text(color=theme.color("text"))', '.py');
      expect(res).toEqual([]);
    });
  });

  describe('<style> y estilos inline (svelte/tsx)', () => {
    it('detecta color literal dentro de <style> en svelte', () => {
      const content = `<style>\n  .box { background: #ff0000; }\n</style>`;
      const res = analyzeContent(content, '.svelte');
      const critical = res.filter((f) => f.severity === 'critical');
      expect(critical.length).toBe(1);
      expect(critical[0].message).toContain('#ff0000');
    });

    it('detecta estilo inline en tsx', () => {
      const content = '<div style="color: #00d084;">Hola</div>';
      const res = analyzeContent(content, '.tsx');
      const critical = res.filter((f) => f.severity === 'critical');
      expect(critical.length).toBe(1);
    });

    it('padding crudo en estilo inline es importante', () => {
      const content = '<div style="padding: 16px;">Hola</div>';
      const res = analyzeContent(content, '.tsx');
      const important = res.filter((f) => f.severity === 'important');
      expect(important.length).toBe(1);
    });
  });

  describe('python y rust/go', () => {
    it('python: ui_theme.color("text") -> ok', () => {
      const res = analyzeContent('ui_theme.color("text")', '.py');
      expect(res).toEqual([]);
    });

    it('rust: hex literal -> critico', () => {
      const res = analyzeContent('const C: &str = "#00d084";', '.rs');
      expect(res.filter((f) => f.severity === 'critical').length).toBe(1);
    });

    it('go: hex literal -> critico', () => {
      const res = analyzeContent('const C = "#00d084"', '.go');
      expect(res.filter((f) => f.severity === 'critical').length).toBe(1);
    });
  });

  describe('allowlist design-lint.allow', () => {
    it('path literal exime el archivo', () => {
      const dir = makeProject({
        'src/styles/app.css': 'background: #ff0000;',
        'design-lint.allow': 'src/styles/app.css\n',
      });
      const res = runDesignLint(dir);
      expect(res.findings.length).toBe(0);
      fs.removeSync(dir);
    });

    it('prefijo exime carpeta entera', () => {
      const dir = makeProject({
        'src/styles/legacy.css': 'background: #ff0000;',
        'design-lint.allow': 'src/styles/\n',
      });
      const res = runDesignLint(dir);
      expect(res.findings.length).toBe(0);
      fs.removeSync(dir);
    });

    it('wildcard (*) se rechaza como error de configuracion', () => {
      const dir = makeProject({
        'src/styles/app.css': 'background: #ff0000;',
        'design-lint.allow': 'src/styles/*.css\n',
      });
      const res = runDesignLint(dir);
      expect(res.configErrors.length).toBe(1);
      expect(res.configErrors[0]).toContain('wildcard');
      // El wildcard no se aplica, por lo que el color literal sigue siendo crítico
      expect(res.findings.filter((f) => f.severity === 'critical').length).toBe(1);
      fs.removeSync(dir);
    });

    it('wildcard (**) se rechaza como error de configuracion', () => {
      const dir = makeProject({
        'src/styles/app.css': 'background: #ff0000;',
        'design-lint.allow': 'src/styles/**\n',
      });
      const res = runDesignLint(dir);
      expect(res.configErrors.length).toBe(1);
      fs.removeSync(dir);
    });

    it('lineas vacías y comentarios se ignoran', () => {
      const dir = makeProject({
        'src/styles/app.css': 'background: #ff0000;',
        'design-lint.allow': '\n# comentario\n\n',
      });
      const res = runDesignLint(dir);
      expect(res.configErrors.length).toBe(0);
      expect(res.findings.filter((f) => f.severity === 'critical').length).toBe(1);
      fs.removeSync(dir);
    });
  });

  describe('exentos y exclusiones', () => {
    it('artefactos generados (g360-tokens.json, g360_ui_theme.py) se excluyen', () => {
      const dir = makeProject({
        'g360-tokens.json': '{"schema":"2.0"}',
        'src/core/g360_ui_theme.py': 'def color(r): return "#fff"',
        'src/core/g360_tokens.py': 'TOKENS = {}',
        'src/app.py': 'ft.Text(color="#00d084")',
      });
      const res = runDesignLint(dir);
      const critical = res.findings.filter((f) => f.severity === 'critical');
      // Solo src/app.py debe reportar el color literal
      expect(critical.length).toBe(1);
      expect(critical[0].file).toBe('src/app.py');
      fs.removeSync(dir);
    });

    it('TOKEN_TARGETS paths se excluyen', () => {
      const dir = makeProject({
        'src/styles/g360-tokens.css': '--g360-bg: #0b1220;',
        'src/styles/app.css': 'background: #ff0000;',
      });
      const res = runDesignLint(dir);
      const critical = res.findings.filter((f) => f.severity === 'critical');
      expect(critical.length).toBe(1);
      expect(critical[0].file).toBe('src/styles/app.css');
      fs.removeSync(dir);
    });

    it('node_modules se excluye', () => {
      const dir = makeProject({
        'node_modules/lib.css': 'background: #ff0000;',
        'src/app.css': 'background: #ff0000;',
      });
      const res = runDesignLint(dir);
      const critical = res.findings.filter((f) => f.severity === 'critical');
      expect(critical.length).toBe(1);
      expect(critical[0].file).toBe('src/app.css');
      fs.removeSync(dir);
    });

    it('dist/build/target/.g360 se excluyen', () => {
      const dir = makeProject({
        'dist/bundle.css': 'background: #ff0000;',
        'build/out.css': 'background: #ff0000;',
        'target/x.css': 'background: #ff0000;',
        '.g360/cache.css': 'background: #ff0000;',
        'src/app.css': 'background: #ff0000;',
      });
      const res = runDesignLint(dir);
      const critical = res.findings.filter((f) => f.severity === 'critical');
      expect(critical.length).toBe(1);
      expect(critical[0].file).toBe('src/app.css');
      fs.removeSync(dir);
    });

    it('venv caches y otros directorios de entorno se excluyen (FIX-1: .venv no escanea site-packages)', () => {
      const dir = makeProject({
        'src/a.py': 'ft.Text(color="#00d084")',
        '.venv/Lib/x.py': 'ft.Text(color="#ff0000")', // site-packages simulado: no debe escanearse
        'venv/Lib/y.py': 'ft.Text(color="#ff0000")',
        '__pycache__/z.py': 'ft.Text(color="#ff0000")',
        '.pytest_cache/c.py': 'ft.Text(color="#ff0000")',
        '.mypy_cache/m.py': 'ft.Text(color="#ff0000")',
        '.ruff_cache/r.py': 'ft.Text(color="#ff0000")',
        '.tox/t.py': 'ft.Text(color="#ff0000")',
        '.git/HEAD': 'ref: refs/heads/main',
        '.next/n.js': 'color: #ff0000;',
        '.svelte-kit/s.js': 'color: #ff0000;',
        '.nuxt/nuxt.js': 'color: #ff0000;',
        '.output/o.css': 'background: #ff0000;',
        '.cache/c.css': 'background: #ff0000;',
        '.parcel-cache/p.js': 'color: #ff0000;',
        '.turbo/t.js': 'color: #ff0000;',
        'coverage/c.css': 'background: #ff0000;',
      });
      const res = runDesignLint(dir);
      const critical = res.findings.filter((f) => f.severity === 'critical');
      // Solo src/a.py debe reportar el color literal (critical=1)
      expect(critical.length).toBe(1);
      expect(critical[0].file).toBe('src/a.py');
      expect(res.summary.files).toBe(1);
      fs.removeSync(dir);
    });
  });

  describe('exit codes y --strict', () => {
    it('sin criticos y sin importantes -> exit 0', () => {
      const dir = makeProject({
        'src/app.css': 'background: var(--g360-surface); padding: 0;',
      });
      const res = runDesignLint(dir);
      expect(res.exitCode).toBe(0);
      fs.removeSync(dir);
    });

    it('con criticos -> exit 1 (sin --strict)', () => {
      const dir = makeProject({
        'src/app.css': 'background: #ff0000;',
      });
      const res = runDesignLint(dir);
      expect(res.exitCode).toBe(1);
      fs.removeSync(dir);
    });

    it('con importantes y --strict -> exit 1', () => {
      const dir = makeProject({
        'src/app.css': 'padding: 20px;',
      });
      const res = runDesignLint(dir, { strict: true });
      expect(res.exitCode).toBe(1);
      fs.removeSync(dir);
    });

    it('con importantes y sin --strict -> exit 0', () => {
      const dir = makeProject({
        'src/app.css': 'padding: 20px;',
      });
      const res = runDesignLint(dir, { strict: false });
      expect(res.exitCode).toBe(0);
      fs.removeSync(dir);
    });

    it('resumen contiene archivos, criticos e importantes', () => {
      const dir = makeProject({
        'src/a.css': 'background: #ff0000; padding: 20px;',
        'src/b.css': 'color: var(--g360-text);',
      });
      const res = runDesignLint(dir);
      expect(res.summary.files).toBe(2);
      expect(res.summary.critical).toBe(1);
      expect(res.summary.important).toBe(1);
      fs.removeSync(dir);
    });
  });

  describe('funciones puras auxiliares', () => {
    it('readAllowlist devuelve paths y errores', () => {
      const dir = makeProject({
        'design-lint.allow': 'src/styles/app.css\n# comentario\nsrc/styles/*\n',
      });
      const res = readAllowlist(dir);
      expect(res.paths).toContain('src/styles/app.css');
      expect(res.configErrors.length).toBe(1);
      fs.removeSync(dir);
    });

    it('evaluateValue detecta color nombrado', () => {
      const res = evaluateValue('color', 'red', 5);
      expect(res.filter((f) => f.severity === 'critical').length).toBe(1);
    });

    it('evaluateValue no reporta transparent', () => {
      const res = evaluateValue('color', 'transparent', 5);
      expect(res).toEqual([]);
    });

    it('analyzeDeclaration prop de color con var no g360 -> importante', () => {
      const res = analyzeDeclaration('color', 'var(--mi-color)', 3);
      expect(res.filter((f) => f.severity === 'important').length).toBe(1);
    });

    it('analyzeDeclaration prop de color con var(--g360-*) -> ok', () => {
      const res = analyzeDeclaration('color', 'var(--g360-text)', 3);
      expect(res).toEqual([]);
    });
  });
});
