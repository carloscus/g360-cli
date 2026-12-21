/**
 * @file src/commands/push-api.js
 * @description Comando `g360 push-api`: publica commits de una rama local
 * (excepto main) vía GitHub REST API cuando `git push` está bloqueado.
 * Dry-run por defecto. Exit codes: 0 ok / 1 fallo.
 */

import chalk from 'chalk';
import path from 'node:path';
import { buildPlan, resolveSlug } from '../lib/apipush/plan.js';
import { publish, reconcileBaseTrackingRef, verifyRemoteRef, updateBranchTrackingRef } from '../lib/apipush/publish.js';
import { ensurePr } from '../lib/apipush/pr.js';
import { ghApi, ghUser, redactToken } from '../lib/apipush/gh-shell.js';

/**
 * @param {Object} options
 * @returns {Promise<number>} Código de salida
 */
export async function pushApi(options = {}) {
  const {
    dir = '.',
    repo,
    branch,
    base = 'main',
    apply = false,
    pr = true,
    'no-pr': noPr,
    'pr-title': prTitle,
    'pr-body': prBody,
    ff = false,
    verify,
    'no-verify': noVerifyOpt,
    json = false,
  } = options;

  const doPr = noPr === true ? false : pr;
  const noVerify = noVerifyOpt === true || options.noVerify === true || options.verify === false;
  const cwd = path.resolve(dir);

  const log = (msg) => { if (!json) console.log(msg); };
  // logErr escribe a stderr SIEMPRE, incluso con --json, para no silenciar
  // errores ni evidencia cuando la salida JSON va a stdout.
  const logErr = (msg) => console.error(chalk.red(msg));
  // Evidencia de verify-remote: stdout si no es JSON, stderr si es JSON (para
  // no contaminar el documento JSON del plan en stdout).
  const logEvidence = (msg) => { if (json) console.error(msg); else console.log(msg); };

  try {
    // Preflight de identidad (ADV-06): gh api user. Nunca imprime token.
    await ghUser();

    const slug = resolveSlug(cwd, repo);
    const owner = slug.split('/')[0];

    // Reconciliar el tracking ref de la base con el remoto (solo --apply).
    // Iguala refs/remotes/origin/<base> al SHA remoto antes de que buildPlan lo
    // lea. Idempotente: si ya coincide, no cambia nada. Nunca toca refs/heads/*.
    if (apply === true) {
      const reconciled = await reconcileBaseTrackingRef({ cwd, slug, base, gh: ghApi });
      if (reconciled.changed) {
        log(`🔁 Base ${base} reconciliada con el remoto (${reconciled.remoteBaseSha.substring(0, 7)}).`);
      }
    }

    // --branch se pasa como NOMBRE (default = rama actual resuelta por buildPlan vía symbolic-ref).
    const plan = buildPlan({ cwd, repo: slug, branch, base, dryRun: !apply, verify, noVerify, ff, pr: doPr, prTitle, prBody });
    Object.assign(plan, { slug, owner });

    if (json) {
      console.log(JSON.stringify({
        phase: 'plan',
        dryRun: plan.dryRun,
        slug: plan.slug,
        branch: plan.branchName,
        base: plan.base,
        commits: plan.commits.length,
        empty: plan.empty,
        verifyCmd: plan.verifyCmd,
      }, null, 2));
    } else {
      console.log(chalk.bold.cyan(`\n🚀 g360 push-api — ${plan.dryRun ? 'DRY-RUN' : 'APPLY'}\n`));
      console.log(chalk.gray(`  Repo: ${plan.slug}`));
      console.log(chalk.gray(`  Rama: ${plan.branchName} → base ${plan.base}`));
      console.log(chalk.gray(`  Commits: ${plan.commits.length}`));
      if (plan.verifyCmd) console.log(chalk.gray(`  Verificar: ${plan.verifyCmd}`));
      if (noVerify) console.log(chalk.yellow('  ⚠️  --no-verify: verificación omitida (explícito, no recomendado)'));
      console.log();
    }

    if (plan.empty) {
      log('No hay commits para publicar (rango vacío).');
      return 0;
    }

    if (!apply) {
      log('Dry-run completo: no se hicieron escrituras remotas.');
      return 0;
    }

    // Ejecutar verificación si se pidió.
    if (plan.verifyCmd) {
      const { execFileSync } = await import('node:child_process');
      try {
        const shell = process.platform === 'win32' ? 'cmd.exe' : 'sh';
        const flag = process.platform === 'win32' ? '/c' : '-c';
        execFileSync(shell, [flag, plan.verifyCmd], { cwd, stdio: 'pipe', encoding: 'utf8' });
        log('✅ Verificación pasó.');
      } catch (verErr) {
        logErr(`❌ Verificación falló: ${verErr.message}. No se publica.`);
        return 1;
      }
    }

    // Publicar (solo --apply).
    const result = await publish(plan, ghApi, { apply: true, remoteDestSha: plan.remoteDestSha });
    if (result.skipped) {
      log(`✅ La rama remota ya apunta a HEAD (${result.sha.substring(0,7)}). Nada que subir.`);
    } else {
      log(`✅ Ref publicada: ${result.ref} → ${result.sha.substring(0,7)}`);
    }

    // Verificar la ref remota tras publicar (aplica a todos los caminos que
    // publican, incluido skipped/idempotente). No muta nada remoto.
    const verifyInfo = await verifyRemoteRef(plan, ghApi, plan.head);
    logEvidence(`✅ Ref remota verificada: refs/heads/${plan.branchName} → ${plan.head} (GET ${verifyInfo.endpoint}).`);

    // Igualar el tracking ref local al SHA remoto verificado.
    updateBranchTrackingRef(plan, plan.head);

    // PR opcional (ADV-003: continuar con PR si ref idempotente).
    if (doPr) {
      const prRes = await ensurePr(plan, ghApi, plan.head);
      if (prRes.existing) {
        log(`ℹ️  PR ya existe: #${prRes.number} ${prRes.htmlUrl}`);
      } else {
        log(`✅ PR creado: #${prRes.number} ${prRes.htmlUrl}`);
      }
    } else {
      log(chalk.gray('  PR omitido (--no-pr).'));
    }

    log('\n✅ push-api completado.');
    return 0;
  } catch (err) {
    const msg = redactToken(err.message || String(err));
    if (err.isPrecondition || err.name === 'PreconditionError') {
      logErr(`❌ Precondición: ${msg}`);
    } else if (err.name === 'PublishError') {
      logErr(`❌ Publicación falló (paso ${err.step || '?'})${err.refTouched ? ' — la ref puede haberse tocado' : ' — no se modificó la ref'}: ${msg}`);
    } else {
      logErr(`❌ ${msg}`);
    }
    return 1;
  }
}
