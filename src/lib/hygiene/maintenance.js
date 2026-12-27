/**
 * @file src/lib/hygiene/maintenance.js
 * @description Planificación y aplicación de sweeps de higiene (solo archivos
 * regulares de cache/logs/tmp) y rotación del audit log JSONL de push-api.
 *
 * Reglas de seguridad:
 * - Nunca borra/renombra directorios; solo archivos regulares.
 * - Nunca toca config/state/data/global-tooling.
 * - planSweep es solo lectura. applySweep revalida antes de unlink; error parcial
 *   no aborta; 2ª pasada devuelve 0/0/0.
 * - Rotación JSONL: best-effort (F-02); si lock/rotación falla, se apende igual
 *   sin lanzar. Lock atómico con 'wx', staleness por mtime, espera acotada.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { listarArchivosRegulares, TTL_POR_ROL, TOPE_POR_ROL } from './inventory.js';
import { isWithin, SWEEP_ROLES } from './paths.js';

const MEGABYTE = 1024 * 1024;
const DIA_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Sweep
// ---------------------------------------------------------------------------

/**
 * Plan de borrado para un archivo.
 * @typedef {Object} PlannedFile
 * @property {string} ruta
 * @property {string} rol
 * @property {number} size
 * @property {number} mtimeMs
 * @property {string} motivo 'TTL' | 'TOPE'
 */

/**
 * Resultado de planSweep / applySweep.
 * @typedef {Object} SweepResult
 * @property {number} planned
 * @property {number} applied
 * @property {number} errors
 * @property {Array<PlannedFile>} plan
 * @property {Array<{ruta, error}} errorsDetail
 */

/**
 * Calcula el plan de borrado para un rol dado los archivos y el tope/TTL.
 * Devuelve los archivos a borrar (vencidos primero, luego oldest-first hasta
 * cumplir el tope) sin escribir nada.
 * @param {string} rol
 * @param {Array<{ruta,size,mtimeMs}>} archivos
 * @param {number} nowMs
 * @param {Object} [opts]
 * @param {number} [opts.maxBytes] tope override (bytes)
 * @param {number} [opts.maxAgeMs] TTL override (ms)
 * @returns {PlannedFile[]}
 */
export function planArchivosRol(rol, archivos, nowMs, opts = {}) {
  const maxBytes = typeof opts.maxBytes === 'number' ? opts.maxBytes : TOPE_POR_ROL[rol];
  const maxAgeMs = typeof opts.maxAgeMs === 'number' ? opts.maxAgeMs : TTL_POR_ROL[rol];
  // tmp no tiene tope (null/0): solo vencidos por TTL, nunca se agregan frescos.
  const hayTope = maxBytes != null && maxBytes > 0;

  const vencidos = [];
  const noVencidos = [];
  for (const a of archivos) {
    const edad = nowMs - a.mtimeMs;
    if (edad > maxAgeMs) {
      vencidos.push({ ruta: a.ruta, rol, size: a.size, mtimeMs: a.mtimeMs, motivo: 'TTL' });
    } else {
      noVencidos.push({ ...a, rol, motivo: 'TOPE' });
    }
  }

  const plan = [...vencidos];
  let total = vencidos.reduce((s, p) => s + p.size, 0);

  // oldest-first entre los no vencidos para bajar bajo el tope.
  const ordenados = [...noVencidos].sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const p of ordenados) {
    if (!hayTope) break;
    if (total <= maxBytes) break;
    plan.push({ ruta: p.ruta, rol, size: p.size, mtimeMs: p.mtimeMs, motivo: 'TOPE' });
    total += p.size;
  }

  return plan;
}

/**
 * Plan de sweep para una app/rol. Solo lectura.
 * @param {string} app
 * @param {Object} roles map rol -> {dirPath, presente}
 * @param {number} nowMs
 * @param {Object} [opts]
 * @returns {SweepResult}
 */
export function planSweep(app, roles, nowMs, opts = {}) {
  const plan = [];
  for (const rol of Object.keys(roles)) {
    if (!SWEEP_ROLES.has(rol)) continue;
    const r = roles[rol];
    if (!r.presente || !r.dirPath) continue;
    let archivos;
    try {
      archivos = listarArchivosRegulares(r.dirPath);
    } catch {
      // no se puede leer: no se planifica nada de este rol
      continue;
    }
    plan.push(...planArchivosRol(rol, archivos, nowMs, opts));
  }
  return {
    planned: plan.length,
    applied: 0,
    errors: 0,
    plan,
    errorsDetail: [],
  };
}

/**
 * Aplica el plan de sweep con revalidación previa al unlink.
 * @param {SweepResult} sweepResult
 * @param {Object} [opts]
 * @param {boolean} [opts.dryRun=false]
 * @param {function(string): {size,mtimeMs}|null} [opts.stat] inyectar stat real
 * @param {Object<string,string>} [opts.rolesDirs] mapa rol->dirPath para contención; solo se borra si la ruta está dentro del dir de su rol
 * @returns {SweepResult}
 */
export function applySweep(sweepResult, opts = {}) {
  const dryRun = !!opts.dryRun;
  const statFn = opts.stat;
  const rolesDirs = opts.rolesDirs || {};
  const result = {
    planned: sweepResult.planned,
    applied: 0,
    errors: 0,
    plan: sweepResult.plan,
    errorsDetail: [...(sweepResult.errorsDetail || [])],
  };

  for (const item of sweepResult.plan) {
    // Revalidación: solo archivo regular, mismo rol, size y mtime planificados.
    let current;
    try {
      if (statFn) {
        current = statFn(item.ruta);
      } else {
        const st = fs.lstatSync(item.ruta);
        current = st.isSymbolicLink() ? null : { size: st.size, mtimeMs: st.mtimeMs };
      }
    } catch {
      // ya no existe o no se puede leer: se omite (error parcial, no aborta)
      result.errors += 1;
      result.errorsDetail.push({ ruta: item.ruta, error: 'no-accesible' });
      continue;
    }
    if (!current) {
      result.errors += 1;
      result.errorsDetail.push({ ruta: item.ruta, error: 'symlink' });
      continue;
    }
    if (current.size !== item.size || current.mtimeMs !== item.mtimeMs) {
      // cambió entre plan y apply: se omite (TOCTOU)
      result.errors += 1;
      result.errorsDetail.push({ ruta: item.ruta, error: 'cambiado' });
      continue;
    }

    // Contención: rol permitido y ruta dentro del dirPath del rol.
    // Se evalúa antes de dryRun para que un ítem fuera de contención marque
    // error aunque no se borre nada.
    const rolDir = rolesDirs[item.rol];
    if (rolDir !== undefined && (!SWEEP_ROLES.has(item.rol) || !isWithin(item.ruta, rolDir))) {
      result.errors += 1;
      result.errorsDetail.push({ ruta: item.ruta, error: 'fuera-de-contencion' });
      continue;
    }

    if (dryRun) {
      result.applied += 1;
      continue;
    }

    try {
      fs.unlinkSync(item.ruta);
      result.applied += 1;
    } catch (err) {
      result.errors += 1;
      result.errorsDetail.push({ ruta: item.ruta, error: err.code || String(err) });
    }
  }
  return result;
}

/**
 * Ejecuta planSweep + applySweep de una vez (plan luego aplica sobre el mismo
 * estado capturado). Útil para pruebas de "2ª pasada = 0/0/0".
 * @param {string} app
 * @param {Object} roles
 * @param {number} nowMs
 * @param {Object} opts
 * @returns {SweepResult}
 */
export function sweep(app, roles, nowMs, opts = {}) {
  const rolesDirs = Object.fromEntries(
    Object.entries(roles).map(([rol, r]) => [rol, r && r.dirPath]).filter(([, p]) => p)
  );
  const plan = planSweep(app, roles, nowMs, opts);
  return applySweep(plan, { ...opts, rolesDirs: opts.rolesDirs ?? rolesDirs });
}

// ---------------------------------------------------------------------------
// Rotación JSONL del audit log de push-api
// ---------------------------------------------------------------------------

const DEFAULT_MAX_BYTES = 20 * MEGABYTE;
const DEFAULT_MAX_AGE_MS = 7 * DIA_MS;
const DEFAULT_LOCK_STALE_MS = 10 * 60 * 1000; // 10 min
const DEFAULT_LOCK_TIMEOUT_MS = 5000;
const LOCK_POLL_MS = 50;
const DEFAULT_ROTATED_PREFIX = 'push-api-audit';

// Patrón exacto de archivos rotados por defecto: push-api-audit-<ts>-<pid>-<rand>.jsonl
const DEFAULT_ROTATED_RE = /^push-api-audit-\d+-\d+-[a-z0-9]+\.jsonl$/;

/**
 * Nombre de archivo rotado para un prefijo dado.
 * @param {string} prefijo
 * @param {number} ts
 * @param {number} pid
 * @param {string} rand
 * @returns {string}
 */
export function rotatedName(ts, pid, rand, prefijo = DEFAULT_ROTATED_PREFIX) {
  return `${prefijo}-${ts}-${pid}-${rand}.jsonl`;
}

/**
 * Genera un segmento aleatorio corto.
 * @returns {string}
 */
export function randSegment() {
  return crypto.randomBytes(6).toString('hex');
}

/**
 * Resuelve la ruta del archivo de audit (default ~/.g360/logs/push-api-audit.jsonl).
 * Si se pasa auditFile se resuelve contra el cwd.
 * @param {string} [auditFile]
 * @returns {string}
 */
export function resolveAuditFile(auditFile) {
  if (auditFile) return path.resolve(process.cwd(), auditFile);
  return path.join(os.homedir(), '.g360', 'logs', 'push-api-audit.jsonl');
}

/**
 * Obtiene tamaño de archivo de forma segura (0 si no existe / error).
 * @param {string} file
 * @returns {number}
 */
function fileSizeSafe(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/**
 * Obtiene mtime de archivo de forma segura (0 si no existe / error).
 * @param {string} file
 * @returns {number}
 */
function fileMtimeSafe(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * Adquiere el lock atómico (<file>.lock) con espera acotada y recuperación por
 * staleness (mtime del lock > umbral). Devuelve {ok, release} o lanza si no se
 * puede tras el deadline. Nunca hace liveness-check de PID.
 * @param {string} lockFile
 * @param {Object} opts { nowMs, staleMs, timeoutMs, pollMs }
 * @returns {{ok:boolean, release:function():void}}
 */
export function acquireLock(lockFile, opts = {}) {
  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
  const staleMs = typeof opts.lockStaleMs === 'number' ? opts.lockStaleMs : DEFAULT_LOCK_STALE_MS;
  const timeoutMs = typeof opts.lockTimeoutMs === 'number' ? opts.lockTimeoutMs : DEFAULT_LOCK_TIMEOUT_MS;
  const pollMs = typeof opts.pollMs === 'number' ? opts.pollMs : LOCK_POLL_MS;
  // Reloj real para el deadline y el polling (evita bucles infinitos cuando
  // nowMs está inyectado y no avanza).
  const startReal = Date.now();
  const deadlineReal = startReal + timeoutMs;
  const nonce = randSegment();
  const contenido = JSON.stringify({ pid: process.pid, ts: nowMs, nonce }) + '\n';

  while (true) {
    const ahoraReal = Date.now();
    if (ahoraReal > deadlineReal) {
      return { ok: false, release: () => {} };
    }

    try {
      const fd = fs.openSync(lockFile, 'wx');
      try {
        fs.writeFileSync(fd, contenido, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      return {
        ok: true,
        release: () => {
          try { fs.unlinkSync(lockFile); } catch { /* ya liberado / ajeno */ }
        },
      };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      // Ya existe lock: ¿está stale (mtime antiguo vs nowMs de referencia)?
      const mtime = fileMtimeSafe(lockFile);
      if (mtime > 0 && nowMs - mtime > staleMs) {
        try { fs.unlinkSync(lockFile); } catch { /* no se pudo borrar, reintentar 'wx' */ }
        // reintentar 'wx' una vez tras limpiar stale
        try {
          const fd2 = fs.openSync(lockFile, 'wx');
          try { fs.writeFileSync(fd2, contenido, 'utf8'); } finally { fs.closeSync(fd2); }
          return {
            ok: true,
            release: () => {
              try { fs.unlinkSync(lockFile); } catch { /* no-op */ }
            },
          };
        } catch (e2) {
          if (e2.code !== 'EEXIST') throw e2;
          // sigue ocupado; esperar
        }
      }
      // espera acotada con reloj real
      const espera = Math.min(pollMs, deadlineReal - ahoraReal);
      if (espera > 0) {
        const start = Date.now();
        while (Date.now() - start < espera) { /* spin poll */ }
      }
    }
  }
}

/**
 * Lista archivos rotados que matchean el patrón exacto y tienen > maxAgeMs
 * (clamp al futuro: mtime futuro no se purga).
 * @param {string} dir
 * @param {number} nowMs
 * @param {number} maxAgeMs
 * @returns {Array<{ruta,mtimeMs}>}
 */
export function listarRotadosViejos(dir, nowMs, maxAgeMs, rotatedRe = DEFAULT_ROTATED_RE) {
  const resultado = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return resultado;
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!rotatedRe.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    let st;
    try {
      st = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    const edad = nowMs - st.mtimeMs;
    // clamp futuro: mtime futuro => edad negativa => no se purga
    if (edad > maxAgeMs) {
      resultado.push({ ruta: full, mtimeMs: st.mtimeMs });
    }
  }
  return resultado;
}

/**
 * Rechaza escribir en el activo si es un symlink/junction: nunca se escribe fuera
 * del dir esperado (evita seguir enlaces a rutas ajenas).
 * @param {string} file
 * @param {string} [contexto] basename/contexto para el mensaje de error
 *   (backward-compatible: si se omite usa 'push-api-audit.jsonl').
 * @returns {void}
 */
export function assertActiveNotSymlink(file, contexto) {
  const base = contexto || 'push-api-audit.jsonl';
  try {
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink()) throw new Error(`${base} es symlink; no se escribe`);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

/**
 * Ejecuta la rotación del archivo activo si corresponde, y luego apende la línea.
 * Semántica F-02 (best-effort): si lock/rotación falla, se apende igual al activo
 * sin rotar y sin lanzar; solo el append puede lanzar.
 *
 * @param {string} file archivo activo
 * @param {Object} entry entrada a escribir
 * @param {Object} [opts]
 * @param {number} [opts.nowMs] reloj inyectable
 * @param {number} [opts.maxBytes] tope del activo (default 20 MB)
 * @param {number} [opts.maxAgeMs] edad máxima del activo (default 7d)
 * @param {number} [opts.lockStaleMs] staleness del lock (default 10 min)
 * @param {number} [opts.lockTimeoutMs] deadline del lock (default 5000 ms)
 * @param {string} [opts.rotatedPrefix] prefijo de archivos rotados (default 'push-api-audit')
 * @param {RegExp} [opts.rotatedRe] patrón de archivos rotados (default /^push-api-audit-.../)
 * @param {string} [opts.line] línea ya serializada (se usa tal cual si es string)
 * @returns {{rotated:boolean, rotatedFile:string|null, appended:boolean}}
 */
export function appendAuditLog(file, entry, opts = {}) {
  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
  const maxBytes = typeof opts.maxBytes === 'number' ? opts.maxBytes : DEFAULT_MAX_BYTES;
  const maxAgeMs = typeof opts.maxAgeMs === 'number' ? opts.maxAgeMs : DEFAULT_MAX_AGE_MS;
  const rotatedPrefix = typeof opts.rotatedPrefix === 'string' ? opts.rotatedPrefix : DEFAULT_ROTATED_PREFIX;
  const rotatedRe = opts.rotatedRe instanceof RegExp ? opts.rotatedRe : DEFAULT_ROTATED_RE;

  const dir = path.dirname(file);
  assertActiveNotSymlink(file, rotatedPrefix);
  // Si el caller ya provee una línea redactada (opts.line), usarla tal cual;
  // de lo contrario serializar la entrada.
  let line;
  if (typeof opts.line === 'string') {
    line = opts.line;
  } else {
    line = JSON.stringify(entry) + '\n';
  }
  const lineBytes = Buffer.byteLength(line, 'utf8');

  let rotated = false;
  let rotatedFile = null;

  // Decidir si rotar antes del append.
  const activoSize = fileSizeSafe(file);
  const activoMtime = fileMtimeSafe(file);
  const activoViejo = activoMtime > 0 && nowMs - activoMtime > maxAgeMs;
  const excede = activoSize + lineBytes > maxBytes;

  if (activoViejo || excede) {
    const lockFile = `${file}.lock`;
    let release;
    try {
      const res = acquireLock(lockFile, { nowMs, lockStaleMs: opts.lockStaleMs, lockTimeoutMs: opts.lockTimeoutMs });
      release = res.release;
      if (!res.ok) {
        // no se pudo obtener el lock: best-effort, se apende sin rotar
        rotated = false;
      } else {
        try {
          // Revalidar tamaño/mtime bajo lock (otro proceso pudo rotar).
          const size2 = fileSizeSafe(file);
          const mtime2 = fileMtimeSafe(file);
          const viejo2 = mtime2 > 0 && nowMs - mtime2 > maxAgeMs;
          const excede2 = size2 + lineBytes > maxBytes;
          if (viejo2 || excede2) {
            // rotar activo a hermano con patrón exacto del prefijo.
            const ts = nowMs;
            const pid = process.pid;
            const rand = randSegment();
            const destino = path.join(dir, rotatedName(ts, pid, rand, rotatedPrefix));
            try {
              fs.renameSync(file, destino);
              rotated = true;
              rotatedFile = destino;
              // el rotado conserva la fecha del momento de rotación (no la vieja del activo)
              try { fs.utimesSync(destino, new Date(nowMs), new Date(nowMs)); } catch { /* best effort */ }
            } catch (err) {
              if (err.code === 'ENOENT') {
                // otro proceso ya rotó/borró el activo: revalidar y apender sin rotar
                rotated = false;
              } else if (err.code === 'EEXIST') {
                // destino ya existe: nuevo sufijo
                const destino2 = path.join(dir, rotatedName(ts, pid, randSegment(), rotatedPrefix));
                try {
                  fs.renameSync(file, destino2);
                  rotated = true;
                  rotatedFile = destino2;
                  try { fs.utimesSync(destino2, new Date(nowMs), new Date(nowMs)); } catch { /* best effort */ }
                } catch {
                  rotated = false;
                }
              } else {
                rotated = false;
              }
            }
          }
        } finally {
          release();
        }
      }
    } catch {
      // fallo de lock/rotación: best-effort, no lanzar; se apende igual
      rotated = false;
    }
  }

  // Purgar rotados viejos en cada append (best-effort, no romper). El rotado recién
  // creado tiene mtime=nowMs => no se borra. Solo purga del prefijo del activo.
  try {
    const viejos = listarRotadosViejos(dir, nowMs, maxAgeMs, rotatedRe);
    for (const v of viejos) {
      // El rotado recién creado en este append tiene mtime=nowMs, así que no
      // debería aparecer; lo excluimos por si utimes falló y conserva mtime viejo.
      if (rotatedFile && v.ruta === rotatedFile) continue;
      try { fs.unlinkSync(v.ruta); } catch { /* best effort */ }
    }
  } catch { /* best effort */ }

  // Crear directorio padre y appendar al activo (puede lanzar; writeAudit lo absorbe).
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(file, line, 'utf8');

  return { rotated, rotatedFile, appended: true };
}
