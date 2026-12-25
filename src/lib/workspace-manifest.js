/**
 * @file src/lib/workspace-manifest.js
 * @description Validación del manifiesto workspace.json (v1 | v2).
 *
 * Extraído de src/lib/workspace.js (Q-028d-2) para que task.js y
 * workspace-bootstrap.js no arrastren todo workspace.js. Exporta
 * validateWorkspaceManifest (AJV 2020 sobre
 * src/schemas/workspace-schema.json) y las constantes que usan ambos módulos.
 *
 * Sin ciclo: este módulo NO importa workspace.js ni workspace-bootstrap.js.
 */

import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Constantes del manifiesto (Q-028d-2)
// ---------------------------------------------------------------------------

/** Nombre del archivo de manifiesto de workspace (usado por bootstrap y task). */
export const WORKSPACE_MANIFEST_NAME = 'workspace.json';

/** Versión del manifiesto que emite `init` (ADV-007). */
export const WORKSPACE_MANIFEST_VERSION = 1;

/** Patrón kebab-case minúsculas para el nombre RAÍZ del workspace (v1). */
export const WORKSPACE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Patrón kebab-case (con mayúsculas permitidas) para nombres de repos[]. */
export const PROJECT_NAME_PATTERN = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;

/** Límite de entradas repos[] (schema y catálogo comparten el mismo techo). */
export const WORKSPACE_MAX_REPOS = 200;

// ---------------------------------------------------------------------------
// Validación del manifiesto (AJV 2020)
// ---------------------------------------------------------------------------

/**
 * Valida un objeto workspace.json contra el schema workspace-schema.json
 * (condicional v1 | v2). Devuelve { valid, errors }.
 *
 * El schema declara draft-2020-12; se usa Ajv 2020 y se registra el
 * meta-schema bajo la clave exacta que referencia el schema (como hace
 * validate-assets.js).
 * @param {Object} data
 * @returns {{valid:boolean, errors:string[]}}
 */
export function validateWorkspaceManifest(data) {
  const schemaPath = path.join(__dirname, '..', 'schemas', 'workspace-schema.json');
  let schema;
  try {
    schema = fs.readJsonSync(schemaPath);
  } catch (err) {
    return { valid: false, errors: [`No se pudo leer el schema workspace-schema.json: ${err.message}`] };
  }

  // validateFormats: false porque el schema declara `format: "date-time"`
  // como decorativo (nunca se validó: "unknown format ignored"). Silencia el
  // ruido de AJV sin cambiar la semántica de validación.
  const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
  const meta2020 = ajv.getSchema('https://json-schema.org/draft/2020-12/schema');
  // En ESM, getSchema puede devolver el meta-schema directamente (sin wrapper
  // .schema). Soportar ambas formas para registrar bajo la clave exacta que
  // referencia el $schema del workspace-schema.json.
  const metaSchema = meta2020?.schema ?? meta2020;
  ajv.addMetaSchema(metaSchema, 'http://json-schema.org/draft-2020-12/schema#');

  let compiled;
  try {
    compiled = ajv.compile(schema);
  } catch (err) {
    return { valid: false, errors: [`Schema workspace-schema.json inválido: ${err.message}`] };
  }

  const valid = compiled(data);
  if (valid) return { valid: true, errors: [] };

  const errors = (compiled.errors || []).map(
    (err) => `${err.instancePath || '(raíz)'} ${err.message}`
  );
  return { valid: false, errors };
}
