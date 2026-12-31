#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import path from 'path';
import { fileURLToPath } from 'url';

// Lazy-load de comandos: cada modulo se importa solo cuando se invoca.
// Mantiene `g360 --version` y `g360 --help` rapidos (sin arrastrar inquirer).
const lazy = (modulePath, exportName) => (...args) =>
  import(modulePath).then((m) => m[exportName](...args));

const init = lazy('./commands/init.js', 'init');
const setSkill = lazy('./commands/set-skill.js', 'setSkill');
const bring = lazy('./commands/bring.js', 'bring');
const list = lazy('./commands/list.js', 'list');
const present = lazy('./commands/present.js', 'present');
const audit = lazy('./commands/audit.js', 'audit');
const agents = lazy('./commands/agents.js', 'agents');
const tokens = lazy('./commands/tokens.js', 'tokens');
const clean = lazy('./commands/clean.js', 'clean');
const health = lazy('./commands/health.js', 'health');
const update = lazy('./commands/update.js', 'update');
const convert = lazy('./commands/convert.js', 'convert');
const signature = lazy('./commands/signature.js', 'signature');
const scan = lazy('./commands/scan.js', 'scan');
const validate = lazy('./commands/validate.js', 'validate');
const ingest = lazy('./commands/ingest.js', 'ingest');
const addon = lazy('./commands/addon.js', 'addon');
const docs = lazy('./commands/docs.js', 'docs');
const evaluator = lazy('./commands/evaluator.js', 'evaluator');
const lint = lazy('./commands/lint.js', 'lint');
const review = lazy('./commands/review.js', 'review');
const pptx = lazy('./commands/pptx.js', 'pptx');
const slides = lazy('./commands/slides.js', 'slides');
const capture = lazy('./commands/capture.js', 'capture');
const planUi = lazy('./commands/plan-ui.js', 'planUi');
const setAccent = lazy('./commands/set-accent.js', 'setAccent');
const setup = lazy('./commands/setup.js', 'setup');
const agentsSync = lazy('./commands/agents-sync.js', 'agentsSyncCommand');
const registry = lazy('./commands/registry.js', 'registry');
const guardian = lazy('./commands/guardian.js', 'guardian');
const contracts = lazy('./commands/contracts.js', 'contracts');
const mcp = lazy('./commands/mcp.js', 'mcp');
const memory = lazy('./commands/memory.js', 'memory');
const pushApi = lazy('./commands/push-api.js', 'pushApi');
const syncCheck = lazy('./commands/sync-check.js', 'syncCheck');
const report = lazy('./commands/report.js', 'report');
const uninstall = lazy('./commands/uninstall.js', 'uninstallAction');

// Comando config (no requiere archivo separado)
function configAction(options) {
  const { get, set, list } = options;
  if (list) {
    console.log(chalk.bold.cyan('\n⚙️  G360 Config\n'));
    console.log(chalk.white('  g360-signature:'));
    console.log(chalk.gray('    mode: powered, own'));
    console.log(chalk.gray('    positions: bottom-right, bottom-left, bottom-center, footer-right, footer-left'));
    console.log(chalk.white('  templates:'));
    console.log(chalk.gray('    web-pwa, lit-web, solid-web, svelte-web,'));
    console.log(chalk.gray('    python-cli, python-flet-polished (default), python-flet-legacy, python-flet-migrate, python-customtkinter, vba-excel'));
    console.log(chalk.white('  skills:'));
    console.log(chalk.gray('    corporativo, corporativo-movil, corporativo-g360, corporativo-g360-movil,'));
    console.log(chalk.gray('    moderno, moderno-movil, minimalista, custom,'));
    console.log(chalk.gray('    flet-desktop, flet-desktop-corporativo\n'));
    return;
  }
  if (get) {
    console.log(chalk.bold.cyan('\n⚙️  G360 Config\n'));
    console.log(chalk.white(`  ${get}: `) + chalk.gray('(config value placeholder)'));
    console.log(chalk.gray('  Use: g360 config --list to see all options\n'));
    return;
  }
  if (set) {
    const [key, value] = set.split('=');
    if (key && value) {
      console.log(chalk.bold.cyan('\n⚙️  G360 Config\n'));
      console.log(chalk.green(`  ✅ Config set: ${chalk.white(key)} = ${chalk.white(value)}\n`));
    } else {
      console.log(chalk.red('❌ Invalid format. Use: g360 config --set key=value\n'));
    }
    return;
  }
  console.log(chalk.yellow('\n⚠️  Use --list, --get <key>, or --set <key>=<value>\n'));
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
import { readJsonSafe } from './lib/json-io.js';
const pkg = readJsonSafe(path.join(__dirname, '../package.json'));

const program = new Command();

// ADV-008 / ADV-10 (Q-028c-1): errores de uso de los grupos `workspace` y
// `task` y del comando `models` (opción desconocida, argumento requerido,
// etc.) salen con código 2, no 1. exitOverride se aplica solo cuando se
// invoca `workspace` o `task` o `models`; el resto de comandos conserva el
// exit 1 por defecto de Commander (p.ej. `uninstall` sin <app>).
// Detecta SOLO una invocación real del grupo (primer argumento no-opción
// === 'workspace' | 'task' | 'models'), no cualquier literal que contenga
// la palabra.
function isStrictUsageCommand(argv) {
  // argv[0]=node, argv[1]=script; el comando real empieza en argv[2].
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('-') || a === '--') continue;
    return a === 'workspace' || a === 'task' || a === 'models';
  }
  return false;
}

program.exitOverride((err) => {
  if (err.code === 'commander.executeSubCommandAsync') {
    throw new Error(err.message);
  }
  if (err.exitCode === 0) {
    process.exit(0);
    return;
  }
  if (isStrictUsageCommand(process.argv)) {
    console.error(chalk.red(`❌ ${err.message}`));
    process.exitCode = 2;
    process.exit(2);
    return;
  }
  // Otros comandos: dejar el comportamiento por defecto de Commander (exit 1).
  process.exitCode = err.exitCode || 1;
  process.exit(process.exitCode);
});

program
  .name('g360')
  .description('CLI tool for bootstrapping G360 ecosystem projects')
  .version(pkg.version);

program
  .command('set-skill')
  .argument('<skill>', 'Skill name to set')
  .option('--verbose', 'Show detailed output')
  .option('--force', 'Overwrite existing skill')
  .action(setSkill);

program
  .command('bring')
  .argument('[asset]', 'Asset to bring: brand, brand/cipsa, brand/g360, components, templates, skills, all')
  .option('-p, --path <path>', 'Target path', '.')
  .option('--dry-run', 'Preview without copying')
  .option('--force', 'Overwrite existing files')
  .action(bring);

program
  .command('list')
  .argument('[type]', 'Type to list (templates/components/skills/snippets/brands/all)', 'all')
  .option('--json', 'Output as JSON')
  .action(list);

program
  .command('present')
  .argument('[path]', 'Project path to present', '.')
  .option('--depth <n>', 'Max depth to display', '3')
  .action(present);

program
  .command('audit')
  .argument('[path]', 'Path to audit', '.')
  .option('--verbose', 'Show detailed output')
  .option('--no-autonomy', 'Omitir los checks de autosuficiencia')
  .option('--ecosystem', 'Auditar todos los repos bajo <path>/projects y mostrar un resumen')
  .option('--agents', 'Verificar integridad de los prompts de agentes instalados (manifest)')
  .option('--json', 'Output results as JSON')
  .option('--home <dir>', 'Directorio base/home para --agents (inyectable)')
  .option('--context', 'Incluir context_manifest en la salida JSON')
  .option('--mode <modo>', 'Modo de gate: informativo (default) o bloqueante', 'informativo')
  .option('--memoria', 'Auditar el vault de memoria compartida del proyecto (G360_MEMORIA_VAULT o <cwd>/.memoria)')
  .action(async (pathArg, options) => {
    const code = await audit(pathArg, options);
    if (typeof code === 'number') process.exitCode = code;
  });

program
  .command('agents')
  .argument('[path]', 'Path to the project', '.')
  .option('--dry-run', 'Preview without writing')
  .option('--force', 'Overwrite AGENTS.md entirely (loses manual content)')
  .option('--env-example', 'Also create .env.example with the detected variables')
  .option('--ecosystem', 'Generate for every repo under <path>/projects')
  .action(agents);

program
  .command('tokens')
  .argument('[path]', 'Path to the project', '.')
  .option('--skill <name>', 'Skill to apply (default: el del skill.json del proyecto)')
  .option('--accent <family>', 'Familia de acento a aplicar')
  .option('--dry-run', 'Preview without writing')
  .option('--wire-css', 'Conectar el token file con las hojas de estilo del proyecto')
  .option('--verbose', 'Show detailed output')
  .option('--check', 'Verificar que los archivos de tokens estén sincronizados (no escribe)')
  .option('--json', 'Salida en JSON (solo con --check)')
  .action(async (projectPath, options) => {
    const code = await tokens(projectPath ?? '.', options);
    if (typeof code === 'number') process.exitCode = code;
  });

program
  .command('clean')
  .argument('[path]', 'Path to clean', '.')
  .option('--dry-run', 'Preview files to be removed')
  .option('--force', 'Skip confirmation')
  .option('--dead', 'Remove dead/deprecated files')
  .option('--duplicates', 'Remove duplicate files')
  .option('--orphans', 'Remove orphan files (unreferenced)')
  .option('--organize', 'Show misplaced files suggestions')
  .option('--all', 'Run all cleanup tasks')
  .option('--github', 'Prepare repo for GitHub (update .gitignore)')
  .option('--pre-push', 'Alias for --github (prepare before push)')
  .action(clean);

program
  .command('health')
  .option('--verbose', 'Show detailed health info')
  .action(health);

program
  .command('update')
  .option('--check', 'Check for updates without installing')
  .action(update);

program
  .command('convert')
  .argument('[path]', 'Path to convert', '.')
    .option('-s, --skill <skill>', 'Skill to apply (corporativo, corporativo-movil, moderno, moderno-movil, minimalista, custom, flet-desktop, flet-desktop-corporativo, flet-desktop-polished, cipsa, cipsa-movil)', 'corporativo-movil')
  .option('--dry-run', 'Preview without applying')
  .option('--restructure', 'Restructure project files')
  .option('--force', 'Force dangerous changes')
  .option('--backup', 'Create backup before converting')
  .action(convert);

program
  .command('set-accent')
  .argument('<familia>', 'Familia de acento: emerald, cyan, azure, indigo, violet, amber, rose')
  .description('Cambia la familia de acento del skill.json del proyecto (derivacion simetrica)')
  .option('-p, --project <path>', 'Project path', '.')
  .option('--mode <modo>', 'Modo de tema: dark (default) o light', 'dark')
  .option('--dry-run', 'Preview changes without writing')
  .action(setAccent);

program
  .command('signature')
  .argument('<command>', 'Command to execute: install, positions')
  .description('Install g360-signature branding component')
  .option('-p, --path <path>', 'Target project path', '.')
  .option('--force', 'Force reinstall if already exists')
  .option('-m, --mode <mode>', 'Signature mode: own or powered', 'powered')
  .option('-v, --version <version>', 'Version to display')
  .option('--position <position>', 'Signature position: bottom-right, bottom-left, bottom-center, footer-right, footer-left', 'bottom-right')
   .option('-i, --interactive', 'Interactive mode with guided suggestions')
   .action(signature);

// Comandos de procesamiento ERP
program
  .command('scan')
  .argument('<directorio>', 'Directorio a escanear')
  .option('-r, --recursive', 'Buscar recursivamente', true)
  .option('--min-score <n>', 'Puntuación mínima', '10')
  .action(scan);

program
  .command('validate')
  .argument('<paths...>', 'Archivos o directorios a validar')
  .option('-r, --recursive', 'Buscar recursivamente en directorios')
  .action(validate);

program
  .command('ingest')
  .argument('<input>', 'Archivo CSV/Excel o directorio con archivos ERP')
  .option('-o, --output <archivo>', 'Ruta de salida', 'maestro_ventas_crm.csv')
  .action(ingest);

program
  .command('config')
  .description('View or modify G360 configuration')
  .option('--list', 'List all configuration options')
  .option('--get <key>', 'Get a configuration value')
  .option('--set <key=value>', 'Set a configuration value')
  .action(configAction);

program
  .command('addon')
  .argument('<command>', 'Command: install, list, remove')
  .argument('[package]', 'Package name to install')
  .option('-p, --path <path>', 'Target path', '.')
  .option('--dry-run', 'Preview without installing')
  .option('--force', 'Force reinstall/remove')
  .action(addon);

program
  .command('docs')
  .argument('[level]', 'Documentation level: readme, architecture, business-rules, api, dependencies, classes, code-graph, all', 'readme')
  .option('--project <path>', 'Project path', '.')
  .option('--dry-run', 'Preview without writing files')
  .action(docs);

program
  .command('evaluator')
  .description('Evalúa propuestas técnicas y sugiere el mejor modelo')
  .option('--proposals <path>', 'Ruta al archivo JSON con propuestas')
  .option('--dry-run', 'Modo preview sin escribir archivos')
  .option('--use-model-resolver', 'Usar resolutor de modelos', false)
  .action(evaluator);


program
  .command('lint')
  .argument('[level]', 'Lint level: naming, duplicates, syntax, structure, encoding, design, all', 'all')
  .option('--project <path>', 'Project path', '.')
  .option('--strict', 'Falla tambien con hallazgos importantes (nivel design)')
  .action(async (level, options) => {
    const code = await lint(level, options);
    if (typeof code === 'number') process.exitCode = code;
    else if (code && typeof code.exitCode === 'number') process.exitCode = code.exitCode;
  });

program
  .command('models')
  .description('Resuelve el siguiente modelo valido de la fila de un rol, registra/lee outcomes y persiste fallos del breaker (offline, determinista)')
  .argument('[accion]', 'Accion: report (log de outcomes). Sin accion = modo resolucion/breaker (Q-036b). --record-outcome es una opcion (flag con valor), no un posicional.')
  .option('--role <rol>', 'Rol a resolver. Debe existir exactamente en model-fallbacks.json (requerido salvo en `report`)')
  .option('--reason <motivo>', 'Motivo de fallo previo: quota, expirado, credencial (case-insensitive por subcadena)')
  .option('--state-file <ruta>', 'Ruta del archivo de estado del breaker (default: ~/.g360/state/model-breaker.json)')
  .option('--record-failure <modelo>', 'Registra el modelo como fallado para el rol y persiste estado')
  .option('--reset', 'Elimina solo el estado del rol y vuelve al primario')
  .option('--exclude-family <familia>', 'Familia a excluir de la resolucion (repetible; no persiste)', (val, prev) => [...(prev || []), val], [])
  .option('--record-outcome <ok|timeout|quota|error>', 'Registra un outcome de modelo (requiere --role + --latency-ms)')
  .option('--latency-ms <n>', 'Latencia en ms (entero decimal seguro >= 0) para --record-outcome')
  .option('--outcomes-file <ruta>', 'Ruta del archivo de outcomes JSONL (default: ~/.g360/logs/model-outcomes.jsonl)')
  .option('--min-samples <n>', 'Minimo de muestras para considerar un modelo suficiente (solo `report`)')
  .option('--state-summary', 'Incluye resumen de estado (failedModels/failedFamilies) en el resultado')
  .option('--json', 'Salida JSON pura en stdout (errores de dominio incluidos)')
  .action(async (accion, options) => {
    const { modelsAction } = await import('./commands/models.js');
    const code = await modelsAction(accion, options);
    if (typeof code === 'number') process.exitCode = code;
  });

program
  .command('review')
  .argument('[level]', 'Review level: tokens, hierarchy, components, all, ui', 'all')
  .option('--project <path>', 'Project path', '.')
  .option('--json', 'Output as JSON')
  .action(review);

const uiCmd = program.command('ui').description('Gate de calidad de UI/UX: check de shots (manifiesto ui-states) y contraste WCAG AA');

uiCmd
  .command('check')
  .argument('[path]', 'Ruta del proyecto', '.')
  .option('--update', 'Actualiza goldens faltantes desde los shots (nunca silencioso; falla si CI=1)')
  .option('--contrast', 'Valida contraste WCAG AA (dark y light) de los tokens del proyecto')
  .option('--offline', 'No instala browsers (adaptador web); falla si faltan en caché')
  .option('--strict', 'Falla si falta el manifiesto ui-states (exit 1)')
  .option('--json', 'Salida en JSON')
  .option('--ready-timeout <ms>', 'Espera el marcador G360_UI_READY (adaptador Flet), ms')
  .option('--flet-mode <web|desktop>', 'Modo de captura Flet: web (default, flet 1.x + Playwright) o desktop (legacy ft.app)', 'web')
  .action(async (projectPath, options) => {
    const code = await uiCheck(projectPath ?? '.', options);
    if (typeof code === 'number') process.exitCode = code;
  });

uiCmd
  .command('init')
  .description('Copia versionada del kit minimo (web o flet) al proyecto; exige tokens v2 y escribe ui.json')
  .argument('[path]', 'Ruta del proyecto', '.')
  .option('--adapter <web|flet>', 'Forzar adaptador (por defecto se detecta)')
  .option('--force', 'Sobrescribir archivos del kit y ui.json existentes')
  .option('--dry-run', 'Previsualizar sin escribir archivos')
  .option('--json', 'Salida en JSON')
  .action(async (projectPath, options) => {
    const code = await uiInit(projectPath ?? '.', options);
    if (typeof code === 'number') process.exitCode = code;
  });

uiCmd
  .command('update')
  .description('Compara copias instaladas vs kit actual y aplica cambios (--dry-run para solo listar)')
  .argument('[path]', 'Ruta del proyecto', '.')
  .option('--dry-run', 'Previsualizar cambios sin escribir archivos')
  .option('--json', 'Salida en JSON')
  .action(async (projectPath, options) => {
    const code = await uiUpdate(projectPath ?? '.', options);
    if (typeof code === 'number') process.exitCode = code;
  });

const uiCheck = lazy('./commands/ui.js', 'uiCheck');
const uiInit = lazy('./commands/ui.js', 'uiInit');
const uiUpdate = lazy('./commands/ui.js', 'uiUpdate');


program
  .command('pptx')
  .argument('[path]', 'Project path to generate presentation from', '.')
  .option('-m, --mode <type>', 'Mode: manual, demo, onboarding', 'manual')
  .option('-t, --theme <name>', 'Brand theme: g360, cipsa (auto-detected from skill.json)', null)
  .option('-o, --out <file>', 'Output file path (default: {app-name}-manual.pptx)', null)
  .option('--dry-run', 'Preview outline without generating')
  .option('--screenshots <dir>', 'Custom screenshots directory', 'assets/screenshots')
  .action(pptx);

program
  .command('slides')
  .argument('<deck.md>', 'Ruta al archivo .deck.md')
  .option('-o, --out <ruta>', 'Ruta del HTML de salida (default: <dir>/<base>.slides.html)', null)
  .option('--title <texto>', 'Titulo del documento (sobreescribe frontmatter)', null)
  .option('--theme <nombre>', 'Tema: g360 | nombre de g360-skills.json | cipsa', null)
  .option('--no-brand', 'Sin firma/logo ni paleta de marca (solo tokens base)')
  .option('--no-inline-images', 'Imagenes por ruta relativa en vez de base64')
  .option('--json', 'Resumen JSON en stdout ({out, slides, warnings})')
  .option('--strict', 'Cualquier warning => exit 1')
  .option('--dry-run', 'Parsea y reporta sin escribir')
  .action(async (deck, options) => {
    const code = await slides(deck, {
      out: options.out,
      title: options.title,
      theme: options.theme,
      noBrand: !!options.noBrand,
      noInlineImages: !!options.noInlineImages,
      json: !!options.json,
      strict: !!options.strict,
      dryRun: !!options.dryRun,
    });
    if (typeof code === 'number') process.exitCode = code;
    else if (code && typeof code.exitCode === 'number') process.exitCode = code.exitCode;
    else if (code && typeof code.code === 'number') process.exitCode = code.code;
    if (options.json) {
      // E3: stdout solo JSON (errores tambien van como JSON, nunca texto humano)
      console.log(JSON.stringify(code && code.json ? code.json : { code: code && typeof code.code === 'number' ? code.code : 1, error: String(code && code.out ? code.out : '') }));
    } else if (options.out === '-' && code.out) {
      console.log(code.out);
    } else if (code && typeof code.code === 'number' && code.code !== 0 && code.out && !options.json && options.out !== '-') {
      // errores de uso/forma: el hint va a stderr para que se vea (p.ej. outlook dialecto B)
      console.error(code.out);
    }
  });

program
  .command('report')
  .argument('<input>', 'Archivo CSV/JSON tabular')
  .option('-o, --out <ruta|->', 'Ruta de salida HTML (default: <dir input>/<base>.report.html); "-" = stdout', null)
  .option('--title <texto>', 'Titulo del reporte (default: base sin extension)', null)
  .option('--kpi <col>', 'Columna KPI numerica (repetible; reemplaza seleccion default)', (val, prev) => [...(prev || []), val], [])
  .option('--sort <col[:asc|desc]>', 'Columna y direccion de orden (default asc)', null)
  .option('--page-size <N>', 'Filas por pagina (5..200, default 25)', '25')
  .option('--delimiter <,|;|tab>', 'Delimitador CSV (default: deteccion automatica)', null)
  .option('--encoding <utf8|latin1>', 'Codificacion de entrada (default: utf8)', 'utf8')
  .option('--strict', 'Cualquier aviso => exit 1', false)
  .option('--json', 'Resumen JSON en stdout', false)
  .option('--dry-run', 'Parsear y reportar sin escribir', false)
  .action(async (input, options) => {
    const res = await report(input, {
      out: options.out,
      title: options.title,
      kpi: options.kpi,
      sort: options.sort,
      pageSize: options.pageSize,
      delimiter: options.delimiter,
      encoding: options.encoding,
      strict: !!options.strict,
      json: !!options.json,
      dryRun: !!options.dryRun,
    });
    if (typeof res.code === 'number') process.exitCode = res.code;
    // E7: stdout solo si todo ok; los errores ya fueron a stderr (fail()).
    if (res.code === 0) {
      if (options.json) {
        console.log(JSON.stringify(res.json || {}));
      } else if (res.out) {
        console.log(res.out);
      }
    }
  });

program
  .command('capture')
  .description('Loop visual: lanza la app Flet y guarda un screenshot para revision del agente')
  .option('-p, --project <path>', 'Project path', '.')
  .option('-e, --entry <file>', 'Flet entrypoint (default: main.py o src/main.py)')
  .option('-o, --out <file>', 'Output PNG path (default: assets/screenshots/capture-<ts>.png)')
  .option('-w, --wait <seconds>', 'Seconds to wait after render', '3')
  .option('-t, --timeout <seconds>', 'Hard timeout', '45')
  .option('--python <exe>', 'Python interpreter (default: PYTHON env o python/python3)')
  .action(capture);

program
  .command('plan-ui')
  .description('Wireframe en texto a partir de un layout del catalogo (antes de generar codigo)')
  .argument('<layout>', 'Layout: dashboard-kpi, master-detail, wizard, sidebar-panels, lista-filtros-export')
  .option('-p, --project <path>', 'Project path', '.')
  .option('-a, --app <name>', 'App/screen name', 'App G360')
  .option('-s, --sections <list>', 'Comma-separated sections of this screen')
  .option('-o, --out <file>', 'Save plan to file (e.g. UI-PLAN.md)')
  .option('--print', 'Print plan to stdout')
  .action(planUi);

program
  .command('init')
  .description('Crear un nuevo proyecto G360')
  .argument('<name>', 'Nombre del proyecto')
  .option('-t, --template <template>', 'Template a utilizar')
  .option('-s, --skill <skill>', 'Skill del proyecto', 'corporativo-movil')
  .option('-d, --dir <directorio>', 'Directorio destino', '.')
  .option('-f, --force', 'Forzar sobrescritura')
  .option('-p, --portable', 'Crear versión portable')
  .option('--dry-run', 'Preview without creating files')
  .option('--no-portable', 'Disable portable version')
  .option('-b, --brand', 'Aplicar marca G360')
  .option('--verbose', 'Show detailed output (skill colors)')
  .option('--use-model-resolver', 'Use model resolver for skill selection', false)
  .action(init);
program
  .command('setup')
  .description('Instala la configuración global del sistema multiagente G360')
  .option('--platform <platform>', 'Platform: opencode, kilo, cline, all (default: all)', 'all')
  .option('--reset', 'Reinstala archivos del harness (merge seguro por defecto; backup previo; ver --force-config)')
  .option('--dry-run', 'Preview without writing')
  .option('--keep-config', 'Merge seguro: conserva la config de máquina (model, provider, prompts custom, permisos extras). Default sin flags.')
  .option('--force-config', 'Overwrite total: escribe DEFAULT_OPENCODE_CONFIG / DEFAULT_KILO_CONFIG completos')
  .option('--model <model>', 'Default model: free, paid (default: free)')
  .option('--home <dir>', 'Directorio base inyectable (default: HOME/USERPROFILE en modo interactivo)')
  .action(setup);

program
  .command('agents-sync')
  .description('Sincroniza assets del harness de agentes/prompts/docs (manifest v2 plan-based)')
  .option('--check-repo', 'Verificar assets del harness en el repo (read-only)')
  .option('--check-home', 'Verificar manifest v2 del home (read-only)')
  .option('--apply-home', 'Aplicar plan de instalación en home (escribe docs + manifest v2)')
  .option('--dry-run', 'Preview without writing')
  .option('--home <dir>', 'Directorio base inyectable (requerido con --json / CI=1 sin --home)')
  .option('--json', 'Salida JSON pura en stdout (schema agents-sync-report v1)')
  .action(async (options) => {
    const code = await agentsSync(options);
    if (typeof code === 'number') process.exitCode = code;
  });

program
  .command('registry')
  .description('Muestra el catalogo de repositorios, consumers y cross-API del ecosistema')
  .option('--schema <repo>', 'Show schema info for a repo')
  .option('--external', 'List external consumers registered in catalog')
  .option('--all', 'Show all external consumers (requires --external)')
  .option('--cross <apis...>', 'Show which consumers use given APIs')
  .action(registry);
program
  .command('guardian')
  .description('Ejecuta el write-gate del agente guardian (auditor de contexto)')
  .option('--mode <modo>', 'Modo de gate: informativo (default) o bloqueante', 'informativo')
  .option('--json', 'Output result as JSON')
  .option('--context', 'Incluir context_manifest en la salida')
  .option('--aprobado-por <nombre>', 'Quien aprobo la aplicacion (requerido)')
  .option('--aplicado', 'Marca la regla como aplicada')
  .option('--artefacto-destino <ruta>', 'Ruta del artefacto destino')
  .option('--destino-raiz <ruta>', 'Raiz para validar contencion del artefacto')
  .option('--aprobado-en <iso>', 'Timestamp ISO de aprobacion (inyectable)')
  .option('--generado-en <iso>', 'Timestamp de generacion (inyectable)')
  .action(async (options) => {
    const code = await guardian(options);
    process.exitCode = code;
  });

program
  .command('memory')
  .description('Gestiona el vault de memoria compartida (notas, INDEX, export/import)')
  .argument('<subcommand>', 'Subcomando: init | new | validate | export | import | sync')
  .argument('[titulo]', 'Título de la nota (para `new`)')
  .argument('[vault]', 'Ruta del vault (default: G360_MEMORIA_VAULT o <cwd>/.memoria)')
  .option('--tipo <tipo>', 'Tipo de nota: bug, decision, postmortem, seguridad, nota (default: nota)', 'nota')
  .option('--estado <estado>', 'Estado: abierto, resuelto, riesgo-identificado, desplegado-pendiente-de-push, pendiente-de-push (default: abierto)', 'abierto')
  .option('--resumen <texto>', 'Resumen de la nota (para `new`)', '')
  .option('--autor <nombre>', 'Autor de la nota (default: agente)', 'agente')
  .option('--archivo <ruta>', 'Archivo JSON de origen/destino (para `import`/`export`)')
  .option('--out <ruta>', 'Archivo de salida para `export` (default: memoria-export.json)')
  .option('--dry-run', 'Previsualizar sin escribir archivos')
  .option('--force', 'Sobrescribir / importar aunque exista id duplicado')
  .action(async (subcommand, titulo, vault, options) => { if (subcommand !== 'new' && titulo && !vault) { vault = titulo; titulo = undefined; } const r = await memory({ subcommand, titulo, vault, ...(options||{}) }); process.exitCode = r && r.status === 'error' ? 1 : 0; });

const contractsCmd = program.command('contracts').description('Contratos de datos G360: descubrir, validar, chequear y crear el scaffold de un contrato (JSON Schema / AJV, read-only)');

contractsCmd
  .command('check [path]')
  .description('Valida contratos de contracts/ del proyecto (gate de validacion)')
  .option('--strict', 'Falla tambien con hallazgos importantes')
  .option('--json', 'Salida en JSON puro (sin banners)')
  .option('--ecosystem <root>', 'Validar todos los contratos del ecosistema bajo <root>/projects (o <root>)')
  .action(async (pathArg, options) => {
    const m = await import('./commands/contracts.js');
    const code = await m.check(pathArg ?? '.', options);
    if (typeof code === 'number') process.exitCode = code;
  });

contractsCmd
  .command('list [path]')
  .description('Lista contratos descubiertos en contracts/')
  .option('--json', 'Salida en JSON puro (sin banners)')
  .action(async (pathArg, options) => {
    const m = await import('./commands/contracts.js');
    const code = await m.list(pathArg ?? '.', options);
    if (typeof code === 'number') process.exitCode = code;
  });

contractsCmd
  .command('validate <archivo> [path]')
  .description('Valida un dato JSON contra un contrato')
  .option('--contract <id>', 'Identificador del contrato')
  .option('--json', 'Salida en JSON puro (sin banners)')
  .action(async (archivo, pathArg, options) => {
    const m = await import('./commands/contracts.js');
    const code = await m.validate(archivo, pathArg, options);
    if (typeof code === 'number') process.exitCode = code;
  });

contractsCmd
  .command('init <id> [path]')
  .description('Scaffolea contracts/<id>.json')
  .option('--force', 'Sobrescribir si ya existe')
  .option('--dry-run', 'Previsualizar sin escribir')
  .action(async (id, pathArg, options) => {
    const m = await import('./commands/contracts.js');
    const code = await m.init(id, pathArg ?? '.', options);
    if (typeof code === 'number') process.exitCode = code;
  });

contractsCmd
  .command('index [path]')
  .description('Genera contracts/usage-index.json para los consumidores declarados (Q-026a)')
  .option('--ecosystem <root>', 'Indexar todos los consumidores bajo <root>/projects (o <root>)')
  .option('--dry-run', 'Previsualizar sin escribir')
  .option('--force', 'Sobrescribir usage-index.json existente')
  .option('--json', 'Salida en JSON puro (sin banners)')
  .action(async (pathArg, options) => {
    const m = await import('./commands/contracts.js');
    const code = await m.index(pathArg ?? '.', options);
    if (typeof code === 'number') process.exitCode = code;
  });

program
  .command('mcp')
  .description('Servidor MCP read-only por stdio (JSON-RPC 2.0 / NDJSON) para agentes')
  .action(async () => {
    await mcp();
  });

// Grupo `g360 workspace` (lazy: el módulo se importa solo al invocar init/sync;
// `g360 --help` no lo importa — ADV-012).
const workspaceCmd = program
  .command('workspace')
  .description('Inicializa y sincroniza la estructura de un workspace G360 (init | sync)');

workspaceCmd
  .command('init')
  .description('Crea/actualiza la estructura de un workspace G360 con markers (idempotente)')
  .option('--dir <ruta>', 'Directorio destino', '.')
  .option('--name <nombre>', 'Nombre del workspace', 'workspace')
  .option('--force', 'Refrescar solo archivos que ya tienen el marker workspace')
  .option('--dry-run', 'Previsualizar sin escribir archivos')
  .action(async (options) => {
    const { initAction } = await import('./commands/workspace.js');
    const code = await initAction(options.dir, options);
    if (typeof code === 'number') process.exitCode = code;
  });

workspaceCmd
  .command('sync')
  .description('Actualiza solo la allowlist exacta dentro de markers (preserva COLA.md y workspace.json)')
  .option('--dir <ruta>', 'Directorio destino', '.')
  .option('--dry-run', 'Previsualizar sin escribir archivos')
  .action(async (options) => {
    const { syncAction } = await import('./commands/workspace.js');
    const code = await syncAction(options.dir, options);
    if (typeof code === 'number') process.exitCode = code;
  });

workspaceCmd
  .command('bootstrap [dir]')
  .description('Clona los repositorios de workspace.catalog.json bajo <dir>/projects/<name> (Q-028b)')
  .option('--dir <ruta>', 'Directorio destino (alternativa a [dir])', '.')
  .option('--dry-run', 'Previsualizar sin clonar ni escribir')
  .option('--yes', 'Saltar confirmación y proceder a clonar')
  .action(async (dirArg, options) => {
    const { bootstrapAction } = await import('./commands/workspace.js');
    const code = await bootstrapAction({ ...options, dir: dirArg ?? options.dir });
    if (typeof code === 'number') process.exitCode = code;
  });

// Grupo `g360 task` (Q-028c-1 / Q-028c-2a / Q-028c-2b, lazy): start/status/
// finish. finish --remote ejecuta publicación remota (rama + PR hacia main +
// verify-remote + COLA hecha). El módulo se importa recién al invocar una
// acción (`g360 --help` no lo carga).
const taskCmd = program
  .command('task')
  .description('Inicia, consulta y cierra tareas G360 sobre un workspace (start | status | finish; finish --remote publica en GitHub)');

taskCmd
  .command('start <repo> <task-id>')
  .description('Crea worktree+rama en projects/.trees/<repo>/<rama>, registra metadatos y marca COLA en curso')
  .option('--branch <rama>', 'Rama a crear (default: feat/<task-id-normalizado>-task)')
  .option('--dir <ruta>', 'Raíz del workspace', '.')
  .option('--dry-run', 'Previsualizar sin crear worktree, rama, metadatos ni tocar COLA')
  .action(async (repo, taskId, options) => {
    const { startAction } = await import('./commands/task.js');
    const code = await startAction(repo, taskId, options);
    if (typeof code === 'number') process.exitCode = code;
  });

taskCmd
  .command('status')
  .description('Muestra worktrees registrados, metadatos y estado COLA (read-only)')
  .option('--dir <ruta>', 'Raíz del workspace', '.')
  .action(async (options) => {
    const { statusAction } = await import('./commands/task.js');
    const code = await statusAction(options);
    if (typeof code === 'number') process.exitCode = code;
  });

taskCmd
  .command('finish <task-id>')
  .description('Cierra una tarea: verifica, commitea en la rama del worktree y pasa COLA a "en revision". --remote publica la rama (NUNCA main/master) + PR hacia main + verify-remote + COLA "hecha" (sin borrar worktree, rama ni metadatos con PR abierto)')
  .option('--local', 'Ejecuta finish solo local (default)')
  .option('--remote', 'Finish remoto (Q-028c-2b): publica la rama de la tarea (NUNCA main/master) + PR hacia main + verify-remote + COLA "hecha" (sin borrar worktree, rama ni metadatos con PR abierto). Sin --yes (o con --dry-run) imprime el PLAN remoto (0 gh, 0 escrituras). Con --yes: finish local y, si sale OK, publicación remota. Rechaza --merge/--ff-main/--allow-main y --remote --local (exit 2).')
  .option('--reason <texto>', 'Motivo opcional (solo se graba en el audit JSONL; no habilita omitir verificación)')
  .option('--dry-run', 'Ejecuta la verificación y muestra el plan sin commitear ni escribir COLA')
  .option('--yes', 'Aprobación humana explícita para aplicar el finish (local + remoto)')
  .option('--verify <cmd>', 'Comando de verificación (default: sección Verificación de AGENTS.md)')
  .option('--verify-timeout <ms>', 'Timeout de la verificación en milisegundos (default: 600000)')
  .option('--merge [metodo]', 'Rechazado (exit 2 "requiere fila propia"): merge server-side (merge|squash|rebase) solo en push-api')
  .option('--ff-main', 'Rechazado (exit 2 "requiere fila propia"): avanza main remoto solo en push-api')
  .option('--allow-main', 'Rechazado (exit 2 "requiere fila propia"): publicar main directamente solo en push-api')
  .option('--dir <ruta>', 'Raíz del workspace', '.')
  .option('--json', 'stdout solo JSON (errores/avisos a stderr)')
  .action(async (taskId, options) => {
    const { finishAction } = await import('./commands/task.js');
    const code = await finishAction(taskId, options);
    if (typeof code === 'number') process.exitCode = code;
  });

program
  .command('push-api')
  .description('Publica commits de una rama local (excepto main, salvo --allow-main) vía GitHub REST API cuando git push está bloqueado. Publicar main requiere --allow-main.')
  .option('-d, --dir <ruta>', 'Repo git local', '.')
  .option('--repo <owner/name>', 'Slug remoto (default: parsear remote origin)')
  .option('--branch <rama>', 'Rama local a publicar (default: rama actual)')
  .option('--base <rama>', 'Rama base a comparar (default: main)', 'main')
  .option('--apply', 'Ejecuta la publicación; sin este flag es dry-run')
  .option('--pr', 'Crear PR tras publicar (default)', true)
  .option('--no-pr', 'No crear PR')
  .option('--pr-title <texto>', 'Título del PR (default: asunto del último commit)')
  .option('--pr-body <texto>', 'Cuerpo del PR (default: resumen determinista de commits del rango)')
  .option('--ff', 'Permitir fast-forward de una rama remota existente')
  .option('--ff-main', 'Avanza main remoto por fast-forward al head publicado (requiere --base main; omite PR)')
  .option('--allow-main', 'Permite publicar explícitamente la rama local main')
  .option('--verify <comando>', 'Comando de verificación del repo; debe pasar antes de publicar')
  .option('--no-verify', 'Omitir verificación (requiere --reason; se advierte)')
  .option('--reason <texto>', 'Motivo obligatorio cuando se usa --no-verify')
  .option('--merge [metodo]', 'Mergea el PR server-side (merge|squash|rebase; default merge; opt-in; sin force ni gh pr merge)')
  .option('--audit-file <ruta>', 'Ruta del audit JSONL; default ~/.g360/logs/push-api-audit.jsonl')
  .option('--json', 'Salida JSON (plan o resultado)')
  .action(async (options) => {
    const code = await pushApi(options);
    process.exitCode = code;
  });

program
  .command('sync-check')
  .description('Auditoría read-only de drift local↔remoto por API (GitHub). Exit 0 ok / 1 drift / 2 error.')
  .option('-d, --dir <ruta>', 'Repo/raíz ecosistema/carpeta projects', '.')
  .option('--ecosystem', 'Auditar todos los repos bajo <dir>/projects (o <dir> si basename es projects)', false)
  .option('--json', 'Salida JSON pura en stdout', false)
  .action(async (options) => {
    const code = await syncCheck(options);
    if (typeof code === 'number') process.exitCode = code;
  });

const appdataCmd = program.command('appdata').description('Auditoría read-only de datos de appdata de apps G360');

appdataCmd
  .command('audit')
  .description('Audita datos de appdata de apps G360 (config/state/cache/logs/tmp/data + global-tooling). Read-only absoluto.')
  .option('--root <ruta>', 'Directorio raíz sandbox para pruebas (no toca rutas reales)')
  .option('--json', 'Salida JSON pura en stdout', false)
  .action(async (options) => {
    const m = await import('./commands/appdata.js');
    const { doc, codigoSalida } = m.auditarAppdata({ root: options.root || null, json: options.json });
    if (options.json) {
      // stdout solo JSON, incluso en errores manejados
      console.log(JSON.stringify(doc));
    } else {
      m.imprimirHumano(doc);
    }
    process.exitCode = codigoSalida;
  });

program
  .command('uninstall <app>')
  .description('Desinstala una app G360 con manifiesto y cuarentena (tipo Revo). Read-only en dry-run; --apply mueve a cuarentena.')
  .option('--apply', 'Efectuar el movimiento a cuarentena (sin este flag es dry-run)', false)
  .option('--json', 'Salida JSON pura en stdout (un solo documento)', false)
  .option('--root <ruta>', 'Directorio raíz sandbox para pruebas (no toca rutas reales %APPDATA%/%LOCALAPPDATA%)', null)
  .option('--config <keep|remove>', 'Autorizar eliminación de config: keep (default) o remove', 'keep')
  .action(async (app, options) => {
    const { uninstallAction, imprimirJson, imprimirHumano } = await import('./commands/uninstall.js');
    const { resultado, codigoSalida, error } = await uninstallAction(app, {
      apply: options.apply === true,
      json: options.json === true,
      root: options.root || null,
      config: options.config || 'keep',
    });
    if (options.json) {
      // stdout solo JSON, incluso en errores manejados
      if (resultado) {
        imprimirJson(resultado, options.root || null);
      } else if (error) {
        console.log(JSON.stringify({
          schemaVersion: 1,
          comando: 'uninstall',
          modo: options.apply ? 'apply' : 'dry-run',
          app,
          root: options.root || null,
          estado: 'error',
          acciones: [],
          manifiesto: { origen: null, destino: null, resultado: null },
          cuarentena: { base: null, destino: null, reservada: false, reservadoEn: null, ttlDias: 30, autoBorrado: false },
          resumen: { planificados: 0, movidos: 0, conservados: 0, ausentes: 0, errores: 0 },
          hallazgos: [],
          errores: [{ codigo: error.codigo, mensaje: error.mensaje, ruta: error.ruta || null, rol: null }],
          error: { codigo: error.codigo, mensaje: error.mensaje, ruta: error.ruta || null },
        }));
      }
    } else {
      if (resultado) {
        imprimirHumano(resultado, options.root || null);
      } else if (error) {
        console.error(chalk.red(`❌ ${error.codigo}: ${error.mensaje}`));
        if (error.ruta) console.error(chalk.gray(`  Ruta: ${error.ruta}`));
      }
    }
    process.exitCode = codigoSalida;
  });

program.parse();
