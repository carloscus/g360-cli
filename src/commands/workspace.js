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
import path from 'path';
import {
  initWorkspace,
  syncWorkspace,
  WORKSPACE_MANIFEST_VERSION,
} from '../lib/workspace.js';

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


