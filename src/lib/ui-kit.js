/**
 * @file ui-kit.js
 * @description Logica de `g360 ui init` y `g360 ui update`: copia versionada
 * del kit minimo (web o flet) al proyecto, valida que el proyecto use tokens
 * v2, escribe ui.json y permite update --dry-run / apply sin pisar cambios
 * locales del usuario. Puro, inyeccion de fs, sin dependencias nuevas.
 *
 * Diseño DI: las funciones que tocan disco reciben `fsLike` (por defecto el
 * fs real de node) para que los tests no mocken fs. Los destinos se validan
 * para que queden contenidos dentro de projectDir y se rechazan symlinks.
 */

import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  writeFileSync,
  accessSync,
  realpathSync,
} from 'node:fs';
import { readJsonSafe } from './json-io.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Ruta del kit dentro del paquete CLI. */
export const KIT_DIR = path.join(__dirname, '../assets/kit');

/** Nombre del archivo de registro del kit en la raiz del proyecto. */
export const UI_JSON = 'ui.json';

/** Directorio de estado de g360 dentro del proyecto. */
export const UI_STATES_DIR = '.g360';

/** Nombre del manifiesto de estados de UI. */
export const UI_STATES_FILE = 'ui-states.json';

/** Ruta del spec de Playwright que copia `ui init` (adaptador web). */
export const E2E_SPEC_SRC = path.join(__dirname, '../assets/kit/web/e2e/g360-ui.spec.ts');
export const E2E_SPEC_DEST = 'e2e/g360-ui.spec.ts';

/** Nombres de archivo del kit que nunca se sobrescriben sin --force. */
export const KIT_FILES = {
  web: ['g360-kit.css.js', 'app-shell.js', 'page-header.js', 'kpi-card.js', 'data-table.js', 'form-set.js', 'modal.js', 'toast.js', 'states.js'],
  flet: ['g360_flet_kit.py', 'g360_ui_state.py'],
};

/** Codigo de salida: error de herramienta/uso. */
export const EXIT_TOOL = 2;

/** Cabecera de comentarios que se escribe en design-lint.allow. */
export const DESIGN_LINT_ALLOW_HEADER = `# design-lint.allow - Allowlist de caminos literales (globs rechazados por diseno).\n# Una ruta por linea. '#' comenta. Copiado por 'g360 ui init'.\n# node_modules|dist|build|target|.g360 se excluyen automaticamente.\n`;

/** Default del manifiesto que escribe ui init para el adaptador web. */
export const DEFAULT_WEB_MANIFEST = {
  schema: '1.0',
  app: 'g360-ui',
  adapter: 'web',
  viewports: { desktop: [1440, 900], mobile: [390, 844] },
  themes: ['dark', 'light'],
  states: [
    { name: 'data', route: 'data', readiness: 'hydrated' },
    { name: 'loading', route: 'loading', readiness: 'idle' },
    { name: 'empty', route: 'empty', readiness: 'idle' },
    { name: 'error', route: 'error', readiness: 'idle' },
  ],
  maxDiffRatio: 0.002,
};

/** Default del manifiesto que escribe ui init para el adaptador flet. */
export const DEFAULT_FLET_MANIFEST = {
  schema: '1.0',
  app: 'g360-ui',
  adapter: 'flet',
  viewports: { desktop: [1440, 900], mobile: [390, 844] },
  themes: ['dark', 'light'],
  states: [
    { name: 'data', route: 'data', readiness: 'hydrated' },
    { name: 'loading', route: 'loading', readiness: 'idle' },
    { name: 'empty', route: 'empty', readiness: 'idle' },
    { name: 'error', route: 'error', readiness: 'idle' },
  ],
  maxDiffRatio: 0.002,
};

/* ========================================================================
   Deteccion de adaptador y precondicion tokens v2
   ======================================================================== */

/**
 * Detecta el adaptador del proyecto inspeccionando archivos de manifiesto.
 * - flet: pyproject.toml / requirements*.txt que mencionan flet.
 * - web: package.json con vite / lit / svelte / react / solid / astro.
 * @param {Object} fsLike
 * @param {string} projectDir
 * @returns {'web'|'flet'|null}
 */
export function detectAdapter(fsLike, projectDir) {
  const pkgPath = path.join(projectDir, 'package.json');
  let pkg;
  try {
    pkg = fsLike.readJsonSync ? fsLike.readJsonSync(pkgPath) : readJsonSafe(pkgPath);
  } catch {
    pkg = null;
  }
  if (pkg) {
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const names = Object.keys(deps).map((n) => n.toLowerCase());
    if (names.some((n) => ['vite', 'lit', 'svelte', 'react', 'solid', 'astro'].includes(n))) {
      return 'web';
    }
  }

  for (const rel of ['pyproject.toml', 'requirements.txt', 'requirements.in', 'requirements/base.txt', 'requirements/dev.txt']) {
    const fpath = path.join(projectDir, rel);
    let content;
    try {
      content = fsLike.readFileSync ? fsLike.readFileSync(fpath, 'utf8') : readFileSync(fpath, 'utf8');
    } catch {
      continue;
    }
    const lower = content.toLowerCase();
    if (lower.includes('flet')) return 'flet';
  }
  return null;
}

/**
 * Lee g360-tokens.json del proyecto y valida que sea schema 2.0.
 * @param {Object} fsLike
 * @param {string} projectDir
 * @returns {{ok: boolean, tokenSchema?: string, error?: string}}
 */
export function detectTokenSchemaV2(fsLike, projectDir) {
  const jsonPath = path.join(projectDir, 'g360-tokens.json');
  let data;
  try {
    data = fsLike.readJsonSync ? fsLike.readJsonSync(jsonPath) : readJsonSafe(jsonPath);
  } catch {
    return { ok: false, error: 'No se encontro g360-tokens.json. Corra primero "g360 tokens" (proyecto v1 sin tokens v2).' };
  }
  if (data.schema !== '2.0') {
    return { ok: false, error: `g360-tokens.json tiene schema '${data.schema}'. Se requiere schema '2.0'. Corra "g360 tokens" para regenerar.` };
  }
  return { ok: true, tokenSchema: data.schema };
}

/**
 * Valida precondicion de tokens v2. Si falla, devuelve {ok:false, error}.
 * @param {Object} fsLike
 * @param {string} projectDir
 * @returns {{ok: boolean, error?: string}}
 */
export function requireTokensV2(fsLike, projectDir) {
  return detectTokenSchemaV2(fsLike, projectDir);
}

/* ========================================================================
   Utilidades de contencion y hashes
   ======================================================================== */

/**
 * Resuelve el ancestro existente más cercano de `dirPath` usando realpath.
 * Sube componente por componente hasta encontrar un camino que exista en disco
 * y lo resuelve (seguindo symlinks de directorios intermedios). Si nada existe,
 * devuelve el path original resuelto sin seguir symlinks.
 * @param {string} dirPath
 * @returns {string}
 */
function realpathAncestor(dirPath) {
  let cursor = path.resolve(dirPath);
  while (true) {
    try {
      return realpathSync(cursor);
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        // Llegamos a la raiz y no existe: devolver el path tal cual.
        return cursor;
      }
      cursor = parent;
    }
  }
}

/**
 * Resuelve y valida que un destino quede contenido dentro de projectDir.
 * Rechaza rutas que escapen (..), rutas absolutas y symlinks.
 * @param {string} projectDir
 * @param {string} destRel Ruta relativa al proyecto
 * @returns {{ok: boolean, abs?: string, error?: string}}
 */
export function validarDestino(projectDir, destRel) {
  const projectAbs = path.resolve(projectDir);
  const destAbs = path.resolve(projectAbs, destRel);
  // Rechaza rutas absolutas o con .. que escapen del proyecto.
  if (!destAbs.startsWith(projectAbs + path.sep) && destAbs !== projectAbs) {
    return { ok: false, error: `Destino fuera del proyecto (contencion violada): ${destRel}` };
  }
  // Resuelve symlinks de ancestros existentes del proyecto y del destino,
  // para no confiar solo en lstat del ultimo componente (un symlink intermedio
  // puede redirigir el destino fuera del proyecto real).
  const projectReal = realpathAncestor(projectAbs);
  const destReal = realpathAncestor(destAbs);
  // Si el destino real no queda contenido en el proyecto real, rechazamos.
  if (!destReal.startsWith(projectReal + path.sep) && destReal !== projectReal) {
    return { ok: false, error: `Destino fuera del proyecto (contencion violada): ${destRel}` };
  }
  // Rechaza symlinks en el camino del destino (no se escriben sobre symlinks).
  try {
    const stat = lstatSync(destAbs);
    if (stat.isSymbolicLink()) {
      return { ok: false, error: `El destino es un symlink, se rechaza por seguridad: ${destRel}` };
    }
  } catch {
    // Si no existe aun, ok.
  }
  return { ok: true, abs: destAbs };
}

/** Hash sha256 (hex) del contenido de un archivo. */
export function hashFile(filePath) {
  const buf = readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

/** Lee JSON seguro (devuelve null si no existe o es invalido). */
export function readUiJson(projectDir) {
  const uiJsonPath = path.join(projectDir, UI_JSON);
  if (!existsSync(uiJsonPath)) return null;
  return readJsonSafe(uiJsonPath);
}

/* ========================================================================
   init
   ======================================================================== */

/**
 * Copia el kit del stack al proyecto, crea/escribe ui.json y design-lint.allow.
 * @param {Object} opts { projectDir, adapter?, force?, dryRun?, fsLike?, manifest? }
 * @returns {{ok: boolean, written?: Array, uiJson?: Object, error?: string, dryRun?: boolean}}
 */
export async function initKit({
  projectDir = '.',
  adapter: adapterArg,
  force = false,
  dryRun = false,
  fsLike = fs,
  manifest = null,
} = {}) {
  const projectAbs = path.resolve(projectDir);
  if (!fsLike.existsSync ? !existsSync(projectAbs) : !fsLike.existsSync(projectAbs)) {
    return { ok: false, error: `Directorio del proyecto no encontrado: ${projectAbs}`, exitCode: EXIT_TOOL };
  }

  // 1. Detectar/validar adapter.
  let adapter = adapterArg;
  if (!adapter) {
    adapter = detectAdapter(fsLike, projectAbs);
  }
  if (adapter !== 'web' && adapter !== 'flet') {
    return { ok: false, error: 'No se pudo detectar el adaptador (web/flet). Usá --adapter web|flet.', exitCode: EXIT_TOOL };
  }

  // 2. Precondicion: tokens v2.
  const tokensOk = requireTokensV2(fsLike, projectAbs);
  if (!tokensOk.ok) {
    return { ok: false, error: tokensOk.error, exitCode: EXIT_TOOL };
  }

  // 3. Definir destinos y archivos segun adapter.
  const srcKitDir = path.join(KIT_DIR, adapter);
  let destKitDir, manifestDefault, kitFiles, stateHelperDest;
  if (adapter === 'web') {
    destKitDir = path.join(projectAbs, 'src', 'ui', 'kit');
    kitFiles = KIT_FILES.web;
    manifestDefault = manifest ?? DEFAULT_WEB_MANIFEST;
  } else {
    destKitDir = path.join(projectAbs, 'src', 'core');
    kitFiles = KIT_FILES.flet;
    manifestDefault = manifest ?? DEFAULT_FLET_MANIFEST;
    stateHelperDest = path.join(destKitDir, 'g360_ui_state.py');
  }

  // Validar contencion del destino del kit.
  const cont = validarDestino(projectAbs, path.relative(projectAbs, destKitDir));
  if (!cont.ok) return { ok: false, error: cont.error, exitCode: EXIT_TOOL };

  // 4. Si existe ui.json y no --force, error (no sobrescribir registro sin consentimiento).
  const uiJsonPath = path.join(projectAbs, UI_JSON);
  const uiJsonExists = (fsLike.existsSync ? fsLike.existsSync(uiJsonPath) : existsSync(uiJsonPath));
  if (uiJsonExists && !force && !dryRun) {
    return { ok: false, error: `Ya existe ${UI_JSON}. Usá --force para re-inicializar o 'g360 ui update' para actualizar.`, exitCode: EXIT_TOOL };
  }

  // 5. Listar archivos del kit que ya existen (para reportar sin --force).
  const existing = [];
  for (const file of kitFiles) {
    const destPath = path.join(destKitDir, file);
    if ((fsLike.existsSync ? fsLike.existsSync(destPath) : existsSync(destPath))) {
      // Rechazar si es symlink.
      try {
        const st = lstatSync(destPath);
        if (st.isSymbolicLink()) {
          return { ok: false, error: `El archivo del kit es un symlink, se rechaza: ${file}`, exitCode: EXIT_TOOL };
        }
      } catch {}
      existing.push(file);
    }
  }
  if (existing.length > 0 && !force && !dryRun) {
    return {
      ok: false,
      error: `Ya existen archivos del kit sin --force: ${existing.join(', ')}. Re-run con --force para sobrescribir, o usá 'g360 ui update'.`,
      exitCode: EXIT_TOOL,
      existing,
    };
  }

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      adapter,
      tokenSchema: '2.0',
      destKitDir,
      files: kitFiles,
      existing,
      message: `dry-run: se copiarían ${kitFiles.length} archivo(s) del kit ${adapter} a ${destKitDir} + ${UI_JSON} + design-lint.allow`,
    };
  }

  // 6. Copiar archivos del kit (sobreescribir solo si --force o no existían).
  const written = [];
  mkdirSync(destKitDir, { recursive: true });
  for (const file of kitFiles) {
    const src = path.join(srcKitDir, file);
    const dest = path.join(destKitDir, file);
    copyFileSync(src, dest);
    written.push(file);
  }

  // 7. Escribir el helper de estado Flet si corresponde (g360_ui_state.py ya esta en kitFiles).
  // Nada extra: g360_ui_state.py se copia como cualquier archivo del kit.

  // 8. Escribir design-lint.allow si no existe (sin sobrescribir sin force).
  const allowPath = path.join(projectAbs, 'design-lint.allow');
  const allowExists = existsSync(allowPath);
  if (!allowExists || force) {
    writeFileSync(allowPath, DESIGN_LINT_ALLOW_HEADER, 'utf8');
    written.push('design-lint.allow');
  }

  // 9. Escribir ui.json (registro del kit instalado).
  const sourceHashes = {};
  for (const file of kitFiles) {
    sourceHashes[file] = hashFile(path.join(srcKitDir, file));
  }
  const uiJson = {
    kitVersion: '1.0.0',
    tokenSchema: '2.0',
    adapter,
    source: 'src/assets/kit',
    files: kitFiles,
    sourceHashes,
    installedAt: new Date().toISOString(),
  };
  writeFileSync(uiJsonPath, JSON.stringify(uiJson, null, 2) + '\n', 'utf8');
  written.push(UI_JSON);

  // 10. (web) Copiar el spec de Playwright al proyecto (sin --force no se pisa un existente).
  if (adapter === 'web') {
    const specDestAbs = path.join(projectAbs, E2E_SPEC_DEST);
    const specExists = existsSync(specDestAbs);
    if (!specExists || force) {
      const specDir = path.dirname(specDestAbs);
      mkdirSync(specDir, { recursive: true });
      copyFileSync(E2E_SPEC_SRC, specDestAbs);
      written.push(E2E_SPEC_DEST);
    }
  }

  // 11. Escribir el manifiesto ui-states.json si no existe (sin --force no se pisa
  //     un existente). Plantilla mínima válida para el adapter correspondiente.
  const manifestDir = path.join(projectAbs, UI_STATES_DIR);
  const manifestPath = path.join(manifestDir, UI_STATES_FILE);
  const manifestExists = existsSync(manifestPath);
  if (!manifestExists || force) {
    mkdirSync(manifestDir, { recursive: true });
    const manifestToWrite = manifest ?? manifestDefault;
    writeFileSync(manifestPath, JSON.stringify(manifestToWrite, null, 2) + '\n', 'utf8');
    written.push(path.join(UI_STATES_DIR, UI_STATES_FILE));
  }

  return { ok: true, adapter, tokenSchema: '2.0', written, uiJson, destKitDir, existing };
}

/* ========================================================================
   update
   ======================================================================== */

/**
 * Compara copias instaladas vs kit actual y reporta/aplica cambios.
 * @param {Object} opts { projectDir, dryRun?, fsLike? }
 * @returns {{ok: boolean, changes?: Array, applied?: Array, error?: string, exitCode?: number, dryRun?: boolean}}
 */
export async function updateKit({
  projectDir = '.',
  dryRun = false,
  fsLike = fs,
} = {}) {
  const projectAbs = path.resolve(projectDir);
  const uiJson = readUiJson(projectAbs);
  if (!uiJson) {
    return { ok: false, error: `No se encontro ${UI_JSON} en la raiz del proyecto. Corra primero 'g360 ui init'.`, exitCode: EXIT_TOOL };
  }

  const adapter = uiJson.adapter;
  const kitFiles = uiJson.files || [];
  const srcKitDir = path.join(KIT_DIR, adapter);
  const destKitDir = adapter === 'web' ? path.join(projectAbs, 'src', 'ui', 'kit') : path.join(projectAbs, 'src', 'core');

  const changes = [];
  let conflict = false;

  for (const file of kitFiles) {
    const src = path.join(srcKitDir, file);
    const dest = path.join(destKitDir, file);
    let srcExists = false, destExists = false;
    try { accessSync(src); srcExists = true; } catch {}
    try { accessSync(dest); destExists = true; } catch {}

    if (!srcExists) {
      changes.push({ file, status: 'missing-in-kit', conflict: true });
      conflict = true;
      continue;
    }
    if (!destExists) {
      changes.push({ file, status: 'missing-in-project', action: 'copy' });
      continue;
    }

    const srcHash = hashFile(src);
    const destHash = hashFile(dest);
    const recordedHash = uiJson.sourceHashes?.[file];
    const sameKit = srcHash === (recordedHash || srcHash); // kit actual vs instalado originalmente
    const sameLocal = destHash === srcHash;

    if (sameLocal) {
      changes.push({ file, status: 'same', action: 'none' });
    } else if (!sameKit) {
      // El kit remoto cambio desde que se instalo -> actualizable.
      changes.push({ file, status: 'kit-changed', action: 'copy' });
    } else if (destHash !== srcHash && recordedHash && destHash === recordedHash) {
      // El archivo local coincide con lo instalado originalmente pero el kit cambio.
      changes.push({ file, status: 'kit-changed', action: 'copy' });
    } else {
      // El usuario modificó localmente y difiere del kit instalado: conflicto.
      changes.push({ file, status: 'conflict', action: 'skip', conflict: true });
      conflict = true;
    }
  }

  if (dryRun) {
    return { ok: true, dryRun: true, adapter, changes, conflict, message: `dry-run: ${changes.filter((c) => c.action === 'copy').length} archivo(s) se actualizarían, ${conflict ? 'hay conflictos' : 'sin conflictos'}` };
  }

  if (conflict) {
    return { ok: false, error: 'Conflictos detectados: archivos modificados localmente. Resolvé manualmente o usá --force.', exitCode: EXIT_TOOL, changes, conflict };
  }

  const applied = [];
  for (const change of changes) {
    if (change.action === 'copy') {
      copyFileSync(path.join(srcKitDir, change.file), path.join(destKitDir, change.file));
      applied.push(change.file);
    }
  }

  // Actualizar sourceHashes en ui.json.
  const newHashes = { ...uiJson.sourceHashes };
  for (const file of applied) {
    newHashes[file] = hashFile(path.join(srcKitDir, file));
  }
  uiJson.sourceHashes = newHashes;
  writeFileSync(path.join(projectAbs, UI_JSON), JSON.stringify(uiJson, null, 2) + '\n', 'utf8');

  return { ok: true, adapter, changes, applied, conflict: false, message: `Actualizados ${applied.length} archivo(s) del kit ${adapter}.` };
}

export default { initKit, updateKit, detectAdapter, requireTokensV2, validarDestino, KIT_DIR, UI_JSON, KIT_FILES, EXIT_TOOL };
