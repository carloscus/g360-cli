/**
 * @file commands/contracts.js
 * @description Wiring CLI de `g360 contracts`: check, list, validate, init.
 * Subcomandos estilo `ui` (cada uno con su propia firma de posicionales).
 * Importa el core puro de src/lib/contracts.js y convierte exit codes.
 * --json PURO (sin banners ni texto humano). Rutas relativas POSIX (E10/W1).
 */

import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { readJsonSafe } from '../lib/json-io.js';
import { checkProject, validateData, initContract } from '../lib/contracts.js';

const dirname = path.dirname(fileURLToPath(import.meta.url));

const CATALOG_PATH = path.join(dirname, '..', 'assets', 'config', 'catalog.json');

function loadCatalog() {
  try { return readJsonSafe(CATALOG_PATH); } catch { return { repos: {} }; }
}

/**
 * Ruta relativa POSIX al proyecto (o "." si es el propio proyecto).
 * @param {string} projectDir
 * @param {string} p
 */
function relativePosix(projectDir, p) {
  const rel = path.relative(projectDir, p);
  return rel === '' ? '.' : rel.split(path.sep).join('/');
}

function humanFinding(f) {
  return `  [${f.severity}] ${f.code}: ${f.message}` + (f.file ? ` (${f.file})` : '') + (f.detail ? ` | ${f.detail}` : '');
}

/**
 * g360 contracts check [path]
 * @param {string} projectPath
 * @param {object} options { strict, json }
 * @returns {Promise<number>} exit code
 */
export async function check(projectPath = '.', options = {}) {
  const realProject = path.resolve(projectPath ?? '.');
  const fsf = fs;
  const catalog = loadCatalog();
  const result = await checkProject(realProject, { strict: !!options.strict, catalog }, fsf);
  const out = {
    schemaVersion: '1.0.0',
    exitCode: result.exitCode,
    project: relativePosix(process.cwd(), realProject),
    contracts: result.contracts.map((c) => ({ id: c.id, file: c.file, version: c.version, producers: c.producers, consumers: c.consumers, status: c.status })),
    findings: result.findings.map((f) => ({ severity: f.severity, contract: f.contract, code: f.code, message: f.message, file: f.file, detail: f.detail })),
    summary: result.summary,
  };
  if (options.json) {
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  } else {
    console.log(chalk.bold.cyan(`\n📄 g360 contracts check — ${realProject}\n`));
    if (result.contracts.length === 0) {
      console.log(chalk.yellow('  No se encontraron contratos en contracts/.\n'));
    }
    for (const c of result.contracts) {
      const color = c.status === 'fail' ? chalk.red : chalk.green;
      console.log(color(`  ${c.id} v${c.version} — ${c.status}`));
      console.log(chalk.gray(`    file: ${c.file} | producers: ${c.producers.join(', ') || '-'} | consumers: ${c.consumers.join(', ') || '-'}`));
    }
    if (result.findings.length > 0) {
      console.log(chalk.bold(`\n🔍 Hallazgos (${result.findings.length}):`));
      for (const f of result.findings) console.log(humanFinding(f));
    }
    console.log(chalk.bold(`\n📊 Resumen: contratos=${result.summary.contracts} críticos=${result.summary.critical} importantes=${result.summary.important} menores=${result.summary.minor}\n`));
  }
  return result.exitCode;
}

/**
 * g360 contracts list [path]
 * @param {string} projectPath
 * @param {object} options { json }
 * @returns {Promise<number>} exit code
 */
export async function list(projectPath = '.', options = {}) {
  const realProject = path.resolve(projectPath ?? '.');
  const fsf = fs;
  const catalog = loadCatalog();
  const result = await checkProject(realProject, { strict: false, catalog }, fsf);
  const out = {
    schemaVersion: '1.0.0',
    exitCode: result.exitCode,
    project: relativePosix(process.cwd(), realProject),
    contracts: result.contracts.map((c) => ({ id: c.id, file: c.file, version: c.version, producers: c.producers, consumers: c.consumers, status: c.status })),
    summary: { contracts: result.summary.contracts },
  };
  if (options.json) {
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  } else {
    console.log(chalk.bold.cyan(`\n📋 Contratos en ${realProject}\n`));
    if (result.contracts.length === 0) {
      console.log(chalk.yellow('  Ninguno.\n'));
    }
    for (const c of result.contracts) {
      console.log(`  ${c.id} v${c.version} (${c.status})`);
    }
    console.log();
  }
  return result.exitCode;
}

/**
 * g360 contracts validate <archivo> [path] --contract <id>
 * @param {string} archivo
 * @param {string} projectPath - ruta del proyecto (default: dirname del archivo)
 * @param {object} options { contract, json }
 * @returns {Promise<number>} exit code (2 si --contract invalido/inexistente)
 */
export async function validate(archivo, projectPath = '', options = {}) {
  if (!archivo) {
    console.error(chalk.red('❌ Falta <archivo>. Uso: g360 contracts validate <archivo.json> --contract <id> [path]'));
    return 2;
  }
  if (!options.contract) {
    console.error(chalk.red('❌ Falta --contract <id>. Uso: g360 contracts validate <archivo.json> --contract <id> [path]'));
    return 2;
  }
  const realProject = path.resolve(projectPath || path.dirname(path.resolve(archivo)));
  const fsf = fs;
  const catalog = loadCatalog();
  let data;
  try { data = readJsonSafe(path.resolve(archivo)); } catch (err) {
    console.error(chalk.red(`❌ No se puede leer ${archivo}: ${err.message}`));
    return 2;
  }
  const result = await validateData(realProject, options.contract, data, fsf, catalog);
  // W5: --contract que no existe => exit 2 (error de uso)
  if (result.errors.some((e) => e.code === 'CONTRACT_NOT_FOUND')) {
    if (options.json) {
      process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', valid: false, errors: result.errors, contract: { id: options.contract } }, null, 2) + '\n');
    } else {
      console.error(chalk.red(`❌ Contrato no encontrado: ${options.contract}`));
    }
    return 2;
  }
  const out = { schemaVersion: '1.0.0', valid: result.valid, errors: result.errors, contract: result.contract || { id: options.contract } };
  if (options.json) {
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  } else {
    if (result.valid) {
      console.log(chalk.green(`✅ Dato válido contra contrato ${options.contract}\n`));
    } else {
      console.log(chalk.red(`❌ Dato inválido contra contrato ${options.contract}`));
      for (const e of result.errors) console.log(`  [${e.code}] ${e.message}`);
      console.log();
    }
  }
  return result.valid ? 0 : 1;
}

/**
 * g360 contracts init <id> [path] [--force] [--dry-run]
 * @param {string} id
 * @param {string} projectPath
 * @param {object} options { force, dryRun }
 * @returns {Promise<number>} exit code
 */
export async function init(id, projectPath = '.', options = {}) {
  if (!id) {
    console.error(chalk.red('❌ Falta <id>. Uso: g360 contracts init <id> [path] [--force] [--dry-run]'));
    return 2;
  }
  const realProject = path.resolve(projectPath ?? '.');
  const result = await initContract(realProject, id, { force: !!options.force, dryRun: !!options.dryRun }, fs);
  if (result.error) {
    console.error(chalk.red(`❌ ${result.error}`));
    return 2;
  }
  if (result.dryRun) {
    console.log(chalk.yellow(`🔍 Dry-run: se crearía ${result.filePath}\n`));
    return 0;
  }
  console.log(chalk.green(`✅ Contrato creado: ${result.filePath}\n`));
  return 0;
}
