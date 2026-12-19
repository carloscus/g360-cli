/**
 * @file src/lib/memoria-frontmatter.js
 * @description Parseo y validación del frontmatter YAML de las notas de memoria.
 *
 * Formato (bloque entre `---` al inicio del archivo):
 *   ---
 *   id: 550e8400-e29b-41d4-a716-446655440000
 *   tipo: bug
 *   estado: abierto
 *   titulo: ...
 *   resumen: ...
 *   updated_at: 2026-12-05T10:00:00Z
 *   ...
 *   ---
 *
 * Campos obligatorios: id, updated_at, titulo, resumen.
 * Campos extra: permitidos (generan advertencia, no error).
 * Campos requeridos validados estrictamente.
 */

import { esUuidV4 } from './memoria-index.js';

const YAML_FRONTMATTER_START = '---';
const VALID_TIPOS = ['bug', 'decision', 'postmortem', 'seguridad', 'nota'];
const VALID_ESTADOS = [
  'abierto',
  'resuelto',
  'riesgo-identificado',
  'desplegado-pendiente-de-push',
  'pendiente-de-push',
];

/**
 * Resultado del parseo de frontmatter.
 * @typedef {Object} FrontmatterParseResult
 * @property {Object} datos - Campos parseados (clave-valor)
 * @property {string} cuerpo - Contenido del archivo después del frontmatter
 * @property {boolean} tieneFrontmatter - Si el archivo empieza con bloque --- válido
 * @property {Array<{tipo:'error'|'warning', mensaje:string}>} hallazgos
 */

/**
 * Parsea un bloque de frontmatter simple (clave: valor por línea).
 * No usa librería YAML externa para mantenerse offline y determinista.
 * @param {string} bloque - Texto entre los delimitadores ---
 * @returns {Object} pares clave-valor
 */
function parseFrontmatterBloque(bloque) {
  const datos = {};
  const lineas = bloque.split(/\r?\n/);

  for (const linea of lineas) {
    const trimmed = linea.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

    const idxDosPuntos = trimmed.indexOf(':');
    if (idxDosPuntos === -1) continue;

    const clave = trimmed.slice(0, idxDosPuntos).trim();
    let valor = trimmed.slice(idxDosPuntos + 1).trim();

    // Quitar comillas circundantes simples o dobles
    if ((valor.startsWith('"') && valor.endsWith('"')) || (valor.startsWith("'") && valor.endsWith("'"))) {
      valor = valor.slice(1, -1);
    }

    datos[clave] = valor;
  }

  return datos;
}

/**
 * Parsea el frontmatter de un archivo de nota.
 * @param {string} contenido - Contenido completo del archivo .md
 * @returns {FrontmatterParseResult}
 */
export function parseFrontmatter(contenido) {
  const lineas = contenido.split(/\r?\n/);
  const hallazgos = [];

  if (lineas.length === 0 || lineas[0].trim() !== YAML_FRONTMATTER_START) {
    return {
      datos: {},
      cuerpo: contenido,
      tieneFrontmatter: false,
      hallazgos: [{ tipo: 'error', mensaje: 'Falta bloque de frontmatter (---)' }],
    };
  }

  // Buscar el cierre ---
  let finIdx = -1;
  for (let i = 1; i < lineas.length; i++) {
    if (lineas[i].trim() === YAML_FRONTMATTER_START) {
      finIdx = i;
      break;
    }
  }

  if (finIdx === -1) {
    return {
      datos: {},
      cuerpo: contenido,
      tieneFrontmatter: false,
      hallazgos: [{ tipo: 'error', mensaje: 'Bloque de frontmatter sin cierre (falta segundo ---)' }],
    };
  }

  const bloque = lineas.slice(1, finIdx).join('\n');
  const cuerpo = lineas.slice(finIdx + 1).join('\n');
  const datos = parseFrontmatterBloque(bloque);

  return { datos, cuerpo, tieneFrontmatter: true, hallazgos };
}

/**
 * Valida los campos del frontmatter contra el schema de memoria.
 * Campos requeridos: id, updated_at, titulo, resumen (estrictos).
 * Campos extra permitidos (warning).
 * @param {Object} datos - Datos parseados del frontmatter
 * @param {string} rutaArchivo - Ruta del archivo (para mensajes)
 * @returns {Array<{tipo:'error'|'warning', mensaje:string}>}
 */
export function validarFrontmatter(datos, rutaArchivo = '') {
  const hallazgos = [];
  const prefijo = rutaArchivo ? `${rutaArchivo}: ` : '';

  // Campos requeridos obligatorios
  const requeridos = ['id', 'updated_at', 'titulo', 'resumen'];
  for (const campo of requeridos) {
    if (!(campo in datos) || String(datos[campo]).trim().length === 0) {
      hallazgos.push({ tipo: 'error', mensaje: `${prefijo}Campo requerido faltante o vacío: ${campo}` });
    }
  }

  // Validar id: UUID v4 estricto
  if (datos.id && !esUuidV4(String(datos.id))) {
    hallazgos.push({ tipo: 'error', mensaje: `${prefijo}id debe ser UUID v4: ${datos.id}` });
  }

  // Validar tipo (si está presente)
  if (datos.tipo && !VALID_TIPOS.includes(String(datos.tipo))) {
    hallazgos.push({
      tipo: 'error',
      mensaje: `${prefijo}tipo inválido '${datos.tipo}'. Valores: ${VALID_TIPOS.join(', ')}`,
    });
  }

  // Validar estado (si está presente)
  if (datos.estado && !VALID_ESTADOS.includes(String(datos.estado))) {
    hallazgos.push({
      tipo: 'error',
      mensaje: `${prefijo}estado inválido '${datos.estado}'. Valores: ${VALID_ESTADOS.join(', ')}`,
    });
  }

  // Validar updated_at: formato ISO date-time básico
  if (datos.updated_at) {
    const isoRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
    if (!isoRegex.test(String(datos.updated_at))) {
      hallazgos.push({ tipo: 'error', mensaje: `${prefijo}updated_at debe ser ISO 8601: ${datos.updated_at}` });
    }
  }

  // Campos extra permitidos (warning, no error)
  const conocidos = new Set([
    'id', 'tipo', 'estado', 'titulo', 'resumen', 'vault', 'updated_at', 'created_at', 'autor', 'etiquetas',
  ]);
  for (const clave of Object.keys(datos)) {
    if (!conocidos.has(clave)) {
      hallazgos.push({ tipo: 'warning', mensaje: `${prefijo}Campo extra no conocido: ${clave}` });
    }
  }

  return hallazgos;
}

/**
 * Valida la concordancia entre frontmatter y una entrada del INDEX.
 * @param {Object} fm - Datos del frontmatter
 * @param {Object} indexEntrada - Entrada del INDEX {id, tipo, estado, ruta, titulo}
 * @returns {Array<{tipo:'error'|'warning', mensaje:string}>}
 */
export function validarConcordancia(fm, indexEntrada) {
  const hallazgos = [];

  if (fm.id && indexEntrada.id !== fm.id) {
    hallazgos.push({
      tipo: 'error',
      mensaje: `id no coincide INDEX (${indexEntrada.id}) vs frontmatter (${fm.id})`,
    });
  }
  if (fm.tipo && indexEntrada.tipo !== fm.tipo) {
    hallazgos.push({
      tipo: 'warning',
      mensaje: `tipo no coincide INDEX (${indexEntrada.tipo}) vs frontmatter (${fm.tipo})`,
    });
  }
  if (fm.estado && indexEntrada.estado !== fm.estado) {
    hallazgos.push({
      tipo: 'warning',
      mensaje: `estado no coincide INDEX (${indexEntrada.estado}) vs frontmatter (${fm.estado})`,
    });
  }
  if (fm.titulo && indexEntrada.titulo !== fm.titulo) {
    hallazgos.push({
      tipo: 'warning',
      mensaje: `titulo no coincide INDEX (${indexEntrada.titulo}) vs frontmatter (${fm.titulo})`,
    });
  }

  return hallazgos;
}

/**
 * Genera el bloque de frontmatter YAML a partir de datos.
 * @param {Object} datos
 * @returns {string}
 */
export function generarFrontmatter(datos) {
  const lineas = ['---'];
  const orden = ['id', 'tipo', 'estado', 'titulo', 'resumen', 'vault', 'updated_at', 'created_at', 'autor', 'etiquetas'];
  const vistos = new Set();

  for (const clave of orden) {
    if (clave in datos) {
      lineas.push(`${clave}: ${valorYaml(datos[clave])}`);
      vistos.add(clave);
    }
  }

  for (const clave of Object.keys(datos)) {
    if (!vistos.has(clave)) {
      lineas.push(`${clave}: ${valorYaml(datos[clave])}`);
    }
  }

  lineas.push('---');
  return lineas.join('\n');
}

/**
 * Formatea un valor para YAML simple.
 * @param {any} valor
 * @returns {string}
 */
function valorYaml(valor) {
  if (valor === null || valor === undefined) return '';
  if (Array.isArray(valor)) {
    if (valor.length === 0) return '[]';
    return `[${valor.map((v) => `"${String(v)}"`).join(', ')}]`;
  }
  const s = String(valor);
  if (/[:\-#{}[\],&*!|>'"%@`]/.test(s) || s.includes('\n')) {
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  return s;
}

/**
 * Extrae el id de un frontmatter parseado (o null si no existe).
 * @param {Object} datos
 * @returns {string|null}
 */
export function extraerId(datos) {
  return datos.id || null;
}
