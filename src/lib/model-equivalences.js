/**
 * Catálogo de equivalencias de modelos keyed-by-role.
 *
 * Estructura de entrada (model-equivalences.json):
 *   {
 *     version: 1,
 *     roles: {
 *       <rol>: {
 *         models: [
 *           { canonical, family, costTier, tui_ids: { opencode, kilo } },
 *           ...
 *         ]
 *       }
 *     }
 *   }
 *
 * costTier es explícito (free | paid | unknown): no se infiere del nombre.
 * family puede ser 'dynamic'/'unresolved' cuando no se conoce (degradación explícita, ej. kilo-auto).
 * tui_ids solo acepta las claves opencode y kilo.
 */

import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const EQUIVALENCES_PATH = path.resolve(
  __dirname,
  '..',
  'assets',
  'config',
  'model-equivalences.json'
);

const VALID_TUIS = new Set(['opencode', 'kilo']);
const VALID_COST_TIERS = new Set(['free', 'paid', 'unknown']);

function loadEquivalences() {
  const raw = fs.readJsonSync(EQUIVALENCES_PATH);
  return normalizeEquivalences(raw);
}

/**
 * Normaliza y valida el catálogo de equivalencias.
 *
 * @param {Object} raw - Objeto crudo leído de model-equivalences.json
 * @returns {Object} { version, roles: { [rol]: Model[] } }
 * @throws {Error} con mensaje accionable ante entradas inválidas:
 *   - estructura raíz no reconocida
 *   - rol sin models o models vacío
 *   - modelo sin canonical/family/costTier/tui_ids
 *   - costTier fuera de {free, paid, unknown}
 *   - tui_ids con claves fuera de {opencode, kilo}
 *   - canonical duplicado dentro de un rol
 */
export function normalizeEquivalences(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(
      'model-equivalences: estructura raíz no reconocida (se esperaba objeto con version y roles)'
    );
  }

  if (raw.version !== 1) {
    throw new Error(
      `model-equivalences: versión no soportada '${JSON.stringify(
        raw.version
      )}'. Se requiere version 1.`
    );
  }

  if (
    !raw.roles ||
    typeof raw.roles !== 'object' ||
    Array.isArray(raw.roles) ||
    Object.keys(raw.roles).length === 0
  ) {
    throw new Error(
      'model-equivalences: se requiere al menos un rol en roles (minProperties 1).'
    );
  }

  const roles = {};

  for (const [role, config] of Object.entries(raw.roles)) {
    if (typeof config !== 'object' || config === null || Array.isArray(config)) {
      throw new Error(
        `model-equivalences: rol '${role}' debe ser un objeto con la propiedad 'models'.`
      );
    }

    if (!Array.isArray(config.models) || config.models.length === 0) {
      throw new Error(
        `model-equivalences: rol '${role}' debe tener un array 'models' no vacío.`
      );
    }

    const seenCanonicals = new Set();
    const models = [];

    for (const model of config.models) {
      if (typeof model !== 'object' || model === null || Array.isArray(model)) {
        throw new Error(
          `model-equivalences: rol '${role}' contiene un modelo que no es objeto.`
        );
      }

      const { canonical, family, costTier, tui_ids } = model;

      if (typeof canonical !== 'string' || canonical.trim() === '') {
        throw new Error(
          `model-equivalences: rol '${role}' tiene un modelo sin 'canonical' válido.`
        );
      }
      if (canonical !== canonical.trim()) {
        throw new Error(
          `model-equivalences: rol '${role}' canonical con espacios: '${canonical}'.`
        );
      }
      if (/\s/.test(canonical)) {
        throw new Error(
          `model-equivalences: rol '${role}' canonical contiene whitespace: '${canonical}'.`
        );
      }

      if (seenCanonicals.has(canonical)) {
        throw new Error(
          `model-equivalences: rol '${role}' tiene canonical duplicado: '${canonical}'.`
        );
      }
      seenCanonicals.add(canonical);

      if (typeof family !== 'string' || family.trim() === '') {
        throw new Error(
          `model-equivalences: rol '${role}', modelo '${canonical}': 'family' debe ser string no vacío (usar 'dynamic'/'unresolved' si no se conoce).`
        );
      }

      if (!VALID_COST_TIERS.has(costTier)) {
        throw new Error(
          `model-equivalences: rol '${role}', modelo '${canonical}': costTier '${JSON.stringify(
            costTier
          )}' inválido. Use uno de: free, paid, unknown.`
        );
      }

      if (
        typeof tui_ids !== 'object' ||
        tui_ids === null ||
        Array.isArray(tui_ids)
      ) {
        throw new Error(
          `model-equivalences: rol '${role}', modelo '${canonical}': 'tui_ids' debe ser objeto.`
        );
      }

      const tuiKeys = Object.keys(tui_ids);
      if (tuiKeys.length === 0) {
        throw new Error(
          `model-equivalences: rol '${role}', modelo '${canonical}': 'tui_ids' debe declarar al menos opencode y kilo.`
        );
      }

      for (const tui of tuiKeys) {
        if (!VALID_TUIS.has(tui)) {
          throw new Error(
            `model-equivalences: rol '${role}', modelo '${canonical}': TUI '${tui}' no soportado en tui_ids. Solo se permiten: ${[
              ...VALID_TUIS,
            ].join(', ')}.`
          );
        }
        const id = tui_ids[tui];
        if (typeof id !== 'string' || id.trim() === '') {
          throw new Error(
            `model-equivalences: rol '${role}', modelo '${canonical}', tui_ids.${tui}: debe ser string no vacío.`
          );
        }
      }

      models.push({
        canonical,
        family,
        costTier,
        tui_ids: { ...tui_ids },
      });
    }

    roles[role] = models;
  }

  return { version: 1, roles };
}

/**
 * Mapea un rol a su ID de modelo para un TUI dado (el primer modelo del catálogo).
 *
 * @param {string} role - Nombre del rol
 * @param {'opencode'|'kilo'} tui - TUI destino
 * @returns {string|null} ID del modelo para ese TUI, o null si no hay catálogo/rol
 * @throws {Error} si el TUI no es opencode ni kilo
 */
export function mapModelForTui(role, tui) {
  if (!VALID_TUIS.has(tui)) {
    throw new Error(
      `model-equivalences: TUI '${tui}' no soportado. Use uno de: ${[
        ...VALID_TUIS,
      ].join(', ')}.`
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

  const tuiId = models[0].tui_ids[tui];
  return tuiId || null;
}

export {
  loadEquivalences,
  VALID_TUIS,
  VALID_COST_TIERS,
  EQUIVALENCES_PATH,
};
