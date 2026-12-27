/**
 * @file src/commands/models.js
 * @description Comando `g360 models`: resuelve el siguiente modelo valido de la
 * fila de un rol y permite persistir explicitamente fallos del breaker fuera
 * del repo. Offline y determinista. No ejecuta modelos, no consulta red, no
 * aplica overrides.
 *
 * Contrato CLI:
 *   g360 models --role <rol> [--reason <motivo>] [--state-file <ruta>]
 *                 [--record-failure <modelo>] [--reset]
 *                 [--exclude-family <familia>]... [--json]
 *
 * Exit codes: 0 resuelto / 2 uso o valor invalido / 3 fila agotada /
 * 1 estado corrupto / I-O / inesperado.
 */

import fs from 'fs-extra';
import os from 'node:os';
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
} from '../lib/model-breaker.js';

// ---------------------------------------------------------------------------
// Helpers de salida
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

/** Construye el documento JSON de exito con orden de propiedades fijo. */
function docExito(role, model, family, position, reason, excludedFamilies) {
  return {
    role,
    model,
    family,
    position,
    exhausted: false,
    reason: reason || null,
    excludedFamilies,
  };
}

/** Construye el documento JSON de agotamiento con orden de propiedades fijo. */
function docAgotado(role, reason, excludedFamilies) {
  return {
    role,
    model: null,
    family: null,
    position: null,
    exhausted: true,
    reason: reason || null,
    excludedFamilies,
  };
}

/** Construye el documento JSON de error (F-06). */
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
// Accion del comando
// ---------------------------------------------------------------------------

function modelsAction(role, options) {
  const json = !!options.json;
  const reason = options.reason || null;
  const stateFile = expandirStatePath(options.stateFile);
  const excludedFamiliesRaw = Array.isArray(options.excludeFamily)
    ? options.excludeFamily
    : options.excludeFamily
    ? [options.excludeFamily]
    : [];

  // --role es requerido por Commander; valor vacio se trata como error de uso.
  if (!role || String(role).trim() === '') {
    return finalizar(json, 2, docError(null, null, {
      code: ERROR_CODES.USAGE,
      message: '--role <rol> es requerido y no puede estar vacio.',
    }));
  }

  // Validacion de valores no vacíos para opciones que las reciben.
  if (options.recordFailure && String(options.recordFailure).trim() === '') {
    return finalizar(json, 2, docError(role, null, {
      code: ERROR_CODES.USAGE,
      message: '--record-failure no puede estar vacio.',
    }));
  }
  if (options.reset && options.recordFailure) {
    return finalizar(json, 2, docError(role, options.recordFailure, {
      code: ERROR_CODES.USAGE,
      message: '--record-failure y --reset son mutuamente excluyentes.',
    }));
  }

  const fallbacks = loadFallbacks();
  const models = fallbacks[role];
  if (!Array.isArray(models) || models.length === 0) {
    return finalizar(json, 2, docError(role, options.recordFailure || null, {
      code: ERROR_CODES.INVALID_ROLE,
      message: `Rol '${role}' no existe en el catalogo de modelos.`,
    }));
  }

  // --record-failure: modo mutante. Persiste modelo + familia + reason,
  // conserva otros roles, luego resuelve.
  if (options.recordFailure) {
    if (!models.includes(options.recordFailure)) {
      return finalizar(json, 2, docError(role, options.recordFailure, {
        code: ERROR_CODES.INVALID_MODEL,
        message: `Modelo '${options.recordFailure}' no pertenece a la fila del rol '${role}'.`,
      }));
    }
    const pers = recordFailure(stateFile, role, options.recordFailure, reason);
    if (pers.code !== 0) {
      return finalizar(json, pers.code, docError(role, options.recordFailure, pers.error || {
        code: ERROR_CODES.UNEXPECTED,
        message: 'No se pudo persistir el fallo del modelo.',
      }));
    }
    const res = resolveModelBreaker(role, { stateFile, reason, excludedFamilies: excludedFamiliesRaw });
    return finalizar(json, res.code, res.error
      ? docError(role, options.recordFailure, res.error)
      : (res.exhausted ? docAgotado(role, reason, res.excludedFamilies) : docExito(role, res.model, res.family, res.position, reason, res.excludedFamilies)));
  }

  // --reset: modo mutante. Elimina solo el estado del rol y resuelve.
  if (options.reset) {
    const rst = resetRole(stateFile, role);
    if (rst.code !== 0) {
      return finalizar(json, rst.code, docError(role, null, rst.error || {
        code: ERROR_CODES.UNEXPECTED,
        message: 'No se pudo resetear el estado del rol.',
      }));
    }
    const res = resolveModelBreaker(role, { stateFile, reason, excludedFamilies: excludedFamiliesRaw });
    return finalizar(json, res.code, res.error
      ? docError(role, null, res.error)
      : (res.exhausted ? docAgotado(role, reason, res.excludedFamilies) : docExito(role, res.model, res.family, res.position, reason, res.excludedFamilies)));
  }

  // Modo puro: solo lectura, nunca crea directorios ni escribe estado.
  const res = resolveModelBreaker(role, { stateFile, reason, excludedFamilies: excludedFamiliesRaw });
  return finalizar(json, res.code, res.error
    ? docError(role, null, res.error)
    : (res.exhausted ? docAgotado(role, reason, res.excludedFamilies) : docExito(role, res.model, res.family, res.position, reason, res.excludedFamilies)));
}

function finalizar(json, code, payload) {
  process.exitCode = code;
  if (json) {
    console.log(JSON.stringify(payload));
  } else {
    if (code === 0) {
      console.log(textoExito(payload.role, payload.model, payload.family, payload.position));
    } else if (code === 3) {
      console.error(textoAgotado(payload.role));
    } else {
      console.error(textoErrorHumano(payload.error));
    }
  }
}

export { modelsAction, expandirStatePath };