#!/usr/bin/env node
/**
 * check-agents.mjs
 * Compara metadata (description, mode, model, steps) entre
 * ~/.config/opencode/agents/*.md (frontmatter, canónico) y
 * ~/.config/opencode/opencode.json (agents[name]).
 *
 * Consume parseAgentFrontmatter, classifyHomeFindings y SKIP_EXTENSIONS de
 * src/lib/harness-sync.js y src/lib/setup-manifest.js.
 *
 * Modo --check (default): lista DRIFT, SIN_JSON, SIN_MD (advertencia), OK.
 *   exit 1 si hay drift o SIN_JSON; 0 si limpio.
 * Modo --fix: escribe en el json los campos desde md (sin tocar kilo.jsonc,
 *   que es JSONC y nunca se toca desde aquí) y sale 0.
 *
 * --fix comportamiento:
 *   - Escribe opencode.json de forma atómica (writeFileAtomic) con backup
 *     previo en <openCodeDir>/.agents/.backup/<ts>/opencode.json.
 *   - SIN_JSON (un .md sin entrada en opencode.json) no se autofixa: --fix
 *     solo sincroniza campos de agentes que ya están en el json; no crea
 *     entradas nuevas. Por eso con SIN_JSON el --fix sigue saliendo con exit 1
 *     (no converge a 0) hasta que se agregue la entrada al json o se elimine el .md.
 *   - kilo.jsonc nunca se toca (es JSONC, de propiedad del usuario).
 *
 * Usa OPENCODE_DIR opcional o baseDir inyectable. Parsea frontmatter simple
 * (entre ---). Normaliza comillas. Compara steps como número. Funciona en
 * Windows (node ESM). Sin process.env.homedir() directo; baseDir inyectable.
 */

import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseAgentFrontmatter, classifyHomeFindings, getHarnessInstallPlan } from '../src/lib/harness-sync.js';
import { SKIP_EXTENSIONS } from '../src/lib/setup-manifest.js';
import { writeFileAtomic, writeFileWithBackup } from '../src/lib/harness-write.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const AGENT_FIELDS = ['description', 'mode', 'model', 'steps'];

function normalizeModel(v) {
  if (typeof v !== 'string') return v;
  return v.replace(/\s+/g, ' ').trim();
}

function normSteps(v) {
  const n = Number(v);
  return Number.isNaN(n) ? v : n;
}

function normValue(field, v) {
  if (field === 'steps') return normSteps(v);
  if (field === 'model') return normalizeModel(v);
  if (typeof v === 'string') return v.trim();
  return v;
}

function fieldEqual(field, mdVal, jsonVal) {
  return normValue(field, mdVal) === normValue(field, jsonVal);
}

/**
 * Resuelve el directorio de OpenCode. Si se pasa --home/--baseDir se usa;
 * si no, OPENCODE_DIR env; si no, default a ~/.config/opencode si existe,
 * o process.cwd() como fallback. Nunca falla ruidoso sin configuración.
 * @param {string|undefined} homeOpt
 * @returns {string}
 */
function resolveOpenCodeDir(homeOpt) {
  if (homeOpt) return path.resolve(homeOpt, '.config', 'opencode');
  if (process.env.OPENCODE_DIR) return process.env.OPENCODE_DIR;
  const home = process.env.HOME || process.env.USERPROFILE;
  if (home) {
    const candidate = path.resolve(home, '.config', 'opencode');
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch { /* fall through to cwd */ }
  }
  return path.resolve(process.cwd());
}

async function main() {
  const args = process.argv.slice(2);
  const fix = args.includes('--fix');
  const homeOpt = args.find((a) => a === '--home') ? args[args.indexOf('--home') + 1] : undefined;

  const openCodeDirOrErr = resolveOpenCodeDir(homeOpt);
  if (typeof openCodeDirOrErr === 'object') {
    console.error(`ERROR: ${openCodeDirOrErr.code}: proveer --home <dir> o definir OPENCODE_DIR`);
    process.exit(openCodeDirOrErr.exit);
    return;
  }
  const openCodeDir = openCodeDirOrErr;

  const agentsDir = path.join(openCodeDir, 'agents');
  const jsonPath = path.join(openCodeDir, 'opencode.json');

  let config;
  try {
    const jsonText = await fs.readFile(jsonPath, 'utf8');
    config = JSON.parse(jsonText);
  } catch (err) {
    console.error(`ERROR: no se pudo leer "${jsonPath}": ${err.message}`);
    process.exit(2);
    return;
  }
  const jsonAgents = config.agents || {};

  // listar md, saltando .bak (SKIP_EXTENSIONS)
  let mdFiles = [];
  try {
    mdFiles = (await fs.readdir(agentsDir))
      .filter((f) => f.endsWith('.md') && !SKIP_EXTENSIONS.has(path.extname(f).toLowerCase()));
  } catch {
    mdFiles = [];
  }

  const mdNames = new Set(mdFiles.map((f) => f.replace(/\.md$/, '')));
  const jsonNames = new Set(Object.keys(jsonAgents));

  // classifyHomeFindings: clasifica los .md del home contra el plan real del
  // harness (getHarnessInstallPlan), no contra una lista construida con los
  // propios mdFiles (que haría que managed.length === mdFiles.length sea una
  // tautología ceremonial).
  const baseDir = path.dirname(path.dirname(openCodeDir)); // ~/.config/opencode -> ~
  const plan = getHarnessInstallPlan(baseDir);
  const { managed } = classifyHomeFindings(
    mdFiles.map((f) => path.join('.config', 'opencode', 'agents', f)),
    plan
  );
  const mdManagedPaths = new Set(managed);
  const managedMdFiles = mdFiles.filter((f) => mdManagedPaths.has(path.join('.config', 'opencode', 'agents', f)));

  const lines = [];
  let hasDrift = false;
  let hasSinJson = false;

  const allNames = new Set([...mdNames, ...jsonNames]);

  for (const name of [...allNames].sort()) {
    const mdPath = path.join(agentsDir, `${name}.md`);
    const hasMd = mdNames.has(name);
    const hasJson = jsonNames.has(name);

    if (hasMd && !hasJson) {
      lines.push(`SIN_JSON ${name}`);
      hasSinJson = true;
      continue;
    }
    if (hasJson && !hasMd) {
      lines.push(`SIN_MD ${name}`); // advertencia, no cuenta como fallo
      continue;
    }
    if (!hasMd && !hasJson) continue;

    // ambos existen
    let mdText;
    try {
      mdText = await fs.readFile(mdPath);
    } catch (err) {
      console.error(`ERROR: no se pudo leer "${mdPath}": ${err.message}`);
      process.exit(2);
      return;
    }
    let fm;
    try {
      fm = parseAgentFrontmatter(mdText);
    } catch (err) {
      if (err.message === 'FRONTMATTER_INVALID_UTF8') {
        lines.push(`FRONTMATTER_INVALID_UTF8 ${name}`);
        hasDrift = true;
      } else {
        throw err;
      }
      continue;
    }
    const jsonAgent = jsonAgents[name];
    let drifted = false;
    for (const field of AGENT_FIELDS) {
      const mdVal = fm ? fm[field] : undefined;
      const jsonVal = jsonAgent[field];
      if (!fieldEqual(field, mdVal, jsonVal)) {
        lines.push(`DRIFT ${name} ${field}: md=${String(mdVal)} json=${String(jsonVal)}`);
        hasDrift = true;
        drifted = true;
        if (fix) {
          // Si md no tiene el campo (undefined/null), no escribir "undefined"
          // en el json del usuario ni borrar claves existentes (converge:
          // el siguiente --check no vuelve a dar DRIFT en loop).
          if (mdVal === undefined || mdVal === null) continue;
          // escribir desde md al json (sin tocar permissions)
          if (field === 'steps') jsonAgent[field] = normSteps(mdVal);
          else jsonAgent[field] = String(mdVal);
        }
      }
    }
    // En --fix, si md no tiene frontmatter (fm=null) o ninguno de sus campos
    // se puede escribir, abortar ese .md con mensaje claro: no se toca el json
    // para ese agent y se informa al usuario (no converge en loop infinito).
    if (fix && drifted) {
      const algoEscribible = AGENT_FIELDS.some((f) => {
        const mdVal = fm ? fm[f] : undefined;
        return mdVal !== undefined && mdVal !== null;
      });
      if (!algoEscribible) {
        lines.push(`DRIFT_SIN_FRONTMATTER ${name}: .md sin frontmatter ni campos escribibles; no se toca opencode.json`);
      }
    }
    if (!drifted) lines.push(`OK ${name}`);
  }

  if (fix) {
    config.agents = jsonAgents;
    const content = JSON.stringify(config, null, 2) + '\n';
    // Backup atómico + escritura atómica; EACCES/EBUSY → FILE_LOCKED (exit 2).
    try {
      const result = await writeFileWithBackup(jsonPath, content, {
        baseDir: openCodeDir,
        ts: undefined,
        dryRun: false,
      });
      if (result.locked) {
        console.error(`FILE_LOCKED: no se pudo escribir "${jsonPath}" (bloqueado por otro proceso).`);
        process.exit(2);
        return;
      }
    } catch (err) {
      console.error(`ERROR: no se pudo escribir "${jsonPath}": ${err.message}`);
      process.exit(2);
      return;
    }
  }

  lines.forEach((l) => console.log(l));
  process.exit(fix ? (hasSinJson ? 1 : 0) : (hasDrift || hasSinJson ? 1 : 0));
}

main().catch((err) => {
  console.error('ERROR:', err.message);
  process.exit(2);
});
