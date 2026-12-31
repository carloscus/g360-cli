/**
 * @file src/lib/setup-manifest.js
 * @description
 * Manifiesto de integridad v2 (plan-based) para los archivos instalados por
 * `g360 setup` y sincronizados por `g360 agents-sync`.
 *
 * El manifiesto v2 vive en <baseDir>/.agents/.manifest.json y declara:
 *   { version: 2, hashScheme: 'sha256-utf8-managed-projection-v1',
 *     planId, userOwned: [...], files: [{path, hash}] }
 *
 * SKIP_DIRS, SKIP_FILES y SKIP_EXTENSIONS se exportan desde este módulo único
 * y se aplican en collectFiles. createPlanManifest(baseDir, plan) es el ÚNICO
 * escritor (plan-based). verifyManifest detecta v1 (MANIFEST_LEGACY WARN,
 * re-verifica bytes crudos, nunca skip) y v2 con planId/hashScheme/path-set
 * distinto (MANIFEST_INVALIDATED WARN). USER_OWNED = .agents/AGENTS.md,
 * .config/opencode/opencode.json, .config/kilo/kilo.jsonc (excluidos por
 * archivo, nunca por root; diferencias → DRIFT_USER_OWNED WARN nunca FAIL).
 *
 * createManifest (walk-based, v1) queda alias-deprecado: se mantiene por
 * compatibilidad con tests existentes pero createPlanManifest es el canónico.
 */

import crypto from 'crypto';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { writeFileAtomic } from './harness-write.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Constantes de skip (único módulo de verdad)
// ---------------------------------------------------------------------------

/**
 * Directorios que nunca se auditan ni incluyen en el manifiesto.
 * @type {Set<string>}
 */
export const SKIP_DIRS = new Set(['.backup', 'node_modules', '__pycache__']);

/**
 * Nombres de archivo que nunca se incluyen (el propio manifiesto).
 * @type {Set<string>}
 */
export const SKIP_FILES = new Set(['.manifest.json']);

/**
 * Extensiones que nunca se incluyen (backups legacy).
 * @type {Set<string>}
 */
export const SKIP_EXTENSIONS = new Set(['.bak']);

const MANIFEST_REL_PATH = path.join('.agents', '.manifest.json');

/**
 * Importa MANIFEST_VERSION y HASH_SCHEME de harness-sync.js (dueño único)
 * para evitar divergencia silenciosa entre módulos.
 */
import { MANIFEST_VERSION, HASH_SCHEME } from './harness-sync.js';

/**
 * Archivos USER_OWNED: excluidos por archivo, nunca por root.
 * Diferencias vs disco → DRIFT_USER_OWNED WARN, nunca FAIL.
 * @type {string[]}
 */
export const USER_OWNED_FILES = [
  '.agents/AGENTS.md',
  '.config/opencode/opencode.json',
  '.config/kilo/kilo.jsonc',
];

/**
 * Lee la versión de g360-cli desde su package.json.
 * @returns {string}
 */
function cliVersion() {
  try {
    const pkg = fs.readJsonSync(path.join(__dirname, '..', '..', 'package.json'));
    return pkg.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Home por defecto para las instalaciones del harness.
 * @returns {string}
 */
export function defaultBaseDir() {
  return process.env.HOME || process.env.USERPROFILE;
}

/**
 * Indica si una ruta relativa debe saltarse según SKIP_DIRS / SKIP_FILES /
 * SKIP_EXTENSIONS.
 * @param {string} rel - Ruta relativa POSIX.
 * @returns {boolean}
 */
function isSkipped(rel) {
  const parts = rel.split('/');
  // Saltar si algún componente de directorio está en SKIP_DIRS.
  for (let i = 0; i < parts.length - 1; i++) {
    if (SKIP_DIRS.has(parts[i])) return true;
  }
  const base = path.basename(rel);
  if (SKIP_FILES.has(base)) return true;
  const ext = path.extname(base).toLowerCase();
  if (SKIP_EXTENSIONS.has(ext)) return true;
  return false;
}

/**
 * Recolecta los archivos auditables bajo baseDir aplicando SKIP_DIRS,
 * SKIP_FILES y SKIP_EXTENSIONS.
 * @param {string} baseDir - Directorio base.
 * @param {Object} [opts]
 * @param {string[]} [opts.extensions] - Extensiones canónicas por defecto.
 * @returns {Promise<Array<{path: string, hash: string}>>}
 */
async function collectFiles(baseDir, opts = {}) {
  const files = [];
  const { extensions = ['.md', '.ps1', '.json', '.jsonc'] } = opts;

  const roots = [
    path.join(baseDir, '.agents'),
    path.join(baseDir, '.config', 'opencode'),
    path.join(baseDir, '.config', 'kilo'),
  ];

  for (const root of roots) {
    if (!fs.existsSync(root)) continue;

    const stack = [root];
    while (stack.length > 0) {
      const current = stack.pop();
      let entries;
      try {
        entries = await fs.readdir(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) stack.push(path.join(current, entry.name));
          continue;
        }
        const fileName = entry.name;
        const ext = path.extname(fileName).toLowerCase();
        if (!extensions.includes(ext)) continue;
        const absolute = path.join(current, fileName);
        const rel = path.relative(baseDir, absolute).replace(/\\/g, '/');
        if (isSkipped(rel)) continue;
        let content;
        try {
          content = await fs.readFile(absolute);
        } catch {
          continue;
        }
        const hash = crypto.createHash('sha256').update(content).digest('hex');
        files.push({ path: rel, hash });
      }
    }
  }

  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Crea el manifiesto v2 basado en un plan de instalación.
 * @param {string} baseDir - Directorio base (home).
 * @param {Object} plan - Plan de getHarnessInstallPlan.
 * @returns {Promise<{path: string, manifest: object}>}
 */
export async function createPlanManifest(baseDir, plan) {
  const files = await collectFiles(baseDir);
  const userOwnedPresent = USER_OWNED_FILES.filter((f) => {
    return files.some((file) => file.path === f);
  });

  const manifest = {
    version: MANIFEST_VERSION,
    hashScheme: HASH_SCHEME,
    planId: plan.planId,
    userOwned: userOwnedPresent,
    files,
  };

  const manifestPath = path.join(baseDir, MANIFEST_REL_PATH);
  await fs.ensureDir(path.dirname(manifestPath));
  await writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return { path: manifestPath, manifest };
}

/**
 * Verifica el manifiesto existente contra el disco.
 *
 * - v1 (sin version:2 / sin hashScheme): MANIFEST_LEGACY WARN; re-verifica
 *   bytes crudos, nunca saltea.
 * - v2 con planId/hashScheme distinto: MANIFEST_INVALIDATED WARN.
 * - Diferencias en archivos USER_OWNED: DRIFT_USER_OWNED WARN, nunca FAIL.
 *
 * @param {string} [baseDir] - Directorio base (default: HOME/USERPROFILE).
 * @param {Object} [opts]
 * @param {string} [opts.expectedPlanId] - PlanId esperado para detectar invalidación.
 * @returns {Promise<{valid: boolean, mismatches: string[], missing: boolean,
 *   createdAt: string|null, fileCount: number, warnings: string[]}>}
 */
export async function verifyManifest(baseDir = defaultBaseDir(), opts = {}) {
  const { expectedPlanId } = opts;
  const manifestPath = path.join(baseDir, MANIFEST_REL_PATH);
  const warnings = [];

  if (!fs.existsSync(manifestPath)) {
    return {
      valid: false,
      mismatches: [],
      userOwnedMismatches: [],
      missing: true,
      createdAt: null,
      fileCount: 0,
      warnings: [],
    };
  }

  let manifest;
  try {
    manifest = await fs.readJson(manifestPath);
  } catch {
    return {
      valid: false,
      mismatches: [],
      userOwnedMismatches: [],
      missing: false,
      createdAt: null,
      fileCount: 0,
      warnings: ['MANIFEST_INVALIDATED: manifest no es JSON válido'],
    };
  }

  // Detectar v1 (sin version:2 ni hashScheme) vs v2-stale (planId/hashScheme
  // distinto al esperado). Alineado con checkHomeHarness:
  //   - v1 (version 1 o sin hashScheme) → MANIFEST_LEGACY
  //   - v2-stale (version:2 pero hashScheme/planId distinto) → MANIFEST_INVALIDATED
  const isV1 = manifest.version === 1 || !manifest.hashScheme;
  const isV2Stale = !isV1 && (manifest.version !== MANIFEST_VERSION || manifest.hashScheme !== HASH_SCHEME);
  if (isV1) {
    warnings.push('MANIFEST_LEGACY: manifest v1 detectado. Se re-verifican bytes crudos; nunca se saltea.');
  }
  if (isV2Stale) {
    warnings.push('MANIFEST_INVALIDATED: manifest v2-stale (planId/hashScheme distinto al actual).');
  }

  // Detectar invalidación v2: planId distinto al esperado (sobre v2 actual).
  // hashScheme ya fue validado por isV2Stale (línea 242): si llegamos acá,
  // version===2 y hashScheme===HASH_SCHEME están garantizados.
  if (!isV1 && !isV2Stale) {
    if (expectedPlanId && manifest.planId !== expectedPlanId) {
      warnings.push('MANIFEST_INVALIDATED: planId del manifest difiere del plan actual.');
    }
  }

  // Manifest v1 / legacy sin catálogo de files: no hay baseline de hashes que
  // verificar, así que no se reporta drift (solo el WARN de legacy ya se
  // empujó más arriba). Evita crashear en manifest.files.map.
  if (!manifest.files) {
    return {
      valid: true,
      mismatches: [],
      userOwnedMismatches: [],
      missing: false,
      createdAt: manifest.createdAt ?? null,
      fileCount: 0,
      warnings,
    };
  }

  const recorded = new Map(manifest.files.map((f) => [f.path, f.hash]));
  const current = await collectFiles(baseDir);
  const currentPaths = new Set(current.map((f) => f.path));

  const mismatches = [];
  // Alterados o borrados desde el setup
  for (const file of current) {
    if (recorded.get(file.path) !== file.hash) mismatches.push(file.path);
  }
  // Nuevos respecto del manifest
  for (const recordedPath of recorded.keys()) {
    if (!currentPaths.has(recordedPath)) mismatches.push(recordedPath);
  }

  // USER_OWNED drift: excluir del cálculo de valid (solo WARN).
  const userOwnedMismatches = mismatches.filter((m) => USER_OWNED_FILES.includes(m));
  const managedMismatches = mismatches.filter((m) => !USER_OWNED_FILES.includes(m));
  if (userOwnedMismatches.length > 0) {
    warnings.push(`DRIFT_USER_OWNED: ${userOwnedMismatches.join(', ')}`);
  }

  return {
    valid: managedMismatches.length === 0,
    mismatches: managedMismatches.sort((a, b) => a.localeCompare(b)),
    userOwnedMismatches: userOwnedMismatches.sort((a, b) => a.localeCompare(b)),
    missing: false,
    createdAt: manifest.createdAt ?? null,
    fileCount: manifest.files.length,
    warnings,
  };
}

/**
 * @deprecated Usar createPlanManifest (plan-based, v2). Mantener por
 * compatibilidad con tests existentes. Crea manifiesto v1-style walk-based.
 * @param {string} [baseDir]
 * @returns {Promise<{path: string, manifest: object}>}
 */
export async function createManifest(baseDir = defaultBaseDir()) {
  const files = await collectFiles(baseDir);
  const manifest = {
    version: cliVersion(),
    createdAt: new Date().toISOString(),
    files,
  };
  const manifestPath = path.join(baseDir, MANIFEST_REL_PATH);
  await fs.ensureDir(path.dirname(manifestPath));
  await writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return { path: manifestPath, manifest };
}
