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
import { TaskError, startTask, statusTask, normalizeTaskId } from '../lib/task.js';
import { finishTask, TASK_STATE_IN_REVIEW, TASK_STATE_HECHA } from '../lib/task-finish.js';
import {
  preflightRemoteContext,
  planRemoteFinish,
  applyRemoteFinish,
  planProjection,
} from '../lib/task-remote.js';
import { ghApi, ghUser, redactToken } from '../lib/apipush/gh-shell.js';

function isTaskError(err) {
  return err instanceof TaskError || (err && err.name === 'TaskError');
}

function printError(err) {
  if (isTaskError(err)) {
    console.error(chalk.red(`\n❌ ${redactToken(err.message)}\n`));
  } else {
    console.error(
      chalk.red(`\n❌ Error inesperado en g360 task: ${redactToken((err && err.stack) || err)}\n`)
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
    console.log(`  Verificación: ${estado} — ${chalk.gray(redactToken(v.cmd))}`);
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
    console.log(chalk.yellow(`  ⚠️  ${redactToken(warning)}`));
  }

  if (status === 'error') {
    console.error(chalk.red(`\n  ❌ ${redactToken(plan.error || 'Error en g360 task finish')}\n`));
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
 * Imprime el resultado de `g360 task finish --remote`.
 * Modo remoto: NO muestra plan.merge.command / plan.push.command; muestra
 * rama, base, slug, PR (número/url), verify, audit (ok/falló), warnings y,
 * en error, el paso fallido + estado parcial.
 * @param {Object} result - resultado de applyRemoteFinish / planRemoteFinish
 * @param {boolean} json - si true, stdout solo JSON (errores/avisos a stderr)
 * @returns {void}
 */
function printFinishResultRemoto(result, json = false) {
  const { status, plan, warnings = [], pr, verify, audit, error } = result;
  const log = (msg) => console.log(msg);
  const logErr = (msg) => console.error(msg);

  if (json) {
    log(JSON.stringify({
      status,
      exitCode: result.exitCode ?? 0,
      plan,
      pr: pr ?? null,
      verify: verify ?? (status === 'plan' ? 'not-run' : null),
      audit: audit ?? null,
      warnings: warnings ?? [],
      error: error ?? null,
    }));
    if (error) logErr(`❌ ${error}`);
    for (const w of warnings) logErr(`⚠️  ${w}`);
    return;
  }

  const title =
    status === 'noop'
      ? '📋 g360 task finish --remote (noop)'
      : status === 'ok'
        ? '📋 g360 task finish --remote'
        : '📋 g360 task finish --remote (error)';
  console.log(chalk.bold.cyan(`\n${title}\n`));

  if (plan) {
    if (plan.repo) console.log(`  Repo:      ${chalk.yellow(plan.repo)}`);
    if (plan.taskId) console.log(`  Tarea:     ${chalk.white(plan.taskId)}`);
    if (plan.branch) console.log(`  Rama:      ${chalk.gray(plan.branch)}`);
    if (plan.base) console.log(`  Base:      ${chalk.gray(plan.base)}`);
    if (plan.slug) console.log(`  Slug:      ${chalk.gray(plan.slug)}`);
    if (plan.dirty) {
      console.log(chalk.yellow(`  ⚠️  Árbol sucio: los cambios se commitearán y publicarán con --yes.`));
    }
    if (plan.empty) {
      console.log(chalk.yellow(`  ⚠️  Sin commits que publicar (rama igualada a ${plan.base}).`));
    }
  }

  if (pr) {
    console.log(
      `  PR:        ${chalk.green(pr.number)} ${chalk.gray(pr.url || '')} ${pr.existing ? '(existente)' : '(nuevo)'}`
    );
  }
  if (verify !== undefined) {
    const estado =
      verify === 'ok' ? chalk.green('ok') : verify === 'failed' ? chalk.red('falló') : chalk.gray('omitido');
    console.log(`  Verify:    ${estado}`);
  }
  if (audit) {
    const aOk =
      audit &&
      (audit.outcome === 'published' ||
        audit.outcome === 'already-published' ||
        audit.outcome === 'noop');
    console.log(
      `  Audit:     ${aOk ? chalk.green('ok') : chalk.red('falló')} (${audit && audit.step || '-'})`
    );
  }

  for (const warning of warnings) {
    console.log(chalk.yellow(`  ⚠️  ${warning}`));
  }

  if (status === 'noop') {
    console.log(chalk.green('\n  ✅ Noop: no hubo commits que publicar; la tarea queda en revisión.\n'));
    return;
  }
  if (status === 'error') {
    console.error(chalk.red(`\n  ❌ ${error || 'Error en g360 task finish --remote'}\n`));
    if (audit && audit.step) {
      console.error(chalk.red(`  Paso fallido: ${audit.step}`));
    }
    console.error(chalk.red(`  Estado parcial: COLA queda '${TASK_STATE_IN_REVIEW}'; worktree/metadatos conservados.\n`));
    return;
  }
  console.log(
    chalk.green(
      `\n  ✅ Tarea publicada y cerrada: rama "${plan && plan.branch}" publicada, PR #${
        pr && pr.number
      } hacia ${plan && plan.base}, COLA en ${TASK_STATE_HECHA}.\n`
    )
  );
}

/**
 * Ejecuta `g360 task finish <task-id> [--dir] [--dry-run] [--yes] [--verify]
 * [--verify-timeout <ms>] [--local] [--remote] [--reason <texto>] [--json]`.
 *
 * Modo local (default): Q-028c-2a, verifica → commitea → COLA `en revision`.
 * Modo remoto (`--remote`, Q-028c-2b): sin `--yes` (o con `--dry-run`) imprime
 * el PLAN remoto (0 gh, 0 escrituras). Con `--yes` ejecuta el finish local y,
 * si sale OK, publica la rama (NUNCA main/master) + PR hacia main +
 * verify-remote + COLA `hecha`.
 *
 * Flags que SOLO rechazan (exit 2 "requiere fila propia", ANTES de
 * gh/finishTask/escrituras): --merge [metodo], --ff-main, --allow-main.
 * `--remote + --local` también rechaza (exit 2).
 * @param {string} taskId
 * @param {Object} options
 * @param {Function} [options.gh = ghApi] - (endpoint, method, body) => Promise (DI, tests offline)
 * @param {string} [options.auditFile] - ruta audit JSONL (DI, tests offline)
 * @returns {Promise<number>} 0 ok / 2 error manejado / 1 inesperado
 */
export async function finishAction(taskId, options = {}) {
  const {
    remote = false,
    local = false,
    dryRun = false,
    yes = false,
    merge,
    'ff-main': ffMain,
    'allow-main': allowMain,
    reason,
    json = false,
    dir,
    verify,
    verifyTimeout: verifyTimeoutOpt,
    verifyTimeoutMs,
    runGit,
    runShell,
    gh = ghApi,
    auditFile,
  } = options;

  // --- Rechazos tempranos (ANTES de gh/finishTask/escrituras) ----------------
  // Cuando --json, stdout debe ser JSON puro (errores/avisos solo a stderr).
  // Emite un único doc JSON parseable en stdout en todo camino de error.
  const docError = (mensaje, exitCode = 2, extra = {}) => {
    const doc = {
      status: 'error',
      exitCode,
      plan: null,
      pr: null,
      audit: null,
      warnings: [],
      error: redactToken(mensaje),
      verify: 'not-run',
      ...extra,
    };
    if (json) {
      console.log(JSON.stringify(doc));
    } else {
      console.error(chalk.red(`\n❌ ${redactToken(mensaje)}\n`));
    }
    return exitCode;
  };

  const rechazoTemprano = (mensaje) => docError(mensaje, 2);

  // --remote + --local son mutuamente excluyentes.
  if (remote && local) {
    return rechazoTemprano(
      '--remote y --local son mutuamente excluyentes: usá --remote para el finish remoto o --local (default) para el finish local.'
    );
  }

  // --merge / --ff-main / --allow-main: fuera de alcance de task finish
  // (requieren fila propia de push-api). Rechazo por presencia (patrón
  // push-api.js:193): merge !== undefined && merge !== false && merge !== null;
  // booleanos === true.
  // Commander camelCasea flags kebab (--ff-main → ffMain, --allow-main →
  // allowMain). Normalizar para aceptar ambas formas (CLI real y llamadas
  // programáticas).
  const ffMainOpt = ffMain !== undefined ? ffMain : options.ffMain;
  const allowMainOpt = allowMain !== undefined ? allowMain : options.allowMain;
  const mergeOpt = merge !== undefined ? merge : options.merge;
  const mergePresente =
    mergeOpt !== undefined && mergeOpt !== false && mergeOpt !== null;
  const ffMainBool = ffMainOpt === true;
  const allowMainBool = allowMainOpt === true;
  if (mergePresente || ffMainBool || allowMainBool) {
    return rechazoTemprano(
      '--merge / --ff-main / --allow-main requieren fila propia de push-api: task finish --remote no soporta merge, --ff-main ni --allow-main.'
    );
  }

  // Modo remoto sin aplicar (--remote sin --yes, o con --dry-run): solo PLAN.
  if (remote && (!yes || dryRun)) {
    const workspaceDir = path.resolve(process.cwd(), dir ?? '.');
    const normalizedId = normalizeTaskId(taskId);
    try {
      const ctx = await preflightRemoteContext({
        workspaceDir,
        taskId: normalizedId,
        runGit,
      });
      // planRemoteFinish necesita repoDir = projects/<repo>
      const repoDir = path.join(ctx.projectsDir, ctx.repo);
      const planResult = await planRemoteFinish({
        taskId: normalizedId,
        repo: ctx.repo,
        repoDir,
        worktreeDir: ctx.worktreePath,
        branch: ctx.meta.branch,
        base: 'main', // se resuelve en planRemoteFinish vía resolveTargetBranch
        slug: ctx.slug,
        owner: ctx.owner,
        runGit,
        verifyCmd: verify,
      });
      if (planResult.status === 'error') {
        return docError(
          planResult.error,
          planResult.exitCode,
          { warnings: planResult.warnings, plan: planProjection(planResult.plan) }
        );
      }
      printFinishResultRemoto(
        {
          status: 'plan',
          exitCode: 0,
          plan: planProjection(planResult.plan),
          warnings: planResult.warnings,
        },
        json
      );
      return 0;
    } catch (err) {
      if (json) {
        return docError(String(err.message || err), isTaskError(err) ? 2 : 1);
      }
      printError(err);
      return isTaskError(err) ? 2 : 1;
    }
  }

  // --remote --yes (sin dry-run): finish local + publicación remota.
  if (remote && yes && !dryRun) {
    const workspaceDir = path.resolve(process.cwd(), dir ?? '.');
    const normalizedId = normalizeTaskId(taskId);
    try {
      // (a) preflight read-only: contexto + rama != main/master + slug +
      //     (sin sesión gh: eso lo valida applyRemoteFinish). Error → exit 2
      //     sin correr verify ni escrituras.
      let ctx;
      try {
        ctx = await preflightRemoteContext({
          workspaceDir,
          taskId: normalizedId,
          runGit,
        });
      } catch (err) {
        if (json) {
          return docError(
            String(err.message || err),
            isTaskError(err) ? 2 : 1
          );
        }
        printError(err);
        return isTaskError(err) ? 2 : 1;
      }
      const repoDir = path.join(ctx.projectsDir, ctx.repo);

      // Verificar sesión gh antes de cualquier escritura (una sola vez;
      // applyRemoteFinish recibe `actor` y no vuelve a llamar ghUser).
      let login = null;
      try {
        const user = await ghUser(gh);
        login = user && user.login ? String(user.login) : null;
      } catch (err) {
        return docError(
          `Sin sesión de gh: gh api user falló: ${redactToken(
            err.message || String(err)
          )}. Autenticá con "gh auth login" y reintentá.`,
          2
        );
      }

      // (b) finishTask local: verify → commit → COLA/metadata en revision.
      const rawVerifyTimeout =
        verifyTimeoutOpt !== undefined && verifyTimeoutOpt !== null
          ? verifyTimeoutOpt
          : verifyTimeoutMs;
      const vTimeoutMs =
        rawVerifyTimeout === undefined || rawVerifyTimeout === null
          ? undefined
          : Number(rawVerifyTimeout);
      const finishResult = await finishTask({
        workspaceDir,
        taskId: normalizedId,
        dryRun: false,
        yes: true,
        verifyCmd: verify,
        verifyTimeoutMs: vTimeoutMs,
        runGit,
        runShell,
      });
      if (finishResult.status === 'error') {
        if (json) {
          return docError(
            finishResult.plan?.error || 'Error en g360 task finish',
            finishResult.exitCode,
            {
              warnings: finishResult.warnings,
              plan: null,
            }
          );
        }
        printFinishResult(finishResult);
        return finishResult.exitCode;
      }

      // verifyCmd = plan.verify.cmd del resultado de finishTask (NO re-ejecutar
      // verify ni pasar options.verify crudo).
      const verifyCmd =
        finishResult.plan && finishResult.plan.verify
          ? finishResult.plan.verify.cmd
          : verify;

      // (c) applyRemoteFinish: publicar rama + PR + verify-remote + COLA hecha. Recibe slug/owner/actor resueltos en el preflight de
      //     este comando para no repetir preflight ni ghUser (W6).
      const remoteResult = await applyRemoteFinish({
        taskId: normalizedId,
        repo: ctx.repo,
        repoDir,
        worktreeDir: ctx.meta.worktree,
        branch: ctx.meta.branch,
        base: 'main', // planRemoteFinish exigió main; apply usa buildPlan con base=main
        metadataPath: ctx.metadataPath,
        colaPath: ctx.colaPath,
        verifyCmd,
        reason,
        auditFile,
        gh,
        runGit,
        // Contexto ya resuelto (una sola vez en este comando):
        slug: ctx.slug,
        owner: ctx.owner,
        actor: login,
      });
      printFinishResultRemoto(remoteResult, json);
      return remoteResult.exitCode;
    } catch (err) {
      if (json) {
        return docError(String(err.message || err), isTaskError(err) ? 2 : 1);
      }
      printError(err);
      return isTaskError(err) ? 2 : 1;
    }
  }

  // Modo local (default).
  const workspaceDir = path.resolve(process.cwd(), dir ?? '.');
  // Commander camelCasea `--verify-timeout` a `verifyTimeout`; aceptamos también
  // `verifyTimeoutMs` para llamadas programáticas del core.
  const rawVerifyTimeoutMs =
    verifyTimeoutOpt !== undefined && verifyTimeoutOpt !== null
      ? verifyTimeoutOpt
      : verifyTimeoutMs;
  const vTimeoutMsLocal =
    rawVerifyTimeoutMs === undefined || rawVerifyTimeoutMs === null
      ? undefined
      : Number(rawVerifyTimeoutMs);
  try {
    const result = await finishTask({
      workspaceDir,
      taskId,
      dryRun: Boolean(dryRun),
      yes: Boolean(yes),
      verifyCmd: verify,
      verifyTimeoutMs: vTimeoutMsLocal,
      runGit,
      runShell,
    });
    printFinishResult(result);
    return result.exitCode ?? 0;
  } catch (err) {
    printError(err);
    return isTaskError(err) ? 2 : 1;
  }
}
