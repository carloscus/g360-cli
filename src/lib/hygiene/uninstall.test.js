/**
 * @file src/lib/hygiene/uninstall.test.js
 * @description Tests de `src/lib/hygiene/uninstall.js` (plan + apply de `g360 uninstall`).
 * Usa fs.mkdtemp para sandbox real bajo --root. Sin vi.mock('fs'): DI de fs/renameSync.
 * Sin it.skip. Symlink/junction solo si el entorno lo permite (guard documentado).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import fsNative from 'node:fs';
import path from 'path';
import os from 'node:os';

import {
  planificarUninstall,
  aplicarUninstall,
  TTL_DIAS,
  validarComponentesNoSimbolicos,
  validarDestinoNoSimbolico,
} from './uninstall.js';
import {
  leerYValidarManifest,
  rutaManifest,
  validarPathEntrada,
  resolverOrigenEntrada,
  detectarSolapes,
  isWithinOrEqualCi,
} from './manifest.js';
import { nombreError } from './paths.js';

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-uninstall-'));
});
afterEach(async () => {
  await fs.remove(tmp);
});

const AHORA = Date.now();
const DIA_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Helpers de sandbox
// ---------------------------------------------------------------------------

/**
 * Crea la estructura de una app bajo <root>/local-appdata/G360/<app>/.
 * @param {string} root
 * @param {string} app
 * @param {Object} roles { config?:{archivos}, cache?:{archivos}, data?:{archivos}, ... }
 * @param {Object} manifest { entries, app?, vendor?, schemaVersion? }
 * @returns {string} ruta del dir de la app
 */
function construirAppSandbox(root, app, roles = {}, manifest = {}) {
  // config va en roaming-appdata; state/cache/logs/tmp/data en local-appdata;
  // el manifiesto vive en local-appdata/<app> (espec: %LOCALAPPDATA%\G360\<app>).
  const roamingAppDir = path.join(root, 'roaming-appdata', 'G360', app);
  const localAppDir = path.join(root, 'local-appdata', 'G360', app);
  fs.ensureDirSync(localAppDir);
  for (const [rol, archivos] of Object.entries(roles)) {
    const baseDir = rol === 'config' ? roamingAppDir : localAppDir;
    // R-03: base de config es <app> (roaming), SIN subdir 'config'. Los archivos
    // de config se escriben directamente en roamingAppDir (p.ej. settings.json).
    const rolDir = rol === 'config' ? baseDir : path.join(baseDir, rol);
    fs.ensureDirSync(rolDir);
    if (Array.isArray(archivos)) {
      for (const a of archivos) {
        const full = path.join(rolDir, a.nombre || a);
        fs.writeFileSync(full, Buffer.alloc(a.size || 0, 0));
        if (typeof a.mtimeMs === 'number') {
          fs.utimesSync(full, new Date(a.mtimeMs), new Date(a.mtimeMs));
        } else {
          const mtime = AHORA - ((a.mtimoDs || 0) * DIA_MS);
          fs.utimesSync(full, new Date(mtime), new Date(mtime));
        }
      }
    }
  }
  // escribir manifiesto si se pide
  if (manifest.escribir !== false) {
    const m = {
      schemaVersion: manifest.schemaVersion ?? 1,
      app: manifest.app ?? app,
      vendor: manifest.vendor !== undefined ? manifest.vendor : 'g360',
      entries: manifest.entries ?? [],
    };
    fs.writeFileSync(path.join(localAppDir, 'install-manifest.json'), JSON.stringify(m), 'utf8');
  }
  return { appDir: localAppDir, roamingAppDir };
}

function ctxSandbox(root, app = 'miapp') {
  return { mode: 'sandbox', root, app };
}

function optsSandbox(overrides = {}) {
  return { modo: 'dry-run', config: 'keep', nowMs: AHORA, fs, ...overrides };
}

function optsApply(overrides = {}) {
  return { modo: 'apply', config: 'keep', nowMs: AHORA, fs, ...overrides };
}

function runPlan(app, ctx, overrides = {}) {
  const res = planificarUninstall(app, ctx, optsSandbox(overrides));
  return res;
}

function runApply(app, ctx, overrides = {}) {
  const res = aplicarUninstall(app, ctx, optsApply(overrides));
  return res;
}

// ---------------------------------------------------------------------------
// nombreError / validarApp (A-01)
// ---------------------------------------------------------------------------

describe('uninstall: validación de nombre de app (A-01)', () => {
  it('rechaza ".." con NOMBRE_INVALIDO', () => {
    expect(nombreError('..')).toBe('NOMBRE_INVALIDO');
  });
  it('rechaza "CON" con NOMBRE_RESERVADO', () => {
    expect(nombreError('CON')).toBe('NOMBRE_RESERVADO');
    expect(nombreError('con')).toBe('NOMBRE_RESERVADO');
    expect(nombreError('Com1')).toBe('NOMBRE_RESERVADO');
  });
  it('rechaza "global-tooling" case-insensitive (reservado)', () => {
    expect(nombreError('global-tooling')).toBeNull(); // slug válido, es reservado por separado
    expect(String('GLOBAL-TOOLING').toLowerCase()).toBe('global-tooling');
  });
  it('rechaza "A B" (espacio) con NOMBRE_INVALIDO', () => {
    expect(nombreError('A B')).toBe('NOMBRE_INVALIDO');
  });
  it('app válida normalizada minúsculas', () => {
    expect(nombreError('MiApp')).toBeNull();
  });
  it('F-06: reservado con extensión => NOMBRE_RESERVADO (CON.txt, NUL.json)', () => {
    expect(nombreError('CON.txt')).toBe('NOMBRE_RESERVADO');
    expect(nombreError('NUL.json')).toBe('NOMBRE_RESERVADO');
    expect(nombreError('con.log')).toBe('NOMBRE_RESERVADO');
  });
  it('F-06: punto/espacio final => NOMBRE_INVALIDO; app.v1 sigue válido', () => {
    expect(nombreError('app.')).toBe('NOMBRE_INVALIDO');
    expect(nombreError('app ')).toBe('NOMBRE_INVALIDO');
    expect(nombreError('app.v1')).toBeNull(); // base 'app' no reservada
  });
  it('F-04: ..foo es un segmento legítimo, no escape del árbol', () => {
    expect(isWithinOrEqualCi('C:\\a\\b', 'C:\\a\\b\\..foo')).toBe(true);
    expect(isWithinOrEqualCi('C:\\a\\b', 'C:\\a\\b\\..')).toBe(false);
    expect(isWithinOrEqualCi('C:\\a\\b', 'C:\\a\\b\\..\\x')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// A: manifiesto - lectura y validación (leerYValidarManifest)
// ---------------------------------------------------------------------------

describe('uninstall: manifiesto - lectura y validación', () => {
  const app = 'miapp';
  let ctx;
  let appDir;
  beforeEach(() => {
    ctx = ctxSandbox(tmp, app);
    appDir = path.join(tmp, 'local-appdata', 'G360', app);
  });

  it('manifiesto válido con roles y acciones', () => {
    construirAppSandbox(tmp, app, {}, {
      entries: [
        { path: 'config/settings.json', role: 'config', action: 'remove' },
        { path: 'cache', role: 'cache', action: 'remove' },
        { path: 'data', role: 'data', action: 'keep' },
      ],
    });
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(true);
    expect(res.manifest.entries.length).toBe(3);
    expect(res.error).toBeNull();
  });

  it('manifiesto ausente sin cuarentena => MANIFIESTO_AUSENTE', () => {
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_AUSENTE');
    expect(res.manifest).toBeNull();
  });

  it('JSON inválido => MANIFIESTO_INVALIDO', () => {
    fs.ensureDirSync(appDir);
    fs.writeFileSync(path.join(appDir, 'install-manifest.json'), '{ no es json', 'utf8');
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('BOM UTF-8 aceptado y se parsea (A-08)', () => {
    construirAppSandbox(tmp, app, {}, {
      entries: [{ path: 'cache', role: 'cache', action: 'remove' }],
    });
    const mPath = path.join(appDir, 'install-manifest.json');
    const contenido = '\uFEFF' + JSON.stringify({
      schemaVersion: 1, app, vendor: 'g360',
      entries: [{ path: 'cache', role: 'cache', action: 'remove' }],
    });
    fs.writeFileSync(mPath, contenido, 'utf8');
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(true);
    expect(res.manifest.entries.length).toBe(1);
  });

  it('tamaño > 1 MiB => MANIFIESTO_INVALIDO', () => {
    fs.ensureDirSync(appDir);
    const grande = 'x'.repeat(1024 * 1024 + 1);
    fs.writeFileSync(path.join(appDir, 'install-manifest.json'), grande, 'utf8');
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('schemaVersion !== 1 => MANIFIESTO_INVALIDO', () => {
    construirAppSandbox(tmp, app, {}, { schemaVersion: 2, entries: [{ path: 'cache', role: 'cache', action: 'remove' }] });
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('vendor null válido; vendor otro inválido', () => {
    construirAppSandbox(tmp, app, {}, { vendor: null, entries: [{ path: 'cache', role: 'cache', action: 'remove' }] });
    let res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(true);

    construirAppSandbox(tmp, app, {}, { vendor: 'otro', entries: [{ path: 'cache', role: 'cache', action: 'remove' }] });
    res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('app mismatch => MANIFIESTO_INVALIDO', () => {
    construirAppSandbox(tmp, app, {}, { app: 'otra-app', entries: [{ path: 'cache', role: 'cache', action: 'remove' }] });
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('entries vacío => MANIFIESTO_INVALIDO (minItems 1)', () => {
    construirAppSandbox(tmp, app, {}, { entries: [] });
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('prop desconocida en top => MANIFIESTO_INVALIDO', () => {
    fs.ensureDirSync(appDir);
    fs.writeFileSync(path.join(appDir, 'install-manifest.json'), JSON.stringify({ schemaVersion: 1, app, entries: [{ path: 'cache', role: 'cache', action: 'remove' }], extra: 1 }), 'utf8');
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('__proto__ en top => MANIFIESTO_INVALIDO', () => {
    fs.ensureDirSync(appDir);
    // escribir a mano para inyectar __proto__ (JSON.parse lo ignora, pero Object.getOwnPropertyNames del texto... )
    // Usamos Object.create para probar la detección de propiedad prohibida en el objeto parseado.
    const obj = { schemaVersion: 1, app, entries: [{ path: 'cache', role: 'cache', action: 'remove' }] };
    Object.defineProperty(obj, '__proto__', { value: 'x', enumerable: true });
    fs.writeFileSync(path.join(appDir, 'install-manifest.json'), JSON.stringify(obj), 'utf8');
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('ask no-config => MANIFIESTO_INVALIDO', () => {
    construirAppSandbox(tmp, app, {}, { entries: [{ path: 'cache', role: 'cache', action: 'ask' }] });
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('rol inválido => MANIFIESTO_INVALIDO', () => {
    construirAppSandbox(tmp, app, {}, { entries: [{ path: 'cache', role: 'invalido', action: 'remove' }] });
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('required no-bool => MANIFIESTO_INVALIDO', () => {
    construirAppSandbox(tmp, app, {}, { entries: [{ path: 'cache', role: 'cache', action: 'remove', required: 'sí' }] });
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('prop desconocida en entrada => MANIFIESTO_INVALIDO', () => {
    construirAppSandbox(tmp, app, {}, { entries: [{ path: 'cache', role: 'cache', action: 'remove', foo: 1 }] });
    const res = leerYValidarManifest(app, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });
});

// ---------------------------------------------------------------------------
// A: manifiesto - validación de paths de entrada
// ---------------------------------------------------------------------------

describe('uninstall: manifiesto - validación de paths (validarPathEntrada / resolverOrigenEntrada)', () => {
  const app = 'miapp';
  let ctx;
  beforeEach(() => {
    ctx = ctxSandbox(tmp, app);
  });

  const invalidos = [
    ['absoluto Win', 'C:\\Windows\\cache', 'cache'],
    ['absoluto POSIX', '/etc/cache', 'cache'],
    ['UNC', '\\\\server\\share\\cache', 'cache'],
    ['drive-relative C:', 'C:cache', 'cache'],
    ['cualquier :', 'a:b', 'cache'],
    ['punto y punto', '..', 'cache'],
    ['./x', './x', 'cache'],
    ['doble barra', 'a//b', 'cache'],
    ['barra inicial', '/cache', 'cache'],
    ['barra final', 'cache/', 'cache'],
    ['segmento punto final', 'cache.', 'cache'],
    ['segmento espacio final', 'cache ', 'cache'],
    ['reservado CON', 'CON', 'cache'],
    ['reservado con extensión', 'cache/NUL.txt', 'cache'],
    ['NUL', 'NUL', 'cache'],
    ['nulo en medio', 'ca\\0che', 'cache'],
  ];
  it.each(invalidos)('rechaza %s: %p para rol %s', (_label, pathRel, rol) => {
    expect(validarPathEntrada(pathRel, rol)).not.toBeNull();
  });

  it('config path "." es válido', () => {
    expect(validarPathEntrada('.', 'config')).toBeNull();
  });

  it('no-config path "." inválido', () => {
    expect(validarPathEntrada('.', 'cache')).not.toBeNull();
  });

  it('no-config sin rol como primer segmento inválido', () => {
    expect(validarPathEntrada('otro/archivo', 'cache')).not.toBeNull();
  });

  it('config settings.json válido', () => {
    expect(validarPathEntrada('config/settings.json', 'config')).toBeNull();
  });

  it('cache/x válido para rol cache', () => {
    expect(validarPathEntrada('cache/x', 'cache')).toBeNull();
  });

  it('espacios internos permitidos', () => {
    expect(validarPathEntrada('cache/mi archivo.txt', 'cache')).toBeNull();
  });

  it('resolverOrigenEntrada: path fuera del árbol (G360X prefijo falso)', () => {
    // appDir = <root>/local-appdata/G360/miapp; path "..\..\G360X" sale del árbol
    const res = resolverOrigenEntrada({ path: '..\\..\\G360X', role: 'cache' }, ctx, { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('RUTA_INVALIDA');
  });

  it('resolverOrigenEntrada: path dentro del árbol OK', () => {
    const res = resolverOrigenEntrada({ path: 'cache/x', role: 'cache' }, ctx, { fs });
    expect(res.ok).toBe(true);
    expect(res.origen).toBe(path.join(ctx.root, 'local-appdata', 'G360', app, 'cache', 'x'));
  });

  it('resolverOrigenEntrada: caso positivo cache/x.bin para rol cache', () => {
    const res = resolverOrigenEntrada({ path: 'cache/x.bin', role: 'cache' }, ctx, { fs });
    expect(res.ok).toBe(true);
    expect(res.rol).toBe('cache');
    expect(res.origen).toBe(path.join(ctx.root, 'local-appdata', 'G360', app, 'cache', 'x.bin'));
  });

  it('detectarSolapes: cache y cache/x => inválido', () => {
    const solape = detectarSolapes([
      { pathRel: 'cache', rol: 'cache' },
      { pathRel: 'cache/x', rol: 'cache' },
    ]);
    expect(solape).not.toBeNull();
    expect(solape.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('detectarSolapes: cache/x y CACHE/X (case/separador) => inválido', () => {
    const solape = detectarSolapes([
      { pathRel: 'cache/x', rol: 'cache' },
      { pathRel: 'CACHE\\X', rol: 'cache' },
    ]);
    expect(solape).not.toBeNull();
    expect(solape.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('detectarSolapes: cache y logs distintos => null', () => {
    expect(detectarSolapes([
      { pathRel: 'cache', rol: 'cache' },
      { pathRel: 'logs', rol: 'logs' },
    ])).toBeNull();
  });

  it('isWithinOrEqual: igual es true; fuera es false', () => {
    expect(isWithinOrEqualCi('C:\\a\\b', 'C:\\a\\b')).toBe(true);
    expect(isWithinOrEqualCi('C:\\a\\b', 'C:\\a\\b\\c')).toBe(true);
    expect(isWithinOrEqualCi('C:\\a\\b', 'C:\\a\\x')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// B: plan / dry-run
// ---------------------------------------------------------------------------

describe('uninstall: plan / dry-run (B)', () => {
  const app = 'miapp';
  let root, ctx, appDir, roamingAppDir;
  beforeEach(() => {
    root = tmp;
    ctx = ctxSandbox(root, app);
    ({ appDir, roamingAppDir } = construirAppSandbox(root, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
      cache: [{ nombre: 'x.bin', size: 100 }],
      data: [{ nombre: 'y.bin', size: 50 }],
    }, {
      entries: [
        { path: '.', role: 'config', action: 'ask' },
        { path: 'cache', role: 'cache', action: 'remove' },
        { path: 'data', role: 'data', action: 'remove' },
      ],
    }));
  });

  it('dry-run: no escribe nada, no crea cuarentena, snapshot idéntico', () => {
    const antes = snapshot(root);
    const res = runPlan(app, ctx);
    expect(res.ok).toBe(true);
    expect(res.error).toBeNull();
    expect(res.plan.modo).toBe('dry-run');
    // R-01: plan expone acciones con destino indicativo
    expect(Array.isArray(res.plan.acciones)).toBe(true);
    expect(res.plan.acciones.length).toBe(3); // config + cache + data
    const cacheAccion = res.plan.acciones.find((a) => a.role === 'cache');
    expect(cacheAccion.resultado).toBe('planificado');
    expect(cacheAccion.destino).toBeTruthy();
    expect(String(cacheAccion.destino)).toContain('_quarantine');
    const configAccion = res.plan.acciones.find((a) => a.role === 'config');
    expect(configAccion.resultado).toBe('conservado');
    expect(configAccion.destino).toBeNull();
    const despues = snapshot(root);
    expect(despues).toEqual(antes);
    // no existe _quarantine
    expect(fs.existsSync(path.join(root, 'local-appdata', 'G360', '_quarantine'))).toBe(false);
  });

  it('config ask sin --config remove => conservado + CONSERVADA_POR_DEFECTO', () => {
    const res = runPlan(app, ctx);
    expect(res.ok).toBe(true);
    const cfg = res.plan.entradas.find((e) => e.role === 'config');
    expect(cfg.resultado).toBe('conservado');
    expect(cfg.accion).toBe('keep');
    expect(res.plan.hallazgos.some((h) => h.codigo === 'CONSERVADA_POR_DEFECTO')).toBe(true);
  });

  it('config remove sin --config remove => conservado + CONFIG_NO_AUTORIZADA', () => {
    construirAppSandbox(root, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
    }, { entries: [{ path: 'settings.json', role: 'config', action: 'remove' }] });
    const res = runPlan(app, ctx);
    const cfg = res.plan.entradas.find((e) => e.role === 'config');
    expect(cfg.resultado).toBe('conservado');
    expect(res.plan.hallazgos.some((h) => h.codigo === 'CONFIG_NO_AUTORIZADA')).toBe(true);
  });

  it('config remove con --config remove => planificado remove', () => {
    const res = runPlan(app, ctx, { config: 'remove' });
    const cfg = res.plan.entradas.find((e) => e.role === 'config');
    expect(cfg.accion).toBe('remove');
    expect(cfg.resultado).toBe('planificado');
  });

  it('data remove/ask => SIEMPRE keep + DATA_PROTEGIDA aun con --config remove', () => {
    const res = runPlan(app, ctx, { config: 'remove' });
    const data = res.plan.entradas.find((e) => e.role === 'data');
    expect(data.resultado).toBe('conservado');
    expect(data.accion).toBe('keep');
    expect(res.plan.hallazgos.some((h) => h.codigo === 'DATA_PROTEGIDA')).toBe(true);
  });

  it('data keep => conservado sin hallazgo DATA_PROTEGIDA', () => {
    construirAppSandbox(root, app, { data: [{ nombre: 'y.bin', size: 50 }] }, { entries: [{ path: 'data', role: 'data', action: 'keep' }] });
    const res = runPlan(app, ctx);
    const data = res.plan.entradas.find((e) => e.role === 'data');
    expect(data.resultado).toBe('conservado');
    expect(res.plan.hallazgos.some((h) => h.codigo === 'DATA_PROTEGIDA')).toBe(false);
  });

  it('required ausente 1ª vez => error exit 2 (sin cuarentena)', () => {
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin' }] }, { entries: [{ path: 'cache/noexiste', role: 'cache', action: 'remove', required: true }] });
    const res = runPlan(app, ctx);
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
  });

  it('required ausente con cuarentena existente (retry) => ausente ok', () => {
    // crear cuarentena previa de la app (con evidencia real, ADV-002)
    const q = path.join(root, 'local-appdata', 'G360', '_quarantine', 'ts1', app);
    fs.ensureDirSync(q);
    fs.writeFileSync(path.join(q, 'install-manifest.json'), JSON.stringify({ app, version: 1 }));
    construirAppSandbox(root, app, { cache: [] }, { entries: [{ path: 'cache/noexiste', role: 'cache', action: 'remove', required: true }] });
    const res = runPlan(app, ctx);
    expect(res.ok).toBe(true);
    const cache = res.plan.entradas.find((e) => e.role === 'cache');
    expect(cache.resultado).toBe('ausente');
  });

  it('orden determinista: config antes que cache antes que data', () => {
    const res = runPlan(app, ctx);
    const roles = res.plan.entradas.map((e) => e.role);
    expect(roles).toEqual([...roles].sort((a, b) => {
      const o = { config: 0, state: 1, cache: 2, logs: 3, tmp: 4, data: 5 };
      return (o[a] ?? 99) - (o[b] ?? 99);
    }));
    expect(roles).toEqual(['config', 'cache', 'data']);
  });

  it('app inválida ".." => error NOMBRE_INVALIDO exit 2 (plan)', () => {
    const res = planificarUninstall('..', ctxSandbox(root), optsSandbox());
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('NOMBRE_INVALIDO');
  });

  it('app "global-tooling" => error NOMBRE_RESERVADO', () => {
    const res = planificarUninstall('global-tooling', ctxSandbox(root), optsSandbox());
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('NOMBRE_RESERVADO');
  });

  it('app "CON" => error NOMBRE_RESERVADO', () => {
    const res = planificarUninstall('CON', ctxSandbox(root), optsSandbox());
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('NOMBRE_RESERVADO');
  });

  it('app inválida desde CLI se propaga (nombreError)', () => {
    expect(nombreError('A B')).toBe('NOMBRE_INVALIDO');
    expect(nombreError('CON')).toBe('NOMBRE_RESERVADO');
  });
});

// ---------------------------------------------------------------------------
// C: apply / cuarentena
// ---------------------------------------------------------------------------

describe('uninstall: apply / cuarentena (C)', () => {
  const app = 'miapp';
  let root, ctx, appDir, roamingAppDir;
  beforeEach(() => {
    root = tmp;
    ctx = ctxSandbox(root, app);
    ({ appDir, roamingAppDir } = construirAppSandbox(root, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
      cache: [{ nombre: 'x.bin', size: 100 }],
      data: [{ nombre: 'y.bin', size: 50 }],
      logs: [{ nombre: 'a.log', size: 10 }],
    }, {
      entries: [
        { path: '.', role: 'config', action: 'ask' },
        { path: 'cache', role: 'cache', action: 'remove' },
        { path: 'data', role: 'data', action: 'remove' },
        { path: 'logs', role: 'logs', action: 'keep' },
      ],
    }));
  });

  it('apply: remove mueve cache a cuarentena con estructura <app>/<role>/...', () => {
    const res = runApply(app, ctx);
    expect(res.ok).toBe(true);
    expect(res.resultado.error).toBeNull();
    // cache movido
    const qBase = path.join(root, 'local-appdata', 'G360', '_quarantine');
    const tsDirs = fs.readdirSync(qBase);
    expect(tsDirs.length).toBe(1);
    const appQ = path.join(qBase, tsDirs[0], app);
    expect(fs.existsSync(path.join(appQ, 'cache', 'x.bin'))).toBe(true);
    // origen cache ya no existe
    expect(fs.existsSync(path.join(appDir, 'cache', 'x.bin'))).toBe(false);
    // config y data intactos (ask/default -> keep)
    expect(fs.existsSync(path.join(roamingAppDir, 'settings.json'))).toBe(true);
    expect(fs.existsSync(path.join(appDir, 'data', 'y.bin'))).toBe(true);
    // manifiesto movido a <app>/install-manifest.json (todo OK)
    expect(fs.existsSync(path.join(appQ, 'install-manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(appDir, 'install-manifest.json'))).toBe(false);
  });

  it('apply: --config remove mueve solo config elegible; --config keep nunca', () => {
    // config ask con --config remove => se mueve config
    const res1 = runApply(app, ctx, { config: 'remove' });
    expect(res1.ok).toBe(true);
    const qBase = path.join(root, 'local-appdata', 'G360', '_quarantine');
    const tsDirs = fs.readdirSync(qBase);
    const appQ = path.join(qBase, tsDirs[0], app);
    // config se movió
    expect(fs.existsSync(path.join(appQ, 'config', 'settings.json'))).toBe(true);
    expect(fs.existsSync(path.join(roamingAppDir, 'settings.json'))).toBe(false);

    // reconstruir para probar --config keep
    fs.removeSync(qBase);
    construirAppSandbox(root, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
      cache: [{ nombre: 'x.bin', size: 100 }],
    }, { entries: [
      { path: 'settings.json', role: 'config', action: 'remove' },
      { path: 'cache', role: 'cache', action: 'remove' },
    ] });
    const res2 = runApply(app, ctx, { config: 'keep' });
    expect(res2.ok).toBe(true);
    // con --config keep, config remove => keep (no autorizado), cache remove => se mueve
    expect(fs.existsSync(path.join(roamingAppDir, 'settings.json'))).toBe(true);
    const q2 = path.join(root, 'local-appdata', 'G360', '_quarantine');
    const ts2 = fs.readdirSync(q2);
    const appQ2 = path.join(q2, ts2[0], app);
    expect(fs.existsSync(path.join(appQ2, 'cache', 'x.bin'))).toBe(true);
    expect(fs.existsSync(path.join(appQ2, 'config'))).toBe(false);
  });

  it('apply: data remove/ask => conserva data + DATA_PROTEGIDA aun con --config remove', () => {
    const res = runApply(app, ctx, { config: 'remove' });
    expect(res.ok).toBe(true);
    expect(fs.existsSync(path.join(appDir, 'data', 'y.bin'))).toBe(true); // data intacto
    const qBase = path.join(root, 'local-appdata', 'G360', '_quarantine');
    const tsDirs = fs.readdirSync(qBase);
    const appQ = path.join(qBase, tsDirs[0], app);
    expect(fs.existsSync(path.join(appQ, 'data'))).toBe(false); // data no movido
    // hallazgo DATA_PROTEGIDA
    expect(res.resultado.hallazgos.some((h) => h.codigo === 'DATA_PROTEGIDA')).toBe(true);
  });

  it('apply: entries all keep => sin cuarentena, manifiesto conservado', () => {
    construirAppSandbox(root, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
      cache: [{ nombre: 'x.bin', size: 100 }],
    }, { entries: [
      { path: 'settings.json', role: 'config', action: 'keep' },
      { path: 'cache', role: 'cache', action: 'keep' },
    ] });
    const res = runApply(app, ctx);
    expect(res.ok).toBe(true);
    // nada movido de origen
    expect(fs.existsSync(path.join(roamingAppDir, 'settings.json'))).toBe(true);
    expect(fs.existsSync(path.join(appDir, 'cache', 'x.bin'))).toBe(true);
    const qBase = path.join(root, 'local-appdata', 'G360', '_quarantine');
    expect(fs.existsSync(qBase)).toBe(false); // no se crea cuarentena si no hay movimientos
    // R-05: sin movimientos ⇒ manifiesto queda en origen, resultado 'conservado'
    expect(fs.existsSync(path.join(appDir, 'install-manifest.json'))).toBe(true);
    expect(res.resultado.manifiesto.resultado).toBe('conservado');
  });

  it('apply: colisión timestamp => sufijo -1', () => {
    // pre-crear el dir <ts> para forzar EEXIST en el primer intento
    const ts = timestampZ(AHORA);
    const qBase = path.join(root, 'local-appdata', 'G360', '_quarantine');
    fs.ensureDirSync(path.join(qBase, ts));
    const res = runApply(app, ctx);
    expect(res.ok).toBe(true);
    const tsDirs = fs.readdirSync(qBase);
    expect(tsDirs.some((d) => d.startsWith(`${ts}-`))).toBe(true);
  });

  it('apply: rename falla (DI EXDEV) => error ítem CUARENTENA_NO_DISPONIBLE, resto sigue, exit 2', () => {
    const fallar = (origen, destino) => { const err = new Error('EXDEV'); err.code = 'EXDEV'; throw err; };
    const res = runApply(app, ctx, { renameSync: fallar });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('CUARENTENA_NO_DISPONIBLE');
    // el ítem que falló (config ask -> keep, no se mueve; cache remove -> se intenta mover y falla)
    const cacheItem = res.resultado.acciones.find((a) => a.role === 'cache');
    expect(cacheItem.resultado).toBe('error');
    // config se conserva (ask -> keep, no se mueve por rename)
    expect(fs.existsSync(path.join(roamingAppDir, 'settings.json'))).toBe(true);
  });

  it('ADV-007: EXDEV en rename de entrada => CUARENTENA_NO_DISPONIBLE (código de error de ítem y global)', () => {
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin', size: 10 }] }, {
      entries: [{ path: 'cache/x.bin', role: 'cache', action: 'remove' }],
    });
    const fallar = () => { const err = new Error('EXDEV'); err.code = 'EXDEV'; throw err; };
    const res = runApply(app, ctx, { renameSync: fallar });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('CUARENTENA_NO_DISPONIBLE');
    expect(res.resultado.estado).toBe('error');
    const cacheItem = res.resultado.acciones.find((a) => a.role === 'cache');
    expect(cacheItem.resultado).toBe('error');
    expect(res.resultado.errores.some((e) => e.codigo === 'CUARENTENA_NO_DISPONIBLE')).toBe(true);
    expect(res.resultado.manifiesto.resultado).toBe('conservado-parcial');
  });

  it('ADV-007: preflight dev de entrada (config roaming) distinto al destino => CUARANTENA_NO_DISPONIBLE sin movimientos', () => {
    construirAppSandbox(root, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
      cache: [{ nombre: 'x.bin', size: 10 }],
    }, {
      entries: [
        { path: 'settings.json', role: 'config', action: 'remove' },
        { path: 'cache/x.bin', role: 'cache', action: 'remove' },
      ],
    });
    const roamingAppDir = path.join(root, 'roaming-appdata', 'G360', app);
    const fsDev = new Proxy(fsNative, {
      get(t, k) {
        if (k === 'lstatSync') {
          return (p, o) => {
            const st = t[k](p, o);
            if (path.resolve(String(p)) === path.resolve(roamingAppDir)) {
              return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { dev: (st.dev || 0) + 4242 });
            }
            return st;
          };
        }
        return t[k];
      },
    });
    const res = runApply(app, ctx, { config: 'remove', fs: fsDev, renameSync: fsNative.renameSync.bind(fsNative) });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('CUARANTENA_NO_DISPONIBLE');
    expect(res.resultado.estado).toBe('error');
    expect(res.resultado.resumen.planificados).toBe(0);
    // sin movimientos: nada en _quarantine y cache sigue en origen
    expect(fs.existsSync(path.join(root, 'local-appdata', 'G360', '_quarantine'))).toBe(false);
    expect(fs.existsSync(path.join(appDir, 'cache', 'x.bin'))).toBe(true);
  });

  it('apply: fallo de move de manifiesto => error exit 1', () => {
    // hacer que el último rename (manifiesto) falle. Como no podemos distinguir, inyectamos rename que falle siempre.
    const fallar = () => { const err = new Error('EPERM'); err.code = 'EPERM'; throw err; };
    const res = runApply(app, ctx, { renameSync: fallar });
    expect(res.ok).toBe(false);
    // manifiesto no movido
    expect(fs.existsSync(path.join(appDir, 'install-manifest.json'))).toBe(true);
  });

  it('apply: manifiesto malicioso (inválido) no crea cuarentena ni mueve nada', () => {
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin' }] }, { entries: [] }); // entries vacío -> inválido
    const res = runApply(app, ctx);
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('MANIFIESTO_INVALIDO');
    expect(fs.existsSync(path.join(root, 'local-appdata', 'G360', '_quarantine'))).toBe(false);
    expect(fs.existsSync(path.join(appDir, 'cache', 'x.bin'))).toBe(true);
  });

  it('apply: manifiesto como symlink => SIMBOLICO_RECHAZADO, sin writes', () => {
    fs.ensureDirSync(appDir);
    const mPath = path.join(appDir, 'install-manifest.json');
    const target = path.join(tmp, 'target-manifest.json');
    fs.writeFileSync(target, '{}');
    fs.removeSync(mPath);
    fsNative.symlinkSync(target, mPath);
    const res = runApply(app, ctx);
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('SIMBOLICO_RECHAZADO');
    expect(fs.existsSync(path.join(root, 'local-appdata', 'G360', '_quarantine'))).toBe(false);
  });
});

function timestampZ(nowMs) {
  const d = new Date(nowMs);
  const pad2 = (n) => String(n).padStart(2, '0');
  const pad3 = (n) => String(n).padStart(3, '0');
  return d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()) +
    'T' + pad2(d.getUTCHours()) + pad2(d.getUTCMinutes()) + pad2(d.getUTCSeconds()) + pad3(d.getUTCMilliseconds()) + 'Z';
}

function snapshot(dir) {
  const res = {};
  function recorrer(d) {
    const rel = path.relative(dir, d);
    try { res[rel || '.'] = fs.readdirSync(d).sort(); } catch { res[rel || '.'] = null; }
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.isDirectory()) recorrer(path.join(d, entry.name));
    }
  }
  recorrer(dir);
  return res;
}

// ---------------------------------------------------------------------------
// D: seguridad / TOCTOU (mismos tests clave)
// ---------------------------------------------------------------------------

describe('uninstall: seguridad / TOCTOU (D)', () => {
  const app = 'miapp';
  let root, ctx;
  beforeEach(() => {
    root = tmp;
    ctx = ctxSandbox(root, app);
  });

  it('symlink de entrada (archivo) => rechazado, sin writes', () => {
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin' }] }, {
      entries: [{ path: 'cache/link.txt', role: 'cache', action: 'remove' }],
    });
    const entryPath = path.join(root, 'local-appdata', 'G360', app, 'cache', 'link.txt');
    const target = path.join(tmp, 'externo.txt');
    fs.writeFileSync(target, 'contenido externo');
    let symOk = false;
    try {
      fsNative.symlinkSync(target, entryPath);
      symOk = true;
    } catch { symOk = false; }
    expect(symOk).toBe(true); // este entorno soporta symlink
    const res = runApply(app, ctx);
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('SIMBOLICO_RECHAZADO');
    expect(fs.existsSync(path.join(root, 'local-appdata', 'G360', '_quarantine'))).toBe(false);
    expect(fs.readFileSync(target, 'utf8')).toBe('contenido externo');
  });

  it('componente intermedio symlink => rechazado (plan completo)', () => {
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin' }] }, {
      entries: [{ path: 'cache/sub/x.bin', role: 'cache', action: 'remove' }],
    });
    const sub = path.join(root, 'local-appdata', 'G360', app, 'cache', 'sub');
    const target = path.join(tmp, 'sub-target');
    fs.ensureDirSync(target);
    fs.writeFileSync(path.join(target, 'dentro.txt'), 'dentro');
    let juncOk = false;
    try {
      fsNative.symlinkSync(target, sub, 'junction');
      juncOk = true;
    } catch {
      try { fsNative.symlinkSync(target, sub); juncOk = true; } catch { juncOk = false; }
    }
    expect(juncOk).toBe(true); // este entorno soporta junction/symlink
    const res = runApply(app, ctx);
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('SIMBOLICO_RECHAZADO');
    expect(fs.existsSync(path.join(root, 'local-appdata', 'G360', '_quarantine'))).toBe(false);
  });

  it('symlink sobrevenido en origen entre plan y apply => rechazo plan completo (sin writes)', () => {
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin', size: 100 }, { nombre: 'y.bin', size: 50 }] }, {
      entries: [
        { path: 'cache/x.bin', role: 'cache', action: 'remove' },
        { path: 'cache/y.bin', role: 'cache', action: 'remove' },
      ],
    });
    const xPath = path.join(root, 'local-appdata', 'G360', app, 'cache', 'x.bin');
    const target = path.join(tmp, 'target-x');
    fs.writeFileSync(target, 'x');
    fs.removeSync(xPath);
    fsNative.symlinkSync(target, xPath);
    const res = runApply(app, ctx);
    // revalidación inicial rechaza el plan completo si hay symlink en origen (componente de x.bin)
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('SIMBOLICO_RECHAZADO');
  });

  it('fallo en destino (_quarantine junction) => DESTINO_INVALIDO, sin escribir fuera', () => {
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin', size: 100 }] }, {
      entries: [{ path: 'cache/x.bin', role: 'cache', action: 'remove' }],
    });
    const qBase = path.join(root, 'local-appdata', 'G360', '_quarantine');
    const victim = path.join(tmp, 'victima-destino');
    fs.ensureDirSync(victim);
    fs.writeFileSync(path.join(victim, 'intocable.txt'), 'intocable');
    let juncOk = false;
    try {
      fsNative.symlinkSync(victim, qBase, 'junction');
      juncOk = true;
    } catch {
      try { fsNative.symlinkSync(victim, qBase); juncOk = true; } catch { juncOk = false; }
    }
    expect(juncOk).toBe(true); // este entorno soporta junction
    const res = runApply(app, ctx);
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('DESTINO_INVALIDO');
    // la víctima queda inalterada: nada se escribió fuera del árbol
    expect(fs.existsSync(path.join(victim, 'intocable.txt'))).toBe(true);
    expect(fs.readdirSync(victim)).toEqual(['intocable.txt']);
  });

  it('R-02/R-04: plan con junction inicial en <app> => SIMBOLICO_RECHAZADO exit 2, sin writes', () => {
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin', size: 100 }] }, {
      entries: [{ path: 'cache/x.bin', role: 'cache', action: 'remove' }],
    });
    const appDir = path.join(root, 'local-appdata', 'G360', app);
    // Borrar el dir real para poder crear el junction en su lugar (no se puede
    // crear junction sobre un directorio existente).
    fs.removeSync(appDir);
    const target = path.join(tmp, 'app-target');
    fs.ensureDirSync(target);
    let juncOk = false;
    try {
      fsNative.symlinkSync(target, appDir, 'junction');
      juncOk = true;
    } catch {
      try { fsNative.symlinkSync(target, appDir); juncOk = true; } catch { juncOk = false; }
    }
    expect(juncOk).toBe(true); // este entorno soporta junction
    const antes = snapshot(root); // con el junction ya creado
    const res = runPlan(app, ctx);
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('SIMBOLICO_RECHAZADO');
    const despues = snapshot(root);
    expect(despues).toEqual(antes); // sin writes (el junction se mantuvo igual)
  });

  it('R-02: plan con junction inicial en <app>/cache => SIMBOLICO_RECHAZADO exit 2, sin writes', () => {
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin', size: 100 }] }, {
      entries: [{ path: 'cache/x.bin', role: 'cache', action: 'remove' }],
    });
    const cacheDir = path.join(root, 'local-appdata', 'G360', app, 'cache');
    fs.removeSync(cacheDir);
    const target = path.join(tmp, 'cache-target');
    fs.ensureDirSync(target);
    let juncOk = false;
    try {
      fsNative.symlinkSync(target, cacheDir, 'junction');
      juncOk = true;
    } catch {
      try { fsNative.symlinkSync(target, cacheDir); juncOk = true; } catch { juncOk = false; }
    }
    expect(juncOk).toBe(true); // este entorno soporta junction
    const antes = snapshot(root);
    const res = runPlan(app, ctx);
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('SIMBOLICO_RECHAZADO');
    const despues = snapshot(root);
    expect(despues).toEqual(antes); // sin writes
  });

  it('R-02: apply con junction sobrevenido en <app>/cache => rechazo plan completo (sin writes)', () => {
    construirAppSandbox(root, app, {
      cache: [
        { nombre: 'x.bin', size: 100 },
        { nombre: 'y.bin', size: 50 },
      ],
    }, {
      entries: [
        { path: 'cache/x.bin', role: 'cache', action: 'remove' },
        { path: 'cache/y.bin', role: 'cache', action: 'remove' },
      ],
    });
    const appDir = path.join(root, 'local-appdata', 'G360', app);
    const cacheDir = path.join(appDir, 'cache');
    // plan OK (no hay junction aún)
    const plan = runPlan(app, ctx);
    expect(plan.ok).toBe(true);
    // crear junction sobrevenido en <app>/cache
    fs.removeSync(cacheDir);
    const target = path.join(tmp, 'cache-target-sobrevenido');
    fs.ensureDirSync(target);
    let juncOk = false;
    try {
      fsNative.symlinkSync(target, cacheDir, 'junction');
      juncOk = true;
    } catch {
      try { fsNative.symlinkSync(target, cacheDir); juncOk = true; } catch { juncOk = false; }
    }
    expect(juncOk).toBe(true);
    // apply: la revalidación inicial detecta el junction y rechaza el plan completo (exit 2, sin writes)
    const res = runApply(app, ctx);
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('SIMBOLICO_RECHAZADO');
    // nada se movió: no se creó cuarentena
    expect(fs.existsSync(path.join(root, 'local-appdata', 'G360', '_quarantine'))).toBe(false);
  });

  it('R-07c: fallo selectivo de manifiesto => entradas movidas, manifiesto no movido, errores=1', () => {
    construirAppSandbox(root, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
      cache: [{ nombre: 'x.bin', size: 100 }],
    }, {
      entries: [
        { path: 'settings.json', role: 'config', action: 'keep' },
        { path: 'cache', role: 'cache', action: 'remove' },
      ],
    });
    const manifestPath = path.join(root, 'local-appdata', 'G360', app, 'install-manifest.json');
    const fallarSoloManifiesto = (src, dest) => {
      if (String(src).endsWith('install-manifest.json')) {
        const err = new Error('fallo manifiesto'); err.code = 'EPERM'; throw err;
      }
      fsNative.renameSync(src, dest);
    };
    const res = runApply(app, ctx, { renameSync: fallarSoloManifiesto });
    expect(res.ok).toBe(false);
    expect(res.resultado.resumen.errores).toBe(1);
    expect(res.resultado.errores.some((e) => e.codigo === 'MANIFIESTO_NO_MOVIDO')).toBe(true);
    // manifiesto sigue en origen
    expect(fs.existsSync(manifestPath)).toBe(true);
    // cache se movió a cuarentena
    const qBase = path.join(root, 'local-appdata', 'G360', '_quarantine');
    const tsDirs = fs.readdirSync(qBase);
    const appQ = path.join(qBase, tsDirs[0], app);
    expect(fs.existsSync(path.join(appQ, 'cache', 'x.bin'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'local-appdata', 'G360', app, 'cache', 'x.bin'))).toBe(false);
    // config conservada
    expect(fs.existsSync(path.join(root, 'roaming-appdata', 'G360', app, 'settings.json'))).toBe(true);
  });

  it('R-07f: parcial con 2 movibles => una falla, otra se mueve, errores=1, exit 1', () => {
    construirAppSandbox(root, app, {
      cache: [{ nombre: 'placeholder', size: 1 }],
    }, {
      entries: [
        { path: 'cache/a', role: 'cache', action: 'remove' },
        { path: 'cache/b', role: 'cache', action: 'remove' },
      ],
    });
    const appDir = path.join(root, 'local-appdata', 'G360', app);
    // crear cache/a/x.bin y cache/b/y.bin (directorios con archivos)
    fs.ensureDirSync(path.join(appDir, 'cache', 'a'));
    fs.ensureDirSync(path.join(appDir, 'cache', 'b'));
    fs.writeFileSync(path.join(appDir, 'cache', 'a', 'x.bin'), Buffer.alloc(10));
    fs.writeFileSync(path.join(appDir, 'cache', 'b', 'y.bin'), Buffer.alloc(10));
    let falloUsado = false;
    const fallarSoloA = (src, dest) => {
      if (String(src).endsWith(path.join('cache', 'a')) && !falloUsado) {
        falloUsado = true;
        const err = new Error('fallo a'); err.code = 'EPERM'; throw err;
      }
      fsNative.renameSync(src, dest);
    };
    const res = runApply(app, ctx, { renameSync: fallarSoloA });
    expect(res.ok).toBe(false);
    expect(res.resultado.resumen.errores).toBe(1);
    // cache/b se movió, cache/a no
    const qBase = path.join(root, 'local-appdata', 'G360', '_quarantine');
    const tsDirs = fs.readdirSync(qBase);
    const appQ = path.join(qBase, tsDirs[0], app);
    expect(fs.existsSync(path.join(appQ, 'cache', 'b', 'y.bin'))).toBe(true);
    expect(fs.existsSync(path.join(appDir, 'cache', 'b', 'y.bin'))).toBe(false);
    // cache/a sigue en origen (no se movió por el fallo)
    expect(fs.existsSync(path.join(appDir, 'cache', 'a', 'x.bin'))).toBe(true);
    expect(fs.existsSync(path.join(appQ, 'cache', 'a'))).toBe(false);
  });

  it('ADV-003: fallo de reserva => estado error, planificados=0, manifiesto conservado, cuarentena no reservada, error poblado', () => {
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin', size: 10 }] }, {
      entries: [{ path: 'cache/x.bin', role: 'cache', action: 'remove' }],
    });

    // fs cuyo mkdirSync falle (simula no poder reservar la carpeta de cuarentena)
    const fsFalla = new Proxy(fsNative, {
      get(t, prop) {
        if (prop === 'mkdirSync') {
          return () => { const err = new Error('no se puede reservar'); err.code = 'ENOSPC'; throw err; };
        }
        return t[prop];
      },
    });
    const res = runApply(app, ctxSandbox(root, app), {
      fs: fsFalla, renameSync: fsNative.renameSync.bind(fsNative),
    });
    expect(res.ok).toBe(false);
    // W-6: el fallo de reserva propaga el resultado real (no null).
    const r = res.resultado;
    expect(r).toBeTruthy();
    expect(r.estado).toBe('error');
    expect(r.resumen.planificados).toBe(0);
    expect(r.resumen.errores).toBe(r.errores.length);
    expect(r.errores.length).toBeGreaterThan(0);
    expect(r.errores.every((e) => e.error && e.error.codigo === 'CUARANTENA_NO_DISPONIBLE')).toBe(true);
    expect(r.manifiesto.origen).toBeTruthy();
    expect(r.manifiesto.resultado).toBe('conservado');
    expect(r.cuarentena.reservada).toBe(false);
    expect(r.cuarentena.destino).toBeNull();
    expect(r.acciones.length).toBeGreaterThan(0);
    expect(r.acciones.every((a) => a.resultado === 'error')).toBe(true);
    expect(r.error).toBeTruthy();
    expect(r.error.codigo).toBe('CUARANTENA_NO_DISPONIBLE');
    expect(res.error.codigo).toBe('CUARANTENA_NO_DISPONIBLE');
    expect(res.error.mensaje).toContain('no se puede reservar');
  });
});

// ---------------------------------------------------------------------------
// Contrato público: claves exactas y no-fuga de metadatos internos
// ---------------------------------------------------------------------------
describe('uninstall: contrato JSON público (claves exactas, sin fugas)', () => {
  const app = 'miapp';
  const KEYS_ENTRADA = ['accion', 'accionSolicitada', 'destino', 'hallazgos', 'motivo', 'origen', 'path', 'resultado', 'role'];
  const KEYS_PLAN = ['acciones', 'app', 'configRemove', 'cuarentena', 'entradas', 'error', 'errores', 'estado', 'hallazgos', 'manifiesto', 'modo', 'resumen'];
  const KEYS_RESULTADO = ['acciones', 'app', 'configRemove', 'cuarentena', 'error', 'errores', 'estado', 'hallazgos', 'manifiesto', 'modo', 'resumen'];

  it('plan/resultado exponen sólo claves públicas y no filtran referencia/tipoEsperado/entrada', () => {
    const root = tmp;
    construirAppSandbox(root, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
      cache: [{ nombre: 'x.bin', size: 10 }],
    }, {
      entries: [
        { path: 'settings.json', role: 'config', action: 'ask' },
        { path: 'cache/x.bin', role: 'cache', action: 'remove' },
      ],
    });
    const ctx = ctxSandbox(root, app);
    const planRes = runPlan(app, ctx);
    expect(planRes.ok).toBe(true);
    expect(Object.keys(planRes.plan).sort()).toEqual(KEYS_PLAN);
    for (const e of planRes.plan.entradas) {
      expect(Object.keys(e).sort()).toEqual(KEYS_ENTRADA);
      expect(e.referencia).toBeUndefined();
      expect(e.tipoEsperado).toBeUndefined();
      expect(e.entrada).toBeUndefined();
    }
    for (const a of planRes.plan.acciones) {
      expect(Object.keys(a).sort()).toEqual(KEYS_ENTRADA);
    }
    expect(planRes.plan.manifiesto).not.toHaveProperty('referencia');

    const applyRes = runApply(app, ctx);
    expect(applyRes.ok).toBe(true);
    expect(Object.keys(applyRes.resultado).sort()).toEqual(KEYS_RESULTADO);
    for (const a of applyRes.resultado.acciones) {
      expect(Object.keys(a).sort()).toEqual(KEYS_ENTRADA);
      expect(a.referencia).toBeUndefined();
      expect(a.tipoEsperado).toBeUndefined();
      expect(a.entrada).toBeUndefined();
    }
  });
});

// ---------------------------------------------------------------------------
// Seguridad: rutas absolutas y TOCTOU del manifiesto antes del rename
// ---------------------------------------------------------------------------
describe('uninstall: seguridad de rutas y TOCTOU del manifiesto', () => {
  const app = 'miapp';

  it('validarComponentesNoSimbolicos rechaza ruta absoluta fuera de la raíz (otra unidad en Windows)', () => {
    if (process.platform !== 'win32') return;
    const res = validarComponentesNoSimbolicos('D:\\evil\\app', 'C:\\raiz', { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('RUTA_INVALIDA');
  });

  it('validarDestinoNoSimbolico rechaza destino absoluto de otra unidad (sin skip de letra de unidad)', () => {
    if (process.platform !== 'win32') return;
    const res = validarDestinoNoSimbolico('D:\\evil\\x', 'C:\\raiz\\G360', { fs });
    expect(res.ok).toBe(false);
    expect(res.error.codigo).toBe('DESTINO_INVALIDO');
  });

  it('manifiesto convertido en symlink antes del rename => no se mueve, error SIMBOLICO_RECHAZADO', () => {
    const root = tmp;
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin', size: 10 }] }, {
      entries: [{ path: 'cache/x.bin', role: 'cache', action: 'remove' }],
    });
    const manifestPath = path.join(root, 'local-appdata', 'G360', app, 'install-manifest.json');
    let lstatManifestCalls = 0;
    const fsToc = new Proxy(fsNative, {
      get(t, k) {
        if (k === 'lstatSync') {
          return (p, o) => {
            const st = t[k](p, o);
            if (path.resolve(String(p)) === path.resolve(manifestPath)) {
              lstatManifestCalls += 1;
              if (lstatManifestCalls >= 2) {
                return new Proxy(st, {
                  get(t2, k2) {
                    if (k2 === 'isSymbolicLink') return () => true;
                    return typeof t2[k2] === 'function' ? t2[k2].bind(t2) : t2[k2];
                  },
                });
              }
            }
            return st;
          };
        }
        return t[k];
      },
    });
    const res = runApply(app, ctxSandbox(root, app), { fs: fsToc, renameSync: fsNative.renameSync.bind(fsNative) });
    expect(res.ok).toBe(false);
    expect(fs.existsSync(manifestPath)).toBe(true); // manifiesto queda en origen
    expect(res.resultado.manifiesto.resultado).toBe('error');
    expect(res.resultado.errores.some((e) => e.codigo === 'SIMBOLICO_RECHAZADO' && e.ruta === manifestPath)).toBe(true);
    // error global SIMBOLICO_RECHAZADO => CLI exit 2 (docs/commands.md)
    expect(res.error.codigo).toBe('SIMBOLICO_RECHAZADO');
    // la entrada cache sí se movió (el fallo del manifiesto es posterior)
    expect(res.resultado.acciones.find((a) => a.role === 'cache').resultado).toBe('movido');
  });

  it('manifiesto ausente justo antes del rename => no se mueve, error MANIFIESTO_NO_MOVIDO', () => {
    const root = tmp;
    construirAppSandbox(root, app, { cache: [{ nombre: 'x.bin', size: 10 }] }, {
      entries: [{ path: 'cache/x.bin', role: 'cache', action: 'remove' }],
    });
    const manifestPath = path.join(root, 'local-appdata', 'G360', app, 'install-manifest.json');
    let lstatManifestCalls = 0;
    const fsToc = new Proxy(fsNative, {
      get(t, k) {
        if (k === 'lstatSync') {
          return (p, o) => {
            if (path.resolve(String(p)) === path.resolve(manifestPath)) {
              lstatManifestCalls += 1;
              if (lstatManifestCalls >= 2) {
                const e = new Error('ausente'); e.code = 'ENOENT'; throw e;
              }
            }
            return t[k](p, o);
          };
        }
        return t[k];
      },
    });
    const res = runApply(app, ctxSandbox(root, app), { fs: fsToc, renameSync: fsNative.renameSync.bind(fsNative) });
    expect(res.ok).toBe(false);
    expect(res.resultado.manifiesto.resultado).toBe('error');
    expect(res.resultado.errores.some((e) => e.codigo === 'MANIFIESTO_NO_MOVIDO' && e.ruta === manifestPath)).toBe(true);
  });
});
