#!/usr/bin/env node
/**
 * g360-hygiene.mjs — Helpers de higiene de datos por stack (plantillas G360, Node/JS, ESM).
 * Contrato: docs/data-hygiene.md §1-4 (idéntico al helper Python src/core/g360_hygiene.py).
 *
 * Roles y raices (Windows exactas):
 *   config = %APPDATA%\G360\<app>            (roaming, APPDATA)
 *   state  = %LOCALAPPDATA%\G360\<app>\state (local, LOCALAPPDATA)
 *   cache  = %LOCALAPPDATA%\G360\<app>\cache
 *   logs   = %LOCALAPPDATA%\G360\<app>\logs
 *   tmp    = %LOCALAPPDATA%\G360\<app>\tmp
 *   data   = %LOCALAPPDATA%\G360\<app>\data
 *
 * Fuera de Windows: XDG_CONFIG_HOME/~/.config/G360/<app> y
 * XDG_DATA_HOME/~/.local/share/G360/<app>/<rol>.
 *
 * TTL (segundos, now - mtime > ttl estricto; mtime futuro no borra):
 *   cache = 30d, logs = 7d, tmp huérfanos = 24 h.
 * Topes (bytes): cache = 200 MB, logs = 20 MB, tmp = sin tope.
 *
 * Sweep: solo archivos regulares, recursivo dentro del dir del rol, no desciende
 * symlinks/junctions (no los toca), no borra/renombra directorios, NUNCA toca
 * config/state/data, idempotente, dir de rol ausente => no-op (no crear).
 * Best-effort: un error por archivo no aborta.
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'node:url';

const APP_ROLES = ['config', 'state', 'cache', 'logs', 'tmp', 'data'];
const SWEEP_ROLES = ['cache', 'logs', 'tmp'];
const TTL_SECONDS = { cache: 30 * 24 * 60 * 60, logs: 7 * 24 * 60 * 60, tmp: 24 * 60 * 60 };
const DEFAULT_LIMITS = { cache: 200 * 1024 * 1024, logs: 20 * 1024 * 1024, tmp: null };
const SLUG_RE = /^[a-z0-9][a-z0-9._-]*$/;
const IS_WINDOWS = os.platform() === 'win32';

// env-paths se carga de forma real (ESM) a nivel de modulo. Es opcional: si no
// esta instalado, envPathsMod queda null y se usa el fallback por env.
let envPathsMod = null;
try {
  const m = await import('env-paths');
  envPathsMod = m.default || m;
} catch (_) {
  envPathsMod = null;
}

function esSlugValido(app) {
  return typeof app === 'string' && app.length > 0 && SLUG_RE.test(app);
}

function slugify(nombre) {
  const out = [];
  for (const ch of String(nombre).toLowerCase()) {
    if (/[a-z0-9._-]/.test(ch)) out.push(ch);
    else out.push('-');
  }
  let slug = out.join('').replace(/^[-._]+|[-._]+$/g, '');
  if (slug.length && !/[a-z0-9_]/.test(slug[0])) slug = 'a' + slug;
  return slug || 'app';
}

/** env es el "real" del proceso actual (sin inyeccion de sandbox). */
function envEsReal(env) {
  return (
    env.APPDATA === process.env.APPDATA &&
    env.LOCALAPPDATA === process.env.LOCALAPPDATA &&
    env.XDG_CONFIG_HOME === process.env.XDG_CONFIG_HOME
  );
}

/** Normaliza raiz de env-paths en Windows (...\G360\Config | \Data => raiz G360). */
function normalizarRaizWindows(raiz) {
  if (!raiz) return raiz;
  const base = path.basename(raiz);
  if (base === 'Config' || base === 'Data') return path.dirname(raiz);
  return raiz;
}

function raicesEnvPaths(env = process.env) {
  // env-paths solo como fuente primaria cuando env coincide con el real del proceso.
  // En tests con env inyectado (sandbox) no hay env-paths instalado y, ademas,
  // el env difiere => fallback directo.
  if (envPathsMod && envEsReal(env)) {
    try {
      const dirs = envPathsMod('G360', { suffix: '' });
      let config = normalizarRaizWindows(dirs && dirs.config);
      let data = normalizarRaizWindows(dirs && dirs.data);
      if (config && data) return { config, data };
    } catch (_) { /* fallback */ }
  }
  return { config: raizConfig(env), data: raizLocal(env) };
}

/** Resuelve la raiz de config (roaming) segun env inyectable. */
function raizConfig(env = process.env) {
  if (IS_WINDOWS) {
    const appdata = env.APPDATA;
    if (appdata) return path.join(appdata, 'G360');
  } else {
    const xdg = env.XDG_CONFIG_HOME || path.join(env.HOME || os.homedir(), '.config');
    return path.join(xdg, 'G360');
  }
  return path.join(env.HOME || os.homedir(), '.config', 'G360');
}

/** Resuelve la raiz local (no roaming). */
function raizLocal(env = process.env) {
  if (IS_WINDOWS) {
    const local = env.LOCALAPPDATA;
    if (local) return path.join(local, 'G360');
  } else {
    const xdg = env.XDG_DATA_HOME || path.join(env.HOME || os.homedir(), '.local', 'share');
    return path.join(xdg, 'G360');
  }
  return path.join(env.HOME || os.homedir(), '.local', 'share', 'G360');
}

export function getDirs(app, { env = process.env } = {}) {
  if (!esSlugValido(app)) {
    throw new Error(`app invalida (slug requerido ^[a-z0-9][a-z0-9._-]*$): ${JSON.stringify(app)}`);
  }
  const { config: configRoot, data: localRoot } = raicesEnvPaths(env);
  const appLocal = path.join(localRoot, app);
  return {
    config: path.join(configRoot, app),
    state: path.join(appLocal, 'state'),
    cache: path.join(appLocal, 'cache'),
    logs: path.join(appLocal, 'logs'),
    tmp: path.join(appLocal, 'tmp'),
    data: path.join(appLocal, 'data'),
  };
}

export function ensureDirs(app, { env = process.env } = {}) {
  const dirs = getDirs(app, { env });
  try { fs.mkdirSync(dirs.config, { recursive: true }); } catch (_) { /* no-op */ }
  for (const rol of ['state', 'cache', 'logs', 'tmp', 'data']) {
    try { fs.mkdirSync(dirs[rol], { recursive: true }); } catch (_) { /* no-op */ }
  }
  return dirs;
}

/** Itera archivos regulares bajo roleDir sin seguir symlinks/junctions. */
function* iterRegularFiles(roleDir) {
  if (!roleDir || !fs.existsSync(roleDir)) return;
  let entries;
  try {
    entries = fs.readdirSync(roleDir, { withFileTypes: true });
  } catch (_) {
    return;
  }
  for (const entry of entries) {
    const full = path.join(roleDir, entry.name);
    try {
      if (entry.isSymbolicLink()) {
        // no sigue ni toca symlinks/junctions
        continue;
      }
      if (entry.isDirectory()) {
        yield* iterRegularFiles(full);
      } else if (entry.isFile()) {
        const st = fs.statSync(full);
        yield { path: full, mtime: st.mtimeMs, size: st.size };
      }
    } catch (_) {
      continue;
    }
  }
}

function limitePara(rol, limits) {
  if (limits && limits[rol] !== undefined && limits[rol] !== null) return limits[rol];
  return DEFAULT_LIMITS[rol];
}

export function sweep(app, { env = process.env, now = null, limits = {} } = {}) {
  if (!esSlugValido(app)) {
    throw new Error(`app invalida (slug requerido): ${JSON.stringify(app)}`);
  }
  if (now === null) now = Date.now() / 1000;
  const dirs = getDirs(app, { env });
  const resumen = {};
  for (const rol of SWEEP_ROLES) {
    resumen[rol] = { borrados: 0, bytes: 0 };
    const roleDir = dirs[rol];
    if (!fs.existsSync(roleDir)) continue;
    const ttl = TTL_SECONDS[rol];
    const limite = limitePara(rol, limits);
    const archivos = [];
    for (const f of iterRegularFiles(roleDir)) archivos.push(f);
    const porTtl = [];
    let restantes = [];
    let totalRestantes = 0;
    for (const f of archivos) {
      const edad = now - f.mtime / 1000;
      if (edad > ttl && f.mtime / 1000 <= now) porTtl.push(f);
      else { restantes.push(f); totalRestantes += f.size; }
    }
    let borrados = 0;
    let bytesBorrados = 0;
    for (const f of porTtl) {
      try {
        fs.unlinkSync(f.path);
        bytesBorrados += f.size;
        borrados += 1;
      } catch (_) { continue; }
    }
    if (limite !== null && totalRestantes > limite) {
      restantes.sort((a, b) => a.mtime - b.mtime);
      for (const f of restantes) {
        if (totalRestantes <= limite) break;
        try {
          fs.unlinkSync(f.path);
          totalRestantes -= f.size;
          bytesBorrados += f.size;
          borrados += 1;
        } catch (_) { continue; }
      }
    }
    resumen[rol] = { borrados, bytes: bytesBorrados };
  }
  return resumen;
}

/** Deriva el app id con precedencia: G360_APP_ID > skill.json(name) > package.json(name) > basename(cwd), slugificado. */
function derivarAppId(env = process.env) {
  try {
    if (env.G360_APP_ID) return slugify(env.G360_APP_ID);
    const skill = buscarSkillJson();
    if (skill) {
      const datos = JSON.parse(fs.readFileSync(skill, 'utf8'));
      if (datos.name) return slugify(datos.name);
    }
    const pkg = leerPackageJsonCerca();
    if (pkg && pkg.name) return slugify(pkg.name);
  } catch (_) { /* no-op */ }
  return slugify(path.basename(process.cwd()));
}

/** sweep al inicio best-effort: deriva app id y barre; nunca lanza. */
export function sweepAtStartup({ env = process.env, now = null, limits = {} } = {}) {
  try {
    sweep(derivarAppId(env), { env, now, limits });
  } catch (_) {
    // best-effort: nunca interrumpe el arranque
  }
}

function buscarSkillJson() {
  let dir = path.resolve(process.cwd());
  for (let i = 0; i < 6; i++) {
    const cand = path.join(dir, 'skill.json');
    if (fs.existsSync(cand)) return cand;
    const padre = path.dirname(dir);
    if (padre === dir) break;
    dir = padre;
  }
  return null;
}

function leerPackageJsonCerca() {
  try {
    // script esta en <root>/scripts/g360-hygiene.mjs => package.json en <root>
    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const root = path.dirname(scriptDir);
    const cand = path.join(root, 'package.json');
    if (fs.existsSync(cand)) return JSON.parse(fs.readFileSync(cand, 'utf8'));
  } catch (_) { /* no-op */ }
  return null;
}

// ---------- CLI ----------
const SCRIPT_URL = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SCRIPT_URL)) {
  (async () => {
    try {
      const app = derivarAppId(process.env);
      const resumen = sweep(app);
      console.log(`g360-hygiene: app=${app} ${JSON.stringify(resumen)}`);
    } catch (err) {
      console.error(`g360-hygiene: error ${err.message}`);
    }
    process.exit(0);
  })();
}

