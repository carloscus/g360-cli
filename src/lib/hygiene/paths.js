/**
 * @file src/lib/hygiene/paths.js
 * @description Resolución de raíces y rutas para la higiene de appdata de apps G360.
 *
 * Reales: %APPDATA%\G360\<app> (config/roaming) y %LOCALAPPDATA%\G360\<app> (state/cache/logs/tmp/data).
 * Sandbox (--root): <root>/roaming-appdata/G360/<app> y <root>/local-appdata/G360/<app>/{...}.
 * global-tooling: allowlist literal bajo os.homedir() (4 raíces), nunca barrido automático.
 * Nunca hay fallback silencioso a home: raíz no disponible => null, sin finding.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Nombres reservados de Windows (case-insensitive).
const RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

// Slug válido por segmento: inicia con alnum, luego alnum/punto/guion/guion_bajo.
const SLUG_RE = /^[a-z0-9][a-z0-9._-]*$/;

// Roles permitidos para sweep (cache/logs/tmp). Nunca config/state/data/global-tooling.
export const SWEEP_ROLES = new Set(['cache', 'logs', 'tmp']);

// Roles de app convencional (sin global-tooling).
export const APP_ROLES = ['config', 'state', 'cache', 'logs', 'tmp', 'data'];

// Raíces de global-tooling (siempre estas 4, bajo home).
export const GLOBAL_TOOLING_ROOTS = [
  '.agents',
  '.g360',
  path.join('.config', 'opencode'),
  path.join('.config', 'kilo'),
];

const ID_PREFIX = 'g360/';

/**
 * ID estable de app: g360/<app>. Vendor siempre "g360".
 * @param {string} app
 * @returns {string}
 */
export function appId(app) {
  return `${ID_PREFIX}${String(app).toLowerCase()}`;
}

/**
 * Vendor del ID (siempre "g360").
 * @param {string} id
 * @returns {string}
 */
export function vendorOf(id) {
  return id.startsWith(ID_PREFIX) ? 'g360' : id.split('/')[0];
}

/**
 * Nombre de app extraído del ID.
 * @param {string} id
 * @returns {string}
 */
export function appOfId(id) {
  return id.startsWith(ID_PREFIX) ? id.slice(ID_PREFIX.length) : id;
}

/**
 * Valida un slug de segmento de app.
 * @param {string} name
 * @returns {boolean}
 */
export function isValidSlug(name) {
  if (typeof name !== 'string' || name.length === 0) return false;
  // Punto o espacio final: nombres como 'app.' o 'app ' son invocables/ambiguos en Windows.
  if (name.endsWith('.') || name.endsWith(' ')) return false;
  if (!SLUG_RE.test(name)) return false;
  // Reservados Windows (case-insensitive), con o sin extensión: la base antes
  // del primer '.' es lo que el SO trata como nombre de dispositivo.
  // 'CON.txt' y 'NUL.json' quedan rechazados; 'app.v1' sigue válido (base 'app' no reservada).
  const baseNombre = String(name).split('.')[0];
  if (RESERVED_NAMES.has(baseNombre.toUpperCase())) return false;
  return true;
}

/**
 * Devuelve el error de validación de un nombre de app, o null si es válido.
 * Códigos: 'NOMBRE_INVALIDO' / 'NOMBRE_RESERVADO'.
 * @param {string} name
 * @returns {string|null}
 */
export function nombreError(name) {
  if (typeof name !== 'string' || name.length === 0) return 'NOMBRE_INVALIDO';
  if (name.includes('..') || name.includes('/') || name.includes('\\')) {
    return 'NOMBRE_INVALIDO';
  }
  // Punto o espacio final: nombres como 'app.' o 'app ' son invocables/ambiguos en Windows.
  if (name.endsWith('.') || name.endsWith(' ')) return 'NOMBRE_INVALIDO';
  // Reservados Windows (case-insensitive), con o sin extensión: la base antes
  // del primer '.' es lo que el SO trata como nombre de dispositivo.
  // 'CON.txt' y 'NUL.json' quedan reservados; 'app.v1' sigue válido (base 'app' no reservada).
  const baseNombre = String(name).split('.')[0];
  if (RESERVED_NAMES.has(baseNombre.toUpperCase())) return 'NOMBRE_RESERVADO';
  if (!SLUG_RE.test(name.toLowerCase())) return 'NOMBRE_INVALIDO';
  return null;
}

/**
 * Resuelve la raíz de una app para un rol, según el modo (real o sandbox).
 * @param {Object} ctx
 * @param {string} ctx.mode 'real' | 'sandbox'
 * @param {string} [ctx.root] ruta raíz del sandbox
 * @param {string} ctx.app nombre de app
 * @param {string} ctx.rol rol
 * @returns {string|null} ruta o null si no aplica / no disponible
 */
export function resolveRolePath(ctx) {
  const { mode, root, app, rol } = ctx;
  if (!app || !rol) return null;

  if (mode === 'sandbox') {
    if (!root) return null;
    if (rol === 'config') {
      return path.join(root, 'roaming-appdata', 'G360', app);
    }
    if (APP_ROLES.includes(rol)) {
      return path.join(root, 'local-appdata', 'G360', app, rol);
    }
    if (rol === 'global-tooling') return null; // global-tooling no es rol de app en sandbox per-app
    return null;
  }

  // real
  const appData = process.env.APPDATA;
  const localAppData = process.env.LOCALAPPDATA;
  if (rol === 'config') {
    if (!appData) return null;
    return path.join(appData, 'G360', app);
  }
  if (APP_ROLES.includes(rol) && rol !== 'config') {
    if (!localAppData) return null;
    return path.join(localAppData, 'G360', app, rol);
  }
  return null;
}

/**
 * Resuelve las raíces de global-tooling (perfil del usuario).
 * @param {Object} ctx { mode, root }
 * @returns {Array<{label:string, path:string|null}>}
 */
export function resolveGlobalToolingRoots(ctx) {
  const { mode, root } = ctx;
  const home = os.homedir();
  if (mode === 'sandbox') {
    if (!root) return [];
    return GLOBAL_TOOLING_ROOTS.map((r) => ({
      label: r,
      path: path.join(root, 'home', r),
    }));
  }
  if (!home) return [];
  return GLOBAL_TOOLING_ROOTS.map((r) => ({
    label: r,
    path: path.join(home, r),
  }));
}

/**
 * Raíces reales de la app (roaming + local) para discovery. Devuelve las
 * disponibles (no null). Nunca fallback a home.
 * @param {string} app
 * @returns {Array<{rol:string, path:string|null, env?:string}>}
 */
export function appRealRoots(app) {
  const appData = process.env.APPDATA;
  const localAppData = process.env.LOCALAPPDATA;
  const roots = [];
  if (appData) {
    roots.push({ rol: 'config', path: path.join(appData, 'G360', app), env: 'APPDATA' });
  } else {
    roots.push({ rol: 'config', path: null, env: 'APPDATA' });
  }
  if (localAppData) {
    for (const rol of ['state', 'cache', 'logs', 'tmp', 'data']) {
      roots.push({
        rol,
        path: path.join(localAppData, 'G360', app, rol),
        env: 'LOCALAPPDATA',
      });
    }
  } else {
    for (const rol of ['state', 'cache', 'logs', 'tmp', 'data']) {
      roots.push({ rol, path: null, env: 'LOCALAPPDATA' });
    }
  }
  return roots;
}

/**
 * Verifica contención: child debe estar dentro de base (sin salir del árbol).
 * @param {string} child
 * @param {string} base
 * @returns {boolean}
 */
export function isWithin(child, base) {
  const rel = path.relative(base, child);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Normaliza un nombre de app a minúsculas para comparación.
 * @param {string} name
 * @returns {string}
 */
export function normalizeAppName(name) {
  return String(name).toLowerCase();
}
