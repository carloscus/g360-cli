/**
 * @file src/commands/memory.js
 * @description Comando `g360 memory`: gestión del vault de memoria compartida como producto.
 *
 * Subcomandos:
 *   init      - Inicializa la estructura de un vault de memoria (notas/ + INDEX.md)
 *   new       - Crea una nueva nota con frontmatter válido y la registra en INDEX
 *   validate  - Valida todas las notas del vault (frontmatter + concordancia INDEX)
 *   export    - Exporta las notas del vault a un archivo JSON
 *   import    - Importa notas desde un archivo JSON al vault (con --dry-run)
 *   sync      - Regenera INDEX.md a partir de las notas existentes (con --dry-run)
 *
 * La ruta del vault se resuelve con la variable de entorno G360_MEMORIA_VAULT.
 * Si no está definida, se usa <cwd>/.memoria como vault por defecto.
 */

import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';
import crypto from 'crypto';

import {
  parseIndex,
  leerIndex,
  generarContenidoIndex,
  serializarEntradaIndex,
  validarEntradaIndex,
  resolverRutaNotaSegura,
} from '../lib/memoria-index.js';
import {
  parseFrontmatter,
  validarFrontmatter,
  validarConcordancia,
  generarFrontmatter,
  extraerId,
} from '../lib/memoria-frontmatter.js';
import {
  leerTextoSeguro,
  escribirTextoAtomico,
  nombreArchivoSeguro,
} from '../lib/memoria-io.js';

const VALID_TIPOS = ['bug', 'decision', 'postmortem', 'seguridad', 'nota'];
const VALID_ESTADOS = [
  'abierto',
  'resuelto',
  'riesgo-identificado',
  'desplegado-pendiente-de-push',
  'pendiente-de-push',
];

/**
 * Resuelve la ruta absoluta del vault de memoria.
 * Prioridad: argumento explícito > G360_MEMORIA_VAULT > <cwd>/.memoria
 * @param {string|null} vaultArg
 * @returns {string} Ruta absoluta del vault
 */
export function resolverVault(vaultArg) {
  if (vaultArg) return path.resolve(vaultArg);
  if (process.env.G360_MEMORIA_VAULT) return path.resolve(process.env.G360_MEMORIA_VAULT);
  return path.resolve(process.cwd(), '.memoria');
}

/**
 * Genera un UUID v4 determinístico a partir de un título (sin dependencia de red).
 * @param {string} titulo
 * @returns {string} UUID v4
 */
function generarId(titulo) {
  const bytes = crypto.createHash('sha256').update(String(titulo)).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // versión 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variante RFC 4122
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Timestamp ISO 8601 actual.
 * @returns {string}
 */
function ahoraIso() {
  return new Date().toISOString();
}

/**
 * Ruta del directorio de notas dentro del vault.
 * @param {string} vaultDir
 * @returns {string}
 */
function dirNotas(vaultDir) {
  return path.join(vaultDir, 'notas');
}

/**
 * Ruta del INDEX.md dentro del vault.
 * @param {string} vaultDir
 * @returns {string}
 */
function pathIndex(vaultDir) {
  return path.join(vaultDir, 'INDEX.md');
}

/**
 * Lee el INDEX existente y devuelve un mapa id -> entrada y la lista de entradas.
 * @param {string} vaultDir
 * @returns {Promise<{entradas: Array, porId: Map}>}
 */
async function leerIndice(vaultDir) {
  const { entradas } = await leerIndex(pathIndex(vaultDir));
  const porId = new Map();
  for (const e of entradas) porId.set(e.id, e);
  return { entradas, porId };
}

/**
 * Subcomando: init
 * Crea la estructura del vault si no existe.
 * @param {Object} args
 * @param {string} args.vault
 * @param {boolean} args.dryRun
 * @param {boolean} args.force
 */
export async function cmdInit({ vault, dryRun = false, force = false }) {
  const vaultDir = resolverVault(vault);
  const notasDir = dirNotas(vaultDir);
  const indexPath = pathIndex(vaultDir);

  const existe = await fs.pathExists(vaultDir);
  if (existe && !force) {
    console.log(chalk.yellow(`⚠ Vault ya existe: ${vaultDir}`));
    return { vault: vaultDir, status: 'exists' };
  }

  if (dryRun) {
    console.log(chalk.gray(`  [dry-run] crearía vault en ${vaultDir}`));
    console.log(chalk.gray(`  [dry-run]   ${path.relative(process.cwd(), notasDir)}/`));
    console.log(chalk.gray(`  [dry-run]   ${path.relative(process.cwd(), indexPath)}`));
    return { vault: vaultDir, status: 'dry-run' };
  }

  await fs.ensureDir(notasDir);
  const indexContenido = generarContenidoIndex([]);
  await escribirTextoAtomico(indexPath, indexContenido);

  console.log(chalk.green(`✓ Vault inicializado en ${vaultDir}`));
  console.log(chalk.gray(`  ${path.relative(process.cwd(), notasDir)}/`));
  console.log(chalk.gray(`  ${path.relative(process.cwd(), indexPath)}`));
  return { vault: vaultDir, status: 'init' };
}

/**
 * Subcomando: new
 * Crea una nueva nota con frontmatter y la registra en el INDEX.
 * @param {Object} args
 * @param {string} args.titulo
 * @param {string} args.vault
 * @param {string} args.tipo
 * @param {string} args.estado
 * @param {string} args.resumen
 * @param {string} args.autor
 * @param {boolean} args.dryRun
 */
export async function cmdNew({
  titulo,
  vault,
  tipo = 'nota',
  estado = 'abierto',
  resumen = '',
  autor = 'agente',
  dryRun = false,
}) {
  if (!titulo || String(titulo).trim().length === 0) {
    console.error(chalk.red('❌ Título requerido: g360 memory new <titulo>'));
    return { status: 'error', error: 'titulo requerido' };
  }

  if (!VALID_TIPOS.includes(tipo)) {
    console.error(chalk.red(`❌ Tipo inválido '${tipo}'. Valores: ${VALID_TIPOS.join(', ')}`));
    return { status: 'error', error: 'tipo invalido' };
  }
  if (!VALID_ESTADOS.includes(estado)) {
    console.error(chalk.red(`❌ Estado inválido '${estado}'. Valores: ${VALID_ESTADOS.join(', ')}`));
    return { status: 'error', error: 'estado invalido' };
  }

  const vaultDir = resolverVault(vault);
  const notasDir = dirNotas(vaultDir);
  const id = generarId(titulo);
  const ahora = ahoraIso();
  const rutaRelativa = `notas/${nombreArchivoSeguro(id, titulo)}`;
  const rutaAbsoluta = path.join(vaultDir, rutaRelativa);

  const datos = {
    id,
    tipo,
    estado,
    titulo: String(titulo).trim(),
    resumen: String(resumen).trim() || `Nota: ${String(titulo).trim()}`,
    vault: vaultDir,
    updated_at: ahora,
    created_at: ahora,
    autor: String(autor).trim() || 'agente',
    etiquetas: [],
  };

  const frontmatter = generarFrontmatter(datos);
  const cuerpo = `\n# ${datos.titulo}\n\n${datos.resumen}\n`;
  const contenido = `${frontmatter}\n${cuerpo}\n`;

  if (dryRun) {
    console.log(chalk.gray(`  [dry-run] crearía nota: ${rutaRelativa}`));
    console.log(chalk.gray(`  [dry-run]   id=${id} tipo=${tipo} estado=${estado}`));
    console.log(chalk.gray(`  [dry-run]   se agregaría a INDEX.md: ${serializarEntradaIndex({ id, tipo, estado, ruta: rutaRelativa, titulo: datos.titulo })}`));
    return { vault: vaultDir, status: 'dry-run', nota: { id, ruta: rutaRelativa, titulo: datos.titulo } };
  }

  await fs.ensureDir(notasDir);
  await escribirTextoAtomico(rutaAbsoluta, contenido);

  // Actualizar INDEX
  const { entradas, porId } = await leerIndice(vaultDir);
  if (porId.has(id)) {
    console.log(chalk.yellow(`⚠ Nota con id ${id} ya existe en INDEX`));
    return { vault: vaultDir, status: 'exists', nota: { id, ruta: rutaRelativa, titulo: datos.titulo } };
  }
  entradas.push({ id, tipo, estado, ruta: rutaRelativa, titulo: datos.titulo });
  await escribirTextoAtomico(pathIndex(vaultDir), generarContenidoIndex(entradas));

  console.log(chalk.green(`✓ Nota creada: ${rutaRelativa}`));
  console.log(chalk.gray(`  id=${id} tipo=${tipo} estado=${estado}`));
  return { vault: vaultDir, status: 'new', nota: { id, ruta: rutaRelativa, titulo: datos.titulo } };
}

/**
 * Subcomando: validate
 * Valida todas las notas del vault (frontmatter + concordancia con INDEX).
 * @param {Object} args
 * @param {string} args.vault
 */
export async function cmdValidate({ vault }) {
  const vaultDir = resolverVault(vault);
  const notasDir = dirNotas(vaultDir);

  if (!(await fs.pathExists(vaultDir))) {
    console.error(chalk.red(`❌ Vault no encontrado: ${vaultDir}`));
    return { status: 'error', error: 'vault no encontrado' };
  }

  const { entradas, porId } = await leerIndice(vaultDir);
  let totalErrores = 0;
  let totalNotas = 0;

  console.log(chalk.bold.cyan(`\n🔍 Validando vault de memoria: ${vaultDir}\n`));

  if (entradas.length === 0) {
    console.log(chalk.yellow('⚠ No hay entradas en INDEX.md'));
    console.log(chalk.gray('  Usá `g360 memory new <titulo>` para agregar notas.'));
    return { vault: vaultDir, status: 'empty', errores: 0, notas: 0 };
  }

  for (const entrada of entradas) {
    totalNotas++;
    const rutaAbsoluta = resolverRutaNotaSegura(vaultDir, entrada.ruta);
    let contenido;
    try {
      contenido = await leerTextoSeguro(rutaAbsoluta);
    } catch (err) {
      totalErrores++;
      console.log(chalk.red(`  ✗ ${entrada.ruta}: no se puede leer (${err.message})`));
      continue;
    }

    const parseo = parseFrontmatter(contenido);
    const hallazgos = [];

    if (!parseo.tieneFrontmatter) {
      totalErrores++;
      hallazgos.push({ tipo: 'error', mensaje: 'Falta bloque de frontmatter (---)' });
    } else {
      hallazgos.push(...validarFrontmatter(parseo.datos, entrada.ruta));
      hallazgos.push(...validarConcordancia(parseo.datos, entrada));
    }

    const errores = hallazgos.filter((h) => h.tipo === 'error');
    const advertencias = hallazgos.filter((h) => h.tipo === 'warning');

    if (errores.length > 0 || advertencias.length > 0) {
      totalErrores += errores.length;
      const icon = errores.length > 0 ? chalk.red('✗') : chalk.yellow('!');
      console.log(`  ${icon} ${entrada.ruta}`);
      for (const h of hallazgos) {
        const hi = h.tipo === 'error' ? chalk.red('   -') : chalk.yellow('   ~');
        console.log(`${hi} ${h.mensaje}`);
      }
    } else {
      console.log(chalk.green(`  ✓ ${entrada.ruta}`));
    }
  }

  console.log(
    chalk.gray(`\n  Notas validadas: ${totalNotas}  ·  Errores: ${totalErrores}\n`),
  );

  if (totalErrores === 0) {
    console.log(chalk.green('✅ Todas las notas son válidas.\n'));
    return { vault: vaultDir, status: 'ok', errores: 0, notas: totalNotas };
  }
  console.log(chalk.red(`❌ Se encontraron ${totalErrores} error(es).\n`));
  return { vault: vaultDir, status: 'fail', errores: totalErrores, notas: totalNotas };
}

/**
 * Subcomando: export
 * Exporta todas las notas del vault a un archivo JSON.
 * @param {Object} args
 * @param {string} args.vault
 * @param {string} args.out
 */
export async function cmdExport({ vault, out }) {
  const vaultDir = resolverVault(vault);
  const notasDir = dirNotas(vaultDir);

  if (!(await fs.pathExists(vaultDir))) {
    console.error(chalk.red(`❌ Vault no encontrado: ${vaultDir}`));
    return { status: 'error', error: 'vault no encontrado' };
  }

  const { entradas } = await leerIndice(vaultDir);
  const notas = [];

  for (const entrada of entradas) {
    const rutaAbsoluta = resolverRutaNotaSegura(vaultDir, entrada.ruta);
    let contenido;
    try {
      contenido = await leerTextoSeguro(rutaAbsoluta);
    } catch (err) {
      console.error(chalk.red(`❌ No se pudo leer ${entrada.ruta}: ${err.message}`));
      return { status: 'error', error: err.message };
    }
    const parseo = parseFrontmatter(contenido);
    notas.push({
      id: entrada.id,
      tipo: entrada.tipo,
      estado: entrada.estado,
      ruta: entrada.ruta,
      titulo: entrada.titulo,
      frontmatter: parseo.datos,
      cuerpo: parseo.cuerpo,
    });
  }

  const exportData = {
    vault: vaultDir,
    exportado_en: ahoraIso(),
    total: notas.length,
    notas,
  };

  const salida = out ? path.resolve(out) : path.join(process.cwd(), 'memoria-export.json');
  await escribirTextoAtomico(salida, JSON.stringify(exportData, null, 2) + '\n');

  console.log(chalk.green(`✓ Exportadas ${notas.length} notas a ${salida}`));
  return { vault: vaultDir, status: 'export', total: notas.length, salida };
}

/**
 * Subcomando: import
 * Importa notas desde un archivo JSON al vault.
 * @param {Object} args
 * @param {string} args.archivo
 * @param {string} args.vault
 * @param {boolean} args.dryRun
 * @param {boolean} args.force
 */
export async function cmdImport({ archivo, vault, dryRun = false, force = false }) {
  const archivoPath = path.resolve(archivo);
  if (!(await fs.pathExists(archivoPath))) {
    console.error(chalk.red(`❌ Archivo de importación no encontrado: ${archivoPath}`));
    return { status: 'error', error: 'archivo no encontrado' };
  }

  let data;
  try {
    data = JSON.parse(await fs.readFile(archivoPath, 'utf8'));
  } catch (err) {
    console.error(chalk.red(`❌ JSON inválido en ${archivoPath}: ${err.message}`));
    return { status: 'error', error: err.message };
  }

  const notas = data.notas || [];
  if (!Array.isArray(notas)) {
    console.error(chalk.red('❌ El archivo no contiene una lista de notas válida (campo "notas")'));
    return { status: 'error', error: 'formato invalido' };
  }

  const vaultDir = resolverVault(vault);
  const notasDir = dirNotas(vaultDir);
  const { entradas, porId } = await leerIndice(vaultDir);

  let importadas = 0;
  let omitidas = 0;

  for (const nota of notas) {
    const id = nota.id || generarId(nota.titulo || 'sin-titulo');
    const tipo = VALID_TIPOS.includes(nota.tipo) ? nota.tipo : 'nota';
    const estado = VALID_ESTADOS.includes(nota.estado) ? nota.estado : 'abierto';
    const titulo = String(nota.titulo || '').trim() || 'Nota importada';
    const resumen = String(nota.resumen || `Nota importada: ${titulo}`).trim();
    const rutaRelativa = `notas/${nombreArchivoSeguro(id, titulo)}`;
    const rutaAbsoluta = path.join(vaultDir, rutaRelativa);

    if (porId.has(id) && !force) {
      omitidas++;
      console.log(chalk.yellow(`  ~ omitida (id duplicado): ${rutaRelativa}`));
      continue;
    }

    const datos = {
      id,
      tipo,
      estado,
      titulo,
      resumen,
      vault: vaultDir,
      updated_at: nota.updated_at || ahoraIso(),
      created_at: nota.created_at || ahoraIso(),
      autor: nota.autor || 'importado',
      etiquetas: Array.isArray(nota.etiquetas) ? nota.etiquetas : [],
    };

    const frontmatter = generarFrontmatter(datos);
    const cuerpo = `\n# ${datos.titulo}\n\n${datos.resumen || datos.titulo}\n`;
    const contenido = `${frontmatter}\n${cuerpo}\n`;

    if (dryRun) {
      console.log(chalk.gray(`  [dry-run] importaría: ${rutaRelativa}`));
      importadas++;
      continue;
    }

    await fs.ensureDir(notasDir);
    await escribirTextoAtomico(rutaAbsoluta, contenido);

    if (!porId.has(id)) {
      entradas.push({ id, tipo, estado, ruta: rutaRelativa, titulo });
      porId.set(id, { id, tipo, estado, ruta: rutaRelativa, titulo });
    }
    importadas++;
  }

  if (!dryRun) {
    await escribirTextoAtomico(pathIndex(vaultDir), generarContenidoIndex(entradas));
  }

  console.log(
    chalk.green(
      `✓ Importadas ${importadas} nota(s)${omitidas > 0 ? `, omitidas ${omitidas}` : ''} en ${vaultDir}`,
    ),
  );
  return { vault: vaultDir, status: 'import', importadas, omitidas };
}

/**
 * Subcomando: sync
 * Regenera INDEX.md a partir de las notas existentes en el vault.
 * @param {Object} args
 * @param {string} args.vault
 * @param {boolean} args.dryRun
 */
export async function cmdSync({ vault, dryRun = false }) {
  const vaultDir = resolverVault(vault);
  const notasDir = dirNotas(vaultDir);

  if (!(await fs.pathExists(vaultDir))) {
    console.error(chalk.red(`❌ Vault no encontrado: ${vaultDir}`));
    return { status: 'error', error: 'vault no encontrado' };
  }

  // Escanear archivos .md en notas/ (excluir INDEX si estuviera dentro)
  let archivos;
  try {
    archivos = await fs.readdir(notasDir);
  } catch {
    archivos = [];
  }

  const notasMd = archivos.filter((f) => f.endsWith('.md')).sort();
  const entradas = [];

  for (const archivo of notasMd) {
    const rutaAbsoluta = path.join(notasDir, archivo);
    const contenido = await leerTextoSeguro(rutaAbsoluta);
    const parseo = parseFrontmatter(contenido);
    const id = extraerId(parseo.datos) || generarId(archivo);
    const tipo = VALID_TIPOS.includes(parseo.datos.tipo) ? parseo.datos.tipo : 'nota';
    const estado = VALID_ESTADOS.includes(parseo.datos.estado)
      ? parseo.datos.estado
      : 'abierto';
    const titulo = String(parseo.datos.titulo || archivo.replace(/\.md$/, '')).trim();
    const rutaRelativa = `notas/${archivo}`;
    entradas.push({ id, tipo, estado, ruta: rutaRelativa, titulo });
  }

  const indexContenido = generarContenidoIndex(entradas);
  const indexPath = pathIndex(vaultDir);

  if (dryRun) {
    console.log(chalk.gray(`  [dry-run] regeneraría INDEX.md con ${entradas.length} entrada(s)`));
    for (const e of entradas) {
      console.log(chalk.gray(`    ${serializarEntradaIndex(e)}`));
    }
    return { vault: vaultDir, status: 'dry-run', total: entradas.length };
  }

  await escribirTextoAtomico(indexPath, indexContenido);
  console.log(chalk.green(`✓ INDEX.md regenerado con ${entradas.length} entrada(s) en ${vaultDir}`));
  return { vault: vaultDir, status: 'sync', total: entradas.length };
}

/**
 * Manejador principal del comando `g360 memory`.
 * Dispatcha al subcomando correspondiente y devuelve el resultado del
 * subcomando para que los llamadores (tests y CLI) puedan inspeccionar
 * `status` y el resto de campos de salida.
 * @param {Object} options - Opciones parseadas por commander
 * @returns {Promise<Object>} Resultado del subcomando ejecutado
 */
export async function memory(options) {
  const { subcommand, dryRun = false, force = false } = options;

  switch (subcommand) {
    case 'init': {
      const r = await cmdInit({ vault: options.vault, dryRun, force });
      process.exitCode = r.status === 'error' ? 1 : 0;
      return r;
    }
    case 'new': {
      const r = await cmdNew({
        titulo: options.titulo,
        vault: options.vault,
        tipo: options.tipo || 'nota',
        estado: options.estado || 'abierto',
        resumen: options.resumen || '',
        autor: options.autor || 'agente',
        dryRun,
      });
      process.exitCode = r.status === 'error' ? 1 : 0;
      return r;
    }
    case 'validate': {
      const r = await cmdValidate({ vault: options.vault });
      process.exitCode = r.status === 'ok' || r.status === 'empty' ? 0 : 1;
      return r;
    }
    case 'export': {
      const r = await cmdExport({ vault: options.vault, out: options.out });
      process.exitCode = r.status === 'error' ? 1 : 0;
      return r;
    }
    case 'import': {
      const r = await cmdImport({
        archivo: options.archivo,
        vault: options.vault,
        dryRun,
        force,
      });
      process.exitCode = r.status === 'error' ? 1 : 0;
      return r;
    }
    case 'sync': {
      const r = await cmdSync({ vault: options.vault, dryRun });
      process.exitCode = r.status === 'error' ? 1 : 0;
      return r;
    }
    default: {
      console.error(chalk.red('❌ Subcomando desconocido. Usá: init | new | validate | export | import | sync'));
      process.exitCode = 1;
      return { status: 'error', error: 'subcomando desconocido' };
    }
  }
}
