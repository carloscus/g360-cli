/**
 * @file src/lib/workspace.js
 * @description Core de `g360 workspace init|sync`.
 *
 * Implementa la spec Q-028a (Nivel B, S): comando lazy `g360 workspace` con
 * `init [--dir] [--name] [--force] [--dry-run]` y
 * `sync [--dir] [--dry-run]`. Assets canónicos en src/assets/workspace/**.
 *
 * Reglas de seguridad (ADV resoluciones adversarias):
 * - ADV-001: archivos gestionados usan marker block
 *   `<!-- g360:workspace:begin -->` ... `<!-- g360:workspace:end -->` (para .md).
 *   init/sync solo actualizan el contenido DENTRO del marker. Archivo existente
 *   SIN marker = preserved, nunca se sobrescribe (ni con --force).
 *   Archivo ausente = se crea con el bloque. --force solo refresca archivos que
 *   ya tienen el marker. COLA.md y workspace.json nunca se sobrescriben.
 * - ADV-002: AGENTS.md usa markers propios `g360:workspace` distintos de
 *   `g360:agents`; nunca tocar fuera del bloque workspace.
 * - ADV-003: `projects/.trees/` se crea con `.gitignore` que contiene `*` para no
 *   versionar worktrees. Si el destino tiene `.git` y no es raíz de workspace,
 *   error claro.
 * - ADV-004: COLA usa `projects/COLA.md` (ruta real del harness). init crea
 *   `projects/` y `projects/COLA.md` solo si no existe.
 * - ADV-005: comparar contenido normalizando CRLF->LF para decidir unchanged;
 *   escribir siempre LF.
 * - ADV-006: Allowlist EXACTA de sync:
 *   AGENTS.md, WORKTREES.md, README.md, templates/README_TEMPLATE.md. No por
 *   prefijo de directorio. Extras en templates/ = preserved.
 * - ADV-007: workspace.json version: 1 obligatorio; remote permite "" o string;
 *   additionalProperties:false.
 * - ADV-008: exit 2 para error de uso (mapeo explícito en cli).
 * - ADV-009: Planner simula TODO (mkdir, colisiones archivo/directorio, .trees)
 *   antes de escribir; dry-run no crea ni directorios.
 * - ADV-010: validar con lstat cada componente de la raíz destino y de cada
 *   ruta a escribir (incluido templates/ y cada archivo destino); rechazar
 *   symlink/junction con exit 2.
 * - ADV-012: registro lazy real (el grupo y subcomandos se importan dentro de
 *   las actions en cli.js).
 */

import fs from 'fs-extra';
import fsNative from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------

const WORKSPACE_MARKER_BEGIN = '<!-- g360:workspace:begin -->';
const WORKSPACE_MARKER_END = '<!-- g360:workspace:end -->';

/** Allowlist EXACTA de sync (ADV-006: no por prefijo de directorio). */
export const WORKSPACE_SYNC_ALLOWLIST = [
  'AGENTS.md',
  'WORKTREES.md',
  'README.md',
  'templates/README_TEMPLATE.md',
];

/** Archivos que nunca se sobrescriben (ADV-001). */
export const WORKSPACE_PROTECTED = ['COLA.md', 'workspace.json'];

/** Assets raíz que `init` crea (además de projects/COLA.md y projects/.trees/.gitignore). */
export const WORKSPACE_ROOT_ASSETS = [
  'AGENTS.md',
  'WORKTREES.md',
  'README.md',
  'workspace.json',
];

/** Asset de plantilla que `init` crea bajo templates/. */
export const WORKSPACE_TEMPLATE_ASSET = 'templates/README_TEMPLATE.md';

/** Directorio de worktrees canónico (ADV-003, Warning 8). */
export const WORKSPACE_TREES_REL = 'projects/.trees/';

/** Versión del manifiesto workspace.json (ADV-007). */
export const WORKSPACE_MANIFEST_VERSION = 1;

/** Patrón kebab-case para el nombre del workspace (ADV-007 schema). */
export const WORKSPACE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// ---------------------------------------------------------------------------
// Helpers de texto y marcadores
// ---------------------------------------------------------------------------

/**
 * Normaliza saltos de línea CRLF -> LF para comparar contenido (ADV-005).
 * @param {string} s
 * @returns {string}
 */
function normalizeEol(s) {
  return s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Lee un archivo de texto devolviendo null si no existe o no se puede leer.
 * @param {string} filePath
 * @returns {string|null}
 */
function readText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Escribe un archivo de texto en UTF-8 sin BOM, siempre con saltos LF.
 * Normaliza CRLF->LF antes de escribir (incluso si el contenido origen tiene
 * CRLF por autocrlf). Crea directorios padre si faltan.
 * @param {string} filePath
 * @param {string} content
 */
function writeText(filePath, content) {
  const normalized = String(content).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  fs.ensureDirSync(path.dirname(filePath));
  fs.writeFileSync(filePath, normalized, { encoding: 'utf8' });
}

/**
 * Extrae el contenido dentro de los markers workspace de un archivo .md.
 * Devuelve { antes, bloque, despues, tieneMarker }.
 * @param {string} content
 * @returns {Object}
 */
function splitMarker(content) {
  const start = content.indexOf(WORKSPACE_MARKER_BEGIN);
  const end = content.indexOf(WORKSPACE_MARKER_END);

  if (start === -1 || end === -1 || end <= start) {
    return { antes: content, bloque: '', despues: '', tieneMarker: false };
  }

  return {
    antes: content.slice(0, start),
    bloque: content.slice(start + WORKSPACE_MARKER_BEGIN.length, end),
    despues: content.slice(end + WORKSPACE_MARKER_END.length),
    tieneMarker: true,
  };
}

/**
 * Construye el bloque completo con markers para un contenido dado (archivo nuevo).
 * El `inner` se limpia de saltos de línea sobrantes en los bordes.
 * @param {string} inner
 * @returns {string}
 */
function buildMarkerBlock(inner) {
  const clean = inner.replace(/^\n+/, '').replace(/\n+$/, '');
  return (
    WORKSPACE_MARKER_BEGIN + '\n' + clean + '\n' + WORKSPACE_MARKER_END + '\n'
  );
}

/**
 * Fusiona un bloque nuevo dentro de un archivo existente preservando lo de
 * fuera del marker (antes + bloque + despues). Si no hay marker, agrega el
 * bloque al final. Nunca destruye contenido ajeno al marker (ADV-001/002).
 * @param {string} existing - Contenido actual del archivo (o null si no existe)
 * @param {string} inner - Contenido nuevo dentro del marker
 * @returns {string}
 */
function mergeMarkerBlock(existing, inner) {
  const { antes, despues, tieneMarker } = splitMarker(existing ?? '');
  const block = buildMarkerBlock(inner);
  if (tieneMarker) {
    return antes + block + despues;
  }
  const separator = existing && existing.endsWith('\n') ? '' : '\n';
  return (existing ?? '') + separator + block + '\n';
}

/**
 * Lee un asset canónico desde src/assets/workspace/<rel>.
 * @param {string} rel
 * @returns {string}
 */
function readAsset(rel) {
  const assetPath = path.join(__dirname, '..', 'assets', 'workspace', rel);
  const content = readText(assetPath);
  if (content === null) {
    throw new Error(`Asset de workspace no encontrado: ${rel}`);
  }
  return content;
}

/**
 * Valida que ninguno de los componentes de una ruta sea symlink/junction
 * (ADV-010). Rechaza con un error descriptivo.
 * @param {string} p - Ruta a validar (puede ser archivo o directorio)
 * @throws {Error} si encuentra symlink/junction en algún componente
 */
function assertNoSymlinkComponents(p) {
  const resolved = path.resolve(p);
  const root = path.parse(resolved).root; // 'C:\' en Windows, '/' en POSIX
  const parts = resolved.slice(root.length).split(path.sep); // segmentos relativos a la raíz
  let acc = root;
  for (const part of parts) {
    if (!part) continue;
    acc = path.join(acc, part);
    try {
      const st = fsNative.lstatSync(acc);
      if (st.isSymbolicLink()) {
        throw new Error(
          `Ruta rechazada: "${acc}" es un symlink/junction. g360 workspace no escribe sobre enlaces simbólicos.`
        );
      }
    } catch (err) {
      if (err.code === 'ENOENT') continue; // aún no existe, OK para escritura
      if (err.message && err.message.includes('es un symlink')) throw err;
      throw err;
    }
  }
}

/**
 * Valida que se pueda escribir un archivo en `dest`: componentes sin
 * symlinks (ADV-010) y ningún componente padre existente que sea un archivo
 * regular (colisión "padre es archivo", ADV-009/Warning 5).
 * @param {string} dest - Ruta absoluta del archivo a escribir
 * @throws {Error} con mensaje accionable
 */
function assertWritePath(dest) {
  assertNoSymlinkComponents(dest);
  const resolved = path.resolve(dest);
  const root = path.parse(resolved).root;
  const parts = resolved.slice(root.length).split(path.sep); // segmentos relativos a la raíz
  // Caminar componentes padres (excluir el archivo final). Si alguno existe
  // y no es directorio, es una colisión archivo/directorio.
  let acc = root;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!parts[i]) continue;
    acc = path.join(acc, parts[i]);
    try {
      const st = fsNative.lstatSync(acc);
      if (!st.isDirectory()) {
        throw new Error(
          `Colisión: "${acc}" existe pero no es un directorio. No se puede escribir "${path.relative(
            root,
            resolved
          )}".`
        );
      }
    } catch (err) {
      if (err.code === 'ENOENT') continue; // padre ausente, se creará al escribir
      if (err.message && err.message.includes('Colisión')) throw err;
      throw err;
    }
  }
}

// ---------------------------------------------------------------------------
// Lectura de assets y plantillas
// ---------------------------------------------------------------------------

/**
 * Lee el template de un asset .md (reemplaza placeholders <nombre> y <fecha-iso>).
 * @param {string} rel - ruta relativa dentro src/assets/workspace
 * @param {Object} ctx - { name, now }
 * @returns {string}
 */
function renderAsset(rel, ctx) {
  let content = readAsset(rel);
  content = content.replace(/<nombre>/g, ctx.name);
  content = content.replace(/<fecha-iso>/g, ctx.now);
  return content;
}

// ---------------------------------------------------------------------------
// Planner (ADV-009): simula todo antes de escribir
// ---------------------------------------------------------------------------

/**
 * Resultado de planificación de una operación de escritura.
 * @typedef {Object} PlanEntry
 * @property {string} action - 'create' | 'update' | 'unchanged' | 'preserved' | 'skip'
 * @property {string} path - ruta absoluta del archivo
 * @property {string} rel - ruta relativa al targetDir (para reportar)
 * @property {string} reason
 * @property {boolean} willWrite
 * @property {string|null} error
 * @property {string|null} existingContent - contenido actual del archivo (null si no existe)
 */

/**
 * Evalúa si un archivo gestionado se creará, actualizará, dejará unchanged o se
 * preservará. No escribe nada.
 *
 * Semántica de --force (Warning 7):
 *   - Archivo existente SIN marker = preserved, nunca se sobrescribe (ni con --force).
 *   - Archivo existente CON marker y contenido igual = unchanged.
 *   - Archivo existente CON marker y contenido distinto:
 *       * init sin --force  -> preserved (se respeta la edición del usuario)
 *       * init con --force  -> update (se refresca el bloque dentro del marker)
 *       * sync              -> update (siempre actualiza la allowlist)
 * @param {string} dest - ruta absoluta del archivo destino
 * @param {string} rel - ruta relativa al targetDir (para reportar)
 * @param {string} newInner - contenido nuevo DENTRO del marker (ya renderizado)
 * @param {boolean} force - si --force está activo
 * @param {boolean} protectedFile - si es COLA.md o workspace.json
 * @param {boolean} dryRun - si es dry-run (nada se escribe)
 * @param {boolean} alwaysUpdate - si es true (sync), se actualiza aunque no haya --force
 * @returns {PlanEntry}
 */
function planFile(
  dest,
  rel,
  newInner,
  force,
  protectedFile,
  dryRun,
  alwaysUpdate = false
) {
  const exists = fs.existsSync(dest);
  const wouldWrite = (action) =>
    action === 'create' || action === 'update'; // lógico, independientemente de dryRun
  const willWrite = (action) => wouldWrite(action) && !dryRun;

  // Colisión archivo/directorio: si el destino existe y es directorio.
  if (exists && fsNative.lstatSync(dest).isDirectory()) {
    return {
      action: 'skip',
      path: dest,
      rel,
      reason: 'colisión: el destino es un directorio, no se puede escribir archivo',
      wouldWrite: false,
      willWrite: false,
      error: `EISDIR: no se puede escribir archivo sobre directorio "${rel}"`,
      existingContent: null,
    };
  }

  // Archivo protegido (COLA.md, workspace.json): se crea si falta, nunca se
  // sobrescribe si ya existe (ni con --force).
  if (protectedFile) {
    if (!exists) {
      return {
        action: 'create',
        path: dest,
        rel,
        reason: 'archivo protegido ausente: se crea una vez',
        wouldWrite: true,
        willWrite: willWrite('create'),
        error: null,
        existingContent: null,
      };
    }
    return {
      action: 'preserved',
      path: dest,
      rel,
      reason: 'archivo protegido existente: se preserva (ni con --force)',
      wouldWrite: false,
      willWrite: false,
      error: null,
      existingContent: readText(dest) ?? null,
    };
  }

  if (!exists) {
    return {
      action: 'create',
      path: dest,
      rel,
      reason: 'archivo ausente: se crea con bloque marker',
      wouldWrite: true,
      willWrite: willWrite('create'),
      error: null,
      existingContent: null,
    };
  }

  const existingContent = readText(dest) ?? '';
  const { tieneMarker } = splitMarker(existingContent);

  if (!tieneMarker) {
    return {
      action: 'preserved',
      path: dest,
      rel,
      reason: 'archivo existente sin marker workspace: se preserva (ni con --force)',
      wouldWrite: false,
      willWrite: false,
      error: null,
      existingContent,
    };
  }

  // Tiene marker: decidir update vs unchanged comparando normalizado (ADV-005).
  const existingInner = splitMarker(existingContent).bloque;
  const same =
    normalizeEol(existingInner).trim() === normalizeEol(newInner).trim();

  if (same) {
    return {
      action: 'unchanged',
      path: dest,
      rel,
      reason: 'contenido equivalente (CRLF->LF normalizado): sin cambios',
      wouldWrite: false,
      willWrite: false,
      error: null,
      existingContent,
    };
  }

  // Contenido distinto dentro del marker.
  const canUpdate = force || alwaysUpdate;
  if (canUpdate) {
    return {
      action: 'update',
      path: dest,
      rel,
      reason: 'contenido diferente dentro del marker: se actualiza el bloque',
      wouldWrite: true,
      willWrite: willWrite('update'),
      error: null,
      existingContent,
    };
  }

  return {
    action: 'preserved',
    path: dest,
    rel,
    reason: 'contenido diferente dentro del marker: se preserva (falta --force)',
    wouldWrite: false,
    willWrite: false,
    error: null,
    existingContent,
  };
}

// ---------------------------------------------------------------------------
// Operaciones init / sync
// ---------------------------------------------------------------------------

/**
 * Valida que la raíz destino no contenga symlinks/junction en sus componentes
 * y que no sea un checkout git con layout ajeno (ADV-003, ADV-010).
 * @param {string} targetDir
 * @param {Object} opts
 * @param {boolean} [opts.dryRun=false]
 * @returns {void}
 * @throws {Error} con mensaje accionable
 */
function validateTarget(targetDir, { dryRun = false } = {}) {
  assertNoSymlinkComponents(targetDir);

  const dotGit = path.join(targetDir, '.git');
  if (fs.existsSync(dotGit)) {
    const hasWorkspace = fs.existsSync(path.join(targetDir, 'workspace.json'));
    const hasPkg = fs.existsSync(path.join(targetDir, 'package.json'));
    if (!hasWorkspace && !hasPkg) {
      throw new Error(
        `Destino "${targetDir}" tiene .git pero no parece ser raíz de workspace G360 (falta workspace.json o package.json). ` +
          `Use un directorio fuera del checkout o inicialice el workspace primero.`
      );
    }
  }
}

/**
 * Valida TODAS las rutas gestionadas (archivos y templates/, incluidos los que
 * no se escribirán) para rechazar symlink/junction y colisiones padre-archivo
 * antes de planificar o escribir (ADV-010).
 * @param {string[]} paths - rutas absolutas a validar
 * @throws {Error} con el primer error accionable
 */
function assertManagedPathsSafe(paths) {
  const errors = [];
  for (const dest of paths) {
    try {
      assertWritePath(dest);
    } catch (err) {
      errors.push(err.message || String(err));
    }
  }
  if (errors.length > 0) {
    throw new Error(errors[0]);
  }
}

/**
 * Valida el manifiesto workspace.json como precondición de sync (Critical 2).
 * Devuelve { valid, errors }. Ausente o inválido => sync aborta con exit 2.
 * @param {string} targetDir
 * @returns {{valid:boolean, errors:string[], data:Object|null}}
 */
function loadWorkspaceManifest(targetDir) {
  const wsDest = path.join(targetDir, 'workspace.json');
  if (!fs.existsSync(wsDest)) {
    return {
      valid: false,
      errors: [`workspace.json ausente en "${targetDir}". Ejecute primero "g360 workspace init".`],
      data: null,
    };
  }
  let data;
  try {
    data = fs.readJsonSync(wsDest);
  } catch (err) {
    return {
      valid: false,
      errors: [`workspace.json no es JSON válido: ${err.message}`],
      data: null,
    };
  }
  const result = validateWorkspaceManifest(data);
  if (!result.valid) {
    return { valid: false, errors: result.errors, data };
  }
  return { valid: true, errors: [], data };
}

/**
 * Valida el nombre del workspace contra el patrón kebab-case (Warning 6).
 * @param {string} name
 * @returns {string|null} mensaje de error o null si es válido
 */
function validateWorkspaceName(name) {
  if (!WORKSPACE_NAME_PATTERN.test(name)) {
    return `Nombre de workspace inválido "${name}": debe ser kebab-case (ej. mi-workspace).`;
  }
  return null;
}

/**
 * Contenido inner (sin markers) de un asset .md para comparar y escribir.
 * @param {string} rel
 * @param {Object} ctx
 * @returns {string}
 */
function assetInner(rel, ctx) {
  return splitMarker(renderAsset(rel, ctx)).bloque;
}

/**
 * Ejecuta las escrituras planificadas (solo las que willWrite === true).
 * Para .md usa mergeMarkerBlock (preserva antes/despues del marker).
 * Para workspace.json escribe el JSON completo.
 * @param {Array} entries
 * @param {boolean} dryRun
 * @param {Object} writers - mapa rel -> función que escribe el contenido
 */
async function executeWrites(entries, dryRun, writers) {
  if (dryRun) return;
  for (const entry of entries) {
    if (!entry.willWrite) continue;
    const writer = writers[entry.rel];
    if (writer) await writer();
  }
}

/**
 * Valida que el nombre del workspace cumpla el patrón; si no, lanza (exit 2).
 * @param {string} name
 * @throws {Error}
 */
function requireValidWorkspaceName(name) {
  const err = validateWorkspaceName(name);
  if (err) throw new Error(err);
}

/**
 * Planifica y ejecuta `init`. Devuelve un resultado con entradas de plan y
 * estado de escritura. No lanza por archivos existentes sin marker (se
 * preservan).
 * @param {string} targetDir
 * @param {Object} opts
 * @param {string} [opts.name]
 * @param {boolean} [opts.force=false]
 * @param {boolean} [opts.dryRun=false]
 * @returns {Object}
 */
export async function initWorkspace(targetDir, opts = {}) {
  const { name = 'workspace', force = false, dryRun = false } = opts;
  const now = new Date().toISOString();
  const ctx = { name, now };

  requireValidWorkspaceName(name);
  validateTarget(targetDir, { dryRun });
  // lstat de la raíz ya hecho en validateTarget; validar cada dest gestionado
  // (archivos raíz, templates/ y projects/COLA.md, .trees/.gitignore).
  assertManagedPathsSafe([
    ...WORKSPACE_ROOT_ASSETS.map((rel) => path.join(targetDir, rel)),
    path.join(targetDir, WORKSPACE_TEMPLATE_ASSET),
    path.join(targetDir, 'projects', 'COLA.md'),
    path.join(targetDir, WORKSPACE_TREES_REL, '.gitignore'),
  ]);

  const entries = [];
  const writers = {};

  // 1. assets raíz (AGENTS.md, WORKTREES.md, README.md, workspace.json)
  const writePaths = [];
  for (const rel of WORKSPACE_ROOT_ASSETS) {
    const dest = path.join(targetDir, rel);
    let newInner;
    const isMd = rel.endsWith('.md');

    if (rel === 'workspace.json') {
      const template = readAsset('workspace.json');
      newInner = template
        .replace(/"mi-workspace"/g, JSON.stringify(name))
        .replace(/<fecha-iso>/g, now)
        .replace(/<fecha-iso>/g, now);
    } else {
      newInner = isMd ? assetInner(rel, ctx) : renderAsset(rel, ctx);
    }

    const protectedFile = WORKSPACE_PROTECTED.includes(rel);
    const plan = planFile(dest, rel, newInner, force, protectedFile, dryRun);
    entries.push(plan);
    if (plan.wouldWrite) writePaths.push({ dest, rel, isMd, newInner, plan });
  }

  // 2. plantilla templates/README_TEMPLATE.md (ADV-006: templates/ extras preserved)
  const templateRel = WORKSPACE_TEMPLATE_ASSET;
  const templateDest = path.join(targetDir, templateRel);
  const templateInner = assetInner(templateRel, ctx);
  const planTemplate = planFile(
    templateDest,
    templateRel,
    templateInner,
    force,
    false,
    dryRun
  );
  entries.push(planTemplate);
  if (planTemplate.wouldWrite)
    writePaths.push({
      dest: templateDest,
      rel: templateRel,
      isMd: true,
      newInner: templateInner,
      plan: planTemplate,
    });

  // 3. projects/ y projects/COLA.md solo si no existe (ADV-004)
  const projectsDir = path.join(targetDir, 'projects');
  const colaDest = path.join(projectsDir, 'COLA.md');
  const colaExists = fs.existsSync(colaDest);
  const planCola = {
    action: colaExists ? 'preserved' : 'create',
    path: colaDest,
    rel: 'projects/COLA.md',
    reason: colaExists
      ? 'COLA.md ya existe: se preserva (init no la sobrescribe)'
      : 'COLA.md ausente: se crea en projects/',
    wouldWrite: !colaExists,
    willWrite: !dryRun && !colaExists,
    error: null,
    existingContent: colaExists ? readText(colaDest) ?? null : null,
  };
  entries.push(planCola);
  // COLA.md se escribe RAW (su contenido ya trae su propio bloque de markers),
  // por tanto NO se registra en writePaths (evita anidar markers via
  // mergeMarkerBlock). Su writer raw se registra abajo.

  // 4. projects/.trees/ con .gitignore que contiene `*` (ADV-003, Warning 8)
  const treesDir = path.join(targetDir, WORKSPACE_TREES_REL);
  const treesGitignore = path.join(treesDir, '.gitignore');
  const treesExists = fs.existsSync(treesDir);
  let planTrees;
  if (treesExists && fsNative.lstatSync(treesDir).isFile()) {
    // Colisión: projects/.trees existe pero es un archivo, no un directorio.
    planTrees = {
      action: 'skip',
      path: treesDir,
      rel: WORKSPACE_TREES_REL,
      reason: 'colisión: projects/.trees existe pero es un archivo, no un directorio',
      wouldWrite: false,
      willWrite: false,
      error: `EISDIR: projects/.trees es un archivo, no se puede crear el directorio de worktrees`,
      existingContent: null,
    };
  } else {
    planTrees = {
      action: treesExists ? 'unchanged' : 'create',
      path: treesDir,
      rel: WORKSPACE_TREES_REL,
      reason: treesExists
        ? 'projects/.trees/ ya existe: sin cambios'
        : 'projects/.trees/ creado con .gitignore (`*` para no versionar worktrees)',
      wouldWrite: !treesExists,
      willWrite: !dryRun && !treesExists,
      error: null,
    };
  }
  entries.push(planTrees);
  if (planTrees.wouldWrite)
    writePaths.push({
      dest: treesGitignore,
      rel: WORKSPACE_TREES_REL,
      isMd: false,
      newInner: '*\n',
      plan: planTrees,
    });

  // Security B / ADV-009: validar TODAS las rutas de escritura (symlinks,
  // colisiones padre-archivo) incluso en dry-run, antes de escribir algo.
  const writeErrors = [];
  for (const wp of writePaths) {
    try {
      assertWritePath(wp.dest);
    } catch (err) {
      writeErrors.push(err.message || err);
    }
  }
  // COLA.md se escribe RAW fuera de writePaths: validar también cuando
  // wouldWrite (incluido dry-run) para reportar junction/symlink en projects/
  // sin escribir nada.
  if (planCola.wouldWrite) {
    try {
      assertWritePath(colaDest);
    } catch (err) {
      writeErrors.push(err.message || err);
    }
  }
  const errores = entries.filter((e) => e.error).concat(writeErrors);
  if (errores.length > 0) {
    throw new Error(
      errores[0] || `No se pudo inicializar el workspace en "${targetDir}".`
    );
  }

  // Registrar writers solo para lo que realmente se escribe (willWrite).
  for (const wp of writePaths) {
    if (!wp.plan.willWrite) continue;
    writers[wp.rel] = () => {
      const contentToWrite = wp.isMd
        ? mergeMarkerBlock(wp.plan.existingContent, wp.newInner)
        : wp.newInner;
      writeText(wp.dest, contentToWrite);
    };
  }
  if (planCola.willWrite) {
    // COLA.md se escribe RAW (su propio bloque de markers); su ruta ya quedó
    // validada arriba (planCola.wouldWrite).
    writers['projects/COLA.md'] = () => {
      fs.ensureDirSync(projectsDir);
      writeText(colaDest, readAsset('COLA.md'));
    };
  }
  // projects/.trees/ ya quedó registrado en el loop de writePaths (escribe
  // projects/.trees/.gitignore con `*`); writeText crea los dirs padre.

  await executeWrites(entries, dryRun, writers);

  const created = entries.filter((e) => e.action === 'create').length;
  const updated = entries.filter((e) => e.action === 'update').length;
  const unchanged = entries.filter((e) => e.action === 'unchanged').length;
  const preserved = entries.filter((e) => e.action === 'preserved').length;

  return {
    status: dryRun ? 'dry-run' : 'ok',
    targetDir,
    name,
    version: WORKSPACE_MANIFEST_VERSION,
    dryRun,
    entries,
    summary: { created, updated, unchanged, preserved, total: entries.length },
  };
}

/**
 * Planifica y ejecuta `sync`. Actualiza solo la allowlist exacta dentro de
 * markers; preserva COLA.md, workspace.json, projects/.trees y extras en
 * templates/. Exige workspace.json válido como precondición (Critical 2).
 * @param {string} targetDir
 * @param {Object} opts
 * @param {boolean} [opts.dryRun=false]
 * @returns {Object}
 */
export async function syncWorkspace(targetDir, opts = {}) {
  const { dryRun = false } = opts;
  const now = new Date().toISOString();

  // Critical 2: sync exige workspace.json válido antes de escribir.
  const manifest = loadWorkspaceManifest(targetDir);
  if (!manifest.valid) {
    const error = new Error(
      `sync abortado: ${manifest.errors.join(' ')}`
    );
    error.code = 'WORKSPACE_MANIFEST_INVALID';
    throw error;
  }

  validateTarget(targetDir, { dryRun });
  // Validar cada archivo de la allowlist (incluye templates/ y archivos) antes
  // de planificar: rechaza symlink/junction aunque el archivo quede unchanged.
  assertManagedPathsSafe(
    WORKSPACE_SYNC_ALLOWLIST.map((rel) => path.join(targetDir, rel))
  );

  const entries = [];
  const writers = {};

  // Allowlist exacta (ADV-006): solo estos 4 archivos, dentro de markers.
  // sync SIEMPRE actualiza archivos con marker que difieren (alwaysUpdate=true).
  // Usa el nombre del manifiesto para que sync respete el nombre del init.
  const wsName = (manifest.data && manifest.data.name) || path.basename(targetDir);
  const writePaths = [];
  for (const rel of WORKSPACE_SYNC_ALLOWLIST) {
    const dest = path.join(targetDir, rel);
    const ctx = { name: wsName, now };
    const newInner = assetInner(rel, ctx);

    const plan = planFile(dest, rel, newInner, false, false, dryRun, true);
    entries.push(plan);
    if (plan.wouldWrite) writePaths.push({ dest, rel, isMd: true, newInner, plan });
  }

  // Security B / ADV-009: validar TODAS las rutas de escritura incluso en
  // dry-run, antes de escribir algo.
  const writeErrors = [];
  for (const wp of writePaths) {
    try {
      assertWritePath(wp.dest);
    } catch (err) {
      writeErrors.push(err.message || err);
    }
  }
  const errores = entries.filter((e) => e.error).concat(writeErrors);
  if (errores.length > 0) {
    throw new Error(
      errores[0] || `No se pudo sincronizar el workspace en "${targetDir}".`
    );
  }

  // Registrar writers solo para lo que realmente se escribe (willWrite).
  for (const wp of writePaths) {
    if (!wp.plan.willWrite) continue;
    writers[wp.rel] = () =>
      writeText(wp.dest, mergeMarkerBlock(wp.plan.existingContent, wp.newInner));
  }

  // COLA.md y workspace.json: preservados, nunca tocados por sync (ADV-001).
  const colaDest = path.join(targetDir, 'projects', 'COLA.md');
  const wsDest = path.join(targetDir, 'workspace.json');
  entries.push({
    action: 'preserved',
    path: colaDest,
    rel: 'projects/COLA.md',
    reason: 'COLA.md: protected, sync nunca la toca',
    willWrite: false,
    error: null,
    existingContent: manifest.data ? JSON.stringify(manifest.data) : null,
  });
  entries.push({
    action: 'preserved',
    path: wsDest,
    rel: 'workspace.json',
    reason: 'workspace.json: protected, sync nunca la toca',
    willWrite: false,
    error: null,
    existingContent: manifest.data ? JSON.stringify(manifest.data) : null,
  });

  // projects/.trees/ preservado.
  const treesDir = path.join(targetDir, WORKSPACE_TREES_REL);
  entries.push({
    action: 'preserved',
    path: treesDir,
    rel: WORKSPACE_TREES_REL,
    reason: 'projects/.trees: preserved, sync nunca lo toca',
    willWrite: false,
    error: null,
  });

  await executeWrites(entries, dryRun, writers);

  const created = entries.filter((e) => e.action === 'create').length;
  const updated = entries.filter((e) => e.action === 'update').length;
  const unchanged = entries.filter((e) => e.action === 'unchanged').length;
  const preserved = entries.filter((e) => e.action === 'preserved').length;

  return {
    status: dryRun ? 'dry-run' : 'ok',
    targetDir,
    dryRun,
    entries,
    summary: { created, updated, unchanged, preserved, total: entries.length },
  };
}

/**
 * Valida un objeto workspace.json contra el schema workspace-schema.json
 * (ADV-007, ADV-011). Devuelve { valid, errors }.
 * @param {Object} data
 * @returns {Object}
 */
export function validateWorkspaceManifest(data) {
  const schemaPath = path.join(__dirname, '..', 'schemas', 'workspace-schema.json');
  let schema;
  try {
    schema = fs.readJsonSync(schemaPath);
  } catch (err) {
    return { valid: false, errors: [`No se pudo leer el schema workspace-schema.json: ${err.message}`] };
  }

  // El schema declara draft-2020-12; usar Ajv 2020 y registrar el meta-schema
  // bajo la clave exacta que referencia el schema (como hace validate-assets.js).
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const meta2020 = ajv.getSchema('https://json-schema.org/draft/2020-12/schema');
  ajv.addMetaSchema(meta2020.schema, 'http://json-schema.org/draft-2020-12/schema#');

  let compiled;
  try {
    compiled = ajv.compile(schema);
  } catch (err) {
    return { valid: false, errors: [`Schema workspace-schema.json inválido: ${err.message}`] };
  }

  const valid = compiled(data);
  if (valid) return { valid: true, errors: [] };

  const errors = (compiled.errors || []).map(
    (err) => `${err.instancePath || '(raíz)'} ${err.message}`
  );
  return { valid: false, errors };
}
