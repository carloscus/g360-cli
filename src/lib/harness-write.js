/**
 * @file src/lib/harness-write.js
 * @description Escritura atómica y con backup de archivos del harness.
 *
 * - writeFileAtomic(dest, content): escribe <dest>.tmp-<pid>-<rand> (UTF-8)
 *   luego fs.move(tmp, dest, { overwrite: true }). Limpia tmp en finally.
 * - writeFileWithBackup(destAbs, content, { baseDir, ts, dryRun }): copia el
 *   existente a <baseDir>/.agents/.backup/<ts>/<relpath> (POSIX, copia, NO
 *   .bak), luego writeFileAtomic. Devuelve { backupPath, wrote }.
 *   Ante EACCES/EBUSY → FILE_LOCKED WARN y sigue (no sobrescribe ese archivo).
 *   .manifest.json siempre vía writeFileAtomic.
 *
 * Ninguna función lee process.env.HOME / USERPROFILE. baseDir es inyectable.
 */

import fs from 'fs-extra';
import path from 'path';
import crypto from 'crypto';

/**
 * Ruta de un archivo temporal único junto al destino (misma unidad/disco en
 * Windows para que fs.move sea atomic/rename).
 * @param {string} dest
 * @returns {string}
 */
function tmpPathFor(dest) {
  const rand = crypto.randomBytes(8).toString('hex');
  return `${dest}.tmp-${process.pid}-${rand}`;
}

/**
 * Escribe content en dest de forma atómica (UTF-8).
 *
 * @param {string} dest - Ruta destino absoluta.
 * @param {string} content - Contenido UTF-8.
 * @returns {Promise<void>}
 */
export async function writeFileAtomic(dest, content) {
  const tmp = tmpPathFor(dest);
  try {
    await fs.ensureDir(path.dirname(dest));
    await fs.writeFile(tmp, content, { encoding: 'utf8' });
    await fs.move(tmp, dest, { overwrite: true });
  } finally {
    // Limpia tmp si aún existe (falló antes del move o move falló).
    try {
      if (await fs.pathExists(tmp)) await fs.remove(tmp);
    } catch {
      // Ignorar: tmp ya fue movido o no existe.
    }
  }
}

/**
 * Calcula la ruta relativa POSIX de dest respecto de baseDir/.agents.
 *
 * @param {string} destAbs - Ruta absoluta del archivo.
 * @param {string} baseDir - Directorio base (home).
 * @returns {string} Ruta relativa POSIX (ej. 'HANDOFF.md', 'AGENTS.md').
 */
function relPathFromBase(destAbs, baseDir) {
  const rel = path.relative(baseDir, destAbs).replace(/\\/g, '/');
  if (rel.startsWith('.agents/')) {
    return rel.slice('.agents/'.length);
  }
  return rel;
}

/**
 * Escribe content en dest con backup previo del existente.
 *
 * Flujo:
 *   1. Si dest existe, lo copia a <baseDir>/.agents/.backup/<ts>/<relpath>.
 *   2. Escribe dest vía writeFileAtomic.
 *   3. Devuelve { backupPath, wrote }.
 *
 * Contrato de backupPath:
 *   - Si se creó un backup (existía dest y la copia tuvo éxito), backupPath
 *     devuelve siempre la ruta real donde quedó el backup, incluso si la
 *     escritura atómica de dest falló después (EACCES/EBUSY). Así el llamador
 *     sabe que existe una copia de seguridad en disco aunque el archivo de
 *     destino no se sobrescribió.
 *   - Si no existió dest, o dryRun, o falló la copia del backup → null.
 *
 * Ante EACCES/EBUSY al leer el existente o al escribir: emite WARN
 * FILE_LOCKED, no sobrescribe ese archivo, wrote=false.
 *
 * @param {string} destAbs - Ruta absoluta del destino.
 * @param {string} content - Contenido UTF-8.
 * @param {Object} opts
 * @param {string} opts.baseDir - Directorio base (home, inyectable).
 * @param {string} [opts.ts] - Marca temporal para el backup (default: ahora).
 * @param {boolean} [opts.dryRun=false] - Solo informa, no escribe.
 * @returns {Promise<{backupPath: string|null, wrote: boolean, locked?: boolean}>}
 */
export async function writeFileWithBackup(destAbs, content, { baseDir, ts, dryRun = false }) {
  const rel = relPathFromBase(destAbs, baseDir);
  const backupRoot = path.join(baseDir, '.agents', '.backup');
  const timestamp = ts || new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
  const backupPath = path.join(backupRoot, timestamp, rel);

  let locked = false;

  // 1) Backup del existente (copia, NO .bak).
  let exists = false;
  try {
    exists = await fs.pathExists(destAbs);
  } catch {
    exists = false;
  }

  if (exists && !dryRun) {
    try {
      await fs.ensureDir(path.dirname(backupPath));
      await fs.copy(destAbs, backupPath, { overwrite: true });
    } catch (err) {
      if (err.code === 'EACCES' || err.code === 'EBUSY') {
        locked = true;
        // FILE_LOCKED WARN: se reporta al llamador vía el valor devuelto.
        return { backupPath: null, wrote: false, locked: true };
      }
      throw err;
    }
  }

  // 2) Escribir vía writeFileAtomic.
  if (!dryRun) {
    try {
      await writeFileAtomic(destAbs, content);
    } catch (err) {
      if (err.code === 'EACCES' || err.code === 'EBUSY') {
        locked = true;
        // backupPath es la ruta real donde quedó el backup (si se creó), incluso
        // si la escritura atómica de dest falló. El llamador necesita saber que
        // existe una copia de seguridad en disco.
        return { backupPath: exists ? backupPath : null, wrote: false, locked: true };
      }
      throw err;
    }
  }

  return {
    backupPath: exists && !dryRun ? backupPath : null,
    wrote: dryRun ? false : !locked,
    locked,
  };
}
