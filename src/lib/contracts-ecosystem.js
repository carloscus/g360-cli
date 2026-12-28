/**
 * @file src/lib/contracts-ecosystem.js
 * @description Core puro (sin I/O a stdout/stderr, sin color) del modo
 * ecosistema de `g360 contracts check --ecosystem`.
 *
 * Exporta:
 *  - loadCatalog() -> { repos: {...} } (mover de commands/contracts.js; usado por CLI y MCP en ambos modos, DEC-39).
 *  - checkContractsEcosystem({ root, cwd, strict=false, catalog, fs }) -> Promise<{ payload, exitCode }>
 *
 * `root` absoluto resuelto por el llamador; `cwd` explícito. `payload` es el
 * objeto JSON actual (éxito o error) respetando el orden de claves:
 * éxito {schemaVersion, exitCode, ecosystem, contracts, findings, summary};
 * error {schemaVersion, exitCode, ecosystem, error, contracts:[], findings:[], summary:zero}.
 * Nunca escribe a stdout/stderr ni usa chalk. fs inyectable.
 */

import fsExtra from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { checkProject, discoverContracts } from './contracts.js';
import {
  checkFieldContract,
  generateUsageIndex,
  usageIndexStale,
  resolveAliasIndex,
  normalizeField,
  SEVERITY,
  isRepoNameValid,
} from './field-contracts.js';
import { readJsonSafe } from './json-io.js';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_PATH = path.join(dirname, '..', 'assets', 'config', 'catalog.json');

/**
 * Carga el catálogo de repositorios (module-relative al asset).
 * Fallback {repos:{}} si no existe o es ilegible.
 * @returns {object}
 */
export function loadCatalog() {
  try { return readJsonSafe(CATALOG_PATH); } catch { return { repos: {} }; }
}

/**
 * Ruta relativa POSIX a partir de `base` (o "." si es el mismo punto).
 * @param {string} base
 * @param {string} p
 */
function relativePosix(base, p) {
  const rel = path.relative(base, p);
  return rel === '' ? '.' : rel.split(path.sep).join('/');
}

function zeroSummary() {
  return { contracts: 0, critical: 0, important: 0, minor: 0 };
}

/**
 * Check de ecosistema puro. Descubre repos reales bajo <root>/projects (o
 * <root>), valida cada uno y agrega `repo` a hallazgos y contratos.
 * @param {object} opts { root, cwd, strict, catalog, fs }
 * @returns {Promise<{payload, exitCode}>}
 */
export async function checkContractsEcosystem({ root, cwd, strict = false, catalog, fs }) {
  const fsf = fs || fsExtra;
  const rootExists = await fsf.pathExists(root).catch(() => false);
  if (!rootExists) {
    const payload = {
      schemaVersion: '1.0.0',
      exitCode: 2,
      ecosystem: relativePosix(cwd, root),
      error: 'raiz de ecosistema inexistente',
      contracts: [],
      findings: [],
      summary: zeroSummary(),
    };
    return { payload, exitCode: 2 };
  }

  const repoRoot = (await fsf.pathExists(path.join(root, 'projects')).catch(() => false))
    ? path.join(root, 'projects')
    : root;
  let entries;
  try {
    entries = await fsf.readdir(repoRoot, { withFileTypes: true });
  } catch (err) {
    const payload = {
      schemaVersion: '1.0.0',
      exitCode: 2,
      ecosystem: relativePosix(cwd, root),
      error: `no se puede leer ${relativePosix(cwd, repoRoot)}: ${err.message}`,
      contracts: [],
      findings: [],
      summary: zeroSummary(),
    };
    return { payload, exitCode: 2 };
  }

  const allContracts = [];
  const allFindings = [];
  const repoInfos = [];

  for (const ent of entries) {
    if (ent.isSymbolicLink()) continue;
    if (!ent.isDirectory()) continue;
    const name = ent.name;
    if (name.startsWith('.') || name === '.trees') continue;
    // Contención de nombre de repo ANTES de cualquier path.join (DEC-38).
    if (!isRepoNameValid(name)) {
      allFindings.push({
        severity: SEVERITY.CRITICAL,
        contract: '',
        code: 'REPO_INVALID',
        message: `nombre de repositorio invalido: ${name}`,
        file: '',
        repo: name,
        detail: name,
      });
      continue;
    }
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

  // Recolectar contratos 1.1.0 agrupados por consumer repo (W1).
  const consumerContractsMap = new Map();
  for (const { repoDir, repoName } of repoInfos) {
    const contractsDir = path.join(repoDir, 'contracts');
    let files;
    try { files = await fsf.readdir(contractsDir); } catch { files = []; }
    for (const fileName of files) {
      if (!fileName.endsWith('.json') || fileName === 'usage-index.json' || fileName.endsWith('.field-aliases.json')) continue;
      const contractPath = path.join(contractsDir, fileName);
      let contract;
      try { contract = await readJsonSafe(contractPath); } catch {
        // Contrato no parseable: se omite del índice de consumers (sin crash).
        continue;
      }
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
    if (!isRepoNameValid(consumerRepo)) {
      for (const e of entries) {
        allFindings.push({ severity: SEVERITY.CRITICAL, contract: e.contract.id, code: 'REPO_INVALID', message: `consumidor declarado con nombre invalido: ${consumerRepo}`, file: e.fileName, repo: e.repoName, detail: consumerRepo });
      }
      continue;
    }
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
    // lstat anti-symlink sobre el archivo usage-index.json (DEC-40).
    let usageIsLink = false;
    try { usageIsLink = fsf.lstatSync(usagePath).isSymbolicLink(); } catch { usageIsLink = false; }
    if (usageIsLink) {
      for (const e of entries) {
        allFindings.push({ severity: SEVERITY.CRITICAL, contract: e.contract.id, code: 'USAGE_INDEX_INVALID', message: `usage-index.json es symlink/junction: ${consumerRepo}`, file: e.fileName, repo: e.repoName, detail: consumerRepo });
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
      // Stale: regenerar en memoria con los contratos del consumer y comparar (sin escribir) (W1).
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
      // BINDING_NO_USAGE (DEC-20).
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

  // NO_CONTRACTS a nivel ecosistema (DEC-25).
  if (allContracts.length === 0) {
    allFindings.push({ severity: SEVERITY.IMPORTANT, contract: '', code: 'NO_CONTRACTS', message: 'no se encontraron contratos JSON en el ecosistema', file: 'contracts', detail: relativePosix(cwd, root) });
  }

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
    ecosystem: relativePosix(cwd, root),
    contracts: allContracts.map((c) => ({ id: c.id, file: c.file, version: c.version, producers: c.producers, consumers: c.consumers, status: c.status, repo: c.repo })),
    findings: allFindings.map((f) => ({ severity: f.severity, repo: f.repo, contract: f.contract, code: f.code, message: f.message, file: f.file, detail: f.detail })),
    summary: { contracts: allContracts.length, critical, important, minor },
  };

  return { payload: out, exitCode };
}

function cmpStr(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
