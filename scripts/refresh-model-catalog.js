/**
 * @file scripts/refresh-model-catalog.js
 * @description Refresca el snapshot del catálogo de modelos/proveedores.
 *
 * Lee `opencode models` (salida: 1 id por línea, p.ej. `kilo/...`) o un archivo
 * `--input` con el mismo formato, agrupa por proveedor (prefijo antes del primer
 * `/`), ordena proveedores e ids lexicográficamente, y escribe atómicamente
 * `src/assets/config/model-catalog.snapshot.json`.
 *
 * Forma del snapshot:
 *   { version: 1, source: { command: "opencode models", refresh: "npm run models:refresh" }, providers: { <proveedor>: [<id>, ...] } }
 *
 * Rechaza (exit != 0, sin sobrescribir): salida vacía, ids malformados
 * (con whitespace, sin `/`, con `#`), duplicados. Mantenimiento manual con red;
 * nunca forma parte de `npm test`.
 */

import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_INPUT_SOURCE = 'opencode models';
const SNAPSHOT_DEFAULT = path.resolve(
  __dirname,
  '..',
  'src',
  'assets',
  'config',
  'model-catalog.snapshot.json'
);

const SNAPSHOT_VERSION = 1;
const SNAPSHOT_SOURCE = {
  command: 'opencode models',
  refresh: 'npm run models:refresh',
};

function fail(msg) {
  console.error(`❌ ${msg}`);
  process.exitCode = 1;
}

/**
 * Ejecuta `opencode models` y retorna su stdout como string.
 * Lanza si el comando falla o no está disponible.
 */
function ejecutarOpencodeModels() {
  try {
    return execSync('opencode models', { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  } catch (err) {
    throw new Error(`No se pudo ejecutar "opencode models": ${err.message}`);
  }
}

/**
 * Parsea el texto crudo del catálogo: 1 línea no vacía = 1 id completo.
 * Valida cada id y retorna mapa proveedor -> Set<id>.
 * Lanza con mensaje accionable ante cualquier id inválido o duplicado.
 */
function parsearCatalogo(texto) {
  const lineas = texto.split(/\r?\n/);
  const providers = new Map();
  const vistos = new Set();
  let total = 0;
  let lineNum = 0;

  for (const lineaRaw of lineas) {
    lineNum++;
    const linea = lineaRaw.trim();
    if (linea === '') continue;

    // Rechazar ids con whitespace interno (después del trim no debería haber)
    if (/\s/.test(linea)) {
      throw new Error(`Línea ${lineNum}: id con whitespace interno: '${linea}'`);
    }
    // Rechazar ids que contengan '#'
    if (linea.includes('#')) {
      throw new Error(`Línea ${lineNum}: id con '#' no permitido en snapshot: '${linea}'`);
    }
    // Rechazar ids sin '/'
    const slashIdx = linea.indexOf('/');
    if (slashIdx <= 0 || slashIdx === linea.length - 1) {
      throw new Error(
        `Línea ${lineNum}: id malformado (debe ser proveedor/modelo): '${linea}'`
      );
    }
    const proveedor = linea.slice(0, slashIdx);
    const id = linea;

    if (vistos.has(id)) {
      throw new Error(`Línea ${lineNum}: id duplicado en el catálogo: '${id}'`);
    }
    vistos.add(id);

    if (!providers.has(proveedor)) providers.set(proveedor, new Set());
    providers.get(proveedor).add(id);
    total++;
  }

  if (total === 0) {
    throw new Error('El catálogo está vacío: no se encontró ningún id de modelo.');
  }

  return { providers, total };
}

/**
 * Construye el objeto snapshot ordenado (claves de proveedor e ids lexicográficos).
 */
function construirSnapshot({ providers }) {
  const proveedoresOrdenados = [...providers.keys()].sort();
  const providersObj = {};
  let sumaIds = 0;
  for (const proveedor of proveedoresOrdenados) {
    const ids = [...providers.get(proveedor)].sort();
    providersObj[proveedor] = ids;
    sumaIds += ids.length;
  }
  return {
    version: SNAPSHOT_VERSION,
    source: { ...SNAPSHOT_SOURCE },
    providers: providersObj,
  };
}

/**
 * Escribe el snapshot de forma atómica (archivo temporal hermano + rename).
 */
function escribirSnapshotAtomico(snapshotPath, snapshot) {
  const dir = path.dirname(snapshotPath);
  fs.ensureDirSync(dir);
  const tmp = snapshotPath + `.tmp.${process.pid}`;
  try {
    const contenido = JSON.stringify(snapshot, null, 2) + '\n';
    fs.writeFileSync(tmp, contenido, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmp, snapshotPath);
  } catch (err) {
    // Limpiar temporal si quedó huérfano
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * Imprime un resumen determinista del snapshot escrito.
 */
function imprimirResumen(snapshot, outputPath) {
  const proveedores = Object.keys(snapshot.providers).sort();
  const lineas = [];
  lineas.push(`📦 model-catalog.snapshot.json escrito en "${outputPath}"`);
  lineas.push(`   version=${snapshot.version}`);
  lineas.push(`   source.command=${snapshot.source.command}`);
  lineas.push(`   source.refresh=${snapshot.source.refresh}`);
  lineas.push(`   proveedores=${proveedores.length}`);
  for (const proveedor of proveedores) {
    const ids = snapshot.providers[proveedor];
    lineas.push(`   ${proveedor}: ${ids.length} ids`);
  }
  const totalIds = proveedores.reduce((acc, p) => acc + snapshot.providers[p].length, 0);
  lineas.push(`   total ids=${totalIds}`);
  console.log(lineas.join('\n'));
}

async function main() {
  const args = process.argv.slice(2);
  let inputArg = null;
  let outputArg = SNAPSHOT_DEFAULT;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--input') {
      inputArg = args[++i];
    } else if (args[i] === '--output') {
      outputArg = args[++i];
    } else if (args[i] === '--help' || args[i] === '-h') {
      console.log('Uso: node scripts/refresh-model-catalog.js [--input <models.txt>] [--output <snapshot.json>]');
      console.log('  Sin --input ejecuta `opencode models` (requiere red).');
      console.log('  Con --input parsea el archivo (1 línea no vacía = 1 id).');
      process.exitCode = 0;
      return;
    } else {
      fail(`Argumento desconocido: ${args[i]}`);
      return;
    }
  }

  let texto;
  try {
    if (inputArg) {
      if (!fs.existsSync(inputArg)) {
        fail(`No se encontró el archivo de entrada: ${inputArg}`);
        return;
      }
      texto = fs.readFileSync(inputArg, 'utf8');
    } else {
      texto = ejecutarOpencodeModels();
    }
  } catch (err) {
    fail(err.message);
    return;
  }

  let parseado;
  try {
    parseado = parsearCatalogo(texto);
  } catch (err) {
    fail(err.message);
    return;
  }

  const snapshot = construirSnapshot(parseado);

  try {
    escribirSnapshotAtomico(outputArg, snapshot);
  } catch (err) {
    fail(`No se pudo escribir el snapshot en "${outputArg}": ${err.message}`);
    return;
  }

  imprimirResumen(snapshot, outputArg);
}

main();
