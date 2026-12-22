/**
 * @file src/lib/hygiene/hygiene.test.js
 * @description Tests de higiene de appdata: paths, inventory, sweep y rotación
 * JSONL. Usa fs.mkdtemp para no tocar rutas reales (F-16). Sin vi.mock('fs').
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import fsNative from 'node:fs';
import path from 'path';
import os from 'node:os';

import {
  appId,
  appOfId,
  vendorOf,
  isValidSlug,
  nombreError,
  resolveRolePath,
  resolveGlobalToolingRoots,
  isWithin,
  SWEEP_ROLES,
  APP_ROLES,
  GLOBAL_TOOLING_ROOTS,
} from './paths.js';
import {
  crearReloj,
  edadDias,
  listarArchivosRegulares,
  evaluarRol,
  evaluarGlobalTooling,
} from './inventory.js';
import {
  planSweep,
  applySweep,
  sweep,
  planArchivosRol,
  appendAuditLog,
  rotatedName,
  listarRotadosViejos,
  acquireLock,
} from './maintenance.js';

const MEGABYTE = 1024 * 1024;
const DIA_MS = 24 * 60 * 60 * 1000;

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-hygiene-'));
});
afterEach(async () => {
  await fs.remove(tmp);
});

const AHORA = Date.now();

// Helper: setea mtime. Node espera segundos o Date (no ms crudos).
function trySetMtime(full, mtimeMs) {
  fs.utimesSync(full, new Date(mtimeMs), new Date(mtimeMs));
}

function escribirArchivos(dir, archivos) {
  // archivos: [{nombre, size, mtimoDs}] donde mtimoDs es días atrás desde AHORA
  fs.ensureDirSync(dir);
  for (const a of archivos) {
    const full = path.join(dir, a.nombre);
    const contenido = Buffer.alloc(a.size, 0);
    fs.writeFileSync(full, contenido);
    const mtime = AHORA - a.mtimoDs * DIA_MS;
    trySetMtime(full, mtime);
  }
}

// ---------------------------------------------------------------------------
// paths
// ---------------------------------------------------------------------------

describe('paths: ID y slug', () => {
  it('appId es g360/<app>', () => {
    expect(appId('mi-app')).toBe('g360/mi-app');
  });
  it('vendorOf/appOfId', () => {
    expect(vendorOf('g360/mi-app')).toBe('g360');
    expect(appOfId('g360/mi-app')).toBe('mi-app');
  });
  it('slugs válidos e inválidos', () => {
    expect(isValidSlug('app')).toBe(true);
    expect(isValidSlug('app.v1')).toBe(true);
    expect(isValidSlug('app-1')).toBe(true);
    expect(isValidSlug('app_1')).toBe(true);
    expect(isValidSlug('')).toBe(false);
    expect(isValidSlug('..')).toBe(false);
    expect(isValidSlug('a/b')).toBe(false);
    expect(isValidSlug('a\\b')).toBe(false);
    expect(isValidSlug('-app')).toBe(false);
    expect(isValidSlug('app ')).toBe(false);
  });
  it('nombres reservados Windows son NOMBRE_RESERVADO', () => {
    expect(nombreError('CON')).toBe('NOMBRE_RESERVADO');
    expect(nombreError('con')).toBe('NOMBRE_RESERVADO');
    expect(nombreError('COM1')).toBe('NOMBRE_RESERVADO');
    expect(nombreError('LPT9')).toBe('NOMBRE_RESERVADO');
    expect(nombreError('NUL')).toBe('NOMBRE_RESERVADO');
    expect(nombreError('app-valido')).toBeNull();
  });
  it('nombre con .. o vacío es NOMBRE_INVALIDO', () => {
    expect(nombreError('..')).toBe('NOMBRE_INVALIDO');
    expect(nombreError('a..b')).toBe('NOMBRE_INVALIDO');
    expect(nombreError('')).toBe('NOMBRE_INVALIDO');
    expect(nombreError('a/b')).toBe('NOMBRE_INVALIDO');
  });
});

// ---------------------------------------------------------------------------
// roles / raíces
// ---------------------------------------------------------------------------

describe('paths: raíces y roles', () => {
  const env = { APPDATA: 'C:\\Users\\u\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };
  let originalEnv;
  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.APPDATA = env.APPDATA;
    process.env.LOCALAPPDATA = env.LOCALAPPDATA;
  });
  afterEach(() => {
    process.env = originalEnv;
  });

  it('resolveRolePath real: config roaming, resto local', () => {
    expect(resolveRolePath({ mode: 'real', app: 'miapp', rol: 'config' }))
      .toBe('C:\\Users\\u\\AppData\\Roaming\\G360\\miapp');
    expect(resolveRolePath({ mode: 'real', app: 'miapp', rol: 'cache' }))
      .toBe('C:\\Users\\u\\AppData\\Local\\G360\\miapp\\cache');
    expect(resolveRolePath({ mode: 'real', app: 'miapp', rol: 'tmp' }))
      .toBe('C:\\Users\\u\\AppData\\Local\\G360\\miapp\\tmp');
  });

  it('sin APPDATA => config null (sin fallback a home, F-01)', () => {
    delete process.env.APPDATA;
    expect(resolveRolePath({ mode: 'real', app: 'miapp', rol: 'config' })).toBeNull();
  });

  it('sin LOCALAPPDATA => state/cache/logs/tmp/data null', () => {
    delete process.env.LOCALAPPDATA;
    expect(resolveRolePath({ mode: 'real', app: 'miapp', rol: 'cache' })).toBeNull();
    expect(resolveRolePath({ mode: 'real', app: 'miapp', rol: 'state' })).toBeNull();
  });

  it('resolveRolePath sandbox: layout bajo --root', () => {
    const root = path.join(tmp, 'sandbox');
    expect(resolveRolePath({ mode: 'sandbox', root, app: 'miapp', rol: 'config' }))
      .toBe(path.join(root, 'roaming-appdata', 'G360', 'miapp'));
    expect(resolveRolePath({ mode: 'sandbox', root, app: 'miapp', rol: 'logs' }))
      .toBe(path.join(root, 'local-appdata', 'G360', 'miapp', 'logs'));
    expect(resolveRolePath({ mode: 'sandbox', root, app: 'miapp', rol: 'tmp' }))
      .toBe(path.join(root, 'local-appdata', 'G360', 'miapp', 'tmp'));
    expect(resolveRolePath({ mode: 'sandbox', root, app: 'miapp', rol: 'global-tooling' })).toBeNull();
  });

  it('resolveGlobalToolingRoots real son las 4 allowlist bajo home', () => {
    const home = os.homedir();
    const roots = resolveGlobalToolingRoots({ mode: 'real' });
    expect(roots.map((r) => r.label)).toEqual(GLOBAL_TOOLING_ROOTS);
    expect(roots[0].path).toBe(path.join(home, '.agents'));
  });

  it('resolveGlobalToolingRoots sandbox bajo <root>/home', () => {
    const root = path.join(tmp, 'sandbox');
    const roots = resolveGlobalToolingRoots({ mode: 'sandbox', root });
    expect(roots.map((r) => r.label)).toEqual(GLOBAL_TOOLING_ROOTS);
    expect(roots[0].path).toBe(path.join(root, 'home', '.agents'));
  });

  it('isWithin contención', () => {
    expect(isWithin('C:\\a\\b\\c.txt', 'C:\\a\\b')).toBe(true);
    expect(isWithin('C:\\a\\x.txt', 'C:\\a\\b')).toBe(false);
  });

  it('SWEEP_ROLES no incluye config/state/data/global-tooling', () => {
    expect(SWEEP_ROLES.has('cache')).toBe(true);
    expect(SWEEP_ROLES.has('logs')).toBe(true);
    expect(SWEEP_ROLES.has('tmp')).toBe(true);
    expect(SWEEP_ROLES.has('config')).toBe(false);
    expect(SWEEP_ROLES.has('state')).toBe(false);
    expect(SWEEP_ROLES.has('data')).toBe(false);
    expect(SWEEP_ROLES.has('global-tooling')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// inventory: edad y TTL
// ---------------------------------------------------------------------------

describe('inventory: edad y TTL bordes', () => {
  it('edadDias max(0, ...) y mtime futuro no borra', () => {
    expect(edadDias(AHORA - DIA_MS, AHORA)).toBe(1);
    expect(edadDias(AHORA, AHORA)).toBe(0);
    expect(edadDias(AHORA + DIA_MS, AHORA)).toBe(0); // futuro => 0
  });

  it('TTL estricto > : exactamente 30d no vence', () => {
    const hace30d = AHORA - 30 * DIA_MS;
    expect(edadDias(hace30d, AHORA) * DIA_MS > 30 * DIA_MS).toBe(false);
    const hace30dyms = AHORA - 30 * DIA_MS - 1;
    expect(edadDias(hace30dyms, AHORA) * DIA_MS > 30 * DIA_MS).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// inventory: evaluarRol (tamaño, último uso, TTL/tope, tmp huérfanos)
// ---------------------------------------------------------------------------

describe('inventory: evaluarRol', () => {
  it('tamaño y último uso por rol (archivos regulares, no atime)', () => {
    const dir = path.join(tmp, 'cache');
    escribirArchivos(dir, [
      { nombre: 'a.bin', size: 100, mtimoDs: 5 },
      { nombre: 'b.bin', size: 300, mtimoDs: 2 },
    ]);
    const ev = evaluarRol({ rol: 'cache', dirPath: dir, presente: true, nowMs: AHORA });
    expect(ev.tamanoBytes).toBe(400);
    expect(ev.archivos).toBe(2);
    expect(ev.ultimoUso).toBe(new Date(AHORA - 2 * DIA_MS).toISOString());
  });

  it('TTL cache 30d: vencido >30d es candidato; exactamente 30d no', () => {
    const dir = path.join(tmp, 'cache');
    escribirArchivos(dir, [
      { nombre: 'viejo.bin', size: 1000, mtimoDs: 31 },
      { nombre: 'justo.bin', size: 1000, mtimoDs: 30 },
    ]);
    const ev = evaluarRol({ rol: 'cache', dirPath: dir, presente: true, nowMs: AHORA });
    expect(ev.hallazgos.some((h) => h.codigo === 'CACHE_TTL')).toBe(true);
    expect(ev.archivosVencidos.length).toBe(1);
    expect(ev.archivosVencidos[0].ruta).toContain('viejo.bin');
  });

  it('TOPE logs 20MB excedido => hallazgo LOGS_TOPE', () => {
    const dir = path.join(tmp, 'logs');
    escribirArchivos(dir, [
      { nombre: 'a.log', size: 8 * MEGABYTE, mtimoDs: 0 },
      { nombre: 'b.log', size: 8 * MEGABYTE, mtimoDs: 0 },
      { nombre: 'c.log', size: 8 * MEGABYTE, mtimoDs: 0 },
    ]);
    const ev = evaluarRol({ rol: 'logs', dirPath: dir, presente: true, nowMs: AHORA });
    expect(ev.hallazgos.some((h) => h.codigo === 'LOGS_TOPE')).toBe(true);
    expect(ev.tamanoBytes).toBe(24 * MEGABYTE);
  });

  it('tmp huérfanos >24h => TMP_HUERFANO', () => {
    const dir = path.join(tmp, 'tmp');
    escribirArchivos(dir, [
      { nombre: 'huorfano.tmp', size: 50, mtimoDs: 2 },
      { nombre: 'fresco.tmp', size: 50, mtimoDs: 0 },
    ]);
    const ev = evaluarRol({ rol: 'tmp', dirPath: dir, presente: true, nowMs: AHORA });
    expect(ev.hallazgos.some((h) => h.codigo === 'TMP_HUERFANO')).toBe(true);
    expect(ev.archivosVencidos.length).toBe(1);
  });

  it('rol ausente => presente false, sin hallazgos', () => {
    const ev = evaluarRol({ rol: 'cache', dirPath: null, presente: false, nowMs: AHORA });
    expect(ev.presente).toBe(false);
    expect(ev.tamanoBytes).toBe(0);
    expect(ev.hallazgos.length).toBe(0);
  });

  it('directorio vacío => presente true, 0 archivos, sin hallazgos', () => {
    const dir = path.join(tmp, 'vacío');
    fs.ensureDirSync(dir);
    const ev = evaluarRol({ rol: 'cache', dirPath: dir, presente: true, nowMs: AHORA });
    expect(ev.presente).toBe(true);
    expect(ev.archivos).toBe(0);
    expect(ev.ultimoUso).toBeNull();
  });

  it('no sigue symlinks ni junctions (solo archivos regulares)', () => {
    const dir = path.join(tmp, 'cache');
    fs.ensureDirSync(dir);
    fs.writeFileSync(path.join(dir, 'real.txt'), Buffer.alloc(10));
    const target = path.join(tmp, 'externo.txt');
    fs.writeFileSync(target, Buffer.alloc(999));
    fs.symlinkSync(target, path.join(dir, 'link.txt'));
    const ev = evaluarRol({ rol: 'cache', dirPath: dir, presente: true, nowMs: AHORA });
    expect(ev.archivos).toBe(1);
    expect(ev.tamanoBytes).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// evaluarGlobalTooling best-effort
// ---------------------------------------------------------------------------

describe('inventory: evaluarGlobalTooling', () => {
  it('suma tamaños de las 4 raíces allowlist, best-effort', () => {
    const roots = [
      { label: '.agents', path: path.join(tmp, '.agents') },
      { label: '.g360', path: path.join(tmp, '.g360') },
      { label: path.join('.config', 'opencode'), path: path.join(tmp, '.config', 'opencode') },
      { label: path.join('.config', 'kilo'), path: path.join(tmp, '.config', 'kilo') },
    ];
    for (const r of roots) {
      fs.ensureDirSync(r.path);
      fs.writeFileSync(path.join(r.path, 'f.txt'), Buffer.alloc(100));
    }
    const ev = evaluarGlobalTooling({ roots, nowMs: AHORA });
    expect(ev.presente).toBe(true);
    expect(ev.tamanoBytes).toBe(400);
    expect(ev.archivos).toBe(4);
  });

  it('raíz inexistente no rompe (best-effort)', () => {
    const roots = [{ label: '.agents', path: path.join(tmp, 'noexiste') }];
    const ev = evaluarGlobalTooling({ roots, nowMs: AHORA });
    expect(ev.presente).toBe(false);
    expect(ev.tamanoBytes).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// sweep: plan y apply (dry-run, 2da pasada, revalidación, error parcial)
// ---------------------------------------------------------------------------

describe('sweep: planSweep/applySweep', () => {
  function armarRolesConArchivos(base) {
    // crear los dirs de roles para que el sweep los encuentre (y no los borre)
    for (const r of ['config', 'state', 'logs', 'tmp', 'data']) fs.ensureDirSync(path.join(base, r));
    const cacheDir = path.join(base, 'cache');
    fs.ensureDirSync(cacheDir);
    for (let i = 0; i < 3; i++) {
      fs.writeFileSync(path.join(cacheDir, `v${i}.bin`), Buffer.alloc(100));
      trySetMtime(path.join(cacheDir, `v${i}.bin`), AHORA - 31 * DIA_MS);
    }
    for (let i = 0; i < 2; i++) {
      fs.writeFileSync(path.join(cacheDir, `r${i}.bin`), Buffer.alloc(100));
      trySetMtime(path.join(cacheDir, `r${i}.bin`), AHORA);
    }
    return {
      config: { presente: true, dirPath: path.join(base, 'config') },
      state: { presente: true, dirPath: path.join(base, 'state') },
      cache: { presente: true, dirPath: cacheDir },
      logs: { presente: true, dirPath: path.join(base, 'logs') },
      tmp: { presente: true, dirPath: path.join(base, 'tmp') },
      data: { presente: true, dirPath: path.join(base, 'data') },
    };
  }

  it('planSweep solo lectura y solo cache/logs/tmp', () => {
    const roles = armarRolesConArchivos(tmp);
    const plan = planSweep('app', roles, AHORA);
    expect(plan.planned).toBe(3);
    expect(plan.applied).toBe(0);
    expect(plan.errors).toBe(0);
    expect(fs.readdirSync(roles.cache.dirPath).length).toBe(5);
  });

  it('applySweep dry-run no escribe; 2da pasada planea igual (estado no cambia)', () => {
    const roles = armarRolesConArchivos(tmp);
    const plan = planSweep('app', roles, AHORA);
    const aplicado = applySweep(plan, { dryRun: true });
    expect(aplicado.applied).toBe(3);
    expect(aplicado.errors).toBe(0);
    expect(fs.readdirSync(roles.cache.dirPath).length).toBe(5);
    const plan2 = planSweep('app', roles, AHORA);
    expect(plan2.planned).toBe(3);
  });

  it('applySweep real borra vencidos y respeta no-vencidos', () => {
    const roles = armarRolesConArchivos(tmp);
    const plan = planSweep('app', roles, AHORA);
    const aplicado = applySweep(plan, { dryRun: false });
    expect(aplicado.applied).toBe(3);
    expect(aplicado.errors).toBe(0);
    const restantes = fs.readdirSync(roles.cache.dirPath);
    expect(restantes.length).toBe(2);
    expect(restantes).toEqual(expect.arrayContaining(['r0.bin', 'r1.bin']));
  });

  it('revalidación: archivo cambiado entre plan y apply se omite (error parcial continúa)', () => {
    const roles = armarRolesConArchivos(tmp);
    const plan = planSweep('app', roles, AHORA);
    const cambiada = path.join(roles.cache.dirPath, 'v0.bin');
    fs.writeFileSync(cambiada, Buffer.alloc(999));
    trySetMtime(cambiada, AHORA - 31 * DIA_MS);

    const aplicado = applySweep(plan, {
      dryRun: false,
      stat: (ruta) => {
        if (ruta === cambiada) return { size: 999, mtimeMs: AHORA - 31 * DIA_MS };
        const st = fs.lstatSync(ruta);
        return st.isSymbolicLink() ? null : { size: st.size, mtimeMs: st.mtimeMs };
      },
    });
    expect(aplicado.errors).toBe(1);
    expect(aplicado.errorsDetail.some((e) => e.ruta === cambiada && e.error === 'cambiado')).toBe(true);
    const restantes = fs.readdirSync(roles.cache.dirPath).sort();
    expect(restantes).toEqual(expect.arrayContaining(['v0.bin', 'r0.bin', 'r1.bin']));
    expect(restantes.length).toBe(3);
  });

  it('nunca borra directorios ni config/state/data', () => {
    const base = path.join(tmp, 'app2');
    const roles = armarRolesConArchivos(base);
    fs.ensureDirSync(path.join(roles.cache.dirPath, 'subvacío'));
    const plan = planSweep('app', roles, AHORA);
    applySweep(plan, { dryRun: false });
    expect(fs.existsSync(path.join(roles.cache.dirPath, 'subvacío'))).toBe(true);
    expect(fs.existsSync(roles.config.dirPath)).toBe(true);
    expect(fs.existsSync(roles.state.dirPath)).toBe(true);
    expect(fs.existsSync(roles.data.dirPath)).toBe(true);
  });

  it('sweep() combina plan+apply; 2da pasada da 0/0/0', () => {
    const roles = armarRolesConArchivos(tmp);
    const res = sweep('app', roles, AHORA, { dryRun: false });
    expect(res.applied).toBe(3);
    const res2 = sweep('app', roles, AHORA, { dryRun: false });
    expect(res2.planned).toBe(0);
    expect(res2.applied).toBe(0);
    expect(res2.errors).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// planArchivosRol: oldest-first y tope
// ---------------------------------------------------------------------------

describe('planArchivosRol: oldest-first y tope', () => {
  it('elige vencidos primero, luego oldest-first para cumplir tope', () => {
    const archivos = [
      { ruta: 'a', size: 50, mtimeMs: AHORA - 40 * DIA_MS },
      { ruta: 'b', size: 50, mtimeMs: AHORA - 35 * DIA_MS },
      { ruta: 'c', size: 60, mtimeMs: AHORA - 5 * DIA_MS },
      { ruta: 'd', size: 60, mtimeMs: AHORA - 1 * DIA_MS },
    ];
    const plan = planArchivosRol('cache', archivos, AHORA, { maxBytes: 100, maxAgeMs: 30 * DIA_MS });
    expect(plan.map((p) => p.ruta)).toEqual(['a', 'b']);
    expect(plan.length).toBe(2);
  });

  it('mtime futuro no vence', () => {
    const archivos = [{ ruta: 'futuro', size: 10, mtimeMs: AHORA + DIA_MS }];
    const plan = planArchivosRol('cache', archivos, AHORA, { maxBytes: 0, maxAgeMs: 30 * DIA_MS });
    expect(plan.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// rotación JSONL (maintenance.appendAuditLog)
// ---------------------------------------------------------------------------

describe('rotación JSONL: appendAuditLog (maintenance)', () => {
  function archivoConTamaño(dir, nombre, tamañoBytes, mtimeOffsetDias) {
    fs.ensureDirSync(dir);
    const full = path.join(dir, nombre);
    fs.writeFileSync(full, Buffer.alloc(tamañoBytes, 0));
    if (typeof mtimeOffsetDias === 'number') {
      const mtime = AHORA - mtimeOffsetDias * DIA_MS;
      trySetMtime(full, mtime);
    }
    return full;
  }

  it('appende sin rotar si no supera tope ni edad', () => {
    const file = path.join(tmp, 'push-api-audit.jsonl');
    const r = appendAuditLog(file, { a: 1 }, { nowMs: AHORA, maxBytes: 20 * MEGABYTE, maxAgeMs: 7 * DIA_MS });
    expect(r.appended).toBe(true);
    expect(r.rotated).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toContain('"a":1');
  });

  it('exactamente 7d no rota (edad estricta >)', () => {
    const dir = path.join(tmp, 'r2');
    const file = archivoConTamaño(dir, 'push-api-audit.jsonl', 100, 7);
    const r = appendAuditLog(file, { n: 1 }, { nowMs: AHORA, maxBytes: 20 * MEGABYTE, maxAgeMs: 7 * DIA_MS });
    expect(r.rotated).toBe(false);
  });

  it('>7d rota el activo', () => {
    const dir = path.join(tmp, 'r3');
    const file = archivoConTamaño(dir, 'push-api-audit.jsonl', 100, 7.0001);
    trySetMtime(file, AHORA - 7.0001 * DIA_MS);
    const r = appendAuditLog(file, { n: 2 }, { nowMs: AHORA, maxBytes: 20 * MEGABYTE, maxAgeMs: 7 * DIA_MS });
    expect(r.rotated).toBe(true);
    expect(r.rotatedFile).toMatch(/push-api-audit-\d+-\d+-[a-z0-9]+\.jsonl$/);
    expect(fs.existsSync(r.rotatedFile)).toBe(true);
    // el activo nuevo se recrea con la línea append
    const contenido = fs.readFileSync(file, 'utf8');
    expect(contenido).toContain('"n":2');
  });

  it('tamaño_activo + línea > 20MB rota', () => {
    const dir = path.join(tmp, 'r4');
    const file = path.join(dir, 'push-api-audit.jsonl');
    archivoConTamaño(dir, 'push-api-audit.jsonl', 19 * MEGABYTE, 0);
    const r = appendAuditLog(file, { linea: Buffer.alloc(2 * MEGABYTE).toString('latin1') }, { nowMs: AHORA, maxBytes: 20 * MEGABYTE, maxAgeMs: 7 * DIA_MS });
    expect(r.rotated).toBe(true);
    expect(r.rotatedFile).toMatch(/push-api-audit-\d+-\d+-[a-z0-9]+\.jsonl$/);
    expect(fs.readFileSync(file, 'utf8')).toContain('"linea"');
  });

  it('patrón exacto de archivo rotado', () => {
    expect(rotatedName(1000, 123, 'abcd1234')).toBe('push-api-audit-1000-123-abcd1234.jsonl');
  });

  it('línea >20MB se apende igual (sin loop, best-effort)', () => {
    const file = path.join(tmp, 'push-api-audit.jsonl');
    const r = appendAuditLog(file, { linea: Buffer.alloc(25 * MEGABYTE).toString('latin1') }, { nowMs: AHORA, maxBytes: 20 * MEGABYTE, maxAgeMs: 7 * DIA_MS });
    expect(r.appended).toBe(true);
    expect(r.rotated).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toContain('"linea"');
  });

  it('fallo de lock/rotación => apende igual sin lanzar (F-02)', () => {
    const dir = path.join(tmp, 'r5');
    const file = path.join(dir, 'push-api-audit.jsonl');
    const lockFile = `${file}.lock`;
    fs.ensureDirSync(dir);
    fs.writeFileSync(lockFile, 'locked');
    trySetMtime(lockFile, AHORA); // no stale
    const r = appendAuditLog(file, { n: 1 }, { nowMs: AHORA, maxBytes: 20 * MEGABYTE, maxAgeMs: 7 * DIA_MS, lockTimeoutMs: 30 });
    expect(r.appended).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toContain('"n":1');
  });

  it('lock stale por mtime se recupera (unlink + reintentar wx una vez)', () => {
    const dir = path.join(tmp, 'r6');
    const file = path.join(dir, 'push-api-audit.jsonl');
    const lockFile = `${file}.lock`;
    fs.ensureDirSync(dir);
    // activo pequeño; forzamos excede con maxBytes ínfimo para entrar al path del lock
    fs.writeFileSync(file, Buffer.alloc(100, 0));
    fs.writeFileSync(lockFile, 'stale');
    trySetMtime(lockFile, AHORA - 20 * 60 * 1000);
    const r = appendAuditLog(file, { n: 1 }, { nowMs: AHORA, maxBytes: 10, maxAgeMs: 7 * DIA_MS, lockStaleMs: 10 * 60 * 1000, lockTimeoutMs: 1000 });
    expect(r.appended).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toContain('"n":1');
    // el lock se liberó (appendAuditLog lo borra en finally)
    expect(fs.existsSync(lockFile)).toBe(false);
  });
});

describe('maintenance: listarRotadosViejos y acquireLock', () => {
  it('listarRotadosViejos purga solo patrón exacto y > maxAgeMs (clamp futuro)', () => {
    const dir = path.join(tmp, 'rotados');
    fs.ensureDirSync(dir);
    const viejo = path.join(dir, 'push-api-audit-1000-1-aaaa.jsonl');
    const reciente = path.join(dir, 'push-api-audit-2000-2-bbbb.jsonl');
    const ajeno = path.join(dir, 'otro-archivo.jsonl');
    fs.writeFileSync(viejo, 'x');
    fs.writeFileSync(reciente, 'x');
    fs.writeFileSync(ajeno, 'x');
    trySetMtime(viejo, AHORA - 8 * DIA_MS);
    trySetMtime(reciente, AHORA - 1 * DIA_MS);
    trySetMtime(ajeno, AHORA - 8 * DIA_MS);

    const viejos = listarRotadosViejos(dir, AHORA, 7 * DIA_MS);
    expect(viejos.map((v) => v.ruta)).toEqual([viejo]);
  });

  it('acquireLock adquiere y libera', () => {
    const lockFile = path.join(tmp, 'test.lock');
    const res = acquireLock(lockFile, { nowMs: AHORA, lockTimeoutMs: 1000 });
    expect(res.ok).toBe(true);
    res.release();
    expect(fs.existsSync(lockFile)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// D-06 paths: appId + coherencia slug/nombreError
// ---------------------------------------------------------------------------

describe('paths: D-06 appId y coherencia slug', () => {
  it('appId normaliza a g360/<app> minúsculas', () => {
    expect(appId('MiApp')).toBe('g360/miapp');
    expect(appId('Mi-App')).toBe('g360/mi-app');
  });

  it('coherencia appId con isValidSlug y nombreError', () => {
    const app = 'MiApp';
    const id = appId(app);
    const slug = id.slice('g360/'.length);
    expect(isValidSlug(slug)).toBe(true);
    expect(nombreError(slug)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// F-R05 planArchivosRol tmp: solo vencidos por TTL, nunca frescos por tope
// ---------------------------------------------------------------------------

describe('planArchivosRol: F-R05 tmp sin tope', () => {
  it('plan solo vencido por TTL; archivo fresco nunca se planifica (tope ausente)', () => {
    const ahora = Date.now();
    const plan = planArchivosRol('tmp', [
      { ruta: 'a', size: 10, mtimeMs: ahora - 2 * DIA_MS },
      { ruta: 'b', size: 10, mtimeMs: ahora },
    ], ahora);
    expect(plan.map((p) => p.ruta)).toEqual(['a']);
    expect(plan.every((p) => p.motivo === 'TTL')).toBe(true);
    expect(plan.length).toBe(1);
  });

  it('maxBytes null o TOPE_POR_ROL.tmp null => solo vencidos, nunca frescos por tope', () => {
    const ahora = Date.now();
    const plan = planArchivosRol('tmp', [
      { ruta: 'a', size: 10, mtimeMs: ahora - 2 * DIA_MS },
      { ruta: 'b', size: 10, mtimeMs: ahora },
    ], ahora, { maxBytes: null });
    expect(plan.map((p) => p.ruta)).toEqual(['a']);
    expect(plan.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// D-07 hallazgos con ruta y edadDias (CACHE_TTL, LOGS_TOPE, TMP_HUERFANO)
// ---------------------------------------------------------------------------

describe('evaluarRol: D-07 hallazgos con ruta y edadDias', () => {
  it('CACHE_TTL: hallazgo con ruta string y edadDias numerico (~31)', () => {
    const dir = path.join(tmp, 'cache');
    fs.ensureDirSync(dir);
    fs.writeFileSync(path.join(dir, 'viejo.bin'), Buffer.alloc(100));
    trySetMtime(path.join(dir, 'viejo.bin'), AHORA - 31 * DIA_MS);
    const ev = evaluarRol({ rol: 'cache', dirPath: dir, presente: true, nowMs: AHORA });
    const h = ev.hallazgos.find((x) => x.codigo === 'CACHE_TTL');
    expect(h).toBeDefined();
    expect(typeof h.ruta).toBe('string');
    expect(h.ruta).toContain('viejo.bin');
    expect(typeof h.edadDias).toBe('number');
    expect(h.edadDias).toBeGreaterThanOrEqual(0);
    expect(Math.round(h.edadDias)).toBe(31);
  });

  it('LOGS_TOPE: hallazgo con ruta string y edadDias numerico', () => {
    const dir = path.join(tmp, 'logs');
    fs.ensureDirSync(dir);
    fs.writeFileSync(path.join(dir, 'a.log'), Buffer.alloc(11 * MEGABYTE));
    fs.writeFileSync(path.join(dir, 'b.log'), Buffer.alloc(11 * MEGABYTE));
    trySetMtime(path.join(dir, 'a.log'), AHORA);
    trySetMtime(path.join(dir, 'b.log'), AHORA);
    const ev = evaluarRol({ rol: 'logs', dirPath: dir, presente: true, nowMs: AHORA });
    const h = ev.hallazgos.find((x) => x.codigo === 'LOGS_TOPE');
    expect(h).toBeDefined();
    expect(typeof h.ruta).toBe('string');
    expect(typeof h.edadDias).toBe('number');
    expect(h.edadDias).toBeGreaterThanOrEqual(0);
  });

  it('TMP_HUERFANO: hallazgo con ruta string y edadDias numerico', () => {
    const dir = path.join(tmp, 'tmp');
    fs.ensureDirSync(dir);
    fs.writeFileSync(path.join(dir, 'huorfano.tmp'), Buffer.alloc(50));
    trySetMtime(path.join(dir, 'huorfano.tmp'), AHORA - 2 * DIA_MS);
    const ev = evaluarRol({ rol: 'tmp', dirPath: dir, presente: true, nowMs: AHORA });
    const h = ev.hallazgos.find((x) => x.codigo === 'TMP_HUERFANO');
    expect(h).toBeDefined();
    expect(typeof h.ruta).toBe('string');
    expect(h.ruta).toContain('huorfano.tmp');
    expect(typeof h.edadDias).toBe('number');
    expect(h.edadDias).toBeGreaterThanOrEqual(0);
  });
});

// ---------------------------------------------------------------------------
// D-05 listarArchivosRegulares tolerante + evaluarRol LECTURA_ERROR
// ---------------------------------------------------------------------------

describe('inventory: D-05 lectura parcial tolerante', () => {
  it('listarArchivosRegulares: subdir ilegible => lee hermanos, parcial + error', () => {
    const dir = path.join(tmp, 'parcial');
    const subBad = path.join(dir, 'sub-mal');
    fs.ensureDirSync(subBad);
    fs.writeFileSync(path.join(dir, 'hermano.txt'), Buffer.alloc(10));
    fs.writeFileSync(path.join(subBad, 'dentro.txt'), Buffer.alloc(10));
    trySetMtime(path.join(dir, 'hermano.txt'), AHORA);
    trySetMtime(path.join(subBad, 'dentro.txt'), AHORA);

    const errores = [];
    const original = fsNative.readdirSync.bind(fsNative);
    const spy = vi.spyOn(fsNative, 'readdirSync').mockImplementation((p, opts) => {
      if (String(p) === subBad) {
        const err = new Error('denegado');
        err.code = 'EACCES';
        throw err;
      }
      return original(p, opts);
    });
    try {
      const res = listarArchivosRegulares(dir, errores);
      expect(res.some((a) => a.ruta.endsWith('hermano.txt'))).toBe(true);
      expect(res.some((a) => a.ruta.endsWith('dentro.txt'))).toBe(false);
      expect(errores.length).toBeGreaterThan(0);
      expect(errores.some((e) => e.ruta === subBad)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('evaluarRol: tamanoBytes parcial + LECTURA_ERROR con ruta', () => {
    const dir = path.join(tmp, 'cache');
    const subBad = path.join(dir, 'sub-mal');
    fs.ensureDirSync(subBad);
    fs.writeFileSync(path.join(dir, 'bueno.bin'), Buffer.alloc(100));
    fs.writeFileSync(path.join(subBad, 'dentro.bin'), Buffer.alloc(100));
    trySetMtime(path.join(dir, 'bueno.bin'), AHORA);
    trySetMtime(path.join(subBad, 'dentro.bin'), AHORA);

    const original = fsNative.readdirSync.bind(fsNative);
    const spy = vi.spyOn(fsNative, 'readdirSync').mockImplementation((p, opts) => {
      if (String(p) === subBad) {
        const err = new Error('denegado');
        err.code = 'EACCES';
        throw err;
      }
      return original(p, opts);
    });
    try {
      const ev = evaluarRol({ rol: 'cache', dirPath: dir, presente: true, nowMs: AHORA });
      expect(ev.tamanoBytes).toBe(100); // solo bueno.bin
      const lect = ev.hallazgos.find((h) => h.codigo === 'LECTURA_ERROR');
      expect(lect).toBeDefined();
      expect(typeof lect.ruta).toBe('string');
    } finally {
      spy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// Rotación JSONL: F-R06 lock real, F-R08 purga integrada, D-14 symlink activo
// ---------------------------------------------------------------------------

describe('rotación JSONL: D-14 / F-R06 / F-R08', () => {
  it('F-R06 lock ajeno no stale => rotated=false, appended=true, activo creció, lock sigue existiendo', () => {
    const dir = path.join(tmp, 'fr06');
    fs.ensureDirSync(dir);
    const file = path.join(dir, 'push-api-audit.jsonl');
    fs.writeFileSync(file, Buffer.alloc(50, 0));
    const lockFile = `${file}.lock`;
    fs.writeFileSync(lockFile, 'jeno');
    trySetMtime(lockFile, AHORA); // reciente => no stale
    const r = appendAuditLog(file, { x: 1 }, {
      nowMs: AHORA,
      maxBytes: 10,
      lockStaleMs: 10 * 60 * 1000,
      lockTimeoutMs: 50,
    });
    expect(r.rotated).toBe(false);
    expect(r.appended).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toContain('"x":1');
    expect(fs.existsSync(lockFile)).toBe(true); // lock ajeno sigue existiendo
    fs.unlinkSync(lockFile); // limpiar
  });

  it('F-R08a rotado viejo 8d se borra sin rotar activo (activo fresco)', () => {
    const dir = path.join(tmp, 'fr08a');
    fs.ensureDirSync(dir);
    const file = path.join(dir, 'push-api-audit.jsonl');
    fs.writeFileSync(file, '{"n":0}\n');
    trySetMtime(file, AHORA); // activo fresco
    const viejo = path.join(dir, rotatedName(AHORA - 8 * DIA_MS, process.pid, 'abc123'));
    fs.writeFileSync(viejo, 'viejo\n');
    trySetMtime(viejo, AHORA - 8 * DIA_MS);
    const r = appendAuditLog(file, { n: 1 }, { nowMs: AHORA, maxBytes: 20 * MEGABYTE, maxAgeMs: 7 * DIA_MS });
    expect(r.rotated).toBe(false);
    expect(r.appended).toBe(true);
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toContain('"n":1');
    expect(fs.existsSync(viejo)).toBe(false); // borrado por purga integrada
  });

  it('F-R08b append rota activo >7d y purga rotado viejo 8d', () => {
    const dir = path.join(tmp, 'fr08b');
    fs.ensureDirSync(dir);
    const file = path.join(dir, 'push-api-audit.jsonl');
    fs.writeFileSync(file, Buffer.alloc(100, 0));
    trySetMtime(file, AHORA - 8 * DIA_MS); // activo >7d => rota
    const viejo = path.join(dir, rotatedName(AHORA - 8 * DIA_MS, process.pid, 'abc123'));
    fs.writeFileSync(viejo, 'viejo\n');
    trySetMtime(viejo, AHORA - 8 * DIA_MS);
    const r = appendAuditLog(file, { n: 2 }, { nowMs: AHORA, maxBytes: 20 * MEGABYTE, maxAgeMs: 7 * DIA_MS });
    expect(r.rotated).toBe(true);
    expect(fs.existsSync(r.rotatedFile)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toContain('"n":2');
    expect(fs.existsSync(viejo)).toBe(false); // borrado por purga integrada
  });

  it('D-14 symlink activo => appendAuditLog lanza y destino no recibe la línea', () => {
    const dir = path.join(tmp, 'd14');
    fs.ensureDirSync(dir);
    const destino = path.join(dir, 'destino.txt');
    fs.writeFileSync(destino, 'contenido destino\n');
    const file = path.join(dir, 'push-api-audit.jsonl');
    fs.symlinkSync(destino, file); // symlink de archivo (soportado en este entorno)
    expect(() => appendAuditLog(file, { n: 1 }, {
      nowMs: AHORA,
      maxBytes: 20 * MEGABYTE,
      maxAgeMs: 7 * DIA_MS,
    })).toThrow();
    expect(fs.readFileSync(destino, 'utf8')).toBe('contenido destino\n'); // destino no recibió la línea
  });

  it('N-01 rotado recién creado no se purga aunque utimesSync falle', () => {
    const dir = path.join(tmp, 'n01');
    fs.ensureDirSync(dir);
    const file = path.join(dir, 'push-api-audit.jsonl');
    fs.writeFileSync(file, Buffer.alloc(100, 0));
    trySetMtime(file, AHORA - 8 * DIA_MS); // activo >7d => rota
    const viejo = path.join(dir, rotatedName(AHORA - 8 * DIA_MS, process.pid, 'viejo1'));
    fs.writeFileSync(viejo, 'viejo\n');
    trySetMtime(viejo, AHORA - 8 * DIA_MS); // rotado viejo => se purga

    const spy = vi.spyOn(fsNative, 'utimesSync').mockImplementation(() => {
      throw new Error('utimes falló');
    });
    try {
      const r = appendAuditLog(file, { n: 1 }, {
        nowMs: AHORA,
        maxBytes: 20 * MEGABYTE,
        maxAgeMs: 7 * DIA_MS,
      });
      expect(r.rotated).toBe(true);
      expect(fs.existsSync(r.rotatedFile)).toBe(true); // no se purgó aunque utimes falló
      expect(fs.readFileSync(file, 'utf8')).toContain('"n":1');
      expect(fs.existsSync(viejo)).toBe(false); // rotado viejo sí se purgó
    } finally {
      spy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// D-09 contención applySweep: archivo externo no se borra
// ---------------------------------------------------------------------------

describe('sweep: D-09 contención applySweep', () => {
  it('plan con ruta fuera del rol => archivo externo sigue existiendo, errors>=1', () => {
    const cacheDir = path.join(tmp, 'cache');
    fs.ensureDirSync(cacheDir);
    const externo = path.join(tmp, 'externo', 'fuera.bin');
    fs.ensureDirSync(path.dirname(externo));
    fs.writeFileSync(externo, Buffer.alloc(100));
    trySetMtime(externo, AHORA);

    const plan = {
      planned: 1, applied: 0, errors: 0,
      plan: [{ ruta: externo, rol: 'cache', size: 100, mtimeMs: AHORA, motivo: 'TOPE' }],
      errorsDetail: [],
    };
    const res = applySweep(plan, { dryRun: false, rolesDirs: { cache: cacheDir } });
    expect(fs.existsSync(externo)).toBe(true); // sigue existiendo
    expect(res.errors).toBeGreaterThanOrEqual(1);
    expect(res.errorsDetail.some((e) => e.error === 'fuera-de-contencion')).toBe(true);
  });
});
