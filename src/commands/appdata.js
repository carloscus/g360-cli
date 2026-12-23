/**
 * @file src/commands/appdata.js
 * @description Comando `g360 appdata audit [--json] [--root <sandbox>]`.
 * Auditoría read-only de datos de appdata de apps G360 (config/state/cache/logs/tmp/data
 * bajo %APPDATA%/%LOCALAPPDATA%, y global-tooling allowlist). No escribe, no borra,
 * no rota, no toca red. Solo lstat/readdir.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import chalk from 'chalk';
import {
  appId,
  APP_ROLES,
  nombreError,
  resolveGlobalToolingRoots,
  resolveRolePath,
} from '../lib/hygiene/paths.js';
import { TTL_DIAS } from '../lib/hygiene/uninstall.js';
import { evaluarRol, evaluarGlobalTooling, crearReloj, edadDias } from '../lib/hygiene/inventory.js';

const SCHEMA_VERSION = 1;
const COMANDO = 'appdata audit';

/**
 * Lista hijos inmediatos de un directorio. Devuelve [] si no existe o no se puede leer.
 * Distingue raíz ausente (ENOENT/ENOTDIR => [], sin finding) de raíz ilegible
 * (EACCES/EPERM/EIO => reporta errorGlobal mediante errorRef).
 * @param {string} dir
 * @param {Object} [opts] { errorRef, origen, g360Dir }
 * @returns {Array<string>}
 */
function hijosInmediatos(dir, opts = {}) {
  const { errorRef, fs: fsImpl = fs } = opts;
  try {
    return fsImpl.readdirSync(dir);
  } catch (err) {
    const code = err && err.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return [];
    // raíz existe pero no se puede leer: error global (F-01/RAIZ_NO_DISPONIBLE)
    if (errorRef) {
      const errores = Array.isArray(errorRef.valor) ? errorRef.valor : (errorRef.valor = []);
      errores.push({ codigo: 'RAIZ_NO_DISPONIBLE', mensaje: `No se pudo leer la raíz '${dir}': ${err && err.message}`, ruta: dir });
    }
    return [];
  }
}

/**
 * Intenta lstat de una ruta. Devuelve {stat,error}.
 * @param {string} p
 * @returns {{stat:fs.Stats|null,error:Error|null}}
 */
function lstatSafe(p) {
  try {
    return { stat: fs.lstatSync(p), error: null };
  } catch (err) {
    return { stat: null, error: err };
  }
}

/**
 * Descubre apps reales bajo roaming-appdata/G360 y local-appdata/G360.
 * @param {Object} ctx { mode, root }
 * @param {number} nowMs
 * @returns {{apps:Map, raices:{config,localAppData,home}, errorGlobal}}
 */
function descubrirAppsReales(ctx, nowMs, fsImpl) {
  const { mode, root } = ctx;
  const apps = new Map();
  const errorRef = { valor: [] }; // array de {codigo, mensaje, ruta} por raíz ilegible
  let errorGlobal = null;
  const raices = { config: null, localAppData: null, home: null };

  if (mode === 'sandbox') {
    if (!root) return { apps, raices, errorGlobal: null };
    const roaming = path.join(root, 'roaming-appdata', 'G360');
    const local = path.join(root, 'local-appdata', 'G360');
    raices.config = roaming;
    raices.localAppData = local;
    raices.home = path.join(root, 'home');
    const mapa = descubrirDesdeDirs(apps, [{ dir: roaming, origen: 'roaming' }, { dir: local, origen: 'local' }], nowMs, ctx, errorRef, fsImpl);
    return { apps: mapa, raices, errorGlobal: errorRef.valor.length ? errorRef.valor : null };
  }

  // real
  const appData = process.env.APPDATA;
  const localAppData = process.env.LOCALAPPDATA;
  const dirs = [];
  if (appData) {
    raices.config = path.join(appData, 'G360');
    dirs.push({ dir: raices.config, origen: 'roaming' });
  }
  if (localAppData) {
    raices.localAppData = path.join(localAppData, 'G360');
    dirs.push({ dir: raices.localAppData, origen: 'local' });
  }
  raices.home = os.homedir() || null;
  const mapa = descubrirDesdeDirs(apps, dirs, nowMs, ctx, errorRef, fsImpl);
  return { apps: mapa, raices, errorGlobal: errorRef.valor.length ? errorRef.valor : null };
}
/**
 * Descubre apps a partir de una lista de directorios G360 (roaming/local).
 * @param {Map} apps
 * @param {Array<string>} dirs
 * @param {number} nowMs
 * @param {Object} ctx
 */
function descubrirDesdeDirs(apps, dirs, nowMs, ctx, errorRef, fsImpl) {
  const visto = new Set();
  const invalidos = new Set(); // apps con nombre inválido: no volver a evaluar en 2ª raíz
  const ROLES_POR_ORIGEN = { roaming: ['config'], local: ['state', 'cache', 'logs', 'tmp', 'data'] };
  for (const { dir: g360Dir, origen } of dirs) {
    const hijos = hijosInmediatos(g360Dir, { errorRef, origen, g360Dir, fs: fsImpl });
    for (const nombre of hijos) {
      // '_quarantine' es la base de cuarentena de g360 uninstall: nunca se audita como app.
      // (Además, '_quarantine' no es un slug de app válido por empezar con '_', pero se
      // excluye explícitamente antes de cualquier lstat para evitar lecturas innecesarias.)
      // F-07: skip '_quarantine' case-insensitive (nunca se audita como app).
      if (String(nombre).toLowerCase() === '_quarantine') continue;
      const full = path.join(g360Dir, nombre);
      const { stat } = lstatSafe(full);
      if (!stat) continue;
      // app root symlink/junction => error LECTURA_ERROR, no descender (F-15).
      // Un junction de directorio tiene isDirectory() false, por lo que este chequeo
      // debe ir antes del filtro de directorio.
      if (stat.isSymbolicLink()) {
        const id = appId(nombre);
        if (!visto.has(id)) {
          visto.add(id);
          apps.set(id, {
            id,
            vendor: 'g360',
            app: nombre,
            kind: 'app',
            roots: {},
            estado: 'error',
            tamanoBytes: 0,
            ultimoUso: null,
            roles: {},
            hallazgos: [{
              codigo: 'LECTURA_ERROR',
              severidad: 'error',
              mensaje: `La app '${nombre}' es un symlink/junction; no se desciende`,
              ruta: full,
            }],
          });
        }
        continue;
      }
      if (!stat.isDirectory()) continue;
      const id = appId(nombre);
      if (!visto.has(id)) {
        visto.add(id);
        const errCode = nombreError(nombre);
        if (errCode) {
          apps.set(id, {
            id,
            vendor: 'g360',
            app: nombre,
            kind: 'app',
            roots: {},
            estado: 'error',
            tamanoBytes: 0,
            ultimoUso: null,
            roles: {
              config: null,
              state: null,
              cache: null,
              logs: null,
              tmp: null,
              data: null,
              'global-tooling': null,
            },
            hallazgos: [{
              codigo: errCode,
              severidad: 'error',
              mensaje: `Nombre de app '${nombre}' inválido o reservado`,
              ruta: full,
            }],
          });
          invalidos.add(id);
          continue;
        }
        apps.set(id, construirApp(id, nombre, 'app', nowMs, ctx));
      }
      if (invalidos.has(id)) continue;
      // unir rol solo del origen correspondiente (evita doble contabilidad roaming+local)
      unirRolApp(apps.get(id), g360Dir, nombre, nowMs, ctx, ROLES_POR_ORIGEN[origen]);
    }
  }
  return apps;
}

/**
 * Construye el esqueleto de una app.
 */
function construirApp(id, nombre, kind, nowMs, ctx) {
  const roles = {};
  for (const rol of APP_ROLES) roles[rol] = null;
  roles['global-tooling'] = null;
  return {
    id,
    vendor: 'g360',
    app: nombre,
    kind,
    roots: {},
    estado: 'ok',
    tamanoBytes: 0,
    ultimoUso: null,
    roles,
    hallazgos: [],
  };
}

/**
 * Une un rol de app a partir de la ruta resuelta.
 * @param {Object} app
 * @param {string} g360Dir
 * @param {string} nombre
 * @param {number} nowMs
 * @param {Object} ctx
 */
function unirRolApp(app, g360Dir, nombre, nowMs, ctx, roles) {
  for (const rol of roles) {
    const rp = resolveRolePath({ mode: ctx.mode, root: ctx.root, app: nombre, rol });
    if (!rp) continue;
    const { stat, error } = lstatSafe(rp);
    if (error || !stat || !stat.isDirectory()) {
      // rol ausente o no aplicable => null
      if (app.roles[rol] === null) app.roles[rol] = null;
      continue;
    }
    // rol presente: evaluar
    const ev = evaluarRol({ rol, dirPath: rp, presente: true, nowMs });
    app.roles[rol] = {
      presente: true,
      tamanoBytes: ev.tamanoBytes,
      archivos: ev.archivos,
      ultimoUso: ev.ultimoUso,
    };
    app.tamanoBytes += ev.tamanoBytes;
    if (ev.ultimoUso) {
      const um = new Date(ev.ultimoUso).getTime();
      const au = app.ultimoUso ? new Date(app.ultimoUso).getTime() : 0;
      if (um > au) app.ultimoUso = ev.ultimoUso;
    }
    app.hallazgos.push(...ev.hallazgos);
  }
}

/**
 * Agrega la entrada sintética global-tooling.
 * @param {Map} apps
 * @param {Object} ctx
 * @param {number} nowMs
 */
function agregarGlobalTooling(apps, ctx, nowMs) {
  const id = appId('global-tooling');
  const roots = resolveGlobalToolingRoots(ctx);
  const gtRoles = {};
  for (const rol of APP_ROLES) gtRoles[rol] = null;
  const ev = evaluarGlobalTooling({ roots, nowMs });
  gtRoles['global-tooling'] = {
    presente: ev.presente,
    tamanoBytes: ev.tamanoBytes,
    archivos: ev.archivos,
    ultimoUso: ev.ultimoUso,
  };

  const hallazgos = [...ev.hallazgos];
  // NOMBRE_RESERVADO si existe el dir físico G360\global-tooling en roaming o local.
  const g360GtRoaming = ctx.mode === 'sandbox'
    ? path.join(ctx.root, 'roaming-appdata', 'G360', 'global-tooling')
    : (process.env.APPDATA ? path.join(process.env.APPDATA, 'G360', 'global-tooling') : null);
  const g360GtLocal = ctx.mode === 'sandbox'
    ? path.join(ctx.root, 'local-appdata', 'G360', 'global-tooling')
    : (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'G360', 'global-tooling') : null);
  let gtExiste = false;
  let gtRuta = null;
  for (const dir of [g360GtRoaming, g360GtLocal]) {
    if (!dir) continue;
    const { stat } = lstatSafe(dir);
    if (!!stat && stat.isDirectory() && !stat.isSymbolicLink()) { gtExiste = true; gtRuta = dir; break; }
  }
  if (gtExiste) {
    hallazgos.push({
      codigo: 'NOMBRE_RESERVADO',
      severidad: 'warn',
      mensaje: 'Directorio reservado G360\\global-tooling existe; no se agrega como app',
      ruta: gtRuta || null,
    });
  }

  const estado = hallazgos.some((h) => h.severidad === 'error') ? 'error'
    : hallazgos.length > 0 ? 'hallazgos' : 'ok';

  apps.set(id, {
    id,
    vendor: 'g360',
    app: 'global-tooling',
    kind: 'global-tooling',
    roots: Object.fromEntries(roots.map((r) => [r.label, r.path])),
    estado,
    tamanoBytes: ev.tamanoBytes,
    ultimoUso: ev.ultimoUso,
    roles: gtRoles,
    hallazgos,
  });
}

/**
 * Construye el documento de auditoría completo.
 * @param {Object} options { json, root, nowMs }
 * @returns {{doc, codigoSalida:number}}
 */
/**
 * Audita la base de cuarentena de uninstall (<g360Dir>/_quarantine).
 * Genera hallazgos CUARENTENA_EXPIRADA (dir de app en cuarentena con edad >
 * TTL_DIAS) y CUARENTENA_ILEGIBLE (no se puede leer la base o un nivel de
 * timestamp). Read-only: nunca escribe ni borra.
 * ADV-009/ADV-0010.
 * @param {string} g360DirLocal ruta del directorio G360 de local-appdata
 * @param {number} ahoraMs reloj para edadDias del mtime del dir <app>
 * @param {Object} fsImpl
 * @returns {Array<{codigo,severidad,mensaje,ruta,app,rol,edadDias}>}
 */
function auditarCuarentena(g360DirLocal, ahoraMs, fsImpl) {
  const hallazgos = [];
  const baseCu = path.join(g360DirLocal, '_quarantine');
  // Seguridad: lstat de la base antes de readdir; nunca seguir symlink/junction.
  let statBase;
  try {
    statBase = fsImpl.lstatSync(baseCu);
  } catch (err) {
    const code = err && err.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return hallazgos; // no hay cuarentena
    hallazgos.push({
      codigo: 'CUARENTENA_ILEGIBLE',
      severidad: 'error',
      mensaje: `No se pudo leer la base de cuarentena '${baseCu}': ${err && err.message}`,
      ruta: baseCu,
      rol: 'cuarentena',
      app: null,
      edadDias: null,
    });
    return hallazgos;
  }
  if (statBase && statBase.isSymbolicLink()) {
    hallazgos.push({
      codigo: 'CUARENTENA_ILEGIBLE',
      severidad: 'error',
      mensaje: `La base de cuarentena '${baseCu}' es symlink/junction; no se sigue`,
      ruta: baseCu,
      rol: 'cuarentena',
      app: null,
      edadDias: null,
    });
    return hallazgos;
  }
  if (!statBase || !statBase.isDirectory()) {
    hallazgos.push({
      codigo: 'CUARENTENA_ILEGIBLE',
      severidad: 'error',
      mensaje: `La base de cuarentena '${baseCu}' no es un directorio`,
      ruta: baseCu,
      rol: 'cuarentena',
      app: null,
      edadDias: null,
    });
    return hallazgos;
  }
  let entries;
  try {
    entries = fsImpl.readdirSync(baseCu);
  } catch (err) {
    const code = err && err.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return hallazgos; // no hay cuarentena
    hallazgos.push({
      codigo: 'CUARENTENA_ILEGIBLE',
      severidad: 'error',
      mensaje: `No se pudo leer la base de cuarentena '${baseCu}': ${err && err.message}`,
      ruta: baseCu,
      rol: 'cuarentena',
      app: null,
      edadDias: null,
    });
    return hallazgos;
  }
  for (const ts of entries) {
    const tsDir = path.join(baseCu, ts);
    let statTs;
    try { statTs = fsImpl.lstatSync(tsDir); } catch { continue; }
    if (!statTs || !statTs.isDirectory()) continue;
    let apps;
    try { apps = fsImpl.readdirSync(tsDir); } catch {
      hallazgos.push({
        codigo: 'CUARENTENA_ILEGIBLE',
        severidad: 'error',
        mensaje: `No se pudo leer el nivel de timestamp '${ts}' en cuarentena`,
        ruta: tsDir,
        rol: 'cuarentena',
        app: null,
        edadDias: null,
      });
      continue;
    }
    for (const app of apps) {
      const appDir = path.join(tsDir, app);
      let statApp;
      try { statApp = fsImpl.lstatSync(appDir); } catch { continue; }
      if (!statApp || !statApp.isDirectory()) continue;
      const edad = Math.round(edadDias(statApp.mtimeMs, ahoraMs) * 100) / 100;
      if (edad > TTL_DIAS) {
        hallazgos.push({
          codigo: 'CUARENTENA_EXPIRADA',
          severidad: 'warn',
          mensaje: `Cuarentena de app '${app}' (ts ${ts}) expirada: ${edad} días > ${TTL_DIAS}`,
          ruta: appDir,
          rol: 'cuarentena',
          app,
          edadDias: edad,
        });
      }
    }
  }
  return hallazgos;
}

function auditarAppdata(options = {}, deps = {}) {
  const nowMs = typeof options.nowMs === 'number' ? options.nowMs : Date.now();
  const reloj = crearReloj({ nowMs });
  const ctx = {
    mode: options.root ? 'sandbox' : 'real',
    root: options.root || null,
  };
  const fsImpl = deps.fs || fs;

  const { apps, raices, errorGlobal } = descubrirAppsReales(ctx, reloj(), fsImpl);
  agregarGlobalTooling(apps, ctx, reloj());
  // ADV-008/009/010: hallazgos de cuarentena participan del estado global
  // con precedencia error > hallazgos > ok.
  const hallazgosCuarentena = raices.localAppData
    ? auditarCuarentena(raices.localAppData, reloj(), fsImpl)
    : [];
  const cuarentenaError = hallazgosCuarentena.filter((h) => h.severidad === 'error').length;
  const cuarentenaHallazgo = hallazgosCuarentena.filter((h) => h.severidad === 'warn').length;
  const cuarentenaErrorMsgs = hallazgosCuarentena
    .filter((h) => h.severidad === 'error')
    .map((h) => h.mensaje);

  // Finalizar estado de cada app (precedencia: error > hallazgos > ok, F-18).
  for (const app of apps.values()) {
    if (app.estado === 'error') continue;
    const tieneError = app.hallazgos.some((h) => h.severidad === 'error');
    app.estado = tieneError ? 'error'
      : app.hallazgos.length > 0 ? 'hallazgos' : 'ok';
  }

  // Inventariadas: raíces que existen y se pudieron listar.
  const inventariadas = {};
  for (const [label, p] of Object.entries(raices)) {
    inventariadas[label] = { existe: !p ? false : fs.existsSync(p), ruta: p || null };
  }

  const appsArray = Array.from(apps.values()).sort((a, b) => a.id.localeCompare(b.id));

  const findings = [];
  let totalBytes = 0;
  const rolesResumen = {};
  for (const rol of [...APP_ROLES, 'global-tooling']) rolesResumen[rol] = { apps: 0, bytes: 0 };

  let conHallazgos = 0;
  let conError = 0;

  for (const app of appsArray) {
    totalBytes += app.tamanoBytes;
    if (app.estado === 'hallazgos') conHallazgos += 1;
    if (app.estado === 'error') conError += 1;
    for (const hallazgo of app.hallazgos) {
      findings.push({
        codigo: hallazgo.codigo,
        severidad: hallazgo.severidad,
        mensaje: hallazgo.mensaje,
        ruta: hallazgo.ruta || null,
        rol: hallazgo.rol || null,
        tamanoBytes: hallazgo.tamanoBytes || null,
        edadDias: hallazgo.edadDias || null,
        app: app.id,
      });
    }
    for (const rol of APP_ROLES) {
      const r = app.roles[rol];
      if (r && r.presente) {
        rolesResumen[rol].apps += 1;
        rolesResumen[rol].bytes += r.tamanoBytes;
      }
    }
    const gt = app.roles['global-tooling'];
    if (gt && gt.presente) {
      rolesResumen['global-tooling'].apps += 1;
      rolesResumen['global-tooling'].bytes += gt.tamanoBytes;
    }
  }

  // errores de raíz (RAIZ_NO_DISPONIBLE): un finding top-level por raíz ilegible con ruta
  let erroresRaiz = 0;
  if (errorGlobal) {
    for (const err of errorGlobal) {
      findings.push({
        codigo: err.codigo,
        severidad: 'error',
        mensaje: err.mensaje,
        ruta: err.ruta || null,
        rol: null,
        tamanoBytes: null,
        edadDias: null,
        app: null,
      });
      erroresRaiz += 1;
    }
  }

  // Hallazgos de cuarentena (ADV-008/009/010) como findings top-level.
  for (const h of hallazgosCuarentena) {
    findings.push({
      codigo: h.codigo,
      severidad: h.severidad,
      mensaje: h.mensaje,
      ruta: h.ruta || null,
      rol: h.rol || null,
      tamanoBytes: null,
      edadDias: h.edadDias || null,
      app: h.app || null,
    });
  }

  // errores de rol/raíz no disponibles cuentan como app en error si hay LECTURA_ERROR/RAIZ_NO_DISPONIBLE
  const estadoGlobal = errorGlobal ? 'error'
    : conError > 0 || cuarentenaError > 0 ? 'error'
    : conHallazgos > 0 || cuarentenaHallazgo > 0 ? 'hallazgos' : 'ok';

  const doc = {
    schemaVersion: SCHEMA_VERSION,
    comando: COMANDO,
    generadoEn: new Date(reloj()).toISOString(),
    estado: estadoGlobal,
    objetivo: options.root || (process.env.APPDATA || process.env.LOCALAPPDATA || '<ninguna>'),
    raices: {
      config: raices.config,
      localAppData: raices.localAppData,
      home: raices.home,
      inventariadas,
    },
    apps: appsArray.map((app) => ({
      id: app.id,
      vendor: app.vendor,
      app: app.app,
      kind: app.kind,
      roots: app.roots,
      estado: app.estado,
      tamanoBytes: app.tamanoBytes,
      ultimoUso: app.ultimoUso,
      roles: app.roles,
      hallazgos: app.hallazgos.map((h) => ({
        codigo: h.codigo,
        severidad: h.severidad,
        mensaje: h.mensaje,
        ruta: h.ruta || null,
        rol: h.rol || null,
        tamanoBytes: h.tamanoBytes || null,
        edadDias: h.edadDias || null,
      })),
    })),
    resumen: {
      apps: appsArray.length,
      ok: appsArray.filter((a) => a.estado === 'ok').length,
      conHallazgos,
      conError,
      erroresRaiz,
      hallazgos: findings.length,
      bytes: totalBytes,
      roles: rolesResumen,
    },
    findings,
    error: errorGlobal
      ? { codigo: 'RAIZ_NO_DISPONIBLE', mensaje: errorGlobal.map((e) => e.mensaje).join('; ') }
      : cuarentenaErrorMsgs.length > 0
        ? { codigo: 'CUARENTENA_ILEGIBLE', mensaje: cuarentenaErrorMsgs.join('; ') }
        : null,
  };

  const codigoSalida = estadoGlobal === 'error' ? 2 : estadoGlobal === 'hallazgos' ? 1 : 0;
  return { doc, codigoSalida };
}

/**
 * Salida humana.
 * @param {Object} doc
 */
function imprimirHumano(doc) {
  console.log(chalk.bold.cyan('\n🧹 Auditoría de datos de appdata (G360)\n'));
  console.log(chalk.gray(`Comando: ${doc.comando}  ·  Generado: ${doc.generadoEn}`));
  console.log(chalk.gray(`Estado: ${doc.estado}  ·  Objetivo: ${doc.objetivo}\n`));

  console.log(chalk.bold('Raíces:'));
  console.log(`  config:       ${doc.raices.config || '— (APPDATA no definida)'}`);
  console.log(`  localAppData: ${doc.raices.localAppData || '— (LOCALAPPDATA no definida)'}`);
  console.log(`  home:         ${doc.raices.home || '—'}\n`);

  console.log(chalk.bold(`Apps (${doc.resumen.apps}):`));
  if (doc.apps.length === 0) {
    console.log(chalk.gray('  (ninguna app descubierta)'));
  } else {
    const nameWidth = Math.max(10, ...doc.apps.map((a) => a.id.length));
    console.log(chalk.bold(pad('ID', nameWidth)) + '  ' +
      chalk.bold(pad('Estado', 10)) + '  ' +
      chalk.bold(pad('Bytes', 10)) + '  ' +
      chalk.bold(pad('Último uso', 24)) + '  ' +
      chalk.bold('Roles'));
    console.log(chalk.gray('-'.repeat(nameWidth + 62)));
    for (const app of doc.apps) {
      const rolesTxt = APP_ROLES.map((rol) => {
        const r = app.roles[rol];
        if (!r) return `${rol}:—`;
        return `${rol}:${r.presente ? r.tamanoBytes + 'B' : '—'}`;
      }).join(' ');
      console.log(
        chalk.bold(pad(app.id, nameWidth)) + '  ' +
        padEstado(app.estado) + '  ' +
        pad(app.tamanoBytes, 10) + '  ' +
        pad(app.ultimoUso || '—', 24) + '  ' +
        rolesTxt
      );
      for (const h of app.hallazgos) {
        console.log(`    ⚠ ${h.codigo}: ${h.mensaje}`);
      }
    }
  }

  // Hallazgos top-level (cuarentena y raíces ilegibles): no pertenecen a una app
  // de `doc.apps`, así que se muestran aparte para explicar estado/exit.
  const hallazgosTop = (doc.findings || []).filter((f) => f.app === null || f.rol === 'cuarentena');
  if (hallazgosTop.length > 0) {
    console.log('\n' + chalk.bold('Hallazgos de cuarentena / raíz:'));
    for (const f of hallazgosTop) {
      console.log(`  ⚠ ${f.codigo} [${f.severidad}]: ${f.mensaje}`);
      if (f.ruta) console.log(chalk.gray(`    Ruta: ${f.ruta}`));
    }
  }

  console.log('\n' + chalk.bold('Resumen:'));
  console.log(`  apps: ${doc.resumen.apps}  ·  ok: ${doc.resumen.ok}  ·  con hallazgos: ${doc.resumen.conHallazgos}  ·  con error: ${doc.resumen.conError}`);
  console.log(`  hallazgos totales: ${doc.resumen.hallazgos}  ·  bytes: ${doc.resumen.bytes}`);
  console.log('  roles:');
  for (const [rol, r] of Object.entries(doc.resumen.roles)) {
    console.log(`    ${rol}: ${r.apps} app(s), ${r.bytes} B`);
  }

  if (doc.error) {
    console.log(chalk.red(`\n❌ Error global: ${doc.error.codigo} - ${doc.error.mensaje}`));
  }

  const icon = doc.estado === 'error' ? '❌' : doc.estado === 'hallazgos' ? '⚠️' : '✅';
  console.log(`${icon} Resultado: ${doc.estado.toUpperCase()}\n`);
}

function padEstado(estado) {
  if (estado === 'error') return chalk.red(pad('error', 10));
  if (estado === 'hallazgos') return chalk.yellow(pad('hallazgos', 10));
  return chalk.green(pad('ok', 10));
}

function pad(text, width) {
  const value = String(text);
  return value.length >= width ? value : value + ' '.repeat(width - value.length);
}

export { auditarAppdata, imprimirHumano, hijosInmediatos, descubrirDesdeDirs };

