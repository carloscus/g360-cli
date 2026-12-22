/**
 * @file src/lib/hygiene/inventory.js
 * @description Inventario por app/rol para la higiene de appdata.
 * Recursivo, lstat, solo archivos regulares, no sigue symlinks/junctions.
 * Reloj inyectable para pruebas de TTL deterministas.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  appId,
  appOfId,
  APP_ROLES,
  isValidSlug,
  nombreError,
  resolveRolePath,
  SWEEP_ROLES,
} from './paths.js';

const BYTE = 1;
const KILOBYTE = 1024;
const MEGABYTE = 1024 * 1024;
const DIA_MS = 24 * 60 * 60 * 1000;

// TTL por rol (ms).
export const TTL_POR_ROL = {
  cache: 30 * DIA_MS,
  logs: 7 * DIA_MS,
  tmp: DIA_MS,
};

// Tope por rol (bytes).
export const TOPE_POR_ROL = {
  cache: 200 * MEGABYTE,
  logs: 20 * MEGABYTE,
  tmp: null, // sin tope fijo para tmp (solo huérfanos >24h)
};

/**
 * Crea un reloj. Default: Date.now. Permite inyectar nowMs para pruebas.
 * @param {Object} [opts]
 * @param {number} [opts.nowMs]
 * @returns {function(): number}
 */
export function crearReloj(opts = {}) {
  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : null;
  return () => (nowMs !== null ? nowMs : Date.now());
}

/**
 * Edad en días de un mtime respecto a now. max(0, ...). mtime futuro => 0 (no borra).
 * @param {number} mtimeMs
 * @param {number} nowMs
 * @returns {number}
 */
export function edadDias(mtimeMs, nowMs) {
  const diff = nowMs - mtimeMs;
  return Math.max(0, diff / DIA_MS);
}

/**
 * Lista archivos regulares de un directorio (recursivo), sin seguir symlinks/junctions.
 * Recorrido tolerante: si un subdir no se puede leer/estat, acumula en `errores` y sigue.
 * Devuelve array de {ruta, size, mtimeMs} (parcial si hubo errores).
 * @param {string} dir
 * @param {Array<{ruta:string,error:string}>} [errores] acumulador opcional de errores
 * @returns {Array<{ruta:string,size:number,mtimeMs:number}>}
 */
export function listarArchivosRegulares(dir, errores) {
  const resultados = [];
  function recorrer(actual, esRaiz) {
    let entries;
    try {
      entries = fs.readdirSync(actual, { withFileTypes: true });
    } catch (err) {
      if (esRaiz) throw err; // raíz ilegible/inexistente: propagar (best-effort del caller)
      if (errores) errores.push({ ruta: actual, error: err && err.message });
      return;
    }
    for (const entry of entries) {
      const full = path.join(actual, entry.name);
      let stat;
      try {
        stat = fs.lstatSync(full);
      } catch (err) {
        if (errores) errores.push({ ruta: full, error: err && err.message });
        continue;
      }
      if (stat.isSymbolicLink()) {
        // nunca desciende symlinks/junctions
        continue;
      }
      if (stat.isDirectory()) {
        recorrer(full, false);
      } else if (stat.isFile()) {
        resultados.push({ ruta: full, size: stat.size, mtimeMs: stat.mtimeMs });
      }
      // otros tipos (socket, fifo, device): ignorar
    }
  }
  recorrer(dir, true);
  return resultados;
}

/**
 * Evalúa un rol de una app: tamaño, último uso, hallazgos TTL/tope/huérfanos.
 * @param {Object} params
 * @param {string} params.rol
 * @param {string} params.dirPath ruta del rol (null si ausente)
 * @param {boolean} params.presente si el rol existe y es aplicable
 * @param {number} params.nowMs
 * @returns {{presente, tamanoBytes, archivos, ultimoUso, hallazgos, archivosVencidos, archivosOldestFirst}}
 */
export function evaluarRol({ rol, dirPath, presente, nowMs }) {
  const hallazgos = [];
  if (!presente || !dirPath) {
    return {
      presente: false,
      tamanoBytes: 0,
      archivos: 0,
      ultimoUso: null,
      hallazgos: [],
      archivosVencidos: [],
      archivosOldestFirst: [],
    };
  }

  const errores = [];
  const archivos = listarArchivosRegulares(dirPath, errores);
  const lecturaError = errores.length > 0;

  const tamanoBytes = archivos.reduce((sum, a) => sum + a.size, 0);
  const ultimoUms = archivos.reduce(
    (max, a) => Math.max(max, a.mtimeMs),
    null
  );
  const ultimoUso = ultimoUms !== null ? new Date(ultimoUms).toISOString() : null;

  const ttl = TTL_POR_ROL[rol];
  const tope = TOPE_POR_ROL[rol];

  const vencidos = [];
  const noVencidos = [];
  for (const a of archivos) {
    // mtime futuro: edad 0, no vence.
    if (ttl !== undefined && edadDias(a.mtimeMs, nowMs) * DIA_MS > ttl) {
      vencidos.push(a);
    } else {
      noVencidos.push(a);
    }
  }

  // Hallazgo TTL si hay vencidos (rol tmp reporta TMP_HUERFANO, no TMP_TTL).
  if (vencidos.length > 0 && rol !== 'tmp') {
    const masAntiguo = vencidos.reduce((a, b) => (a.mtimeMs < b.mtimeMs ? a : b));
    hallazgos.push({
      codigo: `${rol.toUpperCase()}_TTL`,
      severidad: 'warn',
      mensaje: `${vencidos.length} archivo(s) vencido(s) por TTL en rol ${rol}`,
      rol,
      tamanoBytes: vencidos.reduce((s, a) => s + a.size, 0),
      ruta: masAntiguo.ruta,
      edadDias: Math.round(edadDias(masAntiguo.mtimeMs, nowMs) * 100) / 100,
    });
  }

  // Hallazgo TOPE si excede tope (y hay archivos). tmp no tiene tope (null).
  if (tope != null && tope > 0 && tamanoBytes > tope) {
    const masAntiguo = vencidos.length
      ? vencidos.reduce((a, b) => (a.mtimeMs < b.mtimeMs ? a : b))
      : archivos[0];
    hallazgos.push({
      codigo: `${rol.toUpperCase()}_TOPE`,
      severidad: 'warn',
      mensaje: `rol ${rol} excede tope ${formatBytes(tope)} (${formatBytes(tamanoBytes)})`,
      rol,
      tamanoBytes,
      ruta: masAntiguo ? masAntiguo.ruta : null,
      edadDias: masAntiguo ? Math.round(edadDias(masAntiguo.mtimeMs, nowMs) * 100) / 100 : null,
    });
  }

  // tmp huérfanos: archivos en tmp con edad > 24h (ya están en vencidos si tmp).
  if (rol === 'tmp' && vencidos.length > 0) {
    const masAntiguo = vencidos.reduce((a, b) => (a.mtimeMs < b.mtimeMs ? a : b));
    hallazgos.push({
      codigo: 'TMP_HUERFANO',
      severidad: 'warn',
      mensaje: `${vencidos.length} archivo(s) huérfano(s) en tmp (>24h)`,
      rol,
      tamanoBytes: vencidos.reduce((s, a) => s + a.size, 0),
      ruta: masAntiguo.ruta,
      edadDias: Math.round(edadDias(masAntiguo.mtimeMs, nowMs) * 100) / 100,
    });
  }

  // oldest-first para candidadatos de borrado (vencidos primero, luego no vencidos más antiguos).
  const todosOrdenados = [...vencidos, ...noVencidos].sort(
    (a, b) => a.mtimeMs - b.mtimeMs
  );

  if (lecturaError) {
    hallazgos.push({
      codigo: 'LECTURA_ERROR',
      severidad: 'error',
      mensaje: `No se pudo leer el directorio del rol ${rol}: ${dirPath} (${errores.length} error(es))`,
      rol,
      ruta: errores[0] ? errores[0].ruta : dirPath,
    });
  }

  return {
    presente: true,
    tamanoBytes,
    archivos: archivos.length,
    ultimoUso,
    hallazgos,
    archivosVencidos: vencidos,
    archivosOldestFirst: todosOrdenados,
  };
}

/**
 * Evalúa global-tooling (best-effort, nunca se borra). Tamaño sumando las 4 raíces.
 * @param {Object} params
 * @param {Array<{path:string|null}>} params.roots
 * @param {number} params.nowMs
 * @returns {{presente, tamanoBytes, archivos, ultimoUso, hallazgos}}
 */
export function evaluarGlobalTooling({ roots, nowMs }) {
  const hallazgos = [];
  let tamanoBytes = 0;
  let archivos = 0;
  let ultimoUms = null;
  let presente = false;

  for (const root of roots) {
    if (!root.path) continue;
    let lista;
    try {
      lista = listarArchivosRegulares(root.path);
      presente = true;
    } catch {
      // raíz no disponible / inleíble: best-effort, no se conta
      continue;
    }
    for (const a of lista) {
      tamanoBytes += a.size;
      archivos += 1;
      if (a.mtimeMs > (ultimoUms ?? -1)) ultimoUms = a.mtimeMs;
    }
  }

  return {
    presente,
    tamanoBytes,
    archivos,
    ultimoUso: ultimoUms !== null ? new Date(ultimoUms).toISOString() : null,
    hallazgos, // global-tooling nunca genera hallazgos de borrado
  };
}

/**
 * Formatea bytes de forma legible.
 * @param {number} bytes
 * @returns {string}
 */
function formatBytes(bytes) {
  if (bytes < KILOBYTE) return `${bytes} B`;
  if (bytes < MEGABYTE) return `${(bytes / KILOBYTE).toFixed(2)} KB`;
  return `${(bytes / MEGABYTE).toFixed(2)} MB`;
}
