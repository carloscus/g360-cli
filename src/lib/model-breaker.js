/**
 * @file model-breaker.js
 * @description Breve de persistencia de fallos de modelo (breaker) para `g360 models`.
 *
 * Lee/escribe un estado canonico JSON UTF-8 (version 1) fuera del repo:
 *   {"version":1,"roles":{"<rol>":{"failedModels":[...],"failedFamilies":[...],"reasons":{"<modelo>":string|null}}}}
 *
 * Reglas:
 *  - Nunca toca model-fallbacks.json ni el catalogo.
 *  - Modo puro (sin --record-failure ni --reset): nunca crea directorios ni escribe estado.
 *  - Escritura atomica: tmp hermano con wx + forma canonica + rename sobre destino; limpia tmp ante fallo.
 *  - Rechaza destino simbolico/no regular y componentes simbolicos en el path (F-04).
 *  - ENOENT de componentes inexistentes se permite solo en modos mutantes (crear).
 *  - Archivo ausente => estado vacio. JSON invalido/version!=1/esquema invalido => STATE_INVALID (exit 1), sin resetear ni sobrescribir.
 *  - Resolucion pura: mismo estado => mismo resultado; no usa ni muta modelHistory.
 */

import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import {
  loadFallbacks,
  isModelValid,
  extractFamily,
  resolveCandidate,
} from './model-resolver.js';

// ---------------------------------------------------------------------------
// Codigos de dominio (mapeados a exit codes por el comando)
// ---------------------------------------------------------------------------
const CODE_OK = 0;
const CODE_USAGE = 2;
const CODE_EXHAUSTED = 3;
const CODE_STATE_INVALID = 1;
const CODE_STATE_IO = 1;
const CODE_UNEXPECTED = 1;

const STATE_VERSION = 1;
const DEFAULT_STATE_FILE = path.join(os.homedir(), '.g360', 'state', 'model-breaker.json');

const ERROR_CODES = {
  USAGE: 'USAGE',
  INVALID_ROLE: 'INVALID_ROLE',
  INVALID_MODEL: 'INVALID_MODEL',
  STATE_INVALID: 'STATE_INVALID',
  STATE_IO: 'STATE_IO',
  UNEXPECTED: 'UNEXPECTED',
};

// ---------------------------------------------------------------------------
// Utilidades de path / estado
// ---------------------------------------------------------------------------

function normalizarEstado(state) {
  return {
    version: state.version,
    roles: Object.keys(state.roles || {}).sort().reduce((acc, role) => {
      const rs = state.roles[role] || {};
      const failedModels = (Array.isArray(rs.failedModels) ? rs.failedModels : []).slice().sort();
      const failedFamilies = (Array.isArray(rs.failedFamilies) ? rs.failedFamilies : []).slice().sort();
      const reasons = {};
      for (const m of failedModels) {
        reasons[m] = typeof rs.reasons === 'object' && rs.reasons !== null && typeof rs.reasons[m] !== 'undefined'
          ? rs.reasons[m]
          : null;
      }
      acc[role] = { failedModels, failedFamilies, reasons };
      return acc;
    }, {}),
  };
}

function estadoVacio() {
  return { version: STATE_VERSION, roles: {} };
}

/**
 * Valida que un objeto sea un estado canonico v1. Retorna {ok, state, error}.
 * Campos/versiones desconocidos => invalido.
 */
function validarEstado(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: 'Estado de breaker no es un objeto JSON' } };
  }
  if (raw.version !== STATE_VERSION) {
    return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Version de estado no soportada: ${JSON.stringify(raw.version)}` } };
  }
  if (raw.roles === null || typeof raw.roles !== 'object' || Array.isArray(raw.roles)) {
    return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: 'Estado de breaker: roles debe ser un objeto' } };
  }

  const roles = {};
  for (const [role, rs] of Object.entries(raw.roles)) {
    if (typeof rs !== 'object' || rs === null || Array.isArray(rs)) {
      return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Estado de breaker: rol '${role}' debe ser un objeto` } };
    }
    const failedModels = rs.failedModels;
    const failedFamilies = rs.failedFamilies;
    const reasons = rs.reasons;

    if (!Array.isArray(failedModels)) {
      return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Estado de breaker: rol '${role}' failedModels debe ser un arreglo` } };
    }
    if (!Array.isArray(failedFamilies)) {
      return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Estado de breaker: rol '${role}' failedFamilies debe ser un arreglo` } };
    }
    if (reasons !== null && typeof reasons !== 'object') {
      return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Estado de breaker: rol '${role}' reasons debe ser un objeto o null` } };
    }

    for (const m of failedModels) {
      if (typeof m !== 'string') {
        return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Estado de breaker: rol '${role}' failedModels contiene valor no string` } };
      }
    }
    for (const f of failedFamilies) {
      if (typeof f !== 'string') {
        return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Estado de breaker: rol '${role}' failedFamilies contiene valor no string` } };
      }
    }

    // reasons solo claves en failedModels
    const reasonsMap = reasons || {};
    if (typeof reasonsMap === 'object' && !Array.isArray(reasonsMap)) {
      for (const k of Object.keys(reasonsMap)) {
        if (!failedModels.includes(k)) {
          return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Estado de breaker: rol '${role}' reasons tiene clave fuera de failedModels: '${k}'` } };
        }
      }
    }

    // Detectar campos desconocidos en el rol
    const camposConocidos = new Set(['failedModels', 'failedFamilies', 'reasons']);
    for (const k of Object.keys(rs)) {
      if (!camposConocidos.has(k)) {
        return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Estado de breaker: rol '${role}' campo desconocido '${k}'` } };
      }
    }

    roles[role] = {
      failedModels: [...failedModels],
      failedFamilies: [...failedFamilies],
      reasons: reasonsMap,
    };
  }

  // Detectar campos desconocidos en raiz
  const camposRaiz = new Set(['version', 'roles']);
  for (const k of Object.keys(raw)) {
    if (!camposRaiz.has(k)) {
      return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Estado de breaker: campo desconocido en raiz '${k}'` } };
    }
  }

  return { ok: true, state: normalizarEstado({ version: STATE_VERSION, roles }) };
}

function serializarEstado(state) {
  return JSON.stringify(state, null, 2) + '\n';
}

// ---------------------------------------------------------------------------
// Validacion de componentes del path (F-04)
// ---------------------------------------------------------------------------

/**
 * Valida los componentes EXISTENTES del path de state-file (lectura y escritura).
 * - Rechaza cualquier componente existente que sea symlink/junction.
 * - Rechaza componente intermedio existente que no sea directorio.
 * - ENOENT de componentes inexistentes NO es error aquí (el archivo puede
 *   no existir => estado vacio, valido en modo puro).
 * Retorna {ok, error} con code STATE_IO.
 */
function validarComponentesExistentes(stateFile) {
  const dir = path.dirname(stateFile);
  const componentes = [];
  let p = dir;
  while (true) {
    componentes.push(p);
    const parent = path.dirname(p);
    if (parent === p) break;
    p = parent;
  }
  componentes.reverse();

  for (const comp of componentes) {
    let stats;
    try {
      stats = fs.lstatSync(comp);
    } catch (err) {
      if (err.code === 'ENOENT') continue; // componente inexistente: ok para lectura
      return { ok: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: no se puede leer '${path.basename(comp)}': ${err.code}` } };
    }
    if (stats.isSymbolicLink()) {
      return { ok: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: componente de ruta es simbolico '${path.basename(comp)}'` } };
    }
    if (comp !== dir && !stats.isDirectory()) {
      return { ok: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: componente de ruta no es directorio '${path.basename(comp)}'` } };
    }
  }
  return { ok: true };
}

/**
 * Valida el destino final del state-file.
 * modoMutante = true si se va a escribir.
 * Retorna {ok, error}.
 */
function validarDestino(stateFile) {
  let stats;
  try {
    stats = fs.lstatSync(stateFile);
  } catch (err) {
    if (err.code === 'ENOENT') {
      // Archivo ausente: valido (modo puro lee vacio; mutante lo crea).
      return { ok: true };
    }
    return { ok: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: no se puede estadificar '${path.basename(stateFile)}': ${err.code}` } };
  }
  if (stats.isSymbolicLink()) {
    return { ok: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: destino es simbolico '${path.basename(stateFile)}'` } };
  }
  if (!stats.isFile()) {
    // Directorio u otro tipo no regular => EISDIR/ENOTDIR-equivalente (F-03).
    return { ok: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: destino no es un archivo regular '${path.basename(stateFile)}'` } };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Lectura / escritura de estado
// ---------------------------------------------------------------------------

function cargarEstado(stateFile) {
  // Validar componentes existentes y destino en AMBOS modos (F-04/W1):
  // rechazar symlink/junction en componentes existentes y destino simbolico
  // o no regular si existe. Archivo ausente => estado vacio (valido).
  const vComp = validarComponentesExistentes(stateFile);
  if (!vComp.ok) return { ok: false, error: vComp.error };
  const vDest = validarDestino(stateFile);
  if (!vDest.ok) return { ok: false, error: vDest.error };

  let raw;
  try {
    raw = fs.readFileSync(stateFile, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { ok: true, state: estadoVacio() };
    }
    return { ok: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: no se puede leer '${path.basename(stateFile)}': ${err.code}` } };
  }
  if (raw.trim() === '') {
    return { ok: true, state: estadoVacio() };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: { code: ERROR_CODES.STATE_INVALID, message: `Estado de breaker: '${path.basename(stateFile)}' no es JSON valido` } };
  }
  return validarEstado(parsed);
}

function escribirEstadoAtomico(stateFile, state, modoMutante) {
  const dir = path.dirname(stateFile);
  // Validar componentes y destino solo en modos mutantes (crear padre + escribir).
  if (modoMutante) {
    const vComp = validarComponentesExistentes(stateFile);
    if (!vComp.ok) return vComp;
    // Crear padre solo en modos mutantes.
    try {
      fs.ensureDirSync(dir);
    } catch (err) {
      return { ok: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: no se pudo crear directorio '${path.basename(dir)}': ${err.code}` } };
    }
    const vDest = validarDestino(stateFile);
    if (!vDest.ok) return vDest;
  }

  const contenido = serializarEstado(state);
  const tmp = stateFile + '.tmp-' + process.pid;
  try {
    fs.writeFileSync(tmp, contenido, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmp, stateFile);
  } catch (err) {
    // Limpiar temporal residual ante fallo.
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    return { ok: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: no se pudo escribir '${path.basename(stateFile)}': ${err.code}` } };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// API publica del breaker
// ---------------------------------------------------------------------------

/**
 * Resuelve el siguiente modelo valido para un rol aplicando estado persistido.
 * No modifica el estado (lectura solo). Modo puro: no escribe.
 *
 * @param {string} role - Rol a resolver
 * @param {Object} options - { stateFile, reason, excludedFamilies, stateSummary }
 * @param {boolean} [options.stateSummary] si true, incluye stateSummary en el resultado
 * @returns {{code:number, model:string|null, family:string|null, position:number|null, exhausted:boolean, reason:string|null, excludedFamilies:string[], stateSummary:{failedModels:string[],failedFamilies:string[]}|undefined, error:Object|null}}
 */
function resolveModelBreaker(role, options = {}) {
  const {
    stateFile = DEFAULT_STATE_FILE,
    reason = null,
    excludedFamilies = [],
    stateSummary = false,
  } = options;

  const fallbacks = loadFallbacks();
  const models = fallbacks[role];
  if (!Array.isArray(models) || models.length === 0) {
    return {
      code: CODE_USAGE,
      model: null, family: null, position: null, exhausted: false,
      reason: null, excludedFamilies: [...new Set(excludedFamilies)].sort(),
      stateSummary: stateSummary ? { failedModels: [], failedFamilies: [] } : undefined,
      error: { code: ERROR_CODES.INVALID_ROLE, message: `Rol '${role}' no existe en el catalogo de modelos` },
    };
  }

  // Leer estado (lectura solo, nunca crea).
  const carga = cargarEstado(stateFile);
  if (!carga.ok) {
    return {
      code: carga.error.code === ERROR_CODES.STATE_IO ? CODE_STATE_IO : CODE_STATE_INVALID,
      model: null, family: null, position: null, exhausted: false,
      reason: null, excludedFamilies: [...new Set(excludedFamilies)].sort(),
      stateSummary: stateSummary ? { failedModels: [], failedFamilies: [] } : undefined,
      error: carga.error,
    };
  }
  const state = carga.state;
  const roleState = state.roles[role] || {};
  const failedModels = roleState.failedModels || [];
  const failedFamilies = roleState.failedFamilies || [];

  // Normalizar excludedFamilies: unicas, ordenadas, lowercase (F-08).
  const excl = [...new Set(excludedFamilies.map((f) => String(f).toLowerCase()))].sort();

  const resumen = stateSummary
    ? { failedModels: [...failedModels], failedFamilies: [...failedFamilies] }
    : undefined;

  const candidato = resolveCandidate(models, 0, reason, excl, failedModels, failedFamilies);
  if (candidato) {
    return {
      code: CODE_OK,
      model: candidato.model,
      family: extractFamily(candidato.model),
      position: candidato.position,
      exhausted: false,
      reason: reason || null,
      excludedFamilies: excl,
      stateSummary: resumen,
      error: null,
    };
  }

  return {
    code: CODE_EXHAUSTED,
    model: null,
    family: null,
    position: null,
    exhausted: true,
    reason: reason || null,
    excludedFamilies: excl,
    stateSummary: resumen,
    error: null,
  };
}

/**
 * Persiste un fallo de modelo para un rol (--record-failure).
 * Valida, lee estado, agrega modelo + familia + reason, conserva otros roles,
 * escribe atomico y luego (el caller) resuelve.
 *
 * @param {string} stateFile
 * @param {string} role
 * @param {string} model - ID del modelo (debe pertenecer a la fila del rol)
 * @param {string|null} reason
 * @returns {{code:number, state:Object|null, wrote:boolean, error:Object|null}}
 */
function recordFailure(stateFile, role, model, reason) {
  const fallbacks = loadFallbacks();
  const models = fallbacks[role];
  if (!Array.isArray(models) || !models.includes(model)) {
    return {
      code: CODE_USAGE,
      state: null, wrote: false,
      error: { code: ERROR_CODES.INVALID_MODEL, message: `Modelo '${model}' no pertenece a la fila del rol '${role}'` },
    };
  }

  // Leer estado (archivo ausente => vacio).
  const carga = cargarEstado(stateFile);
  if (!carga.ok) {
    return { code: carga.error.code === ERROR_CODES.STATE_IO ? CODE_STATE_IO : CODE_STATE_INVALID, state: null, wrote: false, error: carga.error };
  }
  const state = carga.state;

  // Modo mutante: validar componentes + crear padre si hace falta.
  const vComp = validarComponentesExistentes(stateFile);
  if (!vComp.ok) return { code: CODE_STATE_IO, state: null, wrote: false, error: vComp.error };
  try { fs.ensureDirSync(path.dirname(stateFile)); } catch (err) {
    return { code: CODE_STATE_IO, state: null, wrote: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: no se pudo crear directorio '${path.basename(path.dirname(stateFile))}': ${err.code}` } };
  }
  const vDest = validarDestino(stateFile);
  if (!vDest.ok) return { code: CODE_STATE_IO, state: null, wrote: false, error: vDest.error };

  let roleState = state.roles[role];
  if (!roleState) {
    roleState = { failedModels: [], failedFamilies: [], reasons: {} };
    state.roles[role] = roleState;
  }

  const failedModels = roleState.failedModels || [];
  const failedFamilies = roleState.failedFamilies || [];
  const reasons = roleState.reasons || {};

  if (!failedModels.includes(model)) {
    failedModels.push(model);
  }
  const familia = extractFamily(model);
  if (familia && !failedFamilies.includes(familia)) {
    failedFamilies.push(familia);
  }
  reasons[model] = reason || null;

  // Re-escribir arrays ordenados sin duplicados (canonico).
  roleState.failedModels = [...new Set(failedModels)].sort();
  roleState.failedFamilies = [...new Set(failedFamilies)].sort();
  roleState.reasons = reasons;

  const escrita = escribirEstadoAtomico(stateFile, state, true);
  if (!escrita.ok) return { code: CODE_STATE_IO, state: null, wrote: false, error: escrita.error };

  return { code: CODE_OK, state, wrote: true, error: null };
}

/**
 * Elimina solo el estado de un rol (--reset).
 * Si el archivo no existe o el rol no esta, no crea ni escribe archivo.
 * Idempotente.
 *
 * @returns {{code:number, state:Object|null, wrote:boolean, error:Object|null}}
 */
function resetRole(stateFile, role) {
  const carga = cargarEstado(stateFile);
  if (!carga.ok) {
    return { code: carga.error.code === ERROR_CODES.STATE_IO ? CODE_STATE_IO : CODE_STATE_INVALID, state: null, wrote: false, error: carga.error };
  }
  const state = carga.state;
  if (!state.roles[role]) {
    // Rol no presente: no toca nada.
    return { code: CODE_OK, state, wrote: false, error: null };
  }
  delete state.roles[role];

  const vComp = validarComponentesExistentes(stateFile);
  if (!vComp.ok) return { code: CODE_STATE_IO, state: null, wrote: false, error: vComp.error };
  try { fs.ensureDirSync(path.dirname(stateFile)); } catch (err) {
    return { code: CODE_STATE_IO, state: null, wrote: false, error: { code: ERROR_CODES.STATE_IO, message: `Estado de breaker: no se pudo crear directorio '${path.basename(path.dirname(stateFile))}': ${err.code}` } };
  }
  const vDest = validarDestino(stateFile);
  if (!vDest.ok) return { code: CODE_STATE_IO, state: null, wrote: false, error: vDest.error };

  const escrita = escribirEstadoAtomico(stateFile, state, true);
  if (!escrita.ok) return { code: CODE_STATE_IO, state: null, wrote: false, error: escrita.error };
  return { code: CODE_OK, state, wrote: true, error: null };
}

export {
  CODE_OK,
  CODE_EXHAUSTED,
  CODE_STATE_INVALID,
  CODE_STATE_IO,
  CODE_UNEXPECTED,
  ERROR_CODES,
  DEFAULT_STATE_FILE,
  cargarEstado,
  validarEstado,
  escribirEstadoAtomico,
  validarComponentesExistentes,
  validarDestino,
  resolveModelBreaker,
  recordFailure,
  resetRole,
  estadoVacio,
  serializarEstado,
};
