/**
 * @file src/lib/guardian-manifest.js
 * @description Construye el shape de manifiesto del agente guardian:
 * reglas_evaluadas[], write_gates[] (separada), eventos[] y catalogo_version.
 * Read-only, puro, determinista.
 *
 * Fase B del guardian: shape del manifest (decisión 3 de la spec).
 */

/** Versión del catálogo de reglas del guardian (contrato de datos). */
export const CATALOGO_VERSION = '1.0.0';

import { detectarSignales } from './guardian-parser.js';

/**
 * Genera eventos de trazabilidad a partir de los bloques parseados de un
 * archivo fuente. Cada señal detectada produce un evento con:
 * tipo, ruta_fuente, senal y detalle_id.
 * @param {Object} opciones
 * @param {string} opciones.rutaFuente - Ruta de origen del archivo (sana, relativa)
 * @param {Array<Object>} opciones.bloques - Bloques parseados (output de parseMarkdown)
 * @param {string} [opciones.prefijoId='evt'] - Prefijo para el detalle_id
 * @returns {Array<Object>} Eventos [{ tipo, ruta_fuente, senal, detalle_id }]
 */
export function buildEventosDesdeBloques({
  rutaFuente,
  bloques = [],
  prefijoId = 'evt',
} = {}) {
  const senales = detectarSignales(bloques);
  return senales.map((senal, i) => ({
    tipo: 'senal_detectada',
    ruta_fuente: rutaFuente,
    senal,
    detalle_id: `${prefijoId}-${i + 1}`,
  }));
}

/**
 * Construye el manifiesto del guardian con el shape contrato de la spec
 * (decisión 3):
 * - catalogo_version
 * - reglas_evaluadas[]: { id, capa, obligatoriedad, estado, aplicable, reason_code? }
 * - write_gates[]: { detectado, aplicado, aprobado_por, aprobado_en, aplicado_por,
 *   artefacto_destino?, destino_raiz? }
 * - eventos[]: { tipo, ruta_fuente, senal, detalle_id }
 * @param {Object} opciones
 * @param {Array<Object>} opciones.reglas_evaluadas - Resultados de reglas evaluadas
 * @param {Array<Object>} opciones.write_gates - Write gates ya construidos
 * @param {Array<Object>} opciones.eventos - Eventos de trazabilidad
 * @param {string} [opciones.catalogo_version] - Version del catalogo (default CATALOGO_VERSION)
 * @param {string} [opciones.generado_en] - Timestamp inyectable
 * @returns {Object} Manifest del guardian
 */
export function buildGuardianManifest({
  reglas_evaluadas = [],
  write_gates = [],
  eventos = [],
  catalogo_version = CATALOGO_VERSION,
  generado_en = null,
} = {}) {
  return {
    catalogo_version,
    generado_en: generado_en ?? new Date().toISOString(),
    reglas_evaluadas: reglas_evaluadas.map((r) => ({
      id: r.id,
      capa: r.capa,
      obligatoriedad: r.obligatoriedad,
      estado: r.estado,
      aplicable: r.aplicable,
      ...(r.reasonCode ? { reason_code: r.reasonCode } : null),
    })),
    write_gates: [...write_gates],
    eventos: [...eventos],
  };
}
