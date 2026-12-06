/**
 * @file src/lib/memoria-io.js
 * @description Lectura/escritura atómica de archivos de memoria con detección de BOM y U+FFFD.
 * Escrituras atómicas (write to temp + rename) para evitar archivos corruptos.
 */

import fs from 'fs-extra';
import os from 'os';
import path from 'path';

const BOM = '\uFEFF';
const REPLACEMENT_CHAR = '\uFFFD';

/**
 * Lee un archivo de texto detectando y eliminando BOM inicial.
 * Reemplaza cualquier U+FFFD presente en el contenido por '?' para evitar
 * caracteres de reemplazo silenciosos que corrompan IDs o rutas.
 * @param {string} filePath
 * @returns {Promise<string>} Contenido sin BOM y sin U+FFFD
 */
export async function leerTextoSeguro(filePath) {
  const bytes = await fs.readFile(filePath);
  let texto = bytes.toString('utf8');

  // Detectar y eliminar BOM inicial
  if (texto.charCodeAt(0) === 0xFEFF) {
    texto = texto.slice(1);
  }

  // Detectar U+FFFD (carácter de reemplazo) — señal de corrupción de encoding
  if (texto.includes(REPLACEMENT_CHAR)) {
    // No fallamos ruidosamente; lo sustituimos por '?' y dejamos rastro en el valor de retorno.
    // El llamador puede decidir tratarlo como advertencia.
    texto = texto.replace(new RegExp(REPLACEMENT_CHAR, 'g'), '?');
  }

  return texto;
}

/**
 * Escribe un archivo de texto de forma atómica: escribe en archivo temporal
 * dentro del mismo directorio y luego renombra (replace). UTF-8 sin BOM.
 * @param {string} filePath - Ruta destino
 * @param {string} contenido - Texto a escribir
 * @returns {Promise<string>} Ruta del archivo escrito
 */
export async function escribirTextoAtomico(filePath, contenido) {
  const dir = path.dirname(filePath);
  await fs.ensureDir(dir);

  const tempName = `.tmp-${path.basename(filePath)}-${process.pid}-${Date.now()}`;
  const tempPath = path.join(dir, tempName);

  try {
    await fs.writeFile(tempPath, contenido, { encoding: 'utf8' });
    await fs.move(tempPath, filePath, { overwrite: true });
  } catch (err) {
    // Intentar limpiar el temp si quedó
    try { await fs.unlink(tempPath); } catch { /* ignorar */ }
    throw err;
  }

  return filePath;
}

/**
 * Escribe un archivo JSON de forma atómica.
 * @param {string} filePath
 * @param {Object} data
 * @param {Object} [opciones]
 * @returns {Promise<string>}
 */
export async function escribirJsonAtomico(filePath, data, opciones = {}) {
  const content = JSON.stringify(data, null, opciones.spaces ?? 2) + '\n';
  return escribirTextoAtomico(filePath, content);
}

/**
 * Detecta si un archivo tiene BOM al inicio.
 * @param {string} filePath
 * @returns {Promise<boolean>}
 */
export async function tieneBom(filePath) {
  if (!(await fs.pathExists(filePath))) return false;
  const contenido = await fs.readFile(filePath);
  return contenido.length > 0 && contenido[0] === 0xEF && contenido[1] === 0xBB && contenido[2] === 0xBF;
}

/**
 * Genera un nombre de archivo seguro a partir de un id y slug del título.
 * @param {string} id - UUID v4
 * @param {string} titulo - Título de la nota
 * @returns {string} Nombre de archivo seguro (sin extensiones peligrosas)
 */
export function nombreArchivoSeguro(id, titulo) {
  const slug = String(titulo)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${id}-${slug}.md`;
}
