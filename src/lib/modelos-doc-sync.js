/**
 * @file modelos-doc-sync.js
 * @description Gate de coherencia entre MODELOS.md y model-fallbacks.json.
 *
 * Fuente única de verdad: src/assets/config/model-fallbacks.json (10 roles,
 * primario + fallbacks en orden). MODELOS.md debe reflejar exactamente esa
 * cadena (primario + TODOS los fallbacks) y las familias de architect y
 * reviewer deben ser distintas entre sí (extractFamily, último segmento antes
 * de '#').
 *
 * Sin imports de red; solo fs + path + el normalizador puro del repo.
 */

import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { normalizeFallbacks } from './model-config.js';
import { extractFamily } from './model-resolver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const FALLBACKS_PATH_DEFAULT = path.resolve(
  __dirname,
  '..',
  'assets',
  'config',
  'model-fallbacks.json'
);

const MODELOS_PATH_DEFAULT = path.resolve(
  __dirname,
  '..',
  'assets',
  'harness',
  'shared',
  'MODELOS.md'
);

/**
 * Carga la cadena completa (primario + fallbacks en orden) de cada rol desde
 * model-fallbacks.json, normalizada a mapa rol -> string[].
 * @param {string} [fallbacksPath] ruta al JSON (default: asset del repo).
 */
export function loadFallbacksFromJson(fallbacksPath = FALLBACKS_PATH_DEFAULT) {
  const raw = fs.readJsonSync(fallbacksPath);
  return normalizeFallbacks(raw);
}

/**
 * Extrae de MODELOS.md la tabla de modelos: rol -> [primario, ...fallbacks].
 * Lee la sección "Tabla de modelos (OpenCode)": filas con 4+ celdas
 * (rol + primario + al menos un fallback). Ignora filas de encabezado/separador.
 */
export function loadModelosDocTable(modelosPath = MODELOS_PATH_DEFAULT) {
  const contenido = fs.readFileSync(modelosPath, 'utf8');
  const lineas = contenido.split(/\r?\n/);
  const tabla = {};

  // Detectar inicio de la tabla de modelos OpenCode (cabecera con 'Rol' y 'Primario')
  let enTabla = false;
  for (const linea of lineas) {
    const trimmed = linea.trim();
    if (!enTabla) {
      if (
        trimmed.startsWith('| Rol |') ||
        trimmed.startsWith('|** Rol |') ||
        trimmed.includes('Primario')
      ) {
        enTabla = true;
      }
      continue;
    }

    // Fin de tabla: línea que no es fila markdown
    if (!trimmed.startsWith('|')) break;

    // Saltar separador de markdown (|---|---|...) y cualquier fila sin contenido de modelo
    if (/^:?-+$/.test(trimmed.split('|')[1]?.trim() ?? '')) continue;
    // Saltar cabecera
    if (trimmed.toLowerCase().includes('rol') && trimmed.toLowerCase().includes('primario')) continue;

    const celdas = trimmed
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim())
      .filter((c) => c.length > 0);

    if (celdas.length < 2) continue; // rol + al menos primario

    const rol = celdas[0];
    const modelos = celdas.slice(1);
    tabla[rol] = modelos;
  }

  return tabla;
}

/**
 * Compara MODELOS.md contra model-fallbacks.json.
 * Retorna { ok, drift: string[] }.
 */
export function compararModelosDoc(fallbacksPath, modelosPath) {
  const json = loadFallbacksFromJson(fallbacksPath);
  const doc = loadModelosDocTable(modelosPath);
  const drift = [];

  const rolesJson = Object.keys(json).sort();
  const rolesDoc = Object.keys(doc).sort();

  // 1. Mismo conjunto de roles (10)
  if (rolesJson.length !== rolesDoc.length ||
    !rolesJson.every((r) => rolesDoc.includes(r))) {
    drift.push(
      `roles distintos: JSON=[${rolesJson.join(', ')}] DOC=[${rolesDoc.join(', ')}]`
    );
    return { ok: false, drift };
  }

  // 2. Cada rol: misma cadena ordenada (primario + fallbacks)
  for (const rol of rolesJson) {
    const esperada = json[rol];
    const obtenida = doc[rol] || [];

    if (obtenida.length !== esperada.length) {
      drift.push(
        `${rol}: DOC tiene ${obtenida.length} modelos, JSON tiene ${esperada.length}`
      );
      continue;
    }

    for (let i = 0; i < esperada.length; i++) {
      if (obtenida[i] !== esperada[i]) {
        drift.push(
          `${rol}[${i}]: DOC="${obtenida[i] ?? '(vacío)'}" JSON="${esperada[i]}"`
        );
      }
    }
  }

  // 3. Familias architect vs reviewer distintas (sobre la cadena completa)
  const familiaArchitect = new Set(
    (json.architect || []).map((m) => extractFamily(m)).filter(Boolean)
  );
  const familiaReviewer = new Set(
    (json.reviewer || []).map((m) => extractFamily(m)).filter(Boolean)
  );
  const interseccion = [...familiaArchitect].filter((f) => familiaReviewer.has(f));
  if (interseccion.length > 0) {
    drift.push(
      `familia architect/reviewer compartida: ${interseccion.join(', ')}`
    );
  }

  return { ok: drift.length === 0, drift };
}

/**
 * Línea canónica de salida del gate cuando todo coincide.
 */
export function lineaOk() {
  return 'modelos-doc-sync: MODELOS.md == model-fallbacks.json (10 roles)';
}

/**
 * Ejecuta el gate y devuelve { ok, lineas: string[] } para impresiones.
 */
export { extractFamily };

export function ejecutarGate(fallbacksPath, modelosPath) {
  const resultado = compararModelosDoc(fallbacksPath, modelosPath);
  const lineas = [];
  if (resultado.ok) {
    lineas.push(`✅ ${lineaOk()}`);
  } else {
    lineas.push(`❌ modelos-doc-sync: DRIFT entre MODELOS.md y model-fallbacks.json`);
    for (const d of resultado.drift) lineas.push(`   - ${d}`);
  }
  return { ok: resultado.ok, lineas };
}
