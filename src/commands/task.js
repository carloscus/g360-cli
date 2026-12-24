/**
 * @file src/commands/task.js
 * @description Comando `g360 task start|status|finish` (Q-028c-1 / Q-028c-2a).
 *
 * Registrado de forma lazy en src/cli.js: el módulo se importa solo cuando se
 * invoca `task` (ADV-12). Solo operaciones locales: no hace fetch/push/merge
 * ni ejecuta operaciones remotas.
 *
 * Exit codes (ADV-10): 0 ok; 2 error de uso/validación (TaskError); 1 solo
 * excepción inesperada.
 */

import chalk from 'chalk';
import path from 'path';
import { TaskError, startTask, statusTask } from '../lib/task.js';
import { finishTask } from '../lib/task-finish.js';

function isTaskError(err) {
  return err instanceof TaskError || (err && err.name === 'TaskError');
}

function printError(err) {
  if (isTaskError(err)) {
    console.error(chalk.red(`\n❌ ${err.message}\n`));
  } else {
    console.error(
      chalk.red(`\n❌ Error inesperado en g360 task: ${(err && err.stack) || err}\n`)
    );
  }
}

/**
 * Ejecuta `g360 task start <repo> <task-id> [--branch] [--dir] [--dry-run]`.
 * @param {string} repo
 * @param {string} taskId
 * @param {Object} options
 * @returns {Promise<number>} 0 ok / 2 error manejado / 1 inesperado
 */
export async function startAction(repo, taskId, options = {}) {
  const workspaceDir = path.resolve(process.cwd(), options.dir ?? '.');
  try {
    const result = await startTask({
      workspaceDir,
      repo,
      taskId,
      branch: options.branch,
      dryRun: Boolean(options.dryRun),
    });

    const title =
      result.status === 'dry-run'
        ? '📋 g360 task start (dry-run)'
        : '📋 g360 task start';
    console.log(chalk.bold.cyan(`\n${title}\n`));
    console.log(`  Repo:      ${chalk.yellow(result.repo)}`);
    console.log(`  Tarea:     ${chalk.white(result.taskId)}`);
    console.log(`  Rama:      ${chalk.gray(result.branch)}`);
    console.log(`  Worktree:  ${chalk.gray(result.worktreeDir)}`);
    console.log(`  Base:      ${chalk.gray(result.base)}`);
    console.log(`  Metadatos: ${chalk.gray(result.metadataPath)}`);
    console.log(`  COLA:      ${chalk.gray(result.colaPath)} (${result.colaAction})`);

    for (const warning of result.warnings || []) {
      console.log(chalk.yellow(`  ⚠️  ${warning}`));
    }

    if (result.status === 'dry-run') {
      const plan =
        result.action === 'would-repair'
          ? 'se repararía worktree/metadatos/COLA faltantes'
          : 'se crearía worktree + rama + metadatos y se actualizaría COLA';
      console.log(
        chalk.yellow(
          `\n  ⚠️  dry-run: ${plan}; no se modificó nada y Herdr no se invocó.\n`
        )
      );
    } else if (result.action === 'unchanged') {
      console.log(chalk.green('\n  ✅ La tarea ya estaba iniciada (idempotente, sin cambios).\n'));
    } else if (result.action === 'repaired') {
      console.log(
        chalk.green('\n  ✅ Tarea reparada: se completó worktree, metadatos y/o COLA faltantes.\n')
      );
    } else {
      console.log(chalk.green('\n  ✅ Tarea en curso creada (worktree + rama + metadatos + COLA).\n'));
    }
    return result.exitCode ?? 0;
  } catch (err) {
    printError(err);
    return isTaskError(err) ? 2 : 1;
  }
}

function printStatus(result) {
  console.log(chalk.bold.cyan('\n📋 g360 task status\n'));
  console.log(`  Workspace: ${chalk.gray(result.workspaceDir)}`);
  console.log(`  COLA:      ${chalk.gray(result.colaPath)}\n`);

  console.log(chalk.white('  Worktrees registrados:'));
  if (result.worktrees.length === 0) {
    console.log(chalk.gray('    (ninguno)'));
  } else {
    for (const wt of result.worktrees) {
      const branch = wt.branch || 'detached';
      const meta = wt.metadataId ? `metadata: ${wt.metadataId}` : 'sin metadatos';
      console.log(
        `    - ${chalk.yellow(wt.repo)}/${chalk.gray(branch)}  ${chalk.gray(wt.path)}  (${meta})`
      );
    }
  }

  console.log(chalk.white('\n  Tareas (metadatos):'));
  if (result.tasks.length === 0) {
    console.log(chalk.gray('    (ninguna)'));
  } else {
    for (const task of result.tasks) {
      const colaState = task.colaState === null ? 'ausente' : task.colaState;
      console.log(
        `    - ${chalk.white(task.taskId)}  repo=${chalk.yellow(task.repo)}  ` +
          `rama=${chalk.gray(task.branch)}  COLA=${colaState}`
      );
      for (const msg of task.discrepancies) {
        console.log(chalk.red(`      ⚠️  discrepancia: ${msg}`));
      }
    }
  }

  console.log(chalk.white('\n  COLA en curso:'));
  if (result.colaEnCurso.length === 0) {
    console.log(chalk.gray('    (ninguna)'));
  } else {
    for (const row of result.colaEnCurso) {
      const meta = row.hasMetadata ? 'metadatos: sí' : 'metadatos: ausente';
      console.log(
        `    - ${chalk.white(row.taskId)}  repo=${chalk.yellow(row.repos.join(', '))}  (${meta})`
      );
    }
  }

  console.log('');
  if (result.discrepancies.length === 0) {
    console.log(chalk.green('  ✅ Sin discrepancias entre Git, metadatos y COLA.\n'));
  } else {
    console.log(chalk.red(`  ⚠️  Discrepancias (${result.discrepancies.length}):`));
    for (const disc of result.discrepancies) {
      const who = disc.taskId ? `${disc.repo}/${disc.taskId}` : disc.repo;
      console.log(chalk.red(`    - [${who}] ${disc.message}`));
    }
    console.log('');
  }
}

/**
 * Ejecuta `g360 task status [--dir]` (solo lectura).
 * @param {Object} options
 * @returns {Promise<number>} 0 ok / 2 error manejado / 1 inesperado
 */
export async function statusAction(options = {}) {
  const workspaceDir = path.resolve(process.cwd(), options.dir ?? '.');
  try {
    const result = await statusTask({ workspaceDir });
    printStatus(result);
    return result.exitCode ?? 0;
  } catch (err) {
    printError(err);
    return isTaskError(err) ? 2 : 1;
  }
}

function describeCommitState(commit) {
  if (!commit.changed) return 'sin cambios';
  return commit.executed ? 'hecho' : 'planeado';
}

function printFinishResult(result) {
  const { plan, status, warnings = [] } = result;
  const title =
    status === 'dry-run'
      ? '📋 g360 task finish (dry-run)'
      : '📋 g360 task finish';
  console.log(chalk.bold.cyan(`\n${title}\n`));

  if (plan.repo) console.log(`  Repo:      ${chalk.yellow(plan.repo)}`);
  if (plan.taskId) console.log(`  Tarea:     ${chalk.white(plan.taskId)}`);
  if (plan.branch) console.log(`  Rama:      ${chalk.gray(plan.branch)}`);
  if (plan.worktreeDir) console.log(`  Worktree:  ${chalk.gray(plan.worktreeDir)}`);

  if (plan.verify) {
    const v = plan.verify;
    const estado = v.ok
      ? chalk.green('ok')
      : chalk.red(v.timedOut ? 'timeout' : `falló (exit ${v.code})`);
    console.log(`  Verificación: ${estado} — ${chalk.gray(v.cmd)}`);
  }
  if (plan.commit) {
    const estado = describeCommitState(plan.commit);
    const detalle = plan.commit.changed ? ` — ${chalk.gray(plan.commit.message)}` : '';
    console.log(`  Commit:    ${estado}${detalle}`);
  }
  if (plan.merge) {
    console.log(
      `  Merge:     ${chalk.gray(plan.merge.command)} (planificado, requiere aprobación)`
    );
  }
  if (plan.push) {
    console.log(
      `  Push:      ${chalk.gray(plan.push.command)} (planificado, requiere aprobación)`
    );
  }
  if (plan.cleanup) {
    const targets = (plan.cleanup.targets || []).join(', ');
    console.log(`  Limpieza:  ${chalk.gray(targets)} (planificada, no ejecutada)`);
  }
  if (plan.cola) {
    const cola = plan.cola;
    const sufijo = cola.executed
      ? 'aplicada'
      : cola.action === 'unchanged'
        ? 'sin cambios'
        : 'planeada';
    console.log(
      `  COLA:      ${chalk.gray(cola.path)} (${cola.action} -> ${cola.to}, ${sufijo})`
    );
  }

  for (const warning of warnings) {
    if (status === 'error' && warning === plan.error) continue;
    console.log(chalk.yellow(`  ⚠️  ${warning}`));
  }

  if (status === 'error') {
    console.error(chalk.red(`\n  ❌ ${plan.error || 'Error en g360 task finish'}\n`));
    return;
  }
  if (status === 'dry-run') {
    console.log(
      chalk.yellow(
        '\n  ⚠️  dry-run: no se commiteó ni se escribió COLA; merge/push/limpieza solo se planifican.\n'
      )
    );
    return;
  }
  if (plan.commit && !plan.commit.changed) {
    console.log(
      chalk.green(
        '\n  ✅ Tarea cerrada localmente (sin cambios que commitear; COLA en revision). Merge/push/limpieza pendientes.\n'
      )
    );
  } else {
    console.log(
      chalk.green(
        '\n  ✅ Tarea cerrada localmente (commit en la rama; COLA en revision). Merge/push/limpieza pendientes.\n'
      )
    );
  }
}

/**
 * Ejecuta `g360 task finish <task-id> [--dir] [--dry-run] [--yes] [--verify]
 * [--verify-timeout <ms>]` (Q-028c-2a, local-only). `--remote` (Q-028c-2b,
 * pendiente) sale 2 sin ejecutar nada.
 * @param {string} taskId
 * @param {Object} options
 * @returns {Promise<number>} 0 ok / 2 error manejado / 1 inesperado
 */
export async function finishAction(taskId, options = {}) {
  if (options.remote) {
    console.error(chalk.red('❌ Q-028c-2b: finish remoto pendiente'));
    return 2;
  }
  const workspaceDir = path.resolve(process.cwd(), options.dir ?? '.');
  // Commander camelCasea `--verify-timeout` a `verifyTimeout`; aceptamos también
  // `verifyTimeoutMs` para llamadas programáticas del core.
  const rawVerifyTimeout =
    options.verifyTimeout !== undefined && options.verifyTimeout !== null
      ? options.verifyTimeout
      : options.verifyTimeoutMs;
  const verifyTimeoutMs =
    rawVerifyTimeout === undefined || rawVerifyTimeout === null
      ? undefined
      : Number(rawVerifyTimeout);
  try {
    const result = await finishTask({
      workspaceDir,
      taskId,
      dryRun: Boolean(options.dryRun),
      yes: Boolean(options.yes),
      verifyCmd: options.verify,
      verifyTimeoutMs,
      runGit: options.runGit,
      runShell: options.runShell,
    });
    printFinishResult(result);
    return result.exitCode ?? 0;
  } catch (err) {
    printError(err);
    return isTaskError(err) ? 2 : 1;
  }
}
