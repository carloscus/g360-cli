/**
 * @file src/commands/workspace.js
 * @description Comando `g360 workspace` (grupo lazy con subcomandos init/sync).
 *
 * Registrado de forma lazy en src/cli.js: el módulo se importa solo cuando se
 * invoca `workspace` (ADV-012). `g360 --help` no importa este módulo.
 *
 * Exit codes: 0 ok, 2 error de uso / validación (ADV-008).
 */

import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';
import {
  initWorkspace,
  syncWorkspace,
  validateWorkspaceManifest,
  WORKSPACE_NAME_PATTERN,
} from '../lib/workspace.js';
import { bootstrap, auditWorkspaceInformative } from '../lib/workspace-bootstrap.js';

/**
 * Resuelve el directorio destino contra el cwd actual.
 * @param {string} dir
 * @returns {string}
 */
function resolveDir(dir) {
  return path.resolve(process.cwd(), dir ?? '.');
}

/**
 * Imprime una entrada de plan con icono.
 * @param {Object} entry
 */
function printEntry(entry) {
  const icon =
    entry.action === 'create'
      ? chalk.green('+')
      : entry.action === 'update'
        ? chalk.yellow('~')
        : entry.action === 'unchanged'
          ? chalk.gray('=')
          : chalk.blue('•');
  console.log(
    `  ${icon} ${entry.action.padEnd(11)} ${chalk.gray(entry.rel)}  ${chalk.dim(entry.reason)}`
  );
}

/**
 * Ejecuta `workspace init [--dir] [--name] [--force] [--dry-run]`.
 * @param {string} dir - ruta destino (default '.')
 * @param {Object} options
 * @returns {Promise<number>} código de salida (0 ok, 2 error)
 */
export async function initAction(dir, options = {}) {
  const { name, force = false, dryRun = false } = options;
  const targetDir = resolveDir(dir);

  try {
    const result = await initWorkspace(targetDir, { name, force, dryRun });

    console.log(chalk.bold.cyan(`\n📦 g360 workspace init${dryRun ? ' (dry-run)' : ''}\n`));
    console.log(`  Destino: ${chalk.gray(targetDir)}`);
    console.log(`  Nombre: ${chalk.yellow(result.name)}  Versión: v${result.version}\n`);

    for (const entry of result.entries) printEntry(entry);

    const { summary } = result;
    console.log(
      `\n  ${chalk.green('+ creados: ' + summary.created)}   ` +
        `${chalk.yellow('~ actualizados: ' + summary.updated)}   ` +
        `${chalk.gray('= sin cambios: ' + summary.unchanged)}   ` +
        `${chalk.blue('• preservados: ' + summary.preserved)}`
    );

    if (dryRun) {
      console.log(chalk.yellow('\n  ⚠️  dry-run: no se escribió nada.\n'));
    } else {
      console.log(chalk.green('\n  ✅ Workspace inicializado.\n'));
    }

    return 0;
  } catch (err) {
    console.error(chalk.red(`\n❌ Error: ${err.message}\n`));
    return 2;
  }
}

/**
 * Ejecuta `workspace sync [--dir] [--dry-run]`.
 * @param {string} dir - ruta destino (default '.')
 * @param {Object} options
 * @returns {Promise<number>} código de salida (0 ok, 2 error)
 */
export async function syncAction(dir, options = {}) {
  const { dryRun = false } = options;
  const targetDir = resolveDir(dir);

  try {
    const result = await syncWorkspace(targetDir, { dryRun });

    console.log(chalk.bold.cyan(`\n🔄 g360 workspace sync${dryRun ? ' (dry-run)' : ''}\n`));
    console.log(`  Destino: ${chalk.gray(targetDir)}\n`);

    for (const entry of result.entries) printEntry(entry);

    const { summary } = result;
    console.log(
      `\n  ${chalk.green('+ creados: ' + summary.created)}   ` +
        `${chalk.yellow('~ actualizados: ' + summary.updated)}   ` +
        `${chalk.gray('= sin cambios: ' + summary.unchanged)}   ` +
        `${chalk.blue('• preservados: ' + summary.preserved)}`
    );

    if (dryRun) {
      console.log(chalk.yellow('\n  ⚠️  dry-run: no se escribió nada.\n'));
    } else {
      console.log(chalk.green('\n  ✅ Workspace sincronizado.\n'));
    }

    return 0;
  } catch (err) {
    console.error(chalk.red(`\n❌ Error: ${err.message}\n`));
    return 2;
  }
}

/**
 * Imprime una entrada de plan de clonación con icono.
 * @param {Object} entry
 */
function printCloneEntry(entry) {
  const icon =
    entry.action === 'cloned'
      ? chalk.green('+')
      : entry.action === 'unchanged'
        ? chalk.gray('=')
        : entry.action === 'clone-failed' || entry.action === 'error'
          ? chalk.red('✗')
          : entry.action === 'origin-mismatch'
            ? chalk.red('!')
            : chalk.blue('•');
  console.log(
    `  ${icon} ${entry.action.padEnd(15)} ${chalk.gray(entry.name)}  ${chalk.dim(entry.reason)}`
  );
}

/**
 * Valida el workspace.json existente (v1) si está presente. Nunca lo modifica:
 * si falta o es inválido, bootstrap no debe avanzar.
 * @param {string} targetDir
 * @returns {{ok:boolean, error:string|null}}
 */
function validateExistingWorkspaceManifest(targetDir) {
  const wsPath = path.join(targetDir, 'workspace.json');
  let stat;
  try {
    // lstat (no stat): si workspace.json es symlink/junction no se sigue el
    // enlace antes de leer el manifiesto.
    stat = fs.lstatSync(wsPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, error: null };
    return { ok: false, error: `No se pudo inspeccionar workspace.json: ${err.message}` };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return { ok: false, error: 'workspace.json es symlink/junction, no se sigue' };
  }
  let data;
  try {
    data = fs.readJsonSync(wsPath);
  } catch (err) {
    return { ok: false, error: `workspace.json no es JSON válido: ${err.message}` };
  }
  const result = validateWorkspaceManifest(data);
  if (!result.valid) {
    return { ok: false, error: `workspace.json inválido (v1): ${result.errors.join('; ')}` };
  }
  return { ok: true, error: null };
}

/**
 * Elige un nombre kebab-case válido para initWorkspace a partir del basename
 * del directorio destino; si no cumple el patrón, usa "workspace".
 * @param {string} targetDir
 * @returns {string}
 */
function deriveWorkspaceName(targetDir) {
  const base = path.basename(path.resolve(targetDir)).toLowerCase();
  return WORKSPACE_NAME_PATTERN.test(base) ? base : 'workspace';
}

/**
 * Planifica (o ejecuta, según dryRun) el init/sync del workspace: si
 * workspace.json existe sincroniza la allowlist; si no, lo inicializa.
 * Devuelve el resultado de initWorkspace/syncWorkspace con `mode`.
 * @param {string} targetDir
 * @param {Object} [opts]
 * @param {boolean} [opts.dryRun=true]
 * @returns {Promise<{mode:'init'|'sync', entries:Array, summary:Object}>}
 */
export async function planWorkspaceInitSync(targetDir, opts = {}) {
  const { dryRun = true } = opts;
  const wsPath = path.join(targetDir, 'workspace.json');
  if (fs.existsSync(wsPath)) {
    const result = await syncWorkspace(targetDir, { dryRun });
    return { mode: 'sync', ...result };
  }
  const result = await initWorkspace(targetDir, {
    name: deriveWorkspaceName(targetDir),
    dryRun,
  });
  return { mode: 'init', ...result };
}

/**
 * Mantiene la estructura del workspace reutilizando initWorkspace/syncWorkspace:
 * si workspace.json ya existe (validado v1) sincroniza la allowlist; si no,
 * lo inicializa. Devuelve el resultado para presentarlo; cualquier error se
 * reporta como aviso (no cambia el exit).
 * @param {string} targetDir
 * @param {Array<string>} warnings
 * @returns {Promise<{mode:'init'|'sync', entries:Array, summary:Object}|null>}
 */
async function syncOrInitWorkspace(targetDir, warnings) {
  try {
    return await planWorkspaceInitSync(targetDir, { dryRun: false });
  } catch (err) {
    warnings.push(`No se pudo mantener la estructura del workspace (init/sync): ${err.message}`);
    return null;
  }
}

/**
 * Planifica init/sync en dry-run (sin escribir); un fallo se reporta como aviso.
 * @param {string} targetDir
 * @param {Array<string>} warnings
 * @returns {Promise<Object|null>}
 */
async function planInitSyncDryRun(targetDir, warnings) {
  try {
    return await planWorkspaceInitSync(targetDir, { dryRun: true });
  } catch (err) {
    warnings.push(`No se pudo planificar init/sync del workspace: ${err.message}`);
    return null;
  }
}

/**
 * Ejecuta la auditoría ecosistema informativa al final (librería, no proceso).
 * Por defecto usa `auditWorkspaceInformative` (sin red/instalación; omite repos
 * sin node_modules para no dar falso rojo). `auditFn` inyectable en tests.
 * Un fallo interno se reporta como aviso y nunca cambia el exit.
 * @param {string} targetDir
 * @param {Array<string>} warnings
 * @param {Function} [auditFn]
 * @returns {Promise<Object|null>}
 */
async function runInformativeAudit(targetDir, warnings, auditFn) {
  try {
    if (typeof auditFn === 'function') {
      await auditFn(targetDir);
      return null;
    }
    const summary = await auditWorkspaceInformative(targetDir);
    if (summary.warnings && summary.warnings.length > 0) {
      warnings.push(...summary.warnings);
    }
    return summary;
  } catch (err) {
    warnings.push(`Auditoría informativa no disponible: ${err.message}`);
    return null;
  }
}

/**
 * Imprime el plan de init/sync del workspace (solo dry-run).
 * @param {Object|null} wsPlan
 */
function printWorkspacePlan(wsPlan) {
  if (!wsPlan) return;
  const label = wsPlan.mode === 'sync' ? 'sync' : 'init';
  console.log(chalk.bold.cyan(`\n  🗂️  Plan workspace ${label} (dry-run):\n`));
  for (const entry of wsPlan.entries) printEntry(entry);
  const s = wsPlan.summary;
  console.log(
    `\n  ${chalk.green('+ crear: ' + s.created)}   ` +
      `${chalk.yellow('~ actualizar: ' + s.updated)}   ` +
      `${chalk.gray('= sin cambios: ' + s.unchanged)}   ` +
      `${chalk.blue('• preservar: ' + s.preserved)}`
  );
}

/**
 * Imprime el resultado real de init/sync del workspace (no solo fallos):
 * modo, entradas por archivo y contadores.
 * @param {Object|null} wsResult
 */
function printWorkspaceResult(wsResult) {
  if (!wsResult) return;
  const label = wsResult.mode === 'sync' ? 'sync' : 'init';
  console.log(chalk.bold.cyan(`\n  🗂️  Workspace ${label}:\n`));
  for (const entry of wsResult.entries) printEntry(entry);
  const s = wsResult.summary;
  console.log(
    `\n  ${chalk.green('+ creados: ' + s.created)}   ` +
      `${chalk.yellow('~ actualizados: ' + s.updated)}   ` +
      `${chalk.gray('= sin cambios: ' + s.unchanged)}   ` +
      `${chalk.blue('• preservados: ' + s.preserved)}`
  );
}

/** Imprime el resumen informativo de auditoría si hubo repos procesados. */
function printAuditSummary(auditSummary) {
  if (!auditSummary) return;
  const total = auditSummary.checked + auditSummary.skipped;
  if (total === 0) return;
  console.log(
    chalk.cyan(
      `  🔎 Auditoría informativa: ${auditSummary.checked} auditados, ` +
        `${auditSummary.skipped} omitidos (sin node_modules), ` +
        `${auditSummary.failed} con fallos.`
    )
  );
}

/**
 * Presenta el resultado de bootstrap por consola.
 * @param {Object} args
 */
function presentBootstrapResult({ targetDir, dryRun, result, wsPlan, wsResult, auditSummary }) {
  console.log(chalk.bold.cyan(`\n📥 g360 workspace bootstrap${dryRun ? ' (dry-run)' : ''}\n`));
  console.log(`  Destino: ${chalk.gray(targetDir)}\n`);

  // Avisos informativos (audit, herramientas opcionales) — no cambian exit.
  for (const warning of result.warnings || []) {
    console.log(chalk.yellow(`  ⚠️  ${warning}`));
  }
  if ((result.warnings || []).length > 0) console.log('');
  printAuditSummary(auditSummary);

  for (const entry of result.entries) printCloneEntry(entry);
  printWorkspacePlan(wsPlan);
  printWorkspaceResult(wsResult);

  const { summary } = result;
  console.log(
    `\n  ${chalk.green('+ clonados: ' + summary.cloned)}   ` +
      `${chalk.gray('= sin cambios: ' + summary.unchanged)}   ` +
      `${chalk.red('! origen distinto: ' + summary.originMismatch)}   ` +
      `${chalk.red('✗ fallidos: ' + summary.failed)}   ` +
      `${chalk.blue('• omitidos: ' + summary.skipped)}   ` +
      `${chalk.red('✗ errores: ' + summary.errors)}`
  );

  if (dryRun) {
    console.log(chalk.yellow('\n  ⚠️  dry-run: no se escribió ni se clonó nada.\n'));
  }
  if (result.exitCode === 0) {
    if (!dryRun) console.log(chalk.green('\n  ✅ Workspace bootstrapeado.\n'));
  } else {
    console.log(chalk.red('\n  ⚠️  Bootstrap con errores (exit 2). Revisar avisos y entradas arriba.\n'));
  }
}

/**
 * Ejecuta `g360 workspace bootstrap [dir] [--dir] [--dry-run] [--yes]`.
 * Valida workspace.json v1 si existe, delega el clonado a la lib, reutiliza
 * init/sync del workspace y corre `auditEcosystem` informativa al final.
 * @param {Object} options
 * @returns {Promise<number>} código de salida (0 ok, 2 error)
 */
export async function bootstrapAction(options = {}) {
  const { dir, dryRun = false, yes = false, cloneRunner, probeTool, runGit, audit } = options;
  const targetDir = resolveDir(dir);

  try {
    // Precondición: si ya existe workspace.json, debe ser v1 válido.
    const manifestCheck = validateExistingWorkspaceManifest(targetDir);
    if (!manifestCheck.ok) {
      console.error(chalk.red(`\n❌ Error: ${manifestCheck.error}\n`));
      return 2;
    }

    const isTTY = options.isTTY !== undefined
      ? Boolean(options.isTTY)
      : Boolean(process.stdin.isTTY);
    // Solo se inyecta confirm si el llamador lo pasó; si no, la lib usa
    // realConfirm() únicamente cuando isTTY es true.
    const confirm = typeof options.confirm === 'function' ? options.confirm : undefined;

    const result = await bootstrap({
      dir: targetDir,
      dryRun,
      yes,
      cloneRunner,
      probeTool,
      runGit,
      isTTY,
      confirm,
    });

    let wsPlan = null;
    let wsResult = null;
    let auditSummary = null;
    if (dryRun) {
      if (result.exitCode === 0 && result.summary.total > 0) {
        wsPlan = await planInitSyncDryRun(targetDir, result.warnings);
      }
    } else if (result.exitCode === 0 && result.summary.total > 0) {
      wsResult = await syncOrInitWorkspace(targetDir, result.warnings);
    }

    // La auditoría informativa solo corre si el bootstrap terminó en verde y
    // no es dry-run: en fallo/dry-run no se audita (evita ruido y falsos avisos).
    if (!dryRun && result.exitCode === 0) {
      auditSummary = await runInformativeAudit(targetDir, result.warnings, audit);
    }

    presentBootstrapResult({ targetDir, dryRun, result, wsPlan, wsResult, auditSummary });
    return result.exitCode;
  } catch (err) {
    console.error(chalk.red(`\n❌ Error: ${err.message}\n`));
    return 2;
  }
}


