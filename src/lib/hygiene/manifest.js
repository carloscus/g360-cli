/**
 * @file src/lib/hygiene/manifest.js
 * @description Validación y resolución del manifiesto de desinstalación (install-manifest.json).
 *
 * Ubicación fija: %LOCALAPPDATA%\G360\<app>\install-manifest.json (real) o
 * <root>/local-appdata/G360/<app>/install-manifest.json (sandbox --root).
 * Schema estricto: solo propiedades propias (Object.getOwnPropertyNames), rechaza
 * __proto__/constructor/prototype y props desconocidas en top y entries.
 */

import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 1024 * 1024; // 1 MiB
const SCHEMA_VERSION = 1;
const ROLES = new Set(['config', 'state', 'cache', 'logs', 'tmp', 'data']);
const ACCIONES = new Set(['remove', 'ask', 'keep']);
const ENTRY_PROPS = new Set(['path', 'role', 'action', 'required']);
const TOP_PROPS = new Set(['schemaVersion', 'app', 'vendor', 'entries']);

// Nombres reservados de dispositivo Windows (case-insensitive, con o sin extensión).
const RESERVED_DEVICES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

// ---------------------------------------------------------------------------
// Predicado de contención propio (no modifica isWithin de paths.js)
// ---------------------------------------------------------------------------

/**
 * Verifica que `child` esté dentro o sea igual a `base`.
 * rel = path.relative(base, child); ok si rel === '' o
 * (!rel.startsWith('..') && !path.isAbsolute(rel)).
 * Comparación case-insensitive explícita (lowercase ambos).
 * @param {string} base
 * @param {string} child
 * @returns {boolean}
 */
export function isWithinOrEqual(base, child) {
  const rel = path.relative(base, child);
  if (rel === '') return true;
  // '..' como segmento exacto (o seguido de separador) sale del árbol.
  // Un segmento legítimo tipo '..foo' no empieza con '..' + separador.
  if (rel === '..' || rel.startsWith('..' + path.sep)) return false;
  if (path.isAbsolute(rel)) return false;
  return true;
}

/**
 * Contención comparando lowercased (Windows case-insensitive).
 * @param {string} base
 * @param {string} child
 * @returns {boolean}
 */
export function isWithinOrEqualCi(base, child) {
  return isWithinOrEqual(String(base).toLowerCase(), String(child).toLowerCase());
}

// ---------------------------------------------------------------------------
// Validación de segmento de ruta
// ---------------------------------------------------------------------------

function esNombreReservadoWin(segmento) {
  const baseNombre = String(segmento).split('.')[0];
  return RESERVED_DEVICES.has(baseNombre.toUpperCase());
}

function segmentoTerminaConPuntoEspacio(seg) {
  return seg.endsWith('.') || seg.endsWith(' ');
}

/**
 * Valida un path relativo de entrada del manifiesto.
 * Reglas:
 * - aceptar / y \; rechazar segmentos vacíos (a//b, barra inicial/final)
 * - '.' como segmento salvo path exactamente '.' permitido SOLO para config
 * - para no-config: primer segmento debe ser exactamente rol y path no puede ser '.'
 * - rechazar absolutos/UNC/device/drive-relative y cualquier ':' en cualquier parte
 * - rechazar \0; rechazar segmentos con punto o espacio final
 * - rechazar nombres reservados Windows por segmento, case-insensitive, con/sin extensión
 * @param {string} pathRel ruta relativa del manifiesto
 * @param {string} rol rol de la entrada
 * @returns {string|null} null si válido, código de error si no
 */
export function validarPathEntrada(pathRel, rol) {
  if (typeof pathRel !== 'string' || pathRel.length === 0) return 'RUTA_INVALIDA';
  if (pathRel.includes('\0')) return 'RUTA_INVALIDA';
  if (pathRel.includes(':')) return 'RUTA_INVALIDA';
  if (pathRel.startsWith('/') || pathRel.startsWith('\\') ||
      pathRel.endsWith('/') || pathRel.endsWith('\\')) {
    return 'RUTA_INVALIDA';
  }
  const normalizado = pathRel.replace(/\\/g, '/');
  const segmentos = normalizado.split('/');
  for (const seg of segmentos) {
    if (seg === '') return 'RUTA_INVALIDA'; // a//b
  }
  // path exactamente '.' permitido SOLO para config
  if (normalizado === '.') {
    return rol === 'config' ? null : 'RUTA_INVALIDA';
  }
  // para no-config: primer segmento debe ser exactamente rol
  if (rol !== 'config') {
    if (segmentos[0] !== rol) return 'RUTA_INVALIDA';
  }
  for (const seg of segmentos) {
    if (seg === '.') return 'RUTA_INVALIDA';
    if (segmentoTerminaConPuntoEspacio(seg)) return 'RUTA_INVALIDA';
    if (esNombreReservadoWin(seg)) return 'RUTA_INVALIDA';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Lectura y validación del manifiesto
// ---------------------------------------------------------------------------

/**
 * Ruta fija del manifiesto de desinstalación.
 * @param {string} app
 * @param {Object} ctx { mode, root }
 * @returns {string|null}
 */
export function rutaManifest(app, ctx) {
  if (ctx.mode === 'sandbox') {
    if (!ctx.root) return null;
    return path.join(ctx.root, 'local-appdata', 'G360', app, 'install-manifest.json');
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;
  return path.join(localAppData, 'G360', app, 'install-manifest.json');
}

/**
 * Valida una entrada individual del manifiesto.
 * @param {Object} entrada
 * @param {string} manifestPath
 * @returns {{codigo,mensaje}|null}
 */
function validarEntrada(entrada, manifestPath) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Entrada inválida en el manifiesto '${manifestPath}'` };
  }
  const propNames = Object.getOwnPropertyNames(entrada);
  for (const p of propNames) {
    if (!ENTRY_PROPS.has(p)) {
      return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Propiedad desconocida '${p}' en entrada del manifiesto '${manifestPath}'` };
    }
    if (p === '__proto__' || p === 'constructor' || p === 'prototype') {
      return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Propiedad prohibida '${p}' en entrada del manifiesto '${manifestPath}'` };
    }
  }
  if (typeof entrada.path !== 'string') {
    return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Entrada sin 'path' en el manifiesto '${manifestPath}'` };
  }
  if (typeof entrada.role !== 'string' || !ROLES.has(entrada.role)) {
    return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Entrada con rol inválido '${entrada.role}' en el manifiesto '${manifestPath}'` };
  }
  if (typeof entrada.action !== 'string' || !ACCIONES.has(entrada.action)) {
    return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Entrada con acción inválida '${entrada.action}' en el manifiesto '${manifestPath}'` };
  }
  if (entrada.action === 'ask' && entrada.role !== 'config') {
    return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `La acción 'ask' solo es válida para role 'config' en el manifiesto '${manifestPath}'` };
  }
  if (Object.prototype.hasOwnProperty.call(entrada, 'required') && typeof entrada.required !== 'boolean') {
    return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `required debe ser booleano en el manifiesto '${manifestPath}'` };
  }
  return null;
}

/**
 * Lee y valida el manifiesto de desinstalación.
 * @param {string} app nombre de app (ya normalizado minúsculas)
 * @param {Object} ctx { mode, root, app }
 * @param {Object} [deps] { fs }
 * @returns {{ok:boolean, manifest:Object|null, error:{codigo,mensaje,ruta?}|null}}
 */
export function leerYValidarManifest(app, ctx, deps = {}) {
  const fsImpl = deps.fs || fs;
  const manifestPath = rutaManifest(app, ctx);
  if (!manifestPath) {
    return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Raíz LOCALAPPDATA no disponible para el manifiesto de '${app}'` } };
  }
  // C-1: lstat previo rechaza manifiesto symlink/junction de forma determinista
  // en todos los entornos (incl. Windows donde O_NOFOLLOW no aplica).
  let stMan;
  try {
    stMan = fsImpl.lstatSync(manifestPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_AUSENTE', mensaje: `No existe el manifiesto de desinstalación para '${app}'`, ruta: manifestPath } };
    }
    return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `No se pudo leer el manifiesto '${manifestPath}': ${err && err.message}`, ruta: manifestPath } };
  }
  if (stMan.isSymbolicLink()) {
    return { ok: false, manifest: null, error: { codigo: 'SIMBOLICO_RECHAZADO', mensaje: `El manifiesto '${manifestPath}' es un symlink/junction; no se procesa`, ruta: manifestPath } };
  }
  // F-05: lectura sin TOCTOU. openSync (O_NOFOLLOW si existe) + fstatSync
  // sobre el fd, luego lectura acotada desde el fd. Así no hay hueco entre
  // chequeo de tipo/tamaño y lectura.
  const flags = fsImpl.constants && fsImpl.constants.O_NOFOLLOW
    ? fsImpl.constants.O_RDONLY | fsImpl.constants.O_NOFOLLOW
    : fsImpl.constants.O_RDONLY;
  let fd;
  try {
    fd = fsImpl.openSync(manifestPath, flags);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_AUSENTE', mensaje: `No existe el manifiesto de desinstalación para '${app}'`, ruta: manifestPath } };
    }
    if (err && err.code === 'ELOOP') {
      return { ok: false, manifest: null, error: { codigo: 'SIMBOLICO_RECHAZADO', mensaje: `El manifiesto '${manifestPath}' es un symlink/junction; no se procesa`, ruta: manifestPath } };
    }
    return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `No se pudo abrir el manifiesto '${manifestPath}': ${err && err.message}`, ruta: manifestPath } };
  }
  try {
    const stat = fsImpl.fstatSync(fd);
    if (!stat.isFile()) {
      return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `El manifiesto '${manifestPath}' no es un archivo regular`, ruta: manifestPath } };
    }
    // tamaño ≤ 1 MiB
    if (stat.size > MAX_BYTES) {
      return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `El manifiesto '${manifestPath}' excede 1 MiB (${stat.size} bytes)`, ruta: manifestPath } };
    }
    // leer contenido acotado desde el fd (máx stat.size)
    const buffer = Buffer.alloc(stat.size);
    let leidos = 0;
    while (leidos < stat.size) {
      const n = fsImpl.readSync(fd, buffer, leidos, stat.size - leidos, null);
      if (n === 0) break;
      leidos += n;
    }
    let contenido = buffer.slice(0, leidos).toString('utf8');
    // BOM UTF-8 strip (A-08)
    if (contenido.charCodeAt(0) === 0xFEFF) {
      contenido = contenido.slice(1);
    }
    const parseado = validarYParsearManifest(contenido, app, manifestPath);
    return { ok: parseado.ok, manifest: parseado.manifest, error: parseado.error };
  } finally {
    try {
      fsImpl.closeSync(fd);
    } catch {
      // cierre best-effort; no oculta el error principal
    }
  }
}

function validarYParsearManifest(contenido, app, manifestPath) {
  // parsear JSON
  let parsed;
  try {
    parsed = JSON.parse(contenido);
  } catch {
    return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `El manifiesto '${manifestPath}' no es JSON válido`, ruta: manifestPath } };
  }
  // debe ser objeto (no array, no null)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `El manifiesto '${manifestPath}' debe ser un objeto JSON`, ruta: manifestPath } };
  }
  // validar schema estricto: solo propiedades propias
  const propNames = Object.getOwnPropertyNames(parsed);
  for (const p of propNames) {
    if (!TOP_PROPS.has(p)) {
      return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Propiedad desconocida '${p}' en el manifiesto de '${app}'`, ruta: manifestPath } };
    }
    if (p === '__proto__' || p === 'constructor' || p === 'prototype') {
      return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Propiedad prohibida '${p}' en el manifiesto de '${app}'`, ruta: manifestPath } };
    }
  }
  // schemaVersion number exacto 1
  if (typeof parsed.schemaVersion !== 'number' || parsed.schemaVersion !== SCHEMA_VERSION) {
    return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `schemaVersion debe ser el número 1 en el manifiesto de '${app}'`, ruta: manifestPath } };
  }
  // app string, match case-insensitive con <app>
  if (typeof parsed.app !== 'string') {
    return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `app debe ser string en el manifiesto de '${app}'`, ruta: manifestPath } };
  }
  if (String(parsed.app).toLowerCase() !== String(app).toLowerCase()) {
    return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `app '${parsed.app}' no coincide con '${app}' en el manifiesto`, ruta: manifestPath } };
  }
  // vendor opcional: si presente string exacto 'g360' (null permitido)
  if (Object.prototype.hasOwnProperty.call(parsed, 'vendor')) {
    if (parsed.vendor !== null && parsed.vendor !== 'g360') {
      return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `vendor debe ser 'g360' o null en el manifiesto de '${app}'`, ruta: manifestPath } };
    }
  }
  // entries array minItems 1 maxItems 1000
  if (!Array.isArray(parsed.entries)) {
    return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `entries debe ser un array en el manifiesto de '${app}'`, ruta: manifestPath } };
  }
  if (parsed.entries.length < 1 || parsed.entries.length > 1000) {
    return { ok: false, manifest: null, error: { codigo: 'MANIFIESTO_INVALIDO', mensaje: `entries debe tener entre 1 y 1000 ítems en el manifiesto de '${app}'`, ruta: manifestPath } };
  }
  // validar cada entrada
  for (const entrada of parsed.entries) {
    const err = validarEntrada(entrada, manifestPath);
    if (err) return { ok: false, manifest: null, error: err };
  }
  return { ok: true, manifest: parsed, error: null };
}

// ---------------------------------------------------------------------------
// Resolución de origen de una entrada (base + path, contención)
// ---------------------------------------------------------------------------

/**
 * Resuelve el origen absoluto de una entrada del manifiesto y valida su path.
 * @param {Object} entrada {path, role, ...}
 * @param {Object} ctx { mode, root, app }
 * @param {Object} [deps] { fs }
 * @returns {{ok:boolean, origen:string|null, rol:string, pathRel:string, error:{codigo,mensaje,ruta?}|null}}
 */
export function resolverOrigenEntrada(entrada, ctx, deps = {}) {
  const fsImpl = deps.fs || fs;
  // La entrada del manifiesto trae 'path' (no 'pathRel').
  const { path: pathRelRaw, role } = entrada;
  const pathErr = validarPathEntrada(pathRelRaw, role);
  if (pathErr) {
    return { ok: false, origen: null, rol: role, pathRel: pathRelRaw, error: { codigo: 'RUTA_INVALIDA', mensaje: `Ruta de entrada inválida '${pathRelRaw}' para rol '${role}'` } };
  }
  const localBase = ctx.mode === 'sandbox'
    ? path.join(ctx.root, role === 'config' ? 'roaming-appdata' : 'local-appdata', 'G360')
    : (role === 'config' ? process.env.APPDATA : process.env.LOCALAPPDATA)
      ? path.join(role === 'config' ? process.env.APPDATA : process.env.LOCALAPPDATA, 'G360')
      : null;
  if (!localBase) {
    return { ok: false, origen: null, rol: role, pathRel: pathRelRaw, error: { codigo: 'RUTA_INVALIDA', mensaje: `Raíz no disponible para rol '${role}'` } };
  }
  const appDir = path.join(localBase, ctx.app);
  const normalizado = pathRelRaw.replace(/\\/g, '/');
  let child;
  if (normalizado === '.' && role === 'config') {
    // R-03: base de config es <app> (roaming), NO <app>\config. '.' => todo el dir <app>.
    child = appDir;
  } else {
    child = path.join(appDir, ...normalizado.split('/'));
  }
  // contención: child dentro o igual a appDir (case-insensitive)
  if (!isWithinOrEqualCi(appDir, child)) {
    return { ok: false, origen: null, rol: role, pathRel: pathRelRaw, error: { codigo: 'RUTA_INVALIDA', mensaje: `Ruta '${pathRelRaw}' queda fuera del árbol de la app '${ctx.app}'` } };
  }
  return { ok: true, origen: child, rol: role, pathRel: pathRelRaw, error: null };
}

/**
 * Detecta duplicados/solapes entre entradas resueltas (case-insensitive,
 * separadores normalizados). Un path es solape si es prefijo del otro.
 * @param {Array<{pathRel:string, rol:string}>} resueltas
 * @returns {{codigo,mensaje}|null}
 */
export function detectarSolapes(resueltas) {
  const seen = new Map(); // normalizado -> {pathRel, rol}
  for (const r of resueltas) {
    const norm = normalizarRutaRel(r.pathRel);
    const rEsConfigRaiz = r.rol === 'config' && norm === '.';
    for (const [key, existente] of seen) {
      const existenteEsConfigRaiz = existente.rol === 'config' && key === '.';
      // R-03: '.' (config) solapa con cualquier otra entrada config (su árbol es todo <app>).
      if (rEsConfigRaiz && existente.rol === 'config') {
        return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Entradas con solape/duplicado: '${existente.pathRel}' y '${r.pathRel}'` };
      }
      if (existenteEsConfigRaiz && r.rol === 'config') {
        return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Entradas con solape/duplicado: '${existente.pathRel}' y '${r.pathRel}'` };
      }
      if (norm === key || norm.startsWith(key + '/') || key.startsWith(norm + '/')) {
        return { codigo: 'MANIFIESTO_INVALIDO', mensaje: `Entradas con solape/duplicado: '${existente.pathRel}' y '${r.pathRel}'` };
      }
    }
    seen.set(norm, r);
  }
  return null;
}

function normalizarRutaRel(pathRel) {
  return String(pathRel).replace(/\\/g, '/').toLowerCase();
}
