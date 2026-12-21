/**
 * @file src/lib/synccheck/discovery.js
 * @description Resolución de targets y descubrimiento de repos para
 * `g360 sync-check`:
 *  - Sin --ecosystem: --dir/cwd → git rev-parse --show-toplevel (error REPO_NO_VALIDO).
 *  - Con --ecosystem: resolver `projects` (--dir basename projects, o ascender
 *    buscando subdir `projects`; error PROJECTS_NO_ENCONTRADO).
 *  - Hijos inmediatos no ocultos (no `.`, excluye `.trees`) con entrada `.git`
 *    (archivo o dir), validados con rev-parse --show-toplevel == hijo
 *    (normalizado, case-insensitive en win32). Ordenar por nombre.
 *  - 0 repos → SIN_REPOS.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/**
 * Códigos de error de descubrimiento/target.
 */
export const ERROR = {
  REPO_NO_VALIDO: 'REPO_NO_VALIDO',
  PROJECTS_NO_ENCONTRADO: 'PROJECTS_NO_ENCONTRADO',
  SIN_REPOS: 'SIN_REPOS',
};

/**
 * Ejecuta git `rev-parse --show-toplevel` en `dir`. Devuelve la ruta
 * normalizada (path.resolve) o null si falla / no es repo.
 * @param {string} dir
 * @returns {string|null}
 */
function repoRoot(dir) {
  try {
    const out = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    });
    return path.resolve(String(out).trim());
  } catch {
    return null;
  }
}

/**
 * Normaliza una ruta para comparación: path.resolve y, en win32,
 * case-insensitive.
 * @param {string} p
 * @returns {string}
 */
function norm(p) {
  const r = path.resolve(p);
  if (process.platform === 'win32') return r.toLowerCase();
  return r;
}

/**
 * Resuelve el target de un solo repo: --dir/cwd → git rev-parse --show-toplevel.
 * @param {string} dir
 * @returns { {root:string} | {error:{codigo,mensaje}} }
 */
export function resolveRepoTarget(dir) {
  const root = repoRoot(dir);
  if (!root) {
    return {
      error: {
        codigo: ERROR.REPO_NO_VALIDO,
        mensaje: `No es un repositorio git válido: ${dir}`,
      },
    };
  }
  return { root };
}

/**
 * Resuelve el directorio `projects` para modo ecosystem.
 *  - Si basename(dir) === 'projects' → usarla.
 *  - Si no, ascender desde dir buscando subdir `projects` existente.
 * @param {string} dir
 * @returns { {projects:string} | {error:{codigo,mensaje}} }
 */
export function resolveProjectsDir(dir) {
  let actual = path.resolve(dir);
  const raiz = path.parse(actual).root;
  for (;;) {
    const candidato = path.join(actual, 'projects');
    if (fs.existsSync(candidato) && fs.statSync(candidato).isDirectory()) {
      return { projects: candidato };
    }
    if (norm(actual) === norm(raiz)) break;
    const padre = path.dirname(actual);
    if (padre === actual) break;
    actual = padre;
  }
  return {
    error: {
      codigo: ERROR.PROJECTS_NO_ENCONTRADO,
      mensaje: `No se encontró el directorio 'projects' desde: ${dir}`,
    },
  };
}

/**
 * Descubre repos hijos inmediatos de `projectsDir`: no ocultos (no `.`),
 * excluye `.trees`, que tengan entrada `.git` (archivo o dir) y validados
 * con rev-parse --show-toplevel == el hijo (normalizado). Ordenados por nombre.
 * @param {string} projectsDir
 * @returns { {repos:string[]} | {error:{codigo,mensaje}} }
 */
export function discoverRepos(projectsDir) {
  let entradas;
  try {
    entradas = fs.readdirSync(projectsDir, { withFileTypes: true });
  } catch {
    return { repos: [] };
  }

  const repos = [];
  for (const ent of entradas) {
    const nombre = ent.name;
    if (nombre.startsWith('.')) continue;
    if (nombre === '.trees') continue;
    const hijo = path.join(projectsDir, nombre);
    const gitEnt = path.join(hijo, '.git');
    if (!fs.existsSync(gitEnt)) continue;
    const root = repoRoot(hijo);
    if (!root) continue;
    if (norm(root) !== norm(hijo)) continue;
    repos.push(hijo);
  }

  repos.sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
  if (repos.length === 0) {
    return { error: { codigo: ERROR.SIN_REPOS, mensaje: `No se encontraron repos en ${projectsDir}` } };
  }
  return { repos };
}
