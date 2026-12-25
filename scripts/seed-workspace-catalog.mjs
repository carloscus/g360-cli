#!/usr/bin/env node
/**
 * seed-workspace-catalog.mjs
 *
 * Regenera el catálogo de repositorios (workspace.catalog.json) a partir de
 * los checkouts locales bajo `projects/`. No toca la red: lee `git remote -v`
 * y las refs locales de cada repo, valida todo y escribe JSON determinista.
 *
 * Uso:
 *   node scripts/seed-workspace-catalog.mjs --projects <dir> --output <file> [--check]
 *
 * --check compara el resultado determinista con el archivo existente:
 *   0 = idéntico, 1 = difiere (o no existe), 2 = error.
 * Cualquier error de uso, validación o filesystem devuelve exit 2.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  WINDOWS_RESERVED_NAMES,
  WORKSPACE_CATALOG_VERSION,
  PROJECT_NAME_PATTERN,
  normalizeUrl,
  validateRepoUrl,
} from '../src/lib/workspace-bootstrap.js';

const USO =
  'Uso: node scripts/seed-workspace-catalog.mjs --projects <dir> --output <file> [--check]';

// ---------------------------------------------------------------------------
// Argumentos y errores
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const args = { projects: null, output: null, check: false };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      args.check = true;
    } else if (arg === '--projects' || arg.startsWith('--projects=')) {
      args.projects = readFlagValue(argv, i, '--projects');
      if (!arg.startsWith('--projects=')) i += 1;
    } else if (arg === '--output' || arg.startsWith('--output=')) {
      args.output = readFlagValue(argv, i, '--output');
      if (!arg.startsWith('--output=')) i += 1;
    } else {
      throw new Error(`Opción desconocida "${arg}". ${USO}`);
    }
  }

  if (!args.projects) throw new Error(`Falta --projects <dir>. ${USO}`);
  if (!args.output) throw new Error(`Falta --output <file>. ${USO}`);
  return args;
}

function readFlagValue(argv, index, flag) {
  const current = argv[index];
  if (current.startsWith(`${flag}=`)) {
    const value = current.slice(flag.length + 1);
    if (!value) throw new Error(`${flag} requiere un valor. ${USO}`);
    return value;
  }
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('--')) {
    throw new Error(`${flag} requiere un valor. ${USO}`);
  }
  return next;
}

// ---------------------------------------------------------------------------
// Git local (sin red, sin heredar GIT_* del entorno)
// ---------------------------------------------------------------------------

function gitLocalEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    // Evitar que un GIT_DIR/GIT_CONFIG_* ajeno redirija la lectura a otro repo.
    if (/^GIT_/i.test(key)) continue;
    env[key] = value;
  }
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_OPTIONAL_LOCKS = '0';
  return env;
}

function runGit(repoDir, args) {
  const result = spawnSync('git', args, {
    cwd: repoDir,
    env: gitLocalEnv(),
    shell: false,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 1024 * 1024,
  });
  if (result.error) {
    throw new Error(`No se pudo ejecutar git en "${repoDir}": ${result.error.message}`);
  }
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
}

export function parseOriginFetchUrl(remoteOutput) {
  const urls = [];
  for (const rawLine of String(remoteOutput).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^origin\s+(\S+)\s+\(fetch\)$/);
    if (match) urls.push(match[1]);
  }
  if (urls.length === 0) {
    throw new Error('git remote -v no tiene entrada fetch para "origin".');
  }
  const unique = [...new Set(urls)];
  if (unique.length > 1) {
    throw new Error(`git remote -v tiene ${unique.length} URLs fetch distintas para "origin".`);
  }
  return unique[0];
}

export function resolveLocalBranch(repoDir) {
  const head = runGit(repoDir, ['symbolic-ref', '--quiet', 'HEAD']);
  if (head.status === 0) {
    const ref = head.stdout.trim();
    if (ref.startsWith('refs/heads/')) return ref.slice('refs/heads/'.length);
  }

  const originHead = runGit(repoDir, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
  if (originHead.status === 0) {
    const ref = originHead.stdout.trim();
    if (ref.startsWith('refs/remotes/origin/')) {
      return ref.slice('refs/remotes/origin/'.length);
    }
  }

  for (const ref of ['refs/heads/main', 'refs/remotes/origin/main']) {
    const exists = runGit(repoDir, ['show-ref', '--verify', '--quiet', ref]);
    if (exists.status === 0) return 'main';
  }

  throw new Error(
    `No se pudo resolver la rama de "${repoDir}": HEAD detached, origin/HEAD ausente y no existe refs/heads/main ni refs/remotes/origin/main.`
  );
}

// ---------------------------------------------------------------------------
// Validación de nombres y enumeración
// ---------------------------------------------------------------------------

export function validateRepoName(name) {
  if (typeof name !== 'string' || name.trim() === '' || name !== name.trim()) {
    return `Nombre de repo inválido: "${String(name)}".`;
  }
  const base = name.split('.')[0].toUpperCase();
  if (WINDOWS_RESERVED_NAMES.includes(base)) {
    return `Nombre "${name}" es un nombre reservado de Windows (${base}).`;
  }
  if (!PROJECT_NAME_PATTERN.test(name)) {
    return `Nombre "${name}" no es kebab-case válido (ej. mi-proyecto).`;
  }
  if (name.length > 64) {
    return `Nombre "${name}" excede el largo máximo de 64 caracteres.`;
  }
  return null;
}

function hasGitEntry(repoDir) {
  let st;
  try {
    st = fs.lstatSync(path.join(repoDir, '.git'));
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw new Error(`No se pudo inspeccionar ".git" en "${repoDir}": ${err.message}`);
  }
  // El contrato pide .git archivo (worktree/submódulo) o directorio.
  return !st.isSymbolicLink() && (st.isFile() || st.isDirectory());
}

function listRepoDirs(projectsDir) {
  const resolved = path.resolve(projectsDir);
  let rootStat;
  try {
    rootStat = fs.lstatSync(resolved);
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`El directorio de proyectos "${resolved}" no existe.`);
    }
    throw new Error(`No se pudo inspeccionar "${resolved}": ${err.message}`);
  }
  if (rootStat.isSymbolicLink()) {
    throw new Error(`El directorio de proyectos "${resolved}" es symlink/junction; se rechaza.`);
  }
  if (!rootStat.isDirectory()) {
    throw new Error(`El directorio de proyectos "${resolved}" no es un directorio.`);
  }

  const entries = fs.readdirSync(resolved, { withFileTypes: true });
  const repos = [];
  for (const entry of entries) {
    const fullPath = path.join(resolved, entry.name);
    let st;
    try {
      st = fs.lstatSync(fullPath);
    } catch (err) {
      throw new Error(`No se pudo inspeccionar "${fullPath}": ${err.message}`);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) continue;
    if (!hasGitEntry(fullPath)) continue;
    repos.push({ name: entry.name, dir: fullPath });
  }

  return repos.sort(compareByName);
}

function compareByName(a, b) {
  const la = a.name.toLowerCase();
  const lb = b.name.toLowerCase();
  if (la < lb) return -1;
  if (la > lb) return 1;
  if (a.name < b.name) return -1;
  if (a.name > b.name) return 1;
  return 0;
}

// ---------------------------------------------------------------------------
// Construcción y serialización del catálogo
// ---------------------------------------------------------------------------

export function buildCatalog(projectsDir) {
  const repoDirs = listRepoDirs(projectsDir);
  const seenNames = new Map();
  const seenUrls = new Set();
  const repos = [];

  for (const { name, dir } of repoDirs) {
    const nameError = validateRepoName(name);
    if (nameError) throw new Error(nameError);

    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) {
      throw new Error(`Nombre duplicado (case-insensitive): "${seenNames.get(nameKey)}" y "${name}".`);
    }
    seenNames.set(nameKey, name);

    const remoteRes = runGit(dir, ['remote', '-v']);
    if (remoteRes.status !== 0) {
      console.error('SKIP ' + name + ': git remote -v fallo');
      continue;
    }
    let url;
    try {
      url = parseOriginFetchUrl(remoteRes.stdout);
    } catch (err) {
      console.error('SKIP ' + name + ': ' + err.message);
      continue;
    }
    const urlError = validateRepoUrl(url);
    if (urlError) throw new Error('Repo "' + name + '": ' + urlError);

    // Unicidad de URL normalizada (host minúscula + ruta sin .git/slashes;
    // transporte y usuario no cuentan). Normaliza tras validateRepoUrl para no
    // filtrar credenciales ni usar URLs inválidas.
    const urlKey = normalizeUrl(url);
    if (seenUrls.has(urlKey)) {
      throw new Error(`URL duplicada (normalizada): "${url}".`);
    }
    seenUrls.add(urlKey);

    const branch = resolveLocalBranch(dir);
    repos.push({ name, url, branch });
  }

  repos.sort(compareByName);
  return { version: WORKSPACE_CATALOG_VERSION, repos };
}

export function serializeCatalog(catalog) {
  // JSON.stringify usa \n; el replace explícito garantiza LF en cualquier host.
  const text = JSON.stringify(catalog, null, 2).replace(/\r\n/g, '\n');
  return `${text}\n`;
}

// ---------------------------------------------------------------------------
// Output: lstat, --check y escritura atómica
// ---------------------------------------------------------------------------

function inspectOutput(outputPath) {
  const resolved = path.resolve(outputPath);
  let st;
  try {
    st = fs.lstatSync(resolved);
  } catch (err) {
    if (err.code === 'ENOENT') return { path: resolved, exists: false };
    throw new Error(`No se pudo inspeccionar el output "${resolved}": ${err.message}`);
  }
  if (st.isSymbolicLink()) {
    throw new Error(`El output "${resolved}" es symlink/junction; se rechaza.`);
  }
  if (st.isDirectory()) {
    throw new Error(`El output "${resolved}" es un directorio; se esperaba un archivo.`);
  }
  if (!st.isFile()) {
    throw new Error(`El output "${resolved}" no es un archivo regular.`);
  }
  return { path: resolved, exists: true };
}

export function checkOutput(outputPath, expectedContent) {
  const inspected = inspectOutput(outputPath);
  if (!inspected.exists) return 1;
  let existing;
  try {
    existing = fs.readFileSync(inspected.path);
  } catch (err) {
    throw new Error(`No se pudo leer el output "${inspected.path}": ${err.message}`);
  }
  const expected = Buffer.from(expectedContent, 'utf8');
  return existing.equals(expected) ? 0 : 1;
}

export function writeOutputAtomic(outputPath, content) {
  // lstat antes de escribir: rechaza symlink/junction y directorios.
  const inspected = inspectOutput(outputPath);
  const dir = path.dirname(inspected.path);
  const base = path.basename(inspected.path);
  const tmpPath = path.join(
    dir,
    `.${base}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`
  );
  const bytes = Buffer.from(content, 'utf8');
  let fd = null;

  try {
    fd = fs.openSync(tmpPath, 'wx');
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;

    // Re-lstat inmediatamente antes del rename para reducir TOCTOU.
    inspectOutput(inspected.path);
    fs.renameSync(tmpPath, inspected.path);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // fd ya inutilizable; el error original manda.
      }
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // tmp no llegó a crearse o ya fue movido.
    }
    throw new Error(`No se pudo escribir "${inspected.path}" atómicamente: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Entrypoint
// ---------------------------------------------------------------------------

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const catalog = buildCatalog(args.projects);
  const serialized = serializeCatalog(catalog);

  if (args.check) {
    const code = checkOutput(args.output, serialized);
    if (code === 0) {
      console.log(`✅ workspace catalog coincide (${catalog.repos.length} repos).`);
    } else {
      console.error(
        `❌ workspace catalog difiere o no existe en "${path.resolve(args.output)}" (${catalog.repos.length} repos calculados).`
      );
    }
    return code;
  }

  writeOutputAtomic(args.output, serialized);
  console.log(
    `✅ workspace catalog escrito en "${path.resolve(args.output)}" (${catalog.repos.length} repos).`
  );
  return 0;
}

const invokedDirectly =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    console.error(`❌ seed-workspace-catalog: ${err.message}`);
    process.exitCode = 2;
  }
}
