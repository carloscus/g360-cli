/**
 * @file src/commands/uninstall.test.js
 * @description Tests del comando `g360 uninstall <app> [--apply] [--json] [--root] [--config]`.
 * Siempre --root (nunca rutas reales). execFileSync contra src/cli.js.
 * Sin it.skip. Sin vi.mock('fs').
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import fsNative from 'node:fs';
import path from 'path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const CLI = path.join(process.cwd(), 'src', 'cli.js');

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-uninstall-cli-'));
});
afterEach(async () => {
  await fs.remove(tmp);
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function construirSandboxUninstall(root, app, roles = {}, manifest = {}) {
  // config va en roaming-appdata; el resto en local-appdata; manifiesto en local-appdata/<app>.
  const roamingAppDir = path.join(root, 'roaming-appdata', 'G360', app);
  const localAppDir = path.join(root, 'local-appdata', 'G360', app);
  fs.ensureDirSync(localAppDir);
  for (const [rol, archivos] of Object.entries(roles)) {
    const baseDir = rol === 'config' ? roamingAppDir : localAppDir;
    // R-03: base de config es <app> (roaming), SIN subdir 'config'.
    const rolDir = rol === 'config' ? baseDir : path.join(baseDir, rol);
    fs.ensureDirSync(rolDir);
    if (Array.isArray(archivos)) {
      for (const a of archivos) {
        const full = path.join(rolDir, a.nombre || a);
        fs.writeFileSync(full, Buffer.alloc(a.size || 0, 0));
      }
    }
  }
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

function runCli(args, cwd = tmp) {
  return execFileSync('node', [CLI, ...args], { cwd, encoding: 'utf8' });
}

// Ejecuta y devuelve {code, stdout} sin lanzar aunque el exit sea != 0.
function runCliSafe(args, cwd = tmp) {
  try {
    const stdout = runCli(args, cwd);
    return { code: 0, stdout };
  } catch (e) {
    return { code: e && typeof e.status === 'number' ? e.status : 1, stdout: e.stdout };
  }
}

function runCliCode(args, cwd = tmp) {
  return runCliSafe(args, cwd).code;
}

function soloJson(stdout) {
  const lines = stdout.split('\n').filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

// ---------------------------------------------------------------------------
// E: CLI --help
// ---------------------------------------------------------------------------

describe('uninstall CLI: --help', () => {
  it('--help exit 0 y documenta flags', () => {
    const stdout = runCli(['uninstall', '--help']);
    expect(stdout.toLowerCase()).toContain('uninstall');
    expect(stdout.toLowerCase()).toContain('--apply');
    expect(stdout.toLowerCase()).toContain('--json');
    expect(stdout.toLowerCase()).toContain('--root');
    expect(stdout.toLowerCase()).toContain('--config');
  });

  it('sin <app> => Commander exit 1 (argumento requerido)', () => {
    const code = runCliCode(['uninstall']);
    expect(code).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// E: CLI --json seco / humano / exits
// ---------------------------------------------------------------------------

describe('uninstall CLI: JSON y humano (sandbox)', () => {
  const app = 'miapp';
  const argsBase = () => ['uninstall', app, '--root', tmp];

  it('dry-run --json: un solo JSON, estado ok, salida dry-run', () => {
    construirSandboxUninstall(tmp, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
      cache: [{ nombre: 'x.bin', size: 100 }],
    }, {
      entries: [
        { path: 'settings.json', role: 'config', action: 'keep' },
        { path: 'cache', role: 'cache', action: 'remove' },
      ],
    });
    const { code, stdout } = runCliSafe([...argsBase(), '--json']);
    expect(code).toBe(0);
    const doc = soloJson(stdout);
    expect(doc.schemaVersion).toBe(1);
    expect(doc.comando).toBe('uninstall');
    expect(doc.modo).toBe('dry-run');
    expect(doc.app).toBe(app);
    expect(doc.estado).toBe('ok'); // config keep + cache remove planificado (sin hallazgos)
    expect(doc.resumen.planificados).toBe(1); // cache remove planificado
    expect(doc.resumen.conservados).toBe(1); // config conservado
    // R-01: dry-run expone acciones con destino indicativo
    expect(doc.acciones.length).toBe(2); // config + cache
    const cacheAccion = doc.acciones.find((a) => a.role === 'cache');
    expect(cacheAccion.resultado).toBe('planificado');
    expect(cacheAccion.destino).toBeTruthy();
    expect(String(cacheAccion.destino)).toContain('_quarantine');
    const configAccion = doc.acciones.find((a) => a.role === 'config');
    expect(configAccion.resultado).toBe('conservado');
    expect(configAccion.destino).toBeNull();
  });

  it('dry-run humano: aviso "no se movió nada"', () => {
    construirSandboxUninstall(tmp, app, {
      cache: [{ nombre: 'x.bin', size: 100 }],
    }, { entries: [{ path: 'cache', role: 'cache', action: 'remove' }] });
    const stdout = runCli([...argsBase()]);
    expect(stdout.toLowerCase()).toContain('no se movió nada');
  });

  it('apply move real y JSON refleja movido/conservado/ausente (exit 0)', () => {
    const { appDir, roamingAppDir } = construirSandboxUninstall(tmp, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
      cache: [{ nombre: 'x.bin', size: 100 }],
      data: [{ nombre: 'y.bin', size: 50 }],
    }, {
      entries: [
        { path: 'settings.json', role: 'config', action: 'keep' },
        { path: 'cache', role: 'cache', action: 'remove' },
        { path: 'data', role: 'data', action: 'keep' },
      ],
    });
    const { code, stdout } = runCliSafe([...argsBase(), '--apply', '--json']);
    expect(code).toBe(0);
    const doc = soloJson(stdout);
    const cache = doc.acciones.find((a) => a.role === 'cache');
    expect(cache.resultado).toBe('movido');
    const data = doc.acciones.find((a) => a.role === 'data');
    expect(data.resultado).toBe('conservado'); // data keep, intacto
    expect(doc.hallazgos.length).toBe(0); // sin hallazgos => exit 0
    expect(doc.cuarentena.reservada).toBe(true);
    expect(doc.cuarentena.ttlDias).toBe(30);
    expect(doc.cuarentena.autoBorrado).toBe(false);
    expect(doc.manifiesto.resultado).toBe('movido');
    expect(fs.existsSync(path.join(appDir, 'install-manifest.json'))).toBe(false);
    const qBase = path.join(tmp, 'local-appdata', 'G360', '_quarantine');
    const tsDirs = fs.readdirSync(qBase);
    const appQ = path.join(qBase, tsDirs[0], app);
    expect(fs.existsSync(path.join(appQ, 'cache', 'x.bin'))).toBe(true);
    expect(fs.existsSync(path.join(appQ, 'install-manifest.json'))).toBe(true);
    // config y data intactos en origen
    expect(fs.existsSync(path.join(roamingAppDir, 'settings.json'))).toBe(true);
    expect(fs.existsSync(path.join(appDir, 'data', 'y.bin'))).toBe(true);
  });

  it('app inválida desde CLI ".." => exit 2 NOMBRE_INVALIDO', () => {
    const { code, stdout } = runCliSafe(['uninstall', '..', '--root', tmp, '--json']);
    expect(code).toBe(2);
    const doc = soloJson(stdout);
    expect(doc.error.codigo).toBe('NOMBRE_INVALIDO');
  });

  it('app "global-tooling" desde CLI => exit 2 NOMBRE_RESERVADO', () => {
    const { code } = runCliSafe(['uninstall', 'global-tooling', '--root', tmp, '--json']);
    expect(code).toBe(2);
  });

  it('app "CON" desde CLI => exit 2 NOMBRE_RESERVADO', () => {
    const { code } = runCliSafe(['uninstall', 'CON', '--root', tmp, '--json']);
    expect(code).toBe(2);
  });

  it('--config valor inválido => exit 1', () => {
    const { code, stdout } = runCliSafe(['uninstall', app, '--root', tmp, '--config', 'borrar', '--json']);
    expect(code).toBe(1);
    const doc = soloJson(stdout);
    expect(doc.estado).toBe('error');
  });

  it('manifiesto ausente 1ª vez => exit 2 MANIFIESTO_AUSENTE', () => {
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', app));
    const { code, stdout } = runCliSafe(['uninstall', app, '--root', tmp, '--json']);
    expect(code).toBe(2);
    const doc = soloJson(stdout);
    expect(doc.error.codigo).toBe('MANIFIESTO_AUSENTE');
  });

  it('manifiesto ausente + cuarentena existente => no-op sin-manifiesto exit 0', () => {
    const q = path.join(tmp, 'local-appdata', 'G360', '_quarantine', 'ts1', app);
    fs.ensureDirSync(q);
    fs.writeFileSync(path.join(q, 'install-manifest.json'), JSON.stringify({ app, version: 1 }));
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', app));
    const { code, stdout } = runCliSafe(['uninstall', app, '--root', tmp, '--json']);
    expect(code).toBe(0);
    const doc = soloJson(stdout);
    expect(doc.estado).toBe('ok');
    expect(doc.manifiesto.resultado).toBe('sin-manifiesto');
  });

  it('required ausente 1ª vez => exit 2; con cuarentena (retry) => ausente ok exit 0', () => {
    construirSandboxUninstall(tmp, app, { cache: [] }, {
      entries: [{ path: 'cache/noexiste', role: 'cache', action: 'remove', required: true }],
    });
    let code = runCliCode(['uninstall', app, '--root', tmp, '--apply', '--json']);
    expect(code).toBe(2);
    // crear cuarentena previa y reintentar (con evidencia real, ADV-002)
    const q = path.join(tmp, 'local-appdata', 'G360', '_quarantine', 'ts1', app);
    fs.ensureDirSync(q);
    fs.writeFileSync(path.join(q, 'install-manifest.json'), JSON.stringify({ app, version: 1 }));
    code = runCliCode(['uninstall', app, '--root', tmp, '--apply', '--json']);
    expect(code).toBe(0);
    const { stdout } = runCliSafe(['uninstall', app, '--root', tmp, '--apply', '--json']);
    const doc = soloJson(stdout);
    const cache = doc.acciones.find((a) => a.role === 'cache');
    expect(cache.resultado).toBe('ausente');
  });

  it('precedencia 2 > 1 > 0: nombre invalido gana a hallazgos', () => {
    const { code } = runCliSafe(['uninstall', 'APP INVALIDO!!', '--root', tmp, '--json']);
    expect(code).toBe(2);
  });

  it('_quarantine junction => DESTINO_INVALIDO exit 2, víctima intacta', () => {
    construirSandboxUninstall(tmp, app, {
      cache: [{ nombre: 'x.bin', size: 100 }],
    }, {
      entries: [{ path: 'cache', role: 'cache', action: 'remove' }],
    });
    const qBase = path.join(tmp, 'local-appdata', 'G360', '_quarantine');
    const victim = path.join(tmp, 'victima-junc');
    fs.ensureDirSync(victim);
    fs.writeFileSync(path.join(victim, 'intocable.txt'), 'intocable');
    let juncOk = false;
    try {
      fsNative.symlinkSync(victim, qBase, 'junction');
      juncOk = true;
    } catch {
      try { fsNative.symlinkSync(victim, qBase); juncOk = true; } catch { juncOk = false; }
    }
    expect(juncOk).toBe(true); // este entorno soporta junction/symlink
    const { code, stdout } = runCliSafe([...argsBase(), '--apply', '--json']);
    expect(code).toBe(2);
    const doc = soloJson(stdout);
    expect(doc.error.codigo).toBe('DESTINO_INVALIDO');
    // víctima intacta: nada se escribió fuera del árbol
    expect(fs.existsSync(path.join(victim, 'intocable.txt'))).toBe(true);
    expect(fs.readdirSync(victim)).toEqual(['intocable.txt']);
  });

  it('fallo de reserva (_quarantine es archivo) => doc real (manifiesto.origen, acciones error, resumen.errores) y exit 2', () => {
    construirSandboxUninstall(tmp, app, {
      cache: [{ nombre: 'x.bin', size: 100 }],
    }, {
      entries: [{ path: 'cache', role: 'cache', action: 'remove' }],
    });
    // _quarantine como archivo regular: mkdir del nivel <ts> falla
    fs.writeFileSync(path.join(tmp, 'local-appdata', 'G360', '_quarantine'), 'no soy un directorio');
    const { code, stdout } = runCliSafe([...argsBase(), '--apply', '--json']);
    expect(code).toBe(2);
    const doc = soloJson(stdout);
    expect(doc.estado).toBe('error');
    expect(doc.error.codigo).toBe('CUARANTENA_NO_DISPONIBLE');
    // W-6: no es el doc sintético vacío; usa el resultado real del fallo de reserva
    expect(doc.manifiesto.origen).toBeTruthy();
    expect(doc.manifiesto.resultado).toBe('conservado');
    expect(doc.cuarentena.reservada).toBe(false);
    expect(doc.resumen.planificados).toBe(0);
    expect(doc.resumen.errores).toBe(doc.errores.length);
    expect(doc.errores.length).toBeGreaterThan(0);
    expect(doc.errores.every((e) => e.codigo === 'CUARANTENA_NO_DISPONIBLE')).toBe(true);
    expect(doc.acciones.length).toBeGreaterThan(0);
    expect(doc.acciones.every((a) => a.resultado === 'error')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// E: regresión _quarantine no contamina appdata audit
// ---------------------------------------------------------------------------

describe('uninstall CLI: regresión _quarantine en appdata audit', () => {
  it('appdata audit con _quarantine presente => no lo lista, sin NOMBRE_INVALIDO, exit igual', () => {
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', '_quarantine'));
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', '_quarantine', 'ts1', 'miapp'));
    fs.ensureDirSync(path.join(tmp, 'local-appdata', 'G360', 'miapp', 'cache'));
    fs.writeFileSync(path.join(tmp, 'local-appdata', 'G360', 'miapp', 'cache', 'x.bin'), Buffer.alloc(10));
    const { code, stdout } = runCliSafe(['appdata', 'audit', '--root', tmp, '--json']);
    const doc = soloJson(stdout);
    const apps = doc.apps.map((a) => a.app);
    expect(apps).not.toContain('_quarantine');
    expect(doc.apps.some((a) => a.app === 'miapp')).toBe(true);
    expect(doc.findings.some((f) => f.codigo === 'NOMBRE_INVALIDO')).toBe(false);
    expect(code).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// E: apply idempotencia y reintento
// ---------------------------------------------------------------------------

describe('uninstall CLI: idempotencia y reintento', () => {
  const app = 'miapp';
  const argsBase = () => ['uninstall', app, '--root', tmp];

  beforeEach(() => {
    construirSandboxUninstall(tmp, app, {
      config: [{ nombre: 'settings.json', size: 20 }],
      cache: [{ nombre: 'x.bin', size: 100 }],
    }, {
      entries: [
        { path: 'settings.json', role: 'config', action: 'keep' },
        { path: 'cache', role: 'cache', action: 'remove' },
      ],
    });
  });

  it('segunda corrida sin manifiesto + cuarentena => no-op exit 0', () => {
    // 1ª corrida apply mueve todo
    let code = runCliCode([...argsBase(), '--apply', '--json']);
    expect(code).toBe(0);
    // 2ª corrida: no hay manifiesto (se movió) pero sí cuarentena => sin-manifiesto exit 0
    code = runCliCode([...argsBase(), '--apply', '--json']);
    expect(code).toBe(0);
    const { stdout } = runCliSafe([...argsBase(), '--apply', '--json']);
    const doc = soloJson(stdout);
    expect(doc.estado).toBe('ok');
    expect(doc.manifiesto.resultado).toBe('sin-manifiesto');
  });
});
