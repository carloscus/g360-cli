/**
 * @file src/lib/agent-sync.js
 * @description
 * Lógica de sincronización del harness de agentes (comando `agents-sync`).
 *
 * Exporta:
 *   - agentsSync(options): ejecuta --check-repo / --check-home / --apply-home
 *     y devuelve Promise<number> (exit code 0/1/2). Nunca muta process.exitCode.
 *
 * getHarnessInstallPlan, checkRepoHarness y checkHomeHarness viven solo en
 * harness-sync.js (dueño único); no se re-exportan desde este módulo
 * (docs/decisions.md ADV-054: agent-sync.js importa, no re-exporta).
 *
 * Toda función que toca HOME recibe baseDir inyectable. En --json o CI=1 sin
 * --home/baseDir → HOME_REQUIRED (FAIL, exit 2).
 */

import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import Ajv from 'ajv/dist/2020.js';
import {
  getHarnessInstallPlan,
  checkRepoHarness,
  checkHomeHarness,
} from './harness-sync.js';
import { createPlanManifest } from './setup-manifest.js';
import { writeFileAtomic, writeFileWithBackup } from './harness-write.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

// Carga el schema del reporte una sola vez (offline, sin red).
let reportSchema;
try {
  reportSchema = fs.readJsonSync(path.join(REPO_ROOT, 'src', 'schemas', 'agents-sync-report.schema.json'));
} catch {
  reportSchema = null;
}
const ajv = reportSchema ? new Ajv({ allErrors: true, strict: false }) : null;
const validateReport = ajv ? ajv.compile(reportSchema) : null;

/**
 * Normaliza una ruta para que el reporte JSON nunca contenga rutas
 * absolutas de máquina.
 *
 * Reglas (aplicadas en este orden):
 *  1. Si `p` empieza por `baseDir` (home inyectado), el prefijo se reemplaza
 *     por `$HOME`. Esto cubre `--home <tmp>` aunque no esté bajo HOME real.
 *  2. Si `p` empieza por la raíz del repo (REPO_ROOT), se reemplaza por
 *     `$ROOT`.
 *  3. Si `p` empieza por el HOME/USERPROFILE real, se reemplaza por `$HOME`.
 *  4. Cualquier otra ruta se devuelve tal cual (rutas relativas de entries no
 *     se tocan).
 *
 * Nota de diseño: `p` se resuelve contra `baseDir` (no contra CWD) cuando es
 * relativa y `baseDir` existe, para que rutas relativas al home (p.ej.
 * `.agents/HANDOFF.md` bajo `--apply-home`) se etiqueten como `$HOME/...` y
 * no como `$ROOT/...`.
 *
 * @param {string} p - Ruta a normalizar.
 * @param {string} [baseDir] - Directorio base/home inyectable (referencia para $HOME).
 * @returns {string} Ruta normalizada.
 */
function normalizePath(p, baseDir) {
  if (typeof p !== 'string' || p === null) return p;
  const home = process.env.HOME || process.env.USERPROFILE || '';
  const baseResolved = baseDir ? path.resolve(baseDir) : null;
  const repoRootResolved = path.resolve(REPO_ROOT);
  // Normalizar toda la ruta a separadores POSIX (/), no solo el prefijo. En
  // Windows path.resolve devuelve backslashes y sin esto el resto de la ruta
  // los conserva, filtrando mal los prefijos $HOME / $ROOT.
  const toPosix = (s) => s.replace(/\\/g, '/');
  const basePosix = baseResolved ? toPosix(baseResolved) : null;
  const repoRootPosix = toPosix(repoRootResolved);
  // Resolver p contra baseDir si es relativa y hay baseDir, para no absolutizar
  // contra el CWD del proceso (que puede ser $ROOT y causar mislabel $ROOT).
  let out;
  if (baseResolved && !path.isAbsolute(p)) {
    out = path.resolve(baseResolved, p);
  } else {
    out = path.resolve(p);
  }
  out = toPosix(out);
  // Home (baseDir inyectado) primero: una ruta relativa al home bajo --apply-home
  // debe ser $HOME, nunca $ROOT.
  if (basePosix) {
    if (out === basePosix || out.startsWith(basePosix + '/')) {
      const resto = out.slice(basePosix.length);
      return '$HOME' + resto;
    }
  }
  // Repo root: un path bajo HOME real que es la raíz del repo debe ser $ROOT.
  if (out === repoRootPosix || out.startsWith(repoRootPosix + '/')) {
    const resto = out.slice(repoRootPosix.length);
    return '$ROOT' + resto;
  }
  if (home) {
    const homeResolved = toPosix(path.resolve(home));
    if (out === homeResolved || out.startsWith(homeResolved + '/')) {
      const resto = out.slice(homeResolved.length);
      return '$HOME' + resto;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Constantes de códigos y severidad (tabla de decisión canónica)
// ---------------------------------------------------------------------------

/**
 * Códigos de resultado del sistema de sincronización de assets.
 * Cada código: condición, severidad, exit (0 WARN/INFO, 1 FAIL bloqueante,
 * 2 error de uso), acción.
 */
export const CODES = {
  OK: { code: 'OK', severity: 'info', exit: 0, accion: 'Todo sincronizado.' },
  HOME_REQUIRED: { code: 'HOME_REQUIRED', severity: 'error', exit: 2, accion: 'Proveer --home o baseDir (no leer HOME real).' },
  MANIFEST_MISSING: { code: 'MANIFEST_MISSING', severity: 'warn', exit: 0, accion: 'Ejecutar --apply-home para crear manifest v2.' },
  MANIFEST_LEGACY: { code: 'MANIFEST_LEGACY', severity: 'warn', exit: 0, accion: 'Re-verificar bytes crudos; regenerar manifest con setup.' },
  MANIFEST_INVALIDATED: { code: 'MANIFEST_INVALIDATED', severity: 'warn', exit: 0, accion: 'planId/hashScheme distinto; regenerar manifest.' },
  DRIFT: { code: 'DRIFT', severity: 'fail', exit: 1, accion: 'Archivo gestionado modificado; re-aplicar o restaurar.' },
  DRIFT_USER_OWNED: { code: 'DRIFT_USER_OWNED', severity: 'warn', exit: 0, accion: 'Config de máquina diferida; nunca se sobrescribe.' },
  SIN_MD: { code: 'SIN_MD', severity: 'warn', exit: 0, accion: 'Entrada en opencode.json sin agente .md correspondiente.' },
  FRONTMATTER_INVALID_UTF8: { code: 'FRONTMATTER_INVALID_UTF8', severity: 'fail', exit: 1, accion: 'Corregir encoding del archivo a UTF-8 válido.' },
  FILE_LOCKED: { code: 'FILE_LOCKED', severity: 'warn', exit: 0, accion: 'Archivo bloqueado (EACCES/EBUSY); no se sobrescribió.' },
  PROMPTS_DIR_MISSING: { code: 'PROMPTS_DIR_MISSING', severity: 'fail', exit: 1, accion: 'Crear src/assets/contract/prompts con los .body.md.' },
  MISSING_TARGET: { code: 'MISSING_TARGET', severity: 'fail', exit: 1, accion: 'Falta un asset del harness en el repo.' },
  MANIFEST_WRITE_FAILED: { code: 'MANIFEST_WRITE_FAILED', severity: 'fail', exit: 1, accion: 'Fallo escribiendo .agents/.manifest.json (IO).' },
  UNCHANGED: { code: 'UNCHANGED', severity: 'info', exit: 0, accion: 'Archivo ya coincide; sin escritura.' },
  CREATED: { code: 'CREATED', severity: 'info', exit: 0, accion: 'Archivo nuevo escrito.' },
  UPDATED: { code: 'UPDATED', severity: 'info', exit: 0, accion: 'Archivo actualizado (con backup).' },
  SKIP_USER_OWNED: { code: 'SKIP_USER_OWNED', severity: 'info', exit: 0, accion: 'Archivo de usuario preservado; no se toca.' },
  JSON_SCHEMA_INVALID: { code: 'JSON_SCHEMA_INVALID', severity: 'fail', exit: 1, accion: 'Reporte JSON no cumple agents-sync-report.schema.json.' },
  PRESERVED_USER_OWNED: { code: 'PRESERVED_USER_OWNED', severity: 'info', exit: 0, accion: 'USER_OWNED preservado (preserveIfExists).' },
};

/**
 * Resuelve baseDir. En --json o CI=1 sin --home → HOME_REQUIRED.
 * @param {string|undefined} homeOpt
 * @param {Object} opts
 * @param {boolean} [opts.jsonMode=false]
 * @returns {string|{code: string, exit: number}}
 */
function resolveBaseDir(homeOpt, { jsonMode = false } = {}) {
  const isCI = process.env.CI === '1';
  // homeOpt undefined / null / '' → HOME_REQUIRED antes de tocar path.resolve
  // o leer HOME real. Nunca devuelve undefined.
  if (!homeOpt || homeOpt === '') {
    const envHome = process.env.HOME || process.env.USERPROFILE;
    if (!envHome) return { code: 'HOME_REQUIRED', exit: 2 };
    if (!jsonMode && !isCI) return envHome;
    return { code: 'HOME_REQUIRED', exit: 2 };
  }
  return path.resolve(homeOpt);
}

// ---------------------------------------------------------------------------
// applyHome: instala docs + platform + manifest v2 (sin recursión, sin doble backup)
// ---------------------------------------------------------------------------

/**
 * Sincroniza una única entrada del plan (doc compartida o platform file).
 * Encapsula el flujo común: exists → USER_OWNED skip → !exists (crear) /
 * exists (comparar y actualizar). Elimina la duplicación entre el loop de
 * docs-shared y el de platform files (ambos ~90% idénticos).
 *
 * @param {Object} entry - Entrada del plan (doc o platform).
 * @param {string} baseDir - Directorio base/home inyectable.
 * @param {Object} opts
 * @param {Function} opts.srcResolver - (entry) => srcAbs string (resuelve el asset origen).
 * @param {Function} [opts.userOwnedSkip] - (entry, exists) => {code, status}|null.
 * @param {Function} [opts.rel] - (entry) => ruta relativa (default entry.dst).
 * @param {boolean} opts.dryRun
 * @param {string} opts.ts - timestamp para backups.
 * @returns {Promise<{entries: Array<{path, code, status, backupPath?}>, exitCode: number}>}
 */
async function syncEntry(entry, baseDir, { srcResolver, userOwnedSkip, rel = (e) => e.dst, dryRun, ts }) {
  const results = [];
  let deltaExitCode = 0;
  const entryRel = rel(entry);
  const destAbs = path.join(baseDir, entryRel);
  let exists = false;
  try { exists = await fs.pathExists(destAbs); } catch { exists = false; }

  // USER_OWNED → preservar, nunca sobrescribir.
  if (userOwnedSkip) {
    const skip = userOwnedSkip(entry, exists);
    if (skip) {
      results.push({ path: entryRel, code: skip.code, status: skip.status });
      return { entries: results, exitCode: deltaExitCode };
    }
  }

  let srcAbs;
  try { srcAbs = srcResolver(entry); } catch { srcAbs = null; }

  if (!exists) {
    // Validar que el source asset exista antes de anunciar would-create
    // (dry-run no debe prometer creación de algo cuyo source falta).
    let srcExists = false;
    if (srcAbs) {
      try { srcExists = await fs.pathExists(srcAbs); } catch { srcExists = false; }
    }
    if (dryRun) {
      if (!srcExists) {
        results.push({ path: entryRel, code: 'MISSING_TARGET', status: 'error' });
        deltaExitCode = 1;
      } else {
        results.push({ path: entryRel, code: 'CREATED', status: 'would-create' });
      }
    } else {
      try {
        if (!srcAbs) throw new Error('sin source');
        await fs.ensureDir(path.dirname(destAbs));
        const content = await fs.readFile(srcAbs, 'utf8');
        await writeFileAtomic(destAbs, content);
        results.push({ path: entryRel, code: 'CREATED', status: 'created' });
      } catch (err) {
        if (err.code === 'EACCES' || err.code === 'EBUSY') {
          results.push({ path: entryRel, code: 'FILE_LOCKED', status: 'locked' });
        } else {
          results.push({ path: entryRel, code: 'MISSING_TARGET', status: 'error' });
          deltaExitCode = 1;
        }
      }
    }
  } else {
    // Existe: leer repo content y comparar.
    let repoContent;
    if (srcAbs) {
      try { repoContent = await fs.readFile(srcAbs, 'utf8'); } catch {
        results.push({ path: entryRel, code: 'MISSING_TARGET', status: 'error' });
        deltaExitCode = 1;
        return { entries: results, exitCode: deltaExitCode };
      }
    } else {
      results.push({ path: entryRel, code: 'MISSING_TARGET', status: 'error' });
      deltaExitCode = 1;
      return { entries: results, exitCode: deltaExitCode };
    }
    let currentContent;
    try { currentContent = await fs.readFile(destAbs, 'utf8'); } catch { currentContent = null; }

    if (currentContent === repoContent) {
      results.push({ path: entryRel, code: 'UNCHANGED', status: 'unchanged' });
    } else {
      if (dryRun) {
        results.push({ path: entryRel, code: 'UPDATED', status: 'would-update' });
      } else {
        const result = await writeFileWithBackup(destAbs, repoContent, { baseDir, ts, dryRun: false });
        if (result.locked) {
          results.push({ path: entryRel, code: 'FILE_LOCKED', status: 'locked' });
        } else {
          results.push({ path: entryRel, code: 'UPDATED', status: 'updated', backupPath: result.backupPath });
        }
      }
    }
  }

  return { entries: results, exitCode: deltaExitCode };
}

/**
 * Aplica el plan de instalación en baseDir (docs compartidas + platform +
 * manifest v2 atómico). Dry-run no escribe nada.
 *
 * @param {string} baseDir
 * @param {Object} options
 * @param {boolean} [options.dryRun=false]
 * @param {string} [options.ts] - timestamp para backups
 * @param {string[]} [options.platforms=['opencode','kilo','cline']]
 * @returns {Promise<{exitCode: number, entries: Array<{path, code, status}>}>}
 */
export async function applyHome(baseDir, { dryRun = false, ts, platforms = ['opencode', 'kilo', 'cline'] } = {}) {
  const entries = [];
  let exitCode = 0;

  const plan = getHarnessInstallPlan(baseDir, { platforms, dryRun });

  // --- 1) Docs compartidas (iterar HARNESS_SHARED_DOCS, data-driven) ---
  const docsCat = plan.categories.find((c) => c.kind === 'docs-shared');
  const agentsDir = path.join(baseDir, '.agents');

  if (!dryRun) {
    await fs.ensureDir(agentsDir);
    await fs.ensureDir(path.join(agentsDir, '.backup'));
  }

  const docsSrcRoot = path.join(__dirname, '..', 'assets', 'harness', 'shared');
  for (const doc of docsCat.entries) {
    const { entries: e, exitCode: d } = await syncEntry(doc, baseDir, {
      srcResolver: () => {
        if (doc.srcPathOverride) {
          // MEMORIA.md: src es '../../MEMORIA.md' relativo a assets/harness/shared/ (resuelve a src/assets/MEMORIA.md).
          return path.join(docsSrcRoot, doc.src);
        }
        if (path.isAbsolute(doc.src)) return doc.src;
        return path.join(docsSrcRoot, doc.src);
      },
      userOwnedSkip: (entry, exists) => {
        if (entry.userOwned && entry.preserveIfExists && exists) {
          return { code: 'PRESERVED_USER_OWNED', status: 'skipped' };
        }
        return null;
      },
      dryRun,
      ts,
    });
    entries.push(...e);
    exitCode = Math.max(exitCode, d);
  }

  // --- 2) Platform files (opencode agents, kilo, cline goldfish) ---
  const platformCat = plan.categories.find((c) => c.kind === 'platform');
  const sharedRoot = path.join(__dirname, '..', 'assets', 'harness', 'shared');
  const kiloRoot = path.join(__dirname, '..', 'assets', 'harness', 'kilocode');
  for (const entry of platformCat.entries) {
    // opencode.json se genera por setup.js (no se copia desde assets); aquí solo se verifica.
    if (entry.platform === 'opencode' && entry.name === 'opencode.json') {
      entries.push({ path: entry.dst, code: 'SKIP_USER_OWNED', status: 'skipped' });
      continue;
    }
    const { entries: e, exitCode: d } = await syncEntry(entry, baseDir, {
      srcResolver: () => {
        if (entry.platform === 'cline') return path.join(sharedRoot, entry.name);
        if (entry.platform === 'opencode') return path.join(__dirname, '..', '..', entry.src);
        if (entry.platform === 'kilo') return path.join(kiloRoot, entry.name);
        throw new Error(`Platform desconocida en plan de harness: ${entry.platform}`);
      },
      userOwnedSkip: (entry, exists) => {
        if (entry.userOwned && exists) {
          return { code: 'SKIP_USER_OWNED', status: 'skipped' };
        }
        return null;
      },
      dryRun,
      ts,
    });
    entries.push(...e);
    exitCode = Math.max(exitCode, d);
  }

  // --- 3) Manifest v2 atómico (siempre vía writeFileAtomic) ---
  if (!dryRun) {
    try {
      await createPlanManifest(baseDir, plan);
      entries.push({ path: '.agents/.manifest.json', code: 'CREATED', status: 'manifest-v2' });
    } catch (err) {
      entries.push({ path: '.agents/.manifest.json', code: 'MANIFEST_WRITE_FAILED', status: 'error' });
      exitCode = 1;
    }
  } else {
    entries.push({ path: '.agents/.manifest.json', code: 'CREATED', status: 'would-create-manifest' });
  }

  return { exitCode, entries };
}

// ---------------------------------------------------------------------------
// checkRepo / checkHome
// ---------------------------------------------------------------------------

/**
 * Ejecuta --check-repo: verifica assets del harness en el repo.
 * @param {string} root
 * @returns {Promise<{exitCode: number, entries: Array}>}
 */
export async function checkRepo(root) {
  const entries = [];
  let exitCode = 0;

  const result = await checkRepoHarness(root);
  if (!result.ok) {
    for (const err of result.errors) {
      entries.push({ path: root, code: err.code, status: 'error' });
      exitCode = 1;
    }
  } else {
    entries.push({ path: root, code: 'OK', status: 'ok' });
  }

  return { exitCode, entries };
}

/**
 * Ejecuta --check-home: verifica manifest v2 en el home.
 * @param {string} baseDir
 * @returns {Promise<{exitCode: number, entries: Array}>}
 */
export async function checkHome(baseDir) {
  const entries = [];
  const result = await checkHomeHarness(baseDir);
  for (const w of result.warnings) {
    entries.push({ path: baseDir, code: w.code, status: 'warn' });
  }
  if (result.manifest) {
    entries.push({ path: path.join(baseDir, '.agents', '.manifest.json'), code: 'OK', status: 'ok' });
  }
  return { exitCode: result.exitCode, entries };
}

// ---------------------------------------------------------------------------
// agentsSync: punto de entrada del comando
// ---------------------------------------------------------------------------

/**
 * Ejecuta la sincronización de assets del harness.
 *
 * Opciones:
 *   --check-repo   Verificar assets del repo (read-only).
 *   --check-home   Verificar manifest v2 del home (read-only).
 *   --apply-home   Aplicar plan en home (escribe docs + manifest).
 *   --dry-run      Solo previsualizar (no escribir).
 *   --home <dir>   Directorio base inyectable (requerido en --json/CI=1).
 *   --json         Salida JSON pura en stdout.
 *
 * @param {Object} options
 * @returns {Promise<number>} Exit code (0/1/2). Nunca muta process.exitCode.
 */
export async function agentsSync(options = {}) {
  const {
    checkRepo: checkRepoFlag = false,
    checkHome: checkHomeFlag = false,
    applyHome: applyHomeFlag = false,
    dryRun = false,
    home: homeOpt,
    json = false,
  } = options;

  const checkHomeFlagOrJson = checkHomeFlag || applyHomeFlag || !!json;

  // Resolver baseDir (inyectable). --check-repo solo no exige HOME; se resuelve
  // baseDir solo si se pide --check-home, --apply-home, --json o CI=1.
  let baseDir;
  if (checkHomeFlagOrJson) {
    const baseDirOrErr = resolveBaseDir(homeOpt, { jsonMode: !!json });
    if (typeof baseDirOrErr === 'object') {
      // HOME_REQUIRED: emite reporte pasando por validateReport para cumplir
      // el contrato del schema JSON. root/home/path son strings vacíos (cumplen
      // el schema), nunca null.
      const report = {
        version: 1,
        root: '',
        home: '',
        entries: [{ path: '', code: baseDirOrErr.code, status: 'error' }],
        exitCode: baseDirOrErr.exit,
      };
      if (json) {
        if (validateReport && !validateReport(report)) {
          const detalle = (validateReport.errors || [])
            .map((err) => `${err.instancePath || '(raíz)'} ${err.message}`)
            .join('; ');
          const schemaReport = {
            version: 1,
            root: '',
            home: '',
            entries: [{ path: '', code: 'JSON_SCHEMA_INVALID', status: 'error' }],
            exitCode: CODES.JSON_SCHEMA_INVALID.exit,
          };
          console.log(JSON.stringify(schemaReport, null, 2));
          return CODES.JSON_SCHEMA_INVALID.exit;
        }
        console.log(JSON.stringify(report, null, 2));
      }
      return baseDirOrErr.exit;
    }
    baseDir = baseDirOrErr;
  }

  const root = path.resolve(__dirname, '..', '..');

  let exitCode = 0;
  const entries = [];

  if (checkRepoFlag) {
    const r = await checkRepo(root);
    entries.push(...r.entries);
    exitCode = Math.max(exitCode, r.exitCode);
  }

  if (checkHomeFlag) {
    const r = await checkHome(baseDir);
    entries.push(...r.entries);
    exitCode = Math.max(exitCode, r.exitCode);
  }

  if (applyHomeFlag) {
    const r = await applyHome(baseDir, { dryRun, ts: undefined, platforms: ['opencode', 'kilo', 'cline'] });
    entries.push(...r.entries);
    exitCode = Math.max(exitCode, r.exitCode);
  }

  // Si no se especificó ninguna acción, default: solo check-repo (read-only,
  // sin exigir HOME). check-home solo se ejecuta cuando se pide explícitamente
  // (--check-home / --apply-home) y baseDir está resuelto. Así `agents-sync`
  // pelado no crashea aunque HOME/USERPROFILE no estén definidos.
  if (!checkRepoFlag && !checkHomeFlag && !applyHomeFlag) {
    const rRepo = await checkRepo(root);
    entries.push(...rRepo.entries);
    exitCode = Math.max(exitCode, rRepo.exitCode);
  }

  // Ordenar entries por path y normalizar rutas absolutas (baseDir como
  // referencia de $HOME para no filtrar rutas de máquina).
  for (const e of entries) {
    if (typeof e.path === 'string') e.path = normalizePath(e.path, baseDir);
    if (typeof e.backupPath === 'string' && e.backupPath !== null) {
      e.backupPath = normalizePath(e.backupPath, baseDir);
    }
  }
  entries.sort((a, b) => String(a.path || '').localeCompare(String(b.path || '')));

  const report = {
    version: 1,
    root: normalizePath(root, baseDir),
    // home es null cuando baseDir no se resolvió (p.ej. default sin HOME):
    // nunca path.resolve(undefined).
    home: baseDir ? normalizePath(baseDir, baseDir) : null,
    entries,
    exitCode,
  };

  if (json) {
    // Validar contra el schema antes de emitir.
    if (validateReport) {
      const valid = validateReport(report);
      if (!valid) {
        const detalle = (validateReport.errors || [])
          .map((err) => `${err.instancePath || '(raíz)'} ${err.message}`)
          .join('; ');
        const schemaReport = {
          version: 1,
          root: normalizePath(root, baseDir),
          home: normalizePath(baseDir, baseDir),
          entries: [{ path: null, code: 'JSON_SCHEMA_INVALID', status: 'error' }],
          exitCode: CODES.JSON_SCHEMA_INVALID.exit,
        };
        console.log(JSON.stringify(schemaReport, null, 2));
        return CODES.JSON_SCHEMA_INVALID.exit;
      }
    }
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const e of entries) {
      console.log(`${e.code} ${e.path || '-'} (${e.status})`);
    }
  }

  return exitCode;
}

// getHarnessInstallPlan, checkRepoHarness y checkHomeHarness viven solo en
// harness-sync.js (dueño único). No se re-exportan desde este módulo:
// docs/decisions.md ADV-054 (adoptado) — agent-sync.js importa, no re-exporta.
