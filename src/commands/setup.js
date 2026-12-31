/**
 * Comando: g360 setup
 *
 * Instala la configuración global del sistema multiagente G360:
 * - OpenCode: <baseDir>/.config/opencode/ (agentes, skills, permisos)
 * - Kilo: <baseDir>/.config/kilo/kilo.jsonc (compatibilidad V1)
 * - Cline: <baseDir>/.agents/goldfish.ps1 (emulado)
 * - Docs canónicas: <baseDir>/.agents/ (HANDOFF.md, MULTIAGENTE.md, etc.)
 *
 * Toda escritura sobre HOME recibe `baseDir` inyectable (vía opción --home).
 * Sin lecturas directas de process.env.HOME / USERPROFILE para rutas de destino.
 *
 * Opciones:
 *   --platform opencode|kilo|cline|all  (default: all)
 *   --reset              Reinstala si ya existe config (skip si no)
 *   --dry-run            Preview sin escribir
 *   --keep-config        Merge seguro: conserva la config de máquina
 *                        (model, small_model, provider, prompts custom,
 *                        permisos extras, etc.) y solo actualiza las claves
 *                        gestionadas por el harness. Default sin flags.
 *   --force-config       Overwrite total: escribe DEFAULT_OPENCODE_CONFIG /
 *                        DEFAULT_KILO_CONFIG completos (comportamiento de hoy)
 *   --model <id>         Modelo default (free/paid)
 *   --home <dir>         Directorio base inyectable (default: HOME/USERPROFILE)
 *
 * Combinación de flags:
 *   Sin flags          -> merge (modo seguro)
 *   --keep-config      -> merge (explícito, mismo que default)
 *   --force-config     -> overwrite total
 *   --keep-config + --force-config -> error claro (no se aceptan ambos)
 *
 * Claves gestionadas (solo se tocan cuando hay config previa y no --force-config):
 *   opencode.json: solo `agents`. Cada agente del harness se actualiza con
 *   description/mode/steps/permissions del DEFAULT; `model` y `prompt` del
 *   existing ganan si existen y no están vacíos; campos extra de existing se
 *   preservan. Agentes no gestionados se dejan intactos.
 *   kilo.jsonc: solo `agent['g360-*']`. Mismo criterio de merge.
 *   Todo lo demás (model, small_model, provider, apiKeys, instructions, mcp,
 *   sandbox, etc.) se conserva tal cual.
 */

import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { applyHome } from '../lib/agent-sync.js';
import { resolveModelForTui } from '../lib/model-resolver.js';
import { loadPromptBody } from '../lib/prompt-catalog.js';
import { writeFileAtomic } from '../lib/harness-write.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Ruta robusta a assets: funciona tanto en dev como en global install
// En dev: __dirname = src/commands/, assets = src/assets/harness/
// En global: __dirname = node_modules/g360-cli/src/commands/, assets = node_modules/g360-cli/src/assets/harness/
const ASSETS_DIR = path.resolve(__dirname, '../assets/harness');

// Home del usuario en formato POSIX (solo para los valores por defecto de
// instructions dentro de DEFAULT_*_CONFIG; las rutas de destino usan baseDir).
function buildHomePosix(baseDir) {
  return baseDir.replace(/\\/g, '/');
}

/**
 * Configuración default para Kilo (shape V1).
 * Sincronizada con el canon instalado (~/.config/kilo/kilo.jsonc):
 * modelos con prefijo `kilo/`, prompts que referencian el esquema de
 * HANDOFF.md, y permisos sin comandos destructivos.
 *
 * Las instrucciones usan `${HOME_POSIX}/.agents/...` donde HOME_POSIX se
 * inyecta vía buildDefaultConfigs(baseDir).
 */
function buildDefaultKiloConfig(homePosix) {
  return {
    $schema: 'https://app.kilo.ai/config.json',
    instructions: [
      `${homePosix}/.agents/AGENTS.md`,
      `${homePosix}/.agents/HANDOFF.md`,
      `${homePosix}/.agents/MIGRACIONES.md`,
      `${homePosix}/.agents/GLOSARIO.md`,
    ],
    agent: {
      'g360-orchestrator': {
        description:
          'Orquestador G360: clasifica nivel A/B/C, delega a subagentes, consolida el reporte. No escribe código.',
        mode: 'primary',
        model: resolveModelForTui('orchestrator', 'kilo') || 'kilo/kilo-auto/free',
        prompt: loadPromptBody('orchestrator'),
        maxSteps: 40,
        permission: {
          edit: 'deny',
          webfetch: 'deny',
          websearch: 'deny',
          bash: {
            '*': 'deny',
            'git status': 'allow',
            'git status *': 'allow',
            'git diff': 'allow',
            'git diff *': 'allow',
            'git log': 'allow',
            'git log *': 'allow',
            'git show': 'allow',
            'git show *': 'allow',
            'g360 audit *': 'allow',
          },
        },
      },
      'g360-architect': {
        description:
          'Arquitecto implementador. Único agente que escribe código. No publica, no despliega, no migra datos.',
        mode: 'subagent',
        model: resolveModelForTui('architect', 'kilo') || 'kilo/nvidia/nemotron-3.5-lightning:free',
        prompt: loadPromptBody('architect'),
        maxSteps: 40,
        permission: {
          webfetch: 'deny',
          websearch: 'deny',
          bash: {
            '*': 'allow',
            'git push*': 'deny',
            'git push --force*': 'deny',
            'git reset --hard*': 'deny',
            'npm publish*': 'deny',
            'docker *': 'deny',
            'rm -rf *': 'deny',
            'Remove-Item *': 'deny',
          },
        },
      },
      'g360-reviewer': {
        description:
          'Revisor crítico independiente (Goldfish). Ve solo la spec y el diff, nunca el historial. Solo lectura.',
        mode: 'subagent',
        model: resolveModelForTui('reviewer', 'kilo') || 'kilo/opencode-go/beam-free:free',
        prompt: loadPromptBody('reviewer'),
        maxSteps: 15,
        permission: {
          edit: 'deny',
          webfetch: 'deny',
          websearch: 'deny',
          bash: {
            '*': 'deny',
            'git diff': 'allow',
            'git diff *': 'allow',
            'git log': 'allow',
            'git log *': 'allow',
            'git show': 'allow',
            'git show *': 'allow',
            'git status': 'allow',
            'git status *': 'allow',
            'npx vitest *': 'allow',
            'node scripts/validate-assets.js *': 'allow',
          },
        },
      },
      'g360-security-auditor': {
        description:
          'Auditor de seguridad y compatibilidad cross-stack (credenciales, CVEs, romper contratos entre repos G360). Solo lectura.',
        mode: 'subagent',
        model: resolveModelForTui('security-auditor', 'kilo') || 'kilo/kilo-auto/free',
        prompt: loadPromptBody('security-auditor'),
        maxSteps: 12,
        permission: {
          edit: 'deny',
          webfetch: 'deny',
          websearch: 'deny',
          bash: {
            '*': 'deny',
            'git diff': 'allow',
            'git diff *': 'allow',
            'git log': 'allow',
            'git log *': 'allow',
            'git show': 'allow',
            'git show *': 'allow',
            'git status': 'allow',
            'git status *': 'allow',
            'npm audit *': 'allow',
            'npm ls *': 'allow',
          },
        },
      },
      'g360-data-specialist': {
        description:
          'Especialista en datos y migraciones: esquemas, procesadores ERP, contratos Excel/CSV/JSON, migración incremental.',
        mode: 'subagent',
        model: resolveModelForTui('data-specialist', 'kilo') || 'kilo/kilo-auto/free',
        prompt: loadPromptBody('data-specialist'),
        maxSteps: 15,
        permission: {
          edit: 'deny',
          webfetch: 'deny',
          websearch: 'deny',
          bash: {
            '*': 'deny',
            'git diff': 'allow',
            'git diff *': 'allow',
            'git log': 'allow',
            'git log *': 'allow',
            'git show': 'allow',
            'git show *': 'allow',
            'git status': 'allow',
            'git status *': 'allow',
          },
        },
      },
      'g360-qa-specialist': {
        description:
          'QA y regresión: corre la suite del repo, valida equivalencia y visual (si aplica). No modifica código ni tests.',
        mode: 'subagent',
        model: resolveModelForTui('qa-specialist', 'kilo') || 'kilo/kilo-auto/free',
        prompt: loadPromptBody('qa-specialist'),
        maxSteps: 25,
        permission: {
          edit: 'deny',
          webfetch: 'deny',
          websearch: 'deny',
          bash: {
            '*': 'deny',
            'npm test *': 'allow',
            'npm run test': 'allow',
            'npm run test:property': 'allow',
            'npm run test:coverage': 'allow',
            'npx vitest *': 'allow',
            'node scripts/validate-assets.js': 'allow',
            'node scripts/validate-assets.js *': 'allow',
            'node src/cli.js *': 'allow',
            'pytest *': 'allow',
            'uv run pytest *': 'allow',
            'go test *': 'allow',
            'cargo test *': 'allow',
            'g360 audit *': 'allow',
            'git diff': 'allow',
            'git diff *': 'allow',
            'git status': 'allow',
            'git status *': 'allow',
          },
        },
      },
      'g360-proposer': {
        description:
          'Proposer — produce la especificación técnica. No implementa código. Read-only.',
        mode: 'subagent',
        model: resolveModelForTui('proposer', 'kilo') || 'kilo/nvidia/stepfun-ai/step-5-preview:free',
        prompt: loadPromptBody('proposer'),
        maxSteps: 40,
        permission: {
          edit: 'deny',
          webfetch: 'deny',
          websearch: 'deny',
          bash: {
            '*': 'deny',
          },
          task: {
            '*': 'deny',
          },
        },
      },
      'g360-evaluator': {
        description:
          'Evaluator — consolida reportes del nivel y emite veredicto + recomendación. No implementa. Read-only.',
        mode: 'subagent',
        model: resolveModelForTui('evaluator', 'kilo') || 'kilo/opencode/qwen3.8-flash:free',
        prompt: loadPromptBody('evaluator'),
        maxSteps: 40,
        permission: {
          edit: 'deny',
          webfetch: 'deny',
          websearch: 'deny',
          bash: {
            '*': 'deny',
            'git diff': 'allow',
            'git diff *': 'allow',
            'git log': 'allow',
            'git log *': 'allow',
            'git show': 'allow',
            'git show *': 'allow',
            'git status': 'allow',
            'git status *': 'allow',
            'npx vitest *': 'allow',
          },
          task: {
            '*': 'deny',
          },
        },
      },
      'g360-adversary': {
        description:
          'Adversary — ataca suposiciones de specs/plans ANTES de implementar. Read-only.',
        mode: 'subagent',
        model: resolveModelForTui('adversary', 'kilo') || 'kilo/nvidia/minimaxai/minimax-m3.1-flash:free',
        prompt: loadPromptBody('adversary'),
        maxSteps: 12,
        permission: {
          edit: 'deny',
          webfetch: 'deny',
          websearch: 'deny',
          bash: {
            '*': 'deny',
          },
          task: {
            '*': 'deny',
          },
        },
      },
      'g360-guardian': {
        description:
          'Guardian - contralor de encargo y evidencia (pre-vuelo/cierre). Read-only. No decide ni reemplaza gates.',
        mode: 'subagent',
        model: resolveModelForTui('guardian', 'kilo') || 'kilo/kilo-auto/free',
        prompt: loadPromptBody('guardian'),
        maxSteps: 10,
        permission: {
          edit: 'deny',
          webfetch: 'deny',
          websearch: 'deny',
          bash: {
            '*': 'deny',
            'git diff': 'allow',
            'git diff *': 'allow',
            'git log': 'allow',
            'git log *': 'allow',
            'git show': 'allow',
            'git show *': 'allow',
            'git status': 'allow',
            'git status *': 'allow',
          },
          task: {
            '*': 'deny',
          },
        },
      },
    },
  };
}

/**
 * Configuración default del sistema multiagente (shape OpenCode V2)
 */
function buildDefaultOpenCodeConfig(homePosix, username) {
  return {
    $schema: 'https://opencode.ai/config.json',
    username: username || 'user',
    instructions: [`${homePosix}/.agents/AGENTS.md`],
    model: 'nvidia/z-ai/glm-5.3-flash',
    small_model: 'opencode/muse-ember-1.1-free',
    shell: 'pwsh',
    logLevel: 'WARN',
    share: 'disabled',
    autoupdate: true,
    snapshot: false,
    subagent_depth: 1,
    agents: {
      orchestrator: {
        description:
          'Orquestador principal del sistema multiagente G360. Coordina el flujo de trabajo, decide qué subagentes invocar según la complejidad de la tarea, y presenta al usuario el plan antes de cambios estructurales.',
        mode: 'primary',
        model: resolveModelForTui('orchestrator', 'opencode') || 'opencode-go/glm-5.3-flash#high',
        steps: 40,
        permissions: [
          { action: 'subagent', resource: '*', effect: 'deny' },
          { action: 'subagent', resource: 'architect', effect: 'allow' },
          { action: 'subagent', resource: 'explore', effect: 'allow' },
          { action: 'subagent', resource: 'reviewer', effect: 'allow' },
          { action: 'subagent', resource: 'security-auditor', effect: 'allow' },
          { action: 'subagent', resource: 'data-specialist', effect: 'allow' },
          { action: 'subagent', resource: 'qa-specialist', effect: 'allow' },
          { action: 'subagent', resource: 'proposer', effect: 'allow' },
          { action: 'subagent', resource: 'evaluator', effect: 'allow' },
          { action: 'subagent', resource: 'adversary', effect: 'allow' },
          { action: 'subagent', resource: 'guardian', effect: 'allow' },
          { action: 'shell', resource: 'npm publish *', effect: 'deny' },
          { action: 'shell', resource: 'git push *', effect: 'deny' },
          { action: 'shell', resource: 'docker *', effect: 'deny' },
          { action: 'shell', resource: 'rm -rf *', effect: 'deny' },
          { action: 'edit', resource: '*', effect: 'deny' },
          { action: 'write', resource: '*', effect: 'deny' },
        ],
      },
      architect: {
        description:
          'Arquitecto implementador. Recibe una especificación del orquestador y escribe el código, tests y configuración necesarios. No publica, no despliega, no migra datos.',
        mode: 'subagent',
        model: resolveModelForTui('architect', 'opencode') || 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
        steps: 40,
        permissions: [
          { action: 'edit', resource: '*', effect: 'allow' },
          { action: 'write', resource: '*', effect: 'allow' },
          { action: 'shell', resource: '*', effect: 'allow' },
          { action: 'shell', resource: 'git push*', effect: 'deny' },
          { action: 'shell', resource: 'npm publish*', effect: 'deny' },
          { action: 'shell', resource: 'rm -rf*', effect: 'deny' },
        ],
      },
      reviewer: {
        description:
          'Revisor crítico independiente (Goldfish). Revisa diffs propuestos desde una perspectiva totalmente independiente, sin ver el historial de conversación del agente diseñador. Solo lectura — nunca modifica archivos.',
        mode: 'subagent',
        model: resolveModelForTui('reviewer', 'opencode') || 'opencode-go/glm-5.3#max',
        steps: 15,
        permissions: [
          { action: 'edit', resource: '*', effect: 'deny' },
          { action: 'write', resource: '*', effect: 'deny' },
          { action: 'patch', resource: '*', effect: 'deny' },
          { action: 'shell', resource: '*', effect: 'deny' },
          { action: 'shell', resource: 'git diff*', effect: 'allow' },
          { action: 'shell', resource: 'git log*', effect: 'allow' },
          { action: 'shell', resource: 'git show*', effect: 'allow' },
          { action: 'shell', resource: 'git status*', effect: 'allow' },
          { action: 'shell', resource: 'npx vitest*', effect: 'allow' },
          { action: 'shell', resource: 'node scripts/validate-assets.js*', effect: 'allow' },
          { action: 'read', resource: '*', effect: 'allow' },
          { action: 'glob', resource: '*', effect: 'allow' },
          { action: 'grep', resource: '*', effect: 'allow' },
        ],
      },
      'security-auditor': {
        description:
          'Auditor de seguridad y compatibilidad cross-stack. Revisa cambios en busca de vulnerabilidades, exposición de credenciales, CVEs en dependencias nuevas, y romper compatibilidad entre repositorios del ecosistema G360. Solo lectura.',
        mode: 'subagent',
        model: resolveModelForTui('security-auditor', 'opencode') || 'opencode/deepseek-v4.1-flash-free#low',
        steps: 12,
        permissions: [
          { action: 'edit', resource: '*', effect: 'deny' },
          { action: 'write', resource: '*', effect: 'deny' },
          { action: 'patch', resource: '*', effect: 'deny' },
          { action: 'shell', resource: '*', effect: 'deny' },
          { action: 'shell', resource: 'git diff*', effect: 'allow' },
          { action: 'shell', resource: 'git log*', effect: 'allow' },
          { action: 'shell', resource: 'git show*', effect: 'allow' },
          { action: 'shell', resource: 'git status*', effect: 'allow' },
          { action: 'shell', resource: 'npm audit*', effect: 'allow' },
          { action: 'shell', resource: 'npm ls*', effect: 'allow' },
          { action: 'read', resource: '*', effect: 'allow' },
          { action: 'glob', resource: '*', effect: 'allow' },
          { action: 'grep', resource: '*', effect: 'allow' },
        ],
      },
      'data-specialist': {
        description:
          'Especialista en datos y migraciones. Audita cambios en esquemas de base de datos, procesadores de datos ERP, contratos de intercambio (Excel/CSV/JSON), y estrategias de migración incremental.',
        mode: 'subagent',
        model: resolveModelForTui('data-specialist', 'opencode') || 'opencode/deepseek-v4.1-flash-free#low',
        steps: 15,
        permissions: [
          { action: 'edit', resource: '*', effect: 'deny' },
          { action: 'write', resource: '*', effect: 'deny' },
          { action: 'patch', resource: '*', effect: 'deny' },
          { action: 'shell', resource: 'git*', effect: 'allow' },
          { action: 'shell', resource: 'sqlite3*', effect: 'ask' },
          { action: 'shell', resource: 'uv run*', effect: 'allow' },
          { action: 'shell', resource: 'python*', effect: 'allow' },
          { action: 'read', resource: '*', effect: 'allow' },
          { action: 'glob', resource: '*', effect: 'allow' },
          { action: 'grep', resource: '*', effect: 'allow' },
        ],
      },
      'qa-specialist': {
        description:
          'QA Specialist. Ejecuta suites de pruebas del repositorio, detecta regresiones, propone nuevos tests si el cambio requiere cobertura adicional. Incluye validación visual cuando aplica al stack. No modifica código.',
        mode: 'subagent',
        model: resolveModelForTui('qa-specialist', 'opencode') || 'agnes/agnes-2.5-flash',
        steps: 25,
        permissions: [
          { action: 'edit', resource: '*', effect: 'deny' },
          { action: 'write', resource: '*', effect: 'deny' },
          { action: 'patch', resource: '*', effect: 'deny' },
          { action: 'shell', resource: 'npm test*', effect: 'allow' },
          { action: 'shell', resource: 'npm run test*', effect: 'allow' },
          { action: 'shell', resource: 'npx vitest*', effect: 'allow' },
          { action: 'shell', resource: 'node scripts/validate-assets.js*', effect: 'allow' },
          { action: 'shell', resource: 'node src/cli.js*', effect: 'allow' },
          { action: 'shell', resource: 'uv run pytest*', effect: 'allow' },
          { action: 'shell', resource: 'pytest*', effect: 'allow' },
          { action: 'shell', resource: 'go test*', effect: 'allow' },
          { action: 'shell', resource: 'cargo test*', effect: 'allow' },
          { action: 'shell', resource: 'g360 audit*', effect: 'allow' },
          { action: 'shell', resource: 'git diff*', effect: 'allow' },
          { action: 'shell', resource: 'git status*', effect: 'allow' },
          { action: 'read', resource: '*', effect: 'allow' },
          { action: 'glob', resource: '*', effect: 'allow' },
          { action: 'grep', resource: '*', effect: 'allow' },
        ],
      },
      proposer: {
        description:
          'Proposer — produce la especificación técnica / propuesta. No implementa.',
        mode: 'subagent',
        model: resolveModelForTui('proposer', 'opencode') || 'nvidia/stepfun-ai/step-5-preview#medium',
        steps: 40,
        permissions: [
          { action: 'edit', resource: '*', effect: 'deny' },
          { action: 'write', resource: '*', effect: 'deny' },
          { action: 'patch', resource: '*', effect: 'deny' },
          { action: 'shell', resource: '*', effect: 'deny' },
          { action: 'read', resource: '*', effect: 'allow' },
          { action: 'glob', resource: '*', effect: 'allow' },
          { action: 'grep', resource: '*', effect: 'allow' },
        ],
      },
      evaluator: {
        description:
          'Evaluator — consolida reportes del nivel y emite veredicto + recomendación. No implementa.',
        mode: 'subagent',
        model: resolveModelForTui('evaluator', 'opencode') || 'opencode-go/qwen3.8-flash#xhigh',
        steps: 40,
        permissions: [
          { action: 'edit', resource: '*', effect: 'deny' },
          { action: 'write', resource: '*', effect: 'deny' },
          { action: 'patch', resource: '*', effect: 'deny' },
          { action: 'shell', resource: '*', effect: 'deny' },
          { action: 'shell', resource: 'git diff*', effect: 'allow' },
          { action: 'shell', resource: 'git log*', effect: 'allow' },
          { action: 'shell', resource: 'git show*', effect: 'allow' },
          { action: 'shell', resource: 'git status*', effect: 'allow' },
          { action: 'shell', resource: 'npx vitest*', effect: 'allow' },
          { action: 'read', resource: '*', effect: 'allow' },
          { action: 'glob', resource: '*', effect: 'allow' },
          { action: 'grep', resource: '*', effect: 'allow' },
        ],
      },
      adversary: {
        description:
          'Revisor adversarial — ataca suposiciones de specs/plans ANTES de implementación',
        mode: 'subagent',
        model: resolveModelForTui('adversary', 'opencode') || 'nvidia/minimaxai/minimax-m3.1-flash#none',
        steps: 12,
        permissions: [
          { action: 'edit', resource: '*', effect: 'deny' },
          { action: 'write', resource: '*', effect: 'deny' },
          { action: 'patch', resource: '*', effect: 'deny' },
          { action: 'shell', resource: '*', effect: 'deny' },
          { action: 'read', resource: '*', effect: 'allow' },
          { action: 'glob', resource: '*', effect: 'allow' },
          { action: 'grep', resource: '*', effect: 'allow' },
        ],
      },
      guardian: {
        description:
          'Guardian - contralor de encargo y evidencia. Pre-vuelo (VIA/RECORTAR/DIVIDIR/BLOQUEAR) y cierre (APTO/NO_APTO). Read-only.',
        mode: 'subagent',
        model: resolveModelForTui('guardian', 'opencode') || 'opencode-go/minimax-m3.1-flash#high',
        steps: 10,
        permissions: [
          { action: 'edit', resource: '*', effect: 'deny' },
          { action: 'write', resource: '*', effect: 'deny' },
          { action: 'patch', resource: '*', effect: 'deny' },
          { action: 'shell', resource: '*', effect: 'deny' },
          { action: 'shell', resource: 'git diff*', effect: 'allow' },
          { action: 'shell', resource: 'git log*', effect: 'allow' },
          { action: 'shell', resource: 'git show*', effect: 'allow' },
          { action: 'shell', resource: 'git status*', effect: 'allow' },
          { action: 'read', resource: '*', effect: 'allow' },
          { action: 'glob', resource: '*', effect: 'allow' },
          { action: 'grep', resource: '*', effect: 'allow' },
        ],
      },
    },
    compaction: {
      auto: true,
      keep: { tokens: 8000 },
      buffer: '20%',
    },
    tool_output: {
      max_lines: 400,
      max_bytes: 16384,
    },
    disabled_providers: [
      'anthropic',
      'azure',
      'bedrock',
      'cohere',
      'deepseek',
      'fireworks',
      'google',
      'groq',
      'openai',
      'together',
    ],
  };
}

/**
 * Construye los defaults de configuración inyectando baseDir.
 * @param {string} baseDir - Directorio base (home, inyectable).
 * @param {string} [username] - Nombre de usuario (default: env USERNAME o 'user').
 * @returns {{openCode: object, kilo: object}}
 */
function buildDefaultConfigs(baseDir, username) {
  const homePosix = buildHomePosix(baseDir);
  const user = username || process.env.USERNAME || 'user';
  return {
    openCode: buildDefaultOpenCodeConfig(homePosix, user),
    kilo: buildDefaultKiloConfig(homePosix),
  };
}

/**
 * Elimina comentarios JSONC (de línea y de bloque) sin tocar los que estén
 * dentro de strings (p. ej. URLs "https://..."). Recorre char a char
 * rastreando si está dentro de un string y si el carácter anterior es
 * escape (barra invertida \).
 * @param {string} text
 * @returns {string}
 */
function stripJsoncComments(text) {
  let out = '';
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (escape) {
      out += c;
      escape = false;
      continue;
    }
    if (inString) {
      out += c;
      if (c === '\\') escape = true;
      else if (c === '"') inString = false;
      continue;
    }
    // Fuera de string
    if (c === '"') {
      inString = true;
      out += c;
      continue;
    }
    if (c === '/' && next === '/') {
      // Comentario de línea: saltar hasta fin de línea
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      // Comentario de bloque: saltar hasta */
      i += 2;
      while (i < text.length - 1 && !(text[i] === '*' && text[i + 1] === '/'))
        i++;
      i += 2;
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * Lee un archivo de configuración de máquina y lo parsea como JSON.
 * @param {string} filePath
 * @returns {Promise<{ok: boolean, data: any|null, error: string|null}>}
 */
async function readMachineConfig(filePath) {
  if (!fs.existsSync(filePath)) return { ok: true, data: null, error: null };
  const text = await fs.readFile(filePath, 'utf8');
  // 1) JSON puro (opencode.json es JSON estricto). Primero esto para no
  //    romper URLs como "https://..." con un strip ingenuo de comentarios.
  try {
    return { ok: true, data: JSON.parse(text), error: null };
  } catch {}
  // 2) JSONC (kilo.jsonc puede tener comentarios) — strip consciente de strings.
  try {
    return {
      ok: true,
      data: JSON.parse(stripJsoncComments(text)),
      error: null,
    };
  } catch {}
  // 3) No parseable: no se pisa. Mensaje claro para que el usuario corrija
  //    o use --force-config.
  return {
    ok: false,
    data: null,
    error: `El archivo existe pero no es JSON válido y no se puede mezclar sin riesgo de perder datos: ${filePath}. Corrígilo manualmente o usá --force-config para sobreescribir.`,
  };
}

/**
 * Escribe JSON de forma atómica (writeFileAtomic), UTF-8, espacios 2.
 * Captura EACCES/EBUSY y los relanza con mensaje accionable para que el
 * caller decida (WARN vs FAIL). Usado para opencode.json / kilo.jsonc.
 * @param {string} filePath - Ruta destino absoluta.
 * @param {Object} data - Dato a serializar.
 * @returns {Promise<void>}
 */
async function writeJsonSafe(filePath, data) {
  const content = JSON.stringify(data, null, 2);
  try {
    await writeFileAtomic(filePath, content);
  } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EBUSY') {
      throw new Error(`FILE_LOCKED: no se pudo escribir ${filePath} (${err.code}). El archivo puede estar bloqueado por otro proceso.`);
    }
    throw err;
  }
}

/**
 * Escribe content en dest de forma atómica (writeFileAtomic), capturando
 * EACCES/EBUSY como FILE_LOCKED en lugar de lanzar. Devuelve { locked }.
 * Igual que applyHome: archivo bloqueado → no sobrescribe, WARN, seguir.
 * @param {string} dest - Ruta destino absoluta.
 * @param {string} content - Contenido UTF-8.
 * @returns {Promise<{locked: boolean}>}
 */
async function writeFileAtomicSafe(dest, content) {
  try {
    await writeFileAtomic(dest, content);
    return { locked: false };
  } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EBUSY') {
      return { locked: true };
    }
    throw err;
  }
}

/**
 * Merge de un agente gestionado: combina `def` (harness) con `existing`
 * (config de máquina).
 * Reglas:
 *   - description/mode/steps/permissions y cualquier campo de `def` que no sea
 *     `model`/`prompt` se toman de `def`.
 *   - `model` y `prompt` de `existing` ganan si existen y no están vacíos.
 *   - Cualquier campo extra de `existing` que no esté en `def` se preserva.
 */
function mergeManagedAgent(name, def, existing) {
  const next = { ...def };
  // model/prompt del existing ganan si existen y no están vacíos
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    if (existing.model && String(existing.model).trim() !== '')
      next.model = existing.model;
    if (existing.prompt && String(existing.prompt).trim() !== '')
      next.prompt = existing.prompt;
    for (const key of Object.keys(existing)) {
      if (!(key in def)) next[key] = existing[key];
    }
  }
  return next;
}

/**
 * Calcula el merge acotado para opencode.json.
 * Gestionada: única clave `agents`. Todo lo demás de `current` se preserva.
 * @param {object|null} current
 * @param {object} defaultConfig
 * @returns {{next: object, updatedAgents: string[]}}
 */
function mergeOpenCodeConfig(current, defaultConfig) {
  const next = current ? { ...current } : { ...defaultConfig };
  const updatedAgents = [];
  const currentAgents = current && current.agents && typeof current.agents === 'object' && !Array.isArray(current.agents)
    ? { ...current.agents }
    : {};
  const nextAgents = { ...currentAgents };

  for (const [name, def] of Object.entries(defaultConfig.agents)) {
    const existing = currentAgents[name];
    nextAgents[name] = mergeManagedAgent(name, def, existing || null);
    updatedAgents.push(name);
  }
  next.agents = nextAgents;
  return { next, updatedAgents };
}

/**
 * Calcula el merge acotado para kilo.jsonc.
 * Gestionadas: claves `agent['g360-*']`. Todo lo demás de `current` se preserva.
 * @param {object|null} current
 * @param {object} defaultConfig
 * @returns {{next: object, updatedAgents: string[]}}
 */
function mergeKiloConfig(current, defaultConfig) {
  const next = current ? { ...current } : { ...defaultConfig };
  const updatedAgents = [];
  const currentAgent = current && current.agent && typeof current.agent === 'object' && !Array.isArray(current.agent)
    ? { ...current.agent }
    : {};
  const nextAgent = { ...currentAgent };

  for (const [name, def] of Object.entries(defaultConfig.agent)) {
    if (!String(name).startsWith('g360-')) continue;
    const existing = currentAgent[name];
    nextAgent[name] = mergeManagedAgent(name, def, existing || null);
    updatedAgents.push(name);
  }
  next.agent = nextAgent;
  return { next, updatedAgents };
}

/**
 * Verifica si la plataforma está configurada (lee el archivo de config en baseDir).
 * @param {string} platform - 'opencode' | 'kilo' | 'cline'
 * @param {string} baseDir
 * @returns {boolean}
 */
function isPlatformInstalled(platform, baseDir) {
  const paths = {
    opencode: path.join(baseDir, '.config', 'opencode', 'opencode.json'),
    kilo: path.join(baseDir, '.config', 'kilo', 'kilo.jsonc'),
    cline: path.join(baseDir, '.agents', 'goldfish.ps1'),
  };
  return fs.existsSync(paths[platform]);
}

/**
 * Instala config para una plataforma específica (opencode, kilo, cline).
 * Usa baseDir inyectable en lugar de process.env.HOME.
 * @param {string} platform
 * @param {Object} options - { baseDir, dryRun, reset, keepConfig, forceConfig, defaultConfigs }
 * @returns {Promise<{platform: string, status: string, message?: string, error?: string}>}
 */
async function installPlatform(platform, options) {
  const { baseDir, dryRun = false, reset = false, keepConfig = true, forceConfig = false, defaultConfigs } = options;
  const installed = isPlatformInstalled(platform, baseDir);
  const forceConfigFlag = forceConfig === true;
  const mergeMode = installed && !forceConfigFlag && keepConfig;

  if (installed && !reset) {
    console.log(
      chalk.yellow(`  ⚠ ${platform}: ya instalado. Usá --reset para sobrescribir.`),
    );
    return { platform, status: 'skipped', message: 'ya instalado' };
  }

  console.log(chalk.bold(`\n🔧 ${platform.toUpperCase()}`));

  if (platform === 'opencode') {
    const destDir = path.join(baseDir, '.config', 'opencode');
    const configPath = path.join(destDir, 'opencode.json');

    if (dryRun) {
      const agentsSrc = path.join(ASSETS_DIR, 'opencode', 'agents');
      const agentFiles = await fs.readdir(agentsSrc);
      const agentNames = agentFiles
        .filter((f) => f.endsWith('.md'))
        .map((f) => f.replace(/\.md$/, ''))
        .sort();
      console.log(chalk.gray('  [dry-run] would create:'));
      console.log(chalk.gray('    opencode/opencode.json'));
      console.log(
        chalk.gray(
          `    opencode/agents/{${agentNames.join(',')}}.md`,
        ),
      );
      console.log(chalk.gray('    opencode/skills/orchestrate/SKILL.md'));
      if (mergeMode) {
        const { ok, data, error } = await readMachineConfig(configPath);
        if (!ok) {
          console.log(chalk.yellow(`  ⚠ opencode: ${error}`));
          return { platform, status: 'dry-run', warning: error };
        }
        const { next, updatedAgents } = mergeOpenCodeConfig(data, defaultConfigs.openCode);
        console.log(chalk.gray('  preserve: opencode.json'));
        console.log(
          chalk.gray(
            `  opencode: agents a actualizar: ${updatedAgents.join(', ')}`,
          ),
        );
      }
      return { platform, status: 'dry-run' };
    }

    await fs.ensureDir(destDir);
    await fs.ensureDir(path.join(destDir, 'agents'));
    await fs.ensureDir(path.join(destDir, 'skills', 'orchestrate'));

    // Write main config: merge acotado o overwrite total
    if (mergeMode) {
      const { ok, data, error } = await readMachineConfig(configPath);
      if (!ok) {
        // No pisar: mensaje claro y abortar este archivo
        console.log(chalk.yellow(`  ⚠ opencode: ${error}`));
        return { platform: 'opencode', status: 'error', error };
      }
      const { next } = mergeOpenCodeConfig(data, defaultConfigs.openCode);
      await writeJsonSafe(configPath, next);
      console.log(chalk.green('  ✓ opencode/opencode.json (merge, config de máquina preservada)'));
    } else {
      await writeJsonSafe(configPath, defaultConfigs.openCode);
      console.log(chalk.green('  ✓ opencode/opencode.json'));
    }

    // Copy agent files (atómico, con manejo de EACCES/EBUSY → FILE_LOCKED)
    const agentsSrc = path.join(ASSETS_DIR, 'opencode', 'agents');
    const agentsDst = path.join(destDir, 'agents');
    const agentFiles = await fs.readdir(agentsSrc);
    for (const file of agentFiles) {
      if (file.endsWith('.md')) {
        const content = await fs.readFile(path.join(agentsSrc, file), 'utf8');
        const result = await writeFileAtomicSafe(path.join(agentsDst, file), content);
        if (result.locked) {
          console.log(chalk.yellow(`  ⚠ agents/${file}: bloqueado (EACCES/EBUSY), no sobrescrito`));
        } else {
          console.log(chalk.green(`  ✓ agents/${file}`));
        }
      }
    }

    // Copy skill (atómico, con manejo de EACCES/EBUSY → FILE_LOCKED)
    const skillSrc = path.join(ASSETS_DIR, 'opencode', 'skills', 'orchestrate', 'SKILL.md');
    const skillDst = path.join(destDir, 'skills', 'orchestrate', 'SKILL.md');
    const skillContent = await fs.readFile(skillSrc, 'utf8');
    const skillResult = await writeFileAtomicSafe(skillDst, skillContent);
    if (skillResult.locked) {
      console.log(chalk.yellow('  ⚠ skills/orchestrate/SKILL.md: bloqueado (EACCES/EBUSY), no sobrescrito'));
    } else {
      console.log(chalk.green('  ✓ skills/orchestrate/SKILL.md'));
    }

    return { platform, status: 'installed' };
  }

  if (platform === 'kilo') {
    const destDir = path.join(baseDir, '.config', 'kilo');
    const configPath = path.join(destDir, 'kilo.jsonc');

    if (dryRun) {
      console.log(chalk.gray('  [dry-run] would create:'));
      console.log(chalk.gray('    kilo/kilo.jsonc'));
      if (mergeMode) {
        const { ok, data, error } = await readMachineConfig(configPath);
        if (!ok) {
          console.log(chalk.yellow(`  ⚠ kilo: ${error}`));
          return { platform, status: 'dry-run', warning: error };
        }
        const { next, updatedAgents } = mergeKiloConfig(data, defaultConfigs.kilo);
        console.log(chalk.gray('  preserve: kilo.jsonc'));
        console.log(
          chalk.gray(
            `  kilo: g360- a actualizar: ${updatedAgents.join(', ')}`,
          ),
        );
      }
      return { platform, status: 'dry-run' };
    }

    await fs.ensureDir(destDir);

    if (mergeMode) {
      const { ok, data, error } = await readMachineConfig(configPath);
      if (!ok) {
        console.log(chalk.yellow(`  ⚠ kilo: ${error}`));
        return { platform: 'kilo', status: 'error', error };
      }
      const { next } = mergeKiloConfig(data, defaultConfigs.kilo);
      await writeJsonSafe(configPath, next);
      console.log(chalk.green('  ✓ kilo/kilo.jsonc (merge, config de máquina preservada)'));
    } else {
      await writeJsonSafe(configPath, defaultConfigs.kilo);
      console.log(chalk.green('  ✓ kilo/kilo.jsonc'));
    }

    return { platform, status: 'installed' };
  }

  if (platform === 'cline') {
    const destDir = path.join(baseDir, '.agents');

    if (dryRun) {
      console.log(chalk.gray('  [dry-run] would create:'));
      console.log(chalk.gray('    .agents/goldfish.ps1'));
      return { platform, status: 'dry-run' };
    }

    await fs.ensureDir(destDir);
    const goldfishSrc = path.join(ASSETS_DIR, 'shared', 'goldfish.ps1');
    const goldfishDst = path.join(destDir, 'goldfish.ps1');
    const goldfishContent = await fs.readFile(goldfishSrc, 'utf8');
    const goldfishResult = await writeFileAtomicSafe(goldfishDst, goldfishContent);
    if (goldfishResult.locked) {
      console.log(chalk.yellow('  ⚠ .agents/goldfish.ps1: bloqueado (EACCES/EBUSY), no sobrescrito'));
    } else {
      console.log(chalk.green('  ✓ .agents/goldfish.ps1'));
    }

    return { platform, status: 'installed' };
  }

  return { platform, status: 'unknown' };
}

/**
 * Main: g360 setup
 *
 * Ahora delega en applyHome (agent-sync) para docs + manifest v2, sin
 * recursión ni doble backup/manifest. `backupExisting` se eliminó: cada
 * archivo se respalda individualmente vía writeFileWithBackup.
 */
export async function setup(options) {
  const {
    platform = 'all',
    reset = false,
    dryRun = false,
    model = null,
    home: homeOpt,
  } = options;

  const rawKeepConfig = options.keepConfig;
  const rawForceConfig = options.forceConfig;
  const forceConfig = rawForceConfig === true;
  // --keep-config y --force-config son mutuamente exclusivos: error claro si ambos vienen explícitos.
  if (rawKeepConfig === true && rawForceConfig === true) {
    throw new Error(
      '--keep-config y --force-config son mutuamente excluyentes. Usá --keep-config para conservar la config de máquina (merge, default seguro) o --force-config para sobrescribirla por completo.',
    );
  }
  // Default (sin flags) = merge seguro. --keep-config es explícito del mismo modo.
  // --force-config forza overwrite total (keepConfig=false).
  const keepConfig = rawKeepConfig !== false && !forceConfig;

  // baseDir inyectable: --home tiene prioridad, luego HOME/USERPROFILE.
  const baseDir = homeOpt || process.env.HOME || process.env.USERPROFILE;
  if (!baseDir) {
    throw new Error('HOME no definido y --home no provisto. No se puede determinar el directorio base.');
  }

  const defaultConfigs = buildDefaultConfigs(baseDir);

  console.log(chalk.bold.cyan('\n🔧 G360 Multi-Agent Setup\n'));
  console.log(chalk.gray(`  Plataforma: ${platform}`));
  console.log(chalk.gray(`  Reset: ${reset ? 'sí' : 'no'}`));
  console.log(chalk.gray(`  Dry-run: ${dryRun ? 'sí' : 'no'}`));
  console.log(
    chalk.gray(
      `  Config: ${forceConfig ? 'overwrite total (--force-config)' : 'merge seguro (default)'}\n`,
    ),
  );

  const platforms =
    platform === 'all'
      ? ['opencode', 'kilo', 'cline']
      : [platform];

  if (reset) {
    console.log(
      chalk.yellow(
        '  [!] --reset reescribe archivos del harness (con backup previo por archivo; no borra nada de tu configuración de máquina)\n',
      ),
    );
  }

  const results = [];

  for (const p of platforms) {
    const result = await installPlatform(p, {
      baseDir,
      dryRun,
      reset,
      keepConfig,
      forceConfig,
      defaultConfigs,
    });
    results.push(result);
  }

  // Install shared docs + manifest v2 via applyHome (única fuente de verdad).
  // Pasamos los mismos platforms que instaló installPlatform para que el
  // planId del manifiesto (escrito por createPlanManifest dentro de applyHome)
  // coincida con el que deriva checkHomeHarness (default platforms
  // ['opencode','kilo','cline']). applyHome es idempotente: si el archivo ya
  // existe lo marca UNCHANGED, así que no hay escritura duplicada.
  console.log(chalk.bold('\n📚 Docs canónicas'));
  const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
  const r = await applyHome(baseDir, { dryRun, ts, platforms });
  if (r.exitCode > 0) {
    // applyHome reportó fallos (MISSING_TARGET/FILE_LOCKED); propagar el código.
    process.exitCode = r.exitCode;
  }
  for (const e of r.entries) {
    const icon = e.status === 'created' || e.status === 'would-create' ? chalk.green('+')
      : e.status === 'updated' || e.status === 'would-update' ? chalk.yellow('~')
        : e.status === 'unchanged' ? chalk.gray('=')
          : e.status === 'skipped' ? chalk.blue('-')
            : chalk.red('✗');
    console.log(`  ${icon} ${e.path} (${e.code})`);
  }

  // Log de creación de manifest v2
  const manifestEntry = r.entries.find((e) => e.path && e.path.includes('.manifest.json'));
  if (!dryRun && manifestEntry) {
    console.log(chalk.green(`\n✓ manifest creado en ${manifestEntry.path} (v2)`));
  } else if (dryRun) {
    console.log(chalk.gray('\n  [dry-run] would create manifest in .agents/.manifest.json'));
  }

  // Summary
  console.log(chalk.bold('\n📊 Resumen\n'));
  let hasError = false;
  for (const r of results) {
    const icon =
      r.status === 'installed'
        ? chalk.green('✓')
        : r.status === 'skipped'
        ? chalk.yellow('!')
        : r.status === 'dry-run'
        ? chalk.blue('-')
        : chalk.red('✗');
    if (r.status === 'error') hasError = true;
    const extra = r.error ? ` — ${r.error}` : '';
    console.log(`  ${icon} ${r.platform}: ${r.status}${extra}`);
  }

  console.log(chalk.gray('\n  Docs: .agents/HANDOFF.md, MULTIAGENTE.md\n'));

  if (hasError) {
    process.exitCode = 1;
    console.log(chalk.red('\n❌ Setup terminó con errores (ningún archivo dañado: se preservó la config de máquina inválida).\n'));
    return;
  }

  // Verification hint
  console.log(chalk.cyan('✅ Configuración lista.\n'));
  console.log(chalk.gray('  Para verificar:'));
  console.log(chalk.gray('    opencode api get /api/agent    # OpenCode'));
  console.log(chalk.gray('    kilo agent list                  # Kilo'));
  console.log(chalk.gray('    Test con: g360 audit .\n'));
}

// Exportadas para tests de merge seguro (comparar contra los defaults reales).
// FIXTURE DE TEST: buildDefaultConfigs('', 'user') con baseDir vacío; NO se lee
// process.env.HOME/USERPROFILE en el import del módulo (baseDir inyectable).
export const DEFAULT_OPENCODE_CONFIG = buildDefaultConfigs('', 'user').openCode;
export const DEFAULT_KILO_CONFIG = buildDefaultConfigs('', 'user').kilo;

export { buildDefaultConfigs, readMachineConfig };
