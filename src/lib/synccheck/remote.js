/**
 * @file src/lib/synccheck/remote.js
 * @description Slug de GitHub (read-only, desde remote.origin.url) y lectura
 * de ramas remotas vía `ghApi(endpoint, 'GET')` (solo GET). No usa
 * `resolveSlug` de plan.js (git remote get-url, fuera del allowlist de
 * sync-check). Nunca imprime la URL cruda; errores usan redactToken.
 */

import { gitLocalSafe } from './local.js';
import { redactToken } from '../apipush/gh-shell.js';

/**
 * Códigos de error de sync-check.
 */
export const ERROR = {
  SLUG_INVALIDO: 'SLUG_INVALIDO',
  GIT_ERROR: 'GIT_ERROR',
  API_ERROR: 'API_ERROR',
  RESPUESTA_API_INVALIDA: 'RESPUESTA_API_INVALIDA',
  API_PAGINACION_EXCEDIDA: 'API_PAGINACION_EXCEDIDA',
};

/**
 * Lanza un Error con `err.code` seteado al código de sync-check.
 * @param {string} codigo
 * @param {string} mensaje
 * @returns {never}
 */
function fail(codigo, mensaje) {
  const e = new Error(mensaje);
  e.code = codigo;
  throw e;
}

/**
 * Parsea el slug owner/name desde `git config --get remote.origin.url`.
 * Soporta solo GitHub:
 *   https://[user[:pass]@]github.com/owner/repo(.git)?
 *   ssh://git@github.com/owner/repo(.git)?
 *   git@github.com:owner/repo(.git)?
 * Quita credenciales (todo lo antes del último @), normaliza .git y slash final.
 * Otro host o no parseable → null.
 * @param {string} cwd
 * @returns {string|null} slug owner/name, o null
 */
export function slugFromRemote(cwd) {
  const url = gitLocalSafe(cwd, ['config', '--get', 'remote.origin.url']);
  if (url === null) return null;
  const u = String(url).trim();
  if (!u) return null;

  // scp-style: git@github.com:owner/repo(.git)?  (el 'git@' es el usuario scp,
  // no una credencial que quitar; no tiene esquema).
  const mScp = u.match(/^git@github\.com:(.+?)(?:\.git)?\/?$/);
  if (mScp) return slugFromPath(mScp[1]);

  // Quitar credenciales de URLs con esquema: todo lo antes del último '@'.
  let sinCred = u;
  const at = u.lastIndexOf('@');
  if (at >= 0) sinCred = u.slice(at + 1);

  // Normalizar a https://github.com/owner/repo(.git)?
  let normalized = sinCred;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(normalized)) {
    normalized = 'https://' + normalized;
  }

  // ssh://git@github.com/owner/repo  -> https://github.com/owner/repo
  const mSsh = normalized.match(/^ssh:\/\/[^@]+@github\.com\/(.+)$/);
  if (mSsh) normalized = 'https://github.com/' + mSsh[1];

  // Debe apuntar a github.com.
  const mGh = normalized.match(
    /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i
  );
  if (!mGh) return null;
  return `${mGh[1]}/${mGh[2]}`;
}

/**
 * Normaliza un path de owner/repo (quita .git y slash final).
 * @param {string} p
 * @returns {string}
 */
function slugFromPath(p) {
  return p.replace(/(?:\.git)?\/?$/, '');
}

/**
 * Endpoint de listado de ramas remotas (GET, paginado).
 * @param {string} slug
 * @param {number} page
 * @returns {string}
 */
function branchesEndpoint(slug, page) {
  return `repos/${slug}/branches?per_page=100&page=${page}`;
}

/**
 * Valida un item de rama de la API de GitHub: `name` string no vacío y
 * `commit.sha` de 40 hex lowercase. Devuelve { nombre, sha } o lanza
 * RESPUESTA_API_INVALIDA.
 * @param {unknown} item
 * @returns { {nombre:string, sha:string} }
 */
function validarItemRama(item) {
  if (!item || typeof item !== 'object') {
    fail(ERROR.RESPUESTA_API_INVALIDA, 'item de rama inválido en la API de GitHub');
  }
  const { name, commit } = item;
  if (typeof name !== 'string' || name.length === 0) {
    fail(ERROR.RESPUESTA_API_INVALIDA, 'rama sin nombre válido en la API de GitHub');
  }
  if (!commit || typeof commit !== 'object' || typeof commit.sha !== 'string') {
    fail(ERROR.RESPUESTA_API_INVALIDA, 'rama sin commit.sha válido en la API de GitHub');
  }
  if (!/^[0-9a-f]{40}$/.test(commit.sha)) {
    fail(ERROR.RESPUESTA_API_INVALIDA, 'commit.sha no es un SHA de 40 hex en la API de GitHub');
  }
  return { nombre: name, sha: commit.sha };
}

/**
 * Extrae el status HTTP de un error de `ghApi` (err.message / err.stderr,
 * regex /\bHTTP\s+(\d{3})\b/). El exitCode de err es el del proceso gh, no
 * el HTTP.
 * @param {Error} err
 * @returns {number|null}
 */
function httpStatus(err) {
  const text = [err?.message, err?.stderr].filter(Boolean).join(' ');
  const m = text.match(/\bHTTP\s+(\d{3})\b/);
  return m ? Number(m[1]) : null;
}

/**
 * Lee TODAS las ramas remotas de un repo vía `ghApi(endpoint, 'GET')`,
 * paginando de page=1 en adelante. Se detiene cuando una página trae <100
 * items; tope duro 50 páginas → API_PAGINACION_EXCEDIDA.
 * @param {string} slug
 * @param {Function} ghApi - (endpoint, method) => Promise<any>
 * @returns { Promise<Map<string, string>> } nombre → sha (dedup: mismo
 * nombre+mismo SHA = uno; mismo nombre+distinto SHA → RESPUESTA_API_INVALIDA)
 */
export async function remoteBranches(slug, ghApi) {
  const ramas = new Map();
  let page = 1;
  const MAX_PAGINAS = 50;

  for (;;) {
    if (page > MAX_PAGINAS) {
      fail(ERROR.API_PAGINACION_EXCEDIDA, `Paginación de la API excedida (máx ${MAX_PAGINAS} páginas) para ${slug}.`);
    }
    const endpoint = branchesEndpoint(slug, page);
    let data;
    try {
      data = await ghApi(endpoint, 'GET');
    } catch (err) {
      const status = httpStatus(err);
      const detalle = redactToken(err?.message || String(err));
      let mensaje;
      if (status === 403 || status === 429) {
        mensaje = `Límite de la API de GitHub alcanzado o acceso denegado para ${slug}.`;
      } else if (status === 404) {
        mensaje = `Repo ${slug} inaccesible o slug inválido en GitHub.`;
      } else {
        mensaje = `Error de la API de GitHub para ${slug}: ${detalle}`;
      }
      const e = new Error(mensaje);
      e.code = ERROR.API_ERROR;
      e.httpStatus = status;
      throw e;
    }

    if (!Array.isArray(data)) {
      fail(ERROR.RESPUESTA_API_INVALIDA, `La API de GitHub no devolvió un array para ${slug}.`);
    }

    for (const item of data) {
      const { nombre, sha } = validarItemRama(item);
      const previo = ramas.get(nombre);
      if (previo === undefined) {
        ramas.set(nombre, sha);
      } else if (previo !== sha) {
        fail(ERROR.RESPUESTA_API_INVALIDA, `Rama '${nombre}' con SHA distinto entre páginas de la API para ${slug}.`);
      }
    }

    if (data.length < 100) break;
    page += 1;
  }

  return ramas;
}
