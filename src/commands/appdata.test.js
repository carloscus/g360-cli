/**
 * @file src/commands/appdata.test.js
 * @description Tests del comando `g360 appdata audit [--json] [--root]`.
 * Read-only absoluto, siempre --root (nunca rutas reales en tests).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

import { auditarAppdata, imprimirHumano } from './appdata.js';

const CLI = path.join(process.cwd(), 'src', 'cli.js');

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-appdata-'));
});
afterEach(async () => {
  await fs.remove(tmp);
});

function construirSandbox(apps) {
  // apps: { [nombre]: { config?:{archivos}, state?:..., cache?:..., logs?:..., tmp?:..., data?:... } }
  // archivos: [{nombre,size,mtimoDs}]
  for (const [nombre, roles] of Object.entries(apps)) {
    // config en roaming-appdata/G360/<nombre>
    if (roles.config) {
      escribirRol(path.join(tmp, 'roaming-appdata', 'G360', nombre), roles.config);
    }
    const localBase = path.join(tmp, 'local-appdata', 'G360', nombre);
    for (const rol of ['state', 'cache', 'logs', 'tmp', 'data']) {
      if (roles[rol]) escribirRol(path.join(localBase, rol), roles[rol]);
    }
  }
  // global-tooling físico reservado si se pide
  if (apps['__global_tooling_existe__']) {
    fs.ensureDirSync(path.join(tmp, 'roaming-appdata', 'G360', 'global-tooling'));
  }
  return tmp;
}

function escribirRol(dir, archivos) {
  fs.ensureDirSync(dir);
  for (const a of archivos) {
    const full = path.join(dir, a.nombre);
    const contenido = Buffer.alloc(a.size, 0);
    fs.writeFileSync(full, contenido);
    const mtime = Date.now() - (a.mtimoDs || 0) * 24 * 60 * 60 * 1000;
    fs.utimesSync(full, new Date(mtime), new Date(mtime));
  }
}

function runCli(args, cwd = tmp) {
  return execFileSync('node', [CLI, ...args], { cwd, encoding: 'utf8' });
}

// ---------------------------------------------------------------------------
// API directa (auditarAppdata) - JSON puro y schema
// ---------------------------------------------------------------------------

describe('appdata audit API directa', () => {
  it('sandbox vacío => 0 apps reales, entrada sintética g360/global-tooling presente, estado ok, exit 0, sin findings', () => {
    const { doc, codigoSalida } = auditarAppdata({ root: tmp });
    expect(codigoSalida).toBe(0);
    expect(doc.estado).toBe('ok');
    expect(doc.apps.length).toBe(1);
    expect(doc.apps[0].id).toBe('g360/global-tooling');
    expect(doc.apps[0].estado).toBe('ok');
    expect(doc.findings.length).toBe(0);
    expect(doc.error).toBeNull();
  });

  it('schemaVersion y campos obligatorios presentes', () => {
    construirSandbox({
      miapp: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 0 }] },
    });
    const { doc } = auditarAppdata({ root: tmp });
    expect(doc.schemaVersion).toBe(1);
    expect(doc.comando).toBe('appdata audit');
    expect(doc.generadoEn).toBeDefined();
    expect(['ok', 'hallazgos', 'error']).toContain(doc.estado);
    expect(doc.objetivo).toBe(tmp);
    expect(doc.raices).toHaveProperty('config');
    expect(doc.raices).toHaveProperty('localAppData');
    expect(doc.raices).toHaveProperty('home');
    expect(doc.raices).toHaveProperty('inventariadas');
    expect(doc.resumen).toHaveProperty('apps');
    expect(doc.resumen).toHaveProperty('ok');
    expect(doc.resumen).toHaveProperty('conHallazgos');
    expect(doc.resumen).toHaveProperty('conError');
    expect(doc.resumen).toHaveProperty('hallazgos');
    expect(doc.resumen).toHaveProperty('bytes');
    expect(doc.resumen).toHaveProperty('roles');
    expect(Array.isArray(doc.apps)).toBe(true);
    expect(Array.isArray(doc.findings)).toBe(true);
    expect(doc.error).toBeNull();
  });

  it('app normal: global-tooling null; roles ausentes null', () => {
    construirSandbox({ miapp: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 0 }] } });
    const { doc } = auditarAppdata({ root: tmp });
    const app = doc.apps.find((a) => a.id === 'g360/miapp');
    expect(app.kind).toBe('app');
    expect(app.vendor).toBe('g360');
    expect(app.roles['global-tooling']).toBeNull();
    expect(app.roles['config']).toBeNull();
    expect(app.roles['state']).toBeNull();
    expect(app.roles['cache']).toEqual({
      presente: true,
      tamanoBytes: 50,
      archivos: 1,
      ultimoUso: expect.any(String),
    });
  });

  it('entrada sintética g360/global-tooling con 4 roots allowlist', () => {
    const { doc } = auditarAppdata({ root: tmp });
    const gt = doc.apps.find((a) => a.id === 'g360/global-tooling');
    expect(gt).toBeDefined();
    expect(gt.kind).toBe('global-tooling');
    expect(gt.app).toBe('global-tooling');
    expect(gt.roles['config']).toBeNull();
    expect(gt.roles['state']).toBeNull();
    expect(gt.roles['cache']).toBeNull();
    expect(gt.roles['logs']).toBeNull();
    expect(gt.roles['tmp']).toBeNull();
    expect(gt.roles['data']).toBeNull();
    expect(gt.roles['global-tooling']).toBeDefined();
    // 4 raíces allowlist (labels de GLOBAL_TOOLING_ROOTS, separador nativo)
    expect(Object.keys(gt.roots).sort()).toEqual([
      '.agents',
      path.join('.config', 'kilo'),
      path.join('.config', 'opencode'),
      '.g360',
    ].sort());
  });

  it('directorio físico G360\\global-tooling existe => finding NOMBRE_RESERVADO y estado hallazgos', () => {
    construirSandbox({ __global_tooling_existe__: true });
    const { doc } = auditarAppdata({ root: tmp });
    const gt = doc.apps.find((a) => a.id === 'g360/global-tooling');
    expect(gt.hallazgos.some((h) => h.codigo === 'NOMBRE_RESERVADO')).toBe(true);
    expect(gt.estado).toBe('hallazgos');
    // no se agrega como app normal
    expect(doc.apps.some((a) => a.app === 'global-tooling' && a.kind === 'app')).toBe(false);
  });

  it('nombre de app inválido => estado error + NOMBRE_INVALIDO sin crash', () => {
    fs.ensureDirSync(path.join(tmp, 'roaming-appdata', 'G360', 'APP INVALIDO!!'));
    const { doc, codigoSalida } = auditarAppdata({ root: tmp });
    const app = doc.apps.find((a) => a.app === 'APP INVALIDO!!');
    expect(app).toBeDefined();
    expect(app.estado).toBe('error');
    expect(app.hallazgos.some((h) => h.codigo === 'NOMBRE_INVALIDO')).toBe(true);
    expect(codigoSalida).toBe(2);
  });

  it('findings top-level = unión ordenada de hallazgos de apps (consistencia F-17)', () => {
    construirSandbox({
      app1: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 31 }] },
      app2: { logs: [{ nombre: 'y.log', size: 50, mtimoDs: 0 }] },
    });
    // forzar un tope en app2 logs >20MB
    const dirApp2Logs = path.join(tmp, 'local-appdata', 'G360', 'app2', 'logs');
    fs.writeFileSync(path.join(dirApp2Logs, 'g.log'), Buffer.alloc(21 * 1024 * 1024));
    const { doc } = auditarAppdata({ root: tmp });
    const union = doc.apps.flatMap((a) => a.hallazgos.map((h) => `${a.id}:${h.codigo}`)).sort();
    const topLevel = doc.findings.map((f) => `${f.app}:${f.codigo}`).sort();
    expect(topLevel).toEqual(union);
    expect(doc.resumen.hallazgos).toBe(doc.findings.length);
  });

  it('estado precedencia error > hallazgos > ok (F-18)', () => {
    // solo ok
    construirSandbox({ app1: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 0 }] } });
    let { doc } = auditarAppdata({ root: tmp });
    expect(doc.estado).toBe('ok');

    // hallazgo (TTL) -> hallazgos
    construirSandbox({ app1: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 31 }] } });
    doc = auditarAppdata({ root: tmp }).doc;
    expect(doc.estado).toBe('hallazgos');

    // error (nombre invalido) -> error gana a hallazgos
    fs.ensureDirSync(path.join(tmp, 'roaming-appdata', 'G360', 'APP INVALIDO!!'));
    doc = auditarAppdata({ root: tmp }).doc;
    expect(doc.estado).toBe('error');
  });
});

// ---------------------------------------------------------------------------
// CLI --json: stdout solo un console.log(JSON), exit codes
// ---------------------------------------------------------------------------

describe('appdata audit CLI --json', () => {
  it('stdout es un solo JSON parseable, schema válido', () => {
    construirSandbox({ miapp: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 0 }] } });
    const stdout = runCli(['appdata', 'audit', '--root', tmp, '--json']);
    const lines = stdout.split('\n').filter(Boolean);
    expect(lines.length).toBe(1);
    const doc = JSON.parse(lines[0]);
    expect(doc.schemaVersion).toBe(1);
    expect(doc.comando).toBe('appdata audit');
  });

  it('exit 0 sin hallazgos', () => {
    construirSandbox({ miapp: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 0 }] } });
    let code = 0;
    try { runCli(['appdata', 'audit', '--root', tmp, '--json']); } catch (e) { code = e.status; }
    expect(code).toBe(0);
  });

  it('exit 1 con hallazgos (TTL), ningún error', () => {
    construirSandbox({ miapp: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 31 }] } });
    let code = 0;
    try { runCli(['appdata', 'audit', '--root', tmp, '--json']); } catch (e) { code = e.status; }
    expect(code).toBe(1);
  });

  it('exit 2 gana a exit 1 (nombre invalido = error)', () => {
    fs.ensureDirSync(path.join(tmp, 'roaming-appdata', 'G360', 'APP INVALIDO!!'));
    let code = 0;
    try { runCli(['appdata', 'audit', '--root', tmp, '--json']); } catch (e) { code = e.status; }
    expect(code).toBe(2);
  });

  it('sandbox vacío / raíces ausentes => entrada sintética g360/global-tooling, estado ok, exit 0', () => {
    // tmp vacío (no hay roaming-appdata ni local-appdata)
    const stdout = runCli(['appdata', 'audit', '--root', tmp, '--json']);
    const doc = JSON.parse(stdout.split('\n').filter(Boolean)[0]);
    expect(doc.apps.length).toBe(1);
    expect(doc.apps[0].id).toBe('g360/global-tooling');
    expect(doc.estado).toBe('ok');
    let code = 0;
    try { runCli(['appdata', 'audit', '--root', tmp, '--json']); } catch (e) { code = e.status; }
    expect(code).toBe(0);
  });

  it('subproceso CLI siempre usa --root (no toca rutas reales)', () => {
    const stdout = runCli(['appdata', 'audit', '--root', tmp, '--json']);
    const doc = JSON.parse(stdout.split('\n').filter(Boolean)[0]);
    expect(doc.objetivo).toBe(tmp);
  });

  it('--help exit 0', () => {
    const stdout = runCli(['appdata', 'audit', '--help']);
    expect(stdout.toLowerCase()).toContain('appdata');
    expect(stdout.toLowerCase()).toContain('audit');
  });

  it('read-only: snapshot antes/después idéntico (sin escrituras)', () => {
    construirSandbox({ miapp: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 0 }] } });
    const antes = snapshot(tmp);
    runCli(['appdata', 'audit', '--root', tmp, '--json']);
    const despues = snapshot(tmp);
    expect(antes).toEqual(despues);
  });
});

function snapshot(dir) {
  const res = {};
  function recorrer(d) {
    const rel = path.relative(dir, d);
    res[rel || '.'] = fs.readdirSync(d).sort();
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.isDirectory()) recorrer(path.join(d, entry.name));
    }
  }
  recorrer(dir);
  return res;
}

// ---------------------------------------------------------------------------
// Tests nuevos (Q-025a follow-up)
// ---------------------------------------------------------------------------

describe('appdata audit: CLI humano (sin --json)', () => {
  it('sandbox ok → exit 0 y stdout con encabezado', () => {
    construirSandbox({ miapp: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 0 }] } });
    let code = 0, stdout = '';
    try { stdout = runCli(['appdata', 'audit', '--root', tmp]); } catch (e) { code = e.status; stdout = e.stdout; }
    expect(code).toBe(0);
    expect(String(stdout).toLowerCase()).toMatch(/auditor[ií]a|appdata/);
  });
  it('con hallazgo TTL → exit 1', () => {
    construirSandbox({ miapp: { cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 31 }] } });
    let code = 0;
    try { runCli(['appdata', 'audit', '--root', tmp]); } catch (e) { code = e.status; }
    expect(code).toBe(1);
  });
  it('nombre inválido → exit 2', () => {
    fs.ensureDirSync(path.join(tmp, 'roaming-appdata', 'G360', 'APP INVALIDO!!'));
    let code = 0;
    try { runCli(['appdata', 'audit', '--root', tmp]); } catch (e) { code = e.status; }
    expect(code).toBe(2);
  });
});

describe('appdata audit: discovery y estado (API directa)', () => {
  it('F-R02 mixed roaming+local no duplica bytes ni hallazgos', () => {
    // config en roaming, cache con TTL en local => no se duplica
    construirSandbox({
      miapp: {
        config: [{ nombre: 'c.json', size: 20, mtimoDs: 0 }],
        cache: [{ nombre: 'x.bin', size: 50, mtimoDs: 31 }],
      },
    });
    const { doc } = auditarAppdata({ root: tmp });
    const app = doc.apps.find((a) => a.id === 'g360/miapp');
    expect(app).toBeDefined();
    expect(app.tamanoBytes).toBe(70); // 20 config + 50 cache (una vez cada uno)
    const cacheTtl = app.hallazgos.filter((h) => h.codigo === 'CACHE_TTL');
    expect(cacheTtl.length).toBe(1); // no duplicado
    expect(doc.resumen.bytes).toBe(70);
    expect(app.roles.config.presente).toBe(true);
    expect(app.roles.cache.presente).toBe(true);
    expect(app.roles.state).toBeNull();
  });

  it('F-R07 raices.home en sandbox === <root>/home', () => {
    const { doc } = auditarAppdata({ root: tmp });
    expect(doc.raices.home).toBe(path.join(tmp, 'home'));
  });

  it('F-R11/D-11 ruta del finding GT usa el existente (roaming o local)', () => {
    // solo local tiene global-tooling físico
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', 'global-tooling'));
    const { doc } = auditarAppdata({ root: tmp });
    const gt = doc.apps.find((a) => a.id === 'g360/global-tooling');
    const res = gt.hallazgos.find((h) => h.codigo === 'NOMBRE_RESERVADO');
    expect(res).toBeDefined();
    expect(res.ruta).toBe(path.join(tmp, 'local-appdata', 'G360', 'global-tooling'));
  });

  it('F-R04 raíz existente ilegible (EACCES) → RAIZ_NO_DISPONIBLE, estado error, exit 2', () => {
    const rootInaccesible = path.join(tmp, 'roaming-appdata', 'G360');
    fs.ensureDirSync(rootInaccesible);
    const fsFalso = new Proxy(fs, {
      get(t, k) {
        if (k === 'readdirSync') {
          return (p) => {
            if (String(p) === rootInaccesible) {
              const e = new Error('denegado'); e.code = 'EACCES'; throw e;
            }
            return t[k](p);
          };
        }
        return t[k];
      },
    });
    const { doc, codigoSalida } = auditarAppdata({ root: tmp }, { fs: fsFalso });
    expect(doc.estado).toBe('error');
    expect(codigoSalida).toBe(2);
    expect(doc.error.codigo).toBe('RAIZ_NO_DISPONIBLE');
    const raizErr = doc.findings.find((f) => f.codigo === 'RAIZ_NO_DISPONIBLE');
    expect(raizErr).toBeDefined();
    expect(raizErr.ruta).toBe(rootInaccesible); // ruta no nula
    expect(raizErr.app).toBeNull();
    expect(doc.resumen.erroresRaiz).toBeGreaterThanOrEqual(1);
  });

  it('F-R04 raíz ausente → sin finding, exit 0', () => {
    // tmp vacío (no hay roaming-appdata ni local-appdata)
    const { doc, codigoSalida } = auditarAppdata({ root: tmp });
    expect(doc.estado).toBe('ok');
    expect(codigoSalida).toBe(0);
    expect(doc.findings.some((f) => f.codigo === 'RAIZ_NO_DISPONIBLE')).toBe(false);
  });

  it('D-04 symlink/junction app => estado error + LECTURA_ERROR, no desciende', () => {
    const roamingG360 = path.join(tmp, 'roaming-appdata', 'G360');
    fs.ensureDirSync(roamingG360);
    const appDir = path.join(roamingG360, 'MiApp');
    const target = path.join(tmp, 'target-real');
    fs.ensureDirSync(target);
    fs.writeFileSync(path.join(target, 'dentro.txt'), Buffer.alloc(10));
    let junctionOk = false;
    try {
      // el directorio de la app mismo es un junction
      fs.symlinkSync(target, appDir, 'junction');
      junctionOk = true;
    } catch {
      // symlink/junction no soportado en este entorno => NO_VERIFICADO, no agregar test roto
    }
    if (!junctionOk) return;
    const { doc } = auditarAppdata({ root: tmp });
    const app = doc.apps.find((a) => a.id === 'g360/miapp');
    expect(app).toBeDefined();
    expect(app.estado).toBe('error');
    expect(app.hallazgos.some((h) => h.codigo === 'LECTURA_ERROR')).toBe(true);
  });

  it('F-R12 nombre inválido en roaming y local => un solo hallazgo NOMBRE_INVALIDO, estado error, bytes 0', () => {
    const nombre = 'APP INVALIDO!!';
    fs.ensureDirSync(path.join(tmp, 'roaming-appdata', 'G360', nombre));
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', nombre));
    const { doc, codigoSalida } = auditarAppdata({ root: tmp });
    // la app debe aparecer una sola vez (no duplicada por 2 raíces)
    const appsIguales = doc.apps.filter((a) => a.app === nombre);
    expect(appsIguales.length).toBe(1);
    const app = appsIguales[0];
    expect(app).toBeDefined();
    expect(app.estado).toBe('error');
    expect(app.hallazgos.filter((h) => h.codigo === 'NOMBRE_INVALIDO').length).toBe(1);
    expect(app.tamanoBytes).toBe(0);
    expect(doc.resumen.conError).toBe(1);
    expect(codigoSalida).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Regresión Q-025b: _quarantine no contamina appdata audit (A-13)
// ---------------------------------------------------------------------------

describe('appdata audit: _quarantine no se audita como app (Q-025b A-13)', () => {
  it('con _quarantine presente => no lo lista como app, sin NOMBRE_INVALIDO, exit igual al de apps normales', () => {
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', '_quarantine'));
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', '_quarantine', 'ts1', 'miapp'));
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', 'miapp', 'cache'));
    fs.writeFileSync(path.join(tmp, 'local-appdata', 'G360', 'miapp', 'cache', 'x.bin'), Buffer.alloc(10));
    const { doc, codigoSalida } = auditarAppdata({ root: tmp });
    const apps = doc.apps.map((a) => a.app);
    expect(apps).not.toContain('_quarantine');
    expect(doc.apps.some((a) => a.app === 'miapp')).toBe(true);
    expect(doc.findings.some((f) => f.codigo === 'NOMBRE_INVALIDO')).toBe(false);
    expect(codigoSalida).toBe(0);
  });

  it('F-07: con _QUARANTINE (case-insensitive) tampoco se lista como app', () => {
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', '_QUARANTINE'));
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', '_QUARANTINE', 'ts1', 'miapp'));
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', 'miapp', 'cache'));
    fs.writeFileSync(path.join(tmp, 'local-appdata', 'G360', 'miapp', 'cache', 'x.bin'), Buffer.alloc(10));
    const { doc, codigoSalida } = auditarAppdata({ root: tmp });
    const apps = doc.apps.map((a) => a.app);
    expect(apps).not.toContain('_QUARANTINE');
    expect(apps).not.toContain('_quarantine');
    expect(doc.apps.some((a) => a.app === 'miapp')).toBe(true);
    expect(codigoSalida).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // ADV-008/009/010: auditoría de cuarentena (CUARENTENA_EXPIRADA / CUARENTENA_ILEGIBLE)
  // ---------------------------------------------------------------------------
  describe('appdata audit: cuarentena (ADV-008/009/010)', () => {
    const ahora = Date.now();
    const baseQ = () => path.join(tmp, 'local-appdata', 'G360', '_quarantine');
    const crearCu = (ts, app, diasAtras) => {
      const appDir = path.join(baseQ(), ts, app);
      fs.ensureDirSync(appDir);
      if (typeof diasAtras === 'number') {
        const mtime = ahora - diasAtras * 24 * 60 * 60 * 1000;
        fs.utimesSync(appDir, new Date(mtime), new Date(mtime));
      }
      return appDir;
    };

    it('CUARENTENA_EXPIRADA: dir de app en cuarentena con edad > TTL_DIAS (30d) => hallazgo warn, estado hallazgos, exit 1', () => {
      crearCu('ts1', 'miapp', 40);
      const { doc, codigoSalida } = auditarAppdata({ root: tmp, nowMs: ahora });
      expect(doc.findings.some((f) => f.codigo === 'CUARENTENA_EXPIRADA')).toBe(true);
      const h = doc.findings.find((f) => f.codigo === 'CUARENTENA_EXPIRADA');
      expect(h.severidad).toBe('warn');
      expect(h.rol).toBe('cuarentena');
      expect(h.app).toBe('miapp');
      expect(h.edadDias).toBeGreaterThan(30);
      expect(doc.estado).toBe('hallazgos');
      expect(codigoSalida).toBe(1);
    });

    it('CUARENTENA no vence a los 30 días exactamente (edad == TTL no supera)', () => {
      crearCu('ts1', 'miapp', 30);
      const { doc, codigoSalida } = auditarAppdata({ root: tmp, nowMs: ahora });
      expect(doc.findings.some((f) => f.codigo === 'CUARENTENA_EXPIRADA')).toBe(false);
      expect(doc.estado).toBe('ok');
      expect(codigoSalida).toBe(0);
    });

    it('mtime futuro => edad 0, no vence CUARENTENA_EXPIRADA', () => {
      const appDir = crearCu('ts1', 'miapp', -5); // mtime 5 días en el futuro
      const { doc, codigoSalida } = auditarAppdata({ root: tmp, nowMs: ahora });
      expect(doc.findings.some((f) => f.codigo === 'CUARENTENA_EXPIRADA')).toBe(false);
      expect(doc.estado).toBe('ok');
      expect(codigoSalida).toBe(0);
    });

    it('_quarantine ausente => sin hallazgos de cuarentena, estado ok, exit 0', () => {
      const { doc, codigoSalida } = auditarAppdata({ root: tmp, nowMs: ahora });
      expect(doc.findings.some((f) => f.codigo === 'CUARENTENA_EXPIRADA' || f.codigo === 'CUARENTENA_ILEGIBLE')).toBe(false);
      expect(doc.estado).toBe('ok');
      expect(codigoSalida).toBe(0);
    });

    it('_quarantine vacío (sin apps) => sin hallazgos, estado ok, exit 0', () => {
      fs.ensureDirSync(baseQ());
      const { doc, codigoSalida } = auditarAppdata({ root: tmp, nowMs: ahora });
      expect(doc.findings.some((f) => f.codigo === 'CUARENTENA_EXPIRADA' || f.codigo === 'CUARENTENA_ILEGIBLE')).toBe(false);
      expect(doc.estado).toBe('ok');
      expect(codigoSalida).toBe(0);
    });

    it('CUARENTENA_ILEGIBLE: base ilegible (EACCES) => estado error, exit 2, doc.error.codigo y mensaje', () => {
      crearCu('ts1', 'miapp', 40);
      const base = baseQ();
      const fsFalso = new Proxy(fs, {
        get(t, k) {
          if (k === 'readdirSync') {
            return (p, ...a) => {
              if (path.resolve(String(p)) === path.resolve(base)) {
                const e = new Error('denegado'); e.code = 'EACCES'; throw e;
              }
              return t[k](p, ...a);
            };
          }
          return t[k];
        },
      });
      const { doc, codigoSalida } = auditarAppdata({ root: tmp, nowMs: ahora }, { fs: fsFalso });
      expect(doc.estado).toBe('error');
      expect(codigoSalida).toBe(2);
      expect(doc.error).toBeTruthy();
      expect(doc.error.codigo).toBe('CUARENTENA_ILEGIBLE');
      expect(doc.error.mensaje).toContain('cuarentena');
      expect(doc.findings.some((f) => f.codigo === 'CUARENTENA_ILEGIBLE' && f.severidad === 'error' && f.rol === 'cuarentena')).toBe(true);
      // la salida humana debe mostrar el detalle (no un exit 2 mudo)
      const logs = [];
      const spy = vi.spyOn(console, 'log').mockImplementation((...a) => { logs.push(a.join(' ')); });
      try { imprimirHumano(doc); } finally { spy.mockRestore(); }
      expect(logs.join('\n')).toContain('CUARENTENA_ILEGIBLE');
    });

    it('CUARENTENA_EXPIRADA: la salida humana muestra el detalle del hallazgo top-level', () => {
      crearCu('ts1', 'miapp', 40);
      const { doc } = auditarAppdata({ root: tmp, nowMs: ahora });
      const logs = [];
      const spy = vi.spyOn(console, 'log').mockImplementation((...a) => { logs.push(a.join(' ')); });
      try { imprimirHumano(doc); } finally { spy.mockRestore(); }
      const out = logs.join('\n');
      expect(out).toContain('CUARENTENA_EXPIRADA');
      expect(out).toContain('miapp');
    });

    it('junction en _quarantine/<ts>/<app> => no se sigue ni se reporta (no desciende)', () => {
      const target = path.join(tmp, 'target-cuarentena');
      fs.ensureDirSync(target);
      fs.writeFileSync(path.join(target, 'x.bin'), Buffer.alloc(10));
      const tsDir = path.join(baseQ(), 'ts1');
      fs.ensureDirSync(tsDir);
      const appLink = path.join(tsDir, 'miapp');
      let juncOk = false;
      try { fs.symlinkSync(target, appLink, 'junction'); juncOk = true; } catch {
        try { fs.symlinkSync(target, appLink); juncOk = true; } catch { juncOk = false; }
      }
      if (!juncOk) return; // entorno sin soporte de symlink/junction
      const { doc, codigoSalida } = auditarAppdata({ root: tmp, nowMs: ahora });
      expect(doc.findings.some((f) => f.codigo === 'CUARENTENA_EXPIRADA' || f.codigo === 'CUARENTENA_ILEGIBLE')).toBe(false);
      expect(doc.estado).toBe('ok');
      expect(codigoSalida).toBe(0);
    });

    it('junction en la base _quarantine => CUARENTENA_ILEGIBLE (no se sigue ni se desciende)', () => {
      // target con una cuarentena que parecería expirada si se siguiera el junction
      const target = path.join(tmp, 'target-base-cuarentena');
      const targetApp = path.join(target, 'ts1', 'miapp');
      fs.ensureDirSync(targetApp);
      const old = new Date(ahora - 40 * 24 * 60 * 60 * 1000);
      fs.utimesSync(targetApp, old, old);
      fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360'));
      const base = baseQ();
      let juncOk = false;
      try { fs.symlinkSync(target, base, 'junction'); juncOk = true; } catch {
        try { fs.symlinkSync(target, base); juncOk = true; } catch { juncOk = false; }
      }
      if (!juncOk) return; // entorno sin soporte de symlink/junction
      const { doc, codigoSalida } = auditarAppdata({ root: tmp, nowMs: ahora });
      expect(doc.estado).toBe('error');
      expect(codigoSalida).toBe(2);
      expect(doc.error).toBeTruthy();
      expect(doc.error.codigo).toBe('CUARENTENA_ILEGIBLE');
      const h = doc.findings.find((f) => f.codigo === 'CUARENTENA_ILEGIBLE');
      expect(h).toBeTruthy();
      expect(h.severidad).toBe('error');
      expect(h.rol).toBe('cuarentena');
      expect(h.app).toBeNull();
      // no descendió al target: no apareció CUARENTENA_EXPIRADA
      expect(doc.findings.some((f) => f.codigo === 'CUARENTENA_EXPIRADA')).toBe(false);
    });
  });
});
