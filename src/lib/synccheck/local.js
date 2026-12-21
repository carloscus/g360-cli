/**
 * @file src/lib/synccheck/local.js
 * @description Lectura de estado local de un repo git para `g360 sync-check`.
 * SOLO operaciones read-only: rev-parse, symbolic-ref, config, status,
 * cat-file (vía objectExists/git-objects). No toca index ni refs locales.
 * Las llamadas propias de sync-check usan GIT_OPTIONAL_LOCKS=0 para no
 * bloquear/crear locks en disco (read-only garantizado).
 */

import { execFileSync } from 'node:child_process';
import { objectExists, refSha } from '../apipush/git-objects.js';

/**
 * Ejecuta git (read-only) en `cwd` y devuelve stdout como string (trimmed).
 * Usa GIT_OPTIONAL_LOCKS=0 para evitar crear/actualizar locks en disco
 * (read-only garantizado). stderr se descarta para no ensuciar la salida del
 * caller (p.ej. `fatal: not a git repository` en repos no válidos).
 * @param {string} cwd
 * @param {string[]} args
 * @returns {string}
 */
export function gitLocal(cwd, args) {
  const out = execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
  return out.toString('utf8').trim();
}

/**
 * Ejecuta git y devuelve stdout como string, o null si git falló (exit != 0).
 * Nunca lanza.
 * @param {string} cwd
 * @param {string[]} args
 * @returns {string|null}
 */
export function gitLocalSafe(cwd, args) {
  try {
    return gitLocal(cwd, args);
  } catch {
    return null;
  }
}

/**
 * Rama actual (HEAD) vía symbolic-ref --short. null si detached o falla.
 * @param {string} cwd
 * @returns {string|null}
 */
export function currentBranch(cwd) {
  const out = gitLocalSafe(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  return out === null || out.length === 0 ? null : out.trim();
}

/**
 * Lista de ramas locales (nombres cortos). `rev-parse --symbolic --branches`
 * devuelve nombres cortos (ej. feat/x); acepta también refs/heads/x y quita
 * el prefijo por si acaso. Fallo → error (se propaga al caller).
 * @param {string} cwd
 * @returns {string[]}
 */
export function localBranches(cwd) {
  const out = gitLocal(cwd, ['rev-parse', '--symbolic', '--branches']);
  const names = [];
  for (const line of out.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    names.push(trimmed.startsWith('refs/heads/') ? trimmed.slice('refs/heads/'.length) : trimmed);
  }
  return names;
}

/**
 * Estado sucio (dirty) vía status --porcelain=v1 -z --untracked-files=all.
 * Salida vacía → limpio. Fallo → lanza (el caller decide dirty:null).
 * @param {string} cwd
 * @returns {boolean}
 */
export function isDirty(cwd) {
  const out = gitLocal(cwd, [
    'status', '--porcelain=v1', '-z', '--untracked-files=all',
  ]);
  return out.length > 0;
}

/**
 * Config de tracking: `config --null --get-regexp '^branch\..*\.(remote|merge)$'`.
 * Formato real (verificado): `clave CRLF valor` terminada en NUL, p.ej.
 * `branch.main.remote\r\norigin\0branch.main.merge\r\nrefs/heads/main\0`.
 * Devuelve mapa rama → { remote, merge }. Fallo (exit 1 / sin entradas) → {}.
 * @param {string} cwd
 * @returns {Map<string, {remote:string|null, merge:string|null}>}
 */
export function trackingConfig(cwd) {
  const out = gitLocalSafe(cwd, [
    'config', '--null', '--get-regexp', '^branch\\..*\\.(remote|merge)$',
  ]);
  const map = new Map();
  if (out === null) return map;

  const entries = out.split('\0');
  for (const entry of entries) {
    if (!entry) continue;
    const nl = entry.search(/\r?\n/);
    if (nl < 0) continue;
    const clave = entry.slice(0, nl).trim();
    const valor = entry.slice(nl + 1).trim();
    // clave: branch.<rama>.remote  o  branch.<rama>.merge
    const m = clave.match(/^branch\.(.+)\.(remote|merge)$/);
    if (!m) continue;
    const rama = m[1];
    const campo = m[2];
    let actual = map.get(rama);
    if (!actual) { actual = { remote: null, merge: null }; map.set(rama, actual); }
    if (campo === 'remote') actual.remote = valor;
    else if (campo === 'merge') actual.merge = valor;
  }
  return map;
}

/**
 * SHA de un ref de tracking (refs/remotes/origin/<rama>) vía rev-parse
 * --verify --quiet. null si no existe. Reutiliza objectExists/git-objects.
 * @param {string} cwd
 * @param {string} rama
 * @returns {string|null}
 */
export function trackingSha(cwd, rama) {
  return refSha(cwd, `refs/remotes/origin/${rama}`);
}

/**
 * Compara dos SHAs locales mediante rev-list --count (ahead/behind).
 * `rev-list --count <remoto>..<local>` = commits en local no en remoto (ahead).
 * `rev-list --count <local>..<remoto>` = commits en remoto no en local (behind).
 * Fallo de rev-list → lanza (el caller decide cómo tratarlo).
 * @param {string} cwd
 * @param {string} localSha
 * @param {string} remotoSha
 * @returns { {ahead:number|null, behind:number|null} }
 */
export function aheadBehind(cwd, localSha, remotoSha) {
  const ahead = Number(gitLocal(cwd, ['rev-list', '--count', `${remotoSha}..${localSha}`]).trim());
  const behind = Number(gitLocal(cwd, ['rev-list', '--count', `${localSha}..${remotoSha}`]).trim());
  return { ahead, behind };
}

/**
 * Lee el SHA local de cada rama local con UN solo `rev-parse --verify --quiet`
 * por rama (reducir spawns de git; en el caso común son pocas ramas).
 * Devuelve mapa nombre→sha (sha null si el ref no existe).
 * @param {string} cwd
 * @returns { { localShaMap: Map<string, string|null> } }
 */
export function leerEstadoLocal(cwd) {
  const nombres = localBranches(cwd);
  const localShaMap = new Map();
  for (const nombre of nombres) {
    const sha = gitLocalSafe(cwd, [
      'rev-parse', '--verify', '--quiet', `refs/heads/${nombre}`,
    ]);
    localShaMap.set(nombre, sha === null || sha.length === 0 ? null : sha);
  }
  return { localShaMap };
}

export { objectExists };
