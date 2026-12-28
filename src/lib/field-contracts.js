/**
 * @file src/lib/field-contracts.js
 * @description Core puro del contrato de campo G360 v1.1.0 (Q-026a).
 * Validación semántica proveedor->consumidor, resolución de campos (resolveField),
 * índice de alias, contención de rutas (DEC-15) y generación de usage-index.
 * Inyectable: recibe `fs` donde necesita I/O; las funciones de resolución son puras.
 * Sin I/O implícito. Sin dependencias nuevas (reusa fs-extra y crypto de Node).
 */

import fs from 'fs-extra';
import path from 'path';
import crypto from 'crypto';

const SEVERITY = { CRITICAL: 'critical', IMPORTANT: 'important', MINOR: 'minor' };

const LIMITS = {
  CONTRACT_MAX_BYTES: 512 * 1024,          // 512 KiB
  ARTIFACT_MAX_BYTES: 20 * 1024 * 1024,    // 20 MiB
  ALIAS_INDEX_MAX_BYTES: 1 * 1024 * 1024,  // 1 MiB
  FIELDS_MAX: 200,
  ALIASES_PER_FIELD_MAX: 50,
  CONSUMERS_MAX: 50,
  BINDINGS_PER_CONSUMER_MAX: 200,
  SCAN_FILE_MAX_BYTES: 1 * 1024 * 1024,    // 1 MiB
  SCAN_TOTAL_MAX_BYTES: 64 * 1024 * 1024,  // 64 MiB
  SCAN_FILES_MAX: 20000,
};

const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const FIELD_NAME_RE = /^[a-z][a-z0-9_]*$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const JSON_POINTER_RE = /^(\/(?:[^/]|~0|~1)*)*$/;
const BINDING_KINDS = new Set(['sql-table', 'sql-column', 'json-pointer', 'cache-key']);
const DOT_OR_DOTDOT = new Set(['.', '..']);

// ---------------------------------------------------------------------------
// Normalización de campos (parity g360-master-data/scripts/contratos.py:43-55, DEC-10)
// string; quitar BOM; NBSP -> espacio; NFKD; quitar marcas combinantes;
// colapsar whitespace a un espacio; trim; uppercase.
// ---------------------------------------------------------------------------
export function normalizeField(input) {
  if (typeof input !== 'string') return input;
  let s = input.replace(/\uFEFF/g, ''); // BOM
  s = s.replace(/\u00A0/g, ' '); // NBSP -> espacio
  s = s.normalize('NFKD');
  s = s.replace(/\p{M}/gu, ''); // marcas combinantes
  s = s.replace(/\s+/g, ' '); // colapsar whitespace
  s = s.trim();
  return s.toUpperCase();
}

// ---------------------------------------------------------------------------
// JSON Pointer RFC6901 (puro, sin I/O). Duplicado de contracts.js para no
// depender de su API privada; mismo comportamiento.
// ---------------------------------------------------------------------------
export function resolveJsonPointer(pointer, root) {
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

// ---------------------------------------------------------------------------
// Índice de alias (aliasIndex). Lookup construido una vez por índice.
// ---------------------------------------------------------------------------
const _lookupCache = new WeakMap();

function buildAliasLookup(aliasIndex) {
  const lookup = new Map();
  let ambiguous = false;
  const fields = Array.isArray(aliasIndex.fields) ? aliasIndex.fields : [];
  for (const field of fields) {
    const canon = field && field.canonical;
    if (typeof canon !== 'string') continue;
    const nCanon = normalizeField(canon);
    const entry = { canonical: canon, type: field.type, required: !!field.required };
    const existing = lookup.get(nCanon);
    if (existing && existing.canonical !== canon) ambiguous = true; // dos canóns iguales normalizados
    lookup.set(nCanon, entry);
    for (const alias of (Array.isArray(field.aliases) ? field.aliases : [])) {
      if (typeof alias !== 'string') continue;
      const n = normalizeField(alias);
      const ex2 = lookup.get(n);
      if (ex2 && ex2.canonical !== canon) ambiguous = true; // alias choca con canónico/alias ajeno
      lookup.set(n, entry);
    }
  }
  return { lookup, ambiguous };
}

/**
 * Resuelve un valor de entrada contra el índice de alias.
 * Puro (sin I/O). Devuelve { canonical, type, required } | null.
 * @param {object} aliasIndex - { schemaVersion, contractVersion, fields: [{canonical, aliases, type, required}] }
 * @param {string} input
 * @returns {{canonical, type, required}|null}
 */
export function resolveField(aliasIndex, input) {
  if (!aliasIndex || typeof aliasIndex !== 'object') return null;
  if (typeof input !== 'string') return null;
  let lookup = _lookupCache.get(aliasIndex);
  if (!lookup) {
    const built = buildAliasLookup(aliasIndex);
    lookup = built.lookup;
    _lookupCache.set(aliasIndex, lookup);
  }
  const n = normalizeField(input);
  return lookup.get(n) || null;
}

/**
 * Detecta ambigüedad en un índice de alias (ALIAS_AMBIGUOUS).
 * @returns {{ambiguous: boolean, fields: number}}
 */
export function aliasIndexAmbiguous(aliasIndex) {
  if (!aliasIndex || !Array.isArray(aliasIndex.fields)) return { ambiguous: false, fields: 0 };
  return { ambiguous: buildAliasLookup(aliasIndex).ambiguous, fields: aliasIndex.fields.length };
}

// ---------------------------------------------------------------------------
// Utilidades de filesystem con cotas anti-DoS (stat-before-read, DEC-16)
// ---------------------------------------------------------------------------
async function statSize(filePath, fsf) {
  try {
    const st = await fsf.stat(filePath);
    return { ok: true, size: st.size };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function readFileLimited(filePath, maxBytes, fsf) {
  const stat = await statSize(filePath, fsf);
  if (!stat.ok) return { ok: false, error: 'stat', detail: stat.error };
  if (stat.size > maxBytes) return { ok: false, error: 'tooLarge', size: stat.size };
  let raw;
  try { raw = await fsf.readFile(filePath, 'utf8'); } catch (err) { return { ok: false, error: 'read', detail: err.message }; }
  return { ok: true, data: raw, size: stat.size };
}

function sha256Hex(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function isSymbolic(filePath, fsf) {
  try { return fsf.lstatSync(filePath).isSymbolicLink(); } catch { return false; }
}

/**
 * Duplicado local de `containPath` de contracts.js (se duplica a propósito para
 * evitar dependencia circular: field-contracts no importa de contracts).
 * Resuelve y contiene una ruta dentro de un proyecto vía realpath.
 */
function containPath(projectDir, candidate, fsf) {
  try {
    const full = path.resolve(projectDir, candidate);
    let real;
    try {
      real = fsf.realpathSync(full);
    } catch {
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
 * Resuelve `candidate` dentro de `repoDir` con contención y rechaza
 * symlinks/junctions en el objetivo (DEC-15, W3).
 * Hace lstat sobre el CANDIDATO antes de realpath para detectar symlink/junction
 * incluso cuando el target apunta dentro del repo (realpath lo disimularía).
 */
function resolveRepoPath(repoDir, candidate, fsf) {
  const full = path.resolve(repoDir, candidate);
  try {
    if (fsf.lstatSync(full).isSymbolicLink()) {
      return { ok: false, realPath: null, relPath: null, error: 'symlink/junction' };
    }
  } catch {
    // candidato inexistente: se maneja en containPath/lectura posterior
  }
  const contained = containPath(repoDir, candidate, fsf);
  if (!contained.ok) return contained;
  return contained;
}

/**
 * Resuelve y valida el aliasIndex declarado en producerRef.aliasIndex.
 * Contención + lstat (no symlink) + tamaño + sha256 (si se declara) + parse JSON.
 * Devuelve { ok, aliasIndex, error, findings }.
 * @param {string} repoDir
 * @param {object} aliasIndexRef { path, sha256? }
 * @param {import('fs-extra').FS} fsf
 */
export async function resolveAliasIndex(repoDir, aliasIndexRef, fsf = fs) {
  const findings = [];
  if (!aliasIndexRef || typeof aliasIndexRef !== 'object' || Array.isArray(aliasIndexRef) || !aliasIndexRef.path) {
    return { ok: false, aliasIndex: null, error: 'producerRef.aliasIndex.path ausente', findings };
  }
  const contained = resolveRepoPath(repoDir, aliasIndexRef.path, fsf);
  if (!contained.ok) {
    return { ok: false, aliasIndex: null, error: `aliasIndex fuera del repositorio o inválido: ${aliasIndexRef.path}`, findings };
  }
  const stat = await statSize(contained.realPath, fsf);
  if (!stat.ok) {
    return { ok: false, aliasIndex: null, error: `índice de alias no existe: ${aliasIndexRef.path}`, findings };
  }
  if (stat.size > LIMITS.ALIAS_INDEX_MAX_BYTES) {
    return { ok: false, aliasIndex: null, error: `índice de alias supera 1 MiB: ${aliasIndexRef.path}`, findings: [...findings, { severity: SEVERITY.CRITICAL, code: 'ALIAS_INDEX_TOO_LARGE', message: `índice de alias supera 1 MiB: ${aliasIndexRef.path}`, detail: `tamaño ${stat.size} bytes` }] };
  }
  const read = await readFileLimited(contained.realPath, LIMITS.ALIAS_INDEX_MAX_BYTES, fsf);
  if (!read.ok) {
    return { ok: false, aliasIndex: null, error: `no se puede leer índice de alias: ${aliasIndexRef.path}`, findings };
  }
  let parsed;
  try { parsed = JSON.parse(read.data.replace(/^\uFEFF/, '')); } catch {
    return { ok: false, aliasIndex: null, error: `índice de alias JSON corrupto: ${aliasIndexRef.path}`, findings };
  }
  if (aliasIndexRef.sha256 && SHA256_RE.test(aliasIndexRef.sha256)) {
    const actual = sha256Hex(read.data);
    if (actual !== aliasIndexRef.sha256) {
      return { ok: false, aliasIndex: null, error: `hash del índice de alias no coincide: ${aliasIndexRef.path}`, findings };
    }
  }
  return { ok: true, aliasIndex: parsed, error: null, findings };
}

export function isRepoNameValid(name) {
  return typeof name === 'string' && name.length > 0 && !DOT_OR_DOTDOT.has(name) && REPO_RE.test(name);
}

function toPosixRel(p) {
  return p.split(path.sep).join('/');
}

function finding(severity, code, message, file, detail) {
  return { severity, contract: undefined, code, message: message || '', file: file || '', detail: detail || '' };
}

// ---------------------------------------------------------------------------
// Validación semántica de un contrato 1.1.0.
// options: { fs, repoDir, repoName, contractFile }
// ---------------------------------------------------------------------------
export async function checkFieldContract(contract, options = {}) {
  const fsf = options.fs || fs;
  const repoDir = options.repoDir || process.cwd();
  const repoName = options.repoName || '';
  const contractFile = options.contractFile || '';
  const findings = [];
  const id = contract.id || '';
  const relFile = contractFile ? toPosixRel(path.relative(repoDir, contractFile)) : '';

  const push = (severity, code, message, file, detail) =>
    findings.push({ severity, contract: id, code, message, file: file || relFile, detail: detail || '' });

  // Cot del contrato (stat-before-read, DEC-16) -> CONTRACT_TOO_LARGE se aplica
  // en el caller (checkProject) que ya leyó el archivo; aquí validamos tamaño si
  // se pasa el raw. Se deja para el caller.

  // --- producerRef ---
  const producerRef = contract.producerRef;
  if (!producerRef || typeof producerRef !== 'object' || Array.isArray(producerRef)) {
    push(SEVERITY.CRITICAL, 'PRODUCER_REF_MISSING', 'producerRef ausente o inválido');
  } else {
    const requiredRef = ['repo', 'path', 'script', 'contractVersionPointer', 'aliasIndex'];
    for (const k of requiredRef) {
      if (!(k in producerRef)) {
        push(SEVERITY.CRITICAL, 'PRODUCER_REF_MISSING', `producerRef falta campo requerido: ${k}`);
      }
    }
    if (producerRef.contractVersionPointer !== '/metadata/contract_version') {
      push(SEVERITY.CRITICAL, 'PRODUCER_REF_MISSING', 'producerRef.contractVersionPointer debe ser "/metadata/contract_version"');
    }
    // self-reference y contención de producerRef.path
    if (producerRef.path === path.basename(contractFile) || String(producerRef.path) === 'usage-index.json') {
      push(SEVERITY.CRITICAL, 'PRODUCER_REF_MISSING', 'producerRef.path no puede ser el propio contrato ni el usage-index');
    }
    if (producerRef.path && typeof producerRef.path === 'string') {
      const contained = resolveRepoPath(repoDir, producerRef.path, fsf);
      if (!contained.ok || isSymbolic(contained.realPath, fsf)) {
        push(SEVERITY.CRITICAL, 'PRODUCER_REF_MISSING', `producerRef.path fuera del repositorio o inválido: ${producerRef.path}`);
      }
    }
  }

  // --- PRODUCERS_MISMATCH: producers[0] === producerRef.repo ---
  const producers = Array.isArray(contract.producers) ? contract.producers : [];
  if (producerRef && producerRef.repo && producers.length > 0) {
    if (String(producers[0]) !== String(producerRef.repo)) {
      push(SEVERITY.CRITICAL, 'PRODUCERS_MISMATCH', `producers[0] "${producers[0]}" != producerRef.repo "${producerRef.repo}"`);
    }
  }

  // --- artifactRef ---
  const artifactRef = contract.artifactRef;
  let artifactData = null;
  if (!artifactRef || typeof artifactRef !== 'object' || Array.isArray(artifactRef)) {
    push(SEVERITY.CRITICAL, 'ARTIFACT_MISSING', 'artifactRef ausente o inválido');
  } else {
    const requiredArt = ['path', 'sha256', 'itemsPointer'];
    for (const k of requiredArt) {
      if (!(k in artifactRef)) push(SEVERITY.CRITICAL, 'ARTIFACT_MISSING', `artifactRef falta campo requerido: ${k}`);
    }
    // self-reference
    if (artifactRef.path === path.basename(contractFile) || String(artifactRef.path) === 'usage-index.json') {
      push(SEVERITY.CRITICAL, 'ARTIFACT_POINTER_INVALID', 'artifactRef.path no puede ser el propio contrato ni el usage-index');
    }
    // contención + no symlink + existe
    if (artifactRef.path && typeof artifactRef.path === 'string') {
      const contained = resolveRepoPath(repoDir, artifactRef.path, fsf);
      if (!contained.ok) {
        push(SEVERITY.CRITICAL, 'ARTIFACT_MISSING', `artifactRef.path fuera del repositorio o inválido: ${artifactRef.path}`);
      } else if (isSymbolic(contained.realPath, fsf)) {
        push(SEVERITY.CRITICAL, 'ARTIFACT_MISSING', `artifactRef.path es symlink/junction: ${artifactRef.path}`);
      } else {
        const stat = await statSize(contained.realPath, fsf);
        if (!stat.ok) {
          push(SEVERITY.CRITICAL, 'ARTIFACT_MISSING', `artefacto no existe: ${artifactRef.path}`);
        } else {
          // tamaño anti-DoS antes de leer
          if (stat.size > LIMITS.ARTIFACT_MAX_BYTES) {
            push(SEVERITY.CRITICAL, 'ARTIFACT_TOO_LARGE', `artefacto supera 20 MiB: ${artifactRef.path}`, artifactRef.path, `tamaño ${stat.size} bytes`);
          } else {
            const read = await readFileLimited(contained.realPath, LIMITS.ARTIFACT_MAX_BYTES, fsf);
            if (!read.ok) {
              push(SEVERITY.CRITICAL, 'ARTIFACT_MISSING', `no se puede leer artefacto: ${artifactRef.path}`, artifactRef.path, read.detail);
            } else {
              artifactData = read.data;
              // hash
              if (artifactRef.sha256 && SHA256_RE.test(artifactRef.sha256)) {
                const actual = sha256Hex(read.data);
                if (actual !== artifactRef.sha256) {
                  push(SEVERITY.CRITICAL, 'ARTIFACT_HASH_MISMATCH', `hash del artefacto no coincide: ${artifactRef.path}`, artifactRef.path, `esperado=${artifactRef.sha256} actual=${actual}`);
                }
              }
            }
          }
        }
      }
    }
  }

  // --- contractVersionPointer / itemsPointer sobre el artefacto ---
  let parsedArtifact = null;
  if (artifactData) {
    try { parsedArtifact = JSON.parse(artifactData.replace(/^\uFEFF/, '')); } catch {
      parsedArtifact = null;
      push(SEVERITY.CRITICAL, 'ARTIFACT_POINTER_INVALID', 'artefacto JSON inválido');
    }
    if (parsedArtifact) {
      const cvp = producerRef && producerRef.contractVersionPointer;
      if (cvp) {
        const val = resolveJsonPointer(cvp, parsedArtifact);
        if (val === undefined || String(val) !== String(contract.version)) {
          push(SEVERITY.CRITICAL, 'ARTIFACT_VERSION_MISMATCH', `contractVersionPointer ${cvp} != version ${contract.version}`);
        }
      }
      const ip = artifactRef && artifactRef.itemsPointer;
      if (typeof ip === 'string') {
        const items = resolveJsonPointer(ip, parsedArtifact);
        if (items === undefined || !Array.isArray(items)) {
          push(SEVERITY.CRITICAL, 'ARTIFACT_POINTER_INVALID', `itemsPointer "${ip}" no resuelve a una lista`);
        }
      }
    }
  }

  // --- aliasIndex (vive en producerRef.aliasIndex: {path, sha256}; el archivo
  // contiene {schemaVersion, contractVersion, fields:[{canonical,aliases,type,required}]}) ---
  const aliasIndexRef = (contract.producerRef && typeof contract.producerRef === 'object') ? contract.producerRef.aliasIndex : undefined;
  let aliasData = null;
  if (!aliasIndexRef || typeof aliasIndexRef !== 'object' || Array.isArray(aliasIndexRef)) {
    push(SEVERITY.CRITICAL, 'ALIAS_INDEX_MISSING', 'producerRef.aliasIndex ausente o inválido');
  } else {
    if (!aliasIndexRef.path) push(SEVERITY.CRITICAL, 'ALIAS_INDEX_MISSING', 'producerRef.aliasIndex.path ausente');
    if (aliasIndexRef.path === path.basename(contractFile) || String(aliasIndexRef.path) === 'usage-index.json') {
      push(SEVERITY.CRITICAL, 'PRODUCER_REF_MISSING', 'producerRef.aliasIndex.path no puede ser el propio contrato ni el usage-index');
    }
    // contención + tamaño + hash (se lee el archivo para obtener contractVersion y fields)
    if (aliasIndexRef.path && typeof aliasIndexRef.path === 'string') {
      const contained = resolveRepoPath(repoDir, aliasIndexRef.path, fsf);
      if (!contained.ok || isSymbolic(contained.realPath, fsf)) {
        push(SEVERITY.CRITICAL, 'ALIAS_INDEX_MISSING', `producerRef.aliasIndex.path fuera del repositorio o inválido: ${aliasIndexRef.path}`);
      } else {
        const stat = await statSize(contained.realPath, fsf);
        if (!stat.ok) {
          push(SEVERITY.CRITICAL, 'ALIAS_INDEX_MISSING', `índice de alias no existe: ${aliasIndexRef.path}`);
        } else {
          if (stat.size > LIMITS.ALIAS_INDEX_MAX_BYTES) {
            push(SEVERITY.CRITICAL, 'ALIAS_INDEX_TOO_LARGE', `índice de alias supera 1 MiB: ${aliasIndexRef.path}`, aliasIndexRef.path, `tamaño ${stat.size} bytes`);
          } else {
            const read = await readFileLimited(contained.realPath, LIMITS.ALIAS_INDEX_MAX_BYTES, fsf);
            if (!read.ok) {
              push(SEVERITY.CRITICAL, 'ALIAS_INDEX_MISSING', `no se puede leer índice de alias: ${aliasIndexRef.path}`, aliasIndexRef.path, read.detail);
            } else {
              aliasData = read.data;
              if (aliasIndexRef.sha256 && SHA256_RE.test(aliasIndexRef.sha256)) {
                const actual = sha256Hex(read.data);
                if (actual !== aliasIndexRef.sha256) {
                  push(SEVERITY.CRITICAL, 'ALIAS_INDEX_HASH_MISMATCH', `hash del índice de alias no coincide: ${aliasIndexRef.path}`, aliasIndexRef.path, `esperado=${aliasIndexRef.sha256} actual=${actual}`);
                }
              }
            }
          }
        }
      }
    }
  }

  // --- aliasIndex parseado para resoluciones de campo ---
  let aliasIndexParsed = null;
  if (aliasData) {
    try { aliasIndexParsed = JSON.parse(aliasData.replace(/^\uFEFF/, '')); } catch {
      push(SEVERITY.CRITICAL, 'ALIAS_INDEX_INVALID', 'índice de alias JSON corrupto');
    }
  }
  // ALIAS_VERSION_MISMATCH: contractVersion del índice (si lo trae) vs contract.version
  if (aliasIndexParsed && aliasIndexParsed.contractVersion !== undefined && String(aliasIndexParsed.contractVersion) !== String(contract.version)) {
    push(SEVERITY.CRITICAL, 'ALIAS_VERSION_MISMATCH', `aliasIndex.contractVersion != contract.version`);
  }
  // ambigüedad y cotas del índice parseado (DEC-10/DEC-16: aliases por campo ≤ 50)
  if (aliasIndexParsed) {
    const amb = aliasIndexAmbiguous(aliasIndexParsed);
    if (amb.ambiguous) push(SEVERITY.CRITICAL, 'ALIAS_AMBIGUOUS', 'índice de alias ambiguo (canónigos/alias colisionan tras normalizar)');
    if (Array.isArray(aliasIndexParsed.fields)) {
      for (const f of aliasIndexParsed.fields) {
        if (Array.isArray(f.aliases) && f.aliases.length > LIMITS.ALIASES_PER_FIELD_MAX) {
          push(SEVERITY.CRITICAL, 'LIMIT_EXCEEDED', `aliasIndex field "${f.canonical || ''}" supera ${LIMITS.ALIASES_PER_FIELD_MAX} aliases`);
        }
      }
    }
  }

  // --- fields estructura + ALIAS_FIELD_MISSING + límites ---
  const fields = contract.fields || {};
  const fieldNames = Object.keys(fields);
  if (fieldNames.length > LIMITS.FIELDS_MAX) {
    push(SEVERITY.CRITICAL, 'LIMIT_EXCEEDED', `fields supera ${LIMITS.FIELDS_MAX}`);
  }
  const aliasCanonicals = new Set();
  const aliasByCanon = new Map(); // normalized canonical -> {canonical, type, required}
  if (aliasIndexParsed && Array.isArray(aliasIndexParsed.fields)) {
    for (const f of aliasIndexParsed.fields) {
      if (typeof f.canonical === 'string') {
        const n = normalizeField(f.canonical);
        aliasCanonicals.add(n);
        aliasByCanon.set(n, f);
      }
    }
  }
  for (const fname of fieldNames) {
    if (!FIELD_NAME_RE.test(fname)) {
      push(SEVERITY.CRITICAL, 'LIMIT_EXCEEDED', `nombre de campo inválido: ${fname}`);
      continue;
    }
    const fdef = fields[fname];
    if (!fdef || typeof fdef !== 'object' || Array.isArray(fdef)) {
      push(SEVERITY.CRITICAL, 'LIMIT_EXCEEDED', `definición de campo inválida: ${fname}`);
      continue;
    }
    if (typeof fdef.pointer !== 'string') push(SEVERITY.CRITICAL, 'LIMIT_EXCEEDED', `campo ${fname} falta pointer`);
    if (typeof fdef.required !== 'boolean') push(SEVERITY.CRITICAL, 'LIMIT_EXCEEDED', `campo ${fname} falta required`);
    // ALIAS_FIELD_MISSING: canonical del campo (nombre normalizado) debe estar en aliasIndex.fields[].canonical
    const canon = normalizeField(fdef.canonical || fname);
    if (!aliasCanonicals.has(canon)) {
      push(SEVERITY.CRITICAL, 'ALIAS_FIELD_MISSING', `canonical del campo ${fname} no está en aliasIndex: ${fdef.canonical || fname}`);
    }
  }

  // --- consumers ---
  const consumers = Array.isArray(contract.consumers) ? contract.consumers : [];
  if (consumers.length > LIMITS.CONSUMERS_MAX) {
    push(SEVERITY.CRITICAL, 'LIMIT_EXCEEDED', `consumers supera ${LIMITS.CONSUMERS_MAX}`);
  }
  for (const consumer of consumers) {
    if (!consumer || typeof consumer !== 'object') continue;
    if (consumer.expectsVersion !== undefined && String(consumer.expectsVersion) !== String(contract.version)) {
      push(SEVERITY.CRITICAL, 'CONSUMER_VERSION_MISMATCH', `consumer ${consumer.repo || ''} expectsVersion ${consumer.expectsVersion} != contract.version ${contract.version}`);
    }
    const bindings = consumer.bindings || {};
    const bindingKeys = Object.keys(bindings);
    if (bindingKeys.length > LIMITS.BINDINGS_PER_CONSUMER_MAX) {
      push(SEVERITY.CRITICAL, 'LIMIT_EXCEEDED', `bindings del consumer ${consumer.repo || ''} supera ${LIMITS.BINDINGS_PER_CONSUMER_MAX}`);
    }
    if (bindingKeys.length === 0) {
      push(SEVERITY.IMPORTANT, 'BINDING_MISSING', `consumer ${consumer.repo || ''} sin bindings`);
    }
    for (const bkey of bindingKeys) {
      if (!(bkey in fields)) {
        push(SEVERITY.CRITICAL, 'BINDING_FIELD_UNKNOWN', `binding "${bkey}" no es un campo del contrato`);
      }
      const b = bindings[bkey];
      if (b && typeof b === 'object') {
        if (!BINDING_KINDS.has(b.kind)) push(SEVERITY.CRITICAL, 'BINDING_KIND_INVALID', `binding "${bkey}" kind inválido: ${b.kind}`);
        if (typeof b.path !== 'string' || b.path.length === 0) push(SEVERITY.CRITICAL, 'BINDING_KIND_INVALID', `binding "${bkey}" path vacío`);
        // joinKey validación por consumer
      }
    }
    const jk = consumer.joinKey;
    if (jk) {
      if (typeof jk.field !== 'string' || !(jk.field in fields)) {
        push(SEVERITY.CRITICAL, 'JOIN_INVALID', `joinKey.field "${jk.field}" no es un campo del contrato`);
      } else if (fields[jk.field] && fields[jk.field].pointer !== jk.producerPath) {
        push(SEVERITY.CRITICAL, 'JOIN_INVALID', `joinKey.producerPath != fields[${jk.field}].pointer`);
      } else if (typeof jk.consumerPath !== 'string') {
        push(SEVERITY.CRITICAL, 'JOIN_INVALID', `joinKey.consumerPath inválido`);
      }
    } else {
      push(SEVERITY.CRITICAL, 'JOIN_INVALID', `consumer ${consumer.repo || ''} sin joinKey`);
    }
  }

  // --- FIELD_REQUIRED_MISSING / FIELD_TYPE_MISMATCH sobre registros del artefacto ---
  if (parsedArtifact && aliasIndexParsed) {
    const itemsPointer = artifactRef && artifactRef.itemsPointer;
    const items = resolveJsonPointer(itemsPointer, parsedArtifact) || [];
    for (const fieldName of fieldNames) {
      const fdef = fields[fieldName];
      if (!fdef || typeof fdef !== 'object') continue;
      const canon = normalizeField(fdef.canonical || fieldName);
      const aliasEntry = aliasByCanon.get(canon);
      const type = aliasEntry ? aliasEntry.type : undefined;
      const required = fdef.required === true;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const val = resolveJsonPointer(fdef.pointer, item);
        if (required && val === undefined) {
          push(SEVERITY.CRITICAL, 'FIELD_REQUIRED_MISSING', `campo requerido ausente en registro ${i}: ${fieldName}`);
        }
        if (val !== undefined && type) {
          const ok = typeCheck(val, type);
          if (!ok) {
            push(SEVERITY.CRITICAL, 'FIELD_TYPE_MISMATCH', `tipo del campo ${fieldName} en registro ${i}: esperado ${type}`);
          }
        }
      }
    }
  }

  return { findings };
}

function typeCheck(val, type) {
  switch (type) {
    case 'string': return typeof val === 'string';
    case 'number': return typeof val === 'number' && !Number.isNaN(val);
    case 'integer': return Number.isInteger(val);
    case 'boolean': return typeof val === 'boolean';
    case 'object': return val !== null && typeof val === 'object' && !Array.isArray(val);
    case 'array': return Array.isArray(val);
    case 'null': return val === null;
    default: return true;
  }
}

// ---------------------------------------------------------------------------
// Índice de uso (usage-index, Q-026a). Generador read-only, determinista,
// offline. Escanea la raíz del repo y registra ocurrencias léxicas de los
// canónigos/alias de cada campo.
// ---------------------------------------------------------------------------
const EXCLUDE_DIRS = new Set(['.git', 'node_modules', 'data', 'output', '__pycache__', '.venv', 'dist', '.svelte-kit', 'contracts']);
const WHITELIST_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.sql', '.svelte', '.vue', '.rs', '.go', '.java', '.cs', '.php', '.rb']);

function scanFinding(code, message, file, detail) {
  return { severity: SEVERITY.IMPORTANT, contract: '', code, message, file: file || '', detail: detail || '' };
}

async function scanRepo(repoRoot, options) {
  const fsf = options.fs || fs;
  const files = [];
  const findings = [];
  let totalBytes = 0;
  let fileCount = 0;
  let stopped = false;
  async function walk(dir) {
    if (stopped) return;
    let entries;
    try { entries = await fsf.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (stopped) return;
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        const base = ent.name;
        if (base.startsWith('.') || base === '.trees' || EXCLUDE_DIRS.has(base)) continue;
        await walk(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name);
        if (!WHITELIST_EXTS.has(ext)) continue;
        const stat = await statSize(full, fsf);
        if (!stat.ok) continue;
        if (stat.size > LIMITS.SCAN_FILE_MAX_BYTES) {
          findings.push(scanFinding('SCAN_FILE_SKIPPED', `archivo supera 1 MiB, omitido: ${toPosixRel(path.relative(repoRoot, full))}`, '', `tamaño ${stat.size} bytes`));
          continue;
        }
        if (fileCount >= LIMITS.SCAN_FILES_MAX || totalBytes + stat.size > LIMITS.SCAN_TOTAL_MAX_BYTES) {
          stopped = true;
          findings.push(scanFinding('SCAN_LIMIT_EXCEEDED', 'límite de escaneo alcanzado (64 MiB / 20 000 archivos)', '', ''));
          return;
        }
        totalBytes += stat.size;
        fileCount++;
        let raw;
        try { raw = await fsf.readFile(full, 'utf8'); } catch { continue; }
        files.push({ rel: toPosixRel(path.relative(repoRoot, full)), content: raw });
      }
    }
  }
  await walk(repoRoot);
  return { files, findings, stopped };
}

/**
 * Devuelve true si el índice de uso en disco está "stale" vs el generado en
 * memoria (compara normalizando CRLF->LF en ambos, sin escribir).
 */
export function usageIndexStale(diskText, generatedText) {
  const norm = (t) => String(t === undefined ? '' : t).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return norm(diskText) !== norm(generatedText);
}

/**
 * Genera el usage-index de un repo a partir de sus contratos y sus aliasIndex
 * resueltos. Puro en la lógica de coincidencia; I/O inyectado vía `fs`.
 * contracts: [{ id, version, fields: { name: { canonical?, aliases?, pointer, required } }, aliasIndexPath? }]
 * @returns {{index: object, findings: array}}
 */
export async function generateUsageIndex(repoRoot, contracts, options = {}) {
  const fsf = options.fs || fs;
  const scan = await scanRepo(repoRoot, { fs: fsf });
  const findings = [...scan.findings];

  // Índice de búsqueda: normalized token -> {field, matched(canonical)}
  // Se prefieren canonical+aliases del aliasIndex resuelto; si no hay
  // aliasIndex, se usa el nombre del campo como canonical sin aliases.
  const searchByContract = [];
  for (const c of contracts) {
    const aliasesNorm = new Map();
    const aiSource = (c.aliasIndexData && Array.isArray(c.aliasIndexData.fields)) ? c.aliasIndexData : (c.aliasIndex && Array.isArray(c.aliasIndex.fields) ? c.aliasIndex : null);
    const aiFields = aiSource ? aiSource.fields : null;
    const fieldDefs = {};
    if (aiFields) {
      for (const f of aiFields) {
        const canon = typeof f.canonical === 'string' ? f.canonical : '';
        if (!canon) continue;
        fieldDefs[canon] = { canonical: canon, aliases: Array.isArray(f.aliases) ? f.aliases : [], pointer: f.pointer, required: !!f.required };
      }
    } else {
      const fields = c.fields || {};
      for (const fname of Object.keys(fields)) {
        const fdef = fields[fname] || {};
        fieldDefs[fname] = { canonical: fname, aliases: [], pointer: fdef.pointer, required: !!fdef.required };
      }
    }
    for (const canon of Object.keys(fieldDefs)) {
      const fdef = fieldDefs[canon];
      const matched = canon;
      addToken(aliasesNorm, canon, canon, matched);
      for (const alias of fdef.aliases) {
        if (typeof alias === 'string') addToken(aliasesNorm, alias, canon, matched);
      }
    }
    searchByContract.push({ id: c.id, version: c.version, aliasesNorm, fieldDefs });
  }

  const contractResults = [];
  for (const sc of searchByContract) {
    const usages = [];
    for (const file of scan.files) {
      const lines = file.content.split(/\r\n|\n|\r/);
      for (let li = 0; li < lines.length; li++) {
        const tokens = lines[li].match(/[A-Za-z0-9_]+/g) || [];
        for (const tok of tokens) {
          const e = sc.aliasesNorm.get(normalizeField(tok));
          if (e) {
            usages.push({ field: e.field, matched: e.matched, file: file.rel, line: li + 1 });
          }
        }
      }
    }
    // Orden: campo, archivo, línea, matched (codepoint simple)
    usages.sort((a, b) => cmpStr(a.field, b.field) || cmpStr(a.file, b.file) || (a.line - b.line) || cmpStr(a.matched, b.matched));
    contractResults.push({ id: sc.id, version: sc.version, usages });
  }

  // Orden de contratos por id (codepoint)
  contractResults.sort((a, b) => cmpStr(a.id, b.id));

  const index = {
    schemaVersion: '1.0.0',
    generatedBy: 'g360-cli/contracts-index@1',
    repo: path.basename(repoRoot),
    roots: ['.'],
    contracts: contractResults,
  };
  return { index, findings };
}

function addToken(map, token, field, matched) {
  const n = normalizeField(token);
  if (!n) return;
  if (!map.has(n)) map.set(n, { field, matched });
}

/**
 * Comparación de strings por codepoint simple (sin localeCompare).
 * @param {string} a
 * @param {string} b
 * @returns {number} -1, 0 o 1
 */
function cmpStr(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export { SEVERITY, LIMITS };
