/**
 * @file src/lib/guardian-sidecar.js
 * @description Write-gate persistente: escribe `.g360/guardian/writes.json`
 * en el filesystem real. Sidecar de Fase C: registra la aplicación de reglas
 * guardian sin depender de mocks ni de historial en memoria.
 */

import fs from 'fs-extra';
import path from 'path';

const SIDECAR_DIR = '.g360/guardian';
const SIDECAR_FILE = 'writes.json';

/**
 * Persiste un write-gate en `.g360/guardian/writes.json` dentro de `raiz`.
 * Crea el directorio si no existe. Usa UTF-8 sin BOM.
 *
 * Campos persistidos: aplicado, aplicado_por ('human'), aprobado_por,
 * aprobado_en, detectado, artefacto_destino (opcional), destino_raiz (opcional).
 *
 * @param {Object} opciones
 * @param {Object} opciones.gate - Objeto write-gate (salida de buildWriteGate)
 * @param {string} [opciones.raiz=process.cwd()] - Raíz donde escribir .g360
 * @returns {string} Ruta absoluta del archivo escrito
 * @throws {Error} Si `gate` no tiene aprobado_por
 */
export async function guardarWriteGate({ gate, raiz = process.cwd() } = {}) {
  if (!gate || typeof gate !== 'object') {
    throw new Error('guardarWriteGate: gate es requerido');
  }
  if (!gate.aprobado_por || gate.aprobado_por.trim().length === 0) {
    throw new Error('guardarWriteGate: aprobado_por es requerido y no vacío');
  }

  const destDir = path.resolve(raiz, SIDECAR_DIR);
  await fs.ensureDir(destDir);

  const registro = {
    aplicado: gate.aplicado === true,
    aplicado_por: gate.aplicado_por ?? 'human',
    aprobado_por: gate.aprobado_por.trim(),
    aprobado_en: gate.aprobado_en,
    detectado: gate.detectado === true,
    ...(gate.artefacto_destino ? { artefacto_destino: gate.artefacto_destino } : null),
    ...(gate.destino_raiz ? { destino_raiz: gate.destino_raiz } : null),
  };

  const destFile = path.join(destDir, SIDECAR_FILE);
  fs.writeFileSync(destFile, JSON.stringify(registro, null, 2) + '\n', {
    encoding: 'utf8',
  });

  return destFile;
}
