/**
 * @file src/lib/model-outcomes.js
 * @description Log JSONL de outcomes de modelos para `g360 models`.
 *
 * Contrato:
 *  - Un archivo JSONL activo: `~/.g360/logs/model-outcomes.jsonl` por defecto;
 *    `--outcomes-file` lo sobreescribe. `~/` se expande contra os.homedir();
 *    las rutas relativas se resuelven contra cwd.
 *  - 1 línea por invocación, UTF-8, newline final.
 *  - Campo orden: ts, role, model, outcome, latencyMs, reason.
 *  - `ts = new Date(nowMs).toISOString()` (UTC).
 *  - Serialización JSON completa pasada por `redactToken` antes de escribir
 *    (evita filtrar tokens si el caller mete credenciales en reason/role).
 *  - Escritura best-effort: reusa `appendAuditLog`/`assertActiveNotSymlink` de
 *    `src/lib/hygiene/maintenance.js` con prefijo `model-outcomes`, rotación
 *    por 7d/20MB, purga solo de rotados >7d del mismo prefijo; sin lock nuevo.
 *  - Lectura: solo el archivo activo; líneas inválidas se descartan sin abortar
 *    (archivo corrupto/mixto => agrega las válidas, resumen vacío si 0 válidas).
 *
 * No modifica el breaker ni el catalogo. El CLI valida, resuelve y formatea.
 */

import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import {
  appendAuditLog,
} from './hygiene/maintenance.js';
import { extractFamily } from './model-resolver.js';
import { redactToken } from './apipush/gh-shell.js';

const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// Prefijo de archivos rotados de outcomes (distinto del audit de push-api).
const ROTATED_PREFIX = 'model-outcomes';
const ROTATED_RE = /^model-outcomes-\d+-\d+-[a-z0-9]+\.jsonl$/;

// ---------------------------------------------------------------------------
// Ruta del archivo activo
// ---------------------------------------------------------------------------

/**
 * Resuelve la ruta del archivo de outcomes.
 * - default: ~/.g360/logs/model-outcomes.jsonl
 * - `~/` se expande contra os.homedir()
 * - rutas relativas se resuelven contra cwd
 * Nunca toca el disco.
 * @param {string} [outcomesFile]
 * @returns {string}
 */
export function expandirOutcomesPath(outcomesFile) {
  if (!outcomesFile) {
    return path.join(os.homedir(), '.g360', 'logs', 'model-outcomes.jsonl');
  }
  let p = outcomesFile;
  if (p.startsWith('~')) {
    p = path.join(os.homedir(), p.slice(1));
  }
  if (!path.isAbsolute(p)) {
    p = path.resolve(process.cwd(), p);
  }
  return p;
}

// ---------------------------------------------------------------------------
// Serializacion de linea
// ---------------------------------------------------------------------------

const VALID_OUTCOMES = new Set(['ok', 'timeout', 'quota', 'error']);

/**
 * Valida un entry de outcome antes de serializar.
 * @returns {{ok:boolean, entry?:Object, error?:Object}}
 */
function validarEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return { ok: false, error: { code: 'USAGE', message: 'outcome entry debe ser un objeto' } };
  }
  if (typeof entry.role !== 'string' || entry.role === '') {
    return { ok: false, error: { code: 'USAGE', message: 'role debe ser string no vacio' } };
  }
  if (typeof entry.model !== 'string' || entry.model === '') {
    return { ok: false, error: { code: 'USAGE', message: 'model debe ser string no vacio' } };
  }
  if (!VALID_OUTCOMES.has(entry.outcome)) {
    return { ok: false, error: { code: 'USAGE', message: `outcome debe ser uno de ${[...VALID_OUTCOMES].join(',')}` } };
  }
  if (typeof entry.latencyMs !== 'number' || !Number.isFinite(entry.latencyMs) || entry.latencyMs < 0) {
    return { ok: false, error: { code: 'USAGE', message: 'latencyMs debe ser numero finito >= 0' } };
  }
  if (entry.reason !== null && entry.reason !== undefined && typeof entry.reason !== 'string') {
    return { ok: false, error: { code: 'USAGE', message: 'reason debe ser string o null' } };
  }
  return { ok: true, entry };
}

/**
 * Construye la linea JSONL canonica (orden de campos fijo) y la redacta.
 * @returns {string} linea con newline final
 */
function serializarLinea(entry) {
  const linea = {
    ts: entry.ts,
    role: entry.role,
    model: entry.model,
    outcome: entry.outcome,
    latencyMs: entry.latencyMs,
    reason: entry.reason === undefined ? null : entry.reason,
  };
  return redactToken(JSON.stringify(linea)) + '\n';
}

/**
 * Agrega un outcome al log activo (best-effort).
 * @param {Object} entry {ts,role,model,outcome,latencyMs,reason}
 * @param {Object} [opts] {nowMs, outcomesFile, maxBytes, maxAgeMs, lockStaleMs, lockTimeoutMs}
 * @returns {{ok:boolean, appended:boolean, rotated:boolean, rotatedFile:string|null, line:string|null, error:Object|null, warning:string|null}}
 */
export function appendOutcome(entry, opts = {}) {
  const validacion = validarEntry(entry);
  if (!validacion.ok) {
    return { ok: false, appended: false, rotated: false, rotatedFile: null, line: null, error: validacion.error, warning: null };
  }

  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
  const file = expandirOutcomesPath(opts.outcomesFile);
  const maxBytes = typeof opts.maxBytes === 'number' ? opts.maxBytes : DEFAULT_MAX_BYTES;
  const maxAgeMs = typeof opts.maxAgeMs === 'number' ? opts.maxAgeMs : DEFAULT_MAX_AGE_MS;

  const linea = serializarLinea({ ...entry, ts: entry.ts || new Date(nowMs).toISOString() });

  // assertActiveNotSymlink se ejecuta dentro de appendAuditLog; cualquier throw
  // (p.ej. activo symlink) se captura abajo y se convierte en warning (F-05),
  // sin crashear el proceso.
  let rotated = false;
  let rotatedFile = null;
  let warning = null;

  try {
    const res = appendAuditLog(file, null, {
      nowMs,
      maxBytes,
      maxAgeMs,
      lockStaleMs: opts.lockStaleMs,
      lockTimeoutMs: opts.lockTimeoutMs,
      line: linea,
      rotatedPrefix: ROTATED_PREFIX,
      rotatedRe: ROTATED_RE,
    });
    rotated = res.rotated;
    rotatedFile = res.rotatedFile;
  } catch (err) {
    // Fallo de append (EACCES/ENOTDIR/etc.): warning a stderr, stdout sin
    // contaminar, exit sin cambios (el caller decide). Mensaje fijo documentado.
    const base = path.basename(file);
    const msg = redactToken(err.message || String(err));
    warning = `warning: no se pudo registrar el outcome (${base}): ${msg}`;
    return { ok: false, appended: false, rotated: false, rotatedFile: null, line: linea, error: null, warning };
  }

  return { ok: true, appended: true, rotated, rotatedFile, line: linea, error: null, warning };
}

// ---------------------------------------------------------------------------
// Lectura y agregacion
// ---------------------------------------------------------------------------

/**
 * Lee el archivo de outcomes y devuelve solo las lineas validas (objetos
 * parseados). Lineas invalidas, archivo ilegible o ausente => devuelve []
 * sin abortar (F-01).
 * @param {string} file
 * @returns {Array<Object>}
 */
export function leerOutcomes(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    // EACCES/ENOTDIR/ilegible/ausente => 0 lineas validas, resumen vacio.
    return [];
  }
  if (raw.trim() === '') return [];

  const validos = [];
  for (const linea of raw.split(/\r?\n/)) {
    const trimmed = linea.trim();
    if (trimmed === '') continue;
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue; // basura: descartar sin abortar
    }
    if (!esLineaValida(obj)) continue;
    validos.push(obj);
  }
  return validos;
}

/**
 * Criterio de linea valida (esquema completo + tipos + ts ISO parseable +
 * outcome enum + latencia finita >= 0 + reason string/null). Extras ignorados.
 */
function esLineaValida(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  if (typeof obj.ts !== 'string' || obj.ts === '') return false;
  if (typeof obj.role !== 'string' || obj.role === '') return false;
  if (typeof obj.model !== 'string' || obj.model === '') return false;
  if (!VALID_OUTCOMES.has(obj.outcome)) return false;
  if (typeof obj.latencyMs !== 'number' || !Number.isFinite(obj.latencyMs) || obj.latencyMs < 0) return false;
  if (obj.reason !== null && obj.reason !== undefined && typeof obj.reason !== 'string') return false;
  // ts ISO parseable
  const d = new Date(obj.ts);
  if (Number.isNaN(d.getTime())) return false;
  return true;
}

/**
 * Percentil nearest-rank: p=0.5/0.95, indice = ceil(p*n)-1 (0-based).
 * @param {number[]} valores ordenados ascendente
 * @param {number} p
 * @returns {number}
 */
function percentilNearestRank(valores, p) {
  const n = valores.length;
  const idx = Math.ceil(p * n) - 1;
  return valores[Math.max(0, Math.min(idx, n - 1))];
}

/**
 * Agrupa outcomes por rol y model, calcula estadisticas y ranking.
 * @param {Array<Object>} outcomes lineas validas
 * @param {number} minSamples
 * @param {string} [roleFiltro] si se pasa, filtra solo ese rol
 * @returns {{minSamples:number, roles:Array<{role,models:Array<{model,family,attempts,ok,fail,failedRate,latencyMs:{p50,p95},samples,insufficientData,rank:number|null}>}>}}
 */
export function agrupar(outcomes, minSamples, roleFiltro) {
  const n = Number(minSamples);
  const min = Number.isFinite(n) && n >= 0 ? n : 0;

  // Agrupar por rol > model.
  const porRol = new Map();
  for (const o of outcomes) {
    if (roleFiltro !== undefined && o.role !== roleFiltro) continue;
    if (!porRol.has(o.role)) porRol.set(o.role, new Map());
    const mapModel = porRol.get(o.role);
    if (!mapModel.has(o.model)) mapModel.set(o.model, []);
    mapModel.get(o.model).push(o);
  }

  const roles = [];
  for (const [role, mapModel] of porRol) {
    const modelos = [];
    const elegibles = []; // para ranking
    for (const [model, samples] of mapModel) {
      const attempts = samples.length;
      const ok = samples.filter((s) => s.outcome === 'ok').length;
      const fail = attempts - ok;
      const failedRate = attempts > 0 ? fail / attempts : 0;
      const latencias = samples.map((s) => s.latencyMs).sort((a, b) => a - b);
      const p50 = percentilNearestRank(latencias, 0.5);
      const p95 = percentilNearestRank(latencias, 0.95);
      const insufficientData = attempts < min;
      const familia = extractFamily(model);
      const entry = {
        model,
        family: familia,
        attempts,
        ok,
        fail,
        failedRate: Number(failedRate.toFixed(6)),
        latencyMs: { p50, p95 },
        samples: attempts, // count (numero), coherente con el texto `samples=n`
        insufficientData,
        rank: null,
      };
      modelos.push(entry);
      if (!insufficientData) elegibles.push(entry);
    }

    // Ranking solo elegibles: failedRate asc, p50 asc, p95 asc, model asc.
    elegibles.sort((a, b) => {
      if (a.failedRate !== b.failedRate) return a.failedRate - b.failedRate;
      if (a.latencyMs.p50 !== b.latencyMs.p50) return a.latencyMs.p50 - b.latencyMs.p50;
      if (a.latencyMs.p95 !== b.latencyMs.p95) return a.latencyMs.p95 - b.latencyMs.p95;
      return String(a.model).localeCompare(String(b.model));
    });
    const rankPorModel = new Map();
    elegibles.forEach((e, i) => rankPorModel.set(e.model, i + 1));

    for (const m of modelos) {
      m.rank = rankPorModel.get(m.model) ?? null;
    }

    // Orden de modelos en salida: elegibles primero (por rank), luego
    // insuficientes (por model asc).
    modelos.sort((a, b) => {
      const aIns = a.insufficientData;
      const bIns = b.insufficientData;
      if (aIns && !bIns) return 1;
      if (!aIns && bIns) return -1;
      if (aIns && bIns) return String(a.model).localeCompare(String(b.model));
      const ra = a.rank == null ? Number.MAX_SAFE_INTEGER : a.rank;
      const rb = b.rank == null ? Number.MAX_SAFE_INTEGER : b.rank;
      return ra - rb || String(a.model).localeCompare(String(b.model));
    });

    roles.push({ role, models: modelos });
  }

  // Orden de roles: alfabeticamente.
  roles.sort((a, b) => String(a.role).localeCompare(String(b.role)));

  return { minSamples: min, roles };
}

export { ROTATED_RE, ROTATED_PREFIX };
