/**
 * @file src/commands/push-api.js
 * @description Comando `g360 push-api`: publica commits de una rama local
 * (excepto main) vía GitHub REST API cuando `git push` está bloqueado.
 * Dry-run por defecto. Exit codes: 0 ok / 1 fallo.
 */

import chalk from 'chalk';
import path from 'node:path';
import { buildPlan, resolveSlug, assertFfMainBase } from '../lib/apipush/plan.js';
import { publish, reconcileBaseTrackingRef, verifyRemoteRef, updateBranchTrackingRef, fastForwardMain } from '../lib/apipush/publish.js';
import { ensurePr } from '../lib/apipush/pr.js';
import { ghApi, ghUser, redactToken } from '../lib/apipush/gh-shell.js';
import { resolveAuditFile, appendAuditLog } from '../lib/apipush/audit.js';

/**
 * Crea el objeto de entrada de auditoría con los 17 campos y sus defaults,
 * `ts` al inicio y sin `sha` (se asigna solo tras verify-remote OK).
 * `ffMain` se registra tras fastForwardMain (from/to) o null si no aplica.
 * @param {Object} params
 * @param {string} params.base
 * @param {boolean} params.ff
 * @param {boolean} params.noVerify
 * @param {string|null} params.noVerifyReason
 * @returns {Object}
 */
function initAuditEntry({ base, ff, noVerify, noVerifyReason }) {
  return {
    ts: new Date().toISOString(),
    actor: null,
    repo: null,
    branch: null,
    base,
    remotePrevSha: { base: null, branch: null },
    sha: null,
    commits: 0,
    verifyCmd: null,
    verifyResult: 'not-run',
    ff: !!ff,
    ffMain: null, // null hasta que fastForwardMain confirme {from, to}
    noVerify,
    noVerifyReason,
    pr: null,
    mode: 'apply',
    outcome: 'noop',
    error: null,
  };
}

/**
 * Ejecuta `plan.verifyCmd` con el shell del sistema (cmd.exe en Windows, sh
 * en el resto). Loguea los mismos mensajes de siempre y devuelve si pasó.
 * @param {Object} plan
 * @param {string} cwd
 * @param {boolean} json
 * @returns {Promise<{ok: boolean, err?: Error}>}
 */
async function runVerifyStep(plan, { cwd, json }) {
  const { execFileSync } = await import('node:child_process');
  const shell = process.platform === 'win32' ? 'cmd.exe' : 'sh';
  const flag = process.platform === 'win32' ? '/c' : '-c';
  const log = (msg) => { if (!json) console.log(msg); };
  const logErr = (msg) => console.error(chalk.red(msg));
  try {
    execFileSync(shell, [flag, plan.verifyCmd], { cwd, stdio: 'pipe', encoding: 'utf8' });
    log('✅ Verificación pasó.');
    return { ok: true };
  } catch (verErr) {
    logErr(`❌ Verificación falló: ${verErr.message}. No se publica.`);
    return { ok: false, err: verErr };
  }
}

/**
 * Escribe una línea de audit JSONL solo si apply === true. Si falla la
 * escritura, avisa por stderr sin cambiar el resultado de la publicación.
 * @param {string|undefined} auditFile
 * @param {Object} auditEntry
 * @param {boolean} apply
 * @returns {Promise<void>}
 */
async function writeAudit(auditFile, auditEntry, apply) {
  if (!apply) return;
  let auditPath;
  try {
    auditPath = resolveAuditFile(auditFile);
    appendAuditLog(auditPath, { ...auditEntry });
  } catch (err) {
    const msg = redactToken(err.message || String(err));
    const target = auditPath ?? auditFile ?? '<default>';
    console.error(`⚠️ No se pudo escribir el audit log ${target}: ${msg}. El resultado de la publicación no cambia.`);
  }
}

/**
 * Normaliza las opciones de push-api aceptando tanto camelCase (como las
 * entrega Commander v14: ffMain, allowMain, auditFile, prTitle, prBody,
 * noVerify, noPr) como kebab-case (como las pasan los tests y el contrato
 * público de pushApi). Completa, si están undefined, las claves kebab desde
 * las camel. No sobrescribe valores ya definidos ni muta el original.
 *
 * Por qué: Commander v14 (sin `optsUseLowerCase`) expone las opciones long en
 * camelCase (--ff-main → options.ffMain, --allow-main → options.allowMain,
 * --audit-file → options.auditFile, --pr-title → options.prTitle,
 * --pr-body → options.prBody, --no-verify → options.verify=false,
 * --no-pr → options.pr=false), mientras que el contrato kebab de pushApi y
 * las llamadas directas de los tests usan claves kebab. La entrada `noVerify`
 * del mapa de normalización es para llamadas directas camelCase
 * (`pushApi({ noVerify: true })`); desde CLI real llega como `options.verify=false`.
 * Esta normalización hace que ambos caminos funcionen sin cambiar el contrato
 * kebab existente.
 * @param {Object} options
 * @returns {Object} copia con claves kebab completadas
 */
export function normalizePushApiOptions(options = {}) {
  const normalized = { ...options };
  const camelToKebab = [
    ['ffMain', 'ff-main'],
    ['allowMain', 'allow-main'],
    ['auditFile', 'audit-file'],
    ['prTitle', 'pr-title'],
    ['prBody', 'pr-body'],
    ['noVerify', 'no-verify'],
    ['noPr', 'no-pr'],
  ];
  for (const [camel, kebab] of camelToKebab) {
    if (normalized[kebab] === undefined && normalized[camel] !== undefined) {
      normalized[kebab] = normalized[camel];
    }
  }
  return normalized;
}

/**
 * @param {Object} options
 * @returns {Promise<number>} Código de salida
 */
export async function pushApi(options = {}) {
  const opts = normalizePushApiOptions(options);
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
    'ff-main': ffMain = false,
    'allow-main': allowMain = false,
    verify,
    'no-verify': noVerifyOpt,
    json = false,
    reason,
    'audit-file': auditFile,
  } = opts;

  const ffMainBool = ffMain === true;
  const allowMainBool = allowMain === true;
  const doPr = noPr === true ? false : pr;
  // Detección de --no-verify (igual que hoy) + nueva opción reason.
  const noVerify = noVerifyOpt === true || options.noVerify === true || options.verify === false;
  const cwd = path.resolve(dir);

  const log = (msg) => { if (!json) console.log(msg); };
  // logErr escribe a stderr SIEMPRE, incluso con --json, para no silenciar
  // errores ni evidencia cuando la salida JSON va a stdout.
  const logErr = (msg) => console.error(chalk.red(msg));
  // Evidencia de verify-remote/reconcile: stdout si no es JSON, stderr si es JSON
  // (para no contaminar el documento JSON del plan en stdout).
  const logEvidence = (msg) => { if (json) console.error(msg); else console.log(msg); };

  // Gate C: --no-verify exige --reason. Se evalúa ANTES de ghUser() y de
  // cualquier llamada API/gh; aplica tb a dry-run. Este error de uso NO llama
  // API y NO escribe audit.
  if (noVerify) {
    const reasonText = String(reason ?? '').trim();
    if (!reasonText) {
      logErr('❌ --no-verify requiere --reason <texto>. Ejemplo: --no-verify --reason "publicación aprobada por ...".');
      return 1;
    }
  }

  const noVerifyReason = noVerify ? String(reason ?? '').trim() : null;

  // Auditoría: solo se escribe si apply === true (y pasó el gate C), exactamente
  // una línea en un finally único (caminos con return incluidos).
  const auditEntry = initAuditEntry({ base, ff, noVerify, noVerifyReason });

  try {
    // FF-11: --ff-main exige --base main. Se valida ANTES de ghUser() y de
    // cualquier llamada API (sin API), por lo que corre igual en dry-run y
    // apply. Si falla, se lanza PreconditionError sin tocar red.
    assertFfMainBase({ base, ffMain: ffMainBool });

    // Preflight de identidad (ADV-06): gh api user. Nunca imprime token.
    // Capturá el resultado para el audit (actor).
    const user = await ghUser();
    auditEntry.actor = user?.login ?? null;

    const slug = resolveSlug(cwd, repo);
    auditEntry.repo = slug;
    const owner = slug.split('/')[0];

    // Reconciliar el tracking ref de la base con el remoto (solo --apply).
    // Iguala refs/remotes/origin/<base> al SHA remoto antes de que buildPlan lo
    // lea. Idempotente: si ya coincide, no cambia nada. Nunca toca refs/heads/*.
    let reconciled = null;
    if (apply === true) {
      reconciled = await reconcileBaseTrackingRef({ cwd, slug, base, gh: ghApi });
      if (reconciled.changed) {
        // D2: el aviso de reconcile usa logEvidence (stdout si no json, stderr si json).
        logEvidence(`🔁 Base ${base} reconciliada con el remoto (${reconciled.remoteBaseSha.substring(0, 7)}).`);
      }
    }

    // --branch se pasa como NOMBRE (default = rama actual resuelta por buildPlan vía symbolic-ref).
    const plan = buildPlan({ cwd, repo: slug, branch, base, dryRun: !apply, verify, noVerify, ff, ffMain: ffMainBool, allowMain: allowMainBool, pr: doPr, prTitle, prBody });
    Object.assign(plan, { slug, owner });

    auditEntry.branch = plan.branchName ?? null;
    auditEntry.commits = plan.commits.length;
    auditEntry.verifyCmd = plan.verifyCmd ?? null;
    auditEntry.remotePrevSha = {
      base: reconciled?.remoteBaseSha ?? null,
      branch: plan.remoteDestSha ?? null,
    };

    if (json) {
      // FF-01/FF-09: ffMain solo con from/to cuando --ff-main y no vacío.
      const ffMainJson = ffMainBool && !plan.empty ? { from: plan.baseSha, to: plan.head } : null;
      console.log(JSON.stringify({
        phase: 'plan',
        dryRun: plan.dryRun,
        slug: plan.slug,
        branch: plan.branchName,
        base: plan.base,
        commits: plan.commits.length,
        empty: plan.empty,
        verifyCmd: plan.verifyCmd,
        ffMain: ffMainJson,
        allowMain: plan.allowMain === true,
        // D2: campo reconciled solo bajo --apply, aditivo.
        reconciled: apply
          ? { changed: !!reconciled?.changed, remoteBaseSha: reconciled?.remoteBaseSha ?? null }
          : null,
      }, null, 2));
    } else {
      console.log(chalk.bold.cyan(`\n🚀 g360 push-api — ${plan.dryRun ? 'DRY-RUN' : 'APPLY'}\n`));
      console.log(chalk.gray(`  Repo: ${plan.slug}`));
      console.log(chalk.gray(`  Rama: ${plan.branchName} → base ${plan.base}`));
      console.log(chalk.gray(`  Commits: ${plan.commits.length}`));
      if (plan.verifyCmd) console.log(chalk.gray(`  Verificar: ${plan.verifyCmd}`));
      if (noVerify) console.log(chalk.yellow('  ⚠️  --no-verify: verificación omitida (explícito, no recomendado)'));
      // FF-06/FF-08: intención de --ff-main (se omite PR; se verifica después de publicar la rama).
      if (ffMainBool && !plan.empty) {
        console.log(chalk.yellow(`  ℹ️  --ff-main: main remoto ${plan.baseSha.substring(0, 7)} → ${plan.head.substring(0, 7)} (fast-forward no atómico; PR omitido).`));
      }
      console.log();
    }

    if (plan.empty) {
      auditEntry.outcome = 'noop';
      log('No hay commits para publicar (rango vacío).');
      return 0;
    }

    if (!apply) {
      auditEntry.outcome = 'noop';
      log('Dry-run completo: no se hicieron escrituras remotas.');
      return 0;
    }

    // Ejecutar verificación si se pidió.
    if (plan.verifyCmd) {
      const verify = await runVerifyStep(plan, { cwd, json });
      auditEntry.verifyResult = verify.ok ? 'passed' : 'failed';
      if (!verify.ok) return 1;
    } else if (noVerify) {
      auditEntry.verifyResult = 'skipped';
    }

    // Publicar (solo --apply).
    const result = await publish(plan, ghApi, { apply: true, remoteDestSha: plan.remoteDestSha });
    if (result.skipped) {
      auditEntry.outcome = 'already-published';
      log(`✅ La rama remota ya apunta a HEAD (${result.sha.substring(0,7)}). Nada que subir.`);
    } else {
      auditEntry.outcome = 'published';
      log(`✅ Ref publicada: ${result.ref} → ${result.sha.substring(0,7)}`);
    }

    // Verificar la ref remota tras publicar (aplica a todos los caminos que
    // publican, incluido skipped/idempotente). No muta nada remoto.
    // sha solo se confirma si publicado Y verificado: se asigna justo después
    // de que verifyRemoteRef resulte OK, nunca antes.
    const verifyInfo = await verifyRemoteRef(plan, ghApi, plan.head);
    auditEntry.sha = plan.head;
    logEvidence(`✅ Ref remota verificada: refs/heads/${plan.branchName} → ${plan.head} (GET ${verifyInfo.endpoint}).`);

    // Igualar el tracking ref local al SHA remoto verificado.
    updateBranchTrackingRef(plan, plan.head);

    // --ff-main: avanzar main remoto al head publicado (solo si no vacío).
    if (ffMainBool && !plan.empty) {
      const ffInfo = await fastForwardMain(plan, ghApi);
      auditEntry.ffMain = { from: ffInfo.from, to: ffInfo.to };
      logEvidence(`✅ Ref remota verificada tras --ff-main: refs/heads/main → ${plan.head} (GET ${ffInfo.endpoint}).`);
      logEvidence(`🔁 Tracking refs/remotes/origin/main actualizado a ${plan.head.substring(0, 7)}; refs/heads/main local no se modifica.`);
    }

    // PR efectivo después de buildPlan: --ff-main omite PR; publicar main
    // directamente (--allow-main) también omite PR. FF-06: --pr + --ff-main no
    // es error, simplemente se omite el PR.
    let prEfectivo = doPr;
    if (ffMainBool) {
      prEfectivo = false;
      log('ℹ️  PR omitido (--ff-main).');
    } else if (plan.branchName === 'main') {
      prEfectivo = false;
      log('PR omitido: --allow-main publica main directamente.');
    }

    // PR opcional (ADV-003: continuar con PR si ref idempotente).
    if (prEfectivo) {
      const prRes = await ensurePr(plan, ghApi, plan.head);
      auditEntry.pr = prRes ? { number: prRes.number, url: prRes.htmlUrl ?? null } : null;
      if (prRes.existing) {
        log(`ℹ️  PR ya existe: #${prRes.number} ${prRes.htmlUrl}`);
      } else {
        log(`✅ PR creado: #${prRes.number} ${prRes.htmlUrl}`);
      }
    } else if (!ffMainBool && plan.branchName !== 'main') {
      log(chalk.gray('  PR omitido (--no-pr).'));
    }

    log('\n✅ push-api completado.');
    return 0;
  } catch (err) {
    auditEntry.outcome = 'failed';
    auditEntry.error = redactToken(err.message || String(err));
    const msg = auditEntry.error;
    if (err.isPrecondition || err.name === 'PreconditionError') {
      logErr(`❌ Precondición: ${msg}`);
    } else if (err.name === 'PublishError') {
      logErr(`❌ Publicación falló (paso ${err.step || '?'})${err.refTouched ? ' — la ref puede haberse tocado' : ' — no se modificó la ref'}: ${msg}`);
    } else {
      logErr(`❌ ${msg}`);
    }
    return 1;
  } finally {
    if (apply === true) {
      await writeAudit(auditFile, auditEntry, apply);
    }
  }
}
