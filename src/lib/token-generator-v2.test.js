/**
 * @file token-generator-v2.test.js
 * @description Tests F0a: golden de equivalencia v1, emisores nuevos,
 * hash/precedencia/acento, roles/alias/chart/breakpoints.
 * Usa fs.mkdtemp real (sin mocks de fs). No toca código de producción.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import {
  resolveTokens,
  renderCss,
  renderPython,
  renderGo,
  renderRust,
  renderJson,
  renderPythonUiTheme,
  renderTailwindTheme,
  writeTokens,
  normalizeInputs,
  hashObject,
  TOKEN_ROLES,
  TOKEN_TARGETS,
  PYTHON_UI_THEME,
  loadDesignConfig,
  TOKEN_SCHEMA_VERSION
} from './token-generator.js';
import { checkTokens } from './token-check.js';

const ROOT = path.resolve(__dirname, '..', '..');
const GOLDEN_DIR = path.join(ROOT, 'tests', 'fixtures', 'tokens-v1-golden');
const CONFIG_DIR = path.join(ROOT, 'src', 'assets', 'config');

const TARGETS = ['web', 'tailwind', 'python', 'go', 'rust'];
const GOLDEN_FILE = { web: 'web.css', tailwind: 'tailwind.css', python: 'python.py', go: 'go.go', rust: 'rust.rs' };

let tmpDir;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-v2-'));
});

afterEach(() => {
  fs.removeSync(tmpDir);
});

/** Lee los skills del catálogo. */
function readSkills() {
  return JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, 'g360-skills.json'), 'utf8')).skills;
}

/** Quita la cabecera machine-readable (schema/inputs-hash) de un CSS emitido. */
function stripHeaderCss(content) {
  const lines = content.split('\n');
  // Las primeras 2 líneas son: schema + inputs-hash. Las quitamos si existen.
  let start = 0;
  if (lines[0] && lines[0].includes('schema:')) start++;
  if (lines[start] && lines[start].includes('inputs-hash:')) start++;
  return lines.slice(start).join('\n');
}

/** Extrae pares rol->valor oscuro de un CSS generado (líneas --g360-rol: valor;). */
function extractCssRoles(content) {
  const roles = {};
  const clean = stripHeaderCss(content);
  for (const line of clean.split('\n')) {
    const m = line.match(/--g360-([a-z0-9-]+):\s*([^;]+);/);
    if (!m) continue;
    const kebab = m[1];
    const value = m[2].trim();
    const camel = TOKEN_ROLES.find((r) => r.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`) === kebab);
    if (camel) roles[camel] = value;
  }
  return roles;
}

/** Extrae pares rol->valor de un Python generado ("rol": "valor",). */
function extractPythonRoles(content) {
  const roles = {};
  for (const line of content.split('\n')) {
    const m = line.match(/^\s*"([a-zA-Z0-9]+)":\s*(.+),?\s*$/);
    if (!m) continue;
    roles[m[1]] = m[2].trim().replace(/,$/, '');
  }
  return roles;
}

/** Extrae pares rol->valor de un Go generado (clave en map Dark(): "rol": "valor"). */
function extractGoRoles(content) {
  const roles = {};
  for (const line of content.split('\n')) {
    const m = line.match(/\t"([a-zA-Z0-9]+)":\s*(.+),?\s*$/);
    if (!m) continue;
    roles[m[1]] = m[2].trim().replace(/,$/, '');
  }
  return roles;
}

/** Extrae pares rol->valor de un Rust generado (("rol", const), en DARK/LIGHT). */
function extractRustRoles(content) {
  const roles = {};
  for (const line of content.split('\n')) {
    const m = line.match(/\s*\("([a-zA-Z0-9]+)",\s*([a-zA-Z_][a-zA-Z0-9_]*)\)\s*,?\s*$/);
    if (!m) continue;
    roles[m[1]] = m[2]; // guardamos el nombre de la const (valor se resuelve por const)
  }
  return roles;
}

/** Extrae pares rol->valor de un JSON generado. */
function extractJsonRoles(content) {
  const parsed = JSON.parse(content);
  const roles = {};
  for (const mode of ['dark', 'light']) {
    const m = parsed[mode] ?? {};
    for (const [k, v] of Object.entries(m)) roles[`${mode}.${k}`] = v;
  }
  return roles;
}

/** Lee un golden y extrae sus pares rol->valor según el target. */
function loadGoldenRoles(skill, target) {
  const file = path.join(GOLDEN_DIR, skill, GOLDEN_FILE[target]);
  if (!fs.existsSync(file)) return null;
  const content = fs.readFileSync(file, 'utf8');
  switch (target) {
    case 'web': return extractCssRoles(content);
    case 'tailwind': return extractCssRoles(content); // referencias var, rol presente
    case 'python': return extractPythonRoles(content);
    case 'go': return extractGoRoles(content);
    case 'rust': return extractRustRoles(content);
  }
  return null;
}

describe('F0a: golden de equivalencia v1', () => {
  it('lista los skills del catálogo y cuáles tienen golden completo', () => {
    const skills = readSkills();
    expect(skills.length).toBeGreaterThan(0);
    const missing = [];
    for (const skill of skills) {
      for (const target of TARGETS) {
        const roles = loadGoldenRoles(skill.name, target);
        if (roles === null) missing.push(`${skill.name}/${target}`);
      }
    }
    // Solo informativo: si falta, se reporta en la salida del test.
    if (missing.length) console.log(`GOLDEN FALTANTE: ${missing.join(', ')}`);
    expect(missing).toEqual([]);
  });

  it('todas las declaraciones v1 del golden coinciden con el render actual (skills x targets)', () => {
    const skills = readSkills();
    const diferencias = [];
    const sinFixture = [];
    let comparadas = 0;

    for (const skill of skills) {
      for (const target of TARGETS) {
        const golden = loadGoldenRoles(skill.name, target);
        if (golden === null) {
          sinFixture.push(`${skill.name}/${target}`);
          continue;
        }

        let tokens;
        try {
          tokens = resolveTokens({ skill: skill.name });
        } catch (e) {
          diferencias.push(`${skill.name}/${target}: error de resolución: ${e.message}`);
          continue;
        }

        let outputRoles;
        const rendered = (() => {
          switch (target) {
            case 'web': return renderCss(tokens);
            case 'tailwind': return renderCss(tokens); // tailwind usa las mismas custom properties CSS
            case 'python': return renderPython(tokens);
            case 'go': return renderGo(tokens);
            case 'rust': return renderRust(tokens);
          }
        })();
        outputRoles = loadGoldenRoles(skill.name, target); // placeholder
        // Re-extraer desde el output renderizado
        switch (target) {
          case 'web':
          case 'tailwind': outputRoles = extractCssRoles(rendered); break;
          case 'python': outputRoles = extractPythonRoles(rendered); break;
          case 'go': outputRoles = extractGoRoles(rendered); break;
          case 'rust': outputRoles = extractRustRoles(rendered); break;
        }

        for (const [role, goldenValue] of Object.entries(golden)) {
          comparadas++;
          const outValue = outputRoles[role];
          if (outValue === undefined) {
            diferencias.push(`${skill.name}/${target}: rol v1 ausente en output: ${role}`);
          } else if (String(outValue) !== String(goldenValue)) {
            diferencias.push(`${skill.name}/${target}: ${role} golden="${goldenValue}" output="${outValue}"`);
          }
        }
      }
    }

    console.log(`GOLDEN: comparadas=${comparadas} diferencias=${diferencias.length} sinFixture=${sinFixture.length}`);
    if (sinFixture.length) console.log(`SIN FIXTURE: ${sinFixture.join(', ')}`);
    if (diferencias.length) console.log(`DIFERENCIAS:\n${diferencias.join('\n')}`);

    // Assert: no debe haber diferencias en declaraciones v1.
    expect(diferencias).toEqual([]);
  });
});

describe('F0a: emisores nuevos', () => {
  it('json emitido en raíz g360-tokens.json, parseable, con schema/inputs-hash/chart/roles', () => {
    fs.writeFileSync(path.join(tmpDir, 'package.json'), '{}');
    const { tokens } = writeTokens(tmpDir, { skill: 'moderno' });
    const jsonPath = path.join(tmpDir, TOKEN_TARGETS.json);
    expect(fs.existsSync(jsonPath)).toBe(true);
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    expect(parsed.schema).toBe(TOKEN_SCHEMA_VERSION);
    expect(parsed['inputs-hash']).toMatch(/^[a-f0-9]{12}$/);
    expect(parsed.chart.dark.length).toBe(8);
    expect(parsed.chart.light.length).toBe(8);
    for (const role of ['bg', 'surface', 'accent', 'text', 'bpSm']) {
      expect(parsed.dark).toHaveProperty(role);
    }
    // breakpoints como número puro en JSON
    expect(typeof parsed.dark.bpSm).toBe('number');
    expect(parsed.dark.bpSm).toBe(640);
  });

  it('g360_ui_theme.py emitido en stack python: importa g360_tokens, API color/space/radius', () => {
    fs.writeFileSync(path.join(tmpDir, 'package.json'), '{}');
    fs.writeFileSync(path.join(tmpDir, 'pyproject.toml'), '[project]\nname="demo"\n');
    writeTokens(tmpDir, { skill: 'moderno' });
    const uiThemePath = path.join(tmpDir, PYTHON_UI_THEME);
    expect(fs.existsSync(uiThemePath)).toBe(true);
    const content = fs.readFileSync(uiThemePath, 'utf8');
    expect(content).toContain('from .g360_tokens import TOKENS');
    expect(content).toContain('from g360_tokens import TOKENS');
    expect(content).toContain('def color(role, theme=None):');
    expect(content).toContain('def space(role=\'md\'):');
    expect(content).toContain('def radius(role=\'radius\'):');
  });

  it('g360_theme.py NO se crea si no existía', () => {
    fs.writeFileSync(path.join(tmpDir, 'package.json'), '{}');
    fs.writeFileSync(path.join(tmpDir, 'pyproject.toml'), '[project]\nname="demo"\n');
    writeTokens(tmpDir, { skill: 'moderno' });
    const legacyPath = path.join(tmpDir, 'src', 'core', 'g360_theme.py');
    expect(fs.existsSync(legacyPath)).toBe(false);
  });

  it('g360_theme.py queda intacto si existía (contenido + mtime)', () => {
    fs.writeFileSync(path.join(tmpDir, 'package.json'), '{}');
    fs.writeFileSync(path.join(tmpDir, 'pyproject.toml'), '[project]\nname="demo"\n');
    const legacyDir = path.join(tmpDir, 'src', 'core');
    fs.mkdirSync(legacyDir, { recursive: true });
    const legacyPath = path.join(legacyDir, 'g360_theme.py');
    const contenidoOriginal = 'class G360Theme:\n    pass\n';
    fs.writeFileSync(legacyPath, contenidoOriginal, 'utf8');
    const mtimeBefore = fs.statSync(legacyPath).mtimeMs;

    writeTokens(tmpDir, { skill: 'moderno' });

    const contenidoDespues = fs.readFileSync(legacyPath, 'utf8');
    const mtimeDespues = fs.statSync(legacyPath).mtimeMs;
    expect(contenidoDespues).toBe(contenidoOriginal);
    expect(mtimeDespues).toBe(mtimeBefore);
  });
});

describe('F0a: hash / precedencia / acento', () => {
  it('normalizeInputs con keys reordenadas produce el mismo hash', () => {
    const a = { schema: '2.0', skill: { name: 'moderno', theme: 'dark' }, overrides: { bg: '#000' } };
    const b = { overrides: { bg: '#000' }, skill: { theme: 'dark', name: 'moderno' }, schema: '2.0' };
    expect(normalizeInputs(a)).toBe(normalizeInputs(b));
    expect(hashObject(a)).toBe(hashObject(b));
  });

  it('cambio en token-defaults produce hash distinto (inyectando config)', () => {
    const config = loadDesignConfig();
    const base = normalizeInputs({
      schema: '2.0',
      skill: { name: 'moderno', theme: 'dark' },
      accentFamily: 'emerald',
      overrides: {},
      semantics: { dark: {}, light: {} },
      charts: { dark: ['#000'], light: ['#fff'] },
      tokenDefaults: { version: '1.0.0', hash: hashObject(config.tokenDefaults) }
    });
    const modificado = JSON.parse(JSON.stringify(config.tokenDefaults));
    modificado.dark = { ...modificado.dark, bg: '#111111' };
    const cambiado = normalizeInputs({
      schema: '2.0',
      skill: { name: 'moderno', theme: 'dark' },
      accentFamily: 'emerald',
      overrides: {},
      semantics: { dark: {}, light: {} },
      charts: { dark: ['#000'], light: ['#fff'] },
      tokenDefaults: { version: '1.0.0', hash: hashObject(modificado) }
    });
    expect(cambiado).not.toBe(base);
  });

  it('cabecera presente en archivos emitidos con schema 2.0 e inputs-hash', () => {
    fs.writeFileSync(path.join(tmpDir, 'package.json'), '{}');
    const css = renderCss(resolveTokens({ skill: 'moderno' }));
    expect(css).toContain(`schema: ${TOKEN_SCHEMA_VERSION}`);
    expect(css).toMatch(/inputs-hash: [a-f0-9]{12}/);
  });

  // W6: bases de accent-families.json entra en los inputs-hash.
  it('W6: cambio en bases produce inputs-hash distinto', () => {
    const config = loadDesignConfig();
    const base = normalizeInputs({
      schema: TOKEN_SCHEMA_VERSION,
      skill: { name: 'moderno', theme: 'dark' },
      accentFamily: 'emerald',
      bases: config.bases,
      overrides: {},
      semantics: { dark: {}, light: {} },
      charts: { dark: ['#000'], light: ['#fff'] },
      tokenDefaults: { version: '1.0.0', hash: hashObject(config.tokenDefaults) }
    });
    const modificado = JSON.parse(JSON.stringify(config.bases));
    modificado.dark = { ...modificado.dark, bg: '#111111' };
    const cambiado = normalizeInputs({
      schema: TOKEN_SCHEMA_VERSION,
      skill: { name: 'moderno', theme: 'dark' },
      accentFamily: 'emerald',
      bases: modificado,
      overrides: {},
      semantics: { dark: {}, light: {} },
      charts: { dark: ['#000'], light: ['#fff'] },
      tokenDefaults: { version: '1.0.0', hash: hashObject(config.tokenDefaults) }
    });
    expect(cambiado).not.toBe(base);
  });

  // C3: cabecera schema + inputs-hash en Python, Go, Rust y Tailwind (comentario valido del target).
  it('C3: cabecera schema 2.0 + inputs-hash en Python/Go/Rust/Tailwind', () => {
    const tokens = resolveTokens({ skill: 'moderno' });
    const python = renderPython(tokens);
    const go = renderGo(tokens);
    const rust = renderRust(tokens);
    const tailwind = renderTailwindTheme(tokens);

    expect(python).toMatch(/^""" schema: 2\.0\n  inputs-hash: [a-f0-9]{12} """\n/m);
    expect(go).toMatch(/\/\/ schema: 2\.0\n\/\/ inputs-hash: [a-f0-9]{12}\n/);
    expect(rust).toMatch(/\/\/! schema: 2\.0\n\/\/! inputs-hash: [a-f0-9]{12}\n/);
    expect(tailwind).toMatch(/\/\* schema: 2\.0\n \* inputs-hash: [a-f0-9]{12} \*\/\n/);
  });

  it('excepción de acento: colors.accent del skill/proyecto se ignora, accent sale de la familia', () => {
    const tokens = resolveTokens({ skill: 'moderno', colors: { accent: '#ff0000' } });
    expect(tokens.dark.accent).toBe('#00d084'); // familia emerald, no el override #ff0000
  });

  it('override de proyecto para bg/surface/text sí aplica', () => {
    const tokens = resolveTokens({ skill: 'moderno', colors: { bg: '#111111', surface: '#222222', text: '#ffffff' } });
    expect(tokens.dark.bg).toBe('#111111');
    expect(tokens.dark.surface).toBe('#222222');
    expect(tokens.dark.text).toBe('#ffffff');
    // acento sigue de la familia
    expect(tokens.dark.accent).toBe('#00d084');
  });

  it('--check coincide tras writeTokens (async)', async () => {
    fs.writeFileSync(path.join(tmpDir, 'package.json'), '{}');
    fs.writeFileSync(
      path.join(tmpDir, 'skill.json'),
      JSON.stringify({ skill: 'moderno', accentFamily: 'emerald' })
    );
    writeTokens(tmpDir, { skill: 'moderno' });
    const result = await checkTokens(tmpDir, { skill: 'moderno' });
    expect(result.ok).toBe(true);
    expect(result.drift).toEqual([]);
    expect(result.errors).toEqual([]);
  });
});

describe('F0a: roles / alias / chart / breakpoints', () => {
  const tokens = resolveTokens({ skill: 'moderno' });
  const css = renderCss(tokens);
  const python = renderPython(tokens);
  const go = renderGo(tokens);
  const rust = renderRust(tokens);
  const jsonParsed = JSON.parse(renderJson(tokens));

  it('los roles v2 aparecen en CSS/Py/Go/Rust/JSON', () => {
    const rolesV2 = ['accentActive', 'focus', 'surfaceInset', 'divider'];
    for (const role of rolesV2) {
      const kebab = role.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);
      expect(css, `css ${role}`).toContain(`--g360-${kebab}:`);
      expect(python, `python ${role}`).toContain(`"${role}"`);
      const pascal = role.charAt(0).toUpperCase() + role.slice(1);
      expect(go, `go ${role}`).toMatch(new RegExp(`\\b${pascal}\\b`));
      const snake = role.replace(/[A-Z]/g, (l) => `_${l.toUpperCase()}`);
      expect(rust, `rust ${role}`).toMatch(new RegExp(`\\b${snake}\\b`));
      expect(jsonParsed.dark).toHaveProperty(role);
    }
  });

  it('alias v1 con valor dark fijo: muted y rounded iguales a lo esperado', () => {
    expect(css).toContain('--g360-muted: #94a3b8;');
    expect(css).toContain('--g360-rounded: 16px;');
  });

  it('--g360-chart-1..8 presentes en CSS', () => {
    for (let i = 1; i <= 8; i++) {
      expect(css).toContain(`--g360-chart-${i}:`);
    }
  });

  it('breakpoints: CSS string 640px, Py/Go/Rust/JSON number 640', () => {
    expect(css).toContain('--g360-bp-sm: 640px;');
    expect(python).toContain('"bpSm": 640');
    expect(go).toContain('BpSm = 640');
    expect(rust).toContain('pub const bp_Sm: u32 = 640');
    expect(jsonParsed.dark.bpSm).toBe(640);
    expect(typeof jsonParsed.dark.bpSm).toBe('number');
  });
});

