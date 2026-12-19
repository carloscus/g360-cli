/**
 * @file ui.js
 * @description g360 ui — Gate de calidad de UI/UX.
 * Subcomandos:
 *   `check [path]`: valida el manifiesto ui-states, captura shots
 *   (adaptador Flet o Web inyectable), compara contra goldens y opcionalmente
 *   valida contraste WCAG AA. Todo inyectable y sin red.
 *   `init [path] [--adapter] [--force] [--dry-run]`: copia versionada del kit
 *   minimo (web o flet) al proyecto, exige tokens v2, escribe ui.json y
 *   design-lint.allow.
 *   `update [path] [--dry-run]`: lee ui.json, compara copias instaladas vs kit
 *   actual, reporta diff y aplica si no hay conflictos.
 */
import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';
import {
  runCheck,
  EXIT_OK,
  EXIT_GATE,
  EXIT_TOOL,
  DEFAULT_MANIFEST_PATH,
  DEFAULT_SHOTS_DIR,
} from '../lib/ui-check.js';
import { captureFletApp } from '../lib/flet-capture.js';
import {
  initKit,
  updateKit,
  requireTokensV2,
  UI_JSON,
} from '../lib/ui-kit.js';

/**
 * g360 ui check [path]
 * @param {string} projectPath
 * @param {Object} options - {update, contrast, offline, strict, json}
 * @param {Object} [adapters] - adaptadores inyectables para tests
 * @returns {Promise<number>} código de salida
 */
export async function uiCheck(projectPath, options = {}, adapters = {}) {
  const {
    update = false,
    contrast = false,
    offline = false,
    strict = false,
    json = false,
    readyTimeout,
    fletMode,
  } = options;
  const projectDir = path.resolve(process.cwd(), projectPath ?? '.');

  // fletMode: 'web' (default, flet 1.x + Playwright) o 'desktop' (legacy ft.app).
  let fletModeResolved = fletMode ?? 'web';
  if (fletModeResolved !== 'web' && fletModeResolved !== 'desktop') {
    console.error(chalk.red(`❌ --flet-mode invalido: "${fletModeResolved}". Use 'web' o 'desktop'.`));
    return EXIT_TOOL;
  }

  console.log(chalk.bold.cyan('\n🖥️  G360 UI Check\n'));
  console.log(chalk.gray(`Proyecto: ${projectDir}\n`));

  if (!fs.existsSync(projectDir)) {
    console.error(chalk.red(`❌ Directorio no encontrado: ${projectDir}`));
    return EXIT_TOOL;
  }

  const readyTimeoutMs = (readyTimeout != null && Number.isFinite(Number(readyTimeout)) && Number(readyTimeout) > 0)
    ? Number(readyTimeout)
    : null;

  const defaultAdapters = {
    flet: {
      captureFletApp,
      entryOverride: null,
      readyTimeout: readyTimeoutMs,
      mode: fletModeResolved,
    },
    web: {},
  };
  const mergedAdapters = {
    flet: { ...defaultAdapters.flet, ...(adapters.flet || {}) },
    web: { ...defaultAdapters.web, ...(adapters.web || {}) },
  };

  const { exitCode, result } = await runCheck({
    projectDir,
    adapters: mergedAdapters,
    options: {
      manifestPath: DEFAULT_MANIFEST_PATH,
      shotsDir: DEFAULT_SHOTS_DIR,
      update,
      strict,
      offline,
      contrast,
      maxDiffRatio: 0.002,
    },
  });

  if (json) {
    console.log(JSON.stringify({ exitCode, ...result }, null, 2));
    return exitCode;
  }

  if (result.error) {
    console.error(chalk.red(`❌ ${result.error}`));
    if (result.stage) {
      console.log(chalk.gray(`   Etapa: ${result.stage}`));
    }
    console.log();
    return exitCode;
  }

  const { shots, contrast: contrastResult, updated } = result;
  if (shots.ok) {
    console.log(chalk.green('✅ Shots vs goldens: todos OK.\n'));
  } else {
    console.log(chalk.yellow('⚠️  Shots vs goldens con diferencias:'));
    for (const r of shots.results) {
      const mark = r.status === 'ok' ? chalk.green('ok') : chalk.red(r.status);
      let extra = '';
      if (r.ratio !== undefined) extra = ` ratio=${r.ratio}`;
      if (r.updated) extra = ' (golden actualizado)';
      if (r.error) extra = ` error=${r.error}`;
      console.log(`   ${r.file}: ${mark}${extra}`);
    }
    console.log();
  }

  if (updated && updated.length > 0) {
    console.log(chalk.gray(`   Goldens actualizados: ${updated.length} (revisá el diff antes de commitear).\n`));
  }

  if (contrast) {
    if (contrastResult.ok) {
      console.log(chalk.green('✅ Contraste WCAG AA: dark y light OK.\n'));
    } else {
      console.log(chalk.yellow('⚠️  Contraste WCAG AA con issues:'));
      for (const iss of contrastResult.issues) {
        console.log(`   ${iss.theme} ${iss.pair}: ratio ${iss.ratio} < requerido ${iss.required}`);
      }
      console.log();
    }
  }

  console.log(chalk.bold(`Resultado: ${exitCode === EXIT_OK ? chalk.green('OK') : chalk.red('FALLA GATE')}\n`));
  return exitCode;
}

/**
 * g360 ui init [path] [--adapter] [--force] [--dry-run]
 * @param {string} projectPath
 * @param {Object} options - {adapter, force, dryRun, json}
 * @returns {Promise<number>} código de salida
 */
export async function uiInit(projectPath, options = {}) {
  const { adapter: adapterArg, force = false, dryRun = false, json = false } = options;
  const projectDir = path.resolve(process.cwd(), projectPath ?? '.');

  console.log(chalk.bold.cyan('\n📦 G360 UI Init\n'));
  console.log(chalk.gray(`Proyecto: ${projectDir}\n`));

  if (!fs.existsSync(projectDir)) {
    console.error(chalk.red(`❌ Directorio no encontrado: ${projectDir}`));
    return 2;
  }

  // Precondicion: tokens v2.
  const tokensOk = requireTokensV2(fs, projectDir);
  if (!tokensOk.ok) {
    console.error(chalk.red(`❌ ${tokensOk.error}`));
    console.log(chalk.gray('   Ejecutá primero "g360 tokens" para generar g360-tokens.json (schema 2.0).\n'));
    return 2;
  }

  const result = await initKit({ projectDir, adapter: adapterArg, force, dryRun, fsLike: fs });
  if (!result.ok) {
    console.error(chalk.red(`❌ ${result.error}`));
    console.log();
    return result.exitCode ?? 2;
  }

  if (json) {
    console.log(JSON.stringify({ ok: true, adapter: result.adapter, dryRun: result.dryRun, written: result.written, uiJson: result.uiJson, destKitDir: result.destKitDir }, null, 2));
    return 0;
  }

  if (result.dryRun) {
    console.log(chalk.yellow(`   ${result.message}\n`));
    return 0;
  }

  console.log(chalk.green(`✅ Kit ${result.adapter} instalado (${result.written.length} archivo(s)).`));
  console.log(chalk.gray(`   Destino: ${result.destKitDir}`));
  console.log(chalk.gray(`   Registro: ${UI_JSON}`));
  console.log(chalk.gray(`   Token schema: ${result.tokenSchema}\n`));
  return 0;
}

/**
 * g360 ui update [path] [--dry-run]
 * @param {string} projectPath
 * @param {Object} options - {dryRun, json}
 * @returns {Promise<number>} código de salida
 */
export async function uiUpdate(projectPath, options = {}) {
  const { dryRun = false, json = false } = options;
  const projectDir = path.resolve(process.cwd(), projectPath ?? '.');

  console.log(chalk.bold.cyan('\n🔄 G360 UI Update\n'));
  console.log(chalk.gray(`Proyecto: ${projectDir}\n`));

  const result = await updateKit({ projectDir, dryRun, fsLike: fs });
  if (!result.ok) {
    console.error(chalk.red(`❌ ${result.error}`));
    if (result.changes) {
      for (const c of result.changes) {
        console.log(chalk.gray(`   ${c.file}: ${c.status}${c.conflict ? ' (conflicto)' : ''}`));
      }
    }
    console.log();
    return result.exitCode ?? 2;
  }

  if (json) {
    console.log(JSON.stringify({ ok: true, adapter: result.adapter, dryRun: result.dryRun, changes: result.changes, applied: result.applied }, null, 2));
    return 0;
  }

  if (result.dryRun) {
    console.log(chalk.yellow(`   ${result.message}`));
    for (const c of result.changes) {
      const mark = c.action === 'copy' ? chalk.cyan('copiaría') : chalk.gray(c.status);
      console.log(`   ${c.file}: ${mark}`);
    }
    console.log();
    return 0;
  }

  console.log(chalk.green(`✅ ${result.message}`));
  for (const f of result.applied ?? []) {
    console.log(chalk.gray(`   + ${f}`));
  }
  console.log();
  return 0;
}

export default { uiCheck, uiInit, uiUpdate };
