import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';
import {
  writeTokens,
  readProjectSkill,
  loadDesignConfig,
  TOKEN_TARGETS
} from '../lib/token-generator.js';
import { checkTokens } from '../lib/token-check.js';

/**
 * g360 tokens — emite los design tokens del proyecto en el formato de cada
 * stack (CSS, Python, Go, Rust). Todos los stacks consumen los mismos roles,
 * asi los componentes quedan simetricos y `g360 set-accent` llega a los
 * estilos (antes solo reescribia skill.json y el CSS se quedaba en verde).
 */
export async function tokens(projectPath, options = {}) {
  const {
    skill,
    accent,
    dryRun = false,
    verbose = false,
    wireCss = false,
    check = false,
    json = false
  } = options;
  const projectDir = path.resolve(process.cwd(), projectPath);

  console.log(chalk.bold.cyan('\n🎨 G360 Tokens\n'));
  console.log(chalk.gray(`Proyecto: ${projectDir}\n`));

  if (!fs.existsSync(projectDir)) {
    console.error(chalk.red(`❌ Path not found: ${projectDir}`));
    return 2;
  }

  const project = readProjectSkill(projectDir);
  const skillName = skill ?? project.skill ?? 'moderno';
  const family = accent ?? project.accentFamily ?? undefined;

  if (check) {
    const result = await checkTokens(projectDir, {
      skill: skillName,
      accentFamily: family,
      colors: project.colors ?? undefined
    });

    if (json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      if (result.ok) {
        console.log(chalk.green('✅ Tokens sincronizados: sin drift.\n'));
      } else {
        console.log(chalk.yellow('⚠️  Drift detectado en los archivos de tokens:'));
        for (const item of result.drift) {
          const lines = item.lines.length
            ? ` (líneas ${item.lines.join(', ')})`
            : item.missing ? ' (falta el archivo)' : '';
          console.log(`  ${item.stack.padEnd(7)} ${chalk.gray(item.file)}${lines}`);
        }
        for (const error of result.errors) {
          console.log(chalk.red(`  ❌ ${error.message}`));
        }
        console.log('');
      }
    }

    // Exit 2 si hubo error de resolución (skill/familia inválida), 1 si solo hay drift, 0 si todo ok.
    if (result.errors.length > 0) return 2;
    return result.ok ? 0 : 1;
  }

  let result;
  try {
    result = writeTokens(projectDir, {
      skill: skillName,
      accentFamily: family,
      // La paleta del proyecto manda: el catalogo aporta los defaults.
      colors: project.colors ?? undefined,
      wireCss,
      dryRun
    });
  } catch (error) {
    console.error(chalk.red(`❌ ${error.message}`));
    return 2;
  }

  const { written, tokens: resolved } = result;

  const primary = resolved[resolved.theme] ?? resolved.dark;
  console.log(chalk.gray(`Skill: ${resolved.skill ?? skillName}   Acento: ${resolved.accentFamily}${resolved.accentFamilyInferred ? ' (inferido)' : ''}   Tema: ${resolved.theme}`));
  console.log(chalk.gray(`Accent: ${primary.accent}   Surface: ${primary.surface}   Text: ${primary.text}\n`));

  if (resolved.issues?.length) {
    console.log(chalk.yellow('⚠️  Contraste (WCAG AA):'));
    for (const issue of resolved.issues) console.log(chalk.yellow(`   ${issue}`));
    console.log(chalk.gray('   El acento como foreground puede apoyarse en accentBright.\n'));
  }

  if (written.length === 0) {
    console.log(chalk.yellow('⚠️  No se detectaron stacks conocidos (web / python / go / rust).'));
    console.log(chalk.gray(`   Destinos conocidos: ${Object.values(TOKEN_TARGETS).join(', ')}\n`));
    return;
  }

  for (const item of written) {
    const icon = dryRun ? chalk.cyan('·') : chalk.green('+');
    console.log(`  ${icon} ${item.stack.padEnd(7)} ${chalk.gray(item.file)}`);
  }

  for (const item of result.patched ?? []) {
    console.log(`  ${chalk.green('+')} ${'meta'.padEnd(7)} ${chalk.gray(item.file)} ${chalk.gray(`(${item.changes.join('; ')})`)}`);
  }

  for (const item of result.wired ?? []) {
    const warn = item.missing.length ? chalk.yellow(` [faltan: ${item.missing.join(', ')}]`) : '';
    console.log(`  ${chalk.green('+')} ${'css'.padEnd(7)} ${chalk.gray(item.file)} ${chalk.gray(`(${item.changes.join('; ')})`)}${warn}`);
  }

  for (const note of result.notes ?? []) {
    console.log(`  ${chalk.yellow('!')} ${chalk.gray(note)}`);
  }

  if (verbose) {
    console.log(chalk.bold.yellow('\nTokens (dark):'));
    for (const [role, value] of Object.entries(resolved.dark)) {
      console.log(chalk.gray(`  ${role}: ${value}`));
    }
  }

  console.log('');
  console.log(dryRun
    ? chalk.yellow('  dry-run: no se escribió nada\n')
    : chalk.green(`  ${written.length} archivo(s) de tokens escritos\n`));

  console.log(chalk.cyan('Para cambiar la familia de acento y reemitir:'));
  console.log(chalk.cyan('  g360 set-accent <familia> --project <ruta>\n'));
}

/**
 * Reemite tokens al cambiar skill o acento. Usado internamente por
 * set-skill y set-accent para que la paleta llegue a los estilos.
 * @param {string} projectDir - Directorio del proyecto
 * @param {Object} options - Opciones
 * @returns {Array} Archivos escritos
 */
export function refreshTokens(projectDir, options = {}) {
  const project = readProjectSkill(projectDir);
  const skillName = options.skill ?? project.skill ?? 'moderno';
  const family = options.accentFamily ?? project.accentFamily ?? undefined;

  try {
    const { written } = writeTokens(projectDir, { skill: skillName, accentFamily: family });
    return written;
  } catch {
    return [];
  }
}

/** Reexporta la config de diseño para los comandos que la necesiten. */
export { loadDesignConfig };
