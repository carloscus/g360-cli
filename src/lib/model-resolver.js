import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

import { normalizeFallbacks } from './model-config.js';
import { loadEquivalences, VALID_TUIS } from './model-equivalences.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const FALLBACKS_PATH = path.resolve(
  __dirname,
  '..',
  'assets',
  'config',
  'model-fallbacks.json'
);

const modelHistory = new Map();
const tuiModelHistory = new Map();

function loadFallbacks() {
  const raw = fs.readJsonSync(FALLBACKS_PATH);
  return normalizeFallbacks(raw);
}

/**
 * Shim D-5: re-exporta normalizeFallbacks desde model-config.js para
 * compatibilidad con model-resolver.v2.test.js y consumidores import-time.
 * model-config.js es el normalizador puro (0 imports); este módulo conserva
 * la API pública histórica de model-resolver.js sin Change-1 (E-2).
 */
export { normalizeFallbacks } from './model-config.js';

function isModelValid(model, fallbackReason) {
  if (!fallbackReason) return true;

  const reasonLower = fallbackReason.toLowerCase();

  // Clasificación determinista de errores por razón, no por patrón de nombre de modelo
  if (reasonLower.includes('expirado') || reasonLower.includes('credencial')) {
    // Credencial inválida o expirada: excluir modelos sin proveedor disponible
    if (!model.includes('#none')) {
      return false;
    }
  }

  if (reasonLower.includes('quota')) {
    // Cuota agotada: excluir modelos con proveedor no disponible
    if (model.includes('#none')) {
      return false;
    }
  }

  return true;
}

/**
 * Extrae la "familia base" de un modelo para aplicar reglas de independencia.
 * Ejemplos:
 *   'opencode/hy4-flash-free#high'      → 'hy4-flash-free'
 *   'nvidia/nvidia/nemotron-...#none'   → 'nemotron-3.5-super-vl-120b-a12b'
 *   'opencode-go/beam-free#max'         → 'beam-free'
 */
function extractFamily(model) {
  if (typeof model !== 'string') return null;
  const base = model.split('#')[0];
  const segments = base.split('/');
  return segments[segments.length - 1] || null;
}

/**
 * Selector puro de candidatos: recorre la lista de modelos desde `startIndex`
 * y retorna el primero que no esté fallado, sea válido para la razón y no
 * pertenezca a una familia excluida (ni de failedFamilies ni de excludedFamilies).
 * No usa ni muta modelHistory. Es determinista: misma entrada => mismo resultado.
 *
 * @param {string[]} models - Cadena de fallback del rol (primario + fallbacks)
 * @param {number} startIndex - Índice desde el cual comenzar a recorrer
 * @param {string} [fallbackReason] - Motivo de fallo previo ('quota'|'expirado'|'credencial')
 * @param {string[]} [excludedFamilies] - Familias bloqueadas por --exclude-family
 * @param {string[]} [failedModels] - IDs de modelos ya fallados (estado persistido)
 * @param {string[]} [failedFamilies] - Familias ya falladas (estado persistido)
 * @returns {{model:string, position:number}|null} Candidato y su posición 0-based, o null
 */
function resolveCandidate(
  models,
  startIndex = 0,
  fallbackReason,
  excludedFamilies = [],
  failedModels = [],
  failedFamilies = []
) {
  if (!Array.isArray(models) || models.length === 0) {
    return null;
  }

  const excludedSet = new Set(excludedFamilies);
  const failedFamilySet = new Set(failedFamilies);
  const failedSet = new Set(failedModels);

  for (let i = startIndex; i < models.length; i++) {
    const model = models[i];
    if (failedSet.has(model)) continue;
    if (!isModelValid(model, fallbackReason)) continue;
    const family = extractFamily(model);
    if (family && (failedFamilySet.has(family) || excludedSet.has(family)))
      continue;
    return { model, position: i };
  }

  return null;
}

/**
 * Resuelve el siguiente modelo válido para un rol, iterando la cadena de fallbacks.
 *
 * Comportamiento:
 * 1. Si el rol ya fue resuelto antes, avanza al modelo siguiente al último usado (evita reintentar el mismo modelo agotado).
 * 2. Aplica `isModelValid(model, fallbackReason)` para saltar automáticamente modelos incompatibles con la razón de fallo (quota, expirado, credencial).
 * 3. Aplica `excludedFamilies` para saltar familias bloqueadas.
 * 4. Si ningún candidato es válido, retorna `null` sin registrar nada en el historial (no se marca un modelo que nunca fue retornado).
 *
 * @param {string} role - Nombre del rol (architect, reviewer, data-specialist, etc.)
 * @param {string} [fallbackReason] - Motivo del fallo previo: 'quota', 'expirado', 'credencial' o undefined
 * @param {string[]} [excludedFamilies] - Familias de modelo a excluir
 * @returns {string|null} ID del modelo resuelto o null si no hay candidato válido
 */
function resolveModel(role, fallbackReason, excludedFamilies = []) {
  const fallbacks = loadFallbacks();
  const models = fallbacks[role];

  if (!Array.isArray(models) || models.length === 0) {
    return null;
  }

  let startIndex = 0;

  if (modelHistory.has(role)) {
    const previousModel = modelHistory.get(role);
    const prevIndex = models.indexOf(previousModel);
    // Si el modelo previo ya no está en la cadena (cambio en model-fallbacks.json),
    // reiniciar desde el principio en lugar de romper el encadenamiento.
    startIndex = prevIndex >= 0 ? prevIndex + 1 : 0;
  }

  // resolveModel es el camino puro e histórico: no recibe failedModels ni
  // failedFamilies, así que se resuelven como vacíos. Se conserva el encadenamiento
  // vía modelHistory (startIndex avanza tras cada resolución).
  const candidato = resolveCandidate(
    models,
    startIndex,
    fallbackReason,
    excludedFamilies,
    [],
    []
  );
  if (!candidato) return null;

  modelHistory.set(role, candidato.model);
  return candidato.model;
}

/**
 * Resuelve el siguiente ID de modelo para un rol y un TUI dado (opencode | kilo),
 * iterando la lista de modelos equivalentes de ese rol para ese TUI.
 *
 * Mantiene un historial separado por par (rol, TUI) para no reintentar el mismo
 * ID de modelo dos veces (encadenamiento de equivalentes). Lanza si el TUI no es
 * soportado.
 *
 * @param {string} role - Nombre del rol (architect, reviewer, etc.)
 * @param {'opencode'|'kilo'} tui - TUI destino
 * @returns {string|null} ID del modelo para ese TUI, o null si no hay candidato
 * @throws {Error} si tui no es 'opencode' ni 'kilo'
 */
function resolveModelForTui(role, tui) {
  if (!VALID_TUIS.has(tui)) {
    throw new Error(
      `model-resolver: TUI '${tui}' no soportado. Use uno de: ${[...VALID_TUIS].join(', ')}.`
    );
  }

  let catalog;
  try {
    catalog = loadEquivalences();
  } catch {
    return null;
  }

  const models = catalog.roles[role];
  if (!Array.isArray(models) || models.length === 0) {
    return null;
  }

  const ids = models.map((m) => m.tui_ids[tui]).filter(Boolean);
  if (ids.length === 0) {
    return null;
  }

  const key = `${role}|${tui}`;
  let startIndex = 0;

  if (tuiModelHistory.has(key)) {
    const previous = tuiModelHistory.get(key);
    const prevIndex = ids.indexOf(previous);
    startIndex = prevIndex >= 0 ? prevIndex + 1 : 0;
  }

  for (let i = startIndex; i < ids.length; i++) {
    const id = ids[i];
    tuiModelHistory.set(key, id);
    return id;
  }

  // Ningún candidato disponible: registrar el último para trazabilidad y retornar null
  tuiModelHistory.set(key, ids[ids.length - 1]);
  return null;
}

function recordModelFailure(role, reason) {
  if (modelHistory.has(role)) {
    const current = modelHistory.get(role);
    console.log(`📝 Registrado fallo de modelo ${current} para role '${role}': ${reason}`);
  }
  // Mantener el modelo actual en el historial para que resolveModel()
  // pueda avanzar al siguiente modelo en la próxima resolución.
  // No se establece '' porque models.indexOf('') devuelve -1,
  // lo que impediría avanzar en la cadena de fallbacks.
}

/**
 * Limpia el historial de modelos resueltos. Útil en tests para aislar
 * cada escenario de encadenamiento de fallbacks.
 */
function resetModelHistory() {
  modelHistory.clear();
}

function getModelHistory() {
  return new Map(modelHistory);
}

/**
 * Limpia el historial de modelos resueltos por TUI. Útil en tests para aislar
 * cada escenario de encadenamiento de equivalentes por TUI.
 */
function resetTuiModelHistory() {
  tuiModelHistory.clear();
}

/**
 * Retorna una copia del historial de modelos resueltos por TUI.
 */
function getTuiModelHistory() {
  return new Map(tuiModelHistory);
}

function getAllFallbacks() {
  return loadFallbacks();
}

export {
  resolveModel,
  resolveModelForTui,
  recordModelFailure,
  getModelHistory,
  getAllFallbacks,
  isModelValid,
  loadFallbacks,
  extractFamily,
  resolveCandidate,
  resetModelHistory,
  resetTuiModelHistory,
  getTuiModelHistory,
};