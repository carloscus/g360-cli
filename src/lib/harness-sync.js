/**
 * @file src/lib/harness-sync.js
 * @description
 * Dueño ÚNICO del plan de instalación del harness de agentes G360.
 *
 * Define:
 *  - HARNESS_SHARED_DOCS: tabla de 9 docs compartidas (8 de harness/shared/ +
 *    MEMORIA.md con src fuera de shared/; AGENTS.md con preserveIfExists +
 *    userOwned). goldfish.ps1 es la 10ª entrada condicional (platform: 'cline').
 *  - EXPECTED_ROLES: 10 roles de agentes OpenCode.
 *  - HASH_SCHEME: identificador del esquema de hash del manifiesto v2.
 *  - getHarnessInstallPlan(baseDir, options): plan versionado con 4 categorías.
 *  - parseAgentFrontmatter(text): parseo de frontmatter con TextDecoder fatal.
 *  - classifyHomeFindings(homeFiles, plan): clasifica archivos del home.
 *  - checkRepoHarness(root): verifica que el repo tenga assets del harness.
 *  - checkHomeHarness(baseDir): verifica que el home tenga manifest v2 válido.
 *
 * Toda función que lee/escribe HOME recibe baseDir inyectable. Sin
 * process.env.HOME / USERPROFILE dentro de este módulo.
 */

import fs from 'fs-extra';
import path from 'path';
import { createHash } from 'node:crypto';
import { listPromptRoles } from './prompt-catalog.js';
export { USER_OWNED_FILES } from './setup-manifest.js';
import { USER_OWNED_FILES, verifyManifest } from './setup-manifest.js';

// ---------------------------------------------------------------------------
// Constantes de módulo (sin rutas de máquina, sin process.env.HOME)
// ---------------------------------------------------------------------------

/**
 * Esquema de hash del manifiesto v2 (plan-based, managed projection).
 * @type {string}
 */
export const HASH_SCHEME = 'sha256-utf8-managed-projection-v1';

/**
 * Versión del manifiesto v2.
 * @type {number}
 */
export const MANIFEST_VERSION = 2;

/**
 * Directorios de assets del harness en el repo (fuente de verdad).
 */
const REPO_HARNESS_DIRS = {
  opencodeAgents: path.join('src', 'assets', 'harness', 'opencode', 'agents'),
  shared: path.join('src', 'assets', 'harness', 'shared'),
  promptBodies: path.join('src', 'assets', 'contract', 'prompts'),
};

/**
 * 10 roles esperados de agentes OpenCode (orden canónico).
 * @type {string[]}
 */
export const EXPECTED_ROLES = [
  'orchestrator',
  'architect',
  'reviewer',
  'security-auditor',
  'data-specialist',
  'qa-specialist',
  'proposer',
  'evaluator',
  'adversary',
  'guardian',
];

/**
 * 9 docs compartidas del harness (8 en src/assets/harness/shared/ + MEMORIA.md fuera de shared/).
 *
 *   - shared/: 8 archivos (AGENTS.md, GLOSARIO.md, GUARDIAN.md, HANDOFF.md,
 *     MIGRACIONES.md, MODELOS.md, MULTIAGENTE.md, sync-rules.ps1)
 *     → 8 entradas con src en shared/.
 *   - MEMORIA.md: src en src/assets/ (fuera de shared/).
 *   - AGENTS.md: preserveIfExists: true, userOwned: true.
 *   - goldfish.ps1 NO está aquí: entra condicional por platform: 'cline' (10º
 *     asset en .agents, no cuenta entre las 9).
 *
 * @type {Array<{name: string, src: string, dst?: string, platform?: string,
 *   userOwned?: boolean, preserveIfExists?: boolean, srcPathOverride?: string}>}
 */
export const HARNESS_SHARED_DOCS = [
  { name: 'HANDOFF.md', src: 'HANDOFF.md', dst: 'HANDOFF.md' },
  { name: 'MODELOS.md', src: 'MODELOS.md', dst: 'MODELOS.md' },
  { name: 'MULTIAGENTE.md', src: 'MULTIAGENTE.md', dst: 'MULTIAGENTE.md' },
  { name: 'AGENTS.md', src: 'AGENTS.md', dst: 'AGENTS.md', userOwned: true, preserveIfExists: true },
  { name: 'MIGRACIONES.md', src: 'MIGRACIONES.md', dst: 'MIGRACIONES.md' },
  { name: 'GLOSARIO.md', src: 'GLOSARIO.md', dst: 'GLOSARIO.md' },
  { name: 'GUARDIAN.md', src: 'GUARDIAN.md', dst: 'GUARDIAN.md' },
  { name: 'sync-rules.ps1', src: 'sync-rules.ps1', dst: 'sync-rules.ps1' },
  // MEMORIA.md vive en src/assets/ (raíz de assets), no en shared/.
  { name: 'MEMORIA.md', src: path.join('..', '..', 'MEMORIA.md'), dst: 'MEMORIA.md', srcPathOverride: true },
];

// ---------------------------------------------------------------------------
// parseAgentFrontmatter
// ---------------------------------------------------------------------------

/**
 * Decodifica un Buffer (o string) como UTF-8 estricto.
 * @param {string|Buffer} input
 * @returns {string}
 * @throws {Error} código FRONTMATTER_INVALID_UTF8 si la decodificación falla.
 */
function decodeUtf8(input) {
  if (Buffer.isBuffer(input)) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(input);
    } catch {
      throw new Error('FRONTMATTER_INVALID_UTF8');
    }
  }
  return String(input);
}

/**
 * Detecta y quita BOM UTF-8 si está presente.
 * @param {string} text
 * @returns {string}
 */
function stripBom(text) {
  const BOM = '\uFEFF';
  return text.startsWith(BOM) ? text.slice(1) : text;
}

/**
 * Parsea el frontmatter YAML simple (bloque entre `---` al inicio).
 *
 * @param {string|Buffer} text - Contenido del archivo (string o Buffer).
 * @returns {Record<string,string>|null} Pares clave-valor crudos (sin
 *   Number(), sin colapsar espacios, solo quita comillas envolventes).
 *   Devuelve null si no hay bloque `---` inicial con cierre.
 * @throws {Error} código FRONTMATTER_INVALID_UTF8 si el input no es UTF-8 válido.
 */
export function parseAgentFrontmatter(text) {
  const contenido = stripBom(decodeUtf8(text));

  // Debe empezar exactamente con '---\n' (o '---\r\n').
  const startMatch = /^---\r?\n/.exec(contenido);
  if (!startMatch) return null;

  const afterStart = contenido.slice(startMatch[0].length);
  const closeIdx = afterStart.indexOf('\n---');
  if (closeIdx === -1) return null;

  const block = afterStart.slice(0, closeIdx);
  const obj = {};

  // Tolerar CRLF: dividir por \r?\n y quitar \r colgante de cada línea
  // (sin esto, el valor del ÚLTIMO campo del bloque queda con \r y se pierde
  // al no cerrar la regex ^([^:]+):\s*(.*)$ contra ese \r).
  for (const line of block.split(/\r?\n/)) {
    const cleanLine = line.replace(/\r$/, '');
    const m = cleanLine.match(/^([^:]+):\s*(.*)$/);
    if (!m) continue;
    let key = m[1].trim();
    let val = m[2];
    // Quitar solo comillas envolventes (simples o dobles), sin colapsar espacios internos.
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    obj[key] = val;
  }

  return obj;
}

// ---------------------------------------------------------------------------
// getHarnessInstallPlan
// ---------------------------------------------------------------------------

/**
 * Categoría de una entrada del plan.
 */
const CAT_DOCS_SHARED = 'docs-shared';
const CAT_PLATFORM = 'platform';
const CAT_PROMPT_BODIES = 'prompt-bodies';
const CAT_CONFIGS_USER_OWNED = 'configs-user-owned';

/**
 * Construye el plan de instalación del harness para un baseDir dado.
 *
 * @param {string} baseDir - Directorio base (home del usuario, inyectable).
 * @param {Object} [options]
 * @param {string[]} [options.platforms=['opencode','kilo','cline']]
 * @param {boolean} [options.dryRun=false]
 * @returns {Object} { version, hashScheme, planId, baseDir, categories: [...] }
 */
export function getHarnessInstallPlan(baseDir, options = {}) {
  const { platforms = ['opencode', 'kilo', 'cline'], dryRun = false } = options;

  const categories = [];

  // 1) Docs compartidas (9 entradas de HARNESS_SHARED_DOCS)
  const docsEntries = HARNESS_SHARED_DOCS.map((doc) => ({
    category: CAT_DOCS_SHARED,
    name: doc.name,
    src: doc.src,
    dst: path.join('.agents', doc.dst || doc.name).replace(/\\/g, '/'),
    platform: doc.platform,
    userOwned: !!doc.userOwned,
    preserveIfExists: !!doc.preserveIfExists,
    srcPathOverride: !!doc.srcPathOverride,
  }));
  categories.push({ kind: CAT_DOCS_SHARED, entries: docsEntries });

  // 2) Platform files (opencode agents, kilo, cline goldfish condicional)
  const platformEntries = [];
  if (platforms.includes('opencode')) {
    for (const role of EXPECTED_ROLES) {
      platformEntries.push({
        category: CAT_PLATFORM,
        name: `${role}.md`,
        src: path.join(REPO_HARNESS_DIRS.opencodeAgents, `${role}.md`),
        dst: path.join('.config', 'opencode', 'agents', `${role}.md`).replace(/\\/g, '/'),
        platform: 'opencode',
      });
    }
    platformEntries.push({
      category: CAT_PLATFORM,
      name: 'opencode.json',
      src: null, // opencode.json se genera por setup.js (no se copia desde assets); solo se verifica.
      dst: path.join('.config', 'opencode', 'opencode.json').replace(/\\/g, '/'),
      platform: 'opencode',
    });
    platformEntries.push({
      category: CAT_PLATFORM,
      name: 'skills/orchestrate/SKILL.md',
      src: path.join(REPO_HARNESS_DIRS.opencodeAgents, '..', 'skills', 'orchestrate', 'SKILL.md'),
      dst: path.join('.config', 'opencode', 'skills', 'orchestrate', 'SKILL.md').replace(/\\/g, '/'),
      platform: 'opencode',
    });
  }
  if (platforms.includes('kilo')) {
    platformEntries.push({
      category: CAT_PLATFORM,
      name: 'kilo.jsonc',
      src: path.join(REPO_HARNESS_DIRS.shared, '..', 'kilocode', 'kilo.jsonc'),
      dst: path.join('.config', 'kilo', 'kilo.jsonc').replace(/\\/g, '/'),
      platform: 'kilo',
      userOwned: true, // kilo.jsonc es de propiedad del usuario: nunca se sobrescribe.
    });
  }
  if (platforms.includes('cline')) {
    platformEntries.push({
      category: CAT_PLATFORM,
      name: 'goldfish.ps1',
      src: path.join(REPO_HARNESS_DIRS.shared, 'goldfish.ps1'),
      dst: path.join('.agents', 'goldfish.ps1').replace(/\\/g, '/'),
      platform: 'cline',
    });
  }
  categories.push({ kind: CAT_PLATFORM, entries: platformEntries });

  // 3) Prompt bodies: catálogo, no se copian verbatim (referencia)
  const promptBodyEntries = listPromptRoles().map((role) => ({
    category: CAT_PROMPT_BODIES,
    name: `${role}.body.md`,
    src: path.join(REPO_HARNESS_DIRS.promptBodies, `${role}.body.md`),
    dst: path.join('src', 'assets', 'contract', 'prompts', `${role}.body.md`),
    platform: 'catalog',
    copiedVerbatim: false,
  }));
  categories.push({ kind: CAT_PROMPT_BODIES, entries: promptBodyEntries });

  // 4) Configs USER_OWNED (no se sobrescriben; drift → WARN)
  const configEntries = USER_OWNED_FILES.map((file) => ({
    category: CAT_CONFIGS_USER_OWNED,
    name: path.basename(file),
    src: null,
    dst: file,
    userOwned: true,
  }));
  categories.push({ kind: CAT_CONFIGS_USER_OWNED, entries: configEntries });

  // planId determinista: hash del contenido del plan (categorías serializadas),
  // sin incluir el propio planId para evitar recursión. Así dos corridas con el
  // mismo plan producen el mismo planId y el manifiesto es byte-estable entre
  // corridas de --apply-home.
  const planId = `harness-${createHash('sha256').update(JSON.stringify(categories)).digest('hex').slice(0, 16)}`;

  return {
    version: MANIFEST_VERSION,
    hashScheme: HASH_SCHEME,
    planId,
    baseDir,
    dryRun,
    platforms,
    categories,
  };
}

// ---------------------------------------------------------------------------
// classifyHomeFindings
// ---------------------------------------------------------------------------

/**
 * Clasifica archivos encontrados en el home contra el plan del harness.
 *
 * @param {string[]} homeFiles - Rutas relativas (POSIX) bajo baseDir.
 * @param {Object} plan - Plan de getHarnessInstallPlan.
 * @returns {Object} { managed: [], userOwned: [], orphans: [], missing: [] }
 */
export function classifyHomeFindings(homeFiles, plan) {
  const managed = new Set();
  const userOwned = new Set();
  const orphans = [];

  // Recopilar rutas gestionadas del plan (docs + platform)
  const managedPaths = new Set();
  for (const cat of plan.categories) {
    if (cat.kind === CAT_PROMPT_BODIES) continue; // prompt bodies no se instalan en home
    for (const entry of cat.entries) {
      if (entry.dst) managedPaths.add(entry.dst);
    }
  }

  for (const file of homeFiles) {
    if (USER_OWNED_FILES.includes(file)) {
      userOwned.add(file);
    } else if (managedPaths.has(file)) {
      managed.add(file);
    } else {
      orphans.push(file);
    }
  }

  // Missing: entradas del plan (no userOwned) no presentes en homeFiles
  const homeSet = new Set(homeFiles);
  const missing = [];
  for (const cat of plan.categories) {
    if (cat.kind === CAT_PROMPT_BODIES) continue;
    for (const entry of cat.entries) {
      if (entry.dst && !entry.userOwned && !homeSet.has(entry.dst)) {
        missing.push(entry.dst);
      }
    }
  }

  return {
    managed: [...managed].sort(),
    userOwned: [...userOwned].sort(),
    orphans: orphans.sort(),
    missing: missing.sort(),
  };
}

// ---------------------------------------------------------------------------
// checkRepoHarness
// ---------------------------------------------------------------------------

/**
 * Verifica que el repo tenga los assets del harness en su sitio.
 *
 * @param {string} root - Raíz del repo.
 * @returns {Object} { ok, errors: [{code, message}] }
 */
export async function checkRepoHarness(root) {
  const errors = [];

  const promptsDir = path.join(root, REPO_HARNESS_DIRS.promptBodies);
  if (!(await fs.pathExists(promptsDir))) {
    errors.push({
      code: 'PROMPTS_DIR_MISSING',
      message: `Falta ${REPO_HARNESS_DIRS.promptBodies} en el repo. Acción: crear src/assets/contract/prompts con los .body.md de los ${EXPECTED_ROLES.length} roles.`,
    });
  }

  const sharedDir = path.join(root, REPO_HARNESS_DIRS.shared);
  if (!(await fs.pathExists(sharedDir))) {
    errors.push({
      code: 'MISSING_TARGET',
      message: `Falta ${REPO_HARNESS_DIRS.shared} en el repo.`,
    });
  }

  const agentsDir = path.join(root, REPO_HARNESS_DIRS.opencodeAgents);
  if (!(await fs.pathExists(agentsDir))) {
    errors.push({
      code: 'MISSING_TARGET',
      message: `Falta ${REPO_HARNESS_DIRS.opencodeAgents} en el repo.`,
    });
  }

  return { ok: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// checkHomeHarness
// ---------------------------------------------------------------------------

/**
 * Verifica que el home tenga un manifest v2 válido sin drift gestionado.
 *
 * @param {string} baseDir - Directorio base (home, inyectable).
 * @returns {Object} { exitCode, warnings: [{code, message}], manifest }
 */
export async function checkHomeHarness(baseDir) {
  const warnings = [];
  const manifestPath = path.join(baseDir, '.agents', '.manifest.json');

  if (!(await fs.pathExists(manifestPath))) {
    return {
      exitCode: 0,
      warnings: [{ code: 'MANIFEST_MISSING', message: 'No hay .agents/.manifest.json en home.' }],
      manifest: null,
    };
  }

  let manifest;
  try {
    manifest = await fs.readJson(manifestPath);
  } catch {
    return {
      exitCode: 0,
      warnings: [{ code: 'MANIFEST_INVALIDATED', message: 'Manifest v2 no es JSON válido.' }],
      manifest: null,
    };
  }

  // Detectar v1 (sin version:2 ni hashScheme)
  if (manifest.version !== MANIFEST_VERSION || manifest.hashScheme !== HASH_SCHEME) {
    if (manifest.version === 1 || !manifest.hashScheme) {
      warnings.push({
        code: 'MANIFEST_LEGACY',
        message: 'Manifest v1 detectado. Se re-verifican bytes crudos; nunca se saltea.',
      });
    } else {
      warnings.push({
        code: 'MANIFEST_INVALIDATED',
        message: 'Manifest v2 con planId/hashScheme distinto al actual.',
      });
    }
  }

  // Verificar hashes vs disco: managed drift → DRIFT (FAIL), user-owned drift → DRIFT_USER_OWNED (WARN).
  // Pasar el planId actual para detectar también planId invalidation (MANIFEST_INVALIDATED WARN).
  const plan = getHarnessInstallPlan(baseDir);
  const verify = await verifyManifest(baseDir, { expectedPlanId: plan.planId });
  for (const mism of verify.mismatches) {
    warnings.push({
      code: 'DRIFT',
      message: `Archivo gestionado modificado: ${mism}`,
    });
  }
  for (const mism of verify.userOwnedMismatches) {
    warnings.push({
      code: 'DRIFT_USER_OWNED',
      message: `Archivo user-owned diferido (no se sobrescribe): ${mism}`,
    });
  }

  // Propagar warnings de verifyManifest que checkHomeHarness no cubre por
  // cuenta propia. El caso clave: MANIFEST_INVALIDATED por planId distinto
  // cuando version y hashScheme son correctos (no entra al bloque v1/v2-stale
  // de arriba). Evitar duplicados con los ya agregados.
  for (const w of verify.warnings) {
    const code = String(w).split(':')[0].trim();
    if (!warnings.some((existing) => existing.code === code)) {
      warnings.push({ code, message: String(w) });
    }
  }

  const exitCode = verify.mismatches.length > 0 ? 1 : 0;

  return { exitCode, warnings, manifest };
}

// ---------------------------------------------------------------------------
// checkRepoHarness export wrapper for validate-assets (root-aware)
// ---------------------------------------------------------------------------

/**
 * Alias explícito para validate-assets.js: verifica prompts dir bajo root.
 * @param {string} root
 * @returns {Promise<{ok, errors}>}
 */
export const verifyRepoHarness = checkRepoHarness;
