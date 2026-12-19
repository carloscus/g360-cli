/**
 * @file contracts.js
 * @description Core puro de contratos de datos G360 v1 (JSON Schema / AJV).
 * Descubre, parsea, compila schemas y ejecuta chequeos deterministas offline.
 * Inyección de fs para tests unitarios con directorios temporales reales.
 * Sin dependencias nuevas: reusa ajv (ya en package.json) y fs-extra.
 */

import Ajv from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const JSON_POINTER_RE = /^(\/(?:[^/]|~0|~1)*)*$/;
const MAX_SAMPLE_BYTES = 2 * 1024 * 1024; // E3: >2 MB -> SAMPLE_TOO_LARGE

const dirname = path.dirname(fileURLToPath(import.meta.url));
const META_SCHEMA_PATH = path.join(dirname, '..', 'schemas', 'contract.schema.json');

const SEVERITY = { CRITICAL: 'critical', IMPORTANT: 'important', MINOR: 'minor' };

/**
 * Normaliza una ruta a POSIX relativa (/) para salida estable.
 * @param {string} p
 * @returns {string}
 */
function toPosixRel(p) {
  return p.split(path.sep).join('/');
}

/**
 * JSON Pointer RFC6901: parsea y resuelve contra un objeto.
 * Unescape orden: ~1 -> /, ~0 -> ~ (ese orden, RFC6901).
 * Soporta índices de array numéricos.
 * @param {string} pointer
 * @param {any} root
 * @returns {any} undefined si no resuelve o pointer inválido
 */
function resolveJsonPointer(pointer, root) {
  if (typeof pointer !== 'string' || !JSON_POINTER_RE.test(pointer)) return undefined;
  if (pointer === '') return root;
  const tokens = pointer.slice(1).split('/');
  let node = root;
  for (const raw of tokens) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(node)) {
      if (!/^\d+$/.test(key)) return undefined;
      const idx = Number(key);
      if (idx < 0 || idx >= node.length) return undefined;
      node = node[idx];
    } else if (node && typeof node === 'object') {
      if (!(key in node)) return undefined;
      node = node[key];
    } else {
      return undefined;
    }
  }
  return node;
}

/**
 * Crea una instancia AJV propia (no compartida con ui-check ni validate-assets).
 * validateFormats:false (E5). Refs solo internos (#/..., $defs).
 * @param {string} dialect '2020-12' | 'draft-07'
 * @returns {import('ajv').Ajv}
 */
function createAjv(dialect = '2020-12') {
  if (dialect === 'draft-07') {
    return new Ajv({ allErrors: true, validateFormats: false, strict: false });
  }
  return new Ajv2020({ allErrors: true, validateFormats: false, strict: false });
}

let metaSchemaCompiled = null;

/**
 * Compila (una sola vez) el meta-schema contract.schema.json con una instancia
 * propia de Ajv2020 (no se comparte con ui-check ni validate-assets).
 * @returns {import('ajv').ValidateFunction}
 */
function loadMetaSchema() {
  if (metaSchemaCompiled) return metaSchemaCompiled;
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  let schema;
  try {
    schema = JSON.parse(fs.readFileSync(META_SCHEMA_PATH, 'utf8'));
  } catch (err) {
    throw new Error(`no se pudo leer el meta-schema ${META_SCHEMA_PATH}: ${err.message}`);
  }
  // contract.schema.json declara draft-2020-12; registrar el meta-schema bajo
  // la clave exacta que usa su $schema (como hace validate-assets.js).
  const meta2020 = ajv.getSchema('https://json-schema.org/draft/2020-12/schema');
  ajv.addMetaSchema(meta2020.schema, 'http://json-schema.org/draft-2020-12/schema#');
  metaSchemaCompiled = ajv.compile(schema);
  return metaSchemaCompiled;
}

/**
 * Valida un envelope de contrato contra contract.schema.json (unica fuente de verdad).
 * @param {object} contract
 * @returns {{ok, error?}}
 */
function validateMetaSchema(contract) {
  try {
    const validate = loadMetaSchema();
    const valid = validate(contract);
    if (!valid) {
      const detalle = (validate.errors || [])
        .map((e) => `${e.instancePath || '(raíz)'} ${e.message}`)
        .join('; ');
      return { ok: false, error: `envelope invalido contra contract.schema.json: ${detalle}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Rechaza $ref externos o http(s)/file. Solo internos permitidos.
 * @param {any} schema
 * @returns {boolean} true si tiene ref externo
 */
function hasExternalRef(schema) {
  if (!schema || typeof schema !== 'object') return false;
  if (Array.isArray(schema)) {
    return schema.some(hasExternalRef);
  }
  if (schema.$ref && typeof schema.$ref === 'string') {
    const ref = schema.$ref;
    if (ref.startsWith('http://') || ref.startsWith('https://') || ref.startsWith('file://')) return true;
    if (!ref.startsWith('#')) return true; // cualquier ref que no sea interna (#/ o #/$defs/...)
  }
  for (const [, value] of Object.entries(schema)) {
    if (hasExternalRef(value)) return true;
  }
  return false;
}

/**
 * Resuelve y contiene una ruta dentro de un proyecto vía realpath.
 * Devuelve { ok, realPath, relPath, error }.
 * Rechaza symlinks/.. que escapen del proyecto.
 * @param {string} projectDir - ruta real del proyecto
 * @param {string} candidate - ruta relativa al proyecto
 * @param {import('fs-extra').FS} fsf
 */
export function containPath(projectDir, candidate, fsf) {
  try {
    const full = path.resolve(projectDir, candidate);
    let real;
    try {
      real = fsf.realpathSync(full);
    } catch {
      // Si no existe aún, validamos contención del ancestro existente
      real = full;
    }
    const projectReal = fsf.realpathSync(projectDir);
    const rel = path.relative(projectReal, real);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return { ok: false, realPath: null, relPath: null, error: 'escapes project' };
    }
    return { ok: true, realPath: real, relPath: toPosixRel(rel), error: null };
  } catch (err) {
    return { ok: false, realPath: null, relPath: null, error: err.message };
  }
}

/**
 * Lee un contrato y sus metadatos básicos.
 * @param {string} filePath
 * @param {import('fs-extra').FS} fsf
 * @returns {Promise<{ok, contract, error, raw}>}
 */
async function readContract(filePath, fsf) {
  let raw;
  try {
    raw = await fsf.readFile(filePath, 'utf8');
  } catch (err) {
    return { ok: false, contract: null, error: `no se puede leer ${filePath}: ${err.message}`, raw: null };
  }
  let contract;
  try {
    contract = JSON.parse(raw.replace(/^\uFEFF/, '')); // BOM tolerante (json-io)
  } catch (err) {
    return { ok: false, contract: null, error: `JSON inválido: ${err.message}`, raw };
  }
  return { ok: true, contract, error: null, raw };
}

/**
 * Descubre contratos en contracts/<id>.json de un proyecto.
 * @param {string} projectDir
 * @param {import('fs-extra').FS} fsf
 * @returns {Promise<{files: string[], error?}>}
 */
export async function discoverContracts(projectDir, fsf) {
  const contractsDir = path.join(projectDir, 'contracts');
  let exists;
  try {
    exists = await fsf.pathExists(contractsDir);
  } catch {
    exists = false;
  }
  if (!exists) return { files: [], error: null };
  let entries;
  try {
    entries = await fsf.readdir(contractsDir);
  } catch (err) {
    return { files: [], error: `contracts/ ilegible: ${err.message}` };
  }
  const files = entries
    .filter((e) => e.endsWith('.json'))
    .map((e) => path.join(contractsDir, e))
    .sort();
  return { files, error: null };
}

/**
 * Compila un schema (inline o ref) con AJV propio.
 * @param {object} contract
 * @param {string} projectDir
 * @param {import('fs-extra').FS} fsf
 * @returns {Promise<{ok, validate, error, schemaDialect, refResolved}>}
 */
async function compileSchema(contract, projectDir, fsf) {
  let dialect = contract.schemaDialect || '2020-12';
  let schema;
  let refResolved = null;
  if (contract.schemaRef) {
    const contained = containPath(projectDir, contract.schemaRef, fsf);
    if (!contained.ok) return { ok: false, validate: null, error: `PATH_ESCAPE: schemaRef fuera del proyecto: ${contract.schemaRef}`, schemaDialect: dialect, refResolved: null };
    refResolved = contained.relPath;
    let raw;
    try {
      raw = await fsf.readFile(contained.realPath, 'utf8');
    } catch (err) {
      return { ok: false, validate: null, error: `no se puede leer schemaRef ${contract.schemaRef}: ${err.message}`, schemaDialect: dialect, refResolved };
    }
    try {
      schema = JSON.parse(raw.replace(/^\uFEFF/, ''));
    } catch (err) {
      return { ok: false, validate: null, error: `schemaRef JSON inválido: ${err.message}`, schemaDialect: dialect, refResolved };
    }
    // Detectar $schema del schema cargado solo si el envelope no declara schemaDialect explícito (E5: el override explícito gana)
    if (!contract.schemaDialect && schema && schema.$schema && String(schema.$schema).includes('draft-07')) dialect = 'draft-07';
    // Ignorar $id y $schema (E5)
    delete schema.$id;
    delete schema.$schema;
    if (hasExternalRef(schema)) {
      return { ok: false, validate: null, error: 'SCHEMA_REF_EXTERNAL: $ref externo o http(s)/file no permitido', schemaDialect: dialect, refResolved };
    }
  } else if (contract.schema) {
    schema = contract.schema;
    // Detectar $schema del schema inline solo si no hay schemaDialect explícito (E5)
    if (!contract.schemaDialect && schema && schema.$schema && String(schema.$schema).includes('draft-07')) dialect = 'draft-07';
    delete schema.$id;
    delete schema.$schema;
    if (hasExternalRef(schema)) {
      return { ok: false, validate: null, error: 'SCHEMA_REF_EXTERNAL: $ref externo o http(s)/file no permitido', schemaDialect: dialect, refResolved: null };
    }
  } else {
    return { ok: false, validate: null, error: 'falta schema o schemaRef', schemaDialect: dialect, refResolved: null };
  }
  const ajv = createAjv(dialect);
  let validate;
  try {
    validate = ajv.compile(schema);
  } catch (err) {
    return { ok: false, validate: null, error: `schema no compila: ${err.message}`, schemaDialect: dialect, refResolved };
  }
  return { ok: true, validate, error: null, schemaDialect: dialect, refResolved };
}

/**
 * Ejecuta todos los chequeos de un contrato.
 * @param {object} contract
 * @param {string} filePath
 * @param {string} projectDir
 * @param {import('fs-extra').FS} fsf
 * @param {object} catalog { repos: {...} }
 * @returns {Promise<{contract, findings: array}>}
 */
async function checkContract(contract, filePath, projectDir, fsf, catalog) {
  const id = contract.id;
  const findings = [];
  const rel = toPosixRel(path.relative(projectDir, filePath));

  // ID_MISMATCH / DUP_ID
  const fileId = path.basename(filePath, '.json');
  if (id !== fileId) {
    findings.push({ severity: SEVERITY.IMPORTANT, contract: id, code: 'ID_MISMATCH', message: `id "${id}" != filename "${fileId}.json"`, file: rel, detail: '' });
  }
  // DUP_ID se reporta por contrato cuando hay colisión (se pasa mapa externo)

  // META_SCHEMA: validar el envelope contra contract.schema.json (unica fuente de verdad, E13/C6)
  const meta = validateMetaSchema(contract);
  if (!meta.ok) {
    findings.push({ severity: SEVERITY.CRITICAL, contract: id, code: 'META_SCHEMA', message: meta.error, file: rel, detail: '' });
    return { contract: { id, version: contract.version, producers: contract.producers || [], consumers: contract.consumers || [], status: contract.status || 'active' }, findings };
  }

  // SCHEMA_COMPILE + SCHEMA_REF_EXTERNAL
  const compiled = await compileSchema(contract, projectDir, fsf);
  if (!compiled.ok) {
    const code = compiled.error.startsWith('PATH_ESCAPE') ? 'PATH_ESCAPE' : compiled.error.startsWith('SCHEMA_REF_EXTERNAL') ? 'SCHEMA_REF_EXTERNAL' : 'SCHEMA_COMPILE';
    findings.push({ severity: SEVERITY.CRITICAL, contract: id, code, message: compiled.error, file: toPosixRel(path.relative(projectDir, filePath)), detail: compiled.refResolved || '', schemaDialect: compiled.schemaDialect });
    return { contract: { id, version: contract.version, producers: contract.producers || [], consumers: contract.consumers || [], status: contract.status || 'active' }, findings };
  }

  // UNKNOWN_REPO (minor, nunca gatea - E8)
  const repos = (catalog && catalog.repos) || {};
  for (const role of ['producers', 'consumers']) {
    for (const name of (contract[role] || [])) {
      if (!(name in repos)) {
        findings.push({ severity: SEVERITY.MINOR, contract: id, code: 'UNKNOWN_REPO', message: `repositorio desconocido en ${role}: ${name}`, file: toPosixRel(path.relative(projectDir, filePath)), detail: role });
      }
    }
  }

  // PATH_ESCAPE + SAMPLE chequeos
  for (const sample of contract.samples) {
    const contained = containPath(projectDir, sample, fsf);
    if (!contained.ok) {
      findings.push({ severity: SEVERITY.CRITICAL, contract: id, code: 'PATH_ESCAPE', message: `sample fuera del proyecto: ${sample}`, file: sample, detail: '' });
      continue;
    }
    let exists;
    try { exists = await fsf.pathExists(contained.realPath); } catch { exists = false; }
    if (!exists) {
      findings.push({ severity: SEVERITY.IMPORTANT, contract: id, code: 'SAMPLE_MISSING', message: `muestra no existe: ${sample}`, file: contained.relPath, detail: '' });
      continue;
    }
    let stat;
    try { stat = await fsf.stat(contained.realPath); } catch { stat = null; }
    if (stat && stat.size > MAX_SAMPLE_BYTES) {
      findings.push({ severity: SEVERITY.IMPORTANT, contract: id, code: 'SAMPLE_TOO_LARGE', message: `muestra supera 2 MB: ${sample}`, file: contained.relPath, detail: `tamaño ${stat.size} bytes` });
      continue;
    }
    // parse + validar contra schema
    let raw;
    try { raw = await fsf.readFile(contained.realPath, 'utf8'); } catch (err) {
      findings.push({ severity: SEVERITY.IMPORTANT, contract: id, code: 'SAMPLE_INVALID', message: `no se puede leer muestra: ${sample}`, file: contained.relPath, detail: err.message });
      continue;
    }
    let data;
    try { data = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch (err) {
      findings.push({ severity: SEVERITY.CRITICAL, contract: id, code: 'SAMPLE_INVALID', message: `muestra JSON inválido: ${sample}`, file: contained.relPath, detail: err.message });
      continue;
    }
    const valid = compiled.validate(data);
    if (!valid) {
      const detail = (compiled.validate.errors || []).map((e) => `${e.instancePath || '(raíz)'} ${e.message}`).join('; ');
      findings.push({ severity: SEVERITY.CRITICAL, contract: id, code: 'SAMPLE_INVALID', message: `muestra no valida contra el schema: ${sample}`, file: contained.relPath, detail });
    }

    // SAMPLE_VERSION drift
    if (contract.dataVersionPointer) {
      const value = resolveJsonPointer(contract.dataVersionPointer, data);
      if (value === undefined || String(value) !== String(contract.version)) {
        findings.push({ severity: SEVERITY.CRITICAL, contract: id, code: 'SAMPLE_VERSION', message: `dataVersionPointer ${contract.dataVersionPointer} != version ${contract.version} en ${sample}`, file: contained.relPath, detail: `valor=${JSON.stringify(value)}` });
      }
    }
  }

  return {
    contract: { id, version: contract.version, producers: contract.producers || [], consumers: contract.consumers || [], status: contract.status || 'active' },
    findings,
  };
}

/**
 * Ejecuta check sobre un proyecto.
 * @param {string} projectDir
 * @param {object} options { strict, catalog }
 * @param {import('fs-extra').FS} fsf
 * @returns {Promise<{project, contracts, findings, summary, exitCode}>}
 */
export async function checkProject(projectDir, options = {}, fsf = fs) {
  const strict = !!options.strict;
  const catalog = options.catalog || { repos: {} };
  const realProject = path.resolve(projectDir);
  const contracts = [];
  const findings = [];

  let projectExists;
  try { projectExists = await fsf.pathExists(realProject); } catch { projectExists = false; }
  if (!projectExists) {
    return { project: realProject, contracts, findings, summary: { contracts: 0, critical: 0, important: 0, minor: 0 }, exitCode: 2 };
  }

  const discovery = await discoverContracts(realProject, fsf);

  if (discovery.error) {
    return { project: realProject, contracts, findings, summary: { contracts: 0, critical: 0, important: 0, minor: 0 }, exitCode: 2 };
  }

  // Mapa de ids para DUP_ID
  const idToFiles = new Map();
  for (const file of discovery.files) {
    let parsed;
    try { parsed = JSON.parse((await fsf.readFile(file, 'utf8')).replace(/^\uFEFF/, '')); } catch { parsed = null; }
    const id = (parsed && parsed.id) ? parsed.id : path.basename(file, '.json');
    if (!idToFiles.has(id)) idToFiles.set(id, []);
    idToFiles.get(id).push(file);
  }

  for (const file of discovery.files) {
    const read = await readContract(file, fsf);
    if (!read.ok) {
      findings.push({ severity: SEVERITY.CRITICAL, contract: path.basename(file, '.json'), code: 'CONTRACT_PARSE', message: read.error, file: toPosixRel(path.relative(realProject, file)), detail: '' });
      contracts.push({ id: path.basename(file, '.json'), file: toPosixRel(path.relative(realProject, file)), version: '', producers: [], consumers: [], status: 'fail' });
      continue;
    }
    const contract = read.contract;
    // DUP_ID (guardar id undefined para no romper con contrato sin id, C2)
    const cid = contract.id;
    if (cid && idToFiles.get(cid)?.length > 1) {
      findings.push({ severity: SEVERITY.CRITICAL, contract: cid, code: 'DUP_ID', message: `id duplicado "${cid}" en ${idToFiles.get(cid).length} archivos`, file: toPosixRel(path.relative(realProject, file)), detail: idToFiles.get(cid).map(f => path.basename(f)).join(', ') });
    }
    const result = await checkContract(contract, file, realProject, fsf, catalog);
    // Unir findings de checkContract (incluye ID_MISMATCH)
    for (const f of result.findings) findings.push(f);
    const hasCritical = result.findings.some((f) => f.severity === SEVERITY.CRITICAL);
    const hasImportant = result.findings.some((f) => f.severity === SEVERITY.IMPORTANT);
    contracts.push({
      id: contract.id ?? path.basename(file, '.json'),
      file: toPosixRel(path.relative(realProject, file)),
      version: contract.version,
      producers: contract.producers || [],
      consumers: contract.consumers || [],
      status: (hasCritical || (strict && hasImportant)) ? 'fail' : 'ok',
    });
  }

  // NO_CONTRACTS solo con --strict
  if (discovery.files.length === 0 && strict) {
    findings.push({ severity: SEVERITY.IMPORTANT, contract: '', code: 'NO_CONTRACTS', message: 'no existe contracts/ en el proyecto', file: 'contracts', detail: '' });
  }

  const critical = findings.filter((f) => f.severity === SEVERITY.CRITICAL).length;
  const important = findings.filter((f) => f.severity === SEVERITY.IMPORTANT).length;
  const minor = findings.filter((f) => f.severity === SEVERITY.MINOR).length;
  const exitCode = critical > 0 || (strict && important > 0) ? 1 : 0;

  // Ordenar determinista
  findings.sort((a, b) => {
    const sevOrder = { critical: 0, important: 1, minor: 2 };
    const d = sevOrder[a.severity] - sevOrder[b.severity];
    if (d !== 0) return d;
    return (a.contract || '').localeCompare(b.contract || '') || (a.code || '').localeCompare(b.code || '');
  });
  contracts.sort((a, b) => String(a.id ?? '').localeCompare(String(b.id ?? '')));

  return {
    project: realProject,
    contracts,
    findings,
    summary: { contracts: contracts.length, critical, important, minor },
    exitCode,
  };
}

/**
 * Valida un dato contra un contrato en memoria (sin tocar disco excepto schemaRef del contrato).
 * @param {string} projectDir
 * @param {string} contractId
 * @param {any} data
 * @param {import('fs-extra').FS} fsf
 * @param {object} catalog
 * @returns {Promise<{valid, errors, contract?}>}
 */
export async function validateData(projectDir, contractId, data, fsf = fs, catalog = { repos: {} }) {
  const realProject = path.resolve(projectDir);
  const discovery = await discoverContracts(realProject, fsf);
  const errors = [];
  let found = null;
  for (const file of discovery.files) {
    const read = await readContract(file, fsf);
    if (!read.ok) continue;
    if (read.contract.id === contractId) {
      found = read.contract;
      const fileRel = toPosixRel(path.relative(realProject, file));
      const compiled = await compileSchema(found, realProject, fsf);
      if (!compiled.ok) {
        errors.push({ code: compiled.error.startsWith('PATH_ESCAPE') ? 'PATH_ESCAPE' : compiled.error.startsWith('SCHEMA_REF_EXTERNAL') ? 'SCHEMA_REF_EXTERNAL' : 'SCHEMA_COMPILE', message: compiled.error });
        return { valid: false, errors, contract: { id: contractId, file: fileRel } };
      }
      const valid = compiled.validate(data);
      if (!valid) {
        errors.push(...(compiled.validate.errors || []).map((e) => ({ code: 'DATA_INVALID', message: `${e.instancePath || '(raíz)'} ${e.message}` })));
      }
      return { valid: errors.length === 0, errors, contract: { id: contractId, file: fileRel } };
    }
  }
  errors.push({ code: 'CONTRACT_NOT_FOUND', message: `contrato no encontrado: ${contractId}` });
  return { valid: false, errors };
}

/**
 * Crea un archivo contracts/<id>.json (init). Escritura atómica O_EXCL.
 * @param {string} projectDir
 * @param {string} id
 * @param {object} options { force, dryRun }
 * @param {import('fs-extra').FS} fsf
 * @returns {Promise<{ok, wrote, dryRun, error, filePath}>}
 */
export async function initContract(projectDir, id, options = {}, fsf = fs) {
  const force = !!options.force;
  const dryRun = !!options.dryRun;
  if (!KEBAB_RE.test(id)) {
    return { ok: false, wrote: false, dryRun, error: 'id debe ser kebab-case (a-z, 0-9, guiones)', filePath: null };
  }
  const realProject = path.resolve(projectDir);
  const contractsDir = path.join(realProject, 'contracts');
  const filePath = path.join(contractsDir, `${id}.json`);
  let exists;
  try { exists = await fsf.pathExists(filePath); } catch { exists = false; }
  if (exists && !force) {
    return { ok: false, wrote: false, dryRun, error: `ya existe ${filePath}; usa --force`, filePath };
  }
  const contract = {
    schemaVersion: '1.0.0',
    id,
    version: '0.1.0',
    title: `Contrato ${id}`,
    kind: 'json',
    schema: { type: 'object' },
    samples: [`contracts/${id}.sample.json`],
    producers: ['por-definir'],
    consumers: [],
    status: 'active',
  };
  if (dryRun) return { ok: true, wrote: false, dryRun: true, error: null, filePath };
  try {
    await fsf.mkdirp(contractsDir);
    const fd = await fsf.open(filePath, 'wx'); // O_EXCL
    await fsf.writeFile(fd, JSON.stringify(contract, null, 2) + '\n');
    await fsf.close(fd);
  } catch (err) {
    if (err.code === 'EEXIST') return { ok: false, wrote: false, dryRun, error: `ya existe ${filePath}`, filePath };
    return { ok: false, wrote: false, dryRun, error: err.message, filePath };
  }
  return { ok: true, wrote: true, dryRun: false, error: null, filePath };
}
