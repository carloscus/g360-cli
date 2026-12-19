/**
 * @file flet-kit.test.js
 * @description Tests estaticos del kit Flet G360 (sin flet instalado):
 *   - kit.json declara stacks.flet con 8 componentes y campos requeridos
 *   - archivos del kit existen (g360_ui_state.py, g360_flet_kit.py, README.md)
 *   - g360_ui_state.py es parseable (ast.parse) y read_ui_state funciona:
 *     defaults y combinaciones de G360_UI_STATE/THEME/VIEWPORT
 *   - g360_flet_kit.py no tiene colores literales hex/rgb y referencia
 *     core.g360_ui_theme
 *   - README existe y documenta contrato
 */

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'fs-extra';
import path from 'path';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const KIT_DIR = path.join(ROOT, 'src', 'assets', 'kit');
const FLET_DIR = path.join(KIT_DIR, 'flet');

function kitFile(rel) { return path.join(FLET_DIR, rel); }

const PYTHON = process.env.PYTHON || 'python';

function runPython(code) {
  return execFileSync(PYTHON, ['-c', code], {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  }).trim();
}

function astParse(file) {
  const code = `import ast\nast.parse(open(r'''${file}''', encoding='utf-8').read())\nprint('OK')\n`;
  return runPython(code);
}

describe('kit.json: stacks.flet', () => {
  it('declara stacks.flet con 8 componentes, entry y stateHelper', () => {
    const kit = fs.readJsonSync(path.join(KIT_DIR, 'kit.json'));
    expect(kit.kitVersion).toBe('1.0.0');
    expect(kit.tokenSchema).toBe('2.0');
    expect(kit.stack).toBe('web'); // compat: stack web sigue presente
    expect(kit.stacks).toBeDefined();
    expect(kit.stacks.web).toBeDefined();
    expect(kit.stacks.flet).toBeDefined();
    expect(kit.stacks.flet.adapter).toBe('flet');
    expect(kit.stacks.flet.components).toBe(8);
    expect(kit.stacks.flet.entry).toBe('g360_flet_kit.py');
    expect(kit.stacks.flet.stateHelper).toBe('g360_ui_state.py');
    expect(kit.stacks.flet.themeImport).toContain('g360_ui_theme');
    expect(kit.components.length).toBe(8);
  });
});

describe('archivos del kit Flet existen', () => {
  const FILES = ['g360_ui_state.py', 'g360_flet_kit.py', 'README.md'];
  for (const f of FILES) {
    it(`${f} existe`, () => {
      expect(fs.existsSync(kitFile(f))).toBe(true);
    });
  }
});

describe('g360_ui_state.py parseable (ast)', () => {
  it('se puede parsear con ast.parse (python disponible)', () => {
    expect(() => astParse(kitFile('g360_ui_state.py'))).not.toThrow();
    const out = astParse(kitFile('g360_ui_state.py'));
    expect(out).toBe('OK');
  });
});

describe('read_ui_state (script python)', () => {
  const VALIDATOR_SCRIPT = `
import sys
sys.path.insert(0, r'''${FLET_DIR.replace('\\', '\\\\')}''')
from g360_ui_state import read_ui_state, is_data, is_loading, is_empty, is_error, is_dark, is_light, is_desktop, is_mobile

def check(cond, msg):
    print(('PASS' if cond else 'FAIL') + ': ' + msg)
    if not cond:
        sys.exit(1)

# defaults sin entorno
s = read_ui_state()
check(s['state'] == 'data', 'default state data')
check(s['theme'] == 'dark', 'default theme dark')
check(s['viewport'] == 'desktop', 'default viewport desktop')
check(s['width'] == 1440, 'default width 1440')
check(s['height'] == 900, 'default height 900')
check(is_data(s) and not is_loading(s), 'helpers data/loading')
check(is_dark(s) and not is_light(s), 'helpers dark/light')
check(is_desktop(s) and not is_mobile(s), 'helpers desktop/mobile')

# combinaciones de entorno
for env, esp in [
    ({'G360_UI_STATE':'loading','G360_UI_THEME':'light','G360_UI_VIEWPORT':'mobile'},
     {'state':'loading','theme':'light','viewport':'mobile','w':390,'h':844}),
    ({'G360_UI_STATE':'error','G360_UI_THEME':'dark','G360_UI_VIEWPORT':'desktop'},
     {'state':'error','theme':'dark','viewport':'desktop','w':1440,'h':900}),
    ({'G360_UI_STATE':'empty','G360_UI_THEME':'light','G360_UI_VIEWPORT':'desktop'},
     {'state':'empty','theme':'light','viewport':'desktop','w':1440,'h':900}),
    ({'G360_UI_STATE':'invalido','G360_UI_THEME':'invalido','G360_UI_VIEWPORT':'invalido'},
     {'state':'data','theme':'dark','viewport':'desktop','w':1440,'h':900}),
]:
    s = read_ui_state(env=env)
    check(s['state'] == esp['state'], f"state {env.get('G360_UI_STATE')} -> {s['state']}")
    check(s['theme'] == esp['theme'], f"theme {env.get('G360_UI_THEME')} -> {s['theme']}")
    check(s['viewport'] == esp['viewport'], f"viewport {env.get('G360_UI_VIEWPORT')} -> {s['viewport']}")
    check(s['width'] == esp['w'], f"width {s['width']}")
    check(s['height'] == esp['h'], f"height {s['height']}")
    check(is_loading(s) == (esp['state']=='loading'), 'helper is_loading')
    check(is_empty(s) == (esp['state']=='empty'), 'helper is_empty')
    check(is_error(s) == (esp['state']=='error'), 'helper is_error')
    check(is_light(s) == (esp['theme']=='light'), 'helper is_light')
    check(is_mobile(s) == (esp['viewport']=='mobile'), 'helper is_mobile')

print('ALL_READ_UI_STATE_TESTS_PASS')
`;
  it('read_ui_state defaults y combinaciones (via python)', () => {
    const out = runPython(VALIDATOR_SCRIPT);
    expect(out).toContain('ALL_READ_UI_STATE_TESTS_PASS');
  });
});

describe('g360_flet_kit.py: sin colores literales + referencia a g360_ui_theme', () => {
  const content = fs.readFileSync(kitFile('g360_flet_kit.py'), 'utf8');

  it('no contiene literales hex (#RGB/#RRGGBB/#RRGGBBAA)', () => {
    const hexRe = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
    expect(hexRe.test(content)).toBe(false);
  });

  it('no contiene rgb()/rgba()/hsl()/hsla() literales', () => {
    const rgbRe = /(?:rgba?|hsla?)\(\s*[^)]*\)/gi;
    expect(rgbRe.test(content)).toBe(false);
  });

  it('referencia from core.g360_ui_theme import color, space, radius', () => {
    expect(content).toContain("from core.g360_ui_theme import color, space, radius");
  });
});

describe('README del kit Flet', () => {
  it('existe y documenta contrato de uso (import, read_ui_state, G360_UI_READY)', () => {
    const content = fs.readFileSync(kitFile('README.md'), 'utf8');
    const lower = content.toLowerCase();
    expect(lower).toContain('read_ui_state');
    expect(lower).toContain('g360_ui_ready');
    expect(lower).toContain('core.g360_ui_theme');
  });
});
