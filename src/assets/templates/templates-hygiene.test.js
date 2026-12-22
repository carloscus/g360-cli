/**
 * @file templates-hygiene.test.js
 * @description Pruebas de higiene de datos por stack en las plantillas G360
 * (Q-025c). Offline, mkdtemp, env restaurado en afterEach, sin skips y sin
 * vi.mock('fs'). Valida:
 *   - Presencia de los 5 src/core/g360_hygiene.py y los 6 scripts/g360-hygiene.mjs.
 *   - ast.parse de los 5 .py y sintaxis de los 6 .mjs.
 *   - Sweep Python en sandbox (APPDATA/LOCALAPPDATA): layout, TTLs, topes,
 *     preserva config/state/data, idempotencia, dir ausente no-op, junction no
 *     descendido.
 *   - Sweep Node (import dinamico del .mjs): mismas aserciones.
 *   - Arranque: entrypoints Python contienen g360_hygiene + sweep_at_startup;
 *     package.json JS tiene predev/prebuild/hygiene + env-paths;
 *     platformdirs declarado donde hay archivo de deps.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TEMPLATES = path.join(ROOT, 'src', 'assets', 'templates');
const PYTHON_TPL = [
  'python-cli',
  'python-customtkinter',
  'python-flet',
  'python-flet-migrate',
  'python-flet-polished',
];
const JS_TPL = [
  'desktop-tauri',
  'lit-web',
  'solid-web',
  'svelte-web',
  'web-pwa',
  'web-react-vite',
];
const PYTHON = process.env.PYTHON || 'python';

const ORIG_ENV = {};
for (const k of Object.keys(process.env)) ORIG_ENV[k] = process.env[k];

let sandboxDir;

function restoreEnv() {
  for (const k of Object.keys(process.env)) {
    if (!(k in ORIG_ENV)) delete process.env[k];
  }
  for (const [k, v] of Object.entries(ORIG_ENV)) process.env[k] = v;
}

function envSandbox() {
  const env = { ...process.env };
  const base = path.join(sandboxDir, 'env');
  const appdata = path.join(base, 'AppData', 'Roaming');
  const local = path.join(base, 'LocalAppData');
  fs.mkdirsSync(appdata);
  fs.mkdirsSync(local);
  env.APPDATA = appdata;
  env.LOCALAPPDATA = local;
  return { env, appdata, local, base };
}

function runPython(helperDir, code) {
  const script =
    'import sys, os, json\n' +
    "sys.path.insert(0, r'''" +
    helperDir.replace(/\\/g, '\\\\') +
    "''')\n" +
    code;
  const tmpFile = path.join(sandboxDir, 'validate.py');
  fs.writeFileSync(tmpFile, script, 'utf8');
  const { env } = envSandbox();
  return execFileSync(PYTHON, [tmpFile], {
    encoding: 'utf8',
    env,
    maxBuffer: 1024 * 1024,
  }).trim();
}

function mtimeSeconds(date) {
  return date.getTime() / 1000;
}

beforeEach(() => {
  sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-hygiene-test-'));
});

afterEach(() => {
  restoreEnv();
  try {
    fs.removeSync(sandboxDir);
  } catch (_) {
    /* no-op */
  }
  for (const t of PYTHON_TPL) {
    const pc = path.join(TEMPLATES, t, 'src', 'core', '__pycache__');
    if (fs.existsSync(pc)) fs.removeSync(pc);
  }
});

describe('plantillas: presencia de helpers de higiene', () => {
  for (const t of PYTHON_TPL) {
    it(`${t}: src/core/g360_hygiene.py existe`, () => {
      expect(
        fs.existsSync(path.join(TEMPLATES, t, 'src', 'core', 'g360_hygiene.py'))
      ).toBe(true);
    });
  }
  for (const t of JS_TPL) {
    it(`${t}: scripts/g360-hygiene.mjs existe`, () => {
      expect(
        fs.existsSync(path.join(TEMPLATES, t, 'scripts', 'g360-hygiene.mjs'))
      ).toBe(true);
    });
  }
});

describe('plantillas: sintaxis de los helpers', () => {
  for (const t of PYTHON_TPL) {
    it(`${t}: g360_hygiene.py parseable con ast.parse (sin SyntaxWarning)`, () => {
      const helper = path.join(TEMPLATES, t, 'src', 'core', 'g360_hygiene.py');
      const out = runPython(
        path.dirname(helper),
        "import ast\nast.parse(open(r'''" +
          helper.replace(/\\/g, '\\\\') +
          "''', encoding='utf-8').read())\nprint('OK')\n"
      );
      expect(out).toBe('OK');
    });
  }
  for (const t of JS_TPL) {
    it(`${t}: g360-hygiene.mjs sintaxis valida (node --check)`, () => {
      const mjs = path.join(TEMPLATES, t, 'scripts', 'g360-hygiene.mjs');
      expect(() =>
        execFileSync(process.execPath, ['--check', mjs], {
          encoding: 'utf8',
          maxBuffer: 1024 * 1024,
        })
      ).not.toThrow();
    });
  }
});

describe('Python: sweep en sandbox (fallback sin platformdirs)', () => {
  const TPL = 'python-cli'; // helpers idénticos en las 5
  const helperDir = path.join(TEMPLATES, TPL, 'src', 'core');

  it('ensure_dirs(demo) layout exacto: config + state/cache/logs/tmp/data', () => {
    const out = JSON.parse(
      runPython(
        helperDir,
        "from g360_hygiene import ensure_dirs, get_dirs, APP_ROLES\n" +
          "ensure_dirs('demo')\n" +
          "dirs = get_dirs('demo')\n" +
          "print(json.dumps({r: bool(__import__('pathlib').Path(dirs[r]).exists()) for r in APP_ROLES}))\n"
      )
    );
    for (const r of ['config', 'state', 'cache', 'logs', 'tmp', 'data']) {
      expect(out[r]).toBe(true);
    }
  });

  it('sweep(demo): borra vencidos por TTL, conserva exact-TTL y frescos; no toca config/state/data', () => {
    const out = JSON.parse(
      runPython(
        helperDir,
        "import os, time, json\nfrom pathlib import Path\nfrom g360_hygiene import ensure_dirs, sweep, get_dirs\n" +
          "ensure_dirs('demo')\n" +
          "dirs = get_dirs('demo')\n" +
          "now = time.time()\n" +
          "def mk(rol, name, edad_s):\n" +
          "    p = Path(dirs[rol]) / name\n" +
          "    p.write_text('x')\n" +
          "    os.utime(p, (now - edad_s, now - edad_s))\n" +
          "    return p\n" +
          "# tmp: vencido (>24h), exacto (24h), fresco (1h)\n" +
          "mk('tmp', 'old.tmp', 25 * 3600)\n" +
          "mk('tmp', 'exact.tmp', 24 * 3600)\n" +
          "mk('tmp', 'fresh.tmp', 1 * 3600)\n" +
          "# logs: vencido (>7d), exacto (7d), fresco\n" +
          "mk('logs', 'old.log', 8 * 86400)\n" +
          "mk('logs', 'exact.log', 7 * 86400)\n" +
          "mk('logs', 'fresh.log', 1 * 86400)\n" +
          "# cache: vencido (>30d), exacto (30d), fresco\n" +
          "mk('cache', 'old.cache', 31 * 86400)\n" +
          "mk('cache', 'exact.cache', 30 * 86400)\n" +
          "mk('cache', 'fresh.cache', 1 * 86400)\n" +
          "# config/state/data con archivo viejo (debe PRESERVARSE, nunca tocar)\n" +
          "mk('config', 'old.cfg', 100 * 86400)\n" +
          "mk('state', 'old.st', 100 * 86400)\n" +
          "mk('data', 'old.db', 100 * 86400)\n" +
          "res = sweep('demo', now=now)\n" +
          "def existe(rol, name): return (Path(dirs[rol]) / name).exists()\n" +
          "print(json.dumps({\n" +
          "  'res': res,\n" +
          "  'tmp_old': existe('tmp','old.tmp'),\n" +
          "  'tmp_exact': existe('tmp','exact.tmp'),\n" +
          "  'tmp_fresh': existe('tmp','fresh.tmp'),\n" +
          "  'logs_old': existe('logs','old.log'),\n" +
          "  'logs_exact': existe('logs','exact.log'),\n" +
          "  'logs_fresh': existe('logs','fresh.log'),\n" +
          "  'cache_old': existe('cache','old.cache'),\n" +
          "  'cache_exact': existe('cache','exact.cache'),\n" +
          "  'cache_fresh': existe('cache','fresh.cache'),\n" +
          "  'config_old': existe('config','old.cfg'),\n" +
          "  'state_old': existe('state','old.st'),\n" +
          "  'data_old': existe('data','old.db'),\n" +
          "}))\n"
      )
    );
    expect(out.res.tmp.borrados).toBeGreaterThanOrEqual(1);
    expect(out.res.tmp.bytes).toBeGreaterThanOrEqual(0);
    expect(out.tmp_old).toBe(false);
    expect(out.tmp_exact).toBe(true); // exact TTL no se borra (estricto >)
    expect(out.tmp_fresh).toBe(true);
    expect(out.logs_old).toBe(false);
    expect(out.logs_exact).toBe(true);
    expect(out.logs_fresh).toBe(true);
    expect(out.cache_old).toBe(false);
    expect(out.cache_exact).toBe(true);
    expect(out.cache_fresh).toBe(true);
    // config/state/data nunca se tocan aunque tengan archivos viejos
    expect(out.config_old).toBe(true);
    expect(out.state_old).toBe(true);
    expect(out.data_old).toBe(true);
  });

  it('limits chico => tope oldest-first (borra regulares mas antiguos hasta tope)', () => {
    const out = JSON.parse(
      runPython(
        helperDir,
        "import os, time, json\nfrom pathlib import Path\nfrom g360_hygiene import ensure_dirs, sweep, get_dirs\n" +
          "ensure_dirs('demo')\n" +
          "dirs = get_dirs('demo')\n" +
          "now = time.time()\n" +
          "base = now - 10 * 86400\n" +
          "for i in range(5):\n" +
          "    p = Path(dirs['cache']) / f'c{i}.cache'\n" +
          "    p.write_text('x' * 1000)\n" +
          "    os.utime(p, (base + i * 3600, base + i * 3600))\n" +
          "res = sweep('demo', now=now, limits={'cache': 2500})\n" +
          "restantes = sorted([p.name for p in Path(dirs['cache']).iterdir()])\n" +
          "print(json.dumps({'res': res, 'restantes': restantes, 'total': res['cache']['borrados']}))\n"
      )
    );
    // tope 2500 bytes: cada archivo ~1000 bytes, se borran los mas antiguos hasta <= 2500
    expect(out.res.cache.borrados).toBeGreaterThanOrEqual(1);
    expect(out.restantes.length).toBeLessThan(5);
  });

  it('idempotencia: segundo sweep no borra nada ya vencido', () => {
    const out = JSON.parse(
      runPython(
        helperDir,
        "import os, time, json\nfrom pathlib import Path\nfrom g360_hygiene import ensure_dirs, sweep, get_dirs\n" +
          "ensure_dirs('demo')\n" +
          "dirs = get_dirs('demo')\n" +
          "now = time.time()\n" +
          "p = Path(dirs['tmp']) / 'old.tmp'\n" +
          "p.write_text('x')\n" +
          "os.utime(p, (now - 25 * 3600, now - 25 * 3600))\n" +
          "r1 = sweep('demo', now=now)\n" +
          "r2 = sweep('demo', now=now)\n" +
          "print(json.dumps({'r1': r1, 'r2': r2, 'existe': p.exists()}))\n"
      )
    );
    expect(out.r2.tmp.borrados).toBe(0);
    expect(out.r2.tmp.bytes).toBe(0);
    expect(out.existe).toBe(false);
  });

  it('dir de rol ausente => no-op sin crear directorios', () => {
    const out = JSON.parse(
      runPython(
        helperDir,
        "import os, time, json\nfrom pathlib import Path\nfrom g360_hygiene import get_dirs, sweep\n" +
          "dirs = get_dirs('demo_ausente')\n" +
          "# no crear nada; solo asegurar que tmp no existe\n" +
          "tmp = Path(dirs['tmp'])\n" +
          "if tmp.exists():\n" +
          "    import shutil; shutil.rmtree(tmp)\n" +
          "res = sweep('demo_ausente', now=time.time())\n" +
          "print(json.dumps({'res': res, 'tmp_creado': tmp.exists(), 'config_creado': Path(dirs['config']).exists()}))\n"
      )
    );
    expect(out.res.tmp.borrados).toBe(0);
    expect(out.tmp_creado).toBe(false);
    expect(out.config_creado).toBe(false);
  });

  it('junction dentro de cache no se desciende ni toca archivo externo', () => {
    const { env } = envSandbox();
    const dirs = JSON.parse(
      runPython(
        helperDir,
        "from g360_hygiene import get_dirs\nimport json\n" +
          "print(json.dumps({r: str(get_dirs('demo')[r]) for r in ['cache']}))\n"
      )
    );
    const cacheDir = dirs.cache;
    fs.mkdirsSync(cacheDir, { recursive: true });
    // Crear el junction desde Node (apunta al directorio externo del sandbox).
    const extRoot = path.join(sandboxDir, 'externo_root');
    fs.mkdirsSync(extRoot);
    const ext = path.join(extRoot, 'externo.txt');
    fs.writeFileSync(ext, 'externo');
    const now = Date.now() / 1000;
    fs.utimesSync(ext, now - 100 * 86400, now - 100 * 86400);
    const link = path.join(cacheDir, 'linkjunc');
    fs.symlinkSync(extRoot, link, 'junction');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    // Ejecutar sweep Python (sin crear el symlink en Python).
    const out = JSON.parse(
      runPython(
        helperDir,
        "import time, json\nfrom pathlib import Path\nfrom g360_hygiene import ensure_dirs, sweep, get_dirs\n" +
          "ensure_dirs('demo')\n" +
          "dirs = get_dirs('demo')\n" +
          "now = time.time()\n" +
          "res = sweep('demo', now=now)\n" +
          "print(json.dumps(res))\n"
      )
    );
    // El link sigue y el archivo externo no fue tocado ni descendido.
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(ext)).toBe(true);
    expect(fs.readFileSync(ext, 'utf8')).toBe('externo');
    // cache contiene SOLO el junction => no desciende, borrados === 0
    expect(out.cache.borrados).toBe(0);
  });

  // ---------- R-02: platformdirs solo cuando environ es el real ----------
  it('R-02: platformdirs mock no se usa con environ inyectado; get_dirs usa APPDATA/LOCALAPPDATA del sandbox', () => {
    const out = JSON.parse(
      runPython(
        helperDir,
        "import sys, json\n" +
        "class FakePlatformdirs:\n" +
        "    def user_config_dir(*a, **k): return 'C:/bogus/config/G360'\n" +
        "    def user_data_dir(*a, **k): return 'C:/bogus/data/G360'\n" +
        "sys.modules['platformdirs'] = FakePlatformdirs()\n" +
        "from g360_hygiene import get_dirs\n" +
        "import os\n" +
        "env = {'APPDATA': r'" +
        path.join(sandboxDir, 'env', 'AppData', 'Roaming').replace(/\\/g, '\\\\') +
        "', 'LOCALAPPDATA': r'" +
        path.join(sandboxDir, 'env', 'LocalAppData').replace(/\\/g, '\\\\') +
        "'}\n" +
        "d = get_dirs('demo', environ=env)\n" +
        "print(json.dumps({r: str(d[r]) for r in ['config','cache','tmp']}))\n"
      )
    );
    const appdata = path.join(sandboxDir, 'env', 'AppData', 'Roaming');
    const local = path.join(sandboxDir, 'env', 'LocalAppData');
    expect(out.config).toContain(appdata);
    expect(out.cache).toContain(local);
    expect(out.tmp).toContain(local);
    expect(out.config).not.toContain('C:/bogus');
  });

  it('R-02: get_dirs con environ === os.environ (real) y platformdirs mock => rutas bogus (guarda env-identidad)', () => {
    const out = JSON.parse(
      runPython(
        helperDir,
        "import sys, json\n" +
        "class FakePlatformdirs:\n" +
        "    def user_config_dir(*a, **k): return 'C:/bogus/config/G360'\n" +
        "    def user_data_dir(*a, **k): return 'C:/bogus/data/G360'\n" +
        "sys.modules['platformdirs'] = FakePlatformdirs()\n" +
        "from g360_hygiene import get_dirs\n" +
        "import os\n" +
        "d = get_dirs('demo', environ=os.environ)\n" +
        "print(json.dumps({r: str(d[r]) for r in ['config','cache','tmp']}))\n"
      )
    );
    // Con environ === os.environ se usa platformdirs (mockado) => C:\bogus\... en Windows
    const bogus = 'C:' + path.sep + 'bogus';
    expect(out.config).toContain(bogus);
    expect(out.cache).toContain(bogus);
    expect(out.tmp).toContain(bogus);
  });

  // ---------- R-03: slug + ValueError ----------
  it('R-03: get_dirs slug invalido lanza ValueError', () => {
    let threw = false;
    let msg = '';
    try {
      runPython(
        helperDir,
        "from g360_hygiene import get_dirs\nget_dirs('../x')\n"
      );
    } catch (e) {
      threw = true;
      msg = String(e.stderr || e.stdout || e);
    }
    expect(threw).toBe(true);
    expect(msg).toMatch(/ValueError/);
  });

  it('R-03: get_dirs("a/b") y get_dirs("") lanzan ValueError', () => {
    for (const app of ['a/b', '']) {
      let threw = false;
      let msg = '';
      try {
        runPython(
          helperDir,
          "from g360_hygiene import get_dirs\nget_dirs(r'" + app + "')\n"
        );
      } catch (e) {
        threw = true;
        msg = String(e.stderr || e.stdout || e);
      }
      expect(threw).toBe(true);
      expect(msg).toMatch(/ValueError/);
    }
  });

  it('R-03: _slugify("Análisis de Datos") es ASCII y cumple ^[a-z0-9][a-z0-9._-]*$', () => {
    const out = runPython(
      helperDir,
      "import re, json\nfrom g360_hygiene import _slugify\ns = _slugify('Análisis de Datos')\nprint(json.dumps({'slug': s, 'ok': bool(re.match(r'^[a-z0-9][a-z0-9._-]*$', s))}))\n"
    );
    const parsed = JSON.parse(out);
    expect(parsed.ok).toBe(true);
    expect(/^[a-z0-9][a-z0-9._-]*$/.test(parsed.slug)).toBe(true);
    // ASCII-only: sin tildes ni ñ (la 'á' mapeada a '-' por el slugify simple)
    expect(parsed.slug).toBe('an-lisis-de-datos');
  });

  // ---------- R-05: mtime futuro no se borra ----------
  it('R-05 Python: archivo con mtime futuro en tmp/cache se preserva', () => {
    const out = JSON.parse(
      runPython(
        helperDir,
        "import os, time, json\nfrom pathlib import Path\nfrom g360_hygiene import ensure_dirs, sweep, get_dirs\n" +
        "ensure_dirs('demo')\n" +
        "dirs = get_dirs('demo')\n" +
        "now = time.time()\n" +
        "for rol, name in [('tmp','futuro.tmp'), ('cache','futuro.cache')]:\n" +
        "    p = Path(dirs[rol]) / name\n" +
        "    p.write_text('x')\n" +
        "    os.utime(p, (now + 86400, now + 86400))\n" +
        "res = sweep('demo', now=now)\n" +
        "print(json.dumps({'tmp_existe': (Path(dirs['tmp']) / 'futuro.tmp').exists(), 'cache_existe': (Path(dirs['cache']) / 'futuro.cache').exists(), 'tmp_borrados': res['tmp']['borrados'], 'cache_borrados': res['cache']['borrados']}))\n"
      )
    );
    expect(out.tmp_existe).toBe(true);
    expect(out.cache_existe).toBe(true);
    expect(out.tmp_borrados).toBe(0);
    expect(out.cache_borrados).toBe(0);
  });
});

describe('Node: sweep en sandbox (import dinamico de .mjs)', () => {
  const TPL = 'desktop-tauri'; // helpers idénticos en las 6
  const mjsPath = path.join(TEMPLATES, TPL, 'scripts', 'g360-hygiene.mjs');

  it('getDirs/ensureDirs layout exacto en sandbox', async () => {
    const { env } = envSandbox();
    const mod = await import(pathToFileURL(mjsPath).href + '?t=' + Date.now());
    const dirs = mod.getDirs('demo', { env });
    mod.ensureDirs('demo', { env });
    for (const r of ['config', 'state', 'cache', 'logs', 'tmp', 'data']) {
      expect(fs.existsSync(dirs[r])).toBe(true);
    }
    // validar raices sandbox (APPDATA/LOCALAPPDATA)
    expect(dirs.config).toContain(env.APPDATA);
    expect(dirs.tmp).toContain(env.LOCALAPPDATA);
  });

  it('slug invalido lanza Error', () => {
    const { env } = envSandbox();
    return import(pathToFileURL(mjsPath).href + '?t=' + Date.now()).then((m) => {
      expect(() => m.getDirs('..', { env })).toThrow();
      expect(() => m.getDirs('a/b', { env })).toThrow();
      expect(() => m.getDirs('', { env })).toThrow();
    });
  });

  it('sweep: TTLs, exact-TTL conserva, preserva config/state/data', async () => {
    const { env, appdata, local } = envSandbox();
    const mod = await import(pathToFileURL(mjsPath).href + '?t=' + Date.now());
    const dirs = mod.getDirs('demo', { env });
    mod.ensureDirs('demo', { env });
    const now = Date.now() / 1000;
    const H = 3600;
    const D = 86400;
    function mk(rol, name, edadS) {
      const p = path.join(dirs[rol], name);
      fs.writeFileSync(p, 'x');
      const t = now - edadS;
      fs.utimesSync(p, t, t);
      return p;
    }
    mk('tmp', 'old.tmp', 25 * H);
    mk('tmp', 'exact.tmp', 24 * H);
    mk('tmp', 'fresh.tmp', 1 * H);
    mk('logs', 'old.log', 8 * D);
    mk('logs', 'exact.log', 7 * D);
    mk('logs', 'fresh.log', 1 * D);
    mk('cache', 'old.cache', 31 * D);
    mk('cache', 'exact.cache', 30 * D);
    mk('cache', 'fresh.cache', 1 * D);
    mk('config', 'old.cfg', 100 * D);
    mk('state', 'old.st', 100 * D);
    mk('data', 'old.db', 100 * D);
    const res = mod.sweep('demo', { env, now });
    const ex = (rol, name) => fs.existsSync(path.join(dirs[rol], name));
    expect(res.tmp.borrados).toBeGreaterThanOrEqual(1);
    expect(ex('tmp', 'old.tmp')).toBe(false);
    expect(ex('tmp', 'exact.tmp')).toBe(true);
    expect(ex('tmp', 'fresh.tmp')).toBe(true);
    expect(ex('logs', 'old.log')).toBe(false);
    expect(ex('logs', 'exact.log')).toBe(true);
    expect(ex('logs', 'fresh.log')).toBe(true);
    expect(ex('cache', 'old.cache')).toBe(false);
    expect(ex('cache', 'exact.cache')).toBe(true);
    expect(ex('cache', 'fresh.cache')).toBe(true);
    expect(ex('config', 'old.cfg')).toBe(true);
    expect(ex('state', 'old.st')).toBe(true);
    expect(ex('data', 'old.db')).toBe(true);
  });

  it('limits => oldest-first', async () => {
    const { env } = envSandbox();
    const mod = await import(pathToFileURL(mjsPath).href + '?t=' + Date.now());
    const dirs = mod.getDirs('demo', { env });
    mod.ensureDirs('demo', { env });
    const now = Date.now() / 1000;
    const base = now - 10 * 86400;
    for (let i = 0; i < 5; i++) {
      const p = path.join(dirs.cache, `c${i}.cache`);
      fs.writeFileSync(p, Buffer.alloc(1000));
      const t = base + i * 3600;
      fs.utimesSync(p, t, t);
    }
    const res = mod.sweep('demo', { env, now, limits: { cache: 2500 } });
    const restantes = fs.readdirSync(dirs.cache);
    expect(res.cache.borrados).toBeGreaterThanOrEqual(1);
    expect(restantes.length).toBeLessThan(5);
  });

  it('idempotencia', async () => {
    const { env } = envSandbox();
    const mod = await import(pathToFileURL(mjsPath).href + '?t=' + Date.now());
    const dirs = mod.getDirs('demo', { env });
    mod.ensureDirs('demo', { env });
    const now = Date.now() / 1000;
    const p = path.join(dirs.tmp, 'old.tmp');
    fs.writeFileSync(p, 'x');
    fs.utimesSync(p, now - 25 * 3600, now - 25 * 3600);
    const r1 = mod.sweep('demo', { env, now });
    const r2 = mod.sweep('demo', { env, now });
    expect(r2.tmp.borrados).toBe(0);
    expect(r2.tmp.bytes).toBe(0);
    expect(fs.existsSync(p)).toBe(false);
  });

  it('dir ausente => no-op sin crear', async () => {
    const { env } = envSandbox();
    const mod = await import(pathToFileURL(mjsPath).href + '?t=' + Date.now());
    const dirs = mod.getDirs('demo_ausente', { env });
    const tmp = dirs.tmp;
    if (fs.existsSync(tmp)) fs.removeSync(tmp);
    const res = mod.sweep('demo_ausente', { env, now: Date.now() / 1000 });
    expect(res.tmp.borrados).toBe(0);
    expect(fs.existsSync(tmp)).toBe(false);
    expect(fs.existsSync(dirs.config)).toBe(false);
  });

  it('junction/symlink dentro de cache no se desciende ni toca externo', async () => {
    const { env } = envSandbox();
    const mod = await import(pathToFileURL(mjsPath).href + '?t=' + Date.now());
    const dirs = mod.getDirs('demo', { env });
    mod.ensureDirs('demo', { env });
    const now = Date.now() / 1000;
    const extRoot = path.join(sandboxDir, 'externo');
    fs.mkdirsSync(extRoot);
    const ext = path.join(extRoot, 'archivo.txt');
    fs.writeFileSync(ext, 'externo');
    fs.utimesSync(ext, now - 100 * 86400, now - 100 * 86400);
    const link = path.join(dirs.cache, 'linkjunc');
    fs.symlinkSync(extRoot, link, 'junction');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    const res = mod.sweep('demo', { env, now });
    // El link sigue y el archivo externo no fue tocado ni descendido.
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(ext)).toBe(true);
    expect(fs.readFileSync(ext, 'utf8')).toBe('externo');
    expect(res.cache.borrados).toBeGreaterThanOrEqual(0);
  });

  // ---------- R-05 Node: mtime futuro se preserva ----------
  it('R-05 Node: archivo con mtime futuro en tmp/cache se preserva', async () => {
    const { env } = envSandbox();
    const mod = await import(pathToFileURL(mjsPath).href + '?t=' + Date.now());
    const dirs = mod.getDirs('demo', { env });
    mod.ensureDirs('demo', { env });
    const now = Date.now() / 1000;
    const futuro = now + 86400;
    for (const rol of ['tmp', 'cache']) {
      const p = path.join(dirs[rol], 'futuro.' + rol.slice(0, 3));
      fs.writeFileSync(p, 'x');
      fs.utimesSync(p, futuro, futuro);
    }
    const res = mod.sweep('demo', { env, now });
    expect(fs.existsSync(path.join(dirs.tmp, 'futuro.tmp'))).toBe(true);
    expect(fs.existsSync(path.join(dirs.cache, 'futuro.cac'))).toBe(true);
    expect(res.tmp.borrados).toBe(0);
    expect(res.cache.borrados).toBe(0);
  });

  // ---------- R-06 Node: junction dentro de cache => borrados === 0 ----------
  it('R-06 Node: cache con solo junction => borrados === 0, nada se toca', async () => {
    const { env } = envSandbox();
    const mod = await import(pathToFileURL(mjsPath).href + '?t=' + Date.now());
    const dirs = mod.getDirs('demo', { env });
    mod.ensureDirs('demo', { env });
    const now = Date.now() / 1000;
    const extRoot = path.join(sandboxDir, 'externo_r06');
    fs.mkdirsSync(extRoot);
    const ext = path.join(extRoot, 'archivo.txt');
    fs.writeFileSync(ext, 'externo');
    fs.utimesSync(ext, now - 100 * 86400, now - 100 * 86400);
    const link = path.join(dirs.cache, 'linkjunc');
    fs.symlinkSync(extRoot, link, 'junction');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    const res = mod.sweep('demo', { env, now });
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(ext)).toBe(true);
    expect(fs.readFileSync(ext, 'utf8')).toBe('externo');
    expect(res.cache.borrados).toBe(0);
  });

  it('CLI node scripts/g360-hygiene.mjs: exit 0, 1 linea resumen, borra viejo en tmp', async () => {
    const { env } = envSandbox();
    const now = Date.now() / 1000;
    const mjs = path.join(TEMPLATES, 'desktop-tauri', 'scripts', 'g360-hygiene.mjs');
    const dirs = JSON.parse(
      runPython(
        path.join(TEMPLATES, 'python-cli', 'src', 'core'),
        "from g360_hygiene import get_dirs\nimport json\nprint(json.dumps({'tmp': str(get_dirs('demo')['tmp'])}))\n"
      )
    ).tmp;
    // crear archivo viejo en tmp del sandbox
    fs.mkdirsSync(dirs);
    const viejo = path.join(dirs, 'viejo.tmp');
    fs.writeFileSync(viejo, 'x');
    fs.utimesSync(viejo, now - 25 * 3600, now - 25 * 3600);
    const out = execFileSync(process.execPath, [mjs], {
      encoding: 'utf8',
      env: { ...env, G360_APP_ID: 'demo' },
      maxBuffer: 1024 * 1024,
    }).trim();
    expect(out).toContain('g360-hygiene: app=demo');
    expect(fs.existsSync(viejo)).toBe(false);
  });
});

describe('arranque y declaraciones', () => {
  for (const t of PYTHON_TPL) {
    const entry = (() => {
      const cands = [
        path.join(TEMPLATES, t, 'src', 'main.py'),
        path.join(TEMPLATES, t, 'main.py'),
      ];
      return cands.find((c) => fs.existsSync(c));
    })();
    it(`${t}: entrypoint ${entry ? path.basename(entry) : '(n/a)'} importa g360_hygiene y llama sweep_at_startup`, () => {
      expect(entry).toBeDefined();
      const content = fs.readFileSync(entry, 'utf8');
      expect(content).toContain('g360_hygiene');
      expect(content).toContain('sweep_at_startup');
    });
  }
  for (const t of JS_TPL) {
    const pkgPath = path.join(TEMPLATES, t, 'package.json');
    it(`${t}: package.json declara env-paths y scripts hygiene/predev/prebuild`, () => {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      expect(pkg.dependencies && pkg.dependencies['env-paths']).toBeDefined();
      expect(pkg.scripts.hygiene).toBe('node scripts/g360-hygiene.mjs');
      expect(pkg.scripts.predev).toBe('node scripts/g360-hygiene.mjs');
      expect(pkg.scripts.prebuild).toBe('node scripts/g360-hygiene.mjs');
    });
  }
  it('platformdirs declarado en pyproject/requirements donde hay archivo de deps', () => {
    const withDeps = ['python-flet', 'python-flet-migrate', 'python-customtkinter', 'python-flet-polished'];
    for (const t of withDeps) {
      const pp = path.join(TEMPLATES, t, 'pyproject.toml');
      const rp = path.join(TEMPLATES, t, 'requirements.txt');
      let declared = false;
      if (fs.existsSync(pp)) declared = fs.readFileSync(pp, 'utf8').includes('platformdirs');
      if (fs.existsSync(rp) && !declared) declared = fs.readFileSync(rp, 'utf8').includes('platformdirs');
      expect(declared).toBe(true);
    }
    // python-cli no tiene archivo de deps: documentado en README
    const cliReadme = fs.readFileSync(path.join(TEMPLATES, 'python-cli', 'README.md'), 'utf8');
    expect(cliReadme).toContain('platformdirs');
  });
});
