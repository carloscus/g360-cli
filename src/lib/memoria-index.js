/**
 * @file src/lib/memoria-index.js
 * @description Parseo y validación del archivo INDEX.md del vault de memoria compartida.
 *
 * El INDEX es un derivado de las notas: se regenera desde ellas, nunca se edita a mano.
 * Formato de cada línea (sección Notas):
 *   <id>|<tipo>|<estado>|<ruta_posix_relativa>|<titulo>
 *
 * Separador: `|` (pipe), inequívoco porque ningún campo lo contiene.
 * Rutas: POSIX relativas al vault (separador `/`), nunca absolutas.
 * Parsing: por prefijo de clave (id, tipo, estado, ruta, titulo).
 * Solo líneas dentro de la sección `## Notas` (o similar) se consideran entradas.
 */

import fs from 'fs-extra';
import path from 'path';

const PIPE = '|';
const COMMENT_PREFIX = '#';

/**
 * Resultado del parseo del INDEX.
 * @typedef {Object} IndexParseResult
 * @property {Array<{id:string, tipo:string, estado:string, ruta:string, titulo:string, linea:number}>} entradas
 * @property {Array<{linea:number, mensaje:string}>} advertencias
 */

/**
 * Valida que un id sea UUID v4.
 * @param {string} id
 * @returns {boolean}
 */
export function esUuidV4(id) {
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/.test(id);
}

/**
 * Valida que una ruta sea relativa POSIX (no absoluta, sin .., sin backslash, sin URL).
 * @param {string} ruta
 * @returns {boolean}
 */
function esRutaPosixRelativaValida(ruta) {
  if (typeof ruta !== 'string' || ruta.length === 0) return false;
  // Rechazar absolutas (empiezan con / o letra de unidad Windows)
  if (ruta.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(ruta)) return false;
  // Rechazar backslashes (estilo Windows)
  if (ruta.includes('\\')) return false;
  // Rechazar segmentos '..' (path traversal)
  const segmentos = ruta.split('/');
  if (segmentos.includes('..')) return false;
  // Rechazar segmentos '.' vacíos sueltos (salvo ruta entera '.')
  if (segmentos.includes('.') && segmentos.length > 1) return false;
  // Rechazar URLs
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(ruta)) return false;
  return true;
}

/**
 * Parsea una sola línea del INDEX y devuelve la entrada o null si es inválida.
 * @param {string} linea - Línea cruda del archivo
 * @param {number} numeroLinea - Número de línea (1-based)
 * @returns {Object|null} { id, tipo, estado, ruta, titulo, linea } o null
 */
function parseLineaIndex(linea, numeroLinea) {
  const cruda = linea.replace(/\r$/, '');
  // Líneas vacías o comentarios no son entradas
  if (cruda.trim().length === 0 || cruda.trim().startsWith(COMMENT_PREFIX)) return null;

  const partes = cruda.split(PIPE);
  // Debe tener exactamente 5 campos: id|tipo|estado|ruta|titulo
  if (partes.length !== 5) return null;

  const [id, tipo, estado, ruta, titulo] = partes.map((p) => p.trim());

  if (!esUuidV4(id)) return null;
  if (!['bug', 'decision', 'postmortem', 'seguridad', 'nota'].includes(tipo)) return null;
  if (!['abierto', 'resuelto', 'riesgo-identificado', 'desplegado-pendiente-de-push', 'pendiente-de-push'].includes(estado)) return null;
  if (!esRutaPosixRelativaValida(ruta)) return null;
  if (titulo.length === 0) return null;

  return { id, tipo, estado, ruta, titulo, linea: numeroLinea };
}

/**
 * Detecta si una línea es el encabezado de la sección Notas del INDEX.
 * Acepta variantes: "## Notas", "# Notas", "### Notas", etc.
 * @param {string} linea
 * @returns {boolean}
 */
function esEncabezadoSeccionNotas(linea) {
  return /^#{1,6}\s*Notas\s*$/i.test(linea.trim());
}

/**
 * Parsea el contenido de un INDEX.md y devuelve las entradas válidas.
 * Solo se consideran líneas dentro de la sección de Notas.
 * @param {string} contenido - Contenido completo del INDEX.md
 * @returns {IndexParseResult}
 */
export function parseIndex(contenido) {
  const lineas = contenido.split(/\r?\n/);
  const entradas = [];
  const advertencias = [];
  let enSeccionNotas = false;

  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i];
    const numeroLinea = i + 1;

    if (esEncabezadoSeccionNotas(linea)) {
      enSeccionNotas = true;
      continue;
    }

    // Si entramos en otro encabezado de nivel igual o superior, salimos de la sección Notas
    if (enSeccionNotas && /^#{1,6}\s/.test(linea.trim()) && !esEncabezadoSeccionNotas(linea)) {
      enSeccionNotas = false;
      continue;
    }

    if (!enSeccionNotas) continue;

    const entrada = parseLineaIndex(linea, numeroLinea);
    if (entrada) {
      entradas.push(entrada);
    } else if (linea.trim().length > 0 && !linea.trim().startsWith(COMMENT_PREFIX)) {
      advertencias.push({
        linea: numeroLinea,
        mensaje: `Línea ${numeroLinea}: no cumple el formato INDEX (id|tipo|estado|ruta|titulo)`,
      });
    }
  }

  return { entradas, advertencias };
}

/**
 * Lee y parsea un archivo INDEX.md desde disco.
 * @param {string} indexPath - Ruta al archivo INDEX.md
 * @returns {Promise<IndexParseResult>}
 */
export async function leerIndex(indexPath) {
  if (!(await fs.pathExists(indexPath))) {
    return { entradas: [], advertencias: [] };
  }
  const contenido = await fs.readFile(indexPath, 'utf8');
  return parseIndex(contenido);
}

/**
 * Serializa una entrada de INDEX a su línea de texto.
 * @param {{id:string, tipo:string, estado:string, ruta:string, titulo:string}} entrada
 * @returns {string}
 */
export function serializarEntradaIndex(entrada) {
  return `${entrada.id}|${entrada.tipo}|${entrada.estado}|${entrada.ruta}|${entrada.titulo}`;
}

/**
 * Genera el contenido completo del INDEX.md a partir de las entradas.
 * @param {Array<{id:string, tipo:string, estado:string, ruta:string, titulo:string}>} entradas
 * @returns {string}
 */
export function generarContenidoIndex(entradas) {
  const lineas = [
    '# Índice de memoria compartida (G360)',
    '',
    'Este archivo es **derivado**: se regenera automáticamente desde las notas del vault.',
    'No editar a mano. Usá `g360 memory sync` para reconstruirlo.',
    '',
    '## Notas',
    '',
  ];

  for (const e of entradas) {
    lineas.push(serializarEntradaIndex(e));
  }

  lineas.push('');
  return lineas.join('\n');
}

/**
 * Valida una entrada de INDEX completa (campos requeridos y formatos).
 * Devuelve array de mensajes de error (vacío si es válida).
 * @param {Object} entrada
 * @returns {string[]}
 */
export function validarEntradaIndex(entrada) {
  const errores = [];
  if (!esUuidV4(entrada.id)) errores.push(`id inválido (UUID v4 requerido): ${entrada.id}`);
  if (!['bug', 'decision', 'postmortem', 'seguridad', 'nota'].includes(entrada.tipo)) {
    errores.push(`tipo inválido: ${entrada.tipo}`);
  }
  if (!['abierto', 'resuelto', 'riesgo-identificado', 'desplegado-pendiente-de-push', 'pendiente-de-push'].includes(entrada.estado)) {
    errores.push(`estado inválido: ${entrada.estado}`);
  }
  if (!esRutaPosixRelativaValida(entrada.ruta)) {
    errores.push(`ruta inválida (debe ser POSIX relativa): ${entrada.ruta}`);
  }
  if (typeof entrada.titulo !== 'string' || entrada.titulo.length === 0) {
    errores.push('titulo requerido');
  }
  return errores;
}

/**
 * Comprueba si una ruta queda contenida dentro de una raíz dada (previene path traversal).
 * Usa path.resolve + verificación de prefijo con separador.
 * @param {string} baseDir - Directorio base absoluto
 * @param {string} targetPath - Ruta objetivo (puede ser relativa o absoluta)
 * @returns {boolean} true si está contenida
 */
function estaContenidoEn(baseDir, targetPath) {
  const baseAbs = path.resolve(baseDir);
  const targetAbs = path.resolve(baseDir, targetPath);
  return targetAbs === baseAbs || targetAbs.startsWith(baseAbs + path.sep) || targetAbs.startsWith(baseAbs + '/');
}

/**
 * Valida que una ruta de nota sea segura dentro del vault (no absoluta, sin .., sin backslash).
 * Lanza Error si no es segura.
 * @param {string} vaultDir - Ruta absoluta del vault
 * @param {string} rutaNota - Ruta de la nota (relativa al vault)
 * @returns {string} Ruta absoluta resuelta y validada
 */
export function resolverRutaNotaSegura(vaultDir, rutaNota) {
  if (typeof rutaNota !== 'string' || rutaNota.length === 0) {
    throw new Error('ruta de nota vacía');
  }
  // Rechazar absolutas
  if (rutaNota.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(rutaNota)) {
    throw new Error(`ruta absoluta no permitida: ${rutaNota}`);
  }
  // Rechazar backslashes
  if (rutaNota.includes('\\')) {
    throw new Error(`barra invertida no permitida en ruta: ${rutaNota}`);
  }
  // Rechazar segmentos '..'
  const segmentos = rutaNota.split('/');
  if (segmentos.includes('..')) {
    throw new Error(`segmento '..' no permitido (path traversal): ${rutaNota}`);
  }
  // Rechazar URLs
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rutaNota)) {
    throw new Error(`URL no permitida como ruta: ${rutaNota}`);
  }

  const absoluta = path.resolve(vaultDir, rutaNota);
  if (!estaContenidoEn(vaultDir, rutaNota)) {
    throw new Error(`ruta fuera del vault: ${rutaNota}`);
  }
  return absoluta;
}
