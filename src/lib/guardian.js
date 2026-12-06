/**
 * @file src/lib/guardian.js
 * @description Núcleo puro del agente guardian: auditor de contexto
 * (integridad/procedencia de reglas). Read-only, sin historial.
 *
 * Fase A: taxonomía, estados, gate, aplicable derivado, saneado de rutas.
 * Todas las funciones son puras (no tocan filesystem salvo validación de
 * ruta contra raíz cuando se pasa la raíz). Deterministas.
 */

import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ─────────────────────────────────────────────
   1. Taxonomía cerrada
   ───────────────────────────────────────────── */

/** Estados posibles de una regla tras la auditoría de contexto. */
export const ESTADO = {
  EVIDENCIA_APLICA: 'EVIDENCIA_APLICA',
  NO_VERIFICADO: 'NO_VERIFICADO',
  ERROR_NO_EVIDENCIA: 'ERROR_NO_EVIDENCIA',
  NO_APLICABLE: 'NO_APLICABLE',
};

/** Catálogo cerrado de reason_code. */
export const REASON_CODE = {
  SIN_EVIDENCIA: 'SIN_EVIDENCIA',
  EVIDENCIA_AMBIGUA: 'EVIDENCIA_AMBIGUA',
  CONFLICTO_ENTRE_CAPAS: 'CONFLICTO_ENTRE_CAPAS',
  SENAL_NO_PERMITIDA: 'SENAL_NO_PERMITIDA',
  ARTEFACTO_INVALIDO: 'ARTEFACTO_INVALIDO',
  INYECCION_DETECTADA: 'INYECCION_DETECTADA',
};

/** Capas con orden de precedencia (mayor = prioriza). */
export const CAPA_PRECEDENCIA = {
  repo: 4,
  ecosistema: 3,
  global: 2,
  harness: 1,
};

/** Modos de gate. */
export const GATE_MODE = {
  INFORMATIVO: 'informativo',
  BLOQUEANTE: 'bloqueante',
};

/** Señales de contexto cerradas. */
export const CONTEXT_SIGNALS = [
  'top-level',
  'blockquote',
  'fenced-code',
  'example-heading',
  'third-party-citation',
];

/** Predicados declarativos cerrados. */
export const PREDICADO_TIPOS = [
  'ruta-existe',
  'encabezado-presente',
  'lista-no-vacia',
  'seccion-presente',
  'contiene-texto',
  'sin-patron',
];

/** Severidades válidas. */
export const SEVERIDAD = {
  CRITICO: 'CRITICO',
  ALTO: 'ALTO',
  MEDIO: 'MEDIO',
  BAJO: 'BAJO',
};

/** Obligatoriedad válida. */
export const OBLIGATORIEDAD = {
  MANDATORIA: 'mandatoria',
  OPCIONAL: 'opcional',
};

/* ─────────────────────────────────────────────
   2. Saneado de rutas (ruta_fuente)
   ───────────────────────────────────────────── */

/**
 * Sanea una ruta de fuente para usarla como ruta_fuente.
 * Reglas:
 * - separador siempre `/`
 * - no permite `..` (path traversal)
 * - no permite rutas absolutas
 * - validada contra `raiz` (si se pasa): debe quedar dentro de ella
 * @param {string} ruta - Ruta de entrada
 * @param {string} [raiz] - Raíz contra la cual validar contención
 * @returns {string} Ruta saneada con separador `/`
 * @throws {Error} Si la ruta no es válida
 */
export function sanearRutaFuente(ruta, raiz) {
  if (typeof ruta !== 'string' || ruta.length === 0) {
    throw new Error('ruta_fuente: ruta vacía o no es string');
  }

  // Rechazar rutas absolutas (empieza con / o letra de unidad Windows)
  if (ruta.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(ruta)) {
    throw new Error(`ruta_fuente: ruta absoluta no permitida: ${ruta}`);
  }

  // Rechazar segmentos '..'
  const segmentos = ruta.split(/[\\/]/);
  for (const seg of segmentos) {
    if (seg === '..') {
      throw new Error(`ruta_fuente: segmentos '..' no permitidos: ${ruta}`);
    }
    if (seg === '.') continue;
  }

  // Normalizar separadores a '/'
  const normalizada = segmentos.filter((s) => s !== '' && s !== '.').join('/');

  if (normalizada.length === 0) {
    throw new Error('ruta_fuente: ruta vacía tras normalización');
  }

  // Validar contra raíz si se provee
  if (raiz) {
    const absoluta = path.resolve(raiz, normalizada);
    const raizAbs = path.resolve(raiz);
    // Debe quedar dentro de la raíz (incluyendo la raíz misma no aplica para archivos)
    const dentro =
      absoluta === raizAbs ||
      absoluta.startsWith(raizAbs + path.sep) ||
      absoluta.startsWith(raizAbs + '/');
    if (!dentro) {
      throw new Error(
        `ruta_fuente: "${normalizada}" queda fuera de la raíz "${raiz}"`
      );
    }
  }

  return normalizada;
}

/* ─────────────────────────────────────────────
   3. Detección de conflicto entre capas
   ───────────────────────────────────────────── */

/**
 * Detecta si dos descriptores de reglas entran en conflicto entre capas.
 * Conflicto: misma `id`, distinta `capa`, y contenido semántico diferente
 * (titulo o evidence_rules difieren).
 * @param {Object} a - Descriptor A
 * @param {Object} b - Descriptor B
 * @returns {boolean} true si hay conflicto
 */
function hayConflictoEntreCapas(a, b) {
  if (a.id === b.id && a.capa !== b.capa) {
    const mismoTitulo = a.titulo === b.titulo;
    const mismasEv = JSON.stringify(a.evidence_rules) === JSON.stringify(b.evidence_rules);
    return !mismoTitulo || !mismasEv;
  }
  return false;
}

/**
 * Agrupa descriptores por id y detecta conflictos entre capas.
 * Retorna un mapa id → {descriptor, conflicto: boolean, capas: string[]}.
 * @param {Array<Object>} descriptores - Lista de descriptores de reglas
 * @returns {Map<string, {descriptor: Object, conflicto: boolean, capas: string[]}>}
 */
export function analizarConflictosCapas(descriptores) {
  const porId = new Map();
  for (const d of descriptores) {
    if (!porId.has(d.id)) {
      porId.set(d.id, { descriptor: d, conflicto: false, capas: [d.capa] });
    } else {
      const entrada = porId.get(d.id);
      entrada.capas.push(d.capa);
      if (hayConflictoEntreCapas(entrada.descriptor, d)) {
        entrada.conflicto = true;
      }
    }
  }
  return porId;
}

/* ─────────────────────────────────────────────
   4. Estado de una regla (taxonomía)
   ───────────────────────────────────────────── */

/**
 * Determina el estado de una regla a partir del resultado de sus señales.
 * @param {Object} opciones
 * @param {boolean} opciones.evidencia - ¿Se encontró evidencia aplicable?
 * @param {boolean} opciones.conflicto - ¿Hay conflicto entre capas?
 * @param {boolean} opciones.error - ¿Hubo error de evidencia (no encontrada)?
 * @returns {string} Uno de ESTADO.*
 */
export function estadoRegla({ evidencia = false, conflicto = false, error = false } = {}) {
  if (error) return ESTADO.ERROR_NO_EVIDENCIA;
  if (evidencia && !conflicto) return ESTADO.EVIDENCIA_APLICA;
  if (!evidencia && !error) return ESTADO.NO_VERIFICADO;
  return ESTADO.NO_APLICABLE;
}

/**
 * Indica si una regla es "aplicable" (derivado):
 * EVIDENCIA_APLICA && no conflicto.
 * @param {string} estado - Estado de la regla
 * @param {boolean} conflicto - ¿Hay conflicto entre capas?
 * @returns {boolean}
 */
export function esAplicable(estado, conflicto = false) {
  return estado === ESTADO.EVIDENCIA_APLICA && !conflicto;
}

/* ─────────────────────────────────────────────
   5. Gate del guardian
   ───────────────────────────────────────────── */

/**
 * Evalúa el gate del guardian para una colección de resultados de reglas.
 * @param {Array<Object>} resultados - Cada uno: {id, estado, severidad,
 *   obligatoriedad, aplicable, reasonCode, capa}
 * @param {Object} opciones
 * @param {string} opciones.mode - 'informativo' | 'bloqueante'
 * @returns {Object} {resultado: 'ok'|'fallido', motivo?: string, fallidos: string[]}
 */
export function evaluarGate(resultados, { mode = GATE_MODE.INFORMATIVO } = {}) {
  const fallidos = [];
  const motivos = [];

  for (const r of resultados) {
    // Regla 1: ERROR_NO_EVIDENCIA mandatoria => fallido (siempre, modo cualquier)
    if (r.estado === ESTADO.ERROR_NO_EVIDENCIA && r.obligatoriedad === OBLIGATORIEDAD.MANDATORIA) {
      fallidos.push(r.id);
      motivos.push(`${r.id}: ERROR_NO_EVIDENCIA + mandatoria`);
      continue;
    }

    // Regla 2: CRÍTICO + EVIDENCIA_APLICA + aplicable + mandatoria + bloqueante => fallido
    if (
      mode === GATE_MODE.BLOQUEANTE &&
      r.severidad === SEVERIDAD.CRITICO &&
      r.estado === ESTADO.EVIDENCIA_APLICA &&
      r.aplicable === true &&
      r.obligatoriedad === OBLIGATORIEDAD.MANDATORIA
    ) {
      fallidos.push(r.id);
      motivos.push(
        `${r.id}: CRITICO + EVIDENCIA_APLICA + aplicable + mandatoria + bloqueante`
      );
    }
  }

  const resultado = fallidos.length > 0 ? 'fallido' : 'ok';
  return {
    resultado,
    motivo: motivos.length > 0 ? motivos.join('; ') : undefined,
    fallidos,
  };
}

/* ─────────────────────────────────────────────
   6. Resultado completo del guardian (determinista)
   ───────────────────────────────────────────── */

/**
 * Construye el resultado de una auditoría guardian de forma determinista.
 * @param {Object} opciones
 * @param {Array<Object>} opciones.reglas - Descriptores de reglas
 * @param {Array<Object>} opciones.evidencias - Evidencias encontradas por regla
 * @param {Object} opciones.conflictos - Mapa de conflictos (output de analizarConflictosCapas)
 * @param {string} [opciones.generado_en] - Timestamp opcional (inyectable)
 * @param {string} [opciones.now] - Alias de generado_en
 * @returns {Object} Resultado con generado_en, reglas, gate, inyecciones
 */
export function buildResultado({
  reglas = [],
  evidencias = [],
  conflictos = new Map(),
  generado_en = null,
  now = null,
} = {}) {
  const timestamp = generado_en ?? now ?? new Date().toISOString();

  // Orden estable por id
  const reglasOrdenadas = [...reglas].sort((a, b) => a.id.localeCompare(b.id));

  const resultadosReglas = reglasOrdenadas.map((regla) => {
    const conflicto = conflictos.get(regla.id)?.conflicto ?? false;
    const evidencia = evidencias.some((e) => e.id === regla.id && e.evidencia === true);
    const error = evidencias.some((e) => e.id === regla.id && e.error === true);
    const estado = estadoRegla({ evidencia, conflicto, error });
    const aplicable = esAplicable(estado, conflicto);

    // gate_elegible: solo las reglas aplicables, mandatorias y de severidad
    // CRITICO son elegibles para activar el gate (bloqueante). Una regla
    // opcional con evidencia es aplicable (semantico) pero no gate_elegible.
    const gateElegible =
      aplicable === true &&
      regla.obligatoriedad === OBLIGATORIEDAD.MANDATORIA &&
      regla.severidad === SEVERIDAD.CRITICO;

    return {
      id: regla.id,
      titulo: regla.titulo,
      capa: regla.capa,
      estado,
      aplicable,
      gate_elegible: gateElegible,
      conflicto,
      severidad: regla.severidad,
      obligatoriedad: regla.obligatoriedad,
      reasonCode: motivoReasonCode(estado, conflicto, error),
    };
  });

  const gate = evaluarGate(resultadosReglas, { mode: GATE_MODE.INFORMATIVO });

  return {
    generado_en: timestamp,
    reglas: resultadosReglas,
    gate,
    inyecciones: [], // read-only: prompt injection no altera estado
  };
}

/**
 * Deriva el reason_code para una regla dado su estado y condiciones.
 * @param {string} estado
 * @param {boolean} conflicto
 * @param {boolean} error
 * @returns {string}
 */
function motivoReasonCode(estado, conflicto, error) {
  if (error) return REASON_CODE.SIN_EVIDENCIA;
  if (conflicto) return REASON_CODE.CONFLICTO_ENTRE_CAPAS;
  if (estado === ESTADO.NO_VERIFICADO) return REASON_CODE.SIN_EVIDENCIA;
  return REASON_CODE.SIN_EVIDENCIA;
}

/* ─────────────────────────────────────────────
   7. Write-gate (registro de aplicación de reglas)
   ───────────────────────────────────────────── */

/** Quién aplica: siempre humano (read-only, sin auto-aplicación). */
export const APLICADO_POR = 'human';

/**
 * Valida que `artefactoDestino` quede contenido dentro de `destinoRaiz`.
 * Reutiliza `sanearRutaFuente` para la validación de contención y saneado
 * de separadores (siempre `/`).
 * @param {string} artefactoDestino - Ruta del artefacto destino
 * @param {string} [destinoRaiz] - Raíz contra la cual validar contención
 * @returns {string} Ruta saneada del artefacto con separador `/`
 * @throws {Error} Si el artefacto queda fuera de la raíz o es inválido
 */
export function validarArtefactoDestino(artefactoDestino, destinoRaiz) {
  return sanearRutaFuente(artefactoDestino, destinoRaiz);
}

/**
 * Construye el write-gate de una aplicación guardian.
 * Reglas del gate:
 * - `aplicado_por` es siempre 'human' (constante).
 * - `aprobado_por` es requerido y no vacío.
 * - `aprobado_en` es timestamp ISO (inyectable para determinismo).
 * - `detectado` es true iff `aplicado` es true.
 * - `artefacto_destino` se valida contra `destino_raiz` cuando se provee.
 * - `generado_en` es opcional e inyectable (default: now).
 * @param {Object} opciones
 * @param {boolean} [opciones.aplicado=false] - ¿Se aplicó la regla?
 * @param {string} [opciones.aprobadoPor] - Quién aprobó (requerido, no vacío)
 * @param {string} [opciones.aprobadoEn] - Timestamp ISO (inyectable)
 * @param {string} [opciones.generadoEn] - Timestamp de generación (inyectable)
 * @param {string} [opciones.artefactoDestino] - Ruta del artefacto destino
 * @param {string} [opciones.destinoRaiz] - Raíz para validar contención
 * @returns {Object} write-gate
 * @throws {Error} Si `aprobadoPor` está vacío o el artefacto queda fuera de la raíz
 */
export function buildWriteGate({
  aplicado = false,
  aprobadoPor,
  aprobadoEn = null,
  generadoEn = null,
  artefactoDestino = null,
  destinoRaiz = null,
} = {}) {
  if (!aprobadoPor || typeof aprobadoPor !== 'string' || aprobadoPor.trim().length === 0) {
    throw new Error('aprobado_por: requerido y no vacío');
  }

  let artefactoSaneado = null;
  if (artefactoDestino) {
    artefactoSaneado = validarArtefactoDestino(artefactoDestino, destinoRaiz);
  }

  return {
    aplicado_por: APLICADO_POR,
    aprobado_por: aprobadoPor.trim(),
    aprobado_en: aprobadoEn ?? new Date().toISOString(),
    detectado: aplicado === true,
    aplicado: aplicado === true,
    ...(artefactoSaneado ? { artefacto_destino: artefactoSaneado } : null),
    ...(destinoRaiz ? { destino_raiz: destinoRaiz } : null),
    generado_en: generadoEn ?? new Date().toISOString(),
  };
}

/* ─────────────────────────────────────────────
   8. Context manifest (manifiesto separado de contexto)
   ───────────────────────────────────────────── */

/**
 * Construye el manifiesto de contexto separado (context_manifest).
 * Usado por `audit --json --context` y `guardian --json`.
 * @param {Object} opciones
 * @param {Object} [opciones.contexto] - Datos de contexto a incluir
 * @param {string} [opciones.generadoEn] - Timestamp inyectable
 * @returns {Object} { context_manifest: { generado_en, contexto? } }
 */
export function buildContextManifest({
  contexto = null,
  generadoEn = null,
} = {}) {
  return {
    context_manifest: {
      generado_en: generadoEn ?? new Date().toISOString(),
      ...(contexto ? { contexto } : null),
    },
  };
}

/* ─────────────────────────────────────────────
   9. Validación de descriptores contra schema (pura)
   ───────────────────────────────────────────── */

/**
 * Valida un descriptor de regla contra el schema del guardian.
 * Usa el schema compilado si está disponible.
 * @param {Object} descriptor
 * @param {Function} validate - Función compilada de AJV (opcional)
 * @returns {boolean}
 */
export function validarDescriptor(descriptor, validate) {
  if (!validate) return true; // sin schema, aceptamos
  return validate(descriptor) === true;
}

export { GATE_MODE };
