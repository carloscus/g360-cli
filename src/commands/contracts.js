/**
 * @file commands/contracts.js
 * @description Wiring CLI de `g360 contracts`: check, list, validate, init e
 * index. Importa el core puro de src/lib/contracts.js (v1) y de
 * src/lib/field-contracts.js (v1.1.0) y convierte exit codes.
 * --json PURO (sin banners ni texto humano). Rutas relativas POSIX (DEC-23).
 */

import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { readJsonSafe } from '../lib/json-io.js';
import { checkProject, validateData, initContract, discoverContracts } from '../lib/contracts.js';
import { checkFieldContract, generateUsageIndex, usageIndexStale, resolveAliasIndex, normalizeField, SEVERITY } from '../lib/field-contracts.js';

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

function sanitizeHuman(text) {
  if (typeof text !== 'string') return String(text);
  return text
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '') // caracteres de control
    .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, ''); // secuencias ANSI
}

/**
 * Formatea la lista de consumidores para salida humana: v1 (string) tal cual;
 * v1.1.0 (objeto) como "repo@expectsVersion" (DEC-05, evita [object Object]).
 * @param {array} consumers
 */
function formatConsumers(consumers) {
  if (!Array.isArray(consumers)) return '';
  return consumers.map((c) => {
    if (typeof c === 'string') return c;
    if (c && typeof c === 'object') return `${c.repo || ''}@${c.expectsVersion || ''}`;
    return String(c);
  }).join(', ');
}

function humanFinding(f) {
  return `  [${f.severity}] ${f.code}: ${sanitizeHuman(f.message)}` + (f.file ? ` (${f.file})` : '') + (f.detail ? ` | ${sanitizeHuman(f.detail)}` : '');
}

/**
 * g360 contracts check [path] [--ecosystem] [--strict] [--json]
 * @param {string} projectPath
 * @param {object} options { strict, json, ecosystem }
 * @returns {Promise<number>} exit code
 */
export async function check(projectPath = '.', options = {}) {
  const strict = !!options.strict;
  const json = !!options.json;
  const fsf = fs;
  const catalog = loadCatalog();

  if (options.ecosystem) {
    return checkEcosystem(options.ecosystem, { strict, json, catalog, fsf });
  }

  const realProject = path.resolve(projectPath ?? '.');
  const result = await checkProject(realProject, { strict, catalog }, fsf);
  return emitCheck(result, realProject, json);
}

/**
 * Check de ecosistema: itera repos reales bajo <root>/projects (o <root>),
 * valida cada uno y agrega `repo` a hallazgos y contratos.
 * @param {string} ecosystemRoot
 * @param {object} options { strict, json, catalog, fsf }
 */
async function checkEcosystem(ecosystemRoot, options = {}) {
  const { strict, json, catalog, fsf } = options;
  const root = path.resolve(ecosystemRoot);
  let rootExists;
  try { rootExists = await fsf.pathExists(root); } catch { rootExists = false; }
  if (!rootExists) {
    if (json) {
      process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', exitCode: 2, ecosystem: relativePosix(process.cwd(), root), error: 'raiz de ecosistema inexistente', contracts: [], findings: [], summary: { contracts: 0, critical: 0, important: 0, minor: 0 } }, null, 2) + '\n');
    } else {
      console.error(chalk.red(`❌ Raíz de ecosistema inexistente: ${root}`));
    }
    return 2;
  }
  const repoRoot = (await fsf.pathExists(path.join(root, 'projects'))) ? path.join(root, 'projects') : root;
  let entries;
  try { entries = await fsf.readdir(repoRoot, { withFileTypes: true }); } catch (err) {
    if (json) {
      process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', exitCode: 2, ecosystem: relativePosix(process.cwd(), root), error: `no se puede leer ${repoRoot}: ${err.message}`, contracts: [], findings: [], summary: { contracts: 0, critical: 0, important: 0, minor: 0 } }, null, 2) + '\n');
    } else {
      console.error(chalk.red(`❌ No se puede leer ${repoRoot}: ${err.message}`));
    }
    return 2;
  }

  const allContracts = [];
  const allFindings = [];
  const repoInfos = []; // { repoDir, repoName }

  for (const ent of entries) {
    if (ent.isSymbolicLink()) continue;
    if (!ent.isDirectory()) continue;
    const name = ent.name;
    if (name.startsWith('.') || name === '.trees') continue;
    const repoDir = path.join(repoRoot, name);
    const contractsDir = path.join(repoDir, 'contracts');
    let hasContracts;
    try { hasContracts = await fsf.pathExists(contractsDir); } catch { hasContracts = false; }
    if (!hasContracts) continue;
    repoInfos.push({ repoDir, repoName: name });

    const result = await checkProject(repoDir, { strict: false, catalog }, fsf);
    for (const c of result.contracts) allContracts.push({ ...c, repo: name });
    for (const f of result.findings) allFindings.push({ ...f, repo: name });
  }

  // Recolectar contratos 1.1.0 agrupados por consumer repo (W1: todos los
  // contratos que declaran a un mismo consumer se validan juntos en su
  // usage-index).
  const consumerContractsMap = new Map(); // consumerRepo -> [{contract, fileName, repoName}]
  for (const { repoDir, repoName } of repoInfos) {
    const contractsDir = path.join(repoDir, 'contracts');
    let files;
    try { files = await fsf.readdir(contractsDir); } catch { files = []; }
    for (const fileName of files) {
      if (!fileName.endsWith('.json') || fileName === 'usage-index.json' || fileName.endsWith('.field-aliases.json')) continue;
      const contractPath = path.join(contractsDir, fileName);
      const contract = await readJsonSafe(contractPath);
      if (!contract || contract.schemaVersion !== '1.1.0') continue;
      const consumers = Array.isArray(contract.consumers) ? contract.consumers : [];
      for (const c of consumers) {
        const consumerRepo = typeof c === 'string' ? c : (c && c.repo);
        if (!consumerRepo) continue;
        if (!consumerContractsMap.has(consumerRepo)) consumerContractsMap.set(consumerRepo, []);
        consumerContractsMap.get(consumerRepo).push({ contract, fileName, repoName, repoDir });
      }
    }
  }

  // Validar cada consumer repo con TODOS sus contratos (W1).
  for (const [consumerRepo, entries] of consumerContractsMap) {
    const consumerDir = path.join(repoRoot, consumerRepo);
    let consumerExists;
    try { consumerExists = await fsf.pathExists(consumerDir); } catch { consumerExists = false; }
    let consumerIsDir = false;
    if (consumerExists) {
      try { consumerIsDir = fsf.lstatSync(consumerDir).isDirectory(); } catch { consumerIsDir = false; }
    }
    if (!consumerExists || !consumerIsDir) {
      for (const e of entries) {
        allFindings.push({ severity: SEVERITY.CRITICAL, contract: e.contract.id, code: 'REPO_MISSING', message: `consumidor declarado sin directorio: ${consumerRepo}`, file: e.fileName, repo: e.repoName, detail: `dir: ${consumerRepo}` });
      }
      continue;
    }
    const consumerContractsDir = path.join(consumerDir, 'contracts');
    const usagePath = path.join(consumerContractsDir, 'usage-index.json');
    let usageExists;
    try { usageExists = await fsf.pathExists(usagePath); } catch { usageExists = false; }
    if (!usageExists) {
      for (const e of entries) {
        allFindings.push({ severity: SEVERITY.CRITICAL, contract: e.contract.id, code: 'USAGE_INDEX_MISSING', message: `consumidor sin usage-index.json: ${consumerRepo}`, file: e.fileName, repo: e.repoName, detail: consumerRepo });
      }
      continue;
    }
    let disk;
    try { disk = await fsf.readFile(usagePath, 'utf8'); } catch { disk = null; }
    let usageIndex;
    if (disk !== null) {
      try { usageIndex = JSON.parse(disk.replace(/^\uFEFF/, '')); } catch {
        for (const e of entries) {
          allFindings.push({ severity: SEVERITY.CRITICAL, contract: e.contract.id, code: 'USAGE_INDEX_INVALID', message: `usage-index.json JSON corrupto: ${consumerRepo}`, file: e.fileName, repo: e.repoName, detail: consumerRepo });
        }
        continue;
      }
      // Stale: regenerar en memoria con los contratos del consumer y
      // comparar (sin escribir) (W1). Se resuelve el aliasIndex del productor
      // para que la comparación use la misma entrada (canonical+aliases) que la
      // generación del índice en disco (W2).
      const contractsWithAlias = await Promise.all(entries.map(async (e) => {
        const c = { ...e.contract };
        const aiRef = (c.producerRef && typeof c.producerRef === 'object') ? c.producerRef.aliasIndex : undefined;
        if (aiRef && aiRef.path) {
          const resolved = await resolveAliasIndex(e.repoDir, aiRef, fsf);
          if (resolved.ok) c.aliasIndexData = resolved.aliasIndex;
        }
        return c;
      }));
      const gen = await generateUsageIndex(consumerDir, contractsWithAlias, { fs: fsf });
      if (usageIndexStale(disk, JSON.stringify(gen.index, null, 2) + '\n')) {
        for (const e of entries) {
          allFindings.push({ severity: SEVERITY.CRITICAL, contract: e.contract.id, code: 'USAGE_INDEX_STALE', message: `usage-index.json desactualizado: ${consumerRepo}`, file: e.fileName, repo: e.repoName, detail: consumerRepo });
        }
      }
      // BINDING_NO_USAGE: cada binding de cada consumer debe tener ocurrencia
      // (DEC-20: expectedAbsent:true silencia; con ocurrencias registra normal sin finding).
      const usagesByContract = {};
      for (const cc of (Array.isArray(usageIndex.contracts) ? usageIndex.contracts : [])) {
        usagesByContract[cc.id] = (cc.usages || []).map((u) => u.field);
      }
      for (const e of entries) {
        const contract = e.contract;
        const consumers = Array.isArray(contract.consumers) ? contract.consumers : [];
        for (const consumer of consumers) {
          const bindings = (consumer && consumer.bindings) || {};
          for (const bkey of Object.keys(bindings)) {
            const b = bindings[bkey];
            const expectedAbsent = b && b.expectedAbsent === true;
            const used = (usagesByContract[contract.id] || []).some((u) => normalizeField(u) === normalizeField(bkey));
            if (!used && !expectedAbsent) {
              allFindings.push({ severity: SEVERITY.IMPORTANT, contract: contract.id, code: 'BINDING_NO_USAGE', message: `binding sin uso en usage-index: ${bkey} (${consumerRepo})`, file: e.fileName, repo: e.repoName, detail: `${consumerRepo} consumer=${consumer.repo || ''}` });
            }
          }
        }
      }
    }
  }

  // NO_CONTRACTS a nivel ecosistema: solo si NINGÚN repo tiene contratos JSON
  // (DEC-25: repos solo-consumidor con contracts/solo usage-index no cuentan).
  if (allContracts.length === 0) {
    allFindings.push({ severity: SEVERITY.IMPORTANT, contract: '', code: 'NO_CONTRACTS', message: 'no se encontraron contratos JSON en el ecosistema', file: 'contracts', detail: root });
  }

  // Orden determinista: severidad -> repo -> contrato -> codigo -> archivo -> mensaje
  const cmp = (a, b) => {
    const sevOrder = { critical: 0, important: 1, minor: 2 };
    const d = sevOrder[a.severity] - sevOrder[b.severity];
    if (d !== 0) return d;
    return cmpStr(a.repo || '', b.repo || '')
      || cmpStr(a.contract || '', b.contract || '')
      || cmpStr(a.code || '', b.code || '')
      || cmpStr(a.file || '', b.file || '')
      || cmpStr(a.message || '', b.message || '');
  };
  allFindings.sort(cmp);
  allContracts.sort((a, b) => cmpStr(String(a.repo || ''), String(b.repo || '')) || cmpStr(String(a.id || ''), String(b.id || '')));

  const critical = allFindings.filter((f) => f.severity === 'critical').length;
  const important = allFindings.filter((f) => f.severity === 'important').length;
  const minor = allFindings.filter((f) => f.severity === 'minor').length;
  const exitCode = critical > 0 || (strict && important > 0) ? 1 : 0;

  const out = {
    schemaVersion: '1.0.0',
    exitCode,
    ecosystem: relativePosix(process.cwd(), root),
    contracts: allContracts.map((c) => ({ id: c.id, file: c.file, version: c.version, producers: c.producers, consumers: c.consumers, status: c.status, repo: c.repo })),
    findings: allFindings.map((f) => ({ severity: f.severity, repo: f.repo, contract: f.contract, code: f.code, message: f.message, file: f.file, detail: f.detail })),
    summary: { contracts: allContracts.length, critical, important, minor },
  };

  if (json) {
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  } else {
    console.log(chalk.bold.cyan(`\n📄 g360 contracts check — ecosistema ${root}\n`));
    if (allContracts.length === 0) {
      console.log(chalk.yellow('  No se encontraron contratos en el ecosistema.\n'));
    }
    for (const c of allContracts) {
      const color = c.status === 'fail' ? chalk.red : chalk.green;
      console.log(color(`  [${c.repo}] ${c.id} v${c.version} — ${c.status}`));
    }
    if (allFindings.length > 0) {
      console.log(chalk.bold(`\n🔍 Hallazgos (${allFindings.length}):`));
      for (const f of allFindings) console.log(humanFinding(f));
    }
    console.log(chalk.bold(`\n📊 Resumen: contratos=${allContracts.length} críticos=${critical} importantes=${important} menores=${minor}\n`));
  }
  return exitCode;
}

/**
 * Emite salida de `check` para un solo proyecto.
 */
function emitCheck(result, realProject, json) {
  const out = {
    schemaVersion: '1.0.0',
    exitCode: result.exitCode,
    project: relativePosix(process.cwd(), realProject),
    contracts: result.contracts.map((c) => ({ id: c.id, file: c.file, version: c.version, producers: c.producers, consumers: c.consumers, status: c.status })),
    findings: result.findings.map((f) => ({ severity: f.severity, contract: f.contract, code: f.code, message: f.message, file: f.file, detail: f.detail })),
    summary: result.summary,
  };
  if (json) {
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  } else {
    console.log(chalk.bold.cyan(`\n📄 g360 contracts check — ${realProject}\n`));
    if (result.contracts.length === 0) {
      console.log(chalk.yellow('  No se encontraron contratos en contracts/.\n'));
    }
    for (const c of result.contracts) {
      const color = c.status === 'fail' ? chalk.red : chalk.green;
      console.log(color(`  ${c.id} v${c.version} — ${c.status}`));
      console.log(chalk.gray(`    file: ${c.file} | producers: ${c.producers.join(', ') || '-'} | consumers: ${formatConsumers(c.consumers) || '-'}`));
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
 * Comparación de strings por codepoint simple (sin localeCompare).
 */
function cmpStr(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * g360 contracts list [path]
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
 * V1-only: aplicado a contrato 1.1.0 -> FIELD_CONTRACT_VALIDATE_UNSUPPORTED (exit 2).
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
  // Detectar si el contrato objetivo es 1.1.0 -> no soportado por validate
  let targetVersion = null;
  try {
    const discovery = await discoverContracts(realProject, fsf);
    for (const file of discovery.files) {
      const read = await readJsonSafe(file);
      if (read && read.id === options.contract) { targetVersion = read.schemaVersion; break; }
    }
  } catch { /* ignore */ }
  if (targetVersion === '1.1.0') {
    if (options.json) {
      process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', valid: false, errors: [{ code: 'FIELD_CONTRACT_VALIDATE_UNSUPPORTED', message: `contrato ${options.contract} es v1.1.0; validate soporta solo v1.0.0` }], contract: { id: options.contract } }, null, 2) + '\n');
    } else {
      console.error(chalk.red(`❌ Contrato no soportado por validate (solo v1.0.0): ${options.contract}`));
    }
    return 2;
  }
  const result = await validateData(realProject, options.contract, data, fsf, catalog);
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
 * g360 contracts index [path] [--ecosystem] [--dry-run] [--force] [--json]
 * Genera contracts/usage-index.json para consumidores declarados.
 */
export async function index(projectPath = '.', options = {}) {
  const dryRun = !!options.dryRun;
  const force = !!options.force;
  const json = !!options.json;
  const fsf = fs;

  if (options.ecosystem) {
    return indexEcosystem(options.ecosystem, { dryRun, force, json, fsf });
  }

  const realProject = path.resolve(projectPath ?? '.');
  let projectExists;
  try { projectExists = await fsf.pathExists(realProject); } catch { projectExists = false; }
  if (!projectExists) {
    if (json) process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', exitCode: 2, error: 'raiz inexistente', project: relativePosix(process.cwd(), realProject) }, null, 2) + '\n');
    else console.error(chalk.red(`❌ Raiz inexistente: ${realProject}`));
    return 2;
  }

  const contractsDir = path.join(realProject, 'contracts');
  let exists;
  try { exists = await fsf.pathExists(contractsDir); } catch { exists = false; }
  if (!exists) {
    if (json) process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', exitCode: 0, message: 'no hay contracts/', project: relativePosix(process.cwd(), realProject) }, null, 2) + '\n');
    return 0;
  }

  // Descubrir contratos locales y verificar si este repo es consumidor declarado
  const discovery = await discoverContracts(realProject, fsf);
  let isConsumer = false;
  const consumerContracts = []; // contratos 1.1.0 locales que declaran a este repo como consumer
  for (const file of discovery.files) {
    const read = await readJsonSafe(file);
    if (!read) continue;
    const consumers = Array.isArray(read.consumers) ? read.consumers : [];
    for (const c of consumers) {
      const name = typeof c === 'string' ? c : (c && c.repo);
      if (name && name === path.basename(realProject)) {
        isConsumer = true;
        if (read.schemaVersion === '1.1.0') consumerContracts.push(read);
        break;
      }
    }
  }
  if (!isConsumer) {
    if (json) process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', exitCode: 0, message: 'no es consumidor declarado, nada que indexar', project: relativePosix(process.cwd(), realProject) }, null, 2) + '\n');
    return 0;
  }

  const result = await writeUsageIndex(realProject, contractsDir, consumerContracts, { dryRun, force, json, fsf });
  const exitCode = result.skipped === 'write_error' ? 1 : 0;
  if (json) {
    process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', exitCode, project: relativePosix(process.cwd(), realProject), written: result.written, skipped: result.skipped }, null, 2) + '\n');
  }
  return exitCode;
}

/**
 * Index de ecosistema: por cada contrato 1.1.0 y cada consumer declarado,
 * genera <consumer.repo>/contracts/usage-index.json.
 */
async function indexEcosystem(ecosystemRoot, options = {}) {
  const { dryRun, force, json, fsf } = options;
  const root = path.resolve(ecosystemRoot);
  let rootExists;
  try { rootExists = await fsf.pathExists(root); } catch { rootExists = false; }
  if (!rootExists) {
    if (json) process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', exitCode: 2, error: 'raiz de ecosistema inexistente', ecosystem: relativePosix(process.cwd(), root) }, null, 2) + '\n');
    else console.error(chalk.red(`❌ Raíz de ecosistema inexistente: ${root}`));
    return 2;
  }
  const repoRoot = (await fsf.pathExists(path.join(root, 'projects'))) ? path.join(root, 'projects') : root;
  let entries;
  try { entries = await fsf.readdir(repoRoot, { withFileTypes: true }); } catch (err) {
    if (json) process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', exitCode: 2, error: `no se puede leer ${repoRoot}: ${err.message}`, ecosystem: relativePosix(process.cwd(), root) }, null, 2) + '\n');
    else console.error(chalk.red(`❌ No se puede leer ${repoRoot}: ${err.message}`));
    return 2;
  }

  let exitCode = 0;
  const results = [];
  const missing = []; // {repo, contract, skipped}
  const consumerContractsMap = new Map(); // consumerRepo -> { consumerDir, consumerContractsDir, contracts: [] }

  // Recolectar contratos 1.1.0 y agrupar TODOS los contratos que declaran a cada consumer (W1).
  for (const ent of entries) {
    if (ent.isSymbolicLink()) continue;
    if (!ent.isDirectory()) continue;
    const name = ent.name;
    if (name.startsWith('.') || name === '.trees') continue;
    const repoDir = path.join(repoRoot, name);
    const contractsDir = path.join(repoDir, 'contracts');
    let hasContracts;
    try { hasContracts = await fsf.pathExists(contractsDir); } catch { hasContracts = false; }
    if (!hasContracts) continue;

    const discovery = await discoverContracts(repoDir, fsf);
    for (const file of discovery.files) {
      const read = await readJsonSafe(file);
      if (!read || read.schemaVersion !== '1.1.0') continue;
      const consumers = Array.isArray(read.consumers) ? read.consumers : [];
      for (const c of consumers) {
        const consumerRepo = typeof c === 'string' ? c : (c && c.repo);
        if (!consumerRepo) continue;
        const consumerDir = path.join(repoRoot, consumerRepo);
        const consumerContractsDir = path.join(consumerDir, 'contracts');
        let consumerExists;
        try { consumerExists = await fsf.pathExists(consumerDir); } catch { consumerExists = false; }
        if (!consumerExists) {
          missing.push({ repo: consumerRepo, contract: read.id, skipped: 'consumer_dir_missing' });
          continue;
        }
        let hasConsumerContracts;
        try { hasConsumerContracts = await fsf.pathExists(consumerContractsDir); } catch { hasConsumerContracts = false; }
        if (!hasConsumerContracts) {
          missing.push({ repo: consumerRepo, contract: read.id, skipped: 'consumer_contracts_missing' });
          continue;
        }
        let entry = consumerContractsMap.get(consumerRepo);
        if (!entry) { entry = { consumerDir, consumerContractsDir, contracts: [] }; consumerContractsMap.set(consumerRepo, entry); }
        entry.contracts.push({ ...read, _repoDir: repoDir });
      }
    }
  }

  // Reportar consumidores ausentes / sin contracts/
  for (const m of missing) {
    results.push({ repo: m.repo, contract: m.contract, written: false, skipped: m.skipped });
    if (exitCode === 0) exitCode = 1;
  }

  // Escribir UN usage-index por consumer con TODOS sus contratos (W1), resolviendo
  // el índice de alias real de cada contrato (W2).
  for (const [consumerRepo, entry] of consumerContractsMap) {
    const contractsWithAlias = await Promise.all(entry.contracts.map(async (c) => {
      const cc = { ...c };
      const aiRef = (cc.producerRef && typeof cc.producerRef === 'object') ? cc.producerRef.aliasIndex : undefined;
      let aliasResolved = true;
      if (aiRef && aiRef.path) {
        // El aliasIndex.path es relativo al repo PRODUCTOR (c._repoDir), no al consumer.
        const resolved = await resolveAliasIndex(c._repoDir, aiRef, fsf);
        if (resolved.ok) {
          cc.aliasIndexData = resolved.aliasIndex;
        } else {
          aliasResolved = false;
        }
      }
      return { cc, aliasResolved };
    }));
    const aliasOk = contractsWithAlias.every((x) => x.aliasResolved);
    const wrote = await writeUsageIndex(entry.consumerDir, entry.consumerContractsDir, contractsWithAlias.map((x) => x.cc), { dryRun, force, json: false, fsf, silent: true });
    results.push({ repo: consumerRepo, contract: contractsWithAlias.map((x) => x.cc.id).join(','), written: wrote.written, skipped: wrote.skipped || (aliasOk ? undefined : 'alias_index_unresolved') });
    if (!wrote.written && !wrote.skipped && exitCode === 0) exitCode = 1;
    if (!aliasOk && exitCode === 0) exitCode = 1;
  }

  if (json) {
    process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', exitCode, ecosystem: relativePosix(process.cwd(), root), results }, null, 2) + '\n');
  } else {
    console.log(chalk.bold.cyan(`\n📇 g360 contracts index — ecosistema ${root}\n`));
    for (const r of results) {
      console.log(`  [${r.repo}] ${r.contract} -> ${r.written ? 'indexado' : r.skipped || 'no indexado'}`);
    }
    console.log();
  }
  return exitCode;
}

/**
 * Escribe contracts/usage-index.json para un consumer con TODOS sus contratos
 * (flujo por consumer, W1). Escritura atómica, contenido determinista.
 * @returns {{written: boolean, skipped: string|undefined}}
 */
async function writeUsageIndex(projectDir, contractsDir, contractsToIndex, { dryRun, force, json, fsf, silent }) {
  const usagePath = path.join(contractsDir, 'usage-index.json');
  let exists;
  try { exists = await fsf.pathExists(usagePath); } catch { exists = false; }
  if (exists && !force) {
    return { written: false, skipped: 'already_exists' };
  }

  const { index, findings } = await generateUsageIndex(projectDir, contractsToIndex, { fs: fsf });
  const text = JSON.stringify(index, null, 2) + '\n';

  // Si existe y no dry-run, verificar que no sea stale (sin escribir si ya igual)
  if (exists && !dryRun) {
    let disk;
    try { disk = await fsf.readFile(usagePath, 'utf8'); } catch { disk = null; }
    if (disk !== null && !usageIndexStale(disk, text)) {
      return { written: false, skipped: 'already_current' };
    }
  }

  if (dryRun) {
    return { written: false, skipped: 'dry_run' };
  }

  // Escritura atómica (tmp + rename) contenida en contracts/
  const tmpPath = path.join(contractsDir, `.usage-index.tmp.json`);
  try {
    await fsf.writeFile(tmpPath, text, 'utf8');
    await fsf.rename(tmpPath, usagePath);
  } catch (err) {
    try { await fsf.remove(tmpPath); } catch { /* ignore */ }
    if (json) process.stdout.write(JSON.stringify({ schemaVersion: '1.0.0', exitCode: 1, error: `no se pudo escribir ${usagePath}: ${err.message}` }, null, 2) + '\n');
    else if (!silent) console.error(chalk.red(`❌ No se pudo escribir ${usagePath}: ${err.message}`));
    return { written: false, skipped: 'write_error' };
  }
  return { written: true, skipped: undefined };
}

/**
 * g360 contracts init <id> [path] [--force] [--dry-run]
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
