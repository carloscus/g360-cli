/**
 * @file src/commands/models.js
 * @description Comando `g360 models`: resuelve el siguiente modelo valido de la
 * fila de un rol, registra/lee outcomes y permite persistir fallos del breaker
 * fuera del repo. Offline y determinista. No ejecuta modelos, no consulta red,
 * no aplica overrides.
 *
 * Contrato CLI (F-03):
 *   g360 models                          -> modo resolucion (Q-036b), --role requerido
 *   g360 models report                   -> lee log de outcomes y agrega (--role opcional)
 *   g360 models --record-outcome <ok|timeout|quota|error> --latency-ms <n> -> mutante (flag, no posicional)
 *   g360 models --record-failure <m>     -> Q-036b (persiste fallo)
 *   g360 models --reset                  -> Q-036b (elimina estado del rol)
 *
 * Exit codes: 0 ok / 2 uso o valor invalido / 3 fila agotada /
 * 1 estado corrupto / I-O / inesperado.
 */

import fs from 'fs-extra';
import os from 'os';
import path from 'path';

import {
  loadFallbacks,
  extractFamily,
} from '../lib/model-resolver.js';
import {
  resolveModelBreaker,
  recordFailure,
  resetRole,
  DEFAULT_STATE_FILE,
  ERROR_CODES,
  CODE_OK,
} from '../lib/model-breaker.js';
import {
  expandirOutcomesPath,
  appendOutcome,
  leerOutcomes,
  agrupar,
} from '../lib/model-outcomes.js';

const VALID_RECORD_OUTCOMES = new Set(['ok', 'timeout', 'quota', 'error']);
const MAX_REASON = 1000;

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

/**
 * Resuelve la ruta del archivo de estado del breaker.
 * - default: ~/.g360/state/model-breaker.json
 * - `~/` se expande contra os.homedir()
 * - rutas relativas se resuelven contra cwd
 * Nunca toca el disco.
 */
function expandirStatePath(stateFile) {
  if (!stateFile) return DEFAULT_STATE_FILE;
  let p = stateFile;
  if (p.startsWith('~')) {
    p = path.join(os.homedir(), p.slice(1));
  }
  if (!path.isAbsolute(p)) {
    p = path.resolve(process.cwd(), p);
  }
  return p;
}

// ---------------------------------------------------------------------------
// Helpers de salida
// ---------------------------------------------------------------------------

/** Construye el documento JSON de exito con orden de propiedades fijo. */
function docExito(role, model, family, position, reason, excludedFamilies, stateSummary) {
  const doc = {
    role,
    model,
    family,
    position,
    exhausted: false,
    reason: reason || null,
    excludedFamilies,
  };
  if (stateSummary !== undefined) doc.stateSummary = stateSummary;
  return doc;
}

/** Construye el documento JSON de agotamiento con orden de propiedades fijo. */
function docAgotado(role, reason, excludedFamilies, stateSummary) {
  const doc = {
    role,
    model: null,
    family: null,
    position: null,
    exhausted: true,
    reason: reason || null,
    excludedFamilies,
  };
  if (stateSummary !== undefined) doc.stateSummary = stateSummary;
  return doc;
}

/** Construye el documento JSON de error. */
function docError(role, recordFailureModel, error) {
  return {
    role: role || null,
    model: recordFailureModel || null,
    family: null,
    position: null,
    exhausted: false,
    error: { code: error.code, message: error.message },
  };
}

function textoExito(role, model, family, position) {
  return `${role} ${model} ${family} ${position}`;
}

function textoAgotado(role) {
  return `Fila agotada para rol '${role}': no hay candidatos validos.`;
}

function textoErrorHumano(error) {
  return `❌ ${error.code}: ${error.message}`;
}

// ---------------------------------------------------------------------------
// Validacion de combinaciones de opciones (F-03)
// ---------------------------------------------------------------------------

/**
 * Valida que las opciones sean compatibles con la accion/modo dado.
 * Retorna {ok} o {ok:false, code, message}.
 */
function validarCombinacion(modo, options) {
  const set = (nombre) => {
    const v = options[nombre];
    if (v === undefined || v === null) return false;
    if (Array.isArray(v)) return v.length > 0; // --exclude-family default []
    return true;
  };

  if (modo === 'report') {
    const incompatibles = [
      'recordFailure', 'reset', 'recordOutcome', 'latencyMs', 'stateSummary',
      'excludeFamily', 'reason',
    ];
    for (const k of incompatibles) {
      if (set(k)) {
        return { ok: false, code: ERROR_CODES.USAGE, message: `--${k} es incompatible con la accion report.` };
      }
    }
    return { ok: true };
  }

  if (modo === 'record-outcome') {
    if (set('recordFailure') || set('reset')) {
      return { ok: false, code: ERROR_CODES.USAGE, message: '--record-failure y --reset son incompatibles con --record-outcome.' };
    }
    if (set('report')) {
      return { ok: false, code: ERROR_CODES.USAGE, message: 'report es incompatible con --record-outcome.' };
    }
    return { ok: true };
  }

  // resolucion (default / --record-failure / --reset)
  if (set('recordOutcome') || set('latencyMs') || set('outcomesFile') || set('minSamples')) {
    return { ok: false, code: ERROR_CODES.USAGE, message: 'Esta accion no admite --record-outcome, --latency-ms, --outcomes-file ni --min-samples.' };
  }
  return { ok: true };
}

/**
 * Valida que --role esté presente cuando la accion no es report (F-04).
 * Retorna null si ok, o {code, message} si falta.
 */
function requerirRoleSalvoReport(accion, role) {
  if (accion !== 'report' && (!role || String(role).trim() === '')) {
    return {
      code: ERROR_CODES.USAGE,
      message: '--role <rol> es requerido salvo en `report`.',
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Modo report (lectura del log de outcomes)
// ---------------------------------------------------------------------------

function modoReport(options) {
  const json = !!options.json;
  const roleFiltro = options.role ? String(options.role).trim() : undefined;
  const minSamples = options.minSamples !== undefined ? Number(options.minSamples) : 3;
  const outcomesFile = expandirOutcomesPath(options.outcomesFile);

  // Validar --role contra el catalogo si se pasa (F-08).
  if (roleFiltro !== undefined) {
    const fallbacks = loadFallbacks();
    if (!Array.isArray(fallbacks[roleFiltro]) || fallbacks[roleFiltro].length === 0) {
      return finalizarUso(json, 2, {
        code: ERROR_CODES.INVALID_ROLE,
        message: `Rol '${roleFiltro}' no existe en el catalogo de modelos.`,
      });
    }
  }

  // Validar minSamples entero >= 0.
  if (options.minSamples !== undefined) {
    const minSamplesNum = Number(options.minSamples);
    if (!Number.isFinite(minSamplesNum) || !Number.isInteger(minSamplesNum) || minSamplesNum < 0 || String(options.minSamples).trim() === '') {
      return finalizarUso(json, 2, {
        code: ERROR_CODES.USAGE,
        message: '--min-samples debe ser un entero >= 0.',
      });
    }
  }

  const outcomes = leerOutcomes(outcomesFile);
  const resultado = agrupar(outcomes, minSamples, roleFiltro);

  return finalizar(json, 0, resultado);
}

// ---------------------------------------------------------------------------
// Modo record-outcome (mutante: registra outcome + resuelve)
// ---------------------------------------------------------------------------

function modoRecordOutcome(options) {
  const json = !!options.json;
  const role = String(options.role).trim();
  const outcome = options.recordOutcome;
  const latencyMsRaw = options.latencyMs;
  const reasonRaw = options.reason;
  const stateFile = expandirStatePath(options.stateFile);
  const excludedFamiliesRaw = Array.isArray(options.excludeFamily)
    ? options.excludeFamily
    : options.excludeFamily
      ? [options.excludeFamily]
      : [];
  const stateSummary = !!options.stateSummary;

  // --record-outcome: valor requerido y dentro del enum (case-sensitive).
  if (outcome === undefined || outcome === null || String(outcome).trim() === '') {
    return finalizar(json, 2, docError(role, null, {
      code: ERROR_CODES.USAGE,
      message: '--record-outcome requiere un valor: ok|timeout|quota|error.',
    }));
  }
  if (!VALID_RECORD_OUTCOMES.has(String(outcome))) {
    return finalizar(json, 2, docError(role, null, {
      code: ERROR_CODES.USAGE,
      message: `'${outcome}' no es un outcome valido. Use: ok|timeout|quota|error.`,
    }));
  }

  // --latency-ms: entero decimal seguro >= 0.
  if (latencyMsRaw === undefined || latencyMsRaw === null || String(latencyMsRaw).trim() === '') {
    return finalizar(json, 2, docError(role, null, {
      code: ERROR_CODES.USAGE,
      message: '--latency-ms es requerido con --record-outcome.',
    }));
  }
  const latencyMs = Number(latencyMsRaw);
  if (!Number.isFinite(latencyMs) || latencyMs < 0 || !Number.isInteger(latencyMs)) {
    return finalizar(json, 2, docError(role, null, {
      code: ERROR_CODES.USAGE,
      message: '--latency-ms debe ser un entero decimal seguro >= 0.',
    }));
  }

  // --reason: trim; vacio o >1000 => USAGE exit 2 (F-06).
  let reason = null;
  if (reasonRaw !== undefined && reasonRaw !== null) {
    reason = String(reasonRaw).trim();
    if (reason === '' || reason.length > MAX_REASON) {
      return finalizar(json, 2, docError(role, null, {
        code: ERROR_CODES.USAGE,
        message: `--reason no puede estar vacio ni superar los ${MAX_REASON} caracteres.`,
      }));
    }
  }

  // --record-outcome NO filtra candidatos (F-06): se resuelve sin reason de filtro.
  const res = resolveModelBreaker(role, {
    stateFile,
    reason: null, // no filtra por reason en record-outcome
    excludedFamilies: excludedFamiliesRaw,
    stateSummary,
  });

  if (res.code !== CODE_OK) {
    // Si agota/falla la resolucion: NO escribe outcome y conserva exit/error.
    return finalizar(json, res.code, res.error
      ? docError(role, null, res.error)
      : docAgotado(role, null, res.excludedFamilies, res.stateSummary));
  }

  // Resolvio: apende el outcome.
  const entry = {
    ts: new Date(Date.now()).toISOString(),
    role,
    model: res.model,
    outcome,
    latencyMs,
    reason,
  };
  const escrito = appendOutcome(entry, { outcomesFile: options.outcomesFile, nowMs: Date.now() });
  if (escrito.warning) console.error(escrito.warning); // F-05: stderr, stdout sin contaminar

  const doc = {
    role,
    model: res.model,
    family: res.family,
    position: res.position,
    exhausted: false,
    reason, // reason trimeado del outcome (F-06)
    excludedFamilies: res.excludedFamilies,
    stateSummary: res.stateSummary,
    outcome: {
      recorded: escrito.ok,
      file: expandirOutcomesPath(options.outcomesFile),
      warning: escrito.warning || null,
    },
  };

  // Exit sin cambios (0 si se resolvio y se escribio, o 0 si se resolvio aunque
  // el append advirtiera). El append fallido no cambia el exit.
  return finalizar(json, 0, doc);
}

// ---------------------------------------------------------------------------
// Modo resolucion / breaker (Q-036b): default, --record-failure, --reset
// ---------------------------------------------------------------------------

function modoResolucion(accion, options) {
  const json = !!options.json;
  const role = String(options.role).trim();
  const reasonRaw = options.reason;
  const stateFile = expandirStatePath(options.stateFile);
  const excludedFamiliesRaw = Array.isArray(options.excludeFamily)
    ? options.excludeFamily
    : options.excludeFamily
      ? [options.excludeFamily]
      : [];
  const stateSummary = !!options.stateSummary;

  // reason: trim (coherencia con F-06 aunque en resolucion no hay limite de 1000
  // documentado para este modo; se usa tal cual recortado).
  let reason = null;
  if (reasonRaw !== undefined && reasonRaw !== null) {
    reason = String(reasonRaw).trim();
  }

  if (options.recordFailure && options.reset) {
    return finalizar(json, 2, docError(role, options.recordFailure, {
      code: ERROR_CODES.USAGE,
      message: '--record-failure y --reset son mutuamente excluyentes.',
    }));
  }

  // --record-failure: modo mutante.
  if (options.recordFailure) {
    if (String(options.recordFailure).trim() === '') {
      return finalizar(json, 2, docError(role, null, {
        code: ERROR_CODES.USAGE,
        message: '--record-failure no puede estar vacio.',
      }));
    }
    const fallbacks = loadFallbacks();
    const models = fallbacks[role];
    if (!Array.isArray(models) || !models.includes(options.recordFailure)) {
      return finalizar(json, 2, docError(role, options.recordFailure, {
        code: ERROR_CODES.INVALID_MODEL,
        message: `Modelo '${options.recordFailure}' no pertenece a la fila del rol '${role}'.`,
      }));
    }
    const pers = recordFailure(stateFile, role, options.recordFailure, reason);
    if (pers.code !== CODE_OK) {
      return finalizar(json, pers.code, docError(role, options.recordFailure, pers.error || {
        code: ERROR_CODES.UNEXPECTED,
        message: 'No se pudo persistir el fallo del modelo.',
      }));
    }
    const res = resolveModelBreaker(role, { stateFile, reason, excludedFamilies: excludedFamiliesRaw, stateSummary });
    return finalizar(json, res.code, res.error
      ? docError(role, options.recordFailure, res.error)
      : (res.exhausted ? docAgotado(role, reason, res.excludedFamilies, res.stateSummary) : docExito(role, res.model, res.family, res.position, reason, res.excludedFamilies, res.stateSummary)));
  }

  // --reset: modo mutante.
  if (options.reset) {
    const rst = resetRole(stateFile, role);
    if (rst.code !== CODE_OK) {
      return finalizar(json, rst.code, docError(role, null, rst.error || {
        code: ERROR_CODES.UNEXPECTED,
        message: 'No se pudo resetear el estado del rol.',
      }));
    }
    const res = resolveModelBreaker(role, { stateFile, reason, excludedFamilies: excludedFamiliesRaw, stateSummary });
    return finalizar(json, res.code, res.error
      ? docError(role, null, res.error)
      : (res.exhausted ? docAgotado(role, reason, res.excludedFamilies, res.stateSummary) : docExito(role, res.model, res.family, res.position, reason, res.excludedFamilies, res.stateSummary)));
  }

  // Modo puro: solo lectura.
  const res = resolveModelBreaker(role, { stateFile, reason, excludedFamilies: excludedFamiliesRaw, stateSummary });
  return finalizar(json, res.code, res.error
    ? docError(role, null, res.error)
    : (res.exhausted ? docAgotado(role, reason, res.excludedFamilies, res.stateSummary) : docExito(role, res.model, res.family, res.position, reason, res.excludedFamilies, res.stateSummary)));
}

// ---------------------------------------------------------------------------
// Accion principal del comando
// ---------------------------------------------------------------------------

/**
 * Ejecuta la accion `g360 models [accion]`.
 * @param {string} accion 'report' | 'record-outcome' | undefined (resolucion)
 * @param {Object} options
 * @returns {number} codigo de salida
 */
async function modelsAction(accion, options) {
  const json = !!options.json;

  // El posicional [accion] solo admite 'report' (o undefined = resolucion).
  // Cualquier otro valor (incluyendo 'record-outcome') es accion desconocida (F-09):
  // stderr siempre, sin JSON (aunque --json), texto que mencione la accion.
  if (accion !== undefined && accion !== 'report') {
    process.exitCode = 2;
    console.error(`❌ USAGE: accion desconocida '${accion}'. Use: report.`);
    return 2;
  }

  // Si se pasa la opcion --record-outcome, el modo es record-outcome aunque
  // no se pase el posicional accion (g360 models --record-outcome X ...).
  const modo = accion === 'report' ? 'report'
    : (options.recordOutcome !== undefined && options.recordOutcome !== null) ? 'record-outcome'
    : undefined;

  const combinacion = validarCombinacion(modo, options);
  if (!combinacion.ok) {
    return finalizarUso(json, 2, { code: ERROR_CODES.USAGE, message: combinacion.message });
  }

  const faltaRole = requerirRoleSalvoReport(modo, options.role);
  if (faltaRole) {
    // F-04: stderr con --role, exit 2, stdout vacio sin JSON (aunque --json).
    process.exitCode = 2;
    console.error(`❌ ${faltaRole.message}`);
    return 2;
  }

  const role = String(options.role).trim();

  if (modo === 'report') {
    return modoReport(options);
  }

  if (modo === 'record-outcome') {
    return modoRecordOutcome(options);
  }

  return modoResolucion(modo, options);
}

/** Finaliza con JSON de error de USAGE a stdout (exit 2). */
function finalizarUso(json, code, payload) {
  process.exitCode = code;
  if (json) {
    console.log(JSON.stringify(payload));
  } else {
    console.error(`❌ ${payload.code}: ${payload.message}`);
  }
  return code;
}

/**
 * Finaliza: escribe resultado y retorna el codigo de salida.
 * Modo texto: exit 0 => linea; exit 3 => agotado a stderr; otros => error a stderr.
 */
function finalizar(json, code, payload) {
  process.exitCode = code;
  if (json) {
    console.log(JSON.stringify(payload));
  } else {
    if (code === 0) {
      if (payload.role && payload.model && payload.family !== undefined && payload.position !== undefined) {
        console.log(textoExito(payload.role, payload.model, payload.family, payload.position));
        if (payload.stateSummary) {
          console.log(`state-summary failedModels=[${payload.stateSummary.failedModels.join(',')}] failedFamilies=[${payload.stateSummary.failedFamilies.join(',')}]`);
        }
      } else {
        // reporte de modo report en texto
        console.log(reporteTexto(payload));
      }
    } else if (code === 3) {
      console.error(textoAgotado(payload.role));
      if (payload.stateSummary) {
        console.error(`state-summary failedModels=[${payload.stateSummary.failedModels.join(',')}] failedFamilies=[${payload.stateSummary.failedFamilies.join(',')}]`);
      }
    } else {
      console.error(textoErrorHumano(payload.error));
    }
  }
  return code;
}

/**
 * Render de texto del reporte de outcomes (F-07): una linea por modelo con
 * render numerico estable (String(n)).
 * linea: `rol modelo attempts=n ok=n fail=n failedRate=x p50=n p95=n samples=n insufficientData=true|false rank=n`
 */
function reporteTexto(resultado) {
  const lineas = [];
  for (const rol of resultado.roles) {
    for (const m of rol.models) {
      lineas.push(
        `${rol.role} ${m.model} attempts=${String(m.attempts)} ok=${String(m.ok)} fail=${String(m.fail)} ` +
        `failedRate=${String(m.failedRate)} p50=${String(m.latencyMs.p50)} p95=${String(m.latencyMs.p95)} ` +
        `samples=${String(m.samples)} insufficientData=${String(m.insufficientData)} rank=${String(m.rank)}`
      );
    }
  }
  if (lineas.length === 0) {
    return 'Sin outcomes para reportar.';
  }
  return lineas.join('\n');
}

export { modelsAction, expandirStatePath };
