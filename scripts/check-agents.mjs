#!/usr/bin/env node
/**
 * check-agents.mjs
 * Compara metadata (description, mode, model, steps) entre
 * ~/.config/opencode/agents/*.md (frontmatter, canónico) y
 * ~/.config/opencode/opencode.json (agents[name]).
 *
 * Modo --check (default): lista DRIFT, SIN_JSON, SIN_MD (advertencia), OK.
 *   exit 1 si hay drift o SIN_JSON; 0 si limpio.
 * Modo --fix: escribe en el json los campos desde md (sin tocar permissions)
 *   y sale 0.
 *
 * Usa os.homedir() y OPENCODE_DIR opcional. Parsea frontmatter simple (entre ---).
 * Normaliza comillas. Compara steps como número. Funciona en Windows (node ESM).
 */

import { homedir } from 'os';
import { readFile, writeFile, readdir } from 'fs/promises';
import { join } from 'path';

const AGENT_FIELDS = ['description', 'mode', 'model', 'steps'];

function parseFrontmatter(text) {
  const start = text.indexOf('---\n');
  if (start !== 0) return null;
  const end = text.indexOf('\n---', start + 4);
  if (end === -1) return null;
  const block = text.slice(start + 4, end);
  const obj = {};
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/^([^:]+):\s*(.*)$/);
    if (!m) continue;
    let key = m[1].trim();
    let val = m[2].trim();
    // normalizar comillas simples/dobles alrededor del valor
    if ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    obj[key] = val;
  }
  return obj;
}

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

async function main() {
  const args = process.argv.slice(2);
  const fix = args.includes('--fix');
  const openCodeDir = process.env.OPENCODE_DIR || join(homedir(), '.config', 'opencode');
  const agentsDir = join(openCodeDir, 'agents');
  const jsonPath = join(openCodeDir, 'opencode.json');

  const jsonText = await readFile(jsonPath, 'utf8');
  const config = JSON.parse(jsonText);
  const jsonAgents = config.agents || {};

  // listar md
  let mdFiles = [];
  try {
    mdFiles = (await readdir(agentsDir)).filter(f => f.endsWith('.md') && !f.includes('.bak'));
  } catch {
    mdFiles = [];
  }

  const mdNames = new Set(mdFiles.map(f => f.replace(/\.md$/, '')));
  const jsonNames = new Set(Object.keys(jsonAgents));

  const lines = [];
  let hasDrift = false;
  let hasSinJson = false;

  const allNames = new Set([...mdNames, ...jsonNames]);

  for (const name of [...allNames].sort()) {
    const mdPath = join(agentsDir, `${name}.md`);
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
    const mdText = await readFile(mdPath, 'utf8');
    const fm = parseFrontmatter(mdText);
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
          // escribir desde md al json (sin tocar permissions)
          if (field === 'steps') jsonAgent[field] = normSteps(mdVal);
          else jsonAgent[field] = String(mdVal);
        }
      }
    }
    if (!drifted) lines.push(`OK ${name}`);
  }

  if (fix) {
    config.agents = jsonAgents;
    await writeFile(jsonPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
  }

  lines.forEach(l => console.log(l));
  // En --fix el drift ya se corrigio sobre el json: salir 0 (salvo SIN_JSON, que no se puede reparar).
  // En --check (default) salir 1 si hay drift o SIN_JSON.
  process.exit(fix ? (hasSinJson ? 1 : 0) : (hasDrift || hasSinJson ? 1 : 0));
}

main().catch(err => {
  console.error('ERROR:', err.message);
  process.exit(2);
});
