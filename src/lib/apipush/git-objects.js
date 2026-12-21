/**
 * @file src/lib/apipush/git-objects.js
 * @description Lectura de objetos git (commits, trees, blobs, diffs)
 * para construir y publicar el rango de commits vía API.
 */

import { execFileSync } from 'node:child_process';

/**
 * Ejecuta git en cwd y devuelve stdout como string (trimmed).
 * @param {string} cwd
 * @param {string[]} args
 * @returns {string}
 */
export function gitText(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).toString('utf8').trim();
}

/**
 * Ejecuta git en cwd y devuelve stdout como Buffer.
 * @param {string} cwd
 * @param {string[]} args
 * @returns {Buffer}
 */
export function gitBuf(cwd, args) {
  return execFileSync('git', args, { cwd, maxBuffer: 256 * 1024 * 1024 });
}

/**
 * Verifica que un objeto exista localmente (git cat-file -e).
 * @param {string} cwd
 * @param {string} sha
 * @returns {boolean}
 */
export function objectExists(cwd, sha) {
  try {
    execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd, stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Verifica que `ancestor` sea ancestro de `descendant` (merge-base --is-ancestor).
 * @param {string} cwd
 * @param {string} ancestor
 * @param {string} descendant
 * @returns {boolean}
 */
export function isAncestor(cwd, ancestor, descendant) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], { cwd, stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

/**
 * SHA de un ref.
 * @param {string} cwd
 * @param {string} ref
 * @returns {string}
 */
export function revParse(cwd, ref) {
  return gitText(cwd, ['rev-parse', ref]);
}

/**
 * SHA de un ref, o `null` si el ref no existe (no lanza). Se usa para leer
 * refs de seguimiento (tracking refs) que aún pueden no estar creadas.
 * @param {string} cwd
 * @param {string} ref - nombre completo del ref (ej. refs/remotes/origin/main)
 * @returns {string|null}
 */
export function refSha(cwd, ref) {
  try {
    // --verify --quiet falla en silencio si el ref no existe.
    return gitText(cwd, ['rev-parse', '--verify', '--quiet', ref]);
  } catch {
    return null;
  }
}

/**
 * Actualiza (o crea) un ref a un SHA. Lanza con mensaje claro si git lo rechaza.
 * Se usa únicamente para refs de seguimiento remoto (refs/remotes/origin/*),
 * nunca para refs/heads/*.
 * @param {string} cwd
 * @param {string} ref - nombre completo del ref
 * @param {string} sha - SHA de 40 hex
 * @returns {void}
 */
export function updateRef(cwd, ref, sha) {
  // Guard de namespace: solo se permite mover/crear refs de seguimiento remoto
  // (refs/remotes/*). Nunca refs/heads/* ni otros espacios de nombre.
  if (!ref.startsWith('refs/remotes/')) {
    throw new Error(`updateRef solo permite refs/remotes/* (recibido: ${ref}).`);
  }
  try {
    gitText(cwd, ['update-ref', ref, sha]);
  } catch (err) {
    throw new Error(`git update-ref ${ref} ${sha.substring(0, 7)} falló: ${err.message}`);
  }
}

/**
 * SHA del tree de un commit.
 * @param {string} cwd
 * @param {string} commit
 * @returns {string}
 */
export function treeOf(cwd, commit) {
  return gitText(cwd, ['rev-parse', `${commit}^{tree}`]);
}

/**
 * Parsea un objeto commit: tree, padres, gpgsig, autor/committer, mensaje.
 * @param {string} cwd
 * @param {string} sha
 * @returns {Object}
 */
export function parseCommit(cwd, sha) {
  const raw = gitBuf(cwd, ['cat-file', 'commit', sha]).toString('utf8');
  const sep = raw.indexOf('\n\n');
  if (sep < 0) throw new Error(`commit sin separador header/mensaje: ${sha}`);
  const header = raw.slice(0, sep);
  const message = raw.slice(sep + 2);
  const lines = header.split('\n');
  const treeLine = lines.find((l) => l.startsWith('tree '));
  if (!treeLine) throw new Error(`commit sin tree: ${sha}`);
  const tree = treeLine.slice(5);
  const parents = lines.filter((l) => l.startsWith('parent ')).map((l) => l.slice(7));
  if (lines.some((l) => l.startsWith('gpgsig '))) {
    throw new Error(`commit firmado (gpgsig) no soportado: ${sha}`);
  }
  const meta = gitText(cwd, [
    'show', '-s', '--format=%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI', sha,
  ]).split('\0');
  if (meta.length !== 6) {
    throw new Error(`metadata inesperada en ${sha}: ${meta.length} campos`);
  }
  return {
    sha,
    tree,
    parents,
    message,
    author: { name: meta[0], email: meta[1], date: meta[2] },
    committer: { name: meta[3], email: meta[4], date: meta[5] },
  };
}

/**
 * Lista de cambios entre parent y commit (diff-tree -r -z --name-status).
 * Renames aparecen como delete-old + add-new.
 * @param {string} cwd
 * @param {string} parent
 * @param {string} commit
 * @returns {Array<{code:string, path:string, oldPath?:string}>}
 */
export function diffNameStatus(cwd, parent, commit) {
  // `-M` activa la detección de renames/copias para que diffNameStatus devuelva
  // code 'R' (con oldPath/path) en vez de un par delete+add sin correlacionar.
  const out = execFileSync('git', ['diff-tree', '-r', '-M', '-z', '--no-commit-id', '--name-status', parent, commit], { cwd }).toString('utf8');
  const parts = out.split('\0');
  const changes = [];
  let i = 0;
  while (i < parts.length) {
    const st = parts[i++];
    if (!st) continue;
    const code = st[0];
    if (code === 'R' || code === 'C') {
      const oldPath = parts[i++];
      const newPath = parts[i++];
      changes.push({ code, oldPath, path: newPath });
    } else {
      changes.push({ code, path: parts[i++] });
    }
  }
  return changes;
}

/**
 * Entrada de un path en el tree de un commit (mode, type, sha).
 * @param {string} cwd
 * @param {string} commit
 * @param {string} p
 * @returns {Object}
 */
export function treeEntry(cwd, commit, p) {
  const out = execFileSync('git', ['ls-tree', '-z', commit, '--', p], { cwd }).toString('utf8');
  const rec = out.split('\0')[0];
  if (!rec) throw new Error(`sin entrada de arbol: ${p} @ ${commit}`);
  const tab = rec.indexOf('\t');
  const left = rec.slice(0, tab).split(' ');
  return { path: p, mode: left[0], type: left[1], sha: left[2] };
}
