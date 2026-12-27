/**
 * @file src/lib/model-catalog.js
 * @description Helper puro e inyectable de validación del catálogo de modelos.
 *
 * Valida la coherencia entre:
 *  - src/assets/config/model-catalog.snapshot.json (origen: `opencode models`)
 *  - src/assets/config/model-fallbacks.json (50 slots: primary + fallbacks)
 *  - src/assets/config/model-equivalences.json (mirror 1:1 por rol)
 *
 * Sin imports de red; solo fs + path. Todas las rutas son inyectables para
 * permitir tests sobre fixtures en directorios temporales.
 *
 * Retorna { ok, errores: string[], resumen: {...} }.
 */

import fs from 'fs-extra';
import path from 'path';

const SNAPSHOT_VERSION = 1;
const SNAPSHOT_SOURCE = {
  command: 'opencode models',
  refresh: 'npm run models:refresh',
};

// Centinelas de family documentados (cuando no se conoce la familia base).
const FAMILY_CENTINELA = new Set(['dynamic', 'unresolved']);

/**
 * Extrae la base de un id de modelo: todo lo que está antes del primer '#'.
 * Ejemplos: 'opencode/go/glm-5.3-flash#high' -> 'opencode/go/glm-5.3-flash'.
 */
function baseDeId(id) {
  if (typeof id !== 'string') return null;
  return id.split('#')[0];
}

/**
 * Extrae la familia (basename) de un id: último segmento de la base antes de '#'.
 * Ejemplos: 'nvidia/nvidia/nemotron-...#none' -> 'nemotron-...';
 *            'openrouter/anthropic/claude-sonnet-5.6' -> 'claude-sonnet-5.6'.
 */
function familiaDeId(id) {
  const base = baseDeId(id);
  if (!base) return null;
  const segmentos = base.split('/');
  const ultimo = segmentos[segmentos.length - 1];
  return ultimo || null;
}

/**
 * Valida que un id tenga forma proveedor/modelo, sin '#', sin whitespace,
 * y que su prefijo (antes del primer '/') coincida con el proveedor esperado.
 */
function idValidoParaProveedor(id, proveedor) {
  if (typeof id !== 'string' || id === '') return false;
  if (id !== id.trim()) return false;
  if (/\s/.test(id)) return false;
  if (id.includes('#')) return false;
  const slash = id.indexOf('/');
  if (slash <= 0 || slash === id.length - 1) return false;
  return id.slice(0, slash) === proveedor;
}

/**
 * Carga un JSON desde disco. Lanza con mensaje accionable si no existe o es inválido.
 */
function leerJson(ruta, etiqueta) {
  if (!fs.existsSync(ruta)) {
    throw new Error(`No se encontró "${etiqueta}" en "${ruta}".`);
  }
  try {
    return fs.readJsonSync(ruta);
  } catch (err) {
    throw new Error(`"${etiqueta}" (${ruta}) no es JSON válido: ${err.message}.`);
  }
}

/**
 * Valida el catálogo de modelos.
 *
 * @param {Object} params
 * @param {string} params.snapshotPath - ruta a model-catalog.snapshot.json
 * @param {string} params.fallbacksPath - ruta a model-fallbacks.json
 * @param {string} params.equivalencesPath - ruta a model-equivalences.json
 * @returns {{ok: boolean, errores: string[], resumen: Object}}
 */
export function validarCatalogoModelos({
  snapshotPath,
  fallbacksPath,
  equivalencesPath,
}) {
  const errores = [];

  // --- Cargar assets ---
  let snapshot, fallbacks, equivalences;
  try {
    snapshot = leerJson(snapshotPath, 'model-catalog.snapshot.json');
  } catch (err) {
    errores.push(err.message);
    return { ok: false, errores, resumen: resumenVacio() };
  }
  try {
    fallbacks = leerJson(fallbacksPath, 'model-fallbacks.json');
  } catch (err) {
    errores.push(err.message);
    return { ok: false, errores, resumen: resumenVacio() };
  }
  try {
    equivalences = leerJson(equivalencesPath, 'model-equivalences.json');
  } catch (err) {
    errores.push(err.message);
    return { ok: false, errores, resumen: resumenVacio() };
  }

  // --- 1. Validar snapshot ---
  const clavesRaizPermitidas = new Set(['version', 'source', 'providers']);
  for (const clave of Object.keys(snapshot)) {
    if (!clavesRaizPermitidas.has(clave)) {
      errores.push(`snapshot: clave raíz no permitida '${clave}' (solo version, source, providers).`);
    }
  }
  if (snapshot.source) {
    const clavesSourcePermitidas = new Set(['command', 'refresh']);
    for (const clave of Object.keys(snapshot.source)) {
      if (!clavesSourcePermitidas.has(clave)) {
        errores.push(`snapshot: clave source no permitida '${clave}' (solo command, refresh).`);
      }
    }
  }
  if (snapshot.version !== SNAPSHOT_VERSION) {
    errores.push(
      `snapshot: version debe ser ${SNAPSHOT_VERSION}, obtuvo ${JSON.stringify(
        snapshot.version
      )}.`
    );
  }
  if (
    !snapshot.source ||
    snapshot.source.command !== SNAPSHOT_SOURCE.command ||
    snapshot.source.refresh !== SNAPSHOT_SOURCE.refresh
  ) {
    errores.push(
      `snapshot: source debe ser { command: "${SNAPSHOT_SOURCE.command}", refresh: "${SNAPSHOT_SOURCE.refresh}" }.`
    );
  }
  const providersRaw = snapshot.providers;
  if (
    !providersRaw ||
    typeof providersRaw !== 'object' ||
    Array.isArray(providersRaw) ||
    Object.keys(providersRaw).length === 0
  ) {
    errores.push('snapshot: providers debe ser un objeto no vacío.');
  } else {
    const proveedores = Object.keys(providersRaw);
    const proveedoresOrdenados = [...proveedores].sort();
    if (JSON.stringify(proveedores) !== JSON.stringify(proveedoresOrdenados)) {
      errores.push(
        `snapshot: claves de proveedores no ordenadas lexicográficamente: [${proveedores.join(
          ', '
        )}].`
      );
    }
    const idsPlano = new Set();
    let totalIds = 0;
    for (const proveedor of proveedores) {
      const ids = providersRaw[proveedor];
      if (!Array.isArray(ids) || ids.length === 0) {
        errores.push(`snapshot: proveedor '${proveedor}' debe tener un arreglo de ids no vacío.`);
        continue;
      }
      const idsOrdenados = [...ids].sort();
      if (JSON.stringify(ids) !== JSON.stringify(idsOrdenados)) {
        errores.push(
          `snapshot: ids de '${proveedor}' no ordenados lexicográficamente.`
        );
      }
      for (const id of ids) {
        if (!idValidoParaProveedor(id, proveedor)) {
          errores.push(
            `snapshot: id inválido para proveedor '${proveedor}': '${id}'.`
          );
        }
        if (idsPlano.has(id)) {
          errores.push(`snapshot: id duplicado en providers: '${id}'.`);
        } else {
          idsPlano.add(id);
        }
        totalIds++;
      }
    }
    // Conjunto plano de ids válidos del snapshot (base, sin variante).
    // Se reusa más abajo; reconstruir limpio para no llevar ids inválidos.
    const snapshotIds = new Set();
    for (const proveedor of proveedores) {
      for (const id of providersRaw[proveedor]) {
        if (idValidoParaProveedor(id, proveedor)) snapshotIds.add(id);
      }
    }
    // --- 2. Validar 50 slots de fallbacks (primary + fallbacks) existen en snapshot ---
    const rolesFb = fallbacks.roles || {};
    const rolesFbKeys = Object.keys(rolesFb);
    let totalSlots = 0;
    for (const rol of rolesFbKeys) {
      const cfg = rolesFb[rol];
      if (
        typeof cfg !== 'object' ||
        cfg === null ||
        Array.isArray(cfg) ||
        typeof cfg.primary !== 'string' ||
        !Array.isArray(cfg.fallbacks)
      ) {
        errores.push(`fallbacks: rol '${rol}' inválido (primary/fallbacks).`);
        continue;
      }
      const cadena = [cfg.primary, ...cfg.fallbacks];
      totalSlots += cadena.length;
      for (let i = 0; i < cadena.length; i++) {
        const id = cadena[i];
        const base = baseDeId(id);
        if (!snapshotIds.has(base)) {
          errores.push(
            `fallbacks: rol '${rol}'[${i}] id '${id}' base '${base}' no existe en el snapshot.`
          );
        }
      }
    }

    // --- 3. Validar equivalences (mirror 1:1 por rol) ---
    const rolesEq = equivalences.roles || {};
    const rolesEqKeys = Object.keys(rolesEq);

    // Mismo set de roles.
    const rolesFbSet = new Set(rolesFbKeys);
    const rolesEqSet = new Set(rolesEqKeys);
    const rolesSoloFb = [...rolesFbKeys].filter((r) => !rolesEqSet.has(r));
    const rolesSoloEq = [...rolesEqKeys].filter((r) => !rolesFbSet.has(r));
    if (rolesSoloFb.length) {
      errores.push(
        `equivalences: roles en fallbacks pero no en equivalences: [${rolesSoloFb.join(
          ', '
        )}].`
      );
    }
    if (rolesSoloEq.length) {
      errores.push(
        `equivalences: roles en equivalences pero no en fallbacks: [${rolesSoloEq.join(
          ', '
        )}].`
      );
    }

    let totalEquivalencias = 0;
    for (const rol of rolesFbKeys) {
      if (!rolesEqSet.has(rol)) continue;
      const cfg = rolesFb[rol];
      const modelosEq = rolesEq[rol].models || [];
      const cadenaFb = [cfg.primary, ...cfg.fallbacks];
      totalEquivalencias += modelosEq.length;

      // Mismo set de roles ya chequeado; ahora misma cantidad y orden.
      if (modelosEq.length !== cadenaFb.length) {
        errores.push(
          `equivalences: rol '${rol}' tiene ${modelosEq.length} modelos, fallbacks tiene ${cadenaFb.length} slots.`
        );
        continue;
      }

      for (let i = 0; i < cadenaFb.length; i++) {
        const fbId = cadenaFb[i];
        const eq = modelosEq[i];
        if (!eq) {
          errores.push(`equivalences: rol '${rol}'[${i}] falta entrada.`);
          continue;
        }

        // canonical === [primary,...fallbacks][i] mismo orden y variantes exactas.
        if (eq.canonical !== fbId) {
          errores.push(
            `equivalences: rol '${rol}'[${i}] canonical '${eq.canonical}' != fallback '${fbId}'.`
          );
        }

        // tui_ids.opencode === canonical.
        if (eq.tui_ids && eq.tui_ids.opencode !== eq.canonical) {
          errores.push(
            `equivalences: rol '${rol}'[${i}] tui_ids.opencode '${eq.tui_ids && eq.tui_ids.opencode}' != canonical '${eq.canonical}'.`
          );
        }

        // canonical y tui_ids.opencode existen en snapshot (por base).
        const baseCanonical = baseDeId(eq.canonical);
        if (!snapshotIds.has(baseCanonical)) {
          errores.push(
            `equivalences: rol '${rol}'[${i}] canonical '${eq.canonical}' base '${baseCanonical}' no existe en el snapshot.`
          );
        }
        if (eq.tui_ids && eq.tui_ids.opencode) {
          const baseOpencode = baseDeId(eq.tui_ids.opencode);
          if (!snapshotIds.has(baseOpencode)) {
            errores.push(
              `equivalences: rol '${rol}'[${i}] tui_ids.opencode '${eq.tui_ids.opencode}' base '${baseOpencode}' no existe en el snapshot.`
            );
          }
        }

        // family === basename del canonical o centinela documentado.
        const familia = eq.family;
        const familiaEsperada = familiaDeId(eq.canonical);
        if (
          !FAMILY_CENTINELA.has(familia) &&
          familia !== familiaEsperada
        ) {
          errores.push(
            `equivalences: rol '${rol}'[${i}] family '${familia}' != basename de canonical '${familiaEsperada}'.`
          );
        }
      }
    }

    // Resumen derivado de datos.
    const resumen = {
      idsSnapshot: snapshotIds.size,
      slotsFallback: totalSlots,
      equivalencias: totalEquivalencias,
      rolesMirror: rolesFbKeys.length,
      rolesFallbacks: rolesFbKeys.length,
      rolesEquivalences: rolesEqKeys.length,
    };
    return {
      ok: errores.length === 0,
      errores,
      resumen,
    };
  }

  return { ok: false, errores, resumen: resumenVacio() };
}

function resumenVacio() {
  return {
    idsSnapshot: 0,
    slotsFallback: 0,
    equivalencias: 0,
    rolesMirror: 0,
    rolesFallbacks: 0,
    rolesEquivalences: 0,
  };
}

/**
 * Línea canónica de éxito del gate `model-catalog-snapshot`, derivada de los datos.
 */
export function lineaOkModeloCatalog(resumen) {
  return `✅ model-catalog-snapshot: ${resumen.idsSnapshot} ids, ${resumen.slotsFallback} slots fallback, ${resumen.equivalencias} equivalencias, mirror OK`;
}
